'use client'

// ZeeDesk: Missed calls (#calls). Every inbound call nobody answered in the
// last 60 days, newest first, with whether anybody called back — the same list
// and the same route (/api/calls/missed → lib/missedcalls.ts) as the other
// dashboard's /calls. The server decides whose calls are shown (this desk's
// own sites, the lead access rule, masked contacts); nothing here filters by
// workspace. The one action is the call itself, placed the way the record
// places it: this tab's softphone first, else the agent's own phone.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Phone, PhoneMissed, RefreshCw, Voicemail } from 'lucide-react'
import { formatDateTime, pktDayKey, pktDayKeyOffset, timeAgo } from '@/lib/datetime'
import { callDurationLabel } from '@/lib/call'
import { requestBrowserCall } from '@/lib/softphonebus'
import type { MissedCallRow, MissedCallsResult } from '@/lib/missedcalls'
import { BTN_PLAIN, Chip, Empty, LeadLink, Notice, PageHead, SELECT, INPUT, Table, type ZdScreenProps } from '../ui'

type Data = MissedCallsResult & { isAdmin: boolean }
type View = 'open' | 'all' | 'spam'
const isOpen = (r: MissedCallRow) => !r.callback && !r.notALead
const LINK = 'text-left font-medium text-[#1f73b7] hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded'
const cell = 'px-4 py-2.5 align-top text-[#49545c]'

/** Server messages are written for the other dashboard; nothing here names it. */
const clean = (t: unknown) => (typeof t === 'string' ? t.replace(/\bzeeops\b/gi, 'this app').trim() : '')

export default function MissedCalls({ openLead }: ZdScreenProps) {
  const [data, setData] = useState<Data | null>(null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'error' | 'unavailable'>('loading')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [view, setView] = useState<View>('open')
  const [site, setSite] = useState('')
  const [q, setQ] = useState('')
  const [calling, setCalling] = useState('')
  const [msg, setMsg] = useState<{ sid: string; text: string; bad: boolean } | null>(null)

  const load = useCallback(async () => {
    const res = await fetch('/api/calls/missed').catch(() => null)
    if (!res) { setError('Could not reach the server. Check your connection and try again.'); setStatus('error'); return }
    if (res.status === 401) { window.location.href = '/login'; return }
    if (res.status === 403) { setStatus('unavailable'); return }
    const body = await res.json().catch(() => null)
    if (!res.ok || !body) { setError(clean(body?.error) || 'Missed calls could not be loaded.'); setStatus('error'); return }
    setData(body as Data); setStatus('ok'); setError('')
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
    return { open: real.filter(isOpen).length, today: real.filter((r) => pktDayKey(r.at) === today).length, week: real.filter((r) => pktDayKey(r.at) >= weekFrom).length }
  }, [data])

  const callBack = async (r: MissedCallRow) => {
    setMsg(null)
    if (requestBrowserCall({ leadId: r.leadId, leadName: r.name || 'Caller' })) { setMsg({ sid: r.sid, text: 'Calling from this tab.', bad: false }); return }
    setCalling(r.sid)
    const res = await fetch(`/api/leads/${encodeURIComponent(r.leadId)}/call`, { method: 'POST' }).catch(() => null)
    const d = res ? await res.json().catch(() => ({})) : {}
    setCalling('')
    if (!res || !res.ok) setMsg({ sid: r.sid, text: clean(d?.error) || 'The call could not be placed.', bad: true })
    else setMsg({ sid: r.sid, text: 'Your phone rings first, then the customer.', bad: false })
  }

  const sub = status === 'unavailable' ? 'Calls are not part of this desk.'
    : data ? `${kpis.open} not called back · ${kpis.today} today · ${kpis.week} in the last 7 days. Calls nobody answered in the last ${data.windowDays} days.`
    : 'Loading…'

  return (
    <main className="flex-1 min-w-0 overflow-y-auto">
      <PageHead title="Missed calls" sub={sub} actions={
        <>
          {/* /calls/ready: who can receive a call right now (lib/callready.ts). */}
          <a href="/calls/ready" className={BTN_PLAIN} data-testid="calls-ready-link">Who can receive calls</a>
          <button type="button" className={BTN_PLAIN} onClick={() => void refresh()} disabled={refreshing || status === 'unavailable'}>
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />{refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </>
      } />
      <div className="px-6 pb-10">
        {status === 'unavailable' ? <Empty text="Missed calls are not part of this desk." />
          : status === 'error' ? (
            <div className="space-y-2"><Notice text={error} bad /><button type="button" className={BTN_PLAIN} onClick={() => { setStatus('loading'); void load() }}>Try again</button></div>
          ) : (
            <>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                {([['open', 'Not called back', counts.open], ['all', 'All', counts.all], ['spam', 'Not a lead', counts.spam]] as const).map(([k, label, n]) => (
                  <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}
                    className={`h-8 px-3 rounded-md border text-[13px] inline-flex items-center gap-1.5 ${view === k ? 'border-[#1f73b7] bg-[#edf7ff] text-[#144a75] font-medium' : 'border-[#d8dcde] bg-white text-[#2f3941]'}`}>
                    {label}<span className="tabular-nums text-[#68737d]">{data ? n : '…'}</span>
                  </button>
                ))}
                <input type="search" aria-label="Search" placeholder="Search name, number, product" value={q} onChange={(e) => setQ(e.target.value)} className={`${INPUT} !w-56 !h-8`} />
                <select aria-label="Website" className={`${SELECT} !h-8`} value={site} onChange={(e) => setSite(e.target.value)}>
                  <option value="">All websites</option>
                  {(data?.sites ?? []).map((s) => <option key={s.siteId} value={s.siteId}>{s.domain}</option>)}
                </select>
              </div>
              {data?.capped && <Notice text="There were more calls than one read allows, so the oldest may be missing." />}
              {!data ? <Empty text="Loading missed calls…" />
                : rows.length === 0 ? <Empty text={view === 'open' ? 'Every missed call has been called back.' : view === 'spam' ? 'No missed calls marked "not a lead".' : 'No missed calls.'} />
                : (
                  <Table head={['When', 'Caller', 'Website', 'Asked for', 'Called back?']}>
                    {rows.map((r) => {
                      const vm = callDurationLabel(r.duration)
                      return (
                        <tr key={r.sid} className="border-t border-[#e9ebed]">
                          <td className={`${cell} whitespace-nowrap`}>
                            <p className="text-[#2f3941]" title={formatDateTime(r.at)}>{formatDateTime(r.at)}</p>
                            <p className="text-[12px] text-[#87929d]">{timeAgo(r.at)}</p>
                            <p className="mt-0.5 inline-flex items-center gap-1 text-[12px]">
                              {r.kind === 'voicemail' ? <><Voicemail size={13} aria-hidden />Voicemail{vm ? ` · ${vm}` : ''}</> : <><PhoneMissed size={13} aria-hidden className="text-[#cc3340]" />No message left</>}
                            </p>
                          </td>
                          <td className={`${cell} min-w-[200px]`}>
                            <LeadLink id={r.leadId} openLead={openLead} className={LINK} title="Open the full record">{r.name || 'Unknown caller'}</LeadLink>
                            <p className="tabular-nums">{r.phone || <span className="text-[#87929d]">No number</span>}</p>
                            {r.email && <p className="text-[12px] text-[#68737d] truncate max-w-[240px]">{r.email}</p>}
                            <div className="mt-1 flex flex-wrap gap-1">
                              {r.newCaller ? <Chip tone="blue">New caller</Chip> : r.repeatCaller ? <Chip>Called before</Chip> : <Chip>Existing lead</Chip>}
                              {r.notALead && <Chip tone="amber">Not a lead</Chip>}
                            </div>
                            {r.phone && (
                              <button type="button" className={`${BTN_PLAIN} mt-1.5`} disabled={calling === r.sid} onClick={() => void callBack(r)}>
                                <Phone size={14} aria-hidden />{calling === r.sid ? 'Calling…' : 'Call back'}
                              </button>
                            )}
                            {msg?.sid === r.sid && <Notice text={msg.text} bad={msg.bad} />}
                          </td>
                          <td className={`${cell} min-w-[160px]`}>
                            <p className="text-[#2f3941]">{r.domain || r.siteName}</p>
                            {r.siteStatus !== 'confirmed' && <p className="text-[12px] text-[#ad5918]" title={r.siteNote}>{r.siteStatus === 'guess' ? 'Website is a best guess' : 'Website not identified'}</p>}
                            <p className="text-[12px] text-[#68737d]">Rang {r.line ?? 'our number (not recorded)'}</p>
                          </td>
                          <td className={`${cell} min-w-[200px]`}>
                            {(r.product || r.quantity) && <p>{r.product}{r.product && r.quantity ? ' · ' : ''}{r.quantity && `Qty ${r.quantity}`}</p>}
                            {r.enquiry ? <p className="text-[12px] text-[#68737d] max-w-[280px] line-clamp-2">&ldquo;{r.enquiry}&rdquo;</p> : !r.product && <p className="text-[12px] text-[#87929d]">No enquiry before this call</p>}
                            <p className="text-[12px]">{r.ownerName || <span className="text-[#87929d]">Unassigned</span>} · {r.stageLabel}</p>
                            <p className="text-[12px] text-[#68737d]">{r.callsFromNumber <= 1 ? 'Rang once in 60 days' : `Rang ${r.callsFromNumber} times in 60 days${r.missedFromNumber !== r.callsFromNumber ? `, ${r.missedFromNumber} missed` : ''}`}</p>
                          </td>
                          <td className={`${cell} min-w-[220px]`}>
                            {r.callback
                              ? <p className="text-[#038153]">Called back by {r.callback.byName} · {formatDateTime(r.callback.at)}{r.callback.outcome ? ` (${r.callback.outcome}${r.callback.logged ? ', logged' : ''})` : ''}</p>
                              : <p className="font-medium text-[#ad5918]">Not called back</p>}
                            {r.otherReplies.map((x, i) => <p key={i} className="text-[12px] text-[#68737d]">{x.channel === 'email' ? 'Emailed' : 'WhatsApp sent'}{x.byName ? ` by ${x.byName}` : ''} · {formatDateTime(x.at)}</p>)}
                            {r.recordingSid && <audio controls preload="none" className="mt-1 w-full h-8" src={`/api/leads/${encodeURIComponent(r.leadId)}/call/recording?sid=${encodeURIComponent(r.recordingSid)}`} />}
                          </td>
                        </tr>
                      )
                    })}
                  </Table>
                )}
            </>
          )}
      </div>
    </main>
  )
}
