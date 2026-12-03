'use client'

// ZeeDesk: Daily follow-ups. One day (Pakistan time) of what went out to
// customers, by people and by the assistant, what customers wrote back, who is
// still waiting for an answer, the tasks people completed, each agent's share
// and the same counts for the 14 days ending on that day.
//
//   GET /api/admin/followups?day=YYYY-MM-DD&fresh=1
//
// One payload draws the whole screen (lib/followups.ts), and it is built from
// this member's own sites only. Admins only: the server refuses everyone else
// with a 403, which is shown as "not available". Every count opens the rows
// behind it, so a new count needs its list in that payload.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, RefreshCw } from 'lucide-react'
import { formatDate, formatDateTime, formatShortDate, formatTime, pktDayKey, pktDayKeyOffset, timeAgo } from '@/lib/datetime'
import type { FollowupKind } from '@/lib/followupkinds'
import type { FollowupAgentRow, FollowupData, FollowupItem } from '@/lib/followups'
import {
  Chip, Empty, LeadLink, Notice, PageHead, short,
  BTN_PLAIN, CARD, INPUT, SELECT,
  type ZdScreenProps,
} from '../ui'

type Status = 'loading' | 'ok' | 'error' | 'unavailable'
type Tab = 'sent' | 'replies' | 'tasks'
type Filter = 'all' | 'followups' | 'people' | 'assistant' | 'answered' | 'email' | 'draft_sent' | 'whatsapp' | 'call'

// This screen's own wording for each kind of message: the shared labels are
// written for the other dashboard.
const KIND_LABEL: Record<FollowupKind, string> = {
  bot_first: 'First reply (assistant)',
  bot_followup: 'Follow-up (assistant)',
  bot_quote_fu: 'Quote follow-up (assistant)',
  bot_promo: 'Offer email (assistant)',
  bot_reply: 'Reply (assistant)',
  draft_sent: 'Assistant draft, sent by an agent',
  email: 'Email by hand',
  whatsapp: 'WhatsApp',
  whatsapp_bot: 'WhatsApp (assistant)',
  call: 'Call',
}
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'all', label: 'Everything sent' },
  { key: 'followups', label: 'Assistant follow-ups' },
  { key: 'people', label: 'By the team' },
  { key: 'assistant', label: 'Everything by the assistant' },
  { key: 'answered', label: 'Customer answered' },
  { key: 'email', label: 'Email by hand' },
  { key: 'draft_sent', label: 'Assistant drafts sent' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'call', label: 'Calls' },
]
const CHASE: FollowupKind[] = ['bot_followup', 'bot_quote_fu', 'bot_promo']
const PEOPLE: FollowupKind[] = ['draft_sent', 'email', 'whatsapp', 'call']
/** How far back the server will open a day. */
const MAX_BACK_DAYS = 45

const num = (n: number) => n.toLocaleString('en-US')
const TH = 'px-4 py-2.5 font-semibold whitespace-nowrap text-left'
const THN = 'px-4 py-2.5 font-semibold whitespace-nowrap text-right'
const TD = 'px-4 py-2.5 align-top text-[#49545c]'
const TDN = 'px-4 py-2.5 text-right tabular-nums text-[#49545c]'
const LINK = 'text-left font-medium text-[#1f73b7] hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded'
const HEAD_ROW = 'bg-[#f8f9f9] text-[11px] uppercase tracking-wide text-[#68737d]'

/** Server text is written for the other dashboard. Nothing here names it. */
const clean = (text: unknown): string => (typeof text === 'string' ? text.replace(/\bzeeops\b/gi, '').replace(/\s{2,}/g, ' ').trim() : '')

// The server leaves the agent empty, or says "bot", for what the assistant sent
// on its own. Its internal name is never printed here.
const isAssistant = (agent: string) => !agent || agent === 'bot' || agent === 'zeeops-bot'
/** Who sent a message. Nobody named means the assistant. */
const sender = (agent: string, name: string) => (isAssistant(agent) ? 'Assistant' : clean(name) || short(agent))
/** Whose customer it is. Nobody named means no agent has written to them yet. */
const ownerName = (agent: string, name: string) => (!agent || agent === 'unassigned' ? 'No agent yet' : isAssistant(agent) ? 'Assistant' : clean(name) || short(agent))
const rowName = (a: Pick<FollowupAgentRow, 'agent' | 'name'>) =>
  a.agent === 'unassigned' ? 'No agent yet' : isAssistant(a.agent) ? 'Assistant' : clean(a.name) || short(a.agent)

function shiftDay(day: string, by: number): string {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + by)
  return d.toISOString().slice(0, 10)
}
/** Noon in Pakistan on that day, so every formatter lands on the right date. */
const noon = (day: string) => `${day}T07:00:00Z`

function matches(x: FollowupItem, f: Filter): boolean {
  if (f === 'followups') return CHASE.includes(x.kind)
  if (f === 'people') return PEOPLE.includes(x.kind)
  if (f === 'assistant') return !PEOPLE.includes(x.kind)
  if (f === 'answered') return x.replied
  if (f === 'email' || f === 'draft_sent' || f === 'whatsapp' || f === 'call') return x.kind === f
  return true
}

export default function Followups({ me, openLead }: ZdScreenProps) {
  const admin = me.role === 'admin'
  const [day, setDay] = useState('')
  const [data, setData] = useState<FollowupData | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  // A day has been asked for and its answer is not here yet.
  const [pending, setPending] = useState(false)
  const [agent, setAgent] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [tab, setTab] = useState<Tab>('sent')
  const topRef = useRef<HTMLElement>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const waitingRef = useRef<HTMLDivElement>(null)
  // Only the newest request may paint: a slow answer for a day the member has
  // already left must not replace the one on screen.
  const seq = useRef(0)

  const jump = (el: HTMLElement | null) => window.setTimeout(() => el?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30)
  /** Every number on the screen opens the rows behind it. */
  const open = (to: Tab, who = '', f: Filter = 'all') => { setTab(to); setAgent(who); setFilter(f); jump(detailRef.current) }
  const openWaiting = (who = '') => { setAgent(who); jump(waitingRef.current) }

  const load = useCallback(async (fresh = false) => {
    if (!admin) return
    const mine = ++seq.current
    const q = new URLSearchParams()
    if (day) q.set('day', day)
    if (fresh) q.set('fresh', '1')
    const res = await fetch(`/api/admin/followups?${q}`).catch(() => null)
    if (mine !== seq.current) return
    if (!res) { setPending(false); setError('Could not reach the server. Check your connection and try again.'); setStatus('error'); return }
    if (res.status === 401) { window.location.href = '/login'; return }
    if (res.status === 403) { setStatus('unavailable'); return }
    const body = await res.json().catch(() => null) as FollowupData | null
    if (mine !== seq.current) return
    setPending(false)
    if (!res.ok || !body || !Array.isArray(body.items)) { setError('The follow-ups for this day could not be loaded.'); setStatus('error'); return }
    setData(body); setStatus('ok'); setError('')
  }, [admin, day])

  useEffect(() => {
    const t = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  const refresh = async () => { setRefreshing(true); await load(true); setRefreshing(false) }
  const pickDay = (next: string) => {
    setAgent(''); setFilter('all')
    // The same day again changes nothing the loader watches: ask for it afresh.
    if (next === day) { void load(true); return }
    setPending(true); setDay(next)
  }

  const today = useMemo(() => pktDayKeyOffset(0), [])
  const oldest = useMemo(() => pktDayKeyOffset(-MAX_BACK_DAYS), [])
  // The day in the picker: the one just asked for while its answer is on the
  // way, otherwise the one the server actually served (it keeps a day in range).
  const shown = (pending ? day : data?.day) || day || today
  const isToday = !!data && data.day === pktDayKey(data.generatedAt)

  const items = useMemo(
    () => (data?.items ?? []).filter((x) => (!agent || (x.agent || 'bot') === agent) && matches(x, filter)),
    [data, agent, filter],
  )
  const waiting = useMemo(() => (data?.waiting ?? []).filter((x) => !agent || (x.agent || 'unassigned') === agent), [data, agent])
  const replies = useMemo(() => (data?.replies ?? []).filter((x) => !agent || (x.agent || 'unassigned') === agent), [data, agent])
  const tasks = useMemo(() => (data?.tasks ?? []).filter((x) => !agent || x.agent === agent), [data, agent])
  const agentRow = data?.agents.find((a) => a.agent === agent)
  const agentLabel = agentRow ? rowName(agentRow) : ''

  const head = (sub: string, actions?: React.ReactNode) => <PageHead title="Daily follow-ups" sub={sub} actions={actions} />

  if (!admin || status === 'unavailable') {
    return (
      <main className="flex-1 min-w-0 overflow-y-auto">
        {head('What went out to customers on one day, and what came back.')}
        <div className="px-6 pb-10">
          <Empty text={admin ? 'Daily follow-ups are not available on this account.' : 'Daily follow-ups are for the admins of this workspace.'} />
        </div>
      </main>
    )
  }

  const t = data?.totals
  const loading = status === 'loading' && !data
  const answeredPct = t && t.botFollowups > 0 ? `${Math.round((t.followupsAnswered / t.botFollowups) * 100)}%` : 'none sent'
  const quietDay = !!data && data.agents.length === 0 && data.items.length === 0 && data.replies.length === 0 && data.tasks.length === 0
  const quietFortnight = !!data && data.trend.every((d) => d.sent === 0 && d.replies === 0)
  const dayText = formatDate(noon(shown))
  const partOf = (part: number, whole: number) => (part !== whole ? `${num(part)} of ${num(whole)}` : num(part))

  return (
    <main ref={topRef} className="flex-1 min-w-0 overflow-y-auto text-[13px] text-[#2f3941]">
      {head(`${dayText}${isToday && !pending ? ' (today so far)' : ''} · Pakistan time`,
        <>
          <button type="button" className={`${BTN_PLAIN} !px-2`} aria-label="Previous day" title="Previous day" disabled={!data || shown <= oldest} onClick={() => pickDay(shiftDay(shown, -1))}><ChevronLeft size={14} aria-hidden /></button>
          <input type="date" aria-label="Day" value={shown} min={oldest} max={today} onChange={(e) => { if (e.target.value) pickDay(e.target.value) }} className={`${INPUT} !w-auto !h-8 tabular-nums`} />
          <button type="button" className={`${BTN_PLAIN} !px-2`} aria-label="Next day" title="Next day" disabled={!data || shown >= today} onClick={() => pickDay(shiftDay(shown, 1))}><ChevronRight size={14} aria-hidden /></button>
          {data && (!isToday || pending) && <button type="button" className={BTN_PLAIN} onClick={() => pickDay(pktDayKeyOffset(0))}>Today</button>}
          <button type="button" className={BTN_PLAIN} onClick={() => void refresh()} disabled={refreshing || loading}>
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />{refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
        </>)}

      <div className={`px-6 pb-10 space-y-4 max-w-[1400px] ${pending ? 'opacity-60' : ''}`} aria-busy={pending || loading}>
        {status === 'error' ? (
          <div className="rounded-lg border border-[#d8dcde] bg-[#f8f9f9] px-5 py-8 text-center" role="alert">
            <p className="text-[13px] text-[#68737d] mb-3">{error || 'The follow-ups for this day could not be loaded.'}</p>
            <button type="button" className={BTN_PLAIN} onClick={() => { setStatus('loading'); void load() }}><RefreshCw size={14} aria-hidden />Try again</button>
          </div>
        ) : (
          <>
            {data && day && !pending && data.day !== day && <Notice text={`That day cannot be opened: only today and the ${MAX_BACK_DAYS} days before it are kept here. Showing ${dayText}.`} />}
            {data?.truncated && <Notice text="This period holds more rows than are read in one go, so the newest figures may be short." />}

            <div className={`${CARD} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 divide-x divide-[#e9ebed] overflow-hidden`}>
              <Tile label="Assistant follow-ups" value={t?.botFollowups} loading={loading} onOpen={() => open('sent', '', 'followups')}
                sub={t ? `${num(t.botOther)} first replies and answers` : ''} />
              <Tile label="Sent by the team" value={t?.byPeople} loading={loading} onOpen={() => open('sent', '', 'people')}
                sub={t ? `${num(t.emails + t.draftsSent)} email · ${num(t.whatsapp)} WhatsApp · ${num(t.calls)} calls` : ''} />
              <Tile label="Leads contacted" value={t?.leadsContacted} loading={loading} onOpen={() => open('sent')}
                sub={t ? `${num(t.sent)} messages and calls in all` : ''} />
              <Tile label="Customer replies" value={t?.replies} loading={loading} onOpen={() => open('replies')}
                sub={t ? `Follow-ups answered: ${num(t.followupsAnswered)} (${answeredPct})` : ''} />
              <Tile label="Still waiting on us" value={t?.waiting} loading={loading} onOpen={() => openWaiting()} warn={!!t && t.waiting > 0}
                sub="Wrote that day, no answer yet" />
              <Tile label="Tasks completed" value={t?.tasksDone} loading={loading} onOpen={() => open('tasks')}
                sub="By people, not the assistant" />
            </div>

            {loading && (
              <div className="space-y-2" aria-busy="true" aria-label="Loading the day">
                {Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-11 rounded-lg bg-[#e9ebed] animate-pulse" />)}
              </div>
            )}

            {data && quietDay && (
              <Empty text={`Nothing went out and nothing came in on ${dayText}. Emails, WhatsApp messages and calls to customers are counted here as they happen, and so are the customers’ replies.`} />
            )}

            {data && !quietDay && (
              <>
                <Section title="By agent" sub="The assistant’s emails go out in an agent’s name, so they are counted under that agent in their own column. What it sends by itself on WhatsApp is in the Assistant row. Press a number to see its rows.">
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[860px] text-[13px]">
                      <thead>
                        <tr className={HEAD_ROW}>
                          <th className={TH}>Agent</th>
                          {['Email by hand', 'Assistant drafts sent', 'WhatsApp', 'Calls', 'Assistant follow-ups', 'Leads contacted', 'Replies received', 'Waiting', 'Tasks done'].map((h) => <th key={h} className={THN}>{h}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {data.agents.length === 0 && <tr><td className={TD} colSpan={10}>No agent sent or received anything on this day.</td></tr>}
                        {data.agents.map((a) => (
                          <tr key={a.agent} className={`border-t border-[#e9ebed] ${agent === a.agent ? 'bg-[#edf7ff]' : 'hover:bg-[#f8f9f9]'}`}>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <button type="button" className={LINK} aria-pressed={agent === a.agent} title={agent === a.agent ? 'Show every agent again' : 'Show only this agent below'}
                                onClick={() => (agent === a.agent ? setAgent('') : open('sent', a.agent))}>{rowName(a)}</button>
                            </td>
                            <td className={TDN}><Count n={a.emails} onOpen={() => open('sent', a.agent, 'email')} /></td>
                            <td className={TDN}><Count n={a.draftsSent} onOpen={() => open('sent', a.agent, 'draft_sent')} /></td>
                            <td className={TDN}><Count n={a.whatsapp} onOpen={() => open('sent', a.agent, a.agent === 'bot' ? 'all' : 'whatsapp')} /></td>
                            <td className={TDN}><Count n={a.calls} onOpen={() => open('sent', a.agent, 'call')} /></td>
                            <td className={TDN}><Count n={a.botFollowups} onOpen={() => open('sent', a.agent, 'followups')} /></td>
                            <td className={TDN}><Count n={a.leadsContacted} onOpen={() => open('sent', a.agent)} /></td>
                            <td className={TDN}><Count n={a.replies} onOpen={() => open('replies', a.agent)} /></td>
                            <td className={TDN}><Count n={a.waiting} warn onOpen={() => openWaiting(a.agent)} /></td>
                            <td className={TDN}><Count n={a.tasksDone} onOpen={() => open('tasks', a.agent)} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Section>

                <div ref={waitingRef} className="scroll-mt-4">
                  <Section title={`Still waiting on us (${partOf(waiting.length, data.waiting.length)})`}
                    sub="These customers wrote on this day and nothing has gone back to them since."
                    actions={agent ? <button type="button" className={BTN_PLAIN} onClick={() => setAgent('')}>{agentLabel || 'This agent'} only · show all</button> : undefined}>
                    {waiting.length === 0 ? (
                      <p className="px-4 py-4 text-[13px] text-[#68737d]">{data.waiting.length === 0 ? 'Nobody is waiting: every customer who wrote on this day has had an answer.' : `Nobody is waiting on ${agentLabel || 'this agent'}.`}</p>
                    ) : (
                      <ul className="divide-y divide-[#e9ebed]">
                        {waiting.map((w) => (
                          <li key={w.sessionId} className="px-4 py-2.5">
                            <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                              <LeadLink id={w.sessionId} openLead={openLead} className={LINK} title="Open the full record">{w.customer}</LeadLink>
                              <span className="text-[12px] text-[#68737d]" title={formatDateTime(w.at)}>{w.siteName} · {ownerName(w.agent, w.agentName)} · {w.via === 'email' ? 'Email' : 'WhatsApp'} · {formatTime(w.at)} ({timeAgo(w.at)})</span>
                            </p>
                            {w.snippet && <p className="mt-0.5 text-[13px] text-[#49545c] truncate">{w.snippet}</p>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </Section>
                </div>

                <div ref={detailRef} className="scroll-mt-4">
                  <Section
                    title={tab === 'sent' ? `Sent on this day (${partOf(items.length, data.items.length)})`
                      : tab === 'replies' ? `Customer replies (${partOf(replies.length, data.replies.length)})`
                      : `Tasks completed (${partOf(tasks.length, data.tasks.length)})`}
                    actions={
                      <>
                        <select aria-label="Agent" className={`${SELECT} !h-8`} value={agent} onChange={(e) => setAgent(e.target.value)}>
                          <option value="">All agents</option>
                          {data.agents.map((a) => <option key={a.agent} value={a.agent}>{rowName(a)}</option>)}
                        </select>
                        {tab === 'sent' && (
                          <select aria-label="What was sent" className={`${SELECT} !h-8`} value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
                            {FILTERS.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                          </select>
                        )}
                        {(agent || (tab === 'sent' && filter !== 'all')) && <button type="button" className={BTN_PLAIN} onClick={() => { setAgent(''); setFilter('all') }}>Show all</button>}
                      </>
                    }>
                    <div className="px-4 border-b border-[#e9ebed] flex gap-5" role="tablist" aria-label="What to list">
                      {([['sent', 'Sent', data.items.length], ['replies', 'Customer replies', data.replies.length], ['tasks', 'Tasks done', data.tasks.length]] as const).map(([k, label, n]) => (
                        <button key={k} type="button" role="tab" id={`zd-fu-tab-${k}`} aria-selected={tab === k} aria-controls="zd-fu-panel" onClick={() => setTab(k)}
                          className={`relative -mb-px pb-2 pt-2.5 text-[13px] border-b-2 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded-t ${tab === k ? 'border-[#1f73b7] text-[#1f73b7] font-semibold' : 'border-transparent text-[#49545c] hover:text-[#2f3941]'}`}>
                          {label} <span className="tabular-nums font-normal text-[#68737d]">{num(n)}</span>
                        </button>
                      ))}
                    </div>
                    <div id="zd-fu-panel" role="tabpanel" aria-labelledby={`zd-fu-tab-${tab}`}>
                      {tab === 'sent' && (items.length === 0 ? (
                        <p className="px-4 py-4 text-[13px] text-[#68737d]">{data.items.length === 0 ? 'Nothing was sent to a customer on this day.' : 'Nothing sent on this day matches. Choose “Show all” to see everything.'}</p>
                      ) : (
                        <div className="overflow-x-auto">
                          <table className="w-full min-w-[820px] text-[13px]">
                            <thead>
                              <tr className={HEAD_ROW}>{['Time', 'Customer', 'What', 'Sent by', 'Site', 'Answered'].map((h) => <th key={h} className={TH}>{h}</th>)}</tr>
                            </thead>
                            <tbody>
                              {items.map((x, i) => (
                                <tr key={`${x.sessionId}|${x.at}|${i}`} className="border-t border-[#e9ebed] hover:bg-[#f8f9f9]">
                                  <td className={`${TD} whitespace-nowrap tabular-nums`} title={formatDateTime(x.at)}>{formatTime(x.at)}</td>
                                  <td className={`${TD} min-w-[220px]`}>
                                    <LeadLink id={x.sessionId} openLead={openLead} className={LINK} title="Open the full record">{x.customer}</LeadLink>
                                    {(x.snippet || x.subject) && <p className="text-[12px] text-[#68737d] max-w-[440px] truncate">{x.snippet || x.subject}</p>}
                                  </td>
                                  <td className={`${TD} whitespace-nowrap`}>
                                    <Chip tone={x.kind === 'call' ? 'amber' : PEOPLE.includes(x.kind) ? 'blue' : 'grey'}>{KIND_LABEL[x.kind] ?? 'Message'}{x.n ? ` #${x.n}` : ''}</Chip>
                                  </td>
                                  <td className={`${TD} whitespace-nowrap`}>{sender(x.agent, x.agentName)}</td>
                                  <td className={`${TD} whitespace-nowrap`}>{x.siteName}</td>
                                  <td className={`${TD} whitespace-nowrap`} title={x.repliedAt ? formatDateTime(x.repliedAt) : undefined}>
                                    {x.replied ? <span className="font-medium text-[#038153]">Yes, {timeAgo(x.repliedAt)}</span> : <span className="text-[#87929d]">Not yet</span>}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ))}

                      {tab === 'replies' && (replies.length === 0 ? (
                        <p className="px-4 py-4 text-[13px] text-[#68737d]">{data.replies.length === 0 ? 'No customer wrote in on this day.' : `No customer of ${agentLabel || 'this agent'} wrote in on this day.`}</p>
                      ) : (
                        <ul className="divide-y divide-[#e9ebed]">
                          {replies.map((w, i) => (
                            <li key={`${w.sessionId}|${w.at}|${i}`} className="px-4 py-2.5">
                              <p className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                                <LeadLink id={w.sessionId} openLead={openLead} className={LINK} title="Open the full record">{w.customer}</LeadLink>
                                <span className="text-[12px] text-[#68737d]" title={formatDateTime(w.at)}>{w.siteName} · {ownerName(w.agent, w.agentName)} · {w.via === 'email' ? 'Email' : 'WhatsApp'} · {formatTime(w.at)}</span>
                                <span className={`text-[12px] font-medium ${w.answered ? 'text-[#038153]' : 'text-[#ad5918]'}`}>{w.answered ? 'Answered' : 'No answer yet'}</span>
                              </p>
                              {w.snippet && <p className="mt-0.5 text-[13px] text-[#49545c] truncate">{w.snippet}</p>}
                            </li>
                          ))}
                        </ul>
                      ))}

                      {tab === 'tasks' && (tasks.length === 0 ? (
                        <p className="px-4 py-4 text-[13px] text-[#68737d]">{data.tasks.length === 0 ? 'No task was completed on this day.' : `${agentLabel || 'This agent'} completed no task on this day.`}</p>
                      ) : (
                        <ul className="divide-y divide-[#e9ebed]">
                          {tasks.map((w, i) => (
                            <li key={`${w.sessionId}|${w.at}|${i}`} className="px-4 py-2.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                              {w.sessionId
                                ? <LeadLink id={w.sessionId} openLead={openLead} className={LINK} title="Open the lead this task belongs to">{w.title || 'Untitled task'}</LeadLink>
                                : <span className="font-medium text-[#2f3941]">{w.title || 'Untitled task'}</span>}
                              <span className="text-[12px] text-[#68737d]" title={formatDateTime(w.at)}>{sender(w.agent, w.agentName)} · {formatTime(w.at)}</span>
                            </li>
                          ))}
                        </ul>
                      ))}
                    </div>
                  </Section>
                </div>
              </>
            )}

            {data && (
              <Section title="Last 14 days" sub="Press a day to open it.">
                {quietFortnight ? (
                  <p className="px-4 py-4 text-[13px] text-[#68737d]">Nothing went out or came in during the 14 days up to {dayText}.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-[13px]">
                      <thead>
                        <tr className={HEAD_ROW}>
                          <th className={TH}>Day</th>
                          {['Assistant follow-ups', 'Other assistant messages', 'Email by the team', 'WhatsApp', 'Calls', 'Leads contacted', 'Customer replies'].map((h) => <th key={h} className={THN}>{h}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {data.trend.slice().reverse().map((d) => (
                          <tr key={d.day} className={`border-t border-[#e9ebed] ${d.day === data.day ? 'bg-[#edf7ff]' : 'hover:bg-[#f8f9f9]'}`}>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <button type="button" className={LINK} aria-current={d.day === data.day ? 'date' : undefined}
                                onClick={() => { pickDay(d.day); topRef.current?.scrollTo({ top: 0, behavior: 'smooth' }) }}>{formatShortDate(noon(d.day))}</button>
                            </td>
                            <td className={TDN}>{num(d.botFollowups)}</td>
                            <td className={TDN}>{num(d.botOther)}</td>
                            <td className={TDN}>{num(d.emails + d.draftsSent)}</td>
                            <td className={TDN}>{num(d.whatsapp)}</td>
                            <td className={TDN}>{num(d.calls)}</td>
                            <td className={TDN}>{num(d.leadsContacted)}</td>
                            <td className={TDN}>{num(d.replies)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Section>
            )}
          </>
        )}
      </div>
    </main>
  )
}

function Tile({ label, value, sub, loading, warn, onOpen }: { label: string; value: number | undefined; sub: string; loading: boolean; warn?: boolean; onOpen: () => void }) {
  const text = value === undefined ? '0' : num(value)
  return (
    <div className="px-4 py-3 min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#68737d] truncate" title={label}>{label}</p>
      <div className="h-8 flex items-end">
        {loading ? <span className="inline-block h-4 w-12 rounded bg-[#e9ebed] animate-pulse" aria-hidden />
          : value
            ? <button type="button" onClick={onOpen} aria-label={`${label}: ${text}. Show them below`} className={`text-[22px] leading-none font-semibold tabular-nums hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded ${warn ? 'text-[#ad5918]' : 'text-[#1f73b7]'}`}>{text}</button>
            : <p className="text-[22px] leading-none font-semibold tabular-nums text-[#2f3941]">{text}</p>}
      </div>
      <p className="text-[12px] text-[#68737d] h-4 truncate" title={sub}>{loading ? '' : sub}</p>
    </div>
  )
}

/** A count that opens the rows behind it; a zero has nothing to open. */
function Count({ n, onOpen, warn }: { n: number; onOpen: () => void; warn?: boolean }) {
  if (!n) return <span className="text-[#87929d]">0</span>
  return (
    <button type="button" onClick={onOpen} title="Show these below"
      className={`tabular-nums font-medium hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded ${warn ? 'text-[#ad5918]' : 'text-[#1f73b7]'}`}>{num(n)}</button>
  )
}

function Section({ title, sub, actions, children }: { title: string; sub?: string; actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className={`${CARD} overflow-hidden`} aria-label={title}>
      <div className="px-4 py-3 border-b border-[#e9ebed] flex flex-wrap items-center gap-2">
        <div className="min-w-0">
          <h2 className="text-[14px] font-semibold text-[#2f3941]">{title}</h2>
          {sub && <p className="text-[12px] text-[#68737d]">{sub}</p>}
        </div>
        {actions && <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  )
}
