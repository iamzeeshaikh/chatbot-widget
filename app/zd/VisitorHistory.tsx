'use client'

// The Visitors screen. "On your sites now" is the live list the shell already
// polls; "Last 7 days" is the history: everyone who came, what they looked at,
// whether they chatted and whether anybody answered. The history endpoint
// (/api/admin/visitors-history) scopes itself to the member's sites and
// returns this desk's own blocked addresses only.

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Flame, X } from 'lucide-react'
import { formatDateTime, formatTime, timeAgo } from '@/lib/datetime'
import { BlockVisitor } from './ChatTools'
import { BTN_PLAIN, Chip, Empty, INPUT, Notice, PageLink, PageHead, Pager, SELECT, Table, Td, short, type Me } from './ui'

export interface LiveRow { session_id: string; site_id: string; site_name: string; page_url: string | null; page_title: string | null; referrer?: string | null; visits: number; last_seen: string; created_at?: string; device_type?: string | null; browser: string | null; os: string | null; country: string | null; city: string | null }
/** What the shell knows about the chat behind a live visitor, if there is one. */
export interface LiveChatState { assignedTo: string | null; waiting: boolean; messages: number }
interface HistRow {
  session_id: string; site_id: string; site_name: string; page_url: string | null; page_title: string | null; referrer: string | null
  visits: number; pages: number; history: { u?: string | null; t?: string | null; ts?: string | null }[]
  ip: string | null; status: string; created_at: string; last_seen: string
  country: string | null; city: string | null; device_type: string | null; browser: string | null; os: string | null
  has_chat: boolean; awaiting_reply: boolean
  /** Crawler / automated (lib/botua.ts): hidden unless "Show crawlers" is on. */
  is_bot?: boolean; automated_reason?: string | null
  /** Still on the site when this list was fetched. Worked out once per fetch, not per render. */
  live: boolean
}
export interface ChatHint { site_id: string; site_name: string; last_at: string }

const PER_PAGE = 50
const isCrawler = (v: HistRow) => !!v.is_bot || !!v.automated_reason
const pathOf = (url: string | null | undefined) => (url ?? '').replace(/^https?:\/\/[^/]+/, '') || '/'

/** Where a visitor came from, as a short site name: "google.com", or "Direct". */
export function sourceOf(referrer: string | null | undefined): string {
  if (!referrer || !referrer.trim()) return 'Direct'
  try { return new URL(referrer).hostname.replace(/^www\./, '') || 'Direct' } catch { return 'Direct' }
}
/** The time between two moments, compactly: "42s", "3m 12s", "1h 4m". */
export function spanOf(from: string | null | undefined, to: string | null | undefined): string {
  if (!from || !to) return ''
  const sec = Math.max(0, Math.floor((new Date(to).getTime() - new Date(from).getTime()) / 1000))
  if (!Number.isFinite(sec)) return ''
  if (sec < 60) return `${sec}s`
  const m = Math.floor(sec / 60)
  if (m < 60) return `${m}m ${sec % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}
// Buying intent, from pages looked at, time on the site and return visits:
// three points or more is a visitor worth writing to first. The same score
// the other desk's history uses.
function hotPoints(v: { pages: number; visits: number; created_at: string; last_seen: string }): number {
  const ms = new Date(v.last_seen).getTime() - new Date(v.created_at).getTime()
  return (v.pages >= 6 ? 2 : v.pages >= 3 ? 1 : 0) + (ms >= 8 * 60000 ? 2 : ms >= 3 * 60000 ? 1 : 0) + (v.visits >= 4 ? 2 : v.visits >= 2 ? 1 : 0)
}
const isHot = (v: { pages: number; visits: number; created_at: string; last_seen: string }) => hotPoints(v) >= 3

export default function VisitorsScreen({ me, live, chats, blockedIps, onBlockedIps, setIpBlock, openChat }: {
  me: Me
  live: LiveRow[]
  /** The chat behind each live visitor, by session id: who has it and whether it is waiting. */
  chats: Record<string, LiveChatState>
  blockedIps: string[]
  /** The history response carries the current blocklist; hand it to the shell. */
  onBlockedIps: (ips: string[]) => void
  setIpBlock: (ip: string, block: boolean) => Promise<string>
  openChat: (sessionId: string, hint?: ChatHint) => void
}) {
  const [tab, setTab] = useState<'live' | 'history'>('live')
  const [rows, setRows] = useState<HistRow[] | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'failed' | 'refused'>('loading')
  const [q, setQ] = useState('')
  const [site, setSite] = useState('')
  const [status, setStatus] = useState<'all' | 'live' | 'left'>('all')
  const [country, setCountry] = useState('')
  const [device, setDevice] = useState('')
  const [chatOnly, setChatOnly] = useState(false)
  const [hotOnly, setHotOnly] = useState(false)
  const [page, setPage] = useState(0)
  const [expanded, setExpanded] = useState<string | null>(null)
  // Karachi day range ('' = the last 7 days; the server never reads more than 7).
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [showBots, setShowBots] = useState(false)
  const [win, setWin] = useState<{ from: string; to: string; clamped: boolean } | null>(null)
  const seqRef = useRef(0)

  const load = useCallback(async () => {
    const range = from || to ? `?${new URLSearchParams({ ...(from ? { from } : {}), ...(to ? { to } : {}) })}` : ''
    const seq = ++seqRef.current
    const res = await fetch(`/api/admin/visitors-history${range}`).catch(() => null)
    // A slower answer for the previous date pick must not overwrite this one.
    if (seq !== seqRef.current) return
    if (res && res.status === 403) { setState('refused'); return }
    const data = res && res.ok ? await res.json().catch(() => null) : null
    if (seq !== seqRef.current) return
    if (!data) { setState((s) => (s === 'ok' ? 'ok' : 'failed')); return }
    const now = Date.now()
    const list = ((data.visitors ?? []) as Omit<HistRow, 'live'>[]).map((v) => ({ ...v, live: v.status === 'active' && now - new Date(v.last_seen).getTime() < 90000 }))
    setRows(list)
    setWin(data.window ?? null)
    if (Array.isArray(data.blockedIps)) onBlockedIps(data.blockedIps)
    setState('ok')
  }, [onBlockedIps, from, to])

  // Fetched when the history is opened and every 30 s while it stays open:
  // the same beat the other desk's history uses. It is not latency-critical.
  useEffect(() => {
    if (tab !== 'history' || me.ownLeadsOnly) return
    const first = setTimeout(load, 0)
    const t = setInterval(() => { if (!document.hidden) void load() }, 30000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [tab, me.ownLeadsOnly, load])

  const pick = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPage(0) }
  const crawlerCount = useMemo(() => (rows ?? []).filter(isCrawler).length, [rows])
  const all = useMemo(() => (rows ?? []).filter((v) => showBots || !isCrawler(v)), [rows, showBots])
  const blocked = useMemo(() => new Set(blockedIps), [blockedIps])
  const sites = useMemo(() => [...new Map(all.map((v) => [v.site_id, v.site_name])).entries()].sort((a, b) => a[1].localeCompare(b[1])), [all])
  const countries = useMemo(() => [...new Set(all.map((v) => v.country).filter((c): c is string => !!c))].sort(), [all])
  const devices = useMemo(() => [...new Set(all.map((v) => v.device_type).filter((d): d is string => !!d))].sort(), [all])
  // Everything but the here-or-left filter, so that filter can show how many each choice gives.
  const base = useMemo(() => {
    const term = q.trim().toLowerCase()
    return all.filter((v) => {
      if (site && v.site_id !== site) return false
      if (country && v.country !== country) return false
      if (device && v.device_type !== device) return false
      if (chatOnly && !v.has_chat) return false
      if (hotOnly && !isHot(v)) return false
      if (term && !`${v.site_name} ${v.page_title ?? ''} ${v.page_url ?? ''} ${v.city ?? ''} ${v.country ?? ''} ${v.ip ?? ''} ${v.referrer ?? ''} ${v.browser ?? ''} ${v.os ?? ''}`.toLowerCase().includes(term)) return false
      return true
    })
  }, [all, q, site, country, device, chatOnly, hotOnly])
  const liveInBase = useMemo(() => base.filter((v) => v.live).length, [base])
  const shown = useMemo(() => (status === 'all' ? base : base.filter((v) => (status === 'live' ? v.live : !v.live))), [base, status])
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE))
  const at = Math.min(page, pages - 1)
  const pageRows = shown.slice(at * PER_PAGE, (at + 1) * PER_PAGE)
  const filtered = !!from || !!to || showBots || !!q.trim() || !!site || status !== 'all' || !!country || !!device || chatOnly || hotOnly
  const clear = () => { setFrom(''); setTo(''); setShowBots(false); setQ(''); setSite(''); setStatus('all'); setCountry(''); setDevice(''); setChatOnly(false); setHotOnly(false); setPage(0) }

  const tabButton = (key: 'live' | 'history', label: string) => (
    <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
      className={`h-8 px-3 rounded-md text-[13px] font-medium transition-colors ${tab === key ? 'bg-white text-[#1f73b7] shadow-[0_0_0_1px_#d8dcde]' : 'text-[#68737d] hover:bg-[#e9ebed]'}`}>{label}</button>
  )

  return (
    <main className="flex-1 min-w-0 overflow-y-auto">
      <PageHead title="Visitors"
        sub={tab === 'live' ? `${live.length} on your sites right now` : state === 'ok' ? `${shown.length}${filtered ? ` of ${all.length}` : ''} ${win ? (win.from === win.to ? ` on ${win.from}` : ` from ${win.from} to ${win.to}`) + (win.clamped ? ' (ranges are capped at 7 days)' : '') : ' in the last 7 days'}` : 'Last 7 days'}
        actions={<div className="flex gap-1 p-0.5 rounded-lg bg-[#f8f9f9]" role="tablist" aria-label="Visitor views">{tabButton('live', 'On your sites now')}{tabButton('history', from || to ? 'History' : 'Last 7 days')}</div>} />
      <div className="px-6 pb-8">
        {tab === 'live' && (
          live.length === 0 ? <Empty text="Nobody is on your sites at the moment. This list refreshes on its own." /> : (
            <Table head={['Visitor', 'Site', 'Viewing now', 'Location', 'Device', 'Came from', 'On site', 'Chat', 'Last seen']}>
              {live.map((v) => {
                const chat = chats[v.session_id]
                return (
                  <tr key={v.session_id} tabIndex={0} title={chat?.messages ? 'Open the conversation' : 'Open a chat with this visitor'}
                    className="border-t border-[#e9ebed] hover:bg-[#f8f9f9] cursor-pointer outline-none focus-visible:bg-[#edf7ff]"
                    onClick={() => openChat(v.session_id)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) openChat(v.session_id) }}>
                    <Td strong>Visitor {v.session_id.slice(-4).toUpperCase()}{v.visits > 1 && <span className="ml-2" title={`${v.visits} visits: a returning visitor`}><Chip tone="amber">Visit {v.visits}</Chip></span>}</Td>
                    <Td>{v.site_name}</Td>
                    <Td><PageLink url={v.page_url}>{v.page_title || (v.page_url ?? '').replace(/^https?:\/\/[^/]+/, '') || 'Home'}</PageLink></Td>
                    <Td>{[v.city, v.country].filter(Boolean).join(', ') || 'Unknown'}</Td>
                    <Td>{[v.device_type, v.browser, v.os].filter(Boolean).join(' · ') || 'Unknown'}</Td>
                    <Td>{v.referrer ? <PageLink url={v.referrer}>{sourceOf(v.referrer)}</PageLink> : 'Direct'}</Td>
                    <Td>{spanOf(v.created_at, v.last_seen) || 'Just arrived'}</Td>
                    <Td>{!chat ? 'Not started' : chat.assignedTo ? <Chip tone="blue">{chat.assignedTo === me.email ? 'With you' : `With ${short(chat.assignedTo)}`}</Chip> : chat.waiting ? <Chip tone="red">Waiting</Chip> : chat.messages > 0 ? <Chip tone="grey">Unassigned</Chip> : 'Not started'}</Td>
                    <Td>{timeAgo(v.last_seen)}</Td>
                  </tr>
                )
              })}
            </Table>
          )
        )}

        {tab === 'history' && (me.ownLeadsOnly || state === 'refused' ? (
          <Empty text="The visitor history is not available on your account. Ask an admin if you need it." />
        ) : (
          <>
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <input value={q} onChange={(e) => pick(setQ)(e.target.value)} placeholder="Search site, page, place or address" aria-label="Search the visitor history" className={`${INPUT} !w-[260px]`} />
              <select value={site} onChange={(e) => pick(setSite)(e.target.value)} aria-label="Site" className={`${SELECT} max-w-[200px]`}>
                <option value="">All sites</option>
                {sites.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
              <select value={status} onChange={(e) => pick(setStatus)(e.target.value as 'all' | 'live' | 'left')} aria-label="Still on the site or left" className={SELECT}>
                <option value="all">Here or left ({base.length})</option>
                <option value="live">On the site now ({liveInBase})</option>
                <option value="left">Left ({base.length - liveInBase})</option>
              </select>
              <select value={country} onChange={(e) => pick(setCountry)(e.target.value)} aria-label="Country" className={SELECT}>
                <option value="">All countries</option>
                {countries.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={device} onChange={(e) => pick(setDevice)(e.target.value)} aria-label="Device" className={SELECT}>
                <option value="">All devices</option>
                {devices.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <label className="inline-flex items-center gap-1.5 text-[13px] text-[#2f3941] cursor-pointer select-none">
                <input type="checkbox" checked={chatOnly} onChange={(e) => pick(setChatOnly)(e.target.checked)} className="accent-[#1f73b7]" />Chatted only
              </label>
              <label className="inline-flex items-center gap-1.5 text-[13px] text-[#2f3941] cursor-pointer select-none" title="Likely buyers: looked at several pages, stayed a while or keep coming back">
                <input type="checkbox" checked={hotOnly} onChange={(e) => pick(setHotOnly)(e.target.checked)} className="accent-[#ad5918]" /><Flame size={13} color="#ad5918" aria-hidden />Hot only
              </label>
              <label className="inline-flex items-center gap-1 text-[13px] text-[#2f3941]">From
                <input type="date" value={from} max={to || undefined} onChange={(e) => pick(setFrom)(e.target.value)} aria-label="From day" className={`${INPUT} !w-[150px]`} />
              </label>
              <label className="inline-flex items-center gap-1 text-[13px] text-[#2f3941]">to
                <input type="date" value={to} min={from || undefined} onChange={(e) => pick(setTo)(e.target.value)} aria-label="To day" className={`${INPUT} !w-[150px]`} />
              </label>
              <label data-hist-crawlers className="inline-flex items-center gap-1.5 text-[13px] text-[#2f3941] cursor-pointer select-none" title="Crawlers (Meta, Google, Bing, Amazon, Ahrefs, headless browsers, scripts) and clearly automated visits are hidden and left out of the counts">
                <input type="checkbox" checked={showBots} onChange={(e) => pick(setShowBots)(e.target.checked)} className="accent-[#68737d]" />Show crawlers ({crawlerCount})
              </label>
              {filtered && <button type="button" onClick={clear} className="text-[13px] font-medium text-[#1f73b7] hover:text-[#144a75]">Clear filters</button>}
            </div>

            {blockedIps.length > 0 && (
              <div className="mb-3 flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] font-medium text-[#68737d]">Blocked addresses:</span>
                {blockedIps.map((ip) => <BlockedChip key={ip} ip={ip} setIpBlock={setIpBlock} />)}
              </div>
            )}

            {state === 'loading' ? (
              <p className="py-8 text-center text-[13px] text-[#68737d]">Loading visitors…</p>
            ) : state === 'failed' ? (
              <div className="flex items-center gap-3"><Notice text="The visitor history did not load." bad /><button type="button" className={BTN_PLAIN} onClick={() => { setState('loading'); void load() }}>Try again</button></div>
            ) : shown.length === 0 ? (
              <Empty text={filtered ? 'No visitor matches those filters.' : win ? 'No visitors on these days.' : 'No visitors in the last 7 days.'} />
            ) : (
              <>
                <Table head={['Arrived', 'Site', 'Last page', 'Location', 'Device', 'Came from', 'Status', 'On site', 'Chat', 'Details']}>
                  {pageRows.map((v) => {
                    const canOpen = v.has_chat || v.live
                    const openIt = () => { if (canOpen) openChat(v.session_id, { site_id: v.site_id, site_name: v.site_name, last_at: v.last_seen }) }
                    const isOpen = expanded === v.session_id
                    const isBlocked = !!v.ip && blocked.has(v.ip)
                    return (
                      <Fragment key={v.session_id}>
                        <tr tabIndex={canOpen ? 0 : undefined} onClick={openIt} onKeyDown={(e) => { if (e.key === 'Enter') openIt() }}
                          title={canOpen ? (v.has_chat ? 'Open the conversation' : 'Open a chat with this visitor') : undefined}
                          className={`border-t border-[#e9ebed] outline-none ${canOpen ? 'cursor-pointer hover:bg-[#f8f9f9] focus-visible:bg-[#edf7ff]' : ''}`}>
                          <Td strong>
                            {formatDateTime(v.created_at)}
                            {v.visits > 1 && <span className="ml-2" title={`${v.visits} visits: a returning visitor`}><Chip tone="amber">Visit {v.visits}</Chip></span>}
                            {isHot(v) && <span className="ml-2" title={`Likely buyer: ${v.pages} page${v.pages === 1 ? '' : 's'}, ${spanOf(v.created_at, v.last_seen)} on the site, ${v.visits} visit${v.visits === 1 ? '' : 's'}`}><Chip tone="amber"><Flame size={10} className="inline -mt-0.5 mr-0.5" aria-hidden />Hot</Chip></span>}
                          </Td>
                          <Td>{v.site_name}</Td>
                          <Td><PageLink url={v.page_url}>{v.page_title || pathOf(v.page_url)}</PageLink></Td>
                          <Td>{[v.city, v.country].filter(Boolean).join(', ') || 'Unknown'}</Td>
                          <Td>{[v.device_type, v.browser, v.os].filter(Boolean).join(' · ') || 'Unknown'}</Td>
                          <Td>{v.referrer ? <PageLink url={v.referrer}>{sourceOf(v.referrer)}</PageLink> : 'Direct'}</Td>
                          <Td>{isBlocked ? <Chip tone="red">Blocked</Chip> : v.live ? <Chip tone="green">On the site</Chip> : `Left ${timeAgo(v.last_seen)}`}</Td>
                          <Td>{spanOf(v.created_at, v.last_seen)}</Td>
                          <Td>{!v.has_chat ? 'No chat' : v.awaiting_reply ? <span title="The visitor wrote and no agent has replied yet. Open it to answer."><Chip tone="red">No reply yet</Chip></span> : <span title="This visitor chatted and an agent replied"><Chip tone="blue">Chatted</Chip></span>}</Td>
                          <td className="px-4 py-2">
                            <button type="button" aria-expanded={isOpen} onClick={(e) => { e.stopPropagation(); setExpanded(isOpen ? null : v.session_id) }}
                              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#1f73b7] hover:text-[#144a75] whitespace-nowrap">
                              {v.pages} page{v.pages === 1 ? '' : 's'}{isOpen ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
                            </button>
                          </td>
                        </tr>
                        {isOpen && (
                          <tr className="border-t border-[#e9ebed] bg-[#f8f9f9]">
                            <td colSpan={10} className="px-4 py-3">
                              <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_260px]">
                                <div className="min-w-0">
                                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">Pages viewed, in order</p>
                                  {v.history.length === 0 ? (
                                    <p className="mt-1.5 text-[13px] text-[#49545c] break-words"><PageLink url={v.page_url}>{v.page_title || pathOf(v.page_url)}</PageLink></p>
                                  ) : (
                                    <ol className="mt-1.5 space-y-1 text-[13px]">
                                      {v.history.map((h, i) => (
                                        <li key={i} className="flex gap-3">
                                          <span className="w-5 shrink-0 text-right tabular-nums text-[#87929d]">{i + 1}.</span>
                                          <span className="w-[70px] shrink-0 tabular-nums text-[#87929d]">{h.ts ? formatTime(h.ts) : ''}</span>
                                          <span className="min-w-0 break-words text-[#2f3941]"><PageLink url={h.u}>{h.t || pathOf(h.u)}</PageLink><span className="ml-2 text-[#87929d]">{h.t ? pathOf(h.u) : ''}</span></span>
                                        </li>
                                      ))}
                                    </ol>
                                  )}
                                  {v.referrer && <p className="mt-2 text-[12px] text-[#68737d] break-words">Came from <PageLink url={v.referrer}>{v.referrer.replace(/^https?:\/\//, '').slice(0, 80)}</PageLink></p>}
                                </div>
                                <div>
                                  {v.ip && <p className="mb-2 text-[12px] text-[#68737d]">Address <span className="tabular-nums text-[#2f3941]">{v.ip}</span></p>}
                                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">Block</p>
                                  <BlockVisitor ip={v.ip} blocked={isBlocked} onSet={setIpBlock} />
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    )
                  })}
                </Table>
                <Pager page={at} pages={pages} total={shown.length} per={PER_PAGE} onPage={setPage} noun="visitors" />
              </>
            )}
          </>
        ))}
      </div>
    </main>
  )
}

/** One blocked address in the list above the history, with its own unblock. */
function BlockedChip({ ip, setIpBlock }: { ip: string; setIpBlock: (ip: string, block: boolean) => Promise<string> }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function unblock() {
    if (busy) return
    setBusy(true); setErr('')
    setErr(await setIpBlock(ip, false))
    setBusy(false)
  }
  return (
    <span className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded bg-[#fff0f1] text-[12px] text-[#cc3340] tabular-nums" title={err || undefined}>
      {ip}
      <button type="button" disabled={busy} onClick={() => void unblock()} aria-label={`Unblock ${ip}`} title={`Unblock ${ip}`}
        className="w-4 h-4 rounded flex items-center justify-center hover:bg-[#f5d5d8] disabled:opacity-40"><X size={11} /></button>
      {err && <span role="alert" className="ml-1">{err}</span>}
    </span>
  )
}
