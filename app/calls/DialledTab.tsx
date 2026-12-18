'use client'

// The "Dialled" tab of /calls: every call a member placed in the last 60 days,
// newest first — from a lead's record, the browser softphone, the dial pad, or
// logged by hand. An agent sees their own calls; an admin sees everyone's and
// can pick one agent. Read-only. Data and access: /api/calls/dialled →
// lib/dialledcalls.ts (fold and scope rule: lib/dialledcallcore.ts).

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Lock, PhoneOutgoing, RefreshCw, TriangleAlert } from 'lucide-react'
import { formatDateTime, pktDayKey, timeAgo } from '@/lib/datetime'
import { callDurationLabel } from '@/lib/call'
import type { DialledCallRow, DialledCallsResult } from '@/lib/dialledcalls'
import type { DialledOutcome } from '@/lib/dialledcallcore'

type Data = DialledCallsResult & { isAdmin: boolean }
type ShellLike = (p: { children: React.ReactNode; subtitle?: string; actions?: React.ReactNode; tabs?: React.ReactNode }) => React.ReactElement

const BTN = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40'
const SELECT = 'rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs text-gray-800'

const OUTCOME_TONE: Record<DialledOutcome, string> = {
  answered: 'text-green-700',
  'no-answer': 'text-amber-700',
  busy: 'text-amber-700',
  voicemail: 'text-violet-700',
  failed: 'text-red-700',
  cancelled: 'text-gray-600',
  ringing: 'text-blue-700',
  unknown: 'text-gray-500',
}

/** "1h 4m" for the KPI strip, where seconds are noise. */
function talkTime(seconds: number): string {
  if (seconds < 60) return seconds > 0 ? `${seconds}s` : '0m'
  const h = Math.floor(seconds / 3600)
  const m = Math.floor((seconds % 3600) / 60)
  return h > 0 ? `${h}h ${m}m` : `${m}m`
}

export default function DialledTab({ tabs, Shell }: { tabs: React.ReactNode; Shell: ShellLike }) {
  const router = useRouter()
  const [data, setData] = useState<Data | null>(null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'error' | 'unavailable'>('loading')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [agent, setAgent] = useState('')
  const [outcome, setOutcome] = useState<'' | DialledOutcome>('')
  const [site, setSite] = useState('')
  const [q, setQ] = useState('')

  // One read; the agent / outcome / site filters narrow it here. The server has
  // already cut the list to what this member may see, so filtering in the
  // browser can only ever show less.
  const load = useCallback(async () => {
    const res = await fetch('/api/calls/dialled').catch(() => null)
    if (!res) { setError('Could not reach the server.'); setStatus('error'); return }
    if (res.status === 401) { window.location.href = '/login'; return }
    if (res.status === 403) { setStatus('unavailable'); return }
    const body = await res.json().catch(() => null)
    if (!res.ok || !body) { setError(body?.error || 'Dialled calls could not load.'); setStatus('error'); return }
    setData(body as Data)
    setStatus('ok'); setError('')
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }

  const term = q.trim().toLowerCase()
  const byAgent = useMemo(() => (data?.rows ?? []).filter((r) => !agent || r.by === agent), [data, agent])
  const rows = useMemo(() => byAgent.filter((r) => {
    if (outcome && r.outcome !== outcome) return false
    if (site && r.siteId !== site) return false
    if (term && !`${r.name} ${r.phone} ${r.domain} ${r.byName}`.toLowerCase().includes(term)) return false
    return true
  }), [byAgent, outcome, site, term])
  // The KPIs follow the agent filter only, so "Today" means today for whoever
  // is picked — not today among the calls that happen to match a search.
  const kpis = useMemo(() => {
    const today = pktDayKey(new Date())
    const t = byAgent.filter((r) => pktDayKey(r.at) === today)
    const answered = t.filter((r) => r.outcome === 'answered')
    return { today: t.length, answered: answered.length, talk: answered.reduce((s, r) => s + (r.duration || 0), 0) }
  }, [byAgent])

  const openLead = (r: DialledCallRow) => (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault(); router.push(`/leads/${encodeURIComponent(r.leadId)}`)
  }

  if (status === 'unavailable') {
    return (
      <Shell tabs={tabs}>
        <div className="max-w-md mx-auto mt-16 bg-white border border-gray-200 rounded-2xl p-6 text-center">
          <Lock className="mx-auto w-6 h-6 text-gray-400" aria-hidden />
          <p className="mt-3 text-sm font-semibold text-gray-900">Dialled calls are not part of this dashboard</p>
          <Link href="/" className="mt-4 inline-block text-xs font-semibold text-blue-700 hover:underline">Back to the dashboard</Link>
        </div>
      </Shell>
    )
  }
  if (status === 'error') {
    return (
      <Shell tabs={tabs}>
        <div className="max-w-md mx-auto mt-16 bg-white border border-gray-200 rounded-2xl p-6 text-center">
          <TriangleAlert className="mx-auto w-6 h-6 text-red-500" aria-hidden />
          <p className="mt-3 text-sm font-semibold text-gray-900">{error || 'Dialled calls could not load.'}</p>
          <button type="button" onClick={() => { setStatus('loading'); void load() }} className={`${BTN} mt-4 bg-gray-900 text-white hover:bg-gray-800`}>Try again</button>
        </div>
      </Shell>
    )
  }

  const isAdmin = !!data?.isAdmin
  const filtersOn = !!agent || !!outcome || !!site || !!term
  return (
    <Shell tabs={tabs}
      subtitle={`${isAdmin ? 'Every call the team placed' : 'Every call you placed'} in the last ${data?.windowDays ?? 60} days, newest first.`}
      actions={
        <button type="button" onClick={refresh} disabled={refreshing || !data} className={`${BTN} border border-gray-300 bg-white text-gray-700 hover:bg-gray-50`}>
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden /> Refresh
        </button>
      }>
      <div className="grid grid-cols-3 gap-2 mb-3 max-w-xl">
        <Kpi label="Dialled today (Karachi)" value={data ? kpis.today : '…'} />
        <Kpi label="Answered today" value={data ? kpis.answered : '…'} />
        <Kpi label="Talk time today" value={data ? talkTime(kpis.talk) : '…'} />
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        {isAdmin && (
          <select aria-label="Agent" className={SELECT} value={agent} onChange={(e) => setAgent(e.target.value)}>
            <option value="">All agents</option>
            {(data?.agents ?? []).map((a) => <option key={a.email} value={a.email}>{a.name}</option>)}
          </select>
        )}
        <select aria-label="Outcome" className={SELECT} value={outcome} onChange={(e) => setOutcome(e.target.value as '' | DialledOutcome)}>
          <option value="">Any outcome</option>
          <option value="answered">Answered</option>
          <option value="no-answer">No answer</option>
          <option value="busy">Busy</option>
          <option value="failed">Failed</option>
          <option value="cancelled">Hung up before answer</option>
          <option value="voicemail">Left a voicemail</option>
          <option value="unknown">No outcome recorded</option>
        </select>
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name or number" aria-label="Search"
          className={`${SELECT} w-52`} />
        <select aria-label="Website" className={SELECT} value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">All websites</option>
          {(data?.sites ?? []).map((s) => <option key={s.siteId} value={s.siteId}>{s.domain}</option>)}
        </select>
        {filtersOn && <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" onClick={() => { setAgent(''); setOutcome(''); setSite(''); setQ('') }}>Clear filters</button>}
      </div>

      {data?.capped && <p className="mb-2 text-xs text-amber-800">There were more calls than one read allows, so the oldest may be missing.</p>}
      {status === 'loading' || !data ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : rows.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 text-center">
          <PhoneOutgoing className="mx-auto w-6 h-6 text-gray-400" aria-hidden />
          <p className="mt-2 text-sm font-semibold text-gray-900">No dialled calls</p>
          <p className="mt-1 text-xs text-gray-500">{filtersOn ? 'Clear the filters to see every call.' : 'Calls placed from a lead, the softphone or the dial pad show here.'}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => <DialledRow key={r.key} r={r} showAgent={isAdmin} onOpen={openLead(r)} />)}
        </ul>
      )}
      {data && rows.length > 0 && <p className="mt-3 text-xs text-gray-500">{rows.length} call{rows.length === 1 ? '' : 's'} shown</p>}
    </Shell>
  )
}

function Kpi({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="bg-white border border-gray-200 rounded-xl px-3 py-2">
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className="text-lg font-bold tabular-nums text-gray-900">{value}</p>
    </div>
  )
}

function DialledRow({ r, showAgent, onOpen }: { r: DialledCallRow; showAgent: boolean; onOpen: (e: React.MouseEvent) => void }) {
  const href = `/leads/${encodeURIComponent(r.leadId)}`
  const len = callDurationLabel(r.duration)
  return (
    <li className="bg-white border border-gray-200 rounded-xl p-3 grid gap-3 md:grid-cols-[170px_minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.4fr)] text-xs" data-call={r.sid}>
      <div className="flex flex-col gap-0.5">
        <b className="text-gray-900">{formatDateTime(r.at)}</b>
        <span className="text-gray-500">{timeAgo(r.at)}</span>
      </div>

      <div className="flex flex-col gap-0.5 min-w-0">
        <span className="font-semibold text-gray-900 truncate">{showAgent ? r.byName : 'You'}</span>
        <span className="text-gray-500">{r.via === 'logged' ? 'Logged by hand' : r.via === 'browser' ? 'From the dashboard' : 'Via own phone'}</span>
      </div>

      <div className="flex flex-col gap-0.5 min-w-0">
        {r.leadHidden ? (
          <span className="text-gray-500">Lead now assigned to someone else</span>
        ) : (
          <>
            <a href={href} onClick={onOpen} className="text-sm font-semibold text-blue-700 hover:underline truncate">{r.name || r.phone || 'Unnamed lead'}</a>
            {r.phone ? <span className="tabular-nums text-gray-700">{r.phone}</span> : <span className="text-gray-400">No number on the lead</span>}
          </>
        )}
      </div>

      <div className="flex flex-col gap-0.5 min-w-0">
        <span className="font-semibold text-gray-900 truncate">{r.domain || r.siteName}</span>
      </div>

      <div className="flex flex-col gap-1 min-w-0">
        <span className={`font-semibold ${OUTCOME_TONE[r.outcome]}`}>{r.outcomeLabel}{len ? ` · ${len}` : ''}</span>
        {r.recordingSid && (
          <audio controls preload="none" className="w-full h-8" aria-label="Call recording"
            src={`/api/leads/${encodeURIComponent(r.leadId)}/call/recording?sid=${encodeURIComponent(r.recordingSid)}`} />
        )}
        {!r.leadHidden && <a href={href} onClick={onOpen} className="text-blue-700 font-semibold hover:underline">Open lead</a>}
      </div>
    </li>
  )
}
