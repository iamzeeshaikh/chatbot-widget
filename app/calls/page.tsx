'use client'

// Calls — /calls (packaging; ZeeDesk has its own #calls screen). Two tabs:
// "Missed" (the default, below) and "Dialled" (?tab=dialled, every call a
// member placed — app/calls/DialledTab.tsx). The page was "Missed calls" until
// 19 Dec 2026, when agents asked where the calls they dial themselves had gone:
// those were only on each lead's timeline.
//
// Missed:
// Every inbound call nobody answered in the last 60 days, newest first, one row
// per call: when, who, which website and which of our numbers they rang, what
// they asked for before, owner and stage, how often the number rang, the
// voicemail, and whether anybody called back or replied another way since.
// Ported from WizPack's /calls (10 Dec 2026). Read-only apart from the call
// itself, placed the same way the record does (browser softphone first, else
// ring the agent's own phone). Data and access: /api/calls/missed →
// lib/missedcalls.ts.

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, Lock, Phone, PhoneMissed, RefreshCw, TriangleAlert, Voicemail } from 'lucide-react'
import { formatDateTime, pktDayKey, pktDayKeyOffset, timeAgo } from '@/lib/datetime'
import { callDurationLabel } from '@/lib/call'
import { requestBrowserCall } from '@/lib/softphonebus'
import type { MissedCallRow, MissedCallsResult } from '@/lib/missedcalls'
import DialledTab from './DialledTab'

type Data = MissedCallsResult & { isAdmin: boolean }
type View = 'open' | 'all' | 'spam'

const BTN = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40'
const SELECT = 'rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs text-gray-800'
const isOpen = (r: MissedCallRow) => !r.callback && !r.notALead

type Tab = 'missed' | 'dialled'

// useSearchParams needs a Suspense boundary for the static build.
export default function CallsPageRoute() {
  return <Suspense fallback={<main className="min-h-screen bg-gray-100 p-6 text-sm text-gray-500">Loading…</main>}><CallsPage /></Suspense>
}

function CallsPage() {
  const router = useRouter()
  const search = useSearchParams()
  // Missed stays the default: it is the list somebody has to act on.
  const tab: Tab = search.get('tab') === 'dialled' ? 'dialled' : 'missed'
  const pick = (t: Tab) => router.replace(t === 'dialled' ? '/calls?tab=dialled' : '/calls', { scroll: false })
  const tabs = <Tabs tab={tab} onPick={pick} />
  return tab === 'dialled' ? <DialledTab tabs={tabs} Shell={Shell} /> : <MissedCallsPage tabs={tabs} />
}

function Tabs({ tab, onPick }: { tab: Tab; onPick: (t: Tab) => void }) {
  return (
    <div role="tablist" aria-label="Calls" className="flex items-center gap-1">
      {([['missed', 'Missed'], ['dialled', 'Dialled']] as const).map(([k, label]) => (
        <a key={k} role="tab" aria-selected={tab === k} href={k === 'dialled' ? '/calls?tab=dialled' : '/calls'}
          onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); onPick(k) }}
          className={`rounded-lg px-3 py-1.5 text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${tab === k ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}>
          {label}
        </a>
      ))}
    </div>
  )
}

function MissedCallsPage({ tabs }: { tabs: React.ReactNode }) {
  const router = useRouter()
  const [data, setData] = useState<Data | null>(null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'error' | 'unavailable'>('loading')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [view, setView] = useState<View>('open')
  const [site, setSite] = useState('')
  const [q, setQ] = useState('')
  const [calling, setCalling] = useState('')
  const [callMsg, setCallMsg] = useState<{ sid: string; text: string; error: boolean } | null>(null)

  const load = useCallback(async () => {
    const res = await fetch('/api/calls/missed').catch(() => null)
    if (!res) { setError('Could not reach the server.'); setStatus('error'); return }
    if (res.status === 401) { window.location.href = '/login'; return }
    if (res.status === 403) { setStatus('unavailable'); return }
    const body = await res.json().catch(() => null)
    if (!res.ok || !body) { setError(body?.error || 'Missed calls could not load.'); setStatus('error'); return }
    setData(body as Data)
    setStatus('ok'); setError('')
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }

  const term = q.trim().toLowerCase()
  const scoped = useMemo(() => (data?.rows ?? []).filter((r) => {
    if (site && r.siteId !== site) return false
    if (term && !`${r.name} ${r.email} ${r.phone} ${r.domain} ${r.product} ${r.enquiry} ${r.ownerName}`.toLowerCase().includes(term)) return false
    return true
  }), [data, site, term])
  const counts = useMemo(() => ({
    open: scoped.filter(isOpen).length,
    all: scoped.filter((r) => !r.notALead).length,
    spam: scoped.filter((r) => r.notALead).length,
  }), [scoped])
  const rows = useMemo(() => scoped.filter((r) => (view === 'spam' ? r.notALead : view === 'open' ? isOpen(r) : !r.notALead)), [scoped, view])
  const kpis = useMemo(() => {
    const real = (data?.rows ?? []).filter((r) => !r.notALead)
    const today = pktDayKey(new Date())
    const weekFrom = pktDayKeyOffset(-6)
    return {
      open: real.filter(isOpen).length,
      today: real.filter((r) => pktDayKey(r.at) === today).length,
      week: real.filter((r) => pktDayKey(r.at) >= weekFrom).length,
    }
  }, [data])

  const openLead = (r: MissedCallRow) => (e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault(); router.push(`/leads/${encodeURIComponent(r.leadId)}`)
  }
  const callBack = async (r: MissedCallRow) => {
    setCallMsg(null)
    if (requestBrowserCall({ leadId: r.leadId, leadName: r.name || 'Caller' })) {
      setCallMsg({ sid: r.sid, text: 'Calling from this tab.', error: false })
      return
    }
    setCalling(r.sid)
    const res = await fetch(`/api/leads/${encodeURIComponent(r.leadId)}/call`, { method: 'POST' }).catch(() => null)
    const d = res ? await res.json().catch(() => ({})) : {}
    setCalling('')
    if (!res || !res.ok) setCallMsg({ sid: r.sid, text: d?.error || 'The call could not be placed.', error: true })
    else setCallMsg({ sid: r.sid, text: 'Your phone rings first, then the customer.', error: false })
  }

  if (status === 'unavailable') {
    return (
      <Shell tabs={tabs}>
        <div className="max-w-md mx-auto mt-16 bg-white border border-gray-200 rounded-2xl p-6 text-center">
          <Lock className="mx-auto w-6 h-6 text-gray-400" aria-hidden />
          <p className="mt-3 text-sm font-semibold text-gray-900">Missed calls are not part of this dashboard</p>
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
          <p className="mt-3 text-sm font-semibold text-gray-900">{error || 'Missed calls could not load.'}</p>
          <button type="button" onClick={() => { setStatus('loading'); void load() }} className={`${BTN} mt-4 bg-gray-900 text-white hover:bg-gray-800`}>Try again</button>
        </div>
      </Shell>
    )
  }

  const filtersOn = !!site || !!term
  return (
    <Shell tabs={tabs} subtitle={`Calls nobody answered in the last ${data?.windowDays ?? 60} days, newest first. Call back from here or open the lead.`}
      actions={
        <>
        {/* /calls/ready: who can receive a call right now (lib/callready.ts). */}
        <Link href="/calls/ready" data-testid="calls-ready-link" className={`${BTN} border border-gray-300 bg-white text-gray-700 hover:bg-gray-50`}>
          Who can receive calls
        </Link>
        <button type="button" onClick={refresh} disabled={refreshing || !data} className={`${BTN} border border-gray-300 bg-white text-gray-700 hover:bg-gray-50`}>
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden /> Refresh
        </button>
        </>
      }>
      <div className="grid grid-cols-3 gap-2 mb-3 max-w-xl">
        <Kpi label="Not called back" value={data ? kpis.open : '…'} warn={kpis.open > 0} />
        <Kpi label="Today (Karachi)" value={data ? kpis.today : '…'} />
        <Kpi label="Last 7 days" value={data ? kpis.week : '…'} />
      </div>

      <div className="flex flex-wrap items-center gap-2 mb-3">
        {([['open', 'Not called back', counts.open], ['all', 'All', counts.all], ['spam', 'Not a lead', counts.spam]] as const).map(([k, label, n]) => (
          <button key={k} type="button" onClick={() => setView(k)} aria-pressed={view === k}
            className={`${BTN} ${view === k ? 'bg-gray-900 text-white' : 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`}>
            {label}<span className={`tabular-nums ${view === k ? 'text-white' : 'text-gray-500'}`}>{data ? n : '…'}</span>
          </button>
        ))}
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, number, product" aria-label="Search"
          className={`${SELECT} w-56`} />
        <select aria-label="Website" className={SELECT} value={site} onChange={(e) => setSite(e.target.value)}>
          <option value="">All websites</option>
          {(data?.sites ?? []).map((s) => <option key={s.siteId} value={s.siteId}>{s.domain}</option>)}
        </select>
        {filtersOn && <button type="button" className="text-xs font-semibold text-blue-700 hover:underline" onClick={() => { setSite(''); setQ('') }}>Clear filters</button>}
      </div>

      {data?.capped && <p className="mb-2 text-xs text-amber-800">There were more calls than one read allows, so the oldest may be missing.</p>}
      {status === 'loading' || !data ? (
        <p className="text-sm text-gray-500">Loading…</p>
      ) : rows.length === 0 ? (
        <div className="bg-white border border-gray-200 rounded-2xl p-6 text-center">
          <PhoneMissed className="mx-auto w-6 h-6 text-gray-400" aria-hidden />
          <p className="mt-2 text-sm font-semibold text-gray-900">{view === 'open' ? 'Every missed call has been called back' : view === 'spam' ? 'No missed calls marked "not a lead"' : 'No missed calls'}</p>
          <p className="mt-1 text-xs text-gray-500">{filtersOn ? 'Clear the filters to see every call.' : view === 'open' ? 'Pick All to see the ones already called back.' : ''}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {rows.map((r) => (
            <CallRow key={r.sid} r={r} onOpen={openLead(r)} onCall={() => void callBack(r)} calling={calling === r.sid}
              msg={callMsg?.sid === r.sid ? callMsg : null} />
          ))}
        </ul>
      )}
      {data && rows.length > 0 && <p className="mt-3 text-xs text-gray-500">{rows.length} call{rows.length === 1 ? '' : 's'} shown</p>}
    </Shell>
  )
}

function Kpi({ label, value, warn }: { label: string; value: number | string; warn?: boolean }) {
  return (
    <div className="bg-white border border-gray-200 rounded-xl px-3 py-2">
      <p className="text-[11px] text-gray-500">{label}</p>
      <p className={`text-lg font-bold tabular-nums ${warn ? 'text-amber-700' : 'text-gray-900'}`}>{value}</p>
    </div>
  )
}

function CallRow({ r, onOpen, onCall, calling, msg }: {
  r: MissedCallRow; onOpen: (e: React.MouseEvent) => void; onCall: () => void; calling: boolean
  msg: { text: string; error: boolean } | null
}) {
  const href = `/leads/${encodeURIComponent(r.leadId)}`
  const vmLen = callDurationLabel(r.duration)
  return (
    <li className={`bg-white border rounded-xl p-3 grid gap-3 md:grid-cols-[180px_minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1.2fr)] text-xs ${r.notALead ? 'border-gray-200 opacity-75' : 'border-gray-200'}`}>
      <div className="flex flex-col gap-0.5">
        <b className="text-gray-900">{formatDateTime(r.at)}</b>
        <span className="text-gray-500">{timeAgo(r.at)}</span>
        <span className={`inline-flex items-center gap-1 font-semibold ${r.kind === 'voicemail' ? 'text-violet-700' : 'text-red-700'}`}>
          {r.kind === 'voicemail'
            ? <><Voicemail className="w-3.5 h-3.5" aria-hidden />Voicemail{vmLen ? ` · ${vmLen}` : ''}</>
            : <><PhoneMissed className="w-3.5 h-3.5" aria-hidden />No message left</>}
        </span>
      </div>

      <div className="flex flex-col gap-0.5 min-w-0">
        <a href={href} onClick={onOpen} className="text-sm font-semibold text-blue-700 hover:underline truncate">{r.name || 'Unknown caller'}</a>
        <span className="flex items-center gap-2 flex-wrap">
          {r.phone ? <span className="tabular-nums text-gray-700">{r.phone}</span> : <span className="text-gray-400">No number</span>}
          {r.phone && (
            <button type="button" disabled={calling} onClick={onCall} className={`${BTN} !px-2 !py-1 border border-gray-300 bg-white text-gray-700 hover:bg-gray-50`}>
              <Phone className="w-3.5 h-3.5" aria-hidden />{calling ? 'Calling…' : 'Call back'}
            </button>
          )}
        </span>
        {msg && <span role={msg.error ? 'alert' : 'status'} className={msg.error ? 'text-red-700' : 'text-green-700'}>{msg.text}</span>}
        {r.email && <span className="text-gray-500 truncate">{r.email}</span>}
        <span className="flex flex-wrap gap-1">
          {r.newCaller ? <Tag tone="blue">New caller: this call opened the lead</Tag>
            : r.repeatCaller ? <Tag>Called before: their earlier call opened the lead</Tag>
            : <Tag>Existing lead{r.leadCreatedAt && r.leadCreatedAt < r.at ? ` since ${formatDateTime(r.leadCreatedAt)}` : ''}</Tag>}
          {r.notALead && <Tag tone="amber">Not a lead</Tag>}
        </span>
      </div>

      <div className="flex flex-col gap-0.5 min-w-0">
        <span className="font-semibold text-gray-900 truncate">{r.domain || r.siteName}</span>
        {r.siteStatus !== 'confirmed' && (
          <span className="text-amber-800" title={r.siteNote}>{r.siteStatus === 'guess' ? 'Website is a best guess' : 'Website not identified'}</span>
        )}
        <span className="text-gray-500">Rang {r.line ? <b className="tabular-nums text-gray-700">{r.line}</b> : 'our number (not recorded)'}</span>
      </div>

      <div className="flex flex-col gap-0.5 min-w-0">
        {(r.product || r.quantity) && <span>{r.product && <b>{r.product}</b>}{r.product && r.quantity ? ' · ' : ''}{r.quantity && <>Qty {r.quantity}</>}</span>}
        {r.enquiry ? <span className="text-gray-600 line-clamp-2">&ldquo;{r.enquiry}&rdquo;</span>
          : !r.product && <span className="text-gray-400">No enquiry before this call</span>}
        <span className="text-gray-700">{r.ownerName || <span className="text-gray-400">Unassigned</span>} · {r.stageLabel}</span>
        <span className="text-gray-500">{r.callsFromNumber <= 1 ? 'Rang once in 60 days' : `Rang ${r.callsFromNumber} times in 60 days${r.missedFromNumber !== r.callsFromNumber ? `, ${r.missedFromNumber} missed` : ''}`}</span>
      </div>

      <div className="flex flex-col gap-1 min-w-0">
        {r.callback ? (
          <span className="font-semibold text-green-700">Called back by {r.callback.byName} · {formatDateTime(r.callback.at)}{r.callback.outcome ? ` (${r.callback.outcome}${r.callback.logged ? ', logged' : ''})` : ''}</span>
        ) : (
          <span className="font-semibold text-amber-700">Not called back</span>
        )}
        {r.otherReplies.map((x, i) => (
          <span key={i} className="text-gray-500">{x.channel === 'email' ? 'Emailed' : 'WhatsApp sent'}{x.byName ? ` by ${x.byName}` : ''} · {formatDateTime(x.at)}</span>
        ))}
        {!r.callback && r.otherReplies.length === 0 && <span className="text-gray-400">No email or WhatsApp since</span>}
        {r.recordingSid && (
          <audio controls preload="none" className="w-full h-8"
            src={`/api/leads/${encodeURIComponent(r.leadId)}/call/recording?sid=${encodeURIComponent(r.recordingSid)}`} />
        )}
        <a href={href} onClick={onOpen} className="text-blue-700 font-semibold hover:underline">Open lead</a>
      </div>
    </li>
  )
}

function Tag({ children, tone }: { children: React.ReactNode; tone?: 'blue' | 'amber' }) {
  const cls = tone === 'blue' ? 'bg-blue-100 text-blue-700' : tone === 'amber' ? 'bg-amber-100 text-amber-800' : 'bg-gray-100 text-gray-700'
  return <span className={`inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ${cls}`}>{children}</span>
}

type ShellProps = { children: React.ReactNode; subtitle?: string; actions?: React.ReactNode; tabs?: React.ReactNode }

function Shell({ children, subtitle, actions, tabs }: ShellProps) {
  return (
    <div className="min-h-screen bg-gray-100">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-gray-200">
        <div className="max-w-[1400px] mx-auto px-3 sm:px-5 py-2.5 flex items-center gap-3 flex-wrap">
          <Link href="/" className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100" aria-label="Back to the dashboard">
            <ArrowLeft className="w-4 h-4" aria-hidden />
          </Link>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-gray-900 leading-tight">Calls</h1>
            {subtitle && <p className="text-[11px] text-gray-500 leading-tight">{subtitle}</p>}
          </div>
          {tabs}
          <div className="ml-auto flex items-center gap-2">{actions}</div>
        </div>
      </header>
      <main className="max-w-[1400px] mx-auto px-3 sm:px-5 py-4">{children}</main>
    </div>
  )
}
