'use client'

// ZeeDesk: the second packaging team's own interface. Same server, same APIs
// and the same rules as the ZeeOps dashboard (app/page.tsx), but nothing on
// screen is shared with it: an icon rail on the left, a queue of chats, the
// open conversation in the middle and the customer on the right, after the
// agent workspace built for LiveChat Desk. The owner asked for all of the
// ZeeOps function behind a completely different face (2026-11-17).
//
// Every request here goes to an endpoint that scopes itself to the signed-in
// member's workspace; this file never decides whose data is shown.

import MarkMistake from './MarkMistake'
import NotifyBell from '@/app/components/NotifyBell'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  LayoutDashboard, MessageSquare, Users, Inbox, KanbanSquare, CheckSquare, BarChart3, UserCog, LogOut, Volume2, VolumeX, Bell, BellOff,
  Paperclip, Send, Search, UserRound, Globe, Monitor, MapPin, Clock, FileText, X, ChevronRight, Contact, CircleDollarSign, Undo2,
  Bot, BotOff, UserCheck, Network, LogIn, Eye,
  Tally5, MailCheck, GraduationCap, Target, Hammer, Calculator, PhoneMissed, ShieldCheck,
} from 'lucide-react'
import { parseAttachment, isImageMime } from '@/lib/attachment'
import { hasFeature } from '@/lib/workspaces'
import { missedCallsApply } from '@/lib/missedcallcore'
import { canUseCosting } from '@/lib/costing'
import { dateDividerLabel, formatDateTime, formatTime, timeAgo } from '@/lib/datetime'
import { chatDing, replyDing, visitorDing, unlockSound, soundRunning } from './sound'
import { ringOnce, countKey, visitorIdsOf } from '@/lib/chimegate'
import { readPushState, enablePush, disablePush, mirrorSoundToWorker, type PushState } from './push'
import { Avatar, KALE, PageLink, short, postJson as json, type Me } from './ui'
import { BlockVisitor, ChatTags, ContactCard, MarkLead, MessageTranslation, QuickReplies, TranscriptButton, translateReply, useChatTranslation } from './ChatTools'
import LeadsList, { type LeadsPreset } from './LeadsList'
import VisitorsScreen, { sourceOf, spanOf, type ChatHint, type LiveChatState } from './VisitorHistory'
import SearchPalette from './Search'
import RailGroup, { type RailGroupItem } from './RailGroup'
import LeadRecord from './screens/LeadRecord'
import Pipeline from './screens/Pipeline'
import Tasks from './screens/Tasks'
import Lost from './screens/Lost'
import MissedCalls from './screens/MissedCalls'
import InboxScreen from './screens/Inbox'
import Reports from './screens/Reports'
import Sales from './screens/Sales'
import Team from './screens/Team'
import Dashboard from './screens/Dashboard'
import Billing from './screens/Billing'
import Lessons from './screens/Lessons'
import Followups from './screens/Followups'
import NothingHidden from './screens/NothingHidden'
import Opportunities from './screens/Opportunities'
import Jobs from './screens/Jobs'
import Costing from './screens/Costing'
import JobDetail from './screens/JobDetail'
import { parseJobHash } from './jobhash'

interface Session { session_id: string; site_id: string; site_name: string; preview: string; last_at: string; message_count: number; last_role?: string; mode: string; lead: { name: string | null; email: string | null } | null; tags?: string[]; assignedTo?: string | null }
interface ChatMsg { id: string; session_id: string; site_id: string; role: string; message: string; created_at: string; author?: string | null }
interface LiveVisitor { session_id: string; site_id: string; site_name: string; page_url: string | null; page_title: string | null; referrer: string | null; visits: number; last_seen: string; created_at: string; device_type: string | null; browser: string | null; os: string | null; country: string | null; city: string | null }
interface VisitorDetail {
  session_id: string; site_id: string
  contact: { name: string; email: string; phone: string; notes: string }
  tags: string[]
  stats: { visits: number; chats: number; first_seen: string | null; last_seen: string | null }
  previousChats?: { session_id: string; messages: number; last_at: string | null }[]
  path: { url: string | null; title: string | null; at: string | null }[]
  technical: { country: string | null; city: string | null; browser: string | null; os: string | null; device_type: string | null; ip: string | null; referrer: string | null }
}

interface TeamAgent { email: string; online: boolean; lastSeen: string | null }

type Section = 'home' | 'chats' | 'visitors' | 'leads' | 'inbox' | 'calls' | 'pipeline' | 'tasks' | 'lost' | 'reports' | 'sales' | 'opportunities' | 'jobs' | 'job' | 'leadcount' | 'followups' | 'lessons' | 'costing' | 'nothinghidden' | 'team' | 'lead'
type View = 'unassigned' | 'mine' | 'all' | 'live'
const SECTIONS: readonly Section[] = ['home', 'chats', 'visitors', 'leads', 'inbox', 'calls', 'pipeline', 'tasks', 'lost', 'reports', 'sales', 'opportunities', 'jobs', 'leadcount', 'followups', 'lessons', 'costing', 'nothinghidden', 'team']

/** The site's own icon beside its name; nothing at all when it will not load. */
function SiteIcon({ siteId }: { siteId: string }) {
  const [failed, setFailed] = useState(false)
  if (failed || !siteId) return null
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/site-icon/${encodeURIComponent(siteId)}`} alt="" width={14} height={14} onError={() => setFailed(true)}
    className="inline-block h-3.5 w-3.5 shrink-0 rounded-sm object-contain align-[-2px]" />
}

const visitorName = (s: Session) => s.lead?.name || s.lead?.email || `Visitor ${s.session_id.slice(-4).toUpperCase()}`

// Live visitors are polled on this beat on EVERY screen: it is the worst-case
// delay between a customer landing on a site and the agent's doorbell, so it
// is kept as tight as the ZeeOps dashboard's (app/page.tsx VISITOR_POLL_MS).
const VISITOR_POLL_MS = 5 * 1000

// A poll on a tab nobody is looking at runs on a slower beat (every fourth
// tick) instead of stopping: a hidden tab that never looks can never tell the
// agent a customer wrote. Mirrors whenVisible in app/page.tsx.
const whenVisible = (fn: () => void, hiddenEvery = 4) => {
  let missed = 0
  return () => {
    if (typeof document === 'undefined' || !document.hidden) { missed = 0; fn(); return }
    if (++missed >= hiddenEvery) { missed = 0; fn() }
  }
}

// The contact details a visitor left in the chat's own form, or an admin's
// "count this as a lead" mark. A small local copy of the server's parser, which
// cannot be imported into the browser.
function parseCapture(message: string | null): { email: string | null; name: string | null; phone: string | null; manual: boolean } | null {
  if (!message) return null
  try {
    const o = JSON.parse(message)
    if (o && (typeof o.email === 'string' || o.manual === true)) {
      const text = (v: unknown) => (typeof v === 'string' && v ? v : null)
      return { email: text(o.email), name: text(o.name), phone: text(o.phone), manual: o.manual === true }
    }
  } catch { /* not a capture row */ }
  return null
}

// What an agent on another tab actually notices. A sound is useless there (a
// browser will not play one on a hidden tab anyway), so a desktop notification
// is drawn by the OS over whatever they are looking at, and the count in the
// tab title is the fallback when permission was never granted. Mirrors
// awayAlert in app/page.tsx. Cleared the moment the tab is looked at again.
let awayUnread = 0
let awayBaseTitle = ''
function awayAlert(title: string, body: string, hash?: string) {
  if (typeof document === 'undefined' || !document.hidden) return
  awayUnread += 1
  if (!awayBaseTitle) awayBaseTitle = document.title.replace(/^\(\d+\)\s*/, '')
  document.title = `(${awayUnread}) ${awayBaseTitle}`
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      // The desk's own mark: /icon.svg is the other dashboards' icon.
      const n = new Notification(title, { body, tag: 'zeedesk-away', icon: '/zd-icons/icon.svg' })
      // Clicking it opens the screen it is about, not just the tab.
      n.onclick = () => { window.focus(); if (hash) window.location.hash = hash; n.close() }
    }
  } catch { /* a browser that refuses is not worth breaking the poll over */ }
}
function awayClear() {
  if (typeof document === 'undefined') return
  awayUnread = 0
  if (awayBaseTitle) document.title = awayBaseTitle
}

// The address bar carries the open screen, so a reload or a shared link lands
// on the same place: #pipeline, or #lead/<record id>. #sales/lead/<record id>
// opens Sales with a new sale started from that lead.
// #chats/<session id> opens that conversation, so a chat can be reloaded,
// bookmarked or opened in a second tab.
function readHash(): { section: Section; leadId: string; chatId: string; jobId?: string } {
  const h = typeof window === 'undefined' ? '' : window.location.hash.replace(/^#/, '')
  const safe = (v: string) => { try { return decodeURIComponent(v) } catch { return '' } }
  if (h.startsWith('lead/')) { const id = safe(h.slice(5)); if (id) return { section: 'lead', leadId: id, chatId: '' } }
  if (h.startsWith('sales/lead/')) return { section: 'sales', leadId: safe(h.slice(11)), chatId: '' }
  if (h.startsWith('chats/')) return { section: 'chats', leadId: '', chatId: safe(h.slice(6)) }
  // #jobs is the boards, #job/<id> one job (a job's notification links there).
  const job = parseJobHash(h)
  if (job) return { section: job.screen, leadId: '', chatId: '', jobId: job.screen === 'job' ? job.jobId : '' }
  return { section: (SECTIONS as readonly string[]).includes(h) ? (h as Section) : 'home', leadId: '', chatId: '' }
}

// `badge` is the count at the top right (orange; amber for 'warn'); `badge2` is
// a second count at the top left, in green, for a different kind of waiting.
// With `href` it is a real link: a plain click switches screen in place, while
// Ctrl/Cmd/Shift-click, a middle click and "open in new tab" are left to the
// browser, so any screen can be opened beside the one being worked in.
function RailButton({ icon, label, text, active, badge, badgeTone, badge2, onClick, href, expanded }: { icon: React.ReactNode; label: string; text: string; active?: boolean; badge?: number; badgeTone?: 'alert' | 'warn'; badge2?: number; onClick?: () => void; href?: string; expanded?: boolean }) {
  const cls = `relative w-[72px] shrink-0 py-[3px] [@media(min-height:1000px)]:py-2 flex flex-col items-center gap-0.5 [@media(min-height:1000px)]:gap-1 rounded-md transition-colors outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${active ? 'bg-[#17494d] text-white' : 'text-[#c3d6d7] hover:bg-[#17494d] hover:text-white'}`
  const inner = (
    <>
      {icon}
      <span className="text-[11px] leading-none font-medium">{text}</span>
      {!!badge && <span className={`absolute top-1 right-3 min-w-[16px] h-4 px-1 rounded-full text-white text-[10px] font-bold leading-4 text-center tabular-nums ${badgeTone === 'warn' ? 'bg-[#ad5918]' : 'bg-[#e34f32]'}`}>{badge > 99 ? '99+' : badge}</span>}
      {!!badge2 && <span className="absolute top-1 left-3 min-w-[16px] h-4 px-1 rounded-full bg-[#038153] text-white text-[10px] font-bold leading-4 text-center tabular-nums">{badge2 > 99 ? '99+' : badge2}</span>}
    </>
  )
  if (href) {
    return (
      <a href={href} title={label} aria-label={label} aria-current={active ? 'page' : undefined} className={cls}
        onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); onClick?.() }}>{inner}</a>
    )
  }
  return <button type="button" onClick={onClick} title={label} aria-label={label} aria-current={active ? 'page' : undefined} aria-expanded={expanded} className={cls}>{inner}</button>
}

export default function ZdApp() {
  const [me, setMe] = useState<Me | null>(null)
  const [section, setSectionState] = useState<Section>('home')
  const [leadId, setLeadId] = useState('')
  const [jobId, setJobId] = useState('')
  const backTo = useRef<Section>('leads')
  const backJob = useRef('')
  const [sessions, setSessions] = useState<Session[]>([])
  const [loaded, setLoaded] = useState(false)
  const [view, setView] = useState<View>('unassigned')
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [detail, setDetail] = useState<VisitorDetail | null>(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [visitors, setVisitors] = useState<LiveVisitor[]>([])
  const [liveChatCount, setLiveChatCount] = useState(0)
  // A chat opened from the visitor history or from search may be in neither
  // the conversation list nor the live visitors; this is what it is drawn from.
  const [stub, setStub] = useState<Session | null>(null)
  // True once the open chat's thread has been fetched, so an empty thread can
  // say "nothing here" instead of "loading" for ever.
  const [threadLoaded, setThreadLoaded] = useState(false)
  const [visitorTyping, setVisitorTyping] = useState(false)
  const [assigning, setAssigning] = useState(false)
  // Whether the assistant answers visitors on this desk's sites at all (the
  // server's switch, told to us by the conversations poll). null until known.
  const [botEnabled, setBotEnabled] = useState<boolean | null>(null)
  // Who of the team has ZeeDesk open right now.
  const [team, setTeam] = useState<TeamAgent[]>([])
  const [showTeam, setShowTeam] = useState(false)
  const [showMe, setShowMe] = useState(false)
  // What the Leads screen opens filtered to, when a count on Home was clicked.
  const [leadsPreset, setLeadsPreset] = useState<{ n: number; preset: LeadsPreset } | null>(null)
  // Send the reply in the visitor's language (only offered when they wrote in one).
  const [translateOut, setTranslateOut] = useState(false)
  const [blockedIps, setBlockedIps] = useState<string[]>([])
  // Rail counts from the one 60 s poll: tasks due, unread customer emails, WhatsApp waiting.
  const [counts, setCounts] = useState({ tasks: 0, overdue: 0, unread: 0, wa: 0 })
  const [searching, setSearching] = useState(false)
  const [sound, setSound] = useState(() => { try { return typeof localStorage === 'undefined' || localStorage.getItem('zd-sound') !== 'off' } catch { return true } })
  const [showInfo, setShowInfo] = useState(true)
  // Notifications on THIS device (app/zd/push.ts). 'unsupported' until read.
  const [push, setPush] = useState<PushState>('unsupported')
  const [pushNote, setPushNote] = useState('')
  const [pushBusy, setPushBusy] = useState(false)

  const lastUserAt = useRef<Record<string, string>>({})
  const seeded = useRef(false)
  const soundRef = useRef(sound)
  // One sound per event across every open tab, a burst is one sound
  // (lib/chimegate.ts, 18 Dec 2026). If the browser holds sound back, the event
  // is owed: a pill says so and the first click plays it once.
  const [soundBlocked, setSoundBlocked] = useState(false)
  const owedChime = useRef<(() => void) | null>(null)
  const ringFor = useCallback((keys: string[], play: () => void): boolean => ringOnce('zd-chime-ledger', keys, () => {
    if (!soundRef.current) return
    play()
    setTimeout(() => { if (!soundRunning()) { owedChime.current = play; setSoundBlocked(true) } }, 400)
  }), [])
  useEffect(() => {
    if (!soundBlocked) return
    const unlock = () => {
      unlockSound()
      setTimeout(() => {
        if (!soundRunning()) return
        setSoundBlocked(false)
        const owed = owedChime.current; owedChime.current = null
        owed?.()
      }, 150)
    }
    window.addEventListener('pointerdown', unlock, true)
    window.addEventListener('keydown', unlock, true)
    return () => { window.removeEventListener('pointerdown', unlock, true); window.removeEventListener('keydown', unlock, true) }
  }, [soundBlocked])
  const scroller = useRef<HTMLDivElement | null>(null)
  const fileInput = useRef<HTMLInputElement | null>(null)
  const typingPing = useRef(0)
  const openRef = useRef<string | null>(null)
  // Chats this tab has already tried to pick up by typing, so one draft is one request.
  const claimed = useRef<Set<string>>(new Set())
  // Whether the agent is parked at the bottom of the thread; a poll must not
  // pull them down while they read back through it.
  const atBottom = useRef(true)
  const lastThread = useRef<{ id: string | null; last: string }>({ id: null, last: '' })

  useEffect(() => {
    fetch('/api/auth/me').then((r) => (r.ok ? r.json() : null)).then((m) => {
      if (!m?.email) { window.location.href = '/login'; return }
      setMe(m)
    }).catch(() => { window.location.href = '/login' })
    // The first click also asks for desktop-notification permission, so the
    // arrival/message alerts can reach an agent working on another tab. A
    // browser only lets a page ask after a gesture, which is why it sits here.
    const unlock = () => {
      unlockSound()
      try { if (typeof Notification !== 'undefined' && Notification.permission === 'default') void Notification.requestPermission() } catch { /* ignore */ }
    }
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    const onVisible = () => { if (!document.hidden) awayClear() }
    document.addEventListener('visibilitychange', onVisible)
    return () => { window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock); document.removeEventListener('visibilitychange', onVisible) }
  }, [])

  // Opening a chat clears the previous one's thread, draft and customer panel
  // here, in the handler, so the old conversation never shows under a new name.
  const openChat = useCallback((id: string) => {
    if (openRef.current !== id) { setMessages([]); setDetail(null); setNotice(''); setText(''); setTranslateOut(false); setThreadLoaded(false); setVisitorTyping(false) }
    openRef.current = id
    setOpenId(id)
    // Keep the address on the open chat while Chats is the screen, without a
    // history entry per chat looked at.
    if (readHash().section === 'chats') window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#chats/${encodeURIComponent(id)}`)
  }, [])

  // ── Which screen is open ──
  useEffect(() => {
    const sync = () => {
      const h = readHash()
      setSectionState(h.section); setLeadId(h.leadId); setJobId(h.jobId ?? '')
      if (h.chatId) openChat(h.chatId)
      // Back on Chats with a conversation still open: the address names it again.
      else if (h.section === 'chats' && openRef.current) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#chats/${encodeURIComponent(openRef.current)}`)
    }
    // Coming back from the Google sign-in lands on "/?gmail=…": that belongs to the profile screen.
    if (!window.location.hash && new URLSearchParams(window.location.search).has('gmail')) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}#team`)
    const first = setTimeout(sync, 0)
    window.addEventListener('hashchange', sync)
    return () => { clearTimeout(first); window.removeEventListener('hashchange', sync) }
  }, [openChat])
  const setSection = useCallback((next: Section) => { window.location.hash = next === 'home' ? '' : next }, [])
  const openLead = useCallback((recordId: string) => {
    const at = readHash()
    const from = at.section
    if (from !== 'lead') { backTo.current = from; backJob.current = from === 'job' ? (at.jobId ?? '') : '' }
    window.location.hash = `lead/${encodeURIComponent(recordId)}`
  }, [])

  // ── Conversations: one poll feeds the queue, the rail badge and the chime ──
  const loadSessions = useCallback(async () => {
    const data = await fetch('/api/admin/conversations').then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (!data) return
    const list: Session[] = data.sessions ?? []
    let fresh = false
    const keys: string[] = []
    const next: Record<string, string> = {}
    for (const s of list) {
      if (s.last_role !== 'user') continue
      next[s.session_id] = s.last_at
      if (seeded.current && lastUserAt.current[s.session_id] !== s.last_at) { fresh = true; keys.push(`m:${s.session_id}:${s.last_at}`) }
    }
    lastUserAt.current = next
    // Signing in to chats that were already waiting is not a new event.
    if (fresh && ringFor(keys, chatDing)) {
      const who = list.find((x) => x.last_role === 'user')
      awayAlert('New message from a customer', who ? `${who.lead?.name || who.lead?.email || 'A visitor'} · ${who.site_name}` : 'Someone is waiting for a reply', who ? `chats/${encodeURIComponent(who.session_id)}` : 'chats')
    }
    seeded.current = true
    if (typeof data.bot_enabled === 'boolean') setBotEnabled(data.bot_enabled)
    setSessions(list)
    const cutoff = Date.now() - 30 * 60 * 1000
    setLiveChatCount(list.filter((s) => Date.parse(s.last_at) > cutoff || (s.last_role === 'user' && !s.assignedTo)).length)
    setLoaded(true)
  }, [ringFor])

  useEffect(() => {
    if (!me) return
    const first = setTimeout(loadSessions, 0)
    // 10s while the tab is looked at, every fourth tick while it is not, so a
    // customer's message still reaches an agent working in another tab.
    const t = setInterval(whenVisible(() => { void loadSessions() }), 10000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [me, loadSessions])

  // ── On duty ──
  // Once a minute while ZeeDesk is open, tell the server this member is here.
  // It is what the attendance register and "who is online" are built from, and
  // it is deliberately not paused on a hidden tab: an agent working in another
  // tab is still on duty.
  useEffect(() => {
    if (!me) return
    const beat = () => { fetch('/api/admin/presence', { method: 'POST' }).catch(() => {}) }
    beat()
    const t = setInterval(beat, 60000)
    return () => clearInterval(t)
  }, [me])
  // Who else is on: the team's own list, refreshed every 20s.
  useEffect(() => {
    if (!me) return
    const pull = () => fetch('/api/admin/presence').then((r) => (r.ok ? r.json() : null)).then((d) => { if (Array.isArray(d?.agents)) setTeam(d.agents) }).catch(() => {})
    const first = setTimeout(pull, 0)
    const t = setInterval(whenVisible(pull), 20000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [me])

  // A chat opened from the Visitors list has usually not been written in yet,
  // so it is not in `sessions`. It used to fall through to the empty "Pick a
  // chat" pane (owner, 2026-11-25: "clicked the visitor and nothing shows").
  // Stand a session up from the live-visitor row instead, so the agent gets a
  // header and a composer and can say hello first; the widget's open panel
  // polls for replies, so the greeting lands on the visitor's screen.
  const open = useMemo<Session | null>(() => {
    if (!openId) return null
    const known = sessions.find((s) => s.session_id === openId)
    if (known) return known
    const v = visitors.find((x) => x.session_id === openId)
    if (v) return { session_id: v.session_id, site_id: v.site_id, site_name: v.site_name, preview: '', last_at: v.last_seen, message_count: 0, mode: 'bot', lead: null, assignedTo: null }
    if (stub && stub.session_id === openId) return stub
    // A chat reached by its address (#chats/<id>) that is older than the list:
    // the visitor's details say which site it belongs to.
    if (detail && detail.session_id === openId && detail.site_id) {
      const name = sessions.find((x) => x.site_id === detail.site_id)?.site_name ?? visitors.find((x) => x.site_id === detail.site_id)?.site_name ?? detail.site_id
      return { session_id: openId, site_id: detail.site_id, site_name: name, preview: '', last_at: detail.stats.last_seen ?? '', message_count: 1, mode: 'human', lead: null, assignedTo: null }
    }
    return null
  }, [sessions, visitors, openId, stub, detail])

  const { analysis, visitorLang } = useChatTranslation(openId, messages)

  const loadMessages = useCallback(async (id: string) => {
    const data = await fetch(`/api/admin/messages?sessionId=${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (!data) return
    if (openRef.current !== id) return
    const next: ChatMsg[] = data.messages ?? []
    setMessages((prev) => (prev.length === next.length && prev.length > 0 && prev[prev.length - 1].id === next[next.length - 1].id && prev[prev.length - 1].message === next[next.length - 1].message ? prev : next))
    setVisitorTyping(data.visitorTyping === true)
    setThreadLoaded(true)
  }, [])
  // The customer panel: who they are, where they came from, what they looked at.
  const loadDetail = useCallback(async (id: string) => {
    const d = await fetch(`/api/admin/visitor?sessionId=${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    const v = d?.detail ?? d
    if (v?.contact && openRef.current === id) setDetail(v)
  }, [])

  useEffect(() => {
    if (!openId) return
    const first = setTimeout(() => { void loadMessages(openId); void loadDetail(openId) }, 0)
    // Messages every 3s; the panel every 20s, so the pages a visitor is moving
    // through and their visit count stay current while the chat is open.
    const t = setInterval(whenVisible(() => { void loadMessages(openId) }), 3000)
    const t2 = setInterval(whenVisible(() => { void loadDetail(openId) }), 20000)
    // Coming back to the tab catches the open chat up at once.
    const onVisible = () => { if (!document.hidden) { void loadMessages(openId); void loadDetail(openId) } }
    document.addEventListener('visibilitychange', onVisible)
    return () => { clearTimeout(first); clearInterval(t); clearInterval(t2); document.removeEventListener('visibilitychange', onVisible) }
  }, [openId, loadMessages, loadDetail])

  // Jump to the newest message when a chat is opened, and when one arrives
  // while the agent is already at the bottom. Scrolled up to read history,
  // their place is kept through the 3s refreshes.
  useEffect(() => {
    const el = scroller.current
    if (!el) return
    const last = messages.length ? messages[messages.length - 1].id : ''
    const switched = lastThread.current.id !== openId
    if (switched || (atBottom.current && (last !== lastThread.current.last || visitorTyping))) { el.scrollTop = el.scrollHeight; atBottom.current = true }
    lastThread.current = { id: openId, last }
  }, [messages, openId, visitorTyping])
  const onThreadScroll = useCallback(() => {
    const el = scroller.current
    if (el) atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }, [])

  // ── Live visitors: polled on every screen, so an arrival always rings ──
  // It used to load only while the Visitors screen was open, so an agent on
  // Chats or Home heard nothing when a customer landed (owner, 2026-11-25).
  // Any BRAND-NEW session gets the doorbell plus, on a hidden tab, a desktop
  // notification. Seeded silently on the first poll so opening the app to two
  // visitors already browsing is not two events. A hidden tab polls on a
  // slower beat (every fourth tick) rather than not at all, so the alert can
  // still reach the agent wherever they are.
  const prevVisitorIds = useRef<Set<string>>(new Set())
  const visitorsSeeded = useRef(false)
  const loadVisitors = useCallback(async () => {
    const d = await fetch('/api/visitor/active').then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (!d || visitorIdsOf(d) === null) return
    const list: LiveVisitor[] = d.visitors ?? []
    const arrivals = list.filter((v) => !prevVisitorIds.current.has(v.session_id))
    if (visitorsSeeded.current && arrivals.length > 0 && ringFor(arrivals.map((v) => `v:${v.session_id}`), visitorDing)) {
      awayAlert(arrivals.length === 1 ? 'Someone is on your site' : `${arrivals.length} visitors are on your sites`, arrivals[0].site_name || 'A visitor just arrived', 'visitors')
    }
    visitorsSeeded.current = true
    prevVisitorIds.current = new Set(list.map((v) => v.session_id))
    setVisitors(list)
  }, [ringFor])
  useEffect(() => {
    if (!me) return
    const first = setTimeout(loadVisitors, 0)
    let missed = 0
    const t = setInterval(() => {
      if (!document.hidden) { missed = 0; loadVisitors(); return }
      if (++missed >= 4) { missed = 0; loadVisitors() }
    }, VISITOR_POLL_MS)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [me, loadVisitors])

  // ── Rail counts ──
  // One request a minute, the same endpoint and beat the other desk's
  // dashboard uses: this member's tasks that are overdue or due today, unread
  // customer emails and WhatsApp conversations waiting on a reply. The query
  // behind it is not cheap, so it must not be polled faster (CLAUDE.md §6).
  // A RISE in unread emails or waiting WhatsApp conversations rings the reply
  // bell and, on a hidden tab, raises a desktop notification: a customer
  // answering is an event, and a number changing on the rail is easy to miss.
  // Seeded silently, so signing in to three waiting replies is not three events.
  const hasTasks = !!me && hasFeature(me.workspace as Parameters<typeof hasFeature>[0], 'tasks')
  const prevCounts = useRef<{ unread: number; wa: number } | null>(null)
  useEffect(() => {
    if (!hasTasks) return
    const pull = () => fetch('/api/tasks/count').then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!d) return
      const n = (v: unknown) => (typeof v === 'number' ? v : 0)
      const unread = n(d.unreadReplies), wa = n(d.waWaiting)
      const before = prevCounts.current
      if (before && (unread > before.unread || wa > before.wa)
        && ringFor([...(unread > before.unread ? [countKey('r', unread, Date.now())] : []), ...(wa > before.wa ? [countKey('w', wa, Date.now())] : [])], replyDing)) {
        if (unread > before.unread) awayAlert('A customer replied by email', `${unread} repl${unread === 1 ? 'y' : 'ies'} waiting on you`, 'inbox')
        else awayAlert('A customer wrote on WhatsApp', `${wa} conversation${wa === 1 ? '' : 's'} waiting on a reply`, 'inbox')
      }
      prevCounts.current = { unread, wa }
      setCounts({ tasks: n(d.count), overdue: n(d.overdue), unread, wa })
    }).catch(() => {})
    const first = setTimeout(pull, 0)
    const t = setInterval(whenVisible(pull), 60000)
    return () => { clearTimeout(first); clearInterval(t) }
  }, [hasTasks, ringFor])

  // ── Blocked visitors ──
  // This desk's own blocked addresses (the server keeps one list per desk),
  // read once so a chat's customer panel knows whether its visitor is blocked.
  useEffect(() => {
    if (!me) return
    fetch('/api/admin/block').then((r) => (r.ok ? r.json() : null)).then((d) => { if (Array.isArray(d?.ips)) setBlockedIps(d.ips) }).catch(() => {})
  }, [me])
  const setIpBlock = useCallback(async (ip: string, block: boolean): Promise<string> => {
    const res = await fetch('/api/admin/block', json({ ip, block })).catch(() => null)
    if (!res || !res.ok) return block ? 'That address was not blocked. Try again.' : 'That address was not unblocked. Try again.'
    setBlockedIps((prev) => (block ? Array.from(new Set([...prev, ip])).sort() : prev.filter((x) => x !== ip)))
    return ''
  }, [])

  // ── Search: Cmd/Ctrl-K from anywhere ──
  useEffect(() => {
    if (!me) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearching((v) => !v) }
      // "/" opens search too, unless the person is typing somewhere.
      if (e.key === '/' && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const t = e.target as HTMLElement | null
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
        e.preventDefault(); setSearching(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [me])

  // ── Actions ──
  // From another screen: Chats opens on that conversation, and the address
  // names it (the hash change is what switches the screen).
  const openChatFromScreen = useCallback((id: string) => { setView('all'); openChat(id); window.location.hash = `chats/${encodeURIComponent(id)}` }, [openChat])
  // The same, for a chat that may be older than the conversation list reaches:
  // the caller says which site it is on, so there is a header to draw.
  const openChatWithHint = useCallback((id: string, hint?: ChatHint) => {
    if (hint) setStub({ session_id: id, site_id: hint.site_id, site_name: hint.site_name, preview: '', last_at: hint.last_at, message_count: 1, mode: 'bot', lead: null, assignedTo: null })
    openChatFromScreen(id)
  }, [openChatFromScreen])
  const openLeads = useCallback((preset: LeadsPreset) => { setLeadsPreset((prev) => ({ n: (prev?.n ?? 0) + 1, preset })); setSection('leads') }, [setSection])

  // ── Notifications ──
  // Where this device stands, and the sound switch told to the worker (on
  // load too: a freshly started worker has never been told).
  useEffect(() => {
    if (!me) return
    let alive = true
    readPushState().then((s) => { if (alive) setPush(s) })
    return () => { alive = false }
  }, [me])
  useEffect(() => { mirrorSoundToWorker(sound) }, [sound])
  // A chat notification opens "/?…&session=<id>": land on that chat, then
  // tidy the address so a reload does not reopen it.
  useEffect(() => {
    if (!me) return
    const sid = new URLSearchParams(window.location.search).get('session')
    if (!sid) return
    const first = setTimeout(() => {
      window.history.replaceState(null, '', window.location.pathname)
      openChatFromScreen(sid)
    }, 0)
    return () => clearTimeout(first)
  }, [me, openChatFromScreen])
  const patch = useCallback((id: string, change: Partial<Session>) => setSessions((prev) => prev.map((s) => (s.session_id === id ? { ...s, ...change } : s))), [])

  async function assign(action: 'claim' | 'release') {
    if (!open || !me || assigning) return
    setAssigning(true)
    const before = open.assignedTo ?? null
    patch(open.session_id, { assignedTo: action === 'claim' ? me.email : null })
    const resp = await fetch('/api/admin/assign', json({ sessionId: open.session_id, siteId: open.site_id, action })).catch(() => null)
    const res = resp && resp.ok ? await resp.json().catch(() => null) : null
    // The server's answer stands (a release can be refused when someone else
    // holds the chat); no answer at all puts it back as it was and says so.
    if (res) patch(open.session_id, { assignedTo: res.assignedTo ?? null })
    else { patch(open.session_id, { assignedTo: before }); setNotice(action === 'claim' ? 'The chat was not assigned. Try again.' : 'The chat was not released. Try again.') }
    setAssigning(false)
  }

  async function setMode(mode: 'human' | 'bot') {
    if (!open) return
    patch(open.session_id, { mode })
    await fetch('/api/admin/mode', json({ sessionId: open.session_id, mode })).catch(() => {})
  }

  async function send() {
    if (!open || !me || busy) return
    const body = text.trim()
    if (!body) return
    setBusy(true); setNotice('')
    // Asked to send it in the visitor's language: nothing goes out until the
    // translation exists, so the agent never sends English believing it was translated.
    let outgoing = body
    if (translateOut && visitorLang) {
      const translated = await translateReply(open.session_id, body, visitorLang)
      if (!translated) { setNotice(`The reply could not be translated into ${visitorLang}. Try again, or untick the translation to send it as written.`); setBusy(false); return }
      outgoing = translated
    }
    // Replying means a person has joined: the assistant steps back first.
    if (open.mode === 'bot') await setMode('human')
    const resp = await fetch('/api/admin/reply', json({ sessionId: open.session_id, siteId: open.site_id, message: outgoing })).catch(() => null)
    const res = resp ? await resp.json().catch(() => null) : null
    if (!resp || !resp.ok) {
      setNotice(resp?.status === 409 ? `${short(res?.assignedTo) || 'Another agent'} is handling this chat. Take it over to reply.` : (res?.error || 'That did not send. Try again.'))
      if (res?.assignedTo) patch(open.session_id, { assignedTo: res.assignedTo })
      setBusy(false)
      return
    }
    if (res?.assignedTo) patch(open.session_id, { assignedTo: res.assignedTo })
    setText('')
    await loadMessages(open.session_id)
    setBusy(false)
  }

  async function upload(file: File) {
    if (!open || busy) return
    if (file.size > 10 * 1024 * 1024) { setNotice('That file is over 10 MB.'); return }
    setBusy(true); setNotice('')
    const fd = new FormData()
    fd.append('file', file); fd.append('siteId', open.site_id); fd.append('sessionId', open.session_id)
    const resp = await fetch('/api/upload', { method: 'POST', body: fd }).catch(() => null)
    const res = resp ? await resp.json().catch(() => null) : null
    if (!resp || !resp.ok) {
      setNotice(resp?.status === 409 ? `${short(res?.assignedTo) || 'Another agent'} is handling this chat. Take it over to send a file.` : (res?.error || 'The upload failed.'))
      if (resp?.status === 409 && res?.assignedTo) patch(open.session_id, { assignedTo: res.assignedTo })
    } else {
      // Sending a file joins the chat: the server has paused the assistant.
      patch(open.session_id, { mode: 'human' })
      await loadMessages(open.session_id)
    }
    setBusy(false)
  }

  function typing(value: string) {
    setText(value)
    if (!open || !value.trim()) return
    // Starting to write picks up a chat nobody holds, so every other agent
    // sees at once that it is being answered. Never takes one that is held:
    // the server only assigns it if it is still free, and what it says stands.
    if (me && !open.assignedTo && !claimed.current.has(open.session_id)) {
      const sid = open.session_id
      claimed.current.add(sid)
      patch(sid, { assignedTo: me.email })
      fetch('/api/admin/assign', json({ sessionId: sid, siteId: open.site_id, action: 'claim', onlyIfFree: true }))
        .then((r) => (r.ok ? r.json() : null)).then((res) => { if (res) patch(sid, { assignedTo: res.assignedTo ?? null }) }).catch(() => {})
    }
    const now = Date.now()
    if (now - typingPing.current < 3000) return
    typingPing.current = now
    fetch('/api/admin/typing', json({ sessionId: open.session_id })).catch(() => {})
  }

  function toggleSound() {
    const next = !sound
    setSound(next); soundRef.current = next
    try { localStorage.setItem('zd-sound', next ? 'on' : 'off') } catch { /* ignore */ }
    if (next) { unlockSound(); replyDing() }
  }

  async function togglePush() {
    if (pushBusy) return
    setPushBusy(true)
    const r = push === 'on' ? await disablePush() : await enablePush()
    setPush(r.state); setPushNote(r.note); setPushBusy(false)
  }

  async function logout() {
    await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {})
    window.location.href = '/login'
  }

  // ── Derived queue ──
  const waiting = useMemo(() => sessions.filter((s) => s.last_role === 'user' && !s.assignedTo), [sessions])
  // The Chats badge counts every chat that is LIVE — any message in the last
  // 30 minutes (the widget's own session gap), whoever wrote last, plus any
  // older chat still waiting unassigned. It used to count only the waiting
  // ones, so an agent saw "2" on Visitors and nothing on Chats while two
  // conversations were in progress (owner, 2026-11-25). Recomputed on every
  // 10 s poll, so a chat drops off the count on its own as it goes quiet.
  // Counted inside the poll (not during render): the clock is read once per
  // fetch, so the number is stable between renders.
  const mine = useMemo(() => sessions.filter((s) => me && s.assignedTo === me.email), [sessions, me])
  const queue = useMemo(() => {
    const base = view === 'unassigned' ? waiting : view === 'mine' ? mine : sessions
    const q = query.trim().toLowerCase()
    const rows = q ? base.filter((s) => `${visitorName(s)} ${s.site_name} ${s.preview} ${s.lead?.email ?? ''} ${(s.tags ?? []).join(' ')}`.toLowerCase().includes(q)) : base
    return [...rows].sort((a, b) => b.last_at.localeCompare(a.last_at))
  }, [view, waiting, mine, sessions, query])

  if (!me) return <div className="h-screen flex items-center justify-center text-sm text-[#68737d]">Loading your workspace…</div>

  const ws = me.workspace as Parameters<typeof hasFeature>[0]
  // The server decides again on every request; this only hides the button.
  const mayCost = canUseCosting({ role: me.role === 'admin' ? 'admin' : 'standard', workspace: ws, email: me.email })
  const screen = { me, openLead, openChat: openChatFromScreen }
  const railGroups: { text: string; label: string; icon: React.ReactNode; items: RailGroupItem[] }[] = [
    { text: 'Deals', label: 'Deals, lost leads, jobs and costing', icon: <Target size={20} />, items: [
      ...(hasFeature(ws, 'opportunities') && !me.ownLeadsOnly ? [{ href: '#opportunities', icon: <Target size={16} />, railIcon: <Target size={20} />, label: 'Deals', title: 'Opportunities: who is waiting, what can close this month', active: section === 'opportunities', onClick: () => setSection('opportunities') }] : []),
      ...(hasFeature(ws, 'lost') ? [{ href: '#lost', icon: <Undo2 size={16} />, railIcon: <Undo2 size={20} />, label: 'Lost', title: 'Lost leads', active: section === 'lost', onClick: () => setSection('lost') }] : []),
      ...(hasFeature(ws, 'jobs') ? [{ href: '#jobs', icon: <Hammer size={16} />, railIcon: <Hammer size={20} />, label: 'Jobs', title: 'Jobs: design, estimation and production work', active: section === 'jobs' || section === 'job', onClick: () => setSection('jobs') }] : []),
      ...(mayCost ? [{ href: '#costing', icon: <Calculator size={16} />, railIcon: <Calculator size={20} />, label: 'Costing', title: 'Costing: what each order cost to make, and its shipping status', active: section === 'costing', onClick: () => setSection('costing') }] : []),
    ] },
    { text: 'Reports', label: 'Reports, sales, lead count, follow-ups, lessons and checks', icon: <BarChart3 size={20} />, items: [
      ...(hasFeature(ws, 'reports') ? [{ href: '#reports', icon: <BarChart3 size={16} />, railIcon: <BarChart3 size={20} />, label: 'Reports', active: section === 'reports', onClick: () => setSection('reports') }] : []),
      ...(me.role === 'admin' ? [{ href: '#sales', icon: <CircleDollarSign size={16} />, railIcon: <CircleDollarSign size={20} />, label: 'Sales', active: section === 'sales', onClick: () => setSection('sales') }] : []),
      ...(me.role === 'admin' ? [{ href: '#leadcount', icon: <Tally5 size={16} />, railIcon: <Tally5 size={20} />, label: 'Lead count', title: "Lead count: the month's leads by site", active: section === 'leadcount', onClick: () => setSection('leadcount') }] : []),
      ...(me.role === 'admin' && hasFeature(ws, 'followups') ? [{ href: '#followups', icon: <MailCheck size={16} />, railIcon: <MailCheck size={20} />, label: 'Daily follow-ups', active: section === 'followups', onClick: () => setSection('followups') }] : []),
      ...(me.role === 'admin' && hasFeature(ws, 'botlessons') ? [{ href: '#lessons', icon: <GraduationCap size={16} />, railIcon: <GraduationCap size={20} />, label: 'Assistant lessons', active: section === 'lessons', onClick: () => setSection('lessons') }] : []),
      ...(me.role === 'admin' ? [{ href: '#nothinghidden', icon: <ShieldCheck size={16} />, railIcon: <ShieldCheck size={20} />, label: 'Checks (nothing hidden)', title: 'Nothing hidden: every stored enquiry checked against the lists the team sees', active: section === 'nothinghidden', onClick: () => setSection('nothinghidden') }] : []),
    ] },
  ]
  const openPage = open ? visitors.find((v) => v.session_id === open.session_id)?.page_title : null
  const openIp = detail?.technical.ip ?? null
  const lockedByOther = !!open?.assignedTo && open.assignedTo !== me.email
  const VIEWS: { key: View; label: string; title: string; count: number }[] = [
    { key: 'unassigned', label: 'Waiting', title: 'Chats waiting for a reply that nobody has picked up', count: waiting.length },
    { key: 'mine', label: 'Yours', title: 'Chats assigned to you', count: mine.length },
    { key: 'all', label: 'All', title: 'Every chat', count: sessions.length },
    { key: 'live', label: 'On site', title: 'Visitors on your sites right now. Open one to write to them first.', count: visitors.length },
  ]
  const bySession = new Map(sessions.map((x) => [x.session_id, x]))
  const liveChats: Record<string, LiveChatState> = {}
  for (const v of visitors) {
    const c = bySession.get(v.session_id)
    if (c) liveChats[v.session_id] = { assignedTo: c.assignedTo ?? null, waiting: c.last_role === 'user' && !c.assignedTo, messages: c.message_count }
  }
  const liveQueue = (() => {
    const q = query.trim().toLowerCase()
    const rows = q ? visitors.filter((v) => `${v.site_name} ${v.page_title ?? ''} ${v.page_url ?? ''} ${v.city ?? ''} ${v.country ?? ''} ${v.referrer ?? ''}`.toLowerCase().includes(q)) : visitors
    // First seen first: a visitor's arrival time never changes, so a row keeps its place between polls.
    return [...rows].sort((a, b) => (a.created_at === b.created_at ? a.session_id.localeCompare(b.session_id) : a.created_at.localeCompare(b.created_at)))
  })()
  const openLive = open ? visitors.find((v) => v.session_id === open.session_id) ?? null : null
  const thread = messages.filter((m) => m.message !== '(session started)')
  const online = team.filter((a) => a.online).length
  const openStub = (id: string, siteId: string, siteName: string, lastAt: string) => {
    setStub({ session_id: id, site_id: siteId, site_name: siteName, preview: '', last_at: lastAt, message_count: 1, mode: 'human', lead: null, assignedTo: null })
    openChat(id)
  }

  return (
    <div className="relative h-screen flex bg-white text-[#2f3941] text-[14px] overflow-hidden" style={{ fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif' }}>
      {/* ── Rail ── */}
      <nav aria-label="Sections" className="w-[84px] shrink-0 flex flex-col items-center py-2 [@media(min-height:860px)]:py-3 gap-0.5 overflow-y-auto [scrollbar-width:thin] [scrollbar-color:#3d6b6f_transparent]" style={{ backgroundColor: KALE }}>
        <div className="w-9 h-9 mb-3 rounded-lg bg-white/95 flex items-center justify-center" title="ZeeDesk">
          <svg viewBox="0 0 24 24" className="w-5 h-5" aria-hidden><path d="M4 5h16L8 19h12" fill="none" stroke={KALE} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </div>
        <RailButton icon={<Search size={20} />} label="Search leads (Ctrl or Cmd + K)" text="Search" active={searching} onClick={() => setSearching(true)} />
        <RailButton href="#" icon={<LayoutDashboard size={20} />} label="Dashboard" text="Home" active={section === 'home'} onClick={() => setSection('home')} />
        <RailButton href="#chats" icon={<MessageSquare size={20} />} label={liveChatCount ? `Chats: ${liveChatCount} in progress or waiting, ${waiting.length} waiting for a reply` : 'Chats'} text="Chats" active={section === 'chats'} badge={liveChatCount} onClick={() => setSection('chats')} />
        <RailButton href="#visitors" icon={<Users size={20} />} label={`${visitors.length} visitor${visitors.length === 1 ? '' : 's'} on your sites right now`} text="Visitors" active={section === 'visitors'} badge={visitors.length} onClick={() => setSection('visitors')} />
        <RailButton href="#leads" icon={<Contact size={20} />} label="Leads" text="Leads" active={section === 'leads' || section === 'lead'} onClick={() => { setLeadsPreset(null); setSection('leads') }} />
        {hasFeature(ws, 'email') && <RailButton href="#inbox" icon={<Inbox size={20} />} text="Inbox" active={section === 'inbox'} onClick={() => setSection('inbox')}
          label={counts.unread || counts.wa ? `Inbox: ${counts.unread} unread customer email${counts.unread === 1 ? '' : 's'}, ${counts.wa} WhatsApp conversation${counts.wa === 1 ? '' : 's'} waiting on a reply` : 'Inbox'}
          badge={counts.unread} badge2={hasFeature(ws, 'whatsapp') ? counts.wa : 0} />}
        {missedCallsApply(ws) && <RailButton href="#calls" icon={<PhoneMissed size={20} />} label="Missed calls: calls nobody answered, and whether anyone called back" text="Missed" active={section === 'calls'} onClick={() => setSection('calls')} />}
        {hasFeature(ws, 'pipeline') && <RailButton href="#pipeline" icon={<KanbanSquare size={20} />} label="Pipeline" text="Pipeline" active={section === 'pipeline'} onClick={() => setSection('pipeline')} />}
        {hasFeature(ws, 'tasks') && <RailButton href="#tasks" icon={<CheckSquare size={20} />} text="Tasks" active={section === 'tasks'} onClick={() => setSection('tasks')}
          label={counts.tasks ? `Tasks: ${counts.overdue} overdue, ${counts.tasks - counts.overdue} due today` : 'Tasks: nothing due'}
          badge={counts.tasks} badgeTone={counts.overdue > 0 ? 'alert' : 'warn'} />}
        {/* Grouped (owner, 18 Dec 2026, like WizPack's header): everything with a
            live badge stays on the rail; the rest sits under Deals and Reports. */}
        {railGroups.map((g) => g.items.length === 1
          ? <RailButton key={g.items[0].href} href={g.items[0].href} icon={g.items[0].railIcon ?? g.items[0].icon} label={g.items[0].title ?? g.items[0].label} text={g.items[0].label} active={g.items[0].active} onClick={g.items[0].onClick} />
          : g.items.length > 1 ? <RailGroup key={g.text} icon={g.icon} text={g.text} label={g.label} items={g.items} /> : null)}
        <div className="flex-1" />
        {/* My own alerts (lib/notifycore.ts), the same list as the bell on the other dashboards. */}
        <NotifyBell variant="rail" />
        <RailButton icon={<UserCheck size={20} />} label={`Who is online: ${online} of ${team.length} teammate${team.length === 1 ? '' : 's'}`} text={`${online} online`} active={showTeam} expanded={showTeam} onClick={() => setShowTeam((v) => !v)} />
        <RailButton href="#team" icon={<UserCog size={20} />} label={me.role === 'admin' ? 'Team and settings' : 'Your profile'} text={me.role === 'admin' ? 'Team' : 'Profile'} active={section === 'team'} onClick={() => setSection('team')} />
        {/* Sound, alerts and sign out sit behind the avatar: with every screen
            on the rail there is no room left for three more buttons. */}
        <button type="button" onClick={() => { setShowMe((v) => !v); setShowTeam(false) }} aria-expanded={showMe} aria-label={`Your account: ${me.email}. Sound, alerts and sign out`} title={`${me.email} · ${me.role === 'admin' ? 'Admin' : 'Agent'}`}
          className="mt-1 mb-1 shrink-0 rounded-full outline-none focus-visible:ring-2 focus-visible:ring-white/70"><Avatar label={short(me.email)} tone="agent" size={34} /></button>
      </nav>
      {showTeam && (
        <>
          <button type="button" aria-label="Close the team list" className="fixed inset-0 z-30 cursor-default" onClick={() => setShowTeam(false)} />
          <div role="dialog" aria-label="Who is online" onKeyDown={(e) => { if (e.key === 'Escape') setShowTeam(false) }}
            className="absolute left-[92px] bottom-24 z-40 w-[250px] max-h-[60vh] overflow-y-auto rounded-lg border border-[#d8dcde] bg-white py-1.5 shadow-lg [scrollbar-width:thin]">
            <p className="px-3 py-1.5 flex items-center text-[11px] font-semibold uppercase tracking-wide text-[#68737d] border-b border-[#e9ebed]">Team<span className="ml-auto text-[#038153] normal-case">{online} online</span></p>
            {team.length === 0 ? <p className="px-3 py-3 text-[13px] text-[#68737d]">No teammates found.</p> : team.map((a) => (
              <p key={a.email} className="px-3 py-1.5 flex items-center gap-2 text-[13px]" title={a.email}>
                <span className={`h-2 w-2 shrink-0 rounded-full ${a.online ? 'bg-[#038153]' : 'bg-[#d8dcde]'}`} aria-hidden />
                <span className={`min-w-0 flex-1 truncate ${a.online ? 'font-medium text-[#2f3941]' : 'text-[#68737d]'}`}>{a.email === me.email ? 'You' : short(a.email)}</span>
                <span className="shrink-0 text-[11px] text-[#87929d]">{a.online ? 'Online' : a.lastSeen ? timeAgo(a.lastSeen) : 'Not seen'}</span>
              </p>
            ))}
          </div>
        </>
      )}
      {showMe && (
        <>
          <button type="button" aria-label="Close the account menu" className="fixed inset-0 z-30 cursor-default" onClick={() => setShowMe(false)} />
          <div role="dialog" aria-label="Your account" onKeyDown={(e) => { if (e.key === 'Escape') setShowMe(false) }}
            className="absolute left-[92px] bottom-3 z-40 w-[260px] rounded-lg border border-[#d8dcde] bg-white py-1.5 shadow-lg">
            <p className="px-3 py-1.5 border-b border-[#e9ebed] text-[13px]"><span className="block font-medium text-[#2f3941] truncate">{me.email}</span><span className="block text-[11px] text-[#68737d]">{me.role === 'admin' ? 'Admin' : 'Agent'}</span></p>
            <button type="button" onClick={toggleSound} title={sound ? 'New visitors, messages and customer replies ring, and notifications make a sound.' : 'Nothing rings and notifications arrive silently.'}
              className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-[13px] text-[#2f3941] hover:bg-[#f8f9f9]">{sound ? <Volume2 size={16} aria-hidden /> : <VolumeX size={16} aria-hidden />}<span className="flex-1">Sound</span><span className="text-[#68737d]">{sound ? 'On' : 'Muted'}</span></button>
            <button type="button" onClick={() => void togglePush()} title={push === 'on' ? 'Notifications are on for this device.' : push === 'blocked' ? 'Notifications are blocked in this browser. Click for how to allow them.' : 'Get notified on this device when ZeeDesk is closed.'}
              className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-[13px] text-[#2f3941] hover:bg-[#f8f9f9]">{push === 'on' ? <Bell size={16} aria-hidden /> : <BellOff size={16} aria-hidden />}<span className="flex-1">Alerts on this device</span><span className="text-[#68737d]">{push === 'on' ? 'On' : push === 'blocked' ? 'Blocked' : 'Off'}</span></button>
            <button type="button" onClick={logout} className="w-full px-3 py-2 flex items-center gap-2.5 text-left text-[13px] text-[#2f3941] hover:bg-[#f8f9f9] border-t border-[#e9ebed]"><LogOut size={16} aria-hidden />Sign out</button>
          </div>
        </>
      )}
      {/* Sound state where it cannot be missed (18 Dec 2026): muted = new chats,
          visitors and replies are silent; blocked = the browser holds sound
          back until the page is clicked, and that click plays what was missed. */}
      {(!sound || soundBlocked) && (
        <button type="button" data-sound-pill={sound ? 'blocked' : 'off'} onClick={() => { if (!sound) toggleSound() }} aria-live="polite"
          title={sound ? 'The browser blocks sound until you click the page' : 'Sound is off: new chats, visitors and customer replies are silent. Click to turn it on.'}
          className={`absolute left-[96px] ${pushNote ? "bottom-24" : "bottom-4"} z-40 inline-flex items-center gap-2 rounded-full border border-[#f5d5a8] bg-[#fff3e4] px-3.5 py-1.5 text-[12px] font-semibold text-[#ad5918] shadow-lg hover:bg-[#ffe9cf]`}>
          {sound ? <Volume2 size={14} aria-hidden /> : <VolumeX size={14} aria-hidden />}
          {sound ? 'Sound blocked by the browser: click to turn it on' : 'Sound off: turn on'}
        </button>
      )}
      {pushNote && (
        <div role="status" className="absolute left-[92px] bottom-4 z-40 max-w-[320px] rounded-lg border border-[#d8dcde] bg-white px-3 py-2.5 shadow-lg text-[13px] text-[#2f3941] flex items-start gap-2">
          <span className="flex-1">{pushNote}</span>
          <button type="button" onClick={() => setPushNote('')} aria-label="Dismiss" className="shrink-0 w-6 h-6 rounded flex items-center justify-center text-[#68737d] hover:bg-[#e9ebed]"><X size={14} /></button>
        </div>
      )}

      {section === 'home' && <Dashboard {...screen} goTo={setSection} openLeads={openLeads} waiting={waiting.map((w) => ({ session_id: w.session_id, site_id: w.site_id, site_name: w.site_name, preview: w.preview, last_at: w.last_at, name: visitorName(w) }))} />}

      {section === 'chats' && (
        <>
          {/* ── Queue ── */}
          <aside className="w-[320px] shrink-0 border-r border-[#d8dcde] flex flex-col bg-[#f8f9f9]">
            <div className="px-4 pt-4 pb-2">
              <div className="flex items-center gap-2">
                <h1 className="text-[18px] font-semibold text-[#2f3941]">Chats</h1>
                {/* Whether the assistant is answering visitors on the sites at all: a standing fact, so it is always said. */}
                {botEnabled !== null && (
                  <span className={`ml-auto inline-flex items-center gap-1 h-6 px-2 rounded-md border text-[11px] font-semibold ${botEnabled ? 'border-[#bfe3d5] bg-[#edf8f4] text-[#038153]' : 'border-[#d8dcde] bg-white text-[#68737d]'}`}
                    title={botEnabled ? 'The assistant is on: it answers visitors on your sites until an agent joins the chat.' : 'The assistant is off: every chat goes straight to your team.'}>
                    {botEnabled ? <Bot size={13} aria-hidden /> : <BotOff size={13} aria-hidden />}Assistant {botEnabled ? 'on' : 'off'}
                  </span>
                )}
              </div>
              <div className="mt-3 flex gap-1" role="tablist" aria-label="Chat views">
                {VIEWS.map((v) => (
                  <button key={v.key} role="tab" aria-selected={view === v.key} onClick={() => setView(v.key)} title={v.title}
                    className={`flex-1 h-8 rounded-md text-[12px] font-medium whitespace-nowrap transition-colors ${view === v.key ? 'bg-white text-[#1f73b7] shadow-[0_0_0_1px_#d8dcde]' : 'text-[#68737d] hover:bg-[#e9ebed]'}`}>
                    {v.label} <span className="tabular-nums opacity-80">{loaded || v.key === 'live' ? v.count : ''}</span>
                  </button>
                ))}
              </div>
              <label className="mt-3 flex items-center gap-2 h-9 px-2.5 rounded-md bg-white border border-[#d8dcde] focus-within:border-[#1f73b7]">
                <Search size={15} className="text-[#87929d]" aria-hidden />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={view === 'live' ? 'Search site, page or place' : 'Search name, site, message or tag'} aria-label={view === 'live' ? 'Search visitors' : 'Search chats'}
                  className="flex-1 bg-transparent outline-none text-[13px] placeholder:text-[#87929d]" />
              </label>
            </div>
            <div className="flex-1 overflow-y-auto [scrollbar-width:thin]">
              {view === 'live' && (liveQueue.length === 0 ? (
                <p className="px-4 py-6 text-[13px] text-[#68737d]">{query ? 'No visitor matches that search.' : 'Nobody is on your sites right now. Visitors appear here the moment they land.'}</p>
              ) : liveQueue.map((v) => {
                const chat = liveChats[v.session_id]
                return (
                  <button key={v.session_id} onClick={() => openChat(v.session_id)} title={chat?.messages ? 'Open the conversation' : 'Open a chat and write to this visitor first'}
                    className={`w-full text-left px-4 py-3 flex gap-3 border-b border-[#e9ebed] transition-colors ${v.session_id === openId ? 'bg-[#edf7ff]' : 'hover:bg-white'}`}>
                    <span className="mt-0.5 shrink-0 text-[#68737d]" title={[v.device_type, v.browser, v.os].filter(Boolean).join(' · ') || undefined}><Monitor size={16} aria-hidden /></span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className="truncate font-medium text-[#2f3941]">{v.site_name}</span>
                        <span className="ml-auto shrink-0 inline-flex items-center gap-1 text-[11px] text-[#038153]" title={`Last activity ${timeAgo(v.last_seen)}`}><span className="h-1.5 w-1.5 rounded-full bg-[#038153]" aria-hidden />on site {spanOf(v.created_at, v.last_seen) || 'now'}</span>
                      </span>
                      <span className="block truncate text-[12px] text-[#49545c]" title={v.page_url ?? undefined}>Viewing: {v.page_title || (v.page_url ?? '').replace(/^https?:\/\/[^/]+/, '') || 'Home'}</span>
                      <span className="mt-1 flex items-center gap-1.5 text-[11px] text-[#87929d]">
                        <span className="truncate">{[v.city, v.country].filter(Boolean).join(', ') || 'Location unknown'} · via {sourceOf(v.referrer)}</span>
                        {v.visits > 1 && <span className="shrink-0 px-1.5 rounded bg-[#fff3e4] text-[#ad5918]" title={`${v.visits} visits: a returning visitor`}>Visit {v.visits}</span>}
                        {chat?.assignedTo ? <span className="shrink-0 px-1.5 rounded bg-[#dceefb] text-[#144a75]" title={`Assigned to ${chat.assignedTo}`}>{chat.assignedTo === me.email ? 'You' : short(chat.assignedTo)}</span>
                          : chat?.waiting ? <span className="ml-auto shrink-0 w-2 h-2 rounded-full bg-[#e34f32]" aria-label="Waiting for a reply" /> : null}
                      </span>
                    </span>
                  </button>
                )
              }))}
              {view !== 'live' && !loaded && <p className="px-4 py-6 text-[13px] text-[#68737d]">Loading chats…</p>}
              {view !== 'live' && loaded && queue.length === 0 && (
                <p className="px-4 py-6 text-[13px] text-[#68737d]">
                  {query ? 'No chat matches that search.' : view === 'unassigned' ? 'Nobody is waiting. New chats appear here the moment a visitor writes.' : view === 'mine' ? 'You have no chats assigned to you.' : 'No chats yet.'}
                </p>
              )}
              {view !== 'live' && queue.map((s) => {
                const isOpen = s.session_id === openId
                const needs = s.last_role === 'user'
                return (
                  <button key={s.session_id} onClick={() => openChat(s.session_id)} title={`${s.site_name} · ${s.message_count} message${s.message_count === 1 ? '' : 's'} · ${formatDateTime(s.last_at)}`}
                    className={`w-full text-left px-4 py-3 flex gap-3 border-b border-[#e9ebed] transition-colors ${isOpen ? 'bg-[#edf7ff]' : 'hover:bg-white'}`}>
                    <Avatar label={visitorName(s)} />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span className={`truncate ${needs ? 'font-semibold text-[#2f3941]' : 'text-[#2f3941]'}`}>{visitorName(s)}</span>
                        <span className="ml-auto shrink-0 text-[11px] text-[#87929d] tabular-nums">{timeAgo(s.last_at)}</span>
                      </span>
                      <span className="block truncate text-[12px] text-[#68737d]">{s.preview || 'No messages yet'}</span>
                      <span className="mt-1 flex items-center gap-1.5 text-[11px] text-[#87929d]">
                        <SiteIcon siteId={s.site_id} /><span className="truncate">{s.site_name}</span>
                        {s.mode === 'bot' && botEnabled !== false && <span className="shrink-0 px-1.5 rounded bg-[#e9ebed] text-[#68737d]" title="The assistant is answering this chat">Assistant</span>}
                        {s.lead && <span className="shrink-0 px-1.5 rounded bg-[#edf8f4] text-[#038153]" title="This visitor left their contact details">Lead</span>}
                        {visitors.some((v) => v.session_id === s.session_id) && <span className="shrink-0 inline-flex items-center gap-1 text-[#038153]" title="This visitor is on the site right now"><span className="h-1.5 w-1.5 rounded-full bg-[#038153]" aria-hidden />live</span>}
                        {s.assignedTo && <span className="shrink-0 px-1.5 rounded bg-[#dceefb] text-[#144a75]" title={`Assigned to ${s.assignedTo}`}>{s.assignedTo === me.email ? 'You' : short(s.assignedTo)}</span>}
                        {(s.tags ?? []).slice(0, 2).map((t) => <span key={t} className="shrink-0 max-w-[80px] truncate px-1.5 rounded bg-[#e9ebed] text-[#49545c]">{t}</span>)}
                        {needs && <span className="ml-auto shrink-0 w-2 h-2 rounded-full bg-[#e34f32]" aria-label="Waiting for a reply" />}
                      </span>
                    </span>
                  </button>
                )
              })}
            </div>
          </aside>

          {/* ── Conversation ── */}
          <main className="flex-1 min-w-0 flex flex-col">
            {!open ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center px-6">
                <div className="w-14 h-14 rounded-full bg-[#e9f4f3] flex items-center justify-center mb-4"><MessageSquare size={24} color="#17494d" aria-hidden /></div>
                <p className="text-[16px] font-semibold">Pick a chat to start</p>
                <p className="mt-1 text-[13px] text-[#68737d] max-w-sm">Visitors who are waiting are listed on the left, newest first. Replying to one assigns it to you.</p>
              </div>
            ) : (
              <>
                <header className="h-[60px] shrink-0 px-5 flex items-center gap-3 border-b border-[#d8dcde]">
                  <Avatar label={visitorName(open)} size={36} />
                  <div className="min-w-0">
                    <p className="font-semibold truncate" title={`Chat ${open.session_id}`}>{visitorName(open)}</p>
                    <p className="text-[12px] text-[#68737d] truncate" title={open.assignedTo ? `Assigned to ${open.assignedTo}` : undefined}><SiteIcon siteId={open.site_id} />{' '}{open.site_name}{open.assignedTo ? ` · ${open.assignedTo === me.email ? 'Assigned to you' : `With ${short(open.assignedTo)}`}` : ' · Unassigned'}{openLive ? ' · on the site now' : ''}</p>
                  </div>
                  <div className="ml-auto flex items-center gap-2">
                    {/* With the assistant switched off for the desk there is nothing to join or hand back to. */}
                    {botEnabled !== false && (open.mode === 'bot'
                      ? <button onClick={() => setMode('human')} className="h-8 px-3 rounded-md bg-[#1f73b7] text-white text-[13px] font-medium hover:bg-[#144a75]" title="Pause the assistant on this chat and answer it yourself">Join chat</button>
                      : <button onClick={() => setMode('bot')} className="h-8 px-3 rounded-md border border-[#d8dcde] text-[13px] hover:bg-[#f8f9f9]" title="Hand this chat back to the assistant">Hand to assistant</button>)}
                    {open.assignedTo === me.email
                      ? <button onClick={() => assign('release')} disabled={assigning} title="Release this chat back to the team" className="h-8 px-3 rounded-md border border-[#d8dcde] text-[13px] hover:bg-[#f8f9f9] disabled:opacity-40">Release</button>
                      : <button onClick={() => assign('claim')} disabled={assigning} title={open.assignedTo ? `Take this chat over from ${short(open.assignedTo)}` : 'Pick this chat up so the team knows you are answering it'} className="h-8 px-3 rounded-md border border-[#1f73b7] text-[#1f73b7] text-[13px] font-medium hover:bg-[#edf7ff] disabled:opacity-40">{open.assignedTo ? 'Take over' : 'Assign to me'}</button>}
                    {me.role === 'admin' && open.message_count > 0 && <TranscriptButton key={open.session_id} sessionId={open.session_id} />}
                    <button onClick={() => setShowInfo((v) => !v)} aria-pressed={showInfo} title="Customer details" aria-label="Customer details"
                      className={`w-8 h-8 rounded-md flex items-center justify-center border border-[#d8dcde] ${showInfo ? 'bg-[#edf7ff] text-[#1f73b7]' : 'hover:bg-[#f8f9f9]'}`}><UserRound size={16} /></button>
                  </div>
                </header>

                <div ref={scroller} onScroll={onThreadScroll} className="flex-1 overflow-y-auto px-5 py-4 space-y-3 bg-white [scrollbar-width:thin]">
                  {thread.map((m, i) => {
                    // A line across the thread wherever the (Karachi) day changes.
                    const day = dateDividerLabel(m.created_at)
                    const divider = i === 0 || dateDividerLabel(thread[i - 1].created_at) !== day
                      ? <p className="flex items-center gap-3 text-[11px] font-medium text-[#68737d]" role="separator"><span className="h-px flex-1 bg-[#e9ebed]" />{day}<span className="h-px flex-1 bg-[#e9ebed]" /></p>
                      : null
                    // The one control row this endpoint returns: the visitor's
                    // contact details as they left them in the chat's own form
                    // (it is not a typed message, so without this an agent
                    // reading the thread cannot tell an address was given), or
                    // an admin's "count this as a lead" mark. Any other unknown
                    // role is not shown at all.
                    if (m.role === 'lead_capture') {
                      const cap = parseCapture(m.message)
                      const lines = cap && !cap.manual ? [cap.name, cap.email, cap.phone].filter(Boolean) as string[] : []
                      return (
                        <div key={m.id} className="space-y-3">
                          {divider}
                          <div className="text-center text-[11px] text-[#68737d]">
                            <span className="inline-block px-2.5 py-1 rounded-full bg-[#edf8f4] text-[#038153]">{cap?.manual ? 'Counted as a lead by an admin' : 'Contact details left by the visitor'} · {formatTime(m.created_at)}</span>
                            {lines.length > 0 && <p className="mt-1 text-[13px] text-[#2f3941] whitespace-pre-wrap break-words">{lines.join(' · ')}</p>}
                          </div>
                        </div>
                      )
                    }
                    if (m.role !== 'user' && m.role !== 'assistant' && m.role !== 'admin') return null
                    const visitor = m.role === 'user'
                    const bot = m.role === 'assistant'
                    const file = parseAttachment(m.message)
                    const who = visitor ? visitorName(open) : bot ? (botEnabled === false ? 'Automatic reply' : 'Assistant') : short(m.author) || 'Agent'
                    return (
                      <div key={m.id} className="space-y-3">
                      {divider}
                      <div className={`flex gap-2.5 ${visitor ? '' : 'flex-row-reverse'}`}>
                        <Avatar label={who} tone={visitor ? 'visitor' : bot ? 'bot' : 'agent'} size={28} />
                        <div className={`max-w-[72%] ${visitor ? '' : 'items-end text-right'}`}>
                          <p className="text-[11px] text-[#87929d] mb-0.5" title={!visitor && !bot && m.author && m.author !== 'zeeops-bot' ? m.author : undefined}>{who} · {formatTime(m.created_at)}</p>
                          <div className={`inline-block text-left px-3 py-2 rounded-lg whitespace-pre-wrap break-words ${visitor ? 'bg-[#f8f9f9] border border-[#e9ebed]' : bot ? 'bg-[#e9ebed]' : 'bg-[#1f73b7] text-white'}`}>
                            {file ? (
                              isImageMime(file.mime)
                                // eslint-disable-next-line @next/next/no-img-element
                                ? <a href={file.url} target="_blank" rel="noreferrer" title={`Open ${file.name} in a new tab`}><img src={file.url} alt={file.name} className="max-w-[260px] max-h-[220px] rounded" /></a>
                                : <a href={file.url} target="_blank" rel="noreferrer" title="Open or download this file" className="inline-flex items-center gap-2 underline"><FileText size={16} aria-hidden />{file.name}{file.size ? <span className="no-underline opacity-80">({(file.size / 1024 / 1024).toFixed(1)} MB)</span> : null}</a>
                            ) : m.message}
                          </div>
                          {visitor && !file && <MessageTranslation a={analysis[m.id]} />}
                          {bot && !file && <div className="text-left"><MarkMistake sessionId={open.session_id} messageId={m.id} /></div>}
                        </div>
                      </div>
                      </div>
                    )
                  })}
                  {busy && <p className="text-right text-[12px] text-[#87929d]" role="status">Sending…</p>}
                  {visitorTyping && <p className="text-[12px] text-[#68737d]" role="status">{visitorName(open)} is typing…</p>}
                  {thread.length === 0 && (!threadLoaded
                    ? <p className="text-[13px] text-[#68737d]">Loading the conversation…</p>
                    : openLive
                      ? <p className="text-[13px] text-[#68737d]">This visitor is browsing {open.site_name} and has not written yet. Say hello below to start the chat — it opens on their screen.</p>
                      : <p className="text-[13px] text-[#68737d]">There are no messages in this chat.</p>)}
                </div>

                <footer className="shrink-0 border-t border-[#d8dcde] px-5 py-3 bg-[#f8f9f9]">
                  {notice && <p role="alert" className="mb-2 text-[12px] text-[#cc3340]">{notice}</p>}
                  {lockedByOther && (
                    <p className="mb-2 flex items-center gap-2 rounded-md border border-[#f1d9b5] bg-[#fff3e4] px-2.5 py-1.5 text-[12px] text-[#ad5918]">
                      <span className="flex-1">{short(open.assignedTo)} is handling this chat. You can read it, but not write in it.</span>
                      <button type="button" onClick={() => assign('claim')} disabled={assigning} className="shrink-0 font-semibold underline disabled:opacity-40">Take over</button>
                    </p>
                  )}
                  {!lockedByOther && open.mode === 'bot' && botEnabled !== false && <p className="mb-2 flex items-center gap-1.5 text-[12px] text-[#1f73b7]"><Bot size={13} aria-hidden />The assistant is answering this chat. Sending a reply or a file takes it over.</p>}
                  {!lockedByOther && !text.trim() && <QuickReplies pageTitle={openPage} onPick={typing} />}
                  {visitorLang && !lockedByOther && (
                    <label className="mb-2 flex w-fit items-center gap-1.5 text-[12px] text-[#2f3941] cursor-pointer select-none">
                      <input type="checkbox" checked={translateOut} onChange={(e) => setTranslateOut(e.target.checked)} className="accent-[#1f73b7]" />
                      Send my reply in {visitorLang} (write it in English)
                    </label>
                  )}
                  <div className="flex items-end gap-2 rounded-lg border border-[#d8dcde] bg-white px-2 py-2 focus-within:border-[#1f73b7]">
                    <input ref={fileInput} type="file" className="hidden" accept="image/jpeg,image/png,image/gif,image/webp,image/svg+xml,application/pdf" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload(f); e.target.value = '' }} />
                    <button onClick={() => fileInput.current?.click()} disabled={busy || lockedByOther} title={lockedByOther ? 'Take the chat over to send a file' : 'Attach an image or a PDF, up to 10 MB'} aria-label="Attach a file"
                      className="w-9 h-9 rounded-md flex items-center justify-center text-[#68737d] hover:bg-[#f8f9f9] disabled:opacity-40"><Paperclip size={17} /></button>
                    <textarea value={text} onChange={(e) => typing(e.target.value)} rows={2} disabled={lockedByOther}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send() } }}
                      placeholder={lockedByOther ? 'Take the chat over to reply' : open.mode === 'bot' ? 'Write a reply. Sending it joins the chat and pauses the assistant.' : 'Write a reply. Enter sends, Shift+Enter adds a line.'}
                      aria-label="Reply" className="flex-1 resize-none bg-transparent outline-none text-[14px] leading-5 py-1.5 placeholder:text-[#87929d] disabled:cursor-not-allowed" />
                    <button onClick={send} disabled={busy || lockedByOther || !text.trim()}
                      className="h-9 px-4 rounded-md bg-[#1f73b7] text-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:bg-[#144a75] disabled:opacity-40"><Send size={15} aria-hidden />Send</button>
                  </div>
                </footer>
              </>
            )}
          </main>

          {/* ── Customer ── */}
          {open && showInfo && (
            <aside className="hidden lg:flex w-[300px] shrink-0 border-l border-[#d8dcde] flex-col bg-[#f8f9f9] overflow-y-auto [scrollbar-width:thin]">
              <div className="h-[60px] shrink-0 px-4 flex items-center border-b border-[#d8dcde]">
                <div className="min-w-0">
                  <p className="font-semibold leading-tight">Customer</p>
                  <p className="truncate text-[11px] text-[#87929d] tabular-nums" title="This chat's reference">{open.session_id}</p>
                </div>
                <button onClick={() => setShowInfo(false)} className="ml-auto w-7 h-7 rounded flex items-center justify-center hover:bg-[#e9ebed]" aria-label="Hide customer details"><X size={15} /></button>
              </div>
              <div className="p-4 space-y-5">
                <section>
                  <ContactCard key={open.session_id} sessionId={open.session_id} title={visitorName(open)} contact={detail?.contact ?? null}
                    fallbackEmail={open.lead?.email} site={open.site_name} readOnly={me.hideContacts === true}
                    onSaved={(c) => setDetail((d) => (d ? { ...d, contact: c } : d))} />
                  {(open.message_count > 0 || open.lead?.email || detail?.contact?.email) && (
                    <button type="button" onClick={() => openLead(open.session_id)} className="mt-3 inline-flex items-center gap-1 text-[13px] font-medium text-[#1f73b7] hover:text-[#144a75]">Open the full record <ChevronRight size={14} aria-hidden /></button>
                  )}
                  {me.role === 'admin' && open.message_count > 0 && (
                    <div className="mt-3">
                      <MarkLead key={open.session_id} sessionId={open.session_id} counted={!!open.lead}
                        onMarked={() => {
                          const withLead = (list: string[]) => (list.some((t) => t.toLowerCase() === 'lead') ? list : ['lead', ...list])
                          patch(open.session_id, { lead: open.lead ?? { name: null, email: null }, tags: withLead(open.tags ?? []) })
                          setDetail((d) => (d ? { ...d, tags: withLead(d.tags ?? []) } : d))
                        }} />
                    </div>
                  )}
                </section>
                {!detail && <p className="text-[13px] text-[#68737d]">Loading the visitor…</p>}
                {detail && (
                  <>
                    <section>
                      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">Tags</h2>
                      <ChatTags key={open.session_id} sessionId={open.session_id} tags={detail.tags ?? []}
                        onChange={(tags) => { setDetail((d) => (d ? { ...d, tags } : d)); patch(open.session_id, { tags }) }} />
                    </section>
                    <section>
                      <h2 className="text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">Visit</h2>
                      <ul className="mt-2 space-y-1.5 text-[13px]">
                        <Fact icon={<MapPin size={14} />} text={[detail.technical.city, detail.technical.country].filter(Boolean).join(', ') || 'Location unknown'} />
                        <Fact icon={<Monitor size={14} />} text={[detail.technical.browser, detail.technical.os, detail.technical.device_type].filter(Boolean).join(' · ') || 'Device unknown'} />
                        <Fact icon={<Clock size={14} />} text={`${detail.stats.visits} visit${detail.stats.visits === 1 ? '' : 's'} · ${detail.stats.chats} chat${detail.stats.chats === 1 ? '' : 's'}${spanOf(detail.stats.first_seen, detail.stats.last_seen) ? ` · ${spanOf(detail.stats.first_seen, detail.stats.last_seen)} on the site` : ''}`} />
                        {detail.stats.first_seen && <Fact icon={<LogIn size={14} />} text={`First seen ${formatDateTime(detail.stats.first_seen)}${detail.stats.last_seen ? ` · last seen ${timeAgo(detail.stats.last_seen)}` : ''}`} />}
                        <li className="flex items-start gap-2"><span className="mt-0.5 text-[#68737d]" aria-hidden><Globe size={14} /></span>
                          <span className="min-w-0 break-words">{detail.technical.referrer
                            ? <>Came from <PageLink url={detail.technical.referrer}>{sourceOf(detail.technical.referrer)}</PageLink></>
                            : 'Came directly, with no referring site'}</span></li>
                        {detail.technical.ip && <Fact icon={<Network size={14} />} text={`Address ${detail.technical.ip}`} />}
                        {openLive && (
                          <li className="flex items-start gap-2"><span className="mt-0.5 text-[#038153]" aria-hidden><Eye size={14} /></span>
                            <span className="min-w-0 break-words">Viewing now: <PageLink url={openLive.page_url}>{openLive.page_title || (openLive.page_url ?? '').replace(/^https?:\/\/[^/]+/, '') || 'Home'}</PageLink></span></li>
                        )}
                        {detail.path.length > 0 && detail.path[0].url && (
                          <li className="flex items-start gap-2"><span className="mt-0.5 text-[#68737d]" aria-hidden><LogIn size={14} /></span>
                            <span className="min-w-0 break-words">Landed on <PageLink url={detail.path[0].url}>{detail.path[0].title || (detail.path[0].url ?? '').replace(/^https?:\/\/[^/]+/, '') || 'Home'}</PageLink></span></li>
                        )}
                      </ul>
                    </section>
                    <section>
                      <h2 className="text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">Pages viewed{detail.path.length > 0 ? ` · ${detail.path.length}` : ''}</h2>
                      {detail.path.length === 0 ? <p className="mt-2 text-[12px] text-[#68737d]">No page history recorded yet.</p> : (
                        <ol className="mt-2 space-y-1.5 text-[12px]">
                          {detail.path.map((p, i) => (
                            <li key={i} className="flex gap-2 text-[#2f3941]">
                              <span className="w-4 shrink-0 text-right tabular-nums text-[#87929d]">{i + 1}.</span>
                              <span className="min-w-0">
                                <span className="block break-words"><PageLink url={p.url}>{p.title || (p.url ?? '').replace(/^https?:\/\/[^/]+/, '') || 'Page'}</PageLink></span>
                                {p.at && <span className="block text-[11px] text-[#87929d]">{formatDateTime(p.at)}</span>}
                              </span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </section>
                    {!!detail.previousChats?.length && (
                      <section>
                        <h2 className="text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">Earlier chats · {detail.previousChats.length}</h2>
                        <ul className="mt-2 space-y-1 text-[13px]">
                          {detail.previousChats.map((c) => (
                            <li key={c.session_id}><button onClick={() => openStub(c.session_id, open.site_id, open.site_name, c.last_at ?? '')} title="Open this earlier conversation" className="text-left text-[#1f73b7] hover:text-[#144a75]">{c.last_at ? formatDateTime(c.last_at) : 'Earlier chat'} · {c.messages} message{c.messages === 1 ? '' : 's'}</button></li>
                          ))}
                        </ul>
                      </section>
                    )}
                    <section>
                      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">Block</h2>
                      <BlockVisitor key={open.session_id} ip={openIp} blocked={!!openIp && blockedIps.includes(openIp)} onSet={setIpBlock} />
                    </section>
                  </>
                )}
              </div>
            </aside>
          )}
        </>
      )}

      {section === 'visitors' && <VisitorsScreen me={me} live={visitors} chats={liveChats} blockedIps={blockedIps} onBlockedIps={setBlockedIps} setIpBlock={setIpBlock} openChat={openChatWithHint} />}

      {section === 'leads' && <LeadsList key={leadsPreset?.n ?? 0} me={me} openLead={openLead} openChat={openChatWithHint} preset={leadsPreset?.preset} />}

      {section === 'lead' && leadId && <LeadRecord key={leadId} me={me} recordId={leadId} openLead={openLead} openChat={openChatFromScreen} onBack={() => { if (backTo.current === 'job' && backJob.current) window.location.hash = `job/${encodeURIComponent(backJob.current)}`; else setSection(backTo.current) }} />}
      {section === 'inbox' && hasFeature(ws, 'email') && <InboxScreen {...screen} />}
      {section === 'calls' && missedCallsApply(ws) && <MissedCalls {...screen} />}
      {section === 'pipeline' && hasFeature(ws, 'pipeline') && <Pipeline {...screen} />}
      {section === 'tasks' && hasFeature(ws, 'tasks') && <Tasks {...screen} />}
      {section === 'lost' && hasFeature(ws, 'lost') && <Lost {...screen} />}
      {section === 'reports' && hasFeature(ws, 'reports') && <Reports {...screen} />}
      {section === 'sales' && <Sales {...screen} fromLead={leadId || undefined} />}
      {section === 'opportunities' && hasFeature(ws, 'opportunities') && <Opportunities {...screen} />}
      {section === 'jobs' && hasFeature(ws, 'jobs') && <Jobs {...screen} />}
      {section === 'job' && jobId && hasFeature(ws, 'jobs') && <JobDetail key={jobId} {...screen} jobId={jobId} />}
      {section === 'costing' && mayCost && <Costing {...screen} />}
      {section === 'leadcount' && <Billing {...screen} />}
      {section === 'followups' && hasFeature(ws, 'followups') && <Followups {...screen} />}
      {section === 'lessons' && hasFeature(ws, 'botlessons') && <Lessons {...screen} />}
      {section === 'nothinghidden' && me.role === 'admin' && <NothingHidden {...screen} />}
      {section === 'team' && <Team {...screen} />}
      {searching && <SearchPalette onClose={() => setSearching(false)} openLead={openLead} openChat={openChatWithHint} />}
    </div>
  )
}

function Fact({ icon, text }: { icon: React.ReactNode; text: string }) {
  return <li className="flex items-start gap-2"><span className="mt-0.5 text-[#68737d]" aria-hidden>{icon}</span><span className="min-w-0 break-words">{text}</span></li>
}
