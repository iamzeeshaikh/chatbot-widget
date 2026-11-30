'use client'

// ZeeDesk: the Lost list. Every lead whose stage is Lost that this member may
// see, newest lost first, so somebody can win it back: offer a size that can
// be made, quote a larger quantity, or simply follow up.
//
//   GET  /api/lost            the list, the filter options and who a lead can go to
//   POST /api/lost/reason     say why an older lead was lost (it had no reason)
//   POST /api/lost/recover    back to a live stage, handed to an agent, with a note
//
// The server decides who sees which lead (site scope, own-leads-only, hidden
// contacts) and re-checks every id on both writes. Nothing here filters by
// workspace or widens a list: what the server returns is what is shown.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Loader2, RefreshCw, Undo2, X } from 'lucide-react'
import { CRM_STAGE_LABEL } from '@/lib/crm'
import { LOST_REASONS, MAX_LOST_NOTE, RECOVER_STAGES, lostReasonLabel, type LostReason } from '@/lib/lostreasons'
import { formatDateTime, timeAgo } from '@/lib/datetime'
import type { LostResult, LostRow } from '@/lib/lost'
import {
  Drawer, Empty, LeadLink, Notice, PageHead, Table, postJson, short,
  BTN_PLAIN, BTN_PRIMARY, INPUT, LABEL,
  type ZdScreenProps,
} from '../ui'

interface Agent { email: string; name: string; sites: string[] | null }
type Data = LostResult & { me: string; ownLeadsOnly: boolean; agents: Agent[] }
type Status = 'loading' | 'ok' | 'error' | 'unavailable'
type RecoverStage = (typeof RECOVER_STAGES)[number]

const WINDOWS = [
  { days: 90, label: 'Leads from the last 90 days' },
  { days: 365, label: 'Leads from the last year' },
  { days: 3650, label: 'All time' },
] as const
const AGES = [
  { key: '', label: 'Lost any time' },
  { key: '7', label: 'Lost in the last 7 days' },
  { key: '30', label: 'Lost in the last 30 days' },
  { key: '90', label: 'Lost in the last 90 days' },
  { key: 'older', label: 'Lost over 90 days ago' },
] as const

const SELECT = 'h-8 max-w-[240px] pl-2 pr-6 rounded-md border text-[13px] outline-none cursor-pointer focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 disabled:opacity-40'
const selectCls = (active: boolean) => `${SELECT} ${active ? 'border-[#1f73b7] bg-[#edf7ff] text-[#144a75] font-medium' : 'border-[#d8dcde] bg-white text-[#2f3941]'}`
const LINK = 'text-left font-medium text-[#1f73b7] hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded'
const cell = 'px-4 py-2.5 align-top text-[#49545c]'

/** Server messages are written for the other dashboard. Nothing on a ZeeDesk
 *  screen names it. */
function clean(text: unknown): string {
  return typeof text === 'string' ? text.replace(/\bzeeops\b/gi, 'this app').trim() : ''
}

/** One POST for both actions: the parsed body when the server answered at all,
 *  and a sentence to show when it did not. */
async function send(url: string, body: unknown): Promise<{ ok: boolean; status: number; json: Record<string, unknown> | null; error: string }> {
  try {
    const res = await fetch(url, postJson(body))
    const json = await res.json().catch(() => null) as Record<string, unknown> | null
    if (res.status === 401) return { ok: false, status: 401, json, error: 'Your session has ended. Sign in again to continue.' }
    return { ok: res.ok, status: res.status, json, error: res.ok ? '' : clean(json?.error) }
  } catch {
    return { ok: false, status: 0, json: null, error: 'Could not reach the server. Check your connection and try again.' }
  }
}

const firstWhy = (list: unknown): string => {
  const first = Array.isArray(list) ? list[0] as { why?: unknown } | undefined : undefined
  return clean(first?.why)
}

export default function Lost({ openLead }: ZdScreenProps) {
  const [data, setData] = useState<Data | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [site, setSite] = useState('')
  const [owner, setOwner] = useState('')
  const [reason, setReason] = useState('')
  const [age, setAge] = useState('')
  const [days, setDays] = useState(365)
  // The dropdowns keep the options of the widest load, so narrowing by site
  // does not empty the owner list (and the other way round).
  const [opts, setOpts] = useState<Data['options'] | null>(null)
  const [recover, setRecover] = useState<LostRow | null>(null)
  const [reasonFor, setReasonFor] = useState<LostRow | null>(null)
  const [note, setNote] = useState('')
  // Only the newest request may paint: a slow answer to an older filter must
  // not replace the list the member is now looking at.
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    const q = new URLSearchParams()
    if (site) q.set('site', site)
    if (owner) q.set('owner', owner)
    if (reason) q.set('reason', reason)
    if (age) q.set('age', age)
    q.set('days', String(days))
    const res = await fetch(`/api/lost?${q}`).catch(() => null)
    if (mine !== seq.current) return
    if (!res) { setError('Could not reach the server. Check your connection and try again.'); setStatus('error'); return }
    if (res.status === 401) { window.location.href = '/login'; return }
    if (res.status === 403) { setStatus('unavailable'); return }
    const body = await res.json().catch(() => null)
    if (mine !== seq.current) return
    if (!res.ok || !body) { setError(clean(body?.error) || 'The Lost list could not be loaded.'); setStatus('error'); return }
    const d = body as Data
    setData(d)
    if (!site && !owner) setOpts(d.options)
    setStatus('ok'); setError('')
  }, [site, owner, reason, age, days])

  useEffect(() => {
    const t = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }

  const agentName = useCallback((email: string | null) => {
    const e = (email ?? '').toLowerCase()
    return data?.agents.find((a) => a.email === e)?.name || short(email) || 'Unassigned'
  }, [data])
  const totalAll = useMemo(() => Object.values(data?.reasonCounts ?? {}).reduce((a, b) => a + b, 0), [data])

  const done = (text: string) => { setRecover(null); setReasonFor(null); setNote(text); void load() }

  const sub = status === 'ok' && data
    ? `${data.total} lost ${data.total === 1 ? 'lead' : 'leads'}${data.ownLeadsOnly ? ' assigned to you' : ''}. Offer a size that can be made, a better quantity, or simply follow up.`
    : 'Leads that were moved to Lost, newest first, so they can be won back.'

  let body: React.ReactNode
  if (status === 'unavailable') {
    body = <Empty text="The Lost list is not available for this workspace." />
  } else if (status === 'error') {
    body = (
      <div className="rounded-lg border border-[#d8dcde] bg-[#f8f9f9] px-5 py-8 text-center" role="alert">
        <p className="text-[13px] text-[#68737d] mb-3">{error || 'The Lost list could not be loaded.'}</p>
        <button type="button" className={BTN_PLAIN} onClick={() => { setStatus('loading'); void load() }}><RefreshCw size={14} aria-hidden />Try again</button>
      </div>
    )
  } else if (status === 'loading' || !data) {
    body = (
      <div className="space-y-2" aria-busy="true" aria-label="Loading the Lost list">
        {Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-12 rounded-lg bg-[#e9ebed] animate-pulse" />)}
      </div>
    )
  } else if (data.rows.length === 0) {
    body = <Empty text={totalAll === 0 && !site && !owner && !age ? 'No lead is in Lost. A lead moved to Lost from its record or the pipeline shows up here.' : 'No Lost lead matches these filters.'} />
  } else {
    body = (
      <Table head={['Lead', 'What they wanted', 'Why lost', 'Lost', 'Owner', 'Last contact', 'Actions']}>
        {data.rows.map((r) => {
          const wanted = [r.product, r.size, r.quantity && `Qty ${r.quantity}`].filter(Boolean) as string[]
          return (
            <tr key={r.id} className="border-t border-[#e9ebed] hover:bg-[#f8f9f9]">
              <td className={`${cell} min-w-[170px]`}>
                <LeadLink id={r.id} openLead={openLead} className={LINK} title="Open the full record">{r.name || 'Unnamed lead'}</LeadLink>
                <p className="text-[12px] text-[#68737d]">{r.siteName}{r.kind !== 'quote' ? ` · ${r.kind}` : ''}{r.mergedIds.length > 1 ? ` · ${r.mergedIds.length} records` : ''}</p>
              </td>
              <td className={`${cell} min-w-[160px]`}>
                {wanted.length
                  ? wanted.map((w, i) => <p key={i} className="truncate max-w-[240px]" title={w}>{w}</p>)
                  : <span className="text-[#87929d]">Not stated</span>}
              </td>
              <td className={`${cell} min-w-[160px]`}>
                {r.reason ? (
                  <>
                    <p className="text-[#2f3941]">{lostReasonLabel(r.reason)}</p>
                    {r.reasonNote && <p className="text-[12px] text-[#68737d] max-w-[240px] break-words">{r.reasonNote}</p>}
                  </>
                ) : (
                  <button type="button" className={LINK} aria-label={`Add the reason ${r.name || 'this lead'} was lost`} onClick={() => { setReasonFor(r); setNote('') }}>Add reason</button>
                )}
              </td>
              <td className={`${cell} whitespace-nowrap`} title={r.lostAt ? formatDateTime(r.lostAt) : 'Moved to Lost before stage history was kept'}>
                {r.lostAt ? timeAgo(r.lostAt) : <span className="text-[#87929d]">Not recorded</span>}
                {r.lostBy && <p className="text-[12px] text-[#68737d]">by {agentName(r.lostBy)}</p>}
              </td>
              <td className={`${cell} whitespace-nowrap`}>{r.owner ? agentName(r.owner) : <span className="text-[#87929d]">Unassigned</span>}</td>
              <td className={`${cell} whitespace-nowrap`} title={r.lastContactAt ? formatDateTime(r.lastContactAt) : undefined}>
                {r.lastContactAt ? timeAgo(r.lastContactAt) : <span className="text-[#87929d]">Never</span>}
              </td>
              <td className={`${cell} whitespace-nowrap`}>
                <div className="flex items-center gap-2">
                  <LeadLink id={r.id} openLead={openLead} className={BTN_PLAIN} label={`Open ${r.name || 'this lead'}`}><ExternalLink size={14} aria-hidden />Open</LeadLink>
                  <button type="button" className={BTN_PLAIN} aria-label={`Recover ${r.name || 'this lead'}`} onClick={() => { setRecover(r); setNote('') }}><Undo2 size={14} aria-hidden />Recover</button>
                </div>
              </td>
            </tr>
          )
        })}
      </Table>
    )
  }

  const filtersOff = status === 'unavailable'

  return (
    <main className="flex-1 min-w-0 overflow-y-auto">
      <PageHead title="Lost" sub={sub} actions={
        <button type="button" className={BTN_PLAIN} onClick={() => void refresh()} disabled={refreshing || filtersOff}>
          <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />{refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      } />
      <div className="px-6 pb-10">
        {!filtersOff && (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <select aria-label="Site" className={selectCls(!!site)} value={site} onChange={(e) => setSite(e.target.value)}>
                <option value="">All sites</option>
                {(opts?.sites ?? []).map((s) => <option key={s.siteId} value={s.siteId}>{s.name}</option>)}
              </select>
              {!data?.ownLeadsOnly && (
                <select aria-label="Owner" className={selectCls(!!owner)} value={owner} onChange={(e) => setOwner(e.target.value)}>
                  <option value="">Everyone</option>
                  <option value="__unassigned__">Unassigned</option>
                  {(opts?.owners ?? []).map((o) => <option key={o} value={o}>{agentName(o)}</option>)}
                </select>
              )}
              <select aria-label="When it was lost" className={selectCls(!!age)} value={age} onChange={(e) => setAge(e.target.value)}>
                {AGES.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
              </select>
              <select aria-label="How far back to look" className={selectCls(days !== 365)} value={days} onChange={(e) => setDays(Number(e.target.value))}>
                {WINDOWS.map((w) => <option key={w.days} value={w.days}>{w.label}</option>)}
              </select>
            </div>

            <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="Reason">
              <ReasonFilter on={reason === ''} onClick={() => setReason('')} label="Any reason" n={totalAll} />
              {LOST_REASONS.map((r) => <ReasonFilter key={r.key} on={reason === r.key} onClick={() => setReason(r.key)} label={r.label} n={data?.reasonCounts[r.key] ?? 0} />)}
              <ReasonFilter on={reason === 'none'} onClick={() => setReason('none')} label="No reason given" n={data?.reasonCounts.none ?? 0} />
            </div>
          </>
        )}

        {note && (
          <div className="mb-3 flex items-center gap-2 rounded-md border border-[#b7e0d0] bg-[#edf8f4] px-3 py-2" role="status">
            <span className="min-w-0 flex-1 text-[13px] text-[#038153]">{note}</span>
            <button type="button" onClick={() => setNote('')} aria-label="Dismiss this message" className="shrink-0 w-6 h-6 rounded flex items-center justify-center text-[#038153] hover:bg-[#d7efe5]"><X size={14} aria-hidden /></button>
          </div>
        )}
        {status === 'ok' && data?.truncated && (
          <div className="mb-3"><Notice text="This window holds more leads than are read in one go, so some older ones may be missing. Choose a shorter window." /></div>
        )}

        {body}
      </div>

      {recover && data && (
        <RecoverDrawer key={recover.id} row={recover} data={data} agentName={agentName} onClose={() => setRecover(null)} onDone={done} />
      )}
      {reasonFor && (
        <ReasonDrawer key={reasonFor.id} row={reasonFor} onClose={() => setReasonFor(null)} onDone={done} />
      )}
    </main>
  )
}

function ReasonFilter({ on, onClick, label, n }: { on: boolean; onClick: () => void; label: string; n: number }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on}
      className={`h-7 px-2.5 rounded-md border text-[12px] font-medium inline-flex items-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 ${on ? 'border-[#1f73b7] bg-[#edf7ff] text-[#144a75]' : 'border-[#d8dcde] bg-white text-[#49545c] hover:bg-[#f8f9f9]'}`}>
      {label}<span className={`tabular-nums ${on ? 'text-[#144a75]' : 'text-[#68737d]'}`}>{n}</span>
    </button>
  )
}

/** What the lead was, so the drawer does not ask the member to remember the row. */
function LeadSummary({ row }: { row: LostRow }) {
  const wanted = [row.product, row.size, row.quantity && `Qty ${row.quantity}`].filter(Boolean).join(' · ')
  return (
    <div className="rounded-md border border-[#e9ebed] bg-[#f8f9f9] px-3 py-2.5">
      <p className="text-[13px] font-medium text-[#2f3941]">{row.name || 'Unnamed lead'}</p>
      <p className="text-[12px] text-[#68737d]">{row.siteName}{wanted ? ` · ${wanted}` : ''}</p>
      {row.reason && <p className="mt-1 text-[12px] text-[#68737d]">Lost: {lostReasonLabel(row.reason)}{row.reasonNote ? `. ${row.reasonNote}` : ''}</p>}
    </div>
  )
}

function RecoverDrawer({ row, data, agentName, onClose, onDone }: {
  row: LostRow; data: Data; agentName: (email: string | null) => string
  onClose: () => void; onDone: (text: string) => void
}) {
  // Only the people who work this lead's site. First choice: whoever owned it,
  // if they still can; otherwise the member recovering it.
  const agents = data.agents.filter((a) => a.sites === null || a.sites.includes(row.siteId))
  const first = agents.find((a) => a.email === (row.owner ?? '').toLowerCase())?.email
    ?? agents.find((a) => a.email === data.me.toLowerCase())?.email
    ?? agents[0]?.email ?? ''
  const [stage, setStage] = useState<RecoverStage>('follow_up')
  const [assignee, setAssignee] = useState(first)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!assignee || busy) return
    setBusy(true); setError('')
    const r = await send('/api/lost/recover', { ids: row.mergedIds, stage, assignee })
    setBusy(false)
    const moved = Array.isArray(r.json?.recovered) ? r.json.recovered.length : 0
    // The server answers per record, so a refusal can arrive with a 200.
    if (moved === 0) {
      const why = firstWhy(r.json?.failed) || firstWhy(r.json?.skipped)
      setError(r.error || (why ? `Not moved: ${why}.` : 'The lead could not be recovered. Try again.'))
      return
    }
    const left = row.mergedIds.length - moved
    onDone(`${row.name || 'The lead'} is back in ${CRM_STAGE_LABEL[stage]} with ${agentName(assignee)}.${left > 0 ? ` ${left} of this customer’s ${row.mergedIds.length} records did not move; open the lead to check them.` : ''}`)
  }

  return (
    <Drawer title="Recover lead" onClose={onClose} footer={
      <>
        <button type="button" className={BTN_PLAIN} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="zd-lost-recover" className={BTN_PRIMARY} disabled={busy || !assignee}>
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Undo2 size={14} aria-hidden />}{busy ? 'Recovering…' : 'Recover'}
        </button>
      </>
    }>
      <form id="zd-lost-recover" onSubmit={submit} className="space-y-4" noValidate>
        <LeadSummary row={row} />
        <div>
          <label htmlFor="zd-lost-stage" className={LABEL}>Move to</label>
          <select id="zd-lost-stage" className={INPUT} value={stage} autoFocus disabled={busy} onChange={(e) => setStage(e.target.value as RecoverStage)}>
            {RECOVER_STAGES.map((s) => <option key={s} value={s}>{CRM_STAGE_LABEL[s]}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor="zd-lost-assignee" className={LABEL}>Assign to</label>
          <select id="zd-lost-assignee" className={INPUT} value={assignee} disabled={busy || data.ownLeadsOnly || agents.length === 0} onChange={(e) => setAssignee(e.target.value)}>
            {agents.length === 0 && <option value="">Nobody works this site</option>}
            {agents.map((a) => <option key={a.email} value={a.email}>{a.name}</option>)}
          </select>
          {data.ownLeadsOnly && <p className="mt-1 text-[12px] text-[#68737d]">On your account a recovered lead comes back to you.</p>}
        </div>
        <p className="text-[12px] text-[#68737d]">
          The lead leaves Lost, goes to that person, and a note on its timeline says who recovered it.
          {row.mergedIds.length > 1 && ` This customer has ${row.mergedIds.length} records; all of them move.`}
        </p>
        <Notice text={error} bad />
      </form>
    </Drawer>
  )
}

function ReasonDrawer({ row, onClose, onDone }: { row: LostRow; onClose: () => void; onDone: (text: string) => void }) {
  const [reason, setReason] = useState<LostReason | ''>('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!reason) { setError('Choose a reason first.'); return }
    setBusy(true); setError('')
    const r = await send('/api/lost/reason', { ids: row.mergedIds, reason, note: note.trim() })
    setBusy(false)
    const saved = Array.isArray(r.json?.saved) ? r.json.saved.length : 0
    // `ok` in the body is false when no record took the reason, even on a 200.
    if (!r.ok || saved === 0) {
      const why = firstWhy(r.json?.skipped)
      setError(r.error || (why ? `Not saved: ${why}.` : 'The reason could not be saved. Try again.'))
      return
    }
    onDone(`The reason for ${row.name || 'the lead'} was saved.`)
  }

  return (
    <Drawer title="Why was it lost?" onClose={onClose} footer={
      <>
        <button type="button" className={BTN_PLAIN} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="zd-lost-reason" className={BTN_PRIMARY} disabled={busy || !reason}>
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}{busy ? 'Saving…' : 'Save reason'}
        </button>
      </>
    }>
      <form id="zd-lost-reason" onSubmit={submit} className="space-y-4" noValidate>
        <LeadSummary row={row} />
        <fieldset disabled={busy}>
          <legend className={LABEL}>Reason</legend>
          <div className="grid gap-y-1">
            {LOST_REASONS.map((r, i) => (
              <label key={r.key} className={`flex items-center gap-2 rounded px-2 py-1.5 text-[13px] cursor-pointer ${reason === r.key ? 'bg-[#edf7ff]' : 'hover:bg-[#f8f9f9]'}`}>
                <input type="radio" name="zd-lost-screen-reason" value={r.key} checked={reason === r.key} autoFocus={i === 0}
                  onChange={() => { setReason(r.key); setError('') }} className="accent-[#1f73b7]" />
                <span>{r.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div>
          <label htmlFor="zd-lost-note" className={LABEL}>Note (optional)</label>
          <input id="zd-lost-note" className={INPUT} value={note} maxLength={MAX_LOST_NOTE} disabled={busy}
            placeholder="For example: needed 14 x 14 x 12, which we cannot make" onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className="text-[12px] text-[#68737d]">The reason is also added to the lead’s timeline as a note.</p>
        <Notice text={error} bad />
      </form>
    </Drawer>
  )
}
