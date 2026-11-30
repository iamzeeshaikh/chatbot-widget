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
import { ChevronDown, Download } from 'lucide-react'
import { CRM_STAGE_LABEL, isCrmStage, stagesForWorkspace } from '@/lib/crm'
import { leadSource, type LeadSource } from '@/lib/quoteintake'
import { formatDateTime, pktDayKey, pktDayKeyOffset } from '@/lib/datetime'
import { isWorkspace } from '@/lib/workspaces'
import { BTN_PLAIN, Chip, Empty, INPUT, Notice, PageHead, Pager, SELECT, Table, Td, saveFromApi, short, type Me } from './ui'

interface LeadRow {
  id: string; site_id: string; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string
  product?: string | null; quantity?: string | null; session_id?: string | null; owner?: string | null; stage?: string; notALead?: boolean; waWaiting?: boolean
}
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

export default function LeadsList({ me, openLead }: { me: Me; openLead: (recordId: string) => void }) {
  const [leads, setLeads] = useState<LeadRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [siteNames, setSiteNames] = useState<Record<string, string>>({})
  const [q, setQ] = useState('')
  const [date, setDate] = useState<DateKey>('all')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [type, setType] = useState<TypeKey>('all')
  const [site, setSite] = useState('')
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

  // Any change of filter starts again from the first page.
  const pick = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0) }

  const all = useMemo(() => leads ?? [], [leads])
  const hiddenCount = useMemo(() => all.filter((l) => l.notALead).length, [all])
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
    return all.filter((l) => {
      if (type === 'excluded' ? !l.notALead : l.notALead) return false
      if (type !== 'all' && type !== 'excluded' && leadSource(l.message) !== type) return false
      if (!inDate(l.created_at)) return false
      if (site && l.site_id !== site) return false
      if (owner === UNASSIGNED ? !!l.owner : owner && (l.owner ?? '').toLowerCase() !== owner) return false
      if (stage && (l.stage ?? 'new') !== stage) return false
      if (term && !`${l.name ?? ''} ${l.email ?? ''} ${l.phone ?? ''} ${l.product ?? ''} ${l.message ?? ''} ${l.site_id} ${siteNames[l.site_id] ?? ''}`.toLowerCase().includes(term)) return false
      return true
    })
  }, [all, q, date, from, to, type, site, owner, stage, siteNames])

  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE))
  const at = Math.min(page, pages - 1)
  const rows = shown.slice(at * PER_PAGE, (at + 1) * PER_PAGE)
  const filtered = !!q.trim() || date !== 'all' || type !== 'all' || !!site || !!owner || !!stage
  const clear = () => { setQ(''); setDate('all'); setFrom(''); setTo(''); setType('all'); setSite(''); setOwner(''); setStage(''); setPage(0) }
  const visibleTotal = all.length - hiddenCount

  return (
    <main className="flex-1 min-w-0 overflow-y-auto">
      <PageHead title="Leads"
        sub={!leads ? (failed ? 'Could not load' : 'Loading…') : type === 'excluded' ? `${shown.length} marked not a lead` : `${shown.length}${filtered ? ` of ${visibleTotal}` : ' in total'}`}
        actions={<>
          <input value={q} onChange={(e) => pick(setQ)(e.target.value)} placeholder="Search name, email, phone or product" aria-label="Search leads" className={`${INPUT} w-[280px]`} />
          {me.role === 'admin' && <ExportMenu />}
        </>} />
      <div className="px-6 pb-8">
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
            <Table head={['Name', 'Contact', 'Asked for', 'Source', 'Site', 'Stage', 'Owner', 'Received']}>
              {rows.map((l) => {
                const recordId = l.session_id || `quote-${l.id}`
                return (
                  <tr key={l.id} tabIndex={0} className="border-t border-[#e9ebed] hover:bg-[#f8f9f9] cursor-pointer outline-none focus-visible:bg-[#edf7ff]"
                    onClick={() => openLead(recordId)} onKeyDown={(e) => { if (e.key === 'Enter') openLead(recordId) }}>
                    <Td strong>{l.name || 'No name given'}{l.waWaiting && <span className="ml-2"><Chip tone="green">WhatsApp waiting</Chip></span>}{l.notALead && <span className="ml-2"><Chip tone="amber">Not a lead</Chip></span>}</Td>
                    <Td>{l.email || l.phone || 'No contact'}</Td>
                    <Td>{[l.product, l.quantity].filter(Boolean).join(' · ') || (l.message ?? '').replace(/^\[[^\]]+\]\s*/, '').replace(/\s+/g, ' ').slice(0, 60) || 'Not stated'}</Td>
                    <Td>{SOURCE_LABEL[leadSource(l.message)]}</Td>
                    <Td>{siteNames[l.site_id] || l.site_id}</Td>
                    <Td>{stageLabel(l.stage ?? 'new')}</Td>
                    <Td>{short(l.owner) || 'Unassigned'}</Td>
                    <Td>{formatDateTime(l.created_at)}</Td>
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
    </main>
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
