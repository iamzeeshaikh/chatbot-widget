'use client'

// The Leads screen: every lead of this desk's sites, with the filters an agent
// needs to find one (when it came in, how, which site, whose it is, how far it
// has got) and the rows marked "not a lead", which are hidden from the normal
// list but must stay reachable so a wrong call can be undone.
//
// One request loads the list (/api/admin/leads-list, which scopes itself to
// the member's sites and to the leads they may see); filtering and paging
// happen here, on rows the server already decided this member can read.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight, Download, Eye, MessageSquare } from 'lucide-react'
import { CRM_STAGE_LABEL, isCrmStage, stagesForWorkspace } from '@/lib/crm'
import { leadSource, stripQuoteTag, type LeadSource } from '@/lib/quoteintake'
import { LOST_REASONS, MAX_LOST_NOTE, type LostReason } from '@/lib/lostreasons'
import { formatDateTime, pktDayKey, pktDayKeyOffset } from '@/lib/datetime'
import { hasFeature, isWorkspace } from '@/lib/workspaces'
import { BTN_DANGER, BTN_PLAIN, BTN_PRIMARY, Chip, Drawer, Empty, INPUT, LABEL, Notice, PageHead, Pager, SELECT, Table, Td, TEXTAREA, postJson, saveFromApi, short, type Me } from './ui'
import { TierChip } from './LeadTier'
import { LEAD_PRIORITIES, LEAD_PRIORITY_LABEL, type LeadPriority } from '@/lib/leadprioritycore'
import { missedFirst, MISSED_LABEL } from '@/lib/missedleadcore'
import { serverText } from './serverText'

interface LeadRow {
  id: string; site_id: string; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string
  product?: string | null; quantity?: string | null; session_id?: string | null; owner?: string | null; stage?: string; priority?: LeadPriority; notALead?: boolean; waWaiting?: boolean; missed?: { at: string; by: string; reason?: string } | null; possibleSpam?: string
  /** Chat leads: 'bot' when no agent ever replied in that conversation. */
  handledBy?: 'bot' | 'agent' | null
  /** Who answered this lead first and how fast. Sent only where the server
   *  works it out, and only for recent leads: null means nobody has answered
   *  yet, and a row without the field is older than the server looks back. */
  firstResponse?: { by: string; name: string; at: string; minutes: number; via: 'email' | 'whatsapp' | 'call' | 'chat' } | null
  /** Minutes since it arrived, when nobody has answered yet. */
  waitingMinutes?: number
  /** The sales person's quality mark, where the workspace carries lead quality. */
  tier?: 1 | 2 | 3
}
/** What the Leads screen opens filtered to, when it is opened from a count elsewhere. */
export interface LeadsPreset { date?: 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom'; from?: string; to?: string; site?: string }
type DateKey = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom'
type TypeKey = 'all' | 'excluded' | LeadSource

const PER_PAGE = 100
const SOURCE_LABEL: Record<LeadSource, string> = { chat: 'Chat', call: 'Call', whatsapp: 'WhatsApp', quote: 'Quote form', checkout: 'Checkout', reorder: 'Reorder' }
const UNASSIGNED = '__unassigned__'

/** Monday of the current week, as a Karachi day key. */
function weekStartKey(today: string): string {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay() // the key is a calendar date; UTC only reads its weekday
  return pktDayKeyOffset(-(dow === 0 ? 6 : dow - 1))
}

const recordIdOf = (l: LeadRow) => l.session_id || `quote-${l.id}`
/** The product and quantity, from their own fields or from "Product: …" lines of the enquiry. */
function askedFor(l: LeadRow): { product: string; quantity: string } {
  const lines: Record<string, string> = {}
  for (const line of (l.message ?? '').split('\n')) {
    const colon = line.indexOf(': ')
    if (colon > 0) lines[line.slice(0, colon).toLowerCase()] = line.slice(colon + 2).trim()
  }
  return { product: (l.product ?? lines.product ?? '').trim(), quantity: String(l.quantity ?? lines.quantity ?? '').trim() }
}
const plainMessage = (l: LeadRow) => (l.message ?? '').replace(/^\[[^\]]+\]\s*/, '').replace(/\s+/g, ' ').trim()

/** A wait in minutes as "12 min", "2 h 10 min" or "3 days". */
function waitText(m: number): string {
  if (m < 60) return `${m} min`
  if (m < 1440) return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`
  const d = Math.floor(m / 1440)
  return `${d} day${d === 1 ? '' : 's'}`
}
const VIA_LABEL = { email: 'email', whatsapp: 'WhatsApp', call: 'a call', chat: 'chat' } as const

/** How long the lead waited for its first answer, and who gave it. */
function FirstResponse({ lead }: { lead: LeadRow }) {
  const f = lead.firstResponse
  if (f === undefined) return <span className="text-[#87929d]" title="Worked out for leads of the last two weeks only">Not tracked</span>
  if (!f) {
    return (
      <span className="tabular-nums text-[#49545c]" title="Nobody has emailed, messaged, called or chatted with this lead since it arrived">
        No reply yet · {waitText(lead.waitingMinutes ?? 0)}
      </span>
    )
  }
  // The assistant's own id is never printed; a person is shown the way owners are.
  const who = f.by.includes('@') ? short(f.by) : 'Assistant'
  return (
    <span title={`${who} answered first by ${VIA_LABEL[f.via] ?? 'message'}, ${waitText(f.minutes)} after the lead arrived (${formatDateTime(f.at)})`}>
      <Chip tone={f.minutes <= 5 ? 'green' : f.minutes <= 60 ? 'amber' : 'red'}>{who} · {waitText(f.minutes)}</Chip>
    </span>
  )
}

export default function LeadsList({ me, openLead, openChat, preset, embedded, onOpenFull }: {
  me: Me
  openLead: (recordId: string) => void
  /** Open the conversation a chat lead came out of. */
  openChat: (sessionId: string, hint?: { site_id: string; site_name: string; last_at: string }) => void
  preset?: LeadsPreset
  /** On the Dashboard, under the websites: the same list, filters and row
   *  controls, as a section of that page instead of a screen of its own. */
  embedded?: boolean
  /** Embedded only: open the Leads screen itself. */
  onOpenFull?: () => void
}) {
  const [leads, setLeads] = useState<LeadRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [siteNames, setSiteNames] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  const [date, setDate] = useState<DateKey>(preset?.date ?? 'all')
  const [from, setFrom] = useState(preset?.from ?? '')
  const [to, setTo] = useState(preset?.to ?? '')
  const [type, setType] = useState<TypeKey>('all')
  const [site, setSite] = useState(preset?.site ?? '')
  const [owner, setOwner] = useState('')
  const [stage, setStage] = useState('')
  const [page, setPage] = useState(0)

  const load = useCallback(async () => {
    setFailed(false)
    const res = await fetch('/api/admin/leads-list').catch(() => null)
    const data = res && res.ok ? await res.json().catch(() => null) : null
    if (!data) { setFailed(true); return }
    setLeads(Array.isArray(data.leads) ? data.leads : [])
  }, [])
  useEffect(() => {
    const first = setTimeout(load, 0)
    fetch('/api/admin/sites').then((r) => (r.ok ? r.json() : null)).then((d) => {
      const map: Record<string, string> = {}
      for (const s of (d?.sites ?? []) as { site_id: string; name: string | null }[]) map[s.site_id] = s.name || s.site_id
      setSiteNames(map)
    }).catch(() => {})
    return () => clearTimeout(first)
  }, [load])

  // ── Working a lead from the list ──
  // The stage is changed through the same endpoint the board drags onto, so a
  // stage set here and one set there are one act with one history.
  const ws = isWorkspace(me.workspace) ? me.workspace : null
  const asksLostReason = !!ws && hasFeature(ws, 'lost')
  const showTier = !!ws && hasFeature(ws, 'leadtier')
  const showPriority = !!ws && hasFeature(ws, 'priority')
  async function setPriority(lead: LeadRow, next: LeadPriority | null) {
    const previous = lead.priority ?? null
    if (previous === next) return
    patchLead(lead.id, { priority: next ?? undefined })
    const res = await fetch(`/api/leads/${encodeURIComponent(recordIdOf(lead))}/priority`, postJson({ priority: next })).catch(() => null)
    if (!res?.ok) {
      patchLead(lead.id, { priority: previous ?? undefined })
      setRowError({ id: lead.id, text: 'The priority did not change. Try again.' })
    }
  }
  const [staging, setStaging] = useState<string | null>(null)
  const [rowError, setRowError] = useState<{ id: string; text: string } | null>(null)
  const [lostAsk, setLostAsk] = useState<{ lead: LeadRow; reason: LostReason | ''; note: string; busy: boolean; error: string } | null>(null)
  const [peekId, setPeekId] = useState<string | null>(null)
  const [agents, setAgents] = useState<string[]>([])
  useEffect(() => {
    fetch('/api/admin/presence').then((r) => (r.ok ? r.json() : null)).then((d) => {
      const list = ((d?.agents ?? []) as { email: string; assignable?: boolean }[]).filter((a) => a.assignable).map((a) => a.email)
      setAgents(list)
    }).catch(() => {})
  }, [])
  const patchLead = useCallback((id: string, change: Partial<LeadRow>) => setLeads((prev) => (prev ? prev.map((l) => (l.id === id ? { ...l, ...change } : l)) : prev)), [])

  async function moveStage(lead: LeadRow, next: string) {
    const previous = lead.stage ?? 'new'
    if (previous === next || staging) return
    if (next === 'lost' && asksLostReason) { setLostAsk({ lead, reason: '', note: '', busy: false, error: '' }); return }
    setStaging(lead.id); setRowError(null)
    patchLead(lead.id, { stage: next })
    const res = await fetch(`/api/leads/${encodeURIComponent(recordIdOf(lead))}/stage`, postJson({ stage: next, previous })).catch(() => null)
    if (!res || !res.ok) {
      const body = res ? await res.json().catch(() => null) : null
      patchLead(lead.id, { stage: previous })
      setRowError({ id: lead.id, text: (body && typeof body.error === 'string' && body.error) || 'The stage did not change. Try again.' })
    }
    setStaging(null)
  }
  async function confirmLost() {
    if (!lostAsk || lostAsk.busy) return
    if (!lostAsk.reason) { setLostAsk({ ...lostAsk, error: 'Pick why this lead was lost.' }); return }
    const { lead, reason, note } = lostAsk
    setLostAsk({ ...lostAsk, busy: true, error: '' })
    const res = await fetch(`/api/leads/${encodeURIComponent(recordIdOf(lead))}/stage`, postJson({ stage: 'lost', previous: lead.stage ?? 'new', lostReason: reason, lostNote: note.trim() })).catch(() => null)
    if (!res || !res.ok) {
      const body = res ? await res.json().catch(() => null) : null
      setLostAsk({ lead, reason, note, busy: false, error: (body && typeof body.error === 'string' && body.error) || 'It could not be moved to Lost. Try again.' })
      return
    }
    patchLead(lead.id, { stage: 'lost' })
    setLostAsk(null)
  }

  // Any change of filter starts again from the first page.
  const pick = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0) }

  const all = useMemo(() => leads ?? [], [leads])
  const hiddenCount = useMemo(() => all.filter((l) => l.notALead).length, [all])
  // The column appears once the server sends the figure on any row.
  const showFirst = useMemo(() => all.some((l) => l.firstResponse !== undefined), [all])
  const siteOptions = useMemo(() => [...new Set(all.map((l) => l.site_id))].map((id) => ({ id, name: siteNames[id] || id })).sort((a, b) => a.name.localeCompare(b.name)), [all, siteNames])
  const ownerOptions = useMemo(() => [...new Set(all.map((l) => (l.owner ?? '').toLowerCase()).filter(Boolean))].sort(), [all])
  const stageOptions = useMemo(() => {
    const base: string[] = isWorkspace(me.workspace) ? [...stagesForWorkspace(me.workspace)] : []
    for (const l of all) { const s = l.stage ?? 'new'; if (!base.includes(s)) base.push(s) }
    return base
  }, [all, me.workspace])
  const stageLabel = (s: string) => (isCrmStage(s) ? CRM_STAGE_LABEL[s] : s.replace(/_/g, ' '))

  const shown = useMemo(() => {
    const today = pktDayKey(new Date())
    const yesterday = pktDayKeyOffset(-1)
    const weekStart = weekStartKey(today)
    const monthStart = `${today.slice(0, 8)}01`
    const inDate = (iso: string) => {
      if (date === 'all') return true
      const day = pktDayKey(iso)
      if (date === 'today') return day === today
      if (date === 'yesterday') return day === yesterday
      if (date === 'week') return day >= weekStart
      if (date === 'month') return day >= monthStart
      // Custom: both ends inclusive, either may be left open.
      if (from && day < from) return false
      if (to && day > to) return false
      return true
    }
    const term = q.trim().toLowerCase()
    // Missed leads first, whatever the date range (lib/missedleadcore.ts).
    return missedFirst(all.filter((l) => {
      if (type === 'excluded' ? !l.notALead : l.notALead) return false
      if (type !== 'all' && type !== 'excluded' && leadSource(l.message) !== type) return false
      if (!l.missed && !inDate(l.created_at)) return false
      if (site && l.site_id !== site) return false
      if (owner === UNASSIGNED ? !!l.owner : owner && (l.owner ?? '').toLowerCase() !== owner) return false
      if (stage && (l.stage ?? 'new') !== stage) return false
      if (term && !`${l.name ?? ''} ${l.email ?? ''} ${l.phone ?? ''} ${l.product ?? ''} ${l.message ?? ''} ${l.site_id} ${siteNames[l.site_id] ?? ''}`.toLowerCase().includes(term)) return false
      return true
    }))
  }, [all, q, date, from, to, type, site, owner, stage, siteNames])

  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE))
  const at = Math.min(page, pages - 1)
  const rows = shown.slice(at * PER_PAGE, (at + 1) * PER_PAGE)
  const filtered = !!q.trim() || date !== 'all' || type !== 'all' || !!site || !!owner || !!stage
  const clear = () => { setQ(''); setDate('all'); setFrom(''); setTo(''); setType('all'); setSite(''); setOwner(''); setStage(''); setPage(0) }
  const visibleTotal = all.length - hiddenCount

  const Shell = embedded ? 'section' : 'main'
  const sub = !leads ? (failed ? 'Could not load' : 'Loading…') : type === 'excluded' ? `${shown.length} marked not a lead` : `${shown.length}${filtered ? ` of ${visibleTotal}` : ' in total'}`
  const actions = <>
    <input value={q} onChange={(e) => pick(setQ)(e.target.value)} placeholder="Search name, email, phone or product" aria-label="Search leads" className={`${INPUT} !w-[280px] max-w-full`} />
    {me.role === 'admin' && <ExportMenu />}
  </>

  return (
    <Shell className={embedded ? 'min-w-0' : 'flex-1 min-w-0 overflow-y-auto'} aria-label={embedded ? 'Leads' : undefined}>
      {embedded ? (
        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-[#68737d]">Leads</h2>
          <span className="text-[12px] text-[#87929d]">{sub}</span>
          {onOpenFull && <button type="button" onClick={onOpenFull} className="text-[12px] font-medium text-[#1f73b7] hover:text-[#144a75]">Open the Leads screen</button>}
          <span className="ml-auto flex flex-wrap items-center gap-2">{actions}</span>
        </div>
      ) : <PageHead title="Leads" sub={sub} actions={actions} />}
      <div className={embedded ? '' : 'px-6 pb-8'}>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <select value={date} aria-label="When the lead came in" className={SELECT}
            onChange={(e) => { const v = e.target.value as DateKey; if (v === 'custom' && !from && !to) { const t = pktDayKey(new Date()); setFrom(t); setTo(t) } pick(setDate)(v) }}>
            <option value="all">All time</option>
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="week">This week</option>
            <option value="month">This month</option>
            <option value="custom">Pick dates…</option>
          </select>
          {date === 'custom' && (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-[#68737d]">
              <input type="date" value={from} max={to || undefined} onChange={(e) => pick(setFrom)(e.target.value)} aria-label="Leads from this date" className={`${INPUT} !w-auto`} />
              to
              <input type="date" value={to} min={from || undefined} onChange={(e) => pick(setTo)(e.target.value)} aria-label="Leads up to this date" className={`${INPUT} !w-auto`} />
            </span>
          )}
          <select value={type} onChange={(e) => pick(setType)(e.target.value as TypeKey)} aria-label="How the lead arrived" className={SELECT}>
            <option value="all">All sources</option>
            {(Object.keys(SOURCE_LABEL) as LeadSource[]).map((k) => <option key={k} value={k}>{SOURCE_LABEL[k]}</option>)}
            <option value="excluded">Not a lead ({hiddenCount})</option>
          </select>
          <select value={site} onChange={(e) => pick(setSite)(e.target.value)} aria-label="Site" className={`${SELECT} max-w-[200px]`}>
            <option value="">All sites</option>
            {siteOptions.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={owner} onChange={(e) => pick(setOwner)(e.target.value)} aria-label="Owner" className={SELECT}>
            <option value="">All owners</option>
            <option value={UNASSIGNED}>Unassigned</option>
            {ownerOptions.map((o) => <option key={o} value={o}>{o === me.email.toLowerCase() ? 'You' : short(o)}</option>)}
          </select>
          <select value={stage} onChange={(e) => pick(setStage)(e.target.value)} aria-label="Stage" className={SELECT}>
            <option value="">All stages</option>
            {stageOptions.map((s) => <option key={s} value={s}>{stageLabel(s)}</option>)}
          </select>
          {filtered && <button type="button" onClick={clear} className="text-[13px] font-medium text-[#1f73b7] hover:text-[#144a75]">Clear filters</button>}
        </div>

        {type === 'excluded' && <p className="mb-3 text-[12px] text-[#68737d]">These were marked &ldquo;not a lead&rdquo; and are left out of every count. Open one to put it back.</p>}

        {failed && !leads ? (
          <div className="flex items-center gap-3"><Notice text="The leads did not load." bad /><button type="button" className={BTN_PLAIN} onClick={() => void load()}>Try again</button></div>
        ) : !leads ? (
          <p className="py-8 text-center text-[13px] text-[#68737d]">Loading leads…</p>
        ) : shown.length === 0 ? (
          <Empty text={filtered ? 'No lead matches those filters.' : 'No leads yet. A lead appears here when a visitor leaves their details in a chat or sends a quote form.'} />
        ) : (
          <>
            <Table head={['Done', 'Name', 'Email', 'Phone', 'Asked for', 'Details', 'Source', 'Site', 'Stage', ...(showFirst ? ['First response'] : []), 'Owner', 'Received', 'Actions']}>
              {rows.map((l) => {
                const recordId = recordIdOf(l)
                const source = leadSource(l.message)
                const stageNow = l.stage ?? 'new'
                const done = stageNow !== 'new'
                const beyond = done && stageNow !== 'contacted'
                const busy = staging === l.id
                const { product, quantity } = askedFor(l)
                const have = [l.name, l.email, l.phone, product, quantity].filter((v) => String(v ?? '').trim()).length
                const message = plainMessage(l)
                const stop = (e: React.SyntheticEvent) => e.stopPropagation()
                return (
                  <tr key={l.id} tabIndex={0} className="border-t border-[#e9ebed] hover:bg-[#f8f9f9] cursor-pointer outline-none focus-visible:bg-[#edf7ff]"
                    onClick={() => openLead(recordId)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openLead(recordId) }}>
                    {/* Contacted? One tick: it moves a New lead to Contacted, the same stage the next column shows. */}
                    <td className="px-4 py-2.5" onClick={stop}>
                      <input type="checkbox" checked={done} disabled={beyond || busy} onChange={() => void moveStage(l, done ? 'new' : 'contacted')}
                        aria-label={done ? `${l.name || 'This lead'} has been contacted` : `Mark ${l.name || 'this lead'} as contacted`}
                        title={beyond ? `Already at ${stageLabel(stageNow)}. Change it in the Stage column.` : done ? 'Contacted. Untick to put it back to New.' : 'Tick when you have contacted this customer'}
                        className={`h-4 w-4 accent-[#038153] ${beyond || busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`} />
                    </td>
                    <Td strong>
                      {/* A real link, so the record can be opened in a new tab. */}
                      <a href={`#lead/${encodeURIComponent(recordId)}`} onClick={stop} className="hover:underline">{l.name || (l.email ? l.email.split('@')[0] : l.phone) || 'No name given'}</a>
                      {showTier && l.tier && <span className="ml-2"><TierChip tier={l.tier} /></span>}
                      {l.waWaiting && <span className="ml-2" title="The customer's WhatsApp message is the latest one and nobody has replied"><Chip tone="green">{source === 'whatsapp' ? 'Unanswered' : 'WhatsApp waiting'}</Chip></span>}
                      {l.notALead && <span className="ml-2" title="Marked as not a lead: left out of every count"><Chip tone="amber">Not a lead</Chip></span>}
                      {l.possibleSpam && <span className="ml-2" title={`Possible spam: ${l.possibleSpam}. Still a lead; mark it Not a lead if it is.`}><Chip tone="amber">Possible spam</Chip></span>}
                      {l.missed && <span className="ml-2" title="Filed late: stays at the top until somebody emails the customer"><Chip tone="red">{MISSED_LABEL}</Chip></span>}
                    </Td>
                    <Td>{l.email || 'Not given'}</Td>
                    <Td>{l.phone || 'Not given'}</Td>
                    <td className="px-4 py-2.5 max-w-[240px] truncate text-[#49545c]" title={message || undefined}>{[product, quantity].filter(Boolean).join(' · ') || message.slice(0, 60) || 'Not stated'}</td>
                    <td className="px-4 py-2.5" title={`We have ${have} of the 5 details needed to quote: name, email, phone, product, quantity`}>
                      <Chip tone={have >= 5 ? 'green' : have >= 3 ? 'amber' : 'grey'}>{have}/5</Chip>
                    </td>
                    <td className="px-4 py-2.5 whitespace-nowrap text-[#49545c]">
                      {SOURCE_LABEL[source]}
                      {source === 'chat' && l.handledBy && (
                        <span className="ml-1.5" title={l.handledBy === 'bot' ? 'The assistant handled this conversation: no agent replied in it' : 'An agent replied in this conversation'}>
                          <Chip tone={l.handledBy === 'bot' ? 'grey' : 'blue'}>{l.handledBy === 'bot' ? 'Assistant' : 'Agent'}</Chip>
                        </span>
                      )}
                    </td>
                    <Td>{siteNames[l.site_id] || l.site_id}</Td>
                    <td className="px-4 py-2" onClick={stop}>
                      <select value={stageNow} disabled={busy} onChange={(e) => void moveStage(l, e.target.value)} aria-label={`Stage of ${l.name || 'this lead'}`}
                        className={`${SELECT} !h-8 max-w-[150px] disabled:opacity-60`}>
                        {[...new Set([...stageOptions, stageNow])].map((st) => <option key={st} value={st}>{stageLabel(st)}</option>)}
                      </select>
                      {showPriority && (
                        <select value={l.priority ?? ''} onChange={(e) => void setPriority(l, (e.target.value || null) as LeadPriority | null)} aria-label={`Priority of ${l.name || 'this lead'}`}
                          className={`${SELECT} !h-8 max-w-[150px] mt-1 block`}>
                          <option value="">Priority</option>
                          {LEAD_PRIORITIES.map((p) => <option key={p} value={p}>{LEAD_PRIORITY_LABEL[p]}</option>)}
                        </select>
                      )}
                      {rowError?.id === l.id && <p role="alert" className="mt-1 max-w-[180px] whitespace-normal text-[12px] text-[#cc3340]">{rowError.text}</p>}
                    </td>
                    {showFirst && <td className="px-4 py-2.5 whitespace-nowrap"><FirstResponse lead={l} /></td>}
                    <Td>{short(l.owner) || 'Unassigned'}</Td>
                    <Td>{formatDateTime(l.created_at)}</Td>
                    <td className="px-4 py-2" onClick={stop}>
                      <span className="flex items-center gap-1">
                        <button type="button" onClick={() => setPeekId(l.id)} title="Read the enquiry, assign it or edit it without leaving the list" aria-label={`Preview ${l.name || 'this lead'}`}
                          className="w-7 h-7 rounded-md flex items-center justify-center text-[#68737d] hover:bg-[#e9ebed] hover:text-[#1f73b7]"><Eye size={15} aria-hidden /></button>
                        {source === 'chat' && l.session_id && (
                          <button type="button" onClick={() => openChat(l.session_id as string, { site_id: l.site_id, site_name: siteNames[l.site_id] || l.site_id, last_at: l.created_at })}
                            title="Open the chat conversation" aria-label={`Open the chat with ${l.name || 'this lead'}`}
                            className="w-7 h-7 rounded-md flex items-center justify-center text-[#68737d] hover:bg-[#e9ebed] hover:text-[#1f73b7]"><MessageSquare size={15} aria-hidden /></button>
                        )}
                      </span>
                    </td>
                  </tr>
                )
              })}
            </Table>
            <Pager page={at} pages={pages} total={shown.length} per={PER_PAGE} onPage={setPage} noun={type === 'excluded' ? 'rows' : 'leads'} />
          </>
        )}
        {leads && type !== 'excluded' && hiddenCount > 0 && (
          <p className="mt-3 text-[12px] text-[#68737d]">
            {hiddenCount} marked &ldquo;not a lead&rdquo; {hiddenCount === 1 ? 'is' : 'are'} hidden.{' '}
            <button type="button" onClick={() => pick(setType)('excluded' as TypeKey)} className="font-medium text-[#1f73b7] hover:text-[#144a75]">Show {hiddenCount === 1 ? 'it' : 'them'}</button>
          </p>
        )}
      </div>

      {lostAsk && (
        <Drawer title="Why was this lead lost?" onClose={() => { if (!lostAsk.busy) setLostAsk(null) }}
          footer={<>
            <button type="button" className={BTN_PLAIN} disabled={lostAsk.busy} onClick={() => setLostAsk(null)}>Cancel</button>
            <button type="button" className={BTN_PRIMARY} disabled={lostAsk.busy || !lostAsk.reason} onClick={() => void confirmLost()}>{lostAsk.busy ? 'Moving…' : 'Move to Lost'}</button>
          </>}>
          <p className="text-[13px] text-[#49545c]">{lostAsk.lead.name || lostAsk.lead.email || 'This lead'} moves to Lost once a reason is picked.</p>
          <fieldset className="mt-3 space-y-1.5" disabled={lostAsk.busy}>
            <legend className={LABEL}>Reason</legend>
            {LOST_REASONS.map((r) => (
              <label key={r.key} className="flex items-center gap-2 text-[13px] text-[#2f3941] cursor-pointer">
                <input type="radio" name="zd-lost-reason" checked={lostAsk.reason === r.key} onChange={() => setLostAsk({ ...lostAsk, reason: r.key, error: '' })} className="accent-[#1f73b7]" />{r.label}
              </label>
            ))}
          </fieldset>
          <label className="mt-3 block">
            <span className={LABEL}>Note (optional)</span>
            <textarea value={lostAsk.note} maxLength={MAX_LOST_NOTE} rows={3} disabled={lostAsk.busy} onChange={(e) => setLostAsk({ ...lostAsk, note: e.target.value })} className={TEXTAREA} />
          </label>
          {lostAsk.error && <div className="mt-2"><Notice text={lostAsk.error} bad /></div>}
        </Drawer>
      )}

      {peekId && (() => {
        const at = shown.findIndex((l) => l.id === peekId)
        const lead = at === -1 ? all.find((l) => l.id === peekId) : shown[at]
        if (!lead) return null
        return (
          <LeadPeek key={lead.id} me={me} lead={lead} siteName={siteNames[lead.site_id] || lead.site_id} agents={agents} showTier={showTier}
            position={at === -1 ? '' : `${at + 1} of ${shown.length}`}
            onPrev={at > 0 ? () => setPeekId(shown[at - 1].id) : undefined}
            onNext={at !== -1 && at < shown.length - 1 ? () => setPeekId(shown[at + 1].id) : undefined}
            onClose={() => setPeekId(null)}
            onOpenRecord={() => { setPeekId(null); openLead(recordIdOf(lead)) }}
            onOpenChat={lead.session_id && leadSource(lead.message) === 'chat' ? () => { setPeekId(null); openChat(lead.session_id as string, { site_id: lead.site_id, site_name: siteNames[lead.site_id] || lead.site_id, last_at: lead.created_at }) } : undefined}
            onChanged={(change) => patchLead(lead.id, change)}
            onDeleted={() => { setPeekId(null); setLeads((prev) => (prev ? prev.filter((l) => l.id !== lead.id) : prev)) }} />
        )
      })()}
    </Shell>
  )
}

/** One lead read in place: the whole enquiry, who to hand it to, and (for an
 *  admin) its contact details and its removal. Previous and Next walk the list
 *  as it is filtered on screen. */
function LeadPeek({ me, lead, siteName, agents, showTier, position, onPrev, onNext, onClose, onOpenRecord, onOpenChat, onChanged, onDeleted }: {
  me: Me; lead: LeadRow; siteName: string; agents: string[]; showTier: boolean; position: string
  onPrev?: () => void; onNext?: () => void; onClose: () => void; onOpenRecord: () => void; onOpenChat?: () => void
  onChanged: (change: Partial<LeadRow>) => void; onDeleted: () => void
}) {
  const recordId = recordIdOf(lead)
  const admin = me.role === 'admin'
  // A chat lead's contact lives with its conversation, not in the lead table, so
  // it is edited on the record; a member served hidden contacts must not save them back.
  const canEdit = admin && !lead.id.startsWith('cap-') && !me.hideContacts
  const [busy, setBusy] = useState<'' | 'assign' | 'save' | 'delete'>('')
  const [note, setNote] = useState<{ text: string; bad: boolean }>({ text: '', bad: false })
  const [editing, setEditing] = useState(false)
  // The enquiry is edited without the marker in front of it that says how the
  // lead arrived ("[Custom Quote] " and the like); the marker is put back on save.
  const enquiry = stripQuoteTag(lead.message ?? '')
  const sourceTag = (lead.message ?? '').slice(0, (lead.message ?? '').length - enquiry.length)
  const [form, setForm] = useState({ name: lead.name ?? '', email: lead.email ?? '', phone: lead.phone ?? '', message: enquiry })
  const [confirmDelete, setConfirmDelete] = useState(false)
  const owner = (lead.owner ?? '').toLowerCase()
  const options = [...new Set([...agents, ...(lead.owner ? [lead.owner] : [])])]

  async function assign(email: string) {
    if (busy) return
    setBusy('assign'); setNote({ text: '', bad: false })
    const res = await fetch(`/api/leads/${encodeURIComponent(recordId)}/owner`, postJson({ email })).catch(() => null)
    const body = res ? await res.json().catch(() => null) : null
    setBusy('')
    if (!res || !res.ok) { setNote({ text: (body && typeof body.error === 'string' && body.error) || 'That assignment did not save. Try again.', bad: true }); return }
    onChanged({ owner: email || null })
    setNote({ text: email ? `Assigned to ${short(email)}.` : 'Unassigned.', bad: false })
  }
  async function save() {
    if (busy) return
    // An enquiry left as it was is sent back exactly as it is stored. An edited
    // one gets its marker back, and is refused here if the result would no
    // longer read as the same kind of lead (the marker lost with an emptied
    // text, or the fixed opening words of a call or WhatsApp lead changed).
    const edited = form.message !== enquiry
    const message = edited ? `${sourceTag}${form.message}` : lead.message ?? ''
    if (edited && leadSource(message.trim() || null) !== leadSource(lead.message)) {
      setNote({ text: 'That change would lose how this lead arrived. Keep the opening words and do not leave the enquiry empty.', bad: true })
      return
    }
    setBusy('save'); setNote({ text: '', bad: false })
    const res = await fetch('/api/admin/edit-lead', postJson({ id: lead.id, name: form.name, email: form.email, phone: form.phone, message }, 'PATCH')).catch(() => null)
    const body = res ? await res.json().catch(() => null) : null
    setBusy('')
    if (!res || !res.ok) { setNote({ text: res?.status === 403 ? 'Only an admin can edit a lead.' : serverText(body?.error, 'That did not save. Try again.'), bad: true }); return }
    // What the server stored: it trims each value and keeps an empty one as nothing.
    onChanged({ name: form.name.trim() || null, email: form.email.trim() || null, phone: form.phone.trim() || null, message: message.trim() || null })
    setEditing(false)
    setNote({ text: 'Saved.', bad: false })
  }
  async function remove() {
    if (busy) return
    setBusy('delete'); setNote({ text: '', bad: false })
    const res = await fetch(`/api/leads/${encodeURIComponent(recordId)}`, { method: 'DELETE' }).catch(() => null)
    const body = res ? await res.json().catch(() => null) : null
    setBusy('')
    if (!res || !res.ok) { setConfirmDelete(false); setNote({ text: (body && typeof body.error === 'string' && body.error) || 'The lead was not deleted. Try again.', bad: true }); return }
    onDeleted()
  }

  const { product, quantity } = askedFor(lead)
  const text = stripQuoteTag(lead.message ?? '').trim()
  const row = (label: string, value: React.ReactNode) => <div className="flex gap-2"><dt className="w-16 shrink-0 text-[#68737d]">{label}</dt><dd className="min-w-0 break-words text-[#2f3941]">{value}</dd></div>
  return (
    <Drawer title={lead.name || lead.email || lead.phone || 'Lead'} onClose={onClose} width={480}
      footer={<>
        {onOpenChat && <button type="button" className={BTN_PLAIN} onClick={onOpenChat}>Open chat</button>}
        {lead.email && !me.hideContacts && <a href={`mailto:${lead.email}`} className={BTN_PLAIN}>Email</a>}
        <button type="button" className={BTN_PRIMARY} onClick={onOpenRecord}>Open the full record</button>
      </>}>
      <div className="flex items-center gap-2">
        <Chip tone="blue">{SOURCE_LABEL[leadSource(lead.message)]}</Chip>
        {lead.notALead && <Chip tone="amber">Not a lead</Chip>}
        {showTier && <TierChip tier={lead.tier} />}
        <span className="ml-auto flex items-center gap-1.5 text-[12px] text-[#68737d]">
          <span className="tabular-nums">{position}</span>
          <button type="button" className={`${BTN_PLAIN} !px-2`} disabled={!onPrev} onClick={onPrev} aria-label="Previous lead" title="Previous lead"><ChevronLeft size={14} aria-hidden /></button>
          <button type="button" className={`${BTN_PLAIN} !px-2`} disabled={!onNext} onClick={onNext} aria-label="Next lead" title="Next lead"><ChevronRight size={14} aria-hidden /></button>
        </span>
      </div>

      {editing ? (
        <form className="mt-4 space-y-2.5" onSubmit={(e) => { e.preventDefault(); void save() }}>
          {(['name', 'email', 'phone'] as const).map((k) => (
            <label key={k} className="block">
              <span className={LABEL}>{k === 'name' ? 'Name' : k === 'email' ? 'Email' : 'Phone'}</span>
              <input type={k === 'email' ? 'email' : k === 'phone' ? 'tel' : 'text'} value={form[k]} disabled={busy === 'save'} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} className={INPUT} />
            </label>
          ))}
          <label className="block">
            <span className={LABEL}>Enquiry</span>
            <textarea value={form.message} rows={6} disabled={busy === 'save'} onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))} className={`${TEXTAREA} resize-y`} />
            <span className="mt-1 block text-[11px] text-[#87929d]">What the customer asked for, as it is kept on the lead. Changing it changes the lead itself, for everyone.</span>
          </label>
          <div className="flex gap-2">
            <button type="submit" className={BTN_PRIMARY} disabled={busy === 'save'}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
            <button type="button" className={BTN_PLAIN} disabled={busy === 'save'} onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </form>
      ) : (
        <dl className="mt-4 space-y-1.5 text-[13px]">
          {row('Email', lead.email || 'Not given')}
          {row('Phone', lead.phone || 'Not given')}
          {row('Site', siteName)}
          {row('Received', formatDateTime(lead.created_at))}
          {(product || quantity) && row('Asked for', [product, quantity].filter(Boolean).join(' · '))}
        </dl>
      )}

      <label className="mt-4 block">
        <span className={LABEL}>Assigned to</span>
        <select value={owner} disabled={busy === 'assign'} onChange={(e) => void assign(e.target.value)} className={`${SELECT} w-full disabled:opacity-60`}>
          <option value="">Unassigned</option>
          {options.map((a) => <option key={a} value={a.toLowerCase()}>{a.toLowerCase() === me.email.toLowerCase() ? 'You' : short(a)}</option>)}
        </select>
      </label>
      {note.text && <div className="mt-2"><Notice text={note.text} bad={note.bad} /></div>}

      {!editing && (
        <>
          <h3 className={`${LABEL} mt-5`}>Enquiry</h3>
          <p className="rounded-lg border border-[#d8dcde] bg-[#f8f9f9] px-3 py-2.5 text-[13px] leading-5 text-[#2f3941] whitespace-pre-wrap break-words">{text || 'No message text.'}</p>
        </>
      )}

      {admin && !editing && (
        <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-[#e9ebed] pt-4">
          {canEdit && <button type="button" className={BTN_PLAIN} onClick={() => { setForm({ name: lead.name ?? '', email: lead.email ?? '', phone: lead.phone ?? '', message: enquiry }); setNote({ text: '', bad: false }); setEditing(true) }}>Edit contact and enquiry</button>}
          {confirmDelete ? (
            <>
              <span className="text-[13px] text-[#2f3941]">Delete this lead and its whole history? This cannot be undone.</span>
              <button type="button" className={BTN_DANGER} disabled={busy === 'delete'} onClick={() => void remove()}>{busy === 'delete' ? 'Deleting…' : 'Delete'}</button>
              <button type="button" className={BTN_PLAIN} disabled={busy === 'delete'} onClick={() => setConfirmDelete(false)}>Keep</button>
            </>
          ) : <button type="button" className={BTN_DANGER} onClick={() => setConfirmDelete(true)}>Delete lead</button>}
        </div>
      )}
    </Drawer>
  )
}

/** The admin's copy of the lead list as a file, kept off the platform. */
function ExportMenu() {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const box = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  async function csv() {
    if (busy) return
    setBusy(true); setErr('')
    const problem = await saveFromApi('/api/admin/backup?format=csv', 'leads.csv')
    setBusy(false); setErr(problem)
    if (!problem) setOpen(false)
  }
  return (
    <div ref={box} className="relative">
      <button type="button" className={`${BTN_PLAIN} h-9`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}><Download size={14} aria-hidden />Export<ChevronDown size={14} aria-hidden /></button>
      {open && (
        <div role="menu" className="absolute right-0 top-10 z-20 w-[260px] rounded-lg border border-[#d8dcde] bg-white p-1.5 shadow-lg">
          <button type="button" role="menuitem" disabled={busy} onClick={() => void csv()}
            className="w-full text-left px-2.5 py-2 rounded-md hover:bg-[#f8f9f9] disabled:opacity-40">
            <span className="block text-[13px] font-medium text-[#2f3941]">{busy ? 'Preparing the file…' : 'Leads as a spreadsheet (CSV)'}</span>
            <span className="block text-[12px] text-[#68737d]">Every lead of your sites. Opens in Excel.</span>
          </button>
          {err && <div className="px-2.5 py-1.5"><Notice text={err} bad /></div>}
        </div>
      )}
    </div>
  )
}
