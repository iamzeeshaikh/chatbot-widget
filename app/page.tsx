'use client'

import { siteDomain } from '@/lib/sitedomains'
import TierChip from '@/app/components/TierChip'
import { useState, useEffect, useCallback, useRef, useMemo } from 'react'
import { CRM_STAGE_LABEL, CRM_STAGE_STYLE, stagesForWorkspace, type CrmStage } from '@/lib/crm'
import { LEAD_PRIORITIES, LEAD_PRIORITY_LABEL, LEAD_PRIORITY_STYLE, type LeadPriority } from '@/lib/leadprioritycore'
import { missedFirst, MISSED_LABEL } from '@/lib/missedleadcore'
import { useRouter } from 'next/navigation'
import GlobalSearch from '@/app/components/GlobalSearch'
import NotifyBell from '@/app/components/NotifyBell'
// Same icon set, stroke weight and sizing the CRM pages use, so the dashboard
// and /tasks · /pipeline · /leads read as one product. Emoji rendered at the
// mercy of each OS's font; these follow currentColor and the type scale.
import {
  Smartphone, Tablet, Monitor, Circle, UserCheck, UserRound, Mail, ShoppingCart,
  MessageSquare, BarChart3, Lock, Vibrate, Sun, Moon, Bell, BellOff, Users, Loader2,
  Trophy, Globe, Bot, BotOff, TrendingUp, Inbox, Pencil, Trash2, ChevronLeft,
  ChevronRight, Repeat, Eye, Contact, UserPlus, Languages, Pin, User, FileText,
  Paperclip, Ban, Flame, AlertTriangle, ChevronUp, ChevronDown, Download,
  CreditCard, Info, Check, X, TrendingDown, LogOut, MessageCircle, PhoneCall, ExternalLink, ShieldCheck, type LucideIcon,
} from 'lucide-react'
import { parseAttachment, isImageMime } from '@/lib/attachment'
import { LEAD_TRACKED_SITES, WORKSPACE_LABEL, hasFeature, type Workspace } from '@/lib/workspaces'
import { missedCallsApply } from '@/lib/missedcallcore'
import { canUseCosting } from '@/lib/costing'
import { canSeeGrowth } from '@/lib/salescore'
import { isBotOffBySchedule, isBotOffByScheduleForWorkspace } from '@/lib/botschedule'
import { isBotEnabled } from '@/lib/botflag'
import { LEAD_STATUSES, LEAD_STATUS_STYLE, type LeadStatus } from '@/lib/leadstatus'
import { LIVE_MAX_ON_SITE_MS, asUtcIso } from '@/lib/visitor'
import { formatTime, formatDateTime, dateDividerLabel } from '@/lib/datetime'
import { isQuoteLeadMessage, stripQuoteTag, cleanQuoteSubject, leadSource, type LeadSource } from '@/lib/quoteintake'
import { billableKey } from '@/lib/billablekey'
import { memberPhotoUrl } from '@/lib/memberphoto'
import type { LostReason } from '@/lib/lostreasons'
import LostReasonDialog from '@/app/components/LostReasonPicker'
import AskOps from '@/app/components/AskOps'
import NavGroup, { type NavGroupItem } from '@/app/components/NavGroup'
import { ringOnce, countKey, visitorIdsOf } from '@/lib/chimegate'
import { shiftDay, shiftMonth as shiftPeriodMonth, monthEnd, periodRange, inPeriod, periodLabel, type PeriodView } from '@/lib/periodview'
import MarkMistake from '@/app/components/MarkMistake'

const SITE_URLS: Record<string, string> = {
  texasfootball: 'texasfootballuniforms.com',
  volleyballuniforms: 'thevolleyballuniforms.com',
  californiasoccer: 'californiasoccerjerseys.com',
  floridabasketball: 'floridabasketballjerseys.com',
  baseballjerseys: 'thebaseballjerseys.com',
  californiabaseball: 'californiabaseballjerseys.com',
  californiabasketball: 'californiabasketballjerseys.com',
  zeecustomboxes: 'zeecustomboxes.com.au',
  burgersleeves: 'burgersleeves.com.au',
  leadgen: 'leadgen.zeeops.dev',
  shopcardboardboxes: 'shopcardboardboxes.com',
  thetubepackaging: 'thetubepackaging.com',
  kraftboxpack: 'kraftboxpack.com',
  thecandlepackaging: 'thecandlepackaging.com',
  theburgerboxes: 'theburgerboxes.com',
  smallfoodboxes: 'smallfoodboxes.com',
  thepapercups: 'thepapercups.com',
  thewaxpapers: 'thewaxpapers.co',
  thecustomstickers: 'thecustomstickers.co',
  zeepack: 'zeepack.co',
  thecerealboxes: 'thecerealboxes.com',
  hotdogtrays: 'hotdogtrays.com',
  theburgersleeves: 'theburgersleeves.com',
  thecandlesleeves: 'thecandlesleeves.com',
  cardboardcups: 'cardboardcups.com',
  thecoffeesleeves: 'thecoffeesleeves.com',
  shopbubblemailers: 'shopbubblemailers.com',
  insertshub: 'insertshub.com',
  thediecutstickers: 'thediecutstickers.com',
  customperfumeboxes: 'customperfumeboxes.com',
  shopdisplayboxes: 'shopdisplayboxes.com',
  peptidesboxes: 'peptidesboxes.com',
}

// A site's domain: the list above, else lib/sitedomains.ts — which every new
// site is registered in, so a new site no longer shows a letter tile (owner,
// 2 Nov 2026: "sab k icons lazmi show hone chahie").
function siteUrl(siteId: string): string | undefined {
  return SITE_URLS[siteId] ?? siteDomain(siteId) ?? undefined
}

// Each site's favicon: the icon the site's own pages declare, found by
// /api/site-icon (not /favicon.ico — some sites still serve Vercel's default
// there), then Google's favicon service, then a coloured letter tile.
function siteFaviconUrls(siteId: string): string[] {
  const d = siteUrl(siteId)
  return d ? [`/api/site-icon/${encodeURIComponent(siteId)}`, `https://www.google.com/s2/favicons?domain=${d}&sz=64`] : []
}

const SITE_ACCENT: Record<string, string> = {
  texasfootball: '#ef4444',
  volleyballuniforms: '#f59e0b',
  californiasoccer: '#3b82f6',
  floridabasketball: '#8b5cf6',
  baseballjerseys: '#10b981',
  californiabaseball: '#13294b',
  californiabasketball: '#0b6e75',
  zeecustomboxes: '#2563eb',
  burgersleeves: '#d97706',
  leadgen: '#6366f1',
  shopcardboardboxes: '#b45309',
  thetubepackaging: '#0f766e',
  kraftboxpack: '#855f35',
  thecandlepackaging: '#ff5e14',
  theburgerboxes: '#c0392b',
  smallfoodboxes: '#2e7d32',
  thepapercups: '#6d4c2f',
  thewaxpapers: '#ca8a04',
  thecustomstickers: '#ec4899',
  zeepack: '#16a34a',
  thecerealboxes: '#ea580c',
  hotdogtrays: '#b91c1c',
  theburgersleeves: '#d97706',
  thecandlesleeves: '#9333ea',
  cardboardcups: '#a16207',
  thecoffeesleeves: '#6f4e37',
  shopbubblemailers: '#0ea5e9',
  insertshub: '#475569',
  thediecutstickers: '#7c3aed',
  customperfumeboxes: '#be185d',
  shopdisplayboxes: '#0f766e',
  peptidesboxes: '#0284c7',
}


interface Site { site_id: string; name: string; bot_name: string; primary_color: string }
interface Lead { id: string; site_id: string; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string; product?: string | null; quantity?: string | null; budget?: string | null; timeline?: string | null; qualification_score?: number | null; session_id?: string | null; /** 'bot' when no agent ever replied in that conversation. */ handledBy?: 'bot' | 'agent' | null; /** The customer's WhatsApp message is the latest one and nobody has replied. */ waWaiting?: boolean; /** Somebody marked this "not a lead" — excluded from every count. */ notALead?: boolean; /** Who the lead is assigned to (the assignment control row). */ owner?: string | null; /** Where the deal has got to. Same value the pipeline board uses. */ stage?: CrmStage; /** Packaging: who answered first and how fast (lib/firstresponse.ts). */ firstResponse?: { by: string; name: string; at: string; minutes: number; via: 'email' | 'whatsapp' | 'call' | 'chat' } | null; /** Minutes since it arrived, when nobody has answered yet. */ waitingMinutes?: number; /** Packaging: the sales person's quality tier (lib/leadtier.ts). */ tier?: 1 | 2 | 3; /** Low / Med / High set under the deal stage (lib/leadpriority.ts). */ priority?: LeadPriority; /** Filed late and nobody has emailed them since — pinned to the top (lib/missedlead.ts). */ missed?: { at: string; by: string; reason?: string } | null; /** The spam check read it as a pitch but was not sure: still a lead (lib/spamcheck.ts). */ possibleSpam?: string }
interface Session { session_id: string; site_id: string; site_name: string; preview: string; last_at: string; message_count: number; last_role?: string; mode: string; lead: { name: string | null; email: string | null } | null; tags?: string[]; assignedTo?: string | null }
interface ChatMsg { id: string; session_id: string; site_id: string; role: string; message: string; created_at: string; author?: string | null }
interface Visitor { session_id: string; site_id: string; site_name: string; primary_color: string; page_url: string | null; page_title: string | null; referrer: string | null; visits: number; last_seen: string; created_at: string; device_type: string | null; browser: string | null; os: string | null; country: string | null; city: string | null }
// Visitors-history row (Zendesk-style history): a Visitor plus whether the
// session ever chatted, whether the chat is still waiting on an agent reply
// (accountability), and its final status.
interface HistVisitor extends Visitor { status: string; has_chat: boolean; awaiting_reply?: boolean; pages: number; history: { u: string | null; t: string | null; ts: string }[]; ip: string | null; ip_blocked: boolean; is_bot?: boolean; automated_reason?: string | null }

// Buying-intent score for a visitor: pages browsed + time on site + return
// visits. 3+ points = a "hot" visitor worth proactively messaging first.
function hotPoints(v: { pages: number; visits: number; created_at: string; last_seen: string }): number {
  const durMs = new Date(v.last_seen).getTime() - new Date(v.created_at).getTime()
  return (v.pages >= 6 ? 2 : v.pages >= 3 ? 1 : 0)
    + (durMs >= 8 * 60000 ? 2 : durMs >= 3 * 60000 ? 1 : 0)
    + (v.visits >= 4 ? 2 : v.visits >= 2 ? 1 : 0)
}
const isHotVisitor = (v: { pages: number; visits: number; created_at: string; last_seen: string }) => hotPoints(v) >= 3
interface AnalyticsPoint { label: string; visitors: number; unique: number; chats: number; picked?: number; notPicked?: number; chatLeads?: number; bots?: number; automated?: number }
// `email` is null only for an admin's manual mark (see markLeadManually) —
// every automatic capture and every quote lead has one.
interface BillingLead { session_id: string; site_id: string; site_name: string; email: string | null; name: string | null; phone: string | null; captured_at: string; status: LeadStatus; agent: string | null; country: string | null; referrer: string | null; source: 'chat' | 'quote' | 'checkout'; manual?: boolean; quote_message?: string; markedOut?: 'duplicate' | 'manufacturer' }
interface BillingData { from: string; to: string; total: number; billable: number; billableBase: number; markedOut?: number; prevTotal: number; byStatus: Record<string, number>; leads: BillingLead[]; bySite: { site_id: string; site_name: string; count: number }[] }
interface PerfAgent { id: string; email: string; builtin: boolean; former: boolean; handled: number; replies: number; avgResponseMs: number | null; slowReplies: number; measuredReplies: number; leads: number; dropped: number; proactive: number; lastReplyAt: string | null }
interface PerfDaily { date: string; visitors: number; chats: number; picked: number; notPicked: number; chatSessions: { session_id: string; site_id: string }[]; byAgent?: { email: string; picked: number }[] }
interface PerfData { from: string; to: string; summary: { totalConversations: number; answeredConversations: number; totalLeads: number; totalMissed: number; totalUnanswered: number; ignoredVisitors: number; totalReplies: number; attributedReplies: number; avgResponseMs: number | null }; agents: PerfAgent[]; daily: PerfDaily[]; unattributedReplies: number }
interface VisitorContact { name: string; email: string; phone: string; notes: string }
interface VisitorDetail {
  session_id: string
  site_id: string
  contact: VisitorContact
  tags: string[]
  stats: { visits: number; chats: number; first_seen: string | null; last_seen: string | null }
  /** Older sessions of the SAME visitor (their persistent browser id) in which
   *  they actually typed — openable, so an agent can read what was said before. */
  previousChats?: { session_id: string; messages: number; last_at: string | null }[]
  path: { url: string | null; title: string | null; at: string | null }[]
  technical: {
    country: string | null; city: string | null; browser: string | null; os: string | null
    device_type: string | null; ip: string | null; referrer: string | null
    screen_width: number | null; user_agent: string | null
  }
}

// Matches lib/leadtracking.ts's LEAD_CAPTURE_ROLE/parseLeadCapture — kept as a
// tiny local copy (not imported) since that module pulls in the server-only
// Supabase client, which must never end up in the client bundle.
const LEAD_CAPTURE_ROLE = 'lead_capture'
function parseLeadCapture(message: string | null): { email: string | null; name: string | null; phone: string | null; manual: boolean } | null {
  if (!message) return null
  try {
    const o = JSON.parse(message)
    if (o && (typeof o.email === 'string' || o.manual === true)) {
      return {
        email: typeof o.email === 'string' && o.email ? o.email : null,
        name: typeof o.name === 'string' && o.name ? o.name : null,
        phone: typeof o.phone === 'string' && o.phone ? o.phone : null,
        manual: o.manual === true,
      }
    }
  } catch { /* not a lead row */ }
  return null
}

function cleanLeadMessage(msg: string | null): string {
  if (!msg) return '-'
  // Quote/checkout leads are an email; their first line is the subject, which
  // can carry Gmail's "[image: 📋]" placeholder and emoji from the customer's
  // own mail client. Cleaned for display only — nothing stored changes.
  if (isQuoteLeadMessage(msg) || msg.startsWith('[Checkout] ')) {
    const subject = cleanQuoteSubject(stripQuoteTag(msg).split('\n')[0])
    if (subject) return subject.slice(0, 150)
  }
  if (/^(Product|Quantity|Budget|Timeline):/i.test(msg)) {
    const firstLine = msg.split('\n')[0]
    const val = firstLine.slice(firstLine.indexOf(': ') + 2).trim()
    return val || '-'
  }
  for (const line of msg.split('\n')) {
    if (/^user:\s*/i.test(line)) {
      const text = line.replace(/^user:\s*/i, '').trim()
      if (text && !text.includes('(session started)')) return text.slice(0, 150)
    }
  }
  const plain = msg.split('\n').find(l => l.trim() && !/^(user|assistant|bot):\s*/i.test(l))
  return plain?.trim().slice(0, 150) || '-'
}

function timeAgo(ts: string) {
  const diff = Date.now() - new Date(ts).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

function timeOnSite(created_at: string) {
  const s = Math.floor((Date.now() - new Date(created_at).getTime()) / 1000)
  if (s < 60) return `${s}s`
  return `${Math.floor(s / 60)}m ${s % 60}s`
}

// ── Month helpers ("YYYY-MM") ────────────────────────────────────────────────
// Do month math on integers (not Date→toISOString, which mixes local and UTC and
// breaks month navigation in any timezone ahead of UTC). Year rollover is handled
// by Date normalising an out-of-range month index, read back with LOCAL getters
// so construction and read stay in the same timezone.
function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(y, (m - 1) + delta, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
function currentMonth(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

// Human-readable duration for response times: "—" / "42s" / "3m 7s" / "1h 4m".
function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—'
  const s = Math.round(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m`
}

// Device type → icon.
function DeviceIcon({ d, className = '', size = 15 }: { d: string | null; className?: string; size?: number }) {
  const I = d === 'Mobile' ? Smartphone : d === 'Tablet' ? Tablet : Monitor
  return <I size={size} strokeWidth={2} className={className} aria-hidden />
}

// Duration between two ISO timestamps as a compact human string ("3m 12s").
function formatDuration(from: string | null, to: string | null): string {
  if (!from || !to) return '—'
  const s = Math.max(0, Math.floor((new Date(to).getTime() - new Date(from).getTime()) / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  const h = Math.floor(m / 60)
  return `${h}h ${m % 60}m`
}

// A page entry → readable label (title if known, else a tidy path).
function pageLabel(p: { url: string | null; title: string | null }): string {
  if (p.title && p.title.trim()) return p.title.trim()
  if (!p.url) return '—'
  try {
    const u = new URL(p.url)
    return (u.pathname === '/' ? u.hostname : u.pathname) + (u.search || '')
  } catch { return p.url }
}

// Short, clean referrer source (e.g. "google.com", "chatgpt.com", "Direct").
function cleanReferrer(r: string | null): string {
  if (!r || !r.trim()) return 'Direct'
  try { return new URL(r).hostname.replace(/^www\./, '') || 'Direct' } catch { return 'Direct' }
}

// Short, human name for an agent from their email (ahmed@zeeops.dev → "ahmed").
// Used on the compact assignment badges where the full email won't fit.
// Header vocabulary, defined once so every tab and every utility button is
// literally the same box. The uneven rhythm in the old bar came from each entry
// carrying its own paddings; sharing them is what makes the spacing regular.
//
// NAV_TAB_ON is a background and a shadow ONLY — no border, no extra padding.
// An active state that changes a tab's footprint moves its neighbours, and a
// click already aimed at one of them then lands somewhere else.
// 2026-10-21 (owner): an underline tab bar instead of the grey segmented
// pill. Active = dark text + a 2px accent underline drawn by ::after, which
// is absolutely positioned, so selecting a tab still cannot change its
// footprint (see the note above). Same weight in both states for the same
// reason. Keyboard focus shows a thin offset ring via :focus-visible only —
// never on a mouse click.
const NAV_TAB = 'relative shrink-0 h-10 px-3 text-[13px] font-medium whitespace-nowrap flex items-center gap-1.5 rounded-md transition-colors outline-none focus-visible:ring-1 focus-visible:ring-gray-500 focus-visible:ring-offset-2 after:absolute after:left-3 after:right-3 after:bottom-0 after:h-[2px] after:rounded-full'
const NAV_TAB_ON = 'text-gray-900 after:bg-[var(--nav-accent)]'
const NAV_TAB_OFF = 'text-gray-500 hover:text-gray-900 after:bg-transparent hover:after:bg-gray-300'
// Wide enough for the largest value each badge is allowed to display, which is
// why the values are capped at 999+/99+ below. A reserve narrower than the
// content is not a reserve: this strip moved 5px the moment a 3-digit chat count
// arrived, which is the whole bug again in miniature.
// On a phone the count rides the corner of its tab instead of sitting inside
// it. Four equal cells only have room for a label, and a count in the flow was
// ellipsising every one of them ("Ch…", "V…", "Ta…"); three wider columns fixed
// that but pushed the sticky header to 169px with a lone tab stranded on a
// third row. Absolutely positioned it costs no width at all — which also means
// it can be hidden at zero on mobile without moving anything, while from `sm`
// up it goes back in the flow and is always present.
const NAV_COUNT = 'inline-flex items-center justify-center h-[18px] min-w-[1.6rem] px-1.5 rounded-full text-[10px] leading-none font-semibold tabular-nums shrink-0'
// A stable id for THIS browser profile, minted once and kept forever.
// The server uses it to retire whatever subscription this profile held before,
// so re-subscribing replaces rather than adds. Without it a profile could hold
// several live endpoints at once and get a duplicate of every notification —
// which is exactly what happened. Deliberately not an identifier of the person:
// it says "same browser as last time" and nothing else.
function pushDeviceId(): string {
  try {
    const k = 'zee-push-did'
    let v = localStorage.getItem(k)
    if (!v) { v = crypto.randomUUID(); localStorage.setItem(k, v) }
    return v
  } catch { return '' }
}

// Shape only — no colour. Each utility button supplies its own, because a
// state colour appended after a base string that already sets `text-…` is a
// coin toss on which utility CSS puts last, not an override.
const ICON_BTN = 'shrink-0 inline-flex items-center justify-center h-8 min-w-8 px-1.5 rounded-md transition-colors outline-none focus-visible:ring-1 focus-visible:ring-gray-500 focus-visible:ring-offset-1'
// The resting look: a switch you set once, not something to be drawn to.
const ICON_BTN_IDLE = 'text-gray-500 hover:text-gray-900 hover:bg-gray-100'

function agentShort(email: string | null | undefined): string {
  if (!email) return ''
  const name = email.split('@')[0] || email
  return name.charAt(0).toUpperCase() + name.slice(1)
}

// A site's favicon, falling back to a coloured letter tile (its accent colour +
// first letter) when the domain is unknown or the icon fails to load.
function SiteIcon({ siteId, name, size = 32, accent }: { siteId: string; name: string; size?: number; accent: string }) {
  const [failed, setFailed] = useState(0)
  const url = siteFaviconUrls(siteId)[failed]
  if (url) {
    return (
      <img key={url} src={url} alt="" width={size} height={size} onError={() => setFailed((n) => n + 1)}
        className="rounded-lg object-contain bg-white border border-gray-200 shrink-0" style={{ width: size, height: size, padding: Math.max(2, size * 0.12) }} />
    )
  }
  return (
    <div className="rounded-lg flex items-center justify-center text-white font-bold shrink-0"
      style={{ width: size, height: size, backgroundColor: accent, fontSize: size * 0.4 }}>
      {name[0]?.toUpperCase()}
    </div>
  )
}

// Compact "who's handling this chat" badge, shown on visitor/chat cards so every
// agent can see a chat is already picked up before they start replying to it.
function AssignBadge({ email, me }: { email: string | null | undefined; me: string }) {
  if (!email) {
    return (
      <span className="text-[9px] font-medium text-gray-500 bg-gray-100 border border-gray-200 rounded-full px-1.5 py-px whitespace-nowrap inline-flex items-center gap-1"><Circle size={8} strokeWidth={2.5} aria-hidden /> Unassigned</span>
    )
  }
  const mine = email === me
  return (
    <span
      title={mine ? `Assigned to you (${email})` : `Assigned to ${email}`}
      className={`text-[9px] font-semibold rounded-full px-1.5 py-px whitespace-nowrap border ${mine ? 'text-green-700 bg-green-100 border-green-200' : 'text-amber-700 bg-amber-100 border-amber-200'}`}>
      {mine
        ? <span className="inline-flex items-center gap-1"><UserCheck size={9} strokeWidth={2.5} aria-hidden /> You</span>
        : <span className="inline-flex items-center gap-1"><UserRound size={9} strokeWidth={2.5} aria-hidden /> {agentShort(email)}</span>}
    </span>
  )
}

// What the visitor is currently viewing: page title if known, else a tidy path.
function viewingLabel(v: { page_title: string | null; page_url: string | null }): string {
  if (v.page_title && v.page_title.trim()) return v.page_title.trim()
  if (!v.page_url) return '—'
  try {
    const u = new URL(v.page_url)
    return (u.pathname === '/' ? u.hostname : u.pathname) + (u.search || '')
  } catch { return v.page_url }
}

// Date-divider label for the message view, in Pakistan time (Asia/Karachi).
// Keeps Today/Yesterday but appends the real date; older days show the full date.
function msgDateLabel(ts: string): string {
  return dateDividerLabel(ts)
}

const RANGES: { key: 'hourly' | 'daily' | 'weekly' | 'monthly'; label: string }[] = [
  { key: 'hourly', label: 'Hourly' },
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
]

// A single shimmering placeholder block — composed into loading skeletons so the
// dashboard fades in smoothly instead of flashing blank or jumping layout.
function Skel({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-gray-200 ${className}`} />
}

// Overview skeleton: mirrors the real layout (stat cards + chart) so nothing
// shifts when data arrives.
function OverviewSkeleton() {
  return (
    <div className="animate-in">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="rounded-2xl p-5 border border-gray-200 bg-gray-100">
            <Skel className="h-3 w-16 mb-4" />
            <Skel className="h-9 w-12" />
          </div>
        ))}
      </div>
      <div className="bg-gray-100 rounded-xl border border-gray-200 p-5 mb-6">
        <Skel className="h-4 w-44 mb-4" />
        <Skel className="h-[200px] w-full" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-gray-100 rounded-xl border border-gray-200 p-5"><Skel className="h-4 w-32 mb-4" /><Skel className="h-24 w-full" /></div>
        <div className="bg-gray-100 rounded-xl border border-gray-200 p-5"><Skel className="h-4 w-28 mb-4" /><div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skel key={i} className="h-3 w-full" />)}</div></div>
      </div>
    </div>
  )
}

// Where a lead came from. Checkout leads are cart orders pulled out of Gmail:
// they count everywhere a lead counts EXCEPT the Billing tab, which only ever
// queries QUOTE_TAG rows (see lib/quoteintake.ts).
const LEAD_SOURCE_BADGE: Record<LeadSource, { label: string; Icon: LucideIcon; cls: string }> = {
  quote: { label: 'Quote', Icon: Mail, cls: 'text-amber-700 bg-amber-100 border-amber-200' },
  checkout: { label: 'Checkout', Icon: ShoppingCart, cls: 'text-purple-700 bg-purple-100 border-purple-200' },
  chat: { label: 'Chat', Icon: MessageSquare, cls: 'text-blue-700 bg-blue-100 border-blue-200' },
  // A caller is not a quote request. These rows used to wear the Quote badge
  // because they share its tag (lib/quoteintake.ts explains why they must).
  call: { label: 'Call', Icon: PhoneCall, cls: 'text-emerald-700 bg-emerald-100 border-emerald-200' },
  // A customer who wrote on WhatsApp. Same reason as the Call badge: these
  // share the Quote tag (they must, for Billing) and so wore its label.
  whatsapp: { label: 'WhatsApp', Icon: MessageCircle, cls: 'text-green-700 bg-green-100 border-green-200' },
  // A repeat order opened from an existing customer's record.
  reorder: { label: 'Reorder', Icon: Repeat, cls: 'text-indigo-700 bg-indigo-100 border-indigo-200' },
}

function LeadSourceBadge({ message, className = '' }: { message: string | null | undefined; className?: string }) {
  const { label, Icon, cls } = LEAD_SOURCE_BADGE[leadSource(message)]
  return <span className={`text-[11px] font-semibold border rounded-full px-2 py-0.5 whitespace-nowrap inline-flex items-center gap-1 ${cls} ${className}`}><Icon size={11} strokeWidth={2} aria-hidden /> {label}</span>
}

// Lightweight dependency-free SVG line chart: Visitors vs Chats over time.
const UNIQUE_COLOR = '#8b5cf6'
// Shared by the legend, the lines and the hover tooltip so a series always
// reads as the same colour wherever it appears.
const PICKED_COLOR = '#22c55e'
const NOTPICKED_COLOR = '#f87171'
const CHATS_COLOR = '#f59e0b'
const CHATLEADS_COLOR = '#0891b2'

function AnalyticsChart({ points, accent, totalUnique, onPick }: {
  points: AnalyticsPoint[]; accent: string; totalUnique: number
  /** Clicking a point asks "which sites was that?" — see SiteBreakdown. */
  onPick?: (index: number) => void
}) {
  const W = 760, H = 220, padL = 30, padR = 14, padT = 14, padB = 26
  const n = points.length
  const maxV = Math.max(1, ...points.map((p) => Math.max(p.visitors, p.chats, p.picked ?? 0, p.notPicked ?? 0)))
  const x = (i: number) => padL + (n <= 1 ? 0 : (i * (W - padL - padR)) / (n - 1))
  const y = (val: number) => padT + (H - padT - padB) * (1 - val / maxV)

  // Catmull-Rom → cubic bezier for a gently smoothed line (k tunes the curve).
  const smooth = (key: 'visitors' | 'chats' | 'unique' | 'picked' | 'notPicked' | 'chatLeads'): string => {
    const pts = points.map((p, i) => ({ x: x(i), y: y(p[key] ?? 0) }))
    if (pts.length === 0) return ''
    if (pts.length < 3) return pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ')
    const k = 0.8
    let d = `M${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i - 1] || pts[i]
      const p1 = pts[i]
      const p2 = pts[i + 1]
      const p3 = pts[i + 2] || p2
      const c1x = p1.x + ((p2.x - p0.x) / 6) * k
      const c1y = p1.y + ((p2.y - p0.y) / 6) * k
      const c2x = p2.x - ((p3.x - p1.x) / 6) * k
      const c2y = p2.y - ((p3.y - p1.y) / 6) * k
      d += ` C${c1x.toFixed(1)} ${c1y.toFixed(1)} ${c2x.toFixed(1)} ${c2y.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
    }
    return d
  }
  const areaFor = (key: 'visitors' | 'chats') => {
    const line = smooth(key)
    if (!line) return ''
    return `${line} L${x(n - 1).toFixed(1)} ${y(0).toFixed(1)} L${x(0).toFixed(1)} ${y(0).toFixed(1)} Z`
  }

  const totalVisitors = points.reduce((s, p) => s + p.visitors, 0)
  const totalChats = points.reduce((s, p) => s + p.chats, 0)
  const totalPicked = points.reduce((s, p) => s + (p.picked ?? 0), 0)
  const totalNotPicked = points.reduce((s, p) => s + (p.notPicked ?? 0), 0)
  // Packaging + ZeeDesk only: the route sends these (sports does not), so the
  // sports chart is drawn exactly as before.
  const hasSplit = points.some((p) => p.chatLeads !== undefined)
  const totalChatLeads = points.reduce((s, p) => s + (p.chatLeads ?? 0), 0)
  const totalBots = points.reduce((s, p) => s + (p.bots ?? 0), 0)
  const totalAutomated = points.reduce((s, p) => s + (p.automated ?? 0), 0)
  const labelEvery = Math.max(1, Math.ceil(n / 6))
  const gridVals = [0, 0.5, 1].map((f) => Math.round(maxV * f))
  const gid = accent.replace('#', '')

  const [hover, setHover] = useState<number | null>(null)
  const pct = (v: number, total: number) => `${(v / total) * 100}%`
  // Which point is under the pointer. Shared by hover and click so the tooltip
  // and the panel can never disagree about which one was meant.
  const indexAt = (clientX: number, rect: DOMRect) => {
    if (n <= 1) return 0
    const vbX = ((clientX - rect.left) / rect.width) * W
    const step = (W - padL - padR) / (n - 1)
    return Math.max(0, Math.min(n - 1, Math.round((vbX - padL) / step)))
  }
  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    setHover(indexAt(e.clientX, e.currentTarget.getBoundingClientRect()))
  }

  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 mb-3 text-[11px]">
        <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 rounded-full" style={{ backgroundColor: accent }} /><span className="text-gray-700">Visits</span><span className="text-gray-500">({totalVisitors})</span></span>
        <span className="flex items-center gap-1.5" title="Distinct people (persistent browser id; a returning person counts once) — the dashed line">
          <span className="w-3 h-0.5 rounded-full" style={{ backgroundColor: UNIQUE_COLOR }} /><span className="text-gray-700">Unique visitors</span><span className="text-gray-500">({totalUnique})</span>
        </span>
        <span className="flex items-center gap-1.5" title="Visits where an agent replied">
          <span className="w-3 h-0.5 rounded-full" style={{ backgroundColor: PICKED_COLOR }} /><span className="text-gray-700">Picked</span><span className="text-gray-500">({totalPicked})</span>
        </span>
        <span className="flex items-center gap-1.5" title="Visits that never got an agent reply">
          <span className="w-3 h-0.5 rounded-full" style={{ backgroundColor: NOTPICKED_COLOR }} /><span className="text-gray-700">Not picked</span><span className="text-gray-500">({totalNotPicked})</span>
        </span>
        <span className="flex items-center gap-1.5"><span className="w-3 h-0.5 rounded-full" style={{ backgroundColor: CHATS_COLOR }} /><span className="text-gray-700">Chats</span><span className="text-gray-500">({totalChats})</span></span>
        {hasSplit && (<>
          <span className="flex items-center gap-1.5" title="New chats in which the visitor left their contact details">
            <span className="w-3 h-0.5 rounded-full" style={{ backgroundColor: CHATLEADS_COLOR }} /><span className="text-gray-700">Chat leads</span><span className="text-gray-500">({totalChatLeads})</span>
          </span>
          <span className="ml-auto text-gray-500" title="Visits and Unique count real people only. Crawlers (Meta, Google, Bing, Amazon, Ahrefs, headless browsers, scripts) and clearly automated visits (under 2 s with no country or from a data-centre town, or one address opening many sessions at once) are left out.">
            Real people only · left out: {totalBots} crawler{totalBots === 1 ? '' : 's'}, {totalAutomated} automated
          </span>
        </>)}
      </div>
      {totalVisitors === 0 && totalChats === 0 ? (
        <div className="flex flex-col items-center justify-center py-10 text-center">
          <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center mb-2 text-gray-500"><BarChart3 size={18} strokeWidth={2} aria-hidden /></div>
          <p className="text-xs text-gray-500">No activity in this period yet</p>
        </div>
      ) : (
        <div
          className={`relative ${onPick ? 'cursor-pointer' : ''}`}
          style={{ height: 220 }}
          onMouseMove={onMove}
          onMouseLeave={() => setHover(null)}
          onClick={(e) => onPick?.(indexAt(e.clientX, e.currentTarget.getBoundingClientRect()))}
          role={onPick ? 'button' : undefined}
          tabIndex={onPick ? 0 : undefined}
          aria-label={onPick ? 'Open the per-site breakdown for a point on the chart' : undefined}
          onKeyDown={(e) => {
            // Keyboard: arrows walk the points, Enter/Space opens the one in
            // focus — the chart is a real control, not a picture.
            if (!onPick) return
            if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
              e.preventDefault()
              setHover((h) => {
                const cur = h ?? n - 1
                return Math.max(0, Math.min(n - 1, cur + (e.key === 'ArrowRight' ? 1 : -1)))
              })
            } else if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onPick(hover ?? n - 1)
            }
          }}
        >
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 220 }} preserveAspectRatio="none">
            <defs>
              <linearGradient id={`grad-v-${gid}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accent} stopOpacity={0.22} />
                <stop offset="100%" stopColor={accent} stopOpacity={0} />
              </linearGradient>
              <linearGradient id="grad-c-amber" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.16} />
                <stop offset="100%" stopColor="#f59e0b" stopOpacity={0} />
              </linearGradient>
            </defs>
            {gridVals.map((gv, i) => (
              <line key={i} x1={padL} x2={W - padR} y1={y(gv)} y2={y(gv)} stroke="#111827" strokeOpacity={0.06} strokeWidth={1} strokeDasharray="3 4" />
            ))}
            <path d={areaFor('visitors')} fill={`url(#grad-v-${gid})`} stroke="none" />
            {/* Picked / not picked sit under the headline series: they split the
                same visitor total, so they stay thinner and read as a breakdown
                rather than competing with the Visits line. */}
            <path d={smooth('notPicked')} fill="none" stroke={NOTPICKED_COLOR} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
            <path d={smooth('picked')} fill="none" stroke={PICKED_COLOR} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
            <path d={smooth('chats')} fill="none" stroke={CHATS_COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {hasSplit && <path d={smooth('chatLeads')} fill="none" stroke={CHATLEADS_COLOR} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />}
            <path d={smooth('unique')} fill="none" stroke={UNIQUE_COLOR} strokeWidth={1.75} strokeDasharray="5 4" strokeLinejoin="round" strokeLinecap="round" />
            <path d={smooth('visitors')} fill="none" stroke={accent} strokeWidth={2.25} strokeLinejoin="round" strokeLinecap="round" />
          </svg>
          {/* Axis labels live in HTML, not the SVG: the SVG is stretched with
              preserveAspectRatio="none", which horizontally distorts any text
              inside it on wide screens. */}
          {gridVals.map((gv, i) => (
            <span key={`y${i}`} className="absolute text-[10px] text-gray-500 tabular-nums pointer-events-none"
              style={{ left: 2, top: pct(y(gv), H), transform: 'translateY(-50%)' }}>{gv}</span>
          ))}
          {points.map((p, i) => (i % labelEvery === 0 || i === n - 1) ? (
            <span key={`x${i}`} className="absolute bottom-0 text-[10px] text-gray-500 whitespace-nowrap pointer-events-none"
              style={{ left: pct(x(i), W), transform: i === 0 ? 'none' : i === n - 1 ? 'translateX(-100%)' : 'translateX(-50%)' }}>{p.label}</span>
          ) : null)}
          {/* Hover overlay: guide line, point dots, and an exact-value tooltip. */}
          {hover !== null && points[hover] && (
            <>
              <div className="absolute top-0 bottom-0 w-px bg-gray-900/10 pointer-events-none" style={{ left: pct(x(hover), W) }} />
              <div className="absolute w-2.5 h-2.5 rounded-full border-2 border-white pointer-events-none" style={{ left: pct(x(hover), W), top: pct(y(points[hover].visitors), H), transform: 'translate(-50%,-50%)', backgroundColor: accent }} />
              <div className="absolute w-2.5 h-2.5 rounded-full border-2 border-white bg-amber-400 pointer-events-none" style={{ left: pct(x(hover), W), top: pct(y(points[hover].chats), H), transform: 'translate(-50%,-50%)' }} />
              <div className="absolute z-10 pointer-events-none -translate-x-1/2 -translate-y-full mb-2"
                style={{ left: `min(max(${pct(x(hover), W)}, 56px), calc(100% - 56px))`, top: pct(Math.min(y(points[hover].visitors), y(points[hover].chats)), H) }}>
                <div className="mb-2 rounded-lg border border-gray-300 bg-white/95 shadow-xl px-2.5 py-1.5 backdrop-blur">
                  <p className="text-[10px] text-gray-500 mb-0.5 whitespace-nowrap">{points[hover].label}</p>
                  <p className="text-[11px] whitespace-nowrap flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: accent }} /><span className="text-gray-700">Visits</span><span className="font-semibold text-gray-900 ml-auto pl-2">{points[hover].visitors}</span></p>
                  <p className="text-[11px] whitespace-nowrap flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: UNIQUE_COLOR }} /><span className="text-gray-700">Unique</span><span className="font-semibold text-gray-900 ml-auto pl-2">{points[hover].unique ?? 0}</span></p>
                  <p className="text-[11px] whitespace-nowrap flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: PICKED_COLOR }} /><span className="text-gray-700">Picked</span><span className="font-semibold text-gray-900 ml-auto pl-2">{points[hover].picked ?? 0}</span></p>
                  <p className="text-[11px] whitespace-nowrap flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: NOTPICKED_COLOR }} /><span className="text-gray-700">Not picked</span><span className="font-semibold text-gray-900 ml-auto pl-2">{points[hover].notPicked ?? 0}</span></p>
                  <p className="text-[11px] whitespace-nowrap flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: CHATS_COLOR }} /><span className="text-gray-700">Chats</span><span className="font-semibold text-gray-900 ml-auto pl-2">{points[hover].chats}</span></p>
                  {hasSplit && <p className="text-[11px] whitespace-nowrap flex items-center gap-1.5"><span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: CHATLEADS_COLOR }} /><span className="text-gray-700">Chat leads</span><span className="font-semibold text-gray-900 ml-auto pl-2">{points[hover].chatLeads ?? 0}</span></p>}
                  {hasSplit && <p className="text-[10px] whitespace-nowrap text-gray-500">Left out: {points[hover].bots ?? 0} crawlers, {points[hover].automated ?? 0} automated</p>}
                  {onPick && <p className="mt-1 pt-1 border-t border-gray-200 text-[10px] text-gray-500 whitespace-nowrap">Click for the site-by-site breakdown</p>}
                </div>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  )
}

interface BreakdownSite { siteId: string; name: string; visits: number; unique: number; chats: number; picked: number; notPicked: number }
interface Breakdown {
  label: string
  range?: string
  bucket?: number
  sites: BreakdownSite[]
  total: { visits: number; unique: number; chats: number; picked: number; notPicked: number } | null
}

// "That point on the chart — which sites was it?"
//
// A modal rather than a section under the chart: the answer is a table that can
// run to twenty-odd rows, and pushing the rest of the Overview down every time
// somebody checked a month would make the page jump under their cursor.
// One site's drill-down (packaging, 'trafficdetail'): the same point on the
// chart, that site only, by country / source / page / device. Counted on the
// server (lib/trafficdetail.ts) — only the totals come back.
interface TrafficCount { key: string; label: string; visits: number; picked: number }
interface SiteDetail {
  siteId: string; name: string; label: string; chats: number
  detail: {
    visits: number; unique: number; picked: number; notPicked: number
    newVisitors: number; returning: number; crawler: number
    countries: TrafficCount[]; sources: TrafficCount[]; landingPages: TrafficCount[]; pagesViewed: TrafficCount[]; devices: TrafficCount[]
  }
}

function TrafficList({ title, rows, accent }: { title: string; rows: TrafficCount[]; accent: string }) {
  const max = Math.max(1, ...rows.map((r) => r.visits))
  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      <p className="px-3 py-2 border-b border-gray-200 text-[10px] font-semibold uppercase tracking-wide text-gray-500">{title}</p>
      {rows.length === 0 ? <p className="px-3 py-3 text-xs text-gray-500">Nothing recorded.</p> : (
        <ul className="divide-y divide-gray-100">
          {rows.map((r) => (
            <li key={r.key} className="px-3 py-1.5">
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate text-gray-800" title={r.label}>{r.label}</span>
                <span className="shrink-0 tabular-nums font-semibold text-gray-900">{r.visits.toLocaleString('en-US')}
                  {r.picked > 0 && <span className="ml-1.5 font-normal text-green-700" title="Visits an agent picked up">{r.picked} picked</span>}
                </span>
              </div>
              <span className="mt-1 block h-1 rounded-full bg-gray-100" aria-hidden>
                <span className="block h-1 rounded-full" style={{ width: `${(r.visits / max) * 100}%`, backgroundColor: accent, opacity: 0.7 }} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function SiteBreakdown({ data, loading, error, accent, onClose, canDrill = false }: {
  data: Breakdown | null; loading: boolean; error: string; accent: string; onClose: () => void; canDrill?: boolean
}) {
  const [drill, setDrill] = useState<{ siteId: string; name: string } | null>(null)
  const [detail, setDetail] = useState<SiteDetail | null>(null)
  const [detailError, setDetailError] = useState('')
  const openSite = async (siteId: string, name: string) => {
    if (!data || data.range === undefined || data.bucket === undefined) return
    setDrill({ siteId, name }); setDetail(null); setDetailError('')
    try {
      const res = await fetch(`/api/admin/analytics/breakdown?range=${data.range}&bucket=${data.bucket}&site=${encodeURIComponent(siteId)}`)
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setDetailError(d.error || 'That site could not be broken down.'); return }
      setDetail(d as SiteDetail)
    } catch {
      setDetailError('That site could not be broken down.')
    }
  }

  // Escape closes it, like every other dismissable layer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const rows = data?.sites ?? []
  const maxVisits = Math.max(1, ...rows.map((r) => r.visits))
  const num = (v: number) => v.toLocaleString('en-US')

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 sm:p-8 overflow-y-auto"
      role="dialog" aria-modal="true" aria-label="Traffic by site">
      <div className="fixed inset-0 bg-gray-900/40 backdrop-blur-[1px]" onClick={onClose} aria-hidden />
      <div className="relative w-full max-w-3xl rounded-xl border border-gray-200 bg-white shadow-xl">
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-gray-200">
          <div>
            <h3 className="text-sm font-semibold text-gray-900">
              {drill ? (
                <button onClick={() => { setDrill(null); setDetail(null) }} className="inline-flex items-center gap-1 text-gray-900 hover:text-blue-700">
                  <ChevronLeft size={14} strokeWidth={2} aria-hidden /> Traffic by site <span className="text-gray-400">/</span> {drill.name}
                </button>
              ) : 'Traffic by site'}
            </h3>
            <p className="mt-0.5 text-xs text-gray-500">
              {data?.label ? `For ${data.label}` : 'For the point you picked'}
              {canDrill && !drill && rows.length > 0 ? ' · click a site for countries, sources and pages' : ''}
            </p>
          </div>
          <button onClick={onClose} aria-label="Close"
            className="shrink-0 rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700">
            <X size={16} strokeWidth={2} aria-hidden />
          </button>
        </div>

        {drill ? (
          detailError ? <p role="alert" className="px-5 py-10 text-center text-xs text-red-700">{detailError}</p>
          : !detail ? (
            <div className="flex items-center justify-center gap-2 py-14 text-gray-500">
              <Loader2 size={18} strokeWidth={2} className="animate-spin" aria-hidden />
              <span className="text-xs">Breaking {drill.name} down…</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-6 gap-px bg-gray-200 border-b border-gray-200">
                {([
                  ['Visits', detail.detail.visits],
                  ['Unique', detail.detail.unique],
                  ['Chats', detail.chats],
                  ['Picked', detail.detail.picked],
                  ['Not picked', detail.detail.notPicked],
                  ['New / returning', `${detail.detail.newVisitors.toLocaleString('en-US')} / ${detail.detail.returning.toLocaleString('en-US')}`],
                ] as [string, number | string][]).map(([k, v]) => (
                  <div key={k} className="bg-white px-4 py-3">
                    <p className="text-[10px] uppercase tracking-wide text-gray-500">{k}</p>
                    <p className="mt-0.5 text-lg font-semibold text-gray-900 tabular-nums">{typeof v === 'number' ? v.toLocaleString('en-US') : v}</p>
                  </div>
                ))}
              </div>
              <div className="max-h-[60vh] overflow-y-auto p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 bg-gray-50">
                <TrafficList title="Country" rows={detail.detail.countries} accent={accent} />
                <TrafficList title="Source / referrer" rows={detail.detail.sources} accent={accent} />
                <TrafficList title="Landing page" rows={detail.detail.landingPages} accent={accent} />
                <TrafficList title="Pages viewed" rows={detail.detail.pagesViewed} accent={accent} />
                <TrafficList title="Device" rows={detail.detail.devices} accent={accent} />
              </div>
              <p className="px-5 py-3 border-t border-gray-200 text-[11px] text-gray-500">
                Returning = the browser had visited this site before.
                {detail.detail.crawler > 0 ? ` ${detail.detail.crawler.toLocaleString('en-US')} of these visits came from Google's own crawler addresses (66.249.x) — counted like the chart counts them, but they are not customers.` : ''}
              </p>
            </>
          )
        ) : loading ? (
          <div className="flex items-center justify-center gap-2 py-14 text-gray-500">
            <Loader2 size={18} strokeWidth={2} className="animate-spin" aria-hidden />
            <span className="text-xs">Working it out…</span>
          </div>
        ) : error ? (
          <p role="alert" className="px-5 py-10 text-center text-xs text-red-700">{error}</p>
        ) : rows.length === 0 ? (
          <p className="px-5 py-10 text-center text-xs text-gray-500">No site had any activity in this period.</p>
        ) : (
          <>
            {data?.total && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-px bg-gray-200 border-b border-gray-200">
                {([
                  ['Visits', data.total.visits],
                  ['Unique', data.total.unique],
                  ['Chats', data.total.chats],
                  ['Picked', data.total.picked],
                  ['Not picked', data.total.notPicked],
                ] as [string, number][]).map(([k, v]) => (
                  <div key={k} className="bg-white px-4 py-3">
                    <p className="text-[10px] uppercase tracking-wide text-gray-500">{k}</p>
                    <p className="mt-0.5 text-lg font-semibold text-gray-900 tabular-nums">{num(v)}</p>
                  </div>
                ))}
              </div>
            )}
            <div className="max-h-[55vh] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-white shadow-[0_1px_0_0_rgba(0,0,0,0.08)]">
                  <tr className="text-left text-gray-500">
                    <th className="px-5 py-2 font-medium">Site</th>
                    <th className="px-3 py-2 font-medium text-right">Visits</th>
                    <th className="px-3 py-2 font-medium text-right">Unique</th>
                    <th className="px-3 py-2 font-medium text-right">Chats</th>
                    <th className="px-3 py-2 font-medium text-right">Picked</th>
                    <th className="px-5 py-2 font-medium text-right">Not picked</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.siteId} className={`border-t border-gray-200 ${canDrill ? 'cursor-pointer hover:bg-gray-50' : ''}`}
                      onClick={canDrill ? () => { void openSite(r.siteId, r.name) } : undefined}>
                      <td className="px-5 py-2">
                        {canDrill
                          ? <button type="button" className="block text-left text-gray-900 hover:text-blue-700 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                              onClick={(e) => { e.stopPropagation(); void openSite(r.siteId, r.name) }}>{r.name}</button>
                          : <span className="block text-gray-900">{r.name}</span>}
                        {/* A bar, so the biggest site is obvious without reading
                            every number in the column. */}
                        <span className="mt-1 block h-1 rounded-full bg-gray-200" aria-hidden>
                          <span className="block h-1 rounded-full" style={{ width: `${(r.visits / maxVisits) * 100}%`, backgroundColor: accent }} />
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-900 font-semibold">{num(r.visits)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-700">{num(r.unique)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-gray-700">{num(r.chats)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-green-700">{num(r.picked)}</td>
                      <td className="px-5 py-2 text-right tabular-nums text-red-700">{num(r.notPicked)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Said out loud, because the column visibly does not add up and a
                reader would otherwise assume the table is wrong. */}
            <p className="px-5 py-3 border-t border-gray-200 text-[11px] text-gray-500">
              Unique counts people, so the site rows add up to more than the total when
              somebody visited more than one site.
            </p>
          </>
        )}
      </div>
    </div>
  )
}

// ── Repeating waiting-chat/visitor alert ──────────────────────────────────────
// A single chime is easy to miss. As long as ANY in-scope conversation is
// still waiting on a human reply (its latest message is the visitor's) or a
// live visitor is unengaged, the dashboard re-chimes at this interval and only
// goes quiet once an agent engages, the sound is muted, or the visitor message
// is older than the freshness window (the visitor has clearly left — matches
// the widget's 30-minute session gap, so ancient unanswered chats can't ring
// forever). The cadence is deliberately aggressive: it rings continuously
// until an agent actually messages the customer.
// Live-visitor poll: also the worst-case delay between a visitor landing on a
// site and the arrival chime, so it's kept tight.
const VISITOR_POLL_MS = 5 * 1000

// Agents leave this dashboard open all day, and on a background tab it went on
// polling six endpoints regardless — a single forgotten tab is ~24,000 requests
// per 8-hour shift. That volume is what exhausted the database's disk-IO budget
// on 2026-07-24 and took the whole system down, so a poll nobody is looking at
// is not a harmless one.
//
// Skipped, not stopped: the interval keeps ticking so nothing has to be torn
// down and rebuilt, and `visibleTick` re-runs each polling effect the moment the
// tab comes back, which re-fires its initial fetch — so the agent sees fresh
// data immediately rather than waiting out the interval.
//
// Deliberately NOT gated: the 60-second attendance heartbeat (an agent working
// in another tab is still on duty and must not read as offline) and the
// waiting-chat alarm, which touches no network at all.
// ── while the tab is hidden ──────────────────────────────────────────────────
// It used to skip the poll entirely, which is why an agent working in another
// tab found out about a new chat only on coming back: the dashboard had not
// looked. Nothing could beep because nothing had been seen.
//
// It now polls on a slower beat instead of not at all — every fourth tick, so a
// 15s poll becomes a minute in the background — and `awayAlert` below turns
// what it finds into something that reaches the agent wherever they are.
const whenVisible = (fn: () => void, hiddenEvery = 4) => {
  let missed = 0
  return () => {
    if (typeof document === 'undefined' || !document.hidden) { missed = 0; fn(); return }
    if (++missed >= hiddenEvery) { missed = 0; fn() }
  }
}

// What an agent on another tab actually notices.
//
// A sound is useless in a background tab, and a browser will not play one there
// anyway. A desktop notification is drawn by the OS over whatever they are
// looking at, and the count in the tab title is the fallback for when
// permission was never granted — a tab reading "(2) ZeeOps" is visible in the
// tab strip without leaving the page they are on.
let awayUnread = 0
let awayBaseTitle = ''
const awayAlert = (title: string, body: string, url?: string) => {
  if (typeof document === 'undefined' || !document.hidden) return
  awayUnread += 1
  if (!awayBaseTitle) awayBaseTitle = document.title.replace(/^\(\d+\)\s*/, '')
  document.title = `(${awayUnread}) ${awayBaseTitle}`
  try {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      // `tag` collapses a burst into one notification rather than stacking six.
      const n = new Notification(title, { body, tag: 'zeeops-away', icon: '/icon.svg' })
      n.onclick = () => { window.focus(); if (url) window.location.href = url; n.close() }
    }
  } catch { /* a browser that refuses is not worth breaking the poll over */ }
}
const awayClear = () => {
  if (typeof document === 'undefined') return
  awayUnread = 0
  if (awayBaseTitle) document.title = awayBaseTitle
}

function useVisibleTick(): number {
  const [tick, setTick] = useState(0)
  useEffect(() => {
    const onChange = () => { if (!document.hidden) { awayClear(); setTick((n) => n + 1) } }
    document.addEventListener('visibilitychange', onChange)
    return () => document.removeEventListener('visibilitychange', onChange)
  }, [])
  return tick
}

export default function Dashboard() {
  const router = useRouter() // client-side nav to the CRM record page
  const [tab, setTab] = useState<'overview' | 'conversations' | 'visitors' | 'billing' | 'performance'>('overview')

  const [userRole, setUserRole] = useState<'admin' | 'standard'>('standard')
  // Sees only the leads assigned to them (lib/ownleads.ts): Visitors and
  // Opportunities are refused by the API, so their entries are hidden.
  const [ownLeadsOnly, setOwnLeadsOnly] = useState(false)
  const [userEmail, setUserEmail] = useState('')
  const [userSites, setUserSites] = useState<string[]>([])
  // Each member belongs to exactly one dashboard ("workspace"), which drives the
  // whole theme — sports admins never see packaging and vice versa.
  const [workspace, setWorkspace] = useState<'sports' | 'packaging'>('packaging')
  // ZeeDesk is a second packaging team: every packaging-or-sports branch below
  // reads the KIND above, and this flag carries the one thing that differs on
  // screen so far, its name. The server alone decides whose data is shown.
  const [isZeeDesk, setIsZeeDesk] = useState(false)
  // The member's real workspace, for feature checks: ZeeDesk looks like
  // packaging but does not carry every packaging feature yet.
  const team: Workspace = isZeeDesk ? 'zeedesk' : workspace
  const [authReady, setAuthReady] = useState(false)
  // Navigation badge for /tasks — overdue + due today for this member.
  const [taskBadge, setTaskBadge] = useState(0)
  const [taskBadgeOverdue, setTaskBadgeOverdue] = useState(0)
  // Customer replies nobody has opened, on leads this agent owns.
  const [unreadReplies, setUnreadReplies] = useState(0)
  // WhatsApp conversations whose newest message is the customer's — the nav's
  // WhatsApp count, from the same poll that rings for them.
  const [waWaitingCount, setWaWaitingCount] = useState(0)
  // Previous unread count, so a RISE can chime. Seeded silently on the first
  // poll: opening the dashboard to three waiting replies is not three new
  // events, and alerting for them would train people to ignore the sound.
  const prevUnreadReplies = useRef(0)
  const unreadSeeded = useRef(false)
  // Same pair for WhatsApp. Seeded silently on the first poll so signing in
  // with three customers already waiting does not set off the chime.
  const prevWaWaiting = useRef(0)
  const waSeeded = useRef(false)
  // Identity comes from the server (validated session), never the readable
  // cookie — so a stale cookie can't show the wrong workspace/role.
  useEffect(() => {
    fetch('/api/auth/me')
      .then((r) => { if (!r.ok) throw new Error('unauth'); return r.json() })
      .then((m) => {
        setUserRole(m.role); setUserEmail(m.email); setUserSites(m.sites ?? []); setWorkspace(m.workspace === 'sports' ? 'sports' : 'packaging'); setIsZeeDesk(m.workspace === 'zeedesk')
        setOwnLeadsOnly(m.ownLeadsOnly === true)
        setAuthReady(true)
      })
      .catch(() => { window.location.href = '/login' })
  }, [])
  async function handleLogout() {
    await fetch('/api/auth/logout', { method: 'POST' })
    window.location.href = '/login'
  }

  // Keep the active tab across reloads (a hard refresh used to always land on
  // Overview). Restored once auth is ready so the saved tab can be validated
  // against this member's access; saving starts only after the restore so the
  // initial 'overview' can never clobber the stored value. A ?tab=/&session=
  // in the URL (deep link / open-in-new-tab / back-forward) beats the saved tab.
  const tabRestored = useRef(false)
  useEffect(() => {
    if (!authReady || tabRestored.current) return
    tabRestored.current = true
    const params = new URLSearchParams(window.location.search)
    const urlTab = params.get('tab')
    const urlSession = params.get('session')
    const urlSite = params.get('site')
    if (urlSession && urlSite) {
      openConversationBySession({ sessionId: urlSession, siteId: urlSite })
      return
    }
    const billingAllowed = userRole === 'admin'
    if ((urlTab === 'overview' || urlTab === 'conversations' || urlTab === 'visitors' || urlTab === 'performance')
      || (urlTab === 'billing' && billingAllowed)) {
      setTab(urlTab)
      return
    }
    const saved = localStorage.getItem('zee-dash-tab')
    if (saved === 'overview' || saved === 'conversations' || saved === 'visitors'
      || (saved === 'billing' && billingAllowed && userSites.some((id) => LEAD_TRACKED_SITES.includes(id)))
      || (saved === 'performance' && userRole === 'admin')) {
      setTab(saved as typeof tab)
    }
  }, [authReady, userSites, userRole]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (tabRestored.current) localStorage.setItem('zee-dash-tab', tab)
  }, [tab])

  const applyingHistory = useRef(false)
  const historySynced = useRef(false)
  const openBySessionRef = useRef<(opts: { sessionId: string; siteId: string }) => void>(() => {})

  const brand = workspace

  useEffect(() => {
    // Nothing to do: the tab icon, title and accent are set for EVERY route by
    // <WorkspaceChrome /> in the root layout. A lead page and the pipeline need
    // them just as much as this page does, and two owners would fight.
  }, [brand])

  const [sites, setSites] = useState<Site[]>([])
  const [leads, setLeads] = useState<Lead[]>([])
  // Overview's summary tiles (Total/Today/This Week/by-site/chart) are
  // computed from the SAME merged chat_logs + quote-leads dataset the
  // Billing tab uses (via /api/admin/leads-billing), not the raw `leads`
  // table — that table alone misses chat leads the bot never separately
  // "qualified" into it, and previously produced a different number than
  // Billing's own totals. `leads`/roleLeads below stay as the detailed,
  // browsable Recent Leads list (product/budget/transcript etc.), untouched.
  const [summaryLeads, setSummaryLeads] = useState<BillingLead[]>([])
  const [overviewLoading, setOverviewLoading] = useState(true)
  const [sessions, setSessions] = useState<Session[]>([])
  // False until the first conversations poll has answered. The nav counts
  // show "…" until then: a grey 0 before any data has arrived reads as "no
  // chats", which the owner took for a broken dashboard (2026-10-21).
  const [countsReady, setCountsReady] = useState(false)
  const [sessionsLoaded, setSessionsLoaded] = useState(false)
  // Global bot kill switch (lib/botflag.ts). Initialised from the code default;
  // every conversations poll refreshes it with the server's view (which also
  // honours a BOT_ENABLED env override the client bundle can't see).
  const [botGlobalOff, setBotGlobalOff] = useState(() => !isBotEnabled())
  // The header wraps to multiple rows on narrow screens, so the Conversations
  // pane must size itself against the MEASURED header height (a fixed 57px
  // pushed the reply box below the fold on phones). dvh (not vh) keeps the
  // composer visible above mobile browser chrome.
  const headerRef = useRef<HTMLDivElement | null>(null)
  const [headerH, setHeaderH] = useState(57)
  useEffect(() => {
    const el = headerRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => setHeaderH(el.offsetHeight))
    ro.observe(el)
    setHeaderH(el.offsetHeight)
    return () => ro.disconnect()
  }, [authReady])

  // Overview: clicking a site in "Leads by Site" (or a stat tile) filters the
  // Recent Leads table. Date filter has no 'yesterday' stat tile, so it's a
  // dropdown; 'today'/'week' can also be set by clicking their tiles.
  const [overviewLeadSite, setOverviewLeadSite] = useState('')
  const [overviewLeadDate, setOverviewLeadDate] = useState<'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom'>('all')
  // A pair of dates for the 'custom' range, in the PKT calendar the rest of
  // this tab counts in (see pktDateStr). Empty means open-ended on that side,
  // so "from 1 Sep" with no end is a valid, useful filter on its own.
  const [overviewLeadFrom, setOverviewLeadFrom] = useState('')
  const [overviewLeadTo, setOverviewLeadTo] = useState('')
  const [overviewLeadPage, setOverviewLeadPage] = useState(0)
  // Recent Leads mixes two very different kinds of row — a real chat
  // conversation the bot captured, and a quote-request email pulled from
  // Gmail (no chat session at all) — filterable so it's easy to see just one.
  const [overviewLeadType, setOverviewLeadType] = useState<'all' | LeadSource | 'excluded'>('all')
  // '' = everyone, '__unassigned__' = leads nobody owns, else an agent's email.
  const [overviewLeadAgent, setOverviewLeadAgent] = useState('')
  // A Quote-type Recent Lead has no chat session to open — clicking one pops
  // its full details here instead (mirrors the Billing tab's quote modal).
  const [viewOverviewLead, setViewOverviewLead] = useState<Lead | null>(null)
  // Performance tab's Daily performance table: click a day's Chats count to
  // see exactly those sessions, instead of just a number.
  const [viewDayChats, setViewDayChats] = useState<PerfDaily | null>(null)
  // …and click a day's Picked-up count to see which agent took how many.
  const [viewDayAgents, setViewDayAgents] = useState<PerfDaily | null>(null)
  const leadsTableRef = useRef<HTMLDivElement | null>(null)
  const sitesPanelRef = useRef<HTMLDivElement | null>(null)
  // The "Leads by Site" panel is SPORTS ONLY (owner, 2026-09-30). Packaging has
  // 28 sites, so that list ran longer than the screen and repeated what the
  // Configured Sites cards below already say per site; sports has five, where
  // the same list reads at a glance. The cards keep the per-site counts and the
  // same click-to-filter, so nothing was lost on packaging.
  const configuredSitesRef = useRef<HTMLDivElement | null>(null)
  const OVERVIEW_LEADS_PER_PAGE = 40
  // Visitors tab (Zendesk-style history of every widget session, last 7 days).
  const [visitorHistory, setVisitorHistory] = useState<HistVisitor[]>([])
  const [visitorHistoryLoaded, setVisitorHistoryLoaded] = useState(false)
  const [blockedIps, setBlockedIps] = useState<string[]>([])
  // Team presence — who's on shift right now (Zendesk-style online list).
  const [teamAgents, setTeamAgents] = useState<{ email: string; online: boolean; lastSeen: string | null; assignable?: boolean }[]>([])
  // Assigning straight from the lead popup. A team lead reads a quote and hands
  // it to somebody in the same breath; making them open the record first turned
  // one decision into two page loads, so most leads simply stayed unassigned.
  const [assigning, setAssigning] = useState(false)
  // The choice is stored WITH the lead it was made on, so opening a different
  // lead shows an empty box rather than the previous one's owner. Derived
  // rather than reset in an effect — an effect that calls setState on every
  // open is a re-render nobody needs.
  const [assigned, setAssigned] = useState<{ id: string; email: string } | null>(null)
  // Why the last assignment on THIS lead was refused. Keyed to the lead like
  // `assigned`, for the same reason. The select used to ignore a refusal
  // outright — the choice was made, the server said no, and the box just sat
  // there reading "Assign to…" as if nothing had been tried.
  const [assignError, setAssignError] = useState<{ id: string; msg: string } | null>(null)
  const [showTeam, setShowTeam] = useState(false)
  const [showAccount, setShowAccount] = useState(false)
  const [histSiteFilter, setHistSiteFilter] = useState('')
  const [histChatOnly, setHistChatOnly] = useState(false)
  const [histStatusFilter, setHistStatusFilter] = useState<'all' | 'live' | 'left'>('all')
  const [histCountryFilter, setHistCountryFilter] = useState('')
  const [histDeviceFilter, setHistDeviceFilter] = useState('')
  const [histSearch, setHistSearch] = useState('')
  const [histHotOnly, setHistHotOnly] = useState(false)
  // Packaging + ZeeDesk (18 Dec 2026): a Karachi day range ('' = the last 7
  // days, as before; the server never reads more than 7 days) and crawlers
  // hidden unless asked for. Sports never shows or sends either.
  const [histFrom, setHistFrom] = useState('')
  const [histTo, setHistTo] = useState('')
  const [histShowBots, setHistShowBots] = useState(false)
  const [histWindow, setHistWindow] = useState<{ from: string; to: string; clamped: boolean } | null>(null)
  const histSeq = useRef(0)
  const [expandedVisitor, setExpandedVisitor] = useState<string | null>(null)
  const [histPage, setHistPage] = useState(0)
  // Any filter change goes back to page 1.
  const setHistFilter = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); setHistPage(0) }
  const [selectedSession, setSelectedSession] = useState<Session | null>(null)

  // ── Browser history integration ─────────────────────────────────────────────
  // Every tab switch / conversation open pushes a URL (?tab=…&session=…), so
  // the browser Back button walks back through the dashboard (e.g. lead →
  // Back → Billing) instead of leaving the app, and any conversation can be
  // opened in a new tab via a real link.
  useEffect(() => {
    if (!authReady || !tabRestored.current) return
    if (applyingHistory.current) { applyingHistory.current = false; return }
    const url = tab === 'conversations' && selectedSession
      ? `/?tab=conversations&session=${encodeURIComponent(selectedSession.session_id)}&site=${encodeURIComponent(selectedSession.site_id)}`
      : `/?tab=${tab}`
    if (`${window.location.pathname}${window.location.search}` === url) return
    if (historySynced.current) window.history.pushState(null, '', url)
    else { window.history.replaceState(null, '', url); historySynced.current = true }
  }, [tab, selectedSession, authReady])
  useEffect(() => {
    const onPop = () => {
      applyingHistory.current = true
      const p = new URLSearchParams(window.location.search)
      const t = p.get('tab')
      const sess = p.get('session')
      const site = p.get('site')
      if (t === 'conversations' && sess && site) {
        openBySessionRef.current({ sessionId: sess, siteId: site })
        return
      }
      setSelectedSession(null)
      if (t === 'billing' && userRole !== 'admin') return
      if (t === 'overview' || t === 'conversations' || t === 'visitors' || t === 'billing' || t === 'performance') setTab(t)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  const [messages, setMessages] = useState<ChatMsg[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)
  const [visitorTyping, setVisitorTyping] = useState(false)
  const lastAgentTypingPing = useRef(0)
  const [replyText, setReplyText] = useState('')
  const [sending, setSending] = useState(false)
  const [claimingSession, setClaimingSession] = useState(false)
  const [togglingMode, setTogglingMode] = useState(false)
  const replyFileRef = useRef<HTMLInputElement>(null)
  const [uploadingFile, setUploadingFile] = useState(false)
  const [uploadError, setUploadError] = useState('')
  // Scroll handling for the message panel. We track whether the agent is parked
  // at the bottom so polling refreshes never yank them away while they read
  // history. lastSessionRef / lastMsgIdRef let us tell "conversation opened" and
  // "a new message arrived" apart from a plain re-render.
  const messagesScrollRef = useRef<HTMLDivElement>(null)
  const atBottomRef = useRef(true)
  const lastSessionRef = useRef<string | null>(null)
  const lastMsgIdRef = useRef<string>('')
  const [filterSite, setFilterSite] = useState('')
  const [filterStatus, setFilterStatus] = useState('all')
  const [filterTag, setFilterTag] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [selectedSessions, setSelectedSessions] = useState<Set<string>>(new Set())
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmLeadDeleteId, setConfirmLeadDeleteId] = useState<string | null>(null)
  const [deletingLead, setDeletingLead] = useState(false)
  const [editingLeadId, setEditingLeadId] = useState<string | null>(null)
  /** The lead whose stage is mid-flight, so its checkbox and dropdown lock. */
  const [stagingLeadId, setStagingLeadId] = useState<string | null>(null)
  // Packaging: moving a lead to Lost asks why first (required, 2026-11-11).
  const [lostAskLead, setLostAskLead] = useState<{ id: string; busy: boolean; err: string } | null>(null)
  const [editForm, setEditForm] = useState({ name: '', email: '', phone: '', message: '' })
  const [savingEdit, setSavingEdit] = useState(false)
  const [visitors, setVisitors] = useState<Visitor[]>([])
  // Visitor detail side-panel state for the currently selected conversation.
  const [visitorDetail, setVisitorDetail] = useState<VisitorDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [contactForm, setContactForm] = useState<VisitorContact>({ name: '', email: '', phone: '', notes: '' })
  // Session we've already auto-filled contact fields for, so the poll doesn't
  // keep re-filling a field the agent deliberately cleared.
  const [savingContact, setSavingContact] = useState(false)
  const [contactSaved, setContactSaved] = useState(false)
  // Admin-only: manually count this conversation as a lead when the customer
  // clearly became one (e.g. "I emailed you") without ever typing an email
  // into the widget, so the bot's automatic capture never fired.
  const [markingLead, setMarkingLead] = useState(false)
  // null = idle; 'new' = just counted; 'already' = this conversation was
  // already a lead, so the click changed nothing (worth saying, otherwise a
  // a plain tick looks like it counted a second time).
  const [leadMarked, setLeadMarked] = useState<'new' | 'already' | null>(null)
  const [markLeadError, setMarkLeadError] = useState('')
  // Tags for the open conversation (locally editable; persisted on each change).
  const [tags, setTags] = useState<string[]>([])
  const [tagInput, setTagInput] = useState('')
  // Translation (per-conversation, off by default). msgAnalysis caches each
  // visitor message's detected language + English translation, keyed by msg id.
  const [translateOn, setTranslateOn] = useState(false)
  const [translateOut, setTranslateOut] = useState(false)
  const [msgAnalysis, setMsgAnalysis] = useState<Record<string, { langName: string; isEnglish: boolean; english: string }>>({})
  const analyzingRef = useRef(false)
  const [analyticsRange, setAnalyticsRange] = useState<'hourly' | 'daily' | 'weekly' | 'monthly'>('daily')
  const [analytics, setAnalytics] = useState<AnalyticsPoint[]>([])
  const [analyticsLoading, setAnalyticsLoading] = useState(false)
  // The per-site breakdown for one point on the chart. Not cached: it is opened
  // deliberately, one bucket at a time, and a stale answer behind a click the
  // user just made would be worse than the second it takes to fetch.
  const [breakdown, setBreakdown] = useState<Breakdown | null>(null)
  const [breakdownOpen, setBreakdownOpen] = useState(false)
  const [breakdownLoading, setBreakdownLoading] = useState(false)
  const [breakdownError, setBreakdownError] = useState('')
  const [analyticsUnique, setAnalyticsUnique] = useState(0)
  // Billing report (lead-tracked sites). Month string "YYYY-MM"; default current.
  const [billingMonth, setBillingMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [billing, setBilling] = useState<BillingData | null>(null)
  const [billingLoading, setBillingLoading] = useState(false)
  // Billing tab: Chat leads (from the widget) and Quote leads (from labeled
  // Gmail quote-request emails) are different enough — different columns,
  // different "what does this mean" — that mixing them in one table read as
  // confusing. Split into two switchable views on the same page.
  const [billingLeadType, setBillingLeadType] = useState<'chat' | 'quote' | 'checkout'>('chat')
  // Billable card clicked: show the per-site unique-customer breakdown (chat +
  // quote, the same customer once) instead of the Chat / Quote pair (owner, 2026-10-28).
  const [billingBillableView, setBillingBillableView] = useState(false)
  const [billingBillableSite, setBillingBillableSite] = useState<string | null>(null)
  // Click a site in the "By site" breakdown to filter the table below to
  // just that site — null means "all sites" (the default).
  const [billingSiteFilter, setBillingSiteFilter] = useState<string | null>(null)
  // Deleting a quote lead (e.g. bot-spam form submissions) is admin-only — see
  // deleteQuoteLead below and the matching server-side check in
  // /api/admin/delete-lead, which requires admin for anything QUOTE_TAG'd
  // regardless of site access, unlike regular leads where a standard member
  // with site access can also delete.
  const [confirmQuoteDeleteId, setConfirmQuoteDeleteId] = useState<string | null>(null)
  const [deletingQuoteId, setDeletingQuoteId] = useState<string | null>(null)
  // Quote leads have no chat session to open, so clicking a row instead pops
  // the full original email text in a modal (the table only shows a
  // truncated preview).
  const [viewQuote, setViewQuote] = useState<BillingLead | null>(null)
  // Agent performance report (admin-only). Month string "YYYY-MM"; default current.
  const [perfMonth, setPerfMonth] = useState(() => new Date().toISOString().slice(0, 7))
  const [perf, setPerf] = useState<PerfData | null>(null)
  const [attendance, setAttendance] = useState<{ date: string; email: string; first: string | null; last: string | null; secs: number }[]>([])
  const [perfLoading, setPerfLoading] = useState(false)
  const prevVisitorIds = useRef<Set<string>>(new Set())
  const visitorsSeeded = useRef(false)
  // Track the latest visitor-message time per session to detect new incoming
  // messages and chime for the agent. Seeded on first load so we don't alert
  // for history.
  const lastUserMsgAt = useRef<Record<string, string>>({})
  const dashSoundReady = useRef(false)
  // One shared AudioContext, created once and resumed on the agent's first
  // interaction (browsers block audio until then). Reusing it — instead of
  // creating a fresh, suspended context per alert — is what makes the chime
  // actually fire on later polls.
  const dashCtxRef = useRef<AudioContext | null>(null)
  const getDashCtx = useCallback((): AudioContext | null => {
    if (dashCtxRef.current) return dashCtxRef.current
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return null
      dashCtxRef.current = new AudioCtx()
    } catch { return null }
    return dashCtxRef.current
  }, [])

  // Dark mode, persisted; default light. Applied as a class on <html> which
  // globals.css remaps the light utilities under.
  const [darkMode, setDarkMode] = useState(false)
  useEffect(() => {
    const dark = localStorage.getItem('zee-dash-theme') === 'dark'
    setDarkMode(dark)
    document.documentElement.classList.toggle('dark', dark)
  }, [])
  const toggleTheme = useCallback(() => {
    setDarkMode((d) => {
      const next = !d
      try { localStorage.setItem('zee-dash-theme', next ? 'dark' : 'light') } catch { /* ignore */ }
      document.documentElement.classList.toggle('dark', next)
      return next
    })
  }, [])

  // Web Push: 'unsupported' | 'off' | 'on'. Subscribing needs a user gesture
  // (required on iOS), so it's driven by the header push button.
  const [pushState, setPushState] = useState<'unsupported' | 'off' | 'on'>('unsupported')
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return
    navigator.serviceWorker.ready.then(async (reg) => {
      let sub = await reg.pushManager.getSubscription()
      // SELF-HEAL, once a day per browser. A subscription the push service has
      // since dropped stays in the browser looking alive, so the bell showed ON
      // while the server had retired every one of Steve's and Samir's devices
      // (found 14 Oct 2026: every reply alert since August reached nobody).
      // Where the agent already allowed notifications, no click is needed to
      // mint a fresh one — so do it quietly and re-register it.
      let stamp = ''
      try { stamp = localStorage.getItem('zee-push-refreshed') ?? '' } catch { /* ignore */ }
      const today = new Date().toISOString().slice(0, 10)
      // An agent who switched the bell OFF stays off: without this the refresh
      // re-subscribed them the next day (Steve asked for email only, 19 Nov 2026).
      let optedOut = false
      try { optedOut = localStorage.getItem('zee-push-off') === '1' } catch { /* ignore */ }
      if (!optedOut && typeof Notification !== 'undefined' && Notification.permission === 'granted' && stamp !== today) {
        try {
          const { publicKey } = await fetch('/api/admin/push-subscribe').then((r) => r.json())
          if (publicKey) {
            if (sub) await sub.unsubscribe().catch(() => false)
            sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey })
            await fetch('/api/admin/push-subscribe', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ subscription: sub.toJSON(), deviceId: pushDeviceId() }),
            })
            try { localStorage.setItem('zee-push-refreshed', today) } catch { /* ignore */ }
          }
        } catch (err) { console.error('push refresh failed:', err) }
      }
      setPushState(sub ? 'on' : 'off')
    }).catch(() => setPushState('off'))
  }, [])
  const togglePush = useCallback(async () => {
    try {
      const reg = await navigator.serviceWorker.ready
      const existing = await reg.pushManager.getSubscription()
      if (existing) {
        await fetch('/api/admin/push-subscribe', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ remove: true, endpoint: existing.endpoint }),
        }).catch(() => {})
        await existing.unsubscribe()
        try { localStorage.setItem('zee-push-off', '1') } catch { /* ignore */ }
        setPushState('off')
        return
      }
      const perm = await Notification.requestPermission()
      if (perm !== 'granted') { alert('Notifications are blocked for this site — allow them in your browser settings to get chat alerts.'); return }
      const { publicKey } = await fetch('/api/admin/push-subscribe').then((r) => r.json())
      if (!publicKey) { alert('Push is not configured on the server.'); return }
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey })
      await fetch('/api/admin/push-subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), deviceId: pushDeviceId() }),
      })
      try { localStorage.removeItem('zee-push-off') } catch { /* ignore */ }
      setPushState('on')
    } catch (err) {
      console.error('push subscribe failed:', err)
      alert('Could not enable notifications on this device. On iPhone, install the app to your Home Screen first (Share → Add to Home Screen), then enable from inside the app.')
    }
  }, [])

  // Sound on/off, persisted; default ON. Read lazily so SSR doesn't touch window.
  const [soundOn, setSoundOn] = useState(true)
  // Whether that read has happened yet. Until it has, `soundOn` is the default
  // rather than the agent's actual choice, and mirroring it to the service
  // worker would briefly un-mute a muted dashboard.
  const [soundHydrated, setSoundHydrated] = useState(false)
  useEffect(() => {
    try { if (localStorage.getItem('zee-dash-sound') === 'off') setSoundOn(false) } catch { /* ignore */ }
    setSoundHydrated(true)
  }, [])

  // THE SWITCH HAS TO REACH THE SERVICE WORKER, not just this page.
  // Everything the page itself plays goes through playDashSound, which honours
  // `soundOn`. Push notifications do not: sw.js draws them and the OS plays the
  // sound, outside the tab entirely — which is why muting the tab in Chrome
  // left the dinging untouched. A worker cannot read localStorage, so the value
  // is posted across on every change (and on load, so a worker that was killed
  // and respawned is re-told). See public/sw.js.
  useEffect(() => {
    if (!soundHydrated || !('serviceWorker' in navigator)) return
    navigator.serviceWorker.ready
      .then((reg) => { (reg.active ?? navigator.serviceWorker.controller)?.postMessage({ type: 'zee-sound', on: soundOn }) })
      .catch(() => { /* no worker (unsupported / blocked) — nothing to mirror */ })
  }, [soundOn, soundHydrated])
  const toggleSound = useCallback(() => {
    setSoundOn((on) => {
      const next = !on
      try { localStorage.setItem('zee-dash-sound', next ? 'on' : 'off') } catch { /* ignore */ }
      // On enable, resume the context (this click is a user gesture) and play a
      // short confirmation chime so the agent hears it's working.
      if (next) {
        const ctx = getDashCtx()
        if (ctx) {
          if (ctx.state === 'suspended' && ctx.resume) ctx.resume()
          try {
            const t = ctx.currentTime
            const osc = ctx.createOscillator(); const gain = ctx.createGain()
            osc.connect(gain); gain.connect(ctx.destination)
            osc.type = 'sine'; osc.frequency.value = 988
            gain.gain.setValueAtTime(0, t)
            gain.gain.linearRampToValueAtTime(0.5, t + 0.02)
            gain.gain.exponentialRampToValueAtTime(0.001, t + 0.3)
            osc.start(t); osc.stop(t + 0.32)
          } catch { /* ignore */ }
        }
      }
      return next
    })
  }, [getDashCtx])

  // Resume the shared context on the agent's first interaction anywhere in the
  // dashboard, so chimes work for the rest of the session.
  useEffect(() => {
    const unlock = () => {
      const ctx = getDashCtx()
      if (ctx && ctx.state === 'suspended' && ctx.resume) ctx.resume()
      ;['pointerdown', 'keydown', 'click'].forEach((ev) => window.removeEventListener(ev, unlock, true))
    }
    ;['pointerdown', 'keydown', 'click'].forEach((ev) => window.addEventListener(ev, unlock, true))
    return () => { ['pointerdown', 'keydown', 'click'].forEach((ev) => window.removeEventListener(ev, unlock, true)) }
  }, [getDashCtx])

  // New visitor message: a soft two-tap "pop" (D5 then A5), played twice so a
  // busy agent still catches it. The owner picked it by ear on 2026-11-17 over
  // the old three-note rising bell, which the team found unpleasant; "twice"
  // is his ask too. Reuses the shared, already-unlocked context.
  const playDashSound = useCallback(() => {
    if (!soundOn) return
    const ctx = getDashCtx()
    if (!ctx) return
    try {
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume()
      const master = ctx.createGain()
      master.gain.value = 0.9
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'; lp.frequency.value = 6000
      master.connect(lp); lp.connect(ctx.destination)
      const tap = (freq: number, t: number, decay: number) => {
        const osc = ctx.createOscillator(); const gain = ctx.createGain()
        osc.connect(gain); gain.connect(master)
        osc.type = 'sine'; osc.frequency.value = freq
        gain.gain.setValueAtTime(0, t)
        gain.gain.linearRampToValueAtTime(0.9, t + 0.005)
        gain.gain.exponentialRampToValueAtTime(0.001, t + decay)
        osc.start(t); osc.stop(t + decay + 0.05)
      }
      const t0 = ctx.currentTime
      ;[0, 0.55].forEach((at) => { tap(587, t0 + at, 0.12); tap(880, t0 + at + 0.1, 0.22) })
    } catch { /* ignore */ }
  }, [soundOn, getDashCtx])

  // A customer answered (email reply or WhatsApp): a warm C-major chord, struck
  // twice. Replaces the heavy church "ding-dong" of 2026-10-14, which the owner
  // came to dislike; he chose this one by ear on 2026-11-17 and asked for it to
  // sound twice. Same mute switch as the rest. Keep in step with
  // app/components/ReplyBell.tsx, which rings the same bell off the dashboard.
  const playReplyBell = useCallback(() => {
    if (!soundOn) return
    const ctx = getDashCtx()
    if (!ctx) return
    try {
      if (ctx.state === 'suspended' && ctx.resume) ctx.resume()
      const master = ctx.createGain()
      master.gain.value = 0.8
      const lp = ctx.createBiquadFilter()
      lp.type = 'lowpass'; lp.frequency.value = 6000
      master.connect(lp); lp.connect(ctx.destination)
      const voice = (type: OscillatorType, freq: number, t: number, decay: number, peak: number) => {
        const osc = ctx.createOscillator(); const gain = ctx.createGain()
        osc.connect(gain); gain.connect(master)
        osc.type = type; osc.frequency.value = freq
        gain.gain.setValueAtTime(0, t)
        gain.gain.linearRampToValueAtTime(peak, t + 0.02)
        gain.gain.exponentialRampToValueAtTime(0.001, t + decay)
        osc.start(t); osc.stop(t + decay + 0.05)
      }
      const t0 = ctx.currentTime
      ;[0, 1.4].forEach((at) => {
        ;[523, 659, 784].forEach((freq, i) => {
          voice('sine', freq, t0 + at + i * 0.03, 1.3, 0.6)
          voice('triangle', freq * 2, t0 + at + i * 0.03, 0.7, 0.1)
        })
      })
    } catch { /* ignore */ }
  }, [soundOn, getDashCtx])

  // ── One sound per event (packaging + ZeeDesk, 18 Dec 2026, from WizPack) ──
  // Every alert sound asks with the EVENTS it is about (lib/chimegate.ts): an
  // event rings once per browser however many tabs or polls see it, and a burst
  // is one sound. Sports is not gated and rings exactly as before.
  // If the browser is holding sound back (no click on the page yet), the event
  // is owed: a pill says so and the first click plays it once.
  const chimeGated = workspace !== 'sports'
  const [soundBlocked, setSoundBlocked] = useState(false)
  const owedChime = useRef<(() => void) | null>(null)
  const ringFor = useCallback((keys: string[], play: () => void): boolean => {
    if (!chimeGated) { play(); return true }
    return ringOnce('zee-chime-ledger', keys, () => {
      play()
      if (!soundOn) return
      const ctx = getDashCtx()
      if (!ctx) return
      setTimeout(() => { if (ctx.state !== 'running') { owedChime.current = play; setSoundBlocked(true) } }, 400)
    })
  }, [chimeGated, soundOn, getDashCtx])
  useEffect(() => {
    if (!soundBlocked) return
    const unlock = () => {
      const ctx = getDashCtx()
      if (!ctx) return
      void Promise.resolve(ctx.resume?.()).then(() => {
        if (ctx.state !== 'running') return
        setSoundBlocked(false)
        const owed = owedChime.current; owedChime.current = null
        owed?.()
      })
    }
    window.addEventListener('pointerdown', unlock, true)
    window.addEventListener('keydown', unlock, true)
    return () => { window.removeEventListener('pointerdown', unlock, true); window.removeEventListener('keydown', unlock, true) }
  }, [soundBlocked, getDashCtx])

  // The 3-second re-chime that used to live here (ring until somebody replies)
  // was removed on the owner's ask, 2026-09-04: "beep continues wali khatam
  // karden". A waiting chat now rings ONCE — the new-message chime and the
  // WhatsApp bell both fire on arrival — and the visual badges carry it after
  // that. Do not reintroduce an interval that calls playDashSound.
  const visibleTick = useVisibleTick()
  useEffect(() => {
    // Refetches every time the Overview tab is (re)opened, not just once on
    // first mount — this data used to only ever load once for the whole
    // session, so a tab left open since morning would silently keep showing
    // that morning's counts (found via a real report: "Today's Leads" was
    // stuck one lead behind after a new one arrived later in the day).
    if (tab !== 'overview' || !authReady) return
    // Same tracking-start floor as /api/admin/leads-list's TRACKING_START —
    // quote leads reach back to 2024 (whenever Gmail labeling started), long
    // before the bot went live, and shouldn't count toward Overview totals.
    const trackingStart = '2026-06-01T00:00:00Z'
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    // The tiles and chart need only sites + the billing summary. The full
    // leads list (~1.5 MB, the slowest of the three) fills the table when it
    // lands; blocking the whole tab on it left the skeleton up for 20 s+ on a
    // slow connection and read as "nothing shows" (2026-10-21).
    Promise.all([
      fetch('/api/admin/sites').then((r) => r.json()).catch(() => ({ sites: [] })),
      fetch(`/api/admin/leads-billing?from=${encodeURIComponent(trackingStart)}&to=${encodeURIComponent(tomorrow)}`)
        .then((r) => r.json()).catch(() => ({ leads: [] })),
    ]).then(([s, b]) => { setSites(s.sites ?? []); setSummaryLeads(b.leads ?? []); setOverviewLoading(false) })
    fetch('/api/admin/leads-list').then((r) => r.json()).catch(() => ({ leads: [] }))
      .then((l) => setLeads(l.leads ?? []))
  }, [tab, authReady])

  // Analytics (visitors + chats over time), scoped server-side to the workspace.
  // Cached per range: switching Hourly/Daily/Weekly/Monthly shows the cached
  // series instantly and refreshes it in the background.
  const analyticsCache = useRef<Record<string, { points: AnalyticsPoint[]; totalUnique: number }>>({})
  // Which range the newest request is for. A late answer for a range the user
  // has already moved off must not repaint the chart — pressing Monthly then
  // Weekly used to leave whichever query happened to finish last on screen.
  const analyticsWanted = useRef<string>('')
  const openBreakdown = useCallback(async (index: number) => {
    const range = analyticsRange
    setBreakdownOpen(true); setBreakdownLoading(true); setBreakdownError(''); setBreakdown(null)
    try {
      const res = await fetch(`/api/admin/analytics/breakdown?range=${range}&bucket=${index}`)
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setBreakdownError(d.error || 'That breakdown could not be loaded.'); return }
      setBreakdown(d as Breakdown)
    } catch {
      setBreakdownError('That breakdown could not be loaded.')
    } finally {
      setBreakdownLoading(false)
    }
  }, [analyticsRange])

  useEffect(() => {
    if (tab !== 'overview' || !authReady) return
    const range = analyticsRange
    analyticsWanted.current = range
    const cached = analyticsCache.current[range]
    if (cached) {
      // Seen before: show it at once and refresh quietly behind it.
      setAnalytics(cached.points); setAnalyticsUnique(cached.totalUnique); setAnalyticsLoading(false)
    } else {
      // Never seen: the OLD range's series must come off the screen. Leaving it
      // there is what made Monthly look broken — the chart sat on daily data,
      // with the Monthly button lit, for as long as the query took (and twelve
      // months of rows is the slowest query this page makes).
      setAnalytics([]); setAnalyticsUnique(0); setAnalyticsLoading(true)
    }
    fetch(`/api/admin/analytics?range=${range}`)
      .then((r) => r.json()).catch(() => ({ points: [] }))
      .then((d) => {
        const entry = { points: d.points ?? [], totalUnique: d.totalUnique ?? 0 }
        analyticsCache.current[range] = entry
        if (analyticsWanted.current !== range) return   // the user moved on
        setAnalytics(entry.points)
        setAnalyticsUnique(entry.totalUnique)
        setAnalyticsLoading(false)
      })
  }, [tab, authReady, analyticsRange])

  // Billing leads for the selected month, scoped server-side to the member.
  useEffect(() => {
    if (tab !== 'billing' || !authReady) return
    const [y, m] = billingMonth.split('-').map(Number)
    if (!y || !m) return
    // Explicit Pakistan-time month boundary (+05:00), not the browser's local
    // timezone — a lead captured just after midnight PKT on the 1st must land
    // in THIS month, matching how every date on screen is displayed.
    const pad = (n: number) => String(n).padStart(2, '0')
    const from = new Date(`${y}-${pad(m)}-01T00:00:00+05:00`).toISOString()
    const nextY = m === 12 ? y + 1 : y
    const nextM = m === 12 ? 1 : m + 1
    const to = new Date(`${nextY}-${pad(nextM)}-01T00:00:00+05:00`).toISOString()
    setBillingLoading(true)
    fetch(`/api/admin/leads-billing?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => { setBilling(d); setBillingLoading(false) })
  }, [tab, authReady, billingMonth])

  // Agent performance for the selected month, scoped server-side to the admin's
  // workspace (the endpoint also enforces admin-only access).
  useEffect(() => {
    if (tab !== 'performance' || !authReady) return
    const [y, m] = perfMonth.split('-').map(Number)
    if (!y || !m) return
    // Explicit Pakistan-time month boundary — see the matching Billing fetch.
    const pad = (n: number) => String(n).padStart(2, '0')
    const from = new Date(`${y}-${pad(m)}-01T00:00:00+05:00`).toISOString()
    const nextY = m === 12 ? y + 1 : y
    const nextM = m === 12 ? 1 : m + 1
    const to = new Date(`${nextY}-${pad(nextM)}-01T00:00:00+05:00`).toISOString()
    setPerfLoading(true)
    fetch(`/api/admin/performance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((d) => { setPerf(d); setPerfLoading(false) })
    fetch(`/api/admin/attendance?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`)
      .then((r) => (r.ok ? r.json() : { days: [] })).catch(() => ({ days: [] }))
      .then((d) => setAttendance(d.days ?? []))
  }, [tab, authReady, perfMonth])

  // Duty-hours heartbeat: while the dashboard is open, tell the server this
  // member is online (once a minute) — feeds the attendance register.
  useEffect(() => {
    if (!authReady) return
    const beat = () => fetch('/api/admin/presence', { method: 'POST' }).catch(() => {})
    beat()
    const iv = setInterval(beat, 60000)
    return () => clearInterval(iv)
  }, [authReady])

  const fetchSessions = useCallback(async () => {
    const data = await fetch('/api/admin/conversations').then((r) => r.json()).catch(() => ({ sessions: [] }))
    const incoming: Session[] = data.sessions ?? []

    // Detect new incoming visitor messages (a session whose latest message is
    // from the visitor, with a newer timestamp than we last saw) and chime.
    let hasNew = false
    const newKeys: string[] = []
    const nextMap: Record<string, string> = {}
    for (const s of incoming) {
      if (s.last_role === 'user') {
        nextMap[s.session_id] = s.last_at
        const prev = lastUserMsgAt.current[s.session_id]
        if (dashSoundReady.current && prev !== s.last_at) { hasNew = true; newKeys.push(`m:${s.session_id}:${s.last_at}`) }
      }
    }
    lastUserMsgAt.current = nextMap
    if (hasNew && ringFor(newKeys, playDashSound)) {
      const who = incoming.find((x) => x.last_role === 'user')
      awayAlert('New message from a customer',
        who ? `${who.lead?.name || who.lead?.email || 'A visitor'} · ${who.site_name}` : 'Someone is waiting for a reply',
        '/?tab=conversations')
    }
    dashSoundReady.current = true

    setSessions(incoming)
    setCountsReady(true)
    // Keep the OPEN conversation's assignment + mode in sync with the poll, so
    // when another agent claims/releases the chat you're viewing, your header
    // and the reply-box lock update within one poll (without this, selectedSession
    // kept its stale open-time assignment and never locked).
    setSelectedSession((cur) => {
      if (!cur) return cur
      const fresh = incoming.find((s) => s.session_id === cur.session_id)
      if (!fresh) return cur
      const nextAssigned = fresh.assignedTo ?? null
      if (cur.assignedTo === nextAssigned && cur.mode === fresh.mode) return cur
      return { ...cur, assignedTo: nextAssigned, mode: fresh.mode }
    })
    setSessionsLoaded(true)
    if (typeof data.bot_enabled === 'boolean') setBotGlobalOff(!data.bot_enabled)
  }, [playDashSound, ringFor])

  // Poll sessions whenever signed in (not only on the Conversations tab) so the
  // new-visitor-message alert fires even while the agent is on Overview.
  useEffect(() => {
    if (!authReady) return
    fetchSessions()
    const iv = setInterval(whenVisible(fetchSessions), 13000)
    return () => clearInterval(iv)
  }, [authReady, fetchSessions, visibleTick])

  // Tasks badge: this member's overdue + due-today count, in Pakistan time.
  // Polled at 60s — far slower than the visitor/conversation polls on purpose.
  // A due-date badge does not need to be second-accurate, and chat_logs has no
  // index on `role`, so this query must stay cheap (CLAUDE.md §6).
  useEffect(() => {
    if (!authReady) return
    // A workspace without tasks has no badge to poll for — and the endpoint
    // would 403 on every tick.
    if (!hasFeature(team, 'tasks')) return
    const pull = () => fetch('/api/tasks/count')
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return
        setTaskBadge(typeof d.count === 'number' ? d.count : 0)
        setTaskBadgeOverdue(typeof d.overdue === 'number' ? d.overdue : 0)
        const nextUnread = typeof d.unreadReplies === 'number' ? d.unreadReplies : 0
        // A customer answering is an event worth hearing. The badge alone meant
        // noticing a small number change in the corner, so a reply sat unseen
        // unless somebody happened to refresh — which is exactly how it was
        // reported. Same chime as a waiting chat, through the same mute switch.
        if (unreadSeeded.current && nextUnread > prevUnreadReplies.current
          && ringFor([countKey('r', nextUnread, Date.now())], workspace === 'packaging' ? playReplyBell : playDashSound)) {
          awayAlert('A customer replied by email',
            `${nextUnread} repl${nextUnread === 1 ? 'y' : 'ies'} waiting on you`, '/inbox')
        }
        prevUnreadReplies.current = nextUnread
        unreadSeeded.current = true
        setUnreadReplies(nextUnread)

        // A customer writing on WhatsApp is the same kind of event as a
        // customer replying by email, and it was the only one that made no
        // sound at all — the message landed on a lead record and nothing in
        // the dashboard moved. Same chime, same mute switch.
        const nextWa = typeof d.waWaiting === 'number' ? d.waWaiting : 0
        if (waSeeded.current && nextWa > prevWaWaiting.current
          && ringFor([countKey('w', nextWa, Date.now())], workspace === 'packaging' ? playReplyBell : playDashSound)) {
          awayAlert('A customer wrote on WhatsApp',
            `${nextWa} conversation${nextWa === 1 ? '' : 's'} waiting on a reply`, '/whatsapp')
        }
        prevWaWaiting.current = nextWa
        waSeeded.current = true
        setWaWaitingCount(nextWa)
      })
      .catch(() => {})
    pull()
    const iv = setInterval(whenVisible(pull), 60000)
    return () => clearInterval(iv)
  }, [authReady, visibleTick, workspace, playReplyBell, playDashSound, ringFor])

  // Load the IP blocklist once for admins, so the "Ban / Unban" state is correct
  // on the conversation panel too (not just the Visitors tab).
  useEffect(() => {
    if (!authReady || userRole !== 'admin') return
    fetch('/api/admin/block').then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.ips) setBlockedIps(d.ips) }).catch(() => {})
  }, [authReady, userRole])

  // Team presence: refresh who's online every 20s while signed in.
  useEffect(() => {
    if (!authReady) return
    const load = () => fetch('/api/admin/presence').then((r) => (r.ok ? r.json() : null)).then((d) => { if (d?.agents) setTeamAgents(d.agents) }).catch(() => {})
    load()
    const iv = setInterval(whenVisible(load), 20000)
    return () => clearInterval(iv)
  }, [authReady, visibleTick])

  const fetchVisitors = useCallback(async () => {
    const data = await fetch('/api/visitor/active').then((r) => r.json()).catch(() => ({ visitors: [] }))
    const incoming: Visitor[] = data.visitors ?? []
    // A failed poll is not "everybody left": for the gated desks it changes
    // nothing, or the next good poll would ring for every visitor on every site.
    if (chimeGated && visitorIdsOf(data) === null) return
    const incomingIds = new Set(incoming.map((v) => v.session_id))
    // Any BRAND-NEW live visitor gets the full loud chime. (The old inline beep
    // created a fresh AudioContext per beep — browsers keep those suspended, so
    // it was usually silent — and its prev.size>0 guard skipped the 0→1 visitor
    // case entirely.) Seeded silently on the first fetch so a dashboard load
    // doesn't alert for visitors already known.
    const arrivals = incoming.filter((v) => !prevVisitorIds.current.has(v.session_id))
    if (visitorsSeeded.current && arrivals.length > 0 && ringFor(arrivals.map((v) => `v:${v.session_id}`), playDashSound)) {
      awayAlert(
        arrivals.length === 1 ? 'Someone is on the site' : `${arrivals.length} visitors are on the site`,
        arrivals[0].site_name || 'A visitor just arrived',
      )
    }
    visitorsSeeded.current = true
    prevVisitorIds.current = incomingIds
    setVisitors(incoming)
  }, [playDashSound, ringFor, chimeGated])

  // Poll on EVERY tab (not just Conversations) so visitor alerts always fire.
  useEffect(() => {
    if (!authReady || ownLeadsOnly) return
    fetchVisitors()
    const iv = setInterval(whenVisible(fetchVisitors), VISITOR_POLL_MS)
    return () => clearInterval(iv)
  }, [authReady, ownLeadsOnly, fetchVisitors, visibleTick])

  // Visitor history: fetched when the Visitors tab opens, refreshed every 30s
  // while it stays open (history is not latency-critical like the live list).
  useEffect(() => {
    if (tab !== 'visitors' || !authReady) return
    // Not available to an own-leads-only member (lib/ownleads.ts); the API
    // refuses it too, so nothing is fetched.
    if (ownLeadsOnly) return
    const load = async () => {
      const range = workspace !== 'sports' && (histFrom || histTo)
        ? `?${new URLSearchParams({ ...(histFrom ? { from: histFrom } : {}), ...(histTo ? { to: histTo } : {}) })}` : ''
      const seq = ++histSeq.current
      const data = await fetch(`/api/admin/visitors-history${range}`).then((r) => r.json()).catch(() => ({ visitors: [] }))
      // A slower answer for the previous date pick must not overwrite this one.
      if (seq !== histSeq.current) return
      setVisitorHistory(data.visitors ?? [])
      setHistWindow(data.window ?? null)
      setBlockedIps(data.blockedIps ?? [])
      setVisitorHistoryLoaded(true)
    }
    load()
    const iv = setInterval(whenVisible(load), 30000)
    return () => clearInterval(iv)
  }, [tab, authReady, ownLeadsOnly, visibleTick, workspace, histFrom, histTo])

  const fetchMessages = useCallback(async (sessionId: string) => {
    const data = await fetch(`/api/admin/messages?sessionId=${sessionId}`).then((r) => r.json()).catch(() => ({ messages: [] }))
    const next: ChatMsg[] = data.messages ?? []
    // Skip the state update (and the transcript re-render + scroll work it
    // triggers) when the 3s poll returns the same messages — the common idle
    // case. Keeps an open chat from re-rendering every 3 seconds for nothing.
    setMessages((prev) => {
      if (prev.length === next.length && (prev.length === 0 ||
        (prev[prev.length - 1].id === next[next.length - 1].id &&
         prev[prev.length - 1].message === next[next.length - 1].message))) return prev
      return next
    })
    setVisitorTyping(data.visitorTyping === true)
  }, [])

  // Keyed on the session ID, NOT the whole selectedSession object: assignment
  // updates replace that object (new identity) every poll, and we must not
  // reload/flash the transcript for those — only for a genuine chat switch.
  const selectedSessionId = selectedSession?.session_id
  useEffect(() => {
    if (!selectedSessionId) return
    // Clear immediately so switching chats shows the NEW one loading, not the
    // previous chat's transcript lingering (which read as "my click did nothing"
    // and made agents click repeatedly).
    setMessages([])
    setMessagesLoading(true)
    fetchMessages(selectedSessionId).finally(() => setMessagesLoading(false))
    const iv = setInterval(whenVisible(() => fetchMessages(selectedSessionId)), 3000)
    return () => clearInterval(iv)
  }, [selectedSessionId, fetchMessages])

  // Catch the open conversation up when the tab comes back. Deliberately a
  // separate effect: the two effects above cannot simply take `visibleTick` as a
  // dependency, because their bodies clear the transcript (setMessages([])) and
  // reset per-conversation UI — the translation toggle, the tag input. Re-running
  // them on every focus would blank the chat and undo the agent's own state,
  // which is precisely the flash their comments warn about.
  useEffect(() => {
    if (!visibleTick || !selectedSessionId) return
    fetchMessages(selectedSessionId)
    fetchVisitorDetail(selectedSessionId, false)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleTick])

  // Record whether the agent is at (or near) the bottom of the message panel,
  // so we know whether it's safe to auto-scroll on the next update.
  const handleMessagesScroll = useCallback(() => {
    const el = messagesScrollRef.current
    if (!el) return
    atBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
  }, [])

  // Auto-scroll the message panel ONLY when (a) the conversation was just opened
  // or (b) a new message arrived while the agent was already at the bottom. If
  // they've scrolled up to read history, their position is preserved across the
  // 3s polling refreshes. We set the panel's own scrollTop (never scrollIntoView)
  // so the page itself never jumps.
  useEffect(() => {
    const el = messagesScrollRef.current
    if (!el || !selectedSession) return
    const lastId = messages.length ? messages[messages.length - 1].id : ''
    const sessionChanged = lastSessionRef.current !== selectedSession.session_id
    const newMessage = lastId !== lastMsgIdRef.current

    if (sessionChanged) {
      // Conversation opened: jump to the latest message and reset bottom state.
      el.scrollTop = el.scrollHeight
      atBottomRef.current = true
    } else if (newMessage && atBottomRef.current) {
      el.scrollTop = el.scrollHeight
    }
    // Otherwise (plain refresh, or new message while scrolled up): leave as-is.

    lastSessionRef.current = selectedSession.session_id
    lastMsgIdRef.current = lastId
  }, [messages, selectedSession])

  // Load the rich visitor detail whenever a conversation is opened. Refreshed on
  // a slow interval so stats/path stay current without competing with messages.
  const fetchVisitorDetail = useCallback(async (sessionId: string, withSpinner: boolean) => {
    if (withSpinner) setDetailLoading(true)
    const data = await fetch(`/api/admin/visitor?sessionId=${encodeURIComponent(sessionId)}`)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (data?.detail) {
      setVisitorDetail(data.detail)
      // Only (re)seed the editable fields on the initial load so we never clobber
      // what the agent is typing/editing during a background refresh.
      if (withSpinner) { setContactForm(data.detail.contact); setTags(data.detail.tags ?? []) }
    }
    if (withSpinner) setDetailLoading(false)
  }, [])

  // Keyed on session ID (not the object) so an assignment update — which
  // replaces selectedSession every poll — doesn't reset the contact/tag fields
  // the agent is editing or re-flash the detail spinner. Only a real switch
  // re-seeds and reloads.
  useEffect(() => {
    if (!selectedSessionId) { setVisitorDetail(null); return }
    setContactSaved(false)
    setTags(selectedSession?.tags ?? []); setTagInput('')
    // Translation is per-conversation and off by default.
    setTranslateOn(false); setTranslateOut(false); setMsgAnalysis({})
    fetchVisitorDetail(selectedSessionId, true)
    const iv = setInterval(whenVisible(() => fetchVisitorDetail(selectedSessionId, false)), 20000)
    return () => clearInterval(iv)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedSessionId, fetchVisitorDetail])

  // (Contact auto-fill from chat is done server-side in /api/admin/visitor, so
  // the saved-contact seed already arrives pre-filled — no client race here.)

  // Detect language + fetch English translation for any visitor text messages we
  // haven't analysed yet (batched, cached by id). Runs on message updates so new
  // incoming messages get a "Detected" indicator and an on-demand translation.
  useEffect(() => {
    if (!selectedSession) return
    const pending = messages.filter((m) =>
      m.role === 'user' &&
      m.message !== '(session started)' &&
      !parseAttachment(m.message) &&
      !(m.id in msgAnalysis),
    )
    if (pending.length === 0 || analyzingRef.current) return
    analyzingRef.current = true
    const items = pending.slice(0, 25).map((m) => ({ id: m.id, text: m.message }))
    fetch('/api/admin/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'incoming', sessionId: selectedSession.session_id, items }),
    })
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((data) => {
        if (data?.results) {
          setMsgAnalysis((prev) => {
            const next = { ...prev }
            for (const r of data.results) next[r.id] = { langName: r.langName, isEnglish: r.isEnglish, english: r.english }
            return next
          })
        }
      })
      .finally(() => { analyzingRef.current = false })
  }, [messages, selectedSession, msgAnalysis])

  // The visitor's current language for outgoing replies: the most recent
  // non-English visitor message's detected language, if any.
  const visitorLang = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const a = msgAnalysis[messages[i].id]
      if (messages[i].role === 'user' && a && !a.isEnglish && a.langName) return a.langName
    }
    return ''
  }, [messages, msgAnalysis])

  async function saveContact() {
    if (!selectedSession || savingContact) return
    setSavingContact(true); setContactSaved(false)
    const res = await fetch('/api/admin/visitor', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: selectedSession.session_id, ...contactForm }),
    })
    setSavingContact(false)
    if (res.ok) {
      setContactSaved(true)
      setVisitorDetail((d) => (d ? { ...d, contact: { ...contactForm } } : d))
      setTimeout(() => setContactSaved(false), 2500)
    }
  }

  // Counts this conversation as a lead with no contact info attached — the
  // point is the count, not data entry, so it deliberately doesn't read the
  // Contact form above (that's saved separately via "Save contact").
  // Idempotent server-side: a second click reports alreadyMarked rather than
  // double-counting.
  async function markAsLead() {
    if (!selectedSession || markingLead) return
    setMarkingLead(true); setMarkLeadError(''); setLeadMarked(null)
    const res = await fetch('/api/admin/mark-lead', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: selectedSession.session_id }),
    })
    setMarkingLead(false)
    if (res.ok) {
      const data = await res.json().catch(() => null)
      setLeadMarked(data?.alreadyMarked ? 'already' : 'new')
      setTimeout(() => setLeadMarked(null), 3000)
      // Reflect it immediately in the list so the "lead" filter/chip agrees
      // without waiting for a refetch.
      setTags((prev) => prev.some((t) => t.toLowerCase() === 'lead') ? prev : [...prev, 'lead'])
      setSessions((prev) => prev.map((s) => s.session_id === selectedSession.session_id
        ? { ...s, lead: s.lead ?? { name: null, email: null }, tags: (s.tags ?? []).some((t) => t.toLowerCase() === 'lead') ? s.tags : [...(s.tags ?? []), 'lead'] }
        : s))
    } else {
      const data = await res.json().catch(() => null)
      setMarkLeadError(data?.error || 'Failed to mark as lead.')
    }
  }

  // Persist the full tag set for the open conversation, and reflect it on the
  // session in the list so the tag filter/chips stay in sync without a refetch.
  async function persistTags(next: string[]) {
    if (!selectedSession) return
    setTags(next)
    setVisitorDetail((d) => (d ? { ...d, tags: next } : d))
    setSessions((prev) => prev.map((s) => s.session_id === selectedSession.session_id ? { ...s, tags: next } : s))
    await fetch('/api/admin/visitor', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: selectedSession.session_id, tags: next }),
    }).catch(() => {})
  }

  function addTag(raw: string) {
    const tag = raw.replace(/\s+/g, ' ').trim().slice(0, 40)
    if (!tag) return
    if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) { setTagInput(''); return }
    persistTags([...tags, tag])
    setTagInput('')
  }

  function removeTag(tag: string) {
    persistTags(tags.filter((t) => t !== tag))
  }

  async function sendReply() {
    if (!selectedSession || !replyText.trim() || sending) return
    setSending(true)
    let outgoing = replyText.trim()
    // Optionally translate the agent's English reply into the visitor's language
    // so they read it natively. Falls back to the original on any failure.
    if (translateOut && visitorLang) {
      const t = await fetch('/api/admin/translate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'outgoing', sessionId: selectedSession.session_id, text: outgoing, targetLang: visitorLang }),
      }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
      if (t?.translation) outgoing = t.translation
    }
    const resp = await fetch('/api/admin/reply', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: selectedSession.session_id, siteId: selectedSession.site_id, message: outgoing }),
    })
    const res = await resp.json().catch(() => null)
    // Locked by another agent (race): don't send. Reflect the real owner so the
    // box locks, and tell the agent to take over.
    if (resp.status === 409) {
      if (res?.assignedTo) applyAssignment(selectedSession.session_id, res.assignedTo)
      setUploadError(`${agentShort(res?.assignedTo)} took this chat — take over to reply.`)
      setSending(false)
      return
    }
    // Replying auto-claims an unassigned chat (server returns the assignee).
    if (res?.assignedTo) applyAssignment(selectedSession.session_id, res.assignedTo)
    setReplyText('')
    await fetchMessages(selectedSession.session_id)
    setSending(false)
  }

  // Reflect a new assignee across both the list and the open conversation, so
  // every card and the header update instantly without waiting for the poll.
  const applyAssignment = useCallback((sessionId: string, email: string | null) => {
    setSessions((prev) => prev.map((s) => s.session_id === sessionId ? { ...s, assignedTo: email } : s))
    setSelectedSession((s) => s && s.session_id === sessionId ? { ...s, assignedTo: email } : s)
  }, [])

  // "Assign to me" / "Release" from the conversation header.
  async function claimSession(claim: boolean) {
    if (!selectedSession || claimingSession) return
    setClaimingSession(true)
    const optimistic = claim ? userEmail : null
    applyAssignment(selectedSession.session_id, optimistic)
    const res = await fetch('/api/admin/assign', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: selectedSession.session_id, siteId: selectedSession.site_id, action: claim ? 'claim' : 'release' }),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    // Reconcile with the server's authoritative answer (e.g. a release that was
    // refused because someone else holds the chat).
    if (res) applyAssignment(selectedSession.session_id, res.assignedTo ?? null)
    setClaimingSession(false)
  }

  // Close a chat tab: release (unassign) that specific session so it leaves this
  // agent's tab bar and returns to the unassigned pool. If it's the open chat,
  // deselect it too. Works on any session, not just the selected one.
  async function closeChatTab(sessionId: string, siteId: string) {
    applyAssignment(sessionId, null) // optimistic
    if (selectedSession?.session_id === sessionId) setSelectedSession(null)
    const res = await fetch('/api/admin/assign', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, siteId, action: 'release' }),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (res) applyAssignment(sessionId, res.assignedTo ?? null)
  }

  // Auto-pick-up: opening a chat that nobody holds assigns it to you, so the
  // moment you start reading it every other agent sees it's being handled.
  // Claim (lock) an unassigned chat the moment this agent ENGAGES with it (starts
  // typing / sends). Merely opening a chat does NOT claim it, so other agents can
  // still view it. Never steals an already-assigned chat — the server's
  // onlyIfFree guard keeps ownership put, and we reconcile to what it reports.
  const claimIfFree = useCallback(async (session: Session) => {
    if (session.assignedTo) return // already owned (by anyone) — leave it
    applyAssignment(session.session_id, userEmail) // optimistic "You" (also guards repeat keystrokes)
    const res = await fetch('/api/admin/assign', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: session.session_id, siteId: session.site_id, action: 'claim', onlyIfFree: true }),
    }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    if (res) applyAssignment(session.session_id, res.assignedTo ?? null)
  }, [applyAssignment, userEmail])

  // Agent sends a file to the visitor. Uploads via the same endpoint as the
  // widget (authenticated here), which saves it as an 'admin' message and flips
  // the conversation to human mode — so we mirror that locally too.
  async function uploadReplyFile(file: File) {
    if (!selectedSession || uploadingFile) return
    setUploadError('')
    if (file.size > 10 * 1024 * 1024) { setUploadError('File too large (max 10MB)'); return }
    setUploadingFile(true)
    const fd = new FormData()
    fd.append('file', file)
    fd.append('siteId', selectedSession.site_id)
    fd.append('sessionId', selectedSession.session_id)
    const res = await fetch('/api/upload', { method: 'POST', body: fd })
      .then((r) => r.json().then((d) => ({ ok: r.ok, status: r.status, d }))).catch(() => ({ ok: false, status: 0, d: null }))
    setUploadingFile(false)
    if (res.status === 409) { // locked by another agent
      if (res.d?.assignedTo) applyAssignment(selectedSession.session_id, res.d.assignedTo)
      setUploadError(`${agentShort(res.d?.assignedTo)} is handling this chat — take over to send.`)
      return
    }
    if (!res.ok) { setUploadError(res.d?.error || 'Upload failed'); return }
    setSelectedSession((s) => s ? { ...s, mode: 'human' } : s)
    setSessions((prev) => prev.map((s) => s.session_id === selectedSession.session_id ? { ...s, mode: 'human' } : s))
    await fetchMessages(selectedSession.session_id)
  }

  async function openVisitorSession(visitor: Visitor) {
    // Prefer the already-loaded session (carries real mode/assignedTo/lead) so
    // the header reflects the true assignment instead of a blank synthetic one.
    const existing = sessions.find((s) => s.session_id === visitor.session_id)
    const session: Session = existing ?? {
      session_id: visitor.session_id, site_id: visitor.site_id,
      site_name: visitor.site_name, preview: visitor.page_url ?? '',
      last_at: visitor.last_seen, message_count: 0, mode: 'bot', lead: null,
    }
    setSelectedSession(session)
    if (!existing) setSessions((prev) => [session, ...prev])
  }

  // Open a specific conversation by sessionId: prefer the already-loaded session
  // (full data), otherwise synthesise a minimal one so the chat + visitor-detail
  // panel can load, then switch to the Conversations tab.
  function openConversationBySession(opts: { sessionId: string; siteId: string; siteName?: string; preview?: string; lastAt?: string }) {
    const existing = sessions.find((s) => s.session_id === opts.sessionId)
    const session: Session = existing ?? {
      session_id: opts.sessionId, site_id: opts.siteId,
      site_name: opts.siteName ?? sites.find((s) => s.site_id === opts.siteId)?.name ?? opts.siteId,
      preview: opts.preview ?? '', last_at: opts.lastAt ?? new Date().toISOString(),
      message_count: 0, mode: 'bot', lead: null,
    }
    if (!existing) setSessions((prev) => [session, ...prev])
    setSelectedSession(session)
    setTab('conversations')
  }
  // Keep the popstate handler pointed at the latest closure (it's bound once).
  openBySessionRef.current = openConversationBySession

  // Real link target for a conversation — lets rows be middle/right-clicked
  // into a new tab, and gives pushState a canonical URL shape.
  const conversationHref = (sessionId: string, siteId: string) =>
    `/?tab=conversations&session=${encodeURIComponent(sessionId)}&site=${encodeURIComponent(siteId)}`

  // ── CRM record page (app/leads/[id]) ───────────────────────────────────────
  // Relative on purpose: the dashboard may later be served from a second
  // domain alias, and every link has to keep working under that origin.
  const leadRecordHref = (recordId: string) => `/leads/${encodeURIComponent(recordId)}`
  // Opening a lead is a REAL browser navigation, not a client-side route swap.
  // router.push() only moves the URL and then asks the current bundle to render
  // the new segment — so if this tab is running an older build (a dashboard left
  // open across a deploy) or an extension has mutated the DOM out from under
  // React, the URL changes and nothing else happens, with no error anywhere.
  // A full navigation cannot fail silently: the browser either lands on the
  // record or shows its own error. The record page is a separate heavy route,
  // so there is nothing to gain from a soft transition here anyway.
  const openLeadRecord = (recordId: string) => { window.location.assign(leadRecordHref(recordId)) }
  // Nav links keep the soft transition — Pipeline and Tasks are lighter routes
  // and router.push() is measurably quicker — but they get the same guarantee
  // as openLeadRecord: a link must never silently do nothing. If the URL has
  // not moved shortly after the push, the soft navigation did not happen (the
  // stale-bundle failure above) and we fall back to a full load, which cannot
  // fail quietly. The check is deliberately late and only fires while we are
  // still on the dashboard, so a merely slow RSC fetch is never double-handled.
  // A successful client-side navigation to /pipeline or /tasks unmounts this
  // component, so a timer that fires while it is still mounted means the push
  // silently failed. That happens on a stale bundle after a deploy: the route
  // chunk 404s, the transition never commits, and the URL has already changed
  // — which is exactly why the old `pathname === '/'` guard could not catch
  // it. The effect body must re-set true for StrictMode's mount-unmount-mount.
  const dashMounted = useRef(true)
  useEffect(() => {
    dashMounted.current = true
    return () => { dashMounted.current = false }
  }, [])
  const navigateTo = (href: string) => {
    router.push(href)
    window.setTimeout(() => {
      if (dashMounted.current) window.location.assign(href)
    }, 1500)
  }
  // A record is keyed by the conversation id where there is one; leads that
  // arrived by email use the same synthetic `quote-<leadId>` id the Billing
  // tab already gives them.
  const leadRecordId = (lead: Lead) => lead.session_id || `quote-${lead.id}`

  // What to put in the Name column when there is no name.
  //
  // A bare "-" reads as a broken row, and it was the first thing an agent asked
  // about. Some leads genuinely have no name anywhere — a voicemail from a
  // caller who did not give one, an imported thread where nobody was ever
  // addressed by name — so the honest answer is to show the identifier we DO
  // have, marked as a stand-in rather than dressed up as a real name.
  const displayName = (lead: { name?: string | null; email?: string | null; phone?: string | null }) => {
    const name = (lead.name ?? '').trim()
    if (name) return { text: name, real: true }
    const email = (lead.email ?? '').trim()
    if (email) return { text: email.split('@')[0], real: false }
    const phone = (lead.phone ?? '').trim()
    if (phone) return { text: phone, real: false }
    return { text: 'No name on file', real: false }
  }

  // Block / unblock a visitor IP (admin only); optimistic UI update.
  async function toggleIpBlock(ip: string, block: boolean) {
    setBlockedIps((prev) => block ? Array.from(new Set([...prev, ip])).sort() : prev.filter((x) => x !== ip))
    setVisitorHistory((prev) => prev.map((v) => v.ip === ip ? { ...v, ip_blocked: block } : v))
    await fetch('/api/admin/block', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ip, block }),
    }).catch(() => {})
  }

  function openConversation(lead: BillingLead) {
    openConversationBySession({ sessionId: lead.session_id, siteId: lead.site_id, siteName: lead.site_name, preview: lead.email ?? 'Marked as lead', lastAt: lead.captured_at })
  }

  // Recent-Leads row → open the matched conversation (server resolves session_id
  // by email). If no conversation could be matched, just go to the Conversations
  // tab so the agent can find it manually.
  function openLeadConversation(lead: Lead) {
    if (lead.session_id) {
      openConversationBySession({ sessionId: lead.session_id, siteId: lead.site_id, preview: lead.email ?? '', lastAt: lead.created_at })
    } else {
      setTab('conversations')
    }
  }

  // Set a lead's pipeline status: optimistic update, then persist.
  async function setLeadStatus(lead: BillingLead, status: LeadStatus) {
    setBilling((prev) => {
      if (!prev) return prev
      const leads = prev.leads.map((l) => l.session_id === lead.session_id ? { ...l, status } : l)
      const byStatus: Record<string, number> = {}
      for (const l of leads) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1
      return { ...prev, leads, byStatus }
    })
    await fetch('/api/admin/lead-status', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: lead.session_id, siteId: lead.site_id, status }),
    }).catch(() => {})
  }

  // Remove a quote lead (e.g. a bot-spam form submission that slipped
  // through) straight from the Billing tab — admin-only, gated both here
  // (button only renders for userRole === 'admin') and on the server.
  async function deleteQuoteLead(sessionId: string) {
    const id = sessionId.replace(/^quote-/, '')
    setDeletingQuoteId(sessionId)
    await fetch('/api/admin/delete-lead', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    setBilling((prev) => {
      if (!prev) return prev
      const leads = prev.leads.filter((l) => l.session_id !== sessionId)
      const byStatus: Record<string, number> = {}
      for (const l of leads) byStatus[l.status] = (byStatus[l.status] ?? 0) + 1
      return { ...prev, leads, total: leads.length, byStatus }
    })
    setConfirmQuoteDeleteId(null); setDeletingQuoteId(null)
  }

  // Export the current billing list as CSV for the client invoice.
  function downloadBillingCsv() {
    if (!billing) return
    const esc = (v: string | null) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const header = ['Type', 'Email', 'Name', 'Phone', 'Site', 'Status', 'Agent', 'Country', 'Origin', 'Date Captured']
    const rows = billing.leads.map((l) => [
      esc(l.source === 'quote' ? 'Custom Quote' : l.source === 'checkout' ? 'Checkout' : 'Chat'), esc(l.email ?? (l.manual ? 'Marked as lead (no contact info)' : '')), esc(l.name), esc(l.phone), esc(l.site_name),
      esc(l.status), esc(l.agent), esc(l.country), esc(cleanReferrer(l.referrer)),
      esc(new Date(l.captured_at).toISOString()),
    ].join(','))
    const csv = [header.join(','), ...rows].join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `leads-${billingMonth}.csv`
    document.body.appendChild(a); a.click(); a.remove()
    URL.revokeObjectURL(url)
  }

  async function toggleMode() {
    if (!selectedSession || togglingMode) return
    setTogglingMode(true)
    const newMode = selectedSession.mode === 'bot' ? 'human' : 'bot'
    await fetch('/api/admin/mode', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId: selectedSession.session_id, mode: newMode }),
    })
    setSelectedSession({ ...selectedSession, mode: newMode })
    setSessions((prev) => prev.map((s) => s.session_id === selectedSession.session_id ? { ...s, mode: newMode } : s))
    setTogglingMode(false)
  }

  async function deleteLead(id: string) {
    setDeletingLead(true)
    await fetch('/api/admin/delete-lead', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
    setLeads((prev) => prev.filter((l) => l.id !== id))
    setConfirmLeadDeleteId(null); setDeletingLead(false)
  }

  function startEditLead(lead: Lead) {
    setEditingLeadId(lead.id)
    setEditForm({ name: lead.name ?? '', email: lead.email ?? '', phone: lead.phone ?? '', message: cleanLeadMessage(lead.message) })
  }

  // Move a lead to a stage, from the checkbox or the dropdown.
  //
  // Optimistic: the row changes immediately and rolls back if the write fails,
  // because a checkbox that waits a second before ticking gets clicked twice.
  // It posts to the SAME endpoint the pipeline board drags onto, so a stage set
  // here and a stage set there are one act with one audit trail.
  async function setLeadPriority(lead: Lead, priority: LeadPriority | null) {
    const previous = lead.priority ?? null
    if (previous === priority) return
    setLeads((prev) => prev.map((l) => l.id === lead.id ? { ...l, priority: priority ?? undefined } : l))
    const res = await fetch(`/api/leads/${encodeURIComponent(leadRecordId(lead))}/priority`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priority }),
    }).catch(() => null)
    if (!res?.ok) setLeads((prev) => prev.map((l) => l.id === lead.id ? { ...l, priority: previous ?? undefined } : l))
  }

  async function setLeadStage(lead: Lead, stage: CrmStage, lost?: { reason: LostReason; note: string }) {
    const previous = lead.stage ?? 'new'
    if (previous === stage) return
    if (stage === 'lost' && hasFeature(team, 'lost')) {
      // The select is bound to lead.stage, so it stays put until a reason is
      // picked; the move waits for the server so a refusal shows in the dialog.
      if (!lost) { setLostAskLead({ id: lead.id, busy: false, err: '' }); return }
      setLostAskLead({ id: lead.id, busy: true, err: '' })
      const res = await fetch(`/api/leads/${encodeURIComponent(leadRecordId(lead))}/stage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage, previous, lostReason: lost.reason, lostNote: lost.note }),
      }).catch(() => null)
      if (!res?.ok) {
        const j = await res?.json().catch(() => ({}))
        setLostAskLead({ id: lead.id, busy: false, err: j?.error || 'Could not move it to Lost' })
        return
      }
      setLostAskLead(null)
      setLeads((prev) => prev.map((l) => l.id === lead.id ? { ...l, stage } : l))
      return
    }
    setStagingLeadId(lead.id)
    setLeads((prev) => prev.map((l) => l.id === lead.id ? { ...l, stage } : l))
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(leadRecordId(lead))}/stage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ stage, previous }),
      })
      if (!res.ok) throw new Error(String(res.status))
    } catch {
      setLeads((prev) => prev.map((l) => l.id === lead.id ? { ...l, stage: previous } : l))
    } finally {
      setStagingLeadId(null)
    }
  }

  async function saveEditLead(id: string) {
    setSavingEdit(true)
    await fetch('/api/admin/edit-lead', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, ...editForm }) })
    setLeads((prev) => prev.map((l) => l.id === id ? { ...l, name: editForm.name || null, email: editForm.email || null, phone: editForm.phone || null, message: editForm.message || null } : l))
    setEditingLeadId(null); setSavingEdit(false)
  }

  async function deleteSession(sessionId: string) {
    setDeleting(true)
    await fetch('/api/admin/delete-session', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionIds: [sessionId] }) })
    setSessions(prev => prev.filter(s => s.session_id !== sessionId))
    if (selectedSession?.session_id === sessionId) setSelectedSession(null)
    setConfirmDeleteId(null); setDeleting(false)
  }

  async function deleteBulk() {
    const ids = Array.from(selectedSessions)
    setDeleting(true)
    await fetch('/api/admin/delete-session', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionIds: ids }) })
    setSessions(prev => prev.filter(s => !ids.includes(s.session_id)))
    if (selectedSession && ids.includes(selectedSession.session_id)) setSelectedSession(null)
    setSelectedSessions(new Set()); setConfirmBulkDelete(false); setDeleting(false)
  }

  // ── Workspace/role filtering ───────────────────────────────────────────────
  // The API already scopes data to the member's sites (workspace + role); this
  // client-side filter against the cookie's site list is a redundant guard.
  const visibleSiteIds = new Set(userSites)
  const inScope = (id: string) => visibleSiteIds.has(id)
  const roleSites = sites.filter((s) => inScope(s.site_id))
  const roleLeads = leads.filter((l) => inScope(l.site_id))
  // Overview's summary tiles use summaryLeads (chat_logs + quote leads, same
  // as Billing) instead of the raw `leads` table — that table missed chat
  // leads the bot never separately "qualified" into it. This is the RAW
  // total (no cross-channel dedup), matching Billing's own "Total leads this
  // period" tile — a customer who shows up in both chat and quote is still
  // two rows here, same as it is in Billing's total. The deduped "one
  // customer, bill once" number lives only on the Billing tab's dedicated
  // "Billable Leads" card, not here.
  const overviewSummaryLeads = summaryLeads.filter((l) => inScope(l.site_id))
  const roleSessions = sessions.filter((s) => inScope(s.site_id))
  // Assignee email per session, from the polled conversations. Lets the live-
  // visitor cards (whose data comes from a separate presence feed) show who has
  // picked up a chat, keyed by the shared session_id.
  const assignmentBySession: Record<string, string> = {}
  for (const s of sessions) if (s.assignedTo) assignmentBySession[s.session_id] = s.assignedTo
  // Only count a visitor as "live" if their session is recent. A multi-hour
  // on-site time means a stale/carried-over session (e.g. an old open tab still
  // pinging) — never show those as live, mirroring the server cap.
  const roleVisitors = visitors.filter((v) => {
    if (!inScope(v.site_id)) return false
    const created = asUtcIso(v.created_at)
    if (created && Date.now() - new Date(created).getTime() > LIVE_MAX_ON_SITE_MS) return false
    return true
  }).sort((a, b) => {
    // STABLE order by first-seen (created_at), tie-broken by session_id. A
    // visitor's created_at never changes, so cards keep a fixed position instead
    // of jumping every poll (the server orders by last_seen, which shuffles as
    // visitors ping). This is what makes a card clickable without it moving out
    // from under the cursor mid-click.
    const ca = asUtcIso(a.created_at) ?? a.created_at ?? ''
    const cb = asUtcIso(b.created_at) ?? b.created_at ?? ''
    if (ca !== cb) return ca < cb ? -1 : 1
    return a.session_id < b.session_id ? -1 : 1
  })
  // Show the Billing tab only when the member can access a lead-tracked site.
  const hasTrackedSite = userSites.some((id) => LEAD_TRACKED_SITES.includes(id))
  // The CRM surfaces are per-workspace (WORKSPACE_FEATURES in lib/workspaces.ts).
  // Hiding them here is the courtesy half; their API routes refuse independently.
  const canRecords = hasFeature(team, 'records')
  const canPipeline = hasFeature(team, 'pipeline')
  const canTasks = hasFeature(team, 'tasks')
  const canEmail = hasFeature(team, 'email')
  const canWhatsApp = hasFeature(team, 'telephony')
  const canReports = hasFeature(team, 'reports')
  const canFollowups = hasFeature(team, 'quotebot')
  // The sales ledger is an owner's page like Billing: admins only, and the
  // API refuses everyone else regardless.
  const canSales = hasFeature(team, 'sales') && userRole === 'admin'
  const canJobs = hasFeature(team, 'jobs')
  // Costing (lib/costing.ts): packaging admins and the costing person.
  const canCosting = canUseCosting({ role: userRole, workspace: team, email: userEmail })
  const canOpportunities = hasFeature(team, 'opportunities') && !ownLeadsOnly
  // Lost leads to win back (packaging only). Own-leads-only members get it
  // too — /api/lost narrows them to their own Lost leads.
  const canLost = hasFeature(team, 'lost')
  // Missed calls (packaging + ZeeDesk; never sports, which has 'calls' too).
  const canMissedCalls = missedCallsApply(team)
  const showFirstResponse = hasFeature(team, 'quotebot')
  // Header dropdown groups (owner, 18 Dec 2026, like WizPack's "More"):
  // packaging and ZeeDesk only. Sports keeps its flat bar unchanged. The
  // entries with a live count (Chats, Visitors, Inbox, WhatsApp, Tasks) stay
  // on the bar itself so no count is ever hidden inside a menu.
  const groupedNav = workspace !== 'sports'
  const plainRoute = (href: string) => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault(); navigateTo(href)
  }
  const plainTab = (t: 'billing' | 'performance') => (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault(); setTab(t)
  }
  const navGroups: { label: string; title: string; items: NavGroupItem[] }[] = [
    { label: 'More', title: 'Opportunities, calls, lost leads, jobs and costing', items: [
      ...(canOpportunities ? [{ href: '/opportunities', label: 'Opportunities', title: 'Deals that can close, invoices due, customers waiting', onPlainClick: plainRoute('/opportunities') }] : []),
      ...(canMissedCalls ? [{ href: '/calls', label: 'Calls', title: 'Missed calls and whether anyone called back, and the calls you dialled', onPlainClick: plainRoute('/calls') }] : []),
      ...(canLost ? [{ href: '/lost', label: 'Lost', title: 'Lost inquiries to win back', onPlainClick: plainRoute('/lost') }] : []),
      ...(canJobs ? [{ href: '/jobs', label: 'Jobs', title: 'Estimates, designs and production', onPlainClick: plainRoute('/jobs') }] : []),
      ...(canCosting ? [{ href: '/costing', label: 'Costing', title: 'Production cost of each order', onPlainClick: plainRoute('/costing') }] : []),
    ] },
    { label: 'Reports', title: 'Reports, billing, sales and growth', items: [
      ...(userRole === 'admin' ? [{ href: '/?tab=performance', label: 'Reports', active: tab === 'performance', onPlainClick: plainTab('performance') }] : []),
      ...(hasTrackedSite && userRole === 'admin' ? [{ href: '/?tab=billing', label: 'Billing', active: tab === 'billing', onPlainClick: plainTab('billing') }] : []),
      ...(canSales ? [{ href: '/sales', label: 'Sales', onPlainClick: plainRoute('/sales') }] : []),
      ...(canSeeGrowth({ role: userRole, workspace, email: userEmail }) ? [{ href: '/growth', label: 'Growth', title: 'Monthly sales target and what moves it', onPlainClick: plainRoute('/growth') }] : []),
    ] },
  ]
  // The product is a chat inbox, a pipeline, tasks and email now, so the old
  // "Chat Widget" undersold it. Confirmed with the user before changing.
  // The product's name. Do not change it without asking — it was renamed to
  // "ZeeOps Desk" in a5f0f8c on the strength of a confirmation the user says
  // they never gave, and restored here.
  // The name in the header. Sports says so; packaging keeps the name its team
  // has been looking at all along, because renaming a dashboard under people
  // mid-work is a change nobody asked for. Between this, the green accent and
  // the favicon, which dashboard you are in is answerable at a glance — which
  // was the whole complaint: both were blue and both said the same thing.
  const dashTitle = isZeeDesk ? 'ZeeDesk' : brand === 'sports' ? 'ZeeOps Sports' : 'ZeeOps Chat Widget'
  const accentColor = isZeeDesk ? '#1f73b7' : brand === 'sports' ? '#16a34a' : '#2563eb'

  // Effective bot state for the open conversation. The packaging schedule can put
  // the bot OFF even when the conversation's stored mode is still 'bot', so the
  // header/reply UI must reflect that the bot won't actually reply right now —
  // matching /api/chat. Sports is never schedule-gated. (Recomputed each render,
  // which happens on every poll, so it flips within seconds of a window boundary.)
  const scheduledBotOff = !!selectedSession && isBotOffBySchedule(selectedSession.site_id)
  // Same question for the whole workspace, with no conversation open: what the
  // header chip reports. The kill switch is on for packaging now, so the chip
  // read "Bot on" all week while the schedule kept it silent Mon–Fri.
  const botOffNow = botGlobalOff || isBotOffByScheduleForWorkspace(workspace)
  const botEffectivelyActive = !botGlobalOff && !!selectedSession && selectedSession.mode === 'bot' && !scheduledBotOff
  // Hard lock: this chat belongs to ANOTHER agent — this agent may view it but
  // not message (reply + file are blocked) until they "Take over" or the owner
  // releases it. Enforced on the server too (reply/upload return 409).
  const lockedByOther = !!selectedSession?.assignedTo && selectedSession.assignedTo !== userEmail

  // ── Stats derived ──────────────────────────────────────────────────────────
  // Every timestamp in this app is DISPLAYED in Pakistan time (formatDateTime),
  // but a plain `new Date().toISOString().split('T')[0]` for "today" is a UTC
  // calendar date — PKT is 5h ahead, so anything captured before ~5am PKT is
  // still "yesterday" in UTC. That mismatch made a lead showing "Jul 17, 12:21
  // AM" on screen silently drop out of "Today's Leads" (found via a real
  // report: 6 leads visibly dated Jul 17, only 2 counted as "today"). Bucket
  // by PKT day everywhere here, matching the Performance tab's own PKT_DAY_MS
  // approach, so "today" means the same thing as what's on screen.
  //
  // asUtcIso is essential here, not optional: several of these timestamps
  // come straight from a Postgres "timestamp without time zone" column (no
  // trailing Z), which `new Date(...)` parses as the BROWSER's OWN local
  // time, not UTC. On a browser already set to PKT that silently double-
  // applies the +5h shift below, landing one day early for anything after
  // ~7pm PKT — a second, compounding bug found the same way as the first.
  const PKT_OFFSET_MS = 5 * 60 * 60 * 1000
  const pktDateStr = (iso: string | null | undefined) => {
    const utc = asUtcIso(iso)
    return utc ? new Date(new Date(utc).getTime() + PKT_OFFSET_MS).toISOString().slice(0, 10) : ''
  }
  const nowPkt = new Date(Date.now() + PKT_OFFSET_MS)
  const todayStr = nowPkt.toISOString().slice(0, 10)
  const yesterdayPktDate = new Date(nowPkt); yesterdayPktDate.setUTCDate(yesterdayPktDate.getUTCDate() - 1)
  const yesterdayStr = yesterdayPktDate.toISOString().slice(0, 10)
  const dowPkt = nowPkt.getUTCDay()
  const startOfWeekPktDate = new Date(nowPkt); startOfWeekPktDate.setUTCDate(startOfWeekPktDate.getUTCDate() - (dowPkt === 0 ? 6 : dowPkt - 1))
  const startOfWeekStr = startOfWeekPktDate.toISOString().slice(0, 10)
  const startOfMonthStr = `${nowPkt.getUTCFullYear()}-${String(nowPkt.getUTCMonth() + 1).padStart(2, '0')}-01`
  // ONE definition of "is this lead in that date range", used by the tiles and
  // by the table they filter.
  //
  // It has to be one, because Today's Leads and This Week are CLICKABLE: the
  // number is a promise about what the table will show. They used to be
  // counted from a different list entirely — the billing summary, which is
  // deduped by site+email, drops checkout rows and dates by `captured_at` —
  // while the table filtered the raw leads list by `created_at`. So the tile
  // said one number, the click produced a different set of rows, and the
  // filter looked broken when it was working exactly as written.
  const inDateRange = (iso: string | null | undefined, range: typeof overviewLeadDate): boolean => {
    if (range === 'all') return true
    if (!iso) return false
    const day = pktDateStr(iso)
    if (range === 'today') return day === todayStr
    if (range === 'yesterday') return day === yesterdayStr
    if (range === 'week') return day >= startOfWeekStr
    if (range === 'month') return day >= startOfMonthStr
    if (range === 'custom') {
      // Both bounds inclusive, and either may be left blank. Comparing the
      // yyyy-mm-dd strings directly is safe and keeps this on the same PKT
      // calendar day as everything else on the tab.
      if (overviewLeadFrom && day < overviewLeadFrom) return false
      if (overviewLeadTo && day > overviewLeadTo) return false
      return true
    }
    return true
  }
  // Counted off the same rows the table shows, minus the ones marked "not a
  // lead" — which the table hides by default, so counting them would promise
  // rows that never appear.
  const countedLeads = roleLeads.filter((l) => !l.notALead)
  const todayLeads = countedLeads.filter((l) => inDateRange(l.created_at, 'today')).length
  const thisWeekLeads = countedLeads.filter((l) => inDateRange(l.created_at, 'week')).length
  // Site cards: All time / Monthly / Daily (packaging + ZeeDesk, 18 Dec 2026,
  // from WizPack). It IS the table's date filter (a one-day or one-month custom
  // range), so the cards and the rows below always agree. Sports keeps its
  // all-time cards unchanged.
  const sitesPeriodOn = workspace !== 'sports'
  const sitesDay = overviewLeadDate === 'today' ? todayStr
    : overviewLeadDate === 'yesterday' ? yesterdayStr
    : (overviewLeadDate === 'custom' && overviewLeadFrom && overviewLeadFrom === overviewLeadTo) ? overviewLeadFrom : ''
  const sitesMonth = overviewLeadDate === 'month' ? todayStr.slice(0, 7)
    : (overviewLeadDate === 'custom' && /^\d{4}-\d{2}-01$/.test(overviewLeadFrom) && overviewLeadTo === monthEnd(overviewLeadFrom.slice(0, 7))) ? overviewLeadFrom.slice(0, 7) : ''
  const pickSitesPeriod = (view: PeriodView, key: string) => {
    const r = periodRange(view, key)
    if (!r) setOverviewLeadDate('all')
    else { setOverviewLeadDate('custom'); setOverviewLeadFrom(r.from); setOverviewLeadTo(r.to) }
    setOverviewLeadPage(0)
  }
  const sitesView: PeriodView | 'other' = sitesDay ? 'day' : sitesMonth ? 'month' : overviewLeadDate === 'all' ? 'all' : 'other'
  const sitesPeriodLeads = !sitesPeriodOn ? countedLeads
    : sitesView === 'other' ? countedLeads.filter((l) => inDateRange(l.created_at, overviewLeadDate))
    : sitesView === 'all' ? countedLeads
    : countedLeads.filter((l) => inPeriod(pktDateStr(l.created_at), sitesView, sitesDay || sitesMonth))
  const sitesPeriodLabel = sitesView === 'other' ? 'the chosen dates' : periodLabel(sitesView, sitesDay || sitesMonth)

  // Recent Leads table: site chip (from "Leads by Site") + date range, combined.
  // A "Missed — reply now" lead stays in whatever date range is picked: its
  // created_at is the day the customer wrote, often days back.
  const dateFilteredLeads = roleLeads.filter((l) => !!l.missed || inDateRange(l.created_at, overviewLeadDate))
  const siteFilteredLeads = overviewLeadSite ? dateFilteredLeads.filter((l) => l.site_id === overviewLeadSite) : dateFilteredLeads
  // Leads somebody marked "not a lead" are hidden by default — that is the
  // point of marking them — but reachable, because a wrong call has to be
  // undoable by the person who made it and not only by whoever kept the URL.
  const overviewFilteredLeads = overviewLeadType === 'excluded'
    ? siteFilteredLeads.filter((l) => l.notALead)
    : overviewLeadType === 'all'
      ? siteFilteredLeads.filter((l) => !l.notALead)
      : siteFilteredLeads.filter((l) => !l.notALead && leadSource(l.message) === overviewLeadType)
  // Missed leads first (lib/missedleadcore.ts), the rest in their usual order.
  const agentFilteredLeads = missedFirst(overviewLeadAgent === ''
    ? overviewFilteredLeads
    : overviewLeadAgent === '__unassigned__'
      ? overviewFilteredLeads.filter((l) => !l.owner)
      : overviewFilteredLeads.filter((l) => (l.owner ?? '').toLowerCase() === overviewLeadAgent))
  const overviewLeadPageCount = Math.max(1, Math.ceil(agentFilteredLeads.length / OVERVIEW_LEADS_PER_PAGE))
  const overviewLeadPageClamped = Math.min(overviewLeadPage, overviewLeadPageCount - 1)
  const overviewLeadsPageRows = agentFilteredLeads.slice(
    overviewLeadPageClamped * OVERVIEW_LEADS_PER_PAGE, (overviewLeadPageClamped + 1) * OVERVIEW_LEADS_PER_PAGE)

  // ── Bar chart: leads per day last 7 days (PKT days, matching todayStr above) ──
  const chartDays = useMemo(() => {
    const base = new Date(Date.now() + PKT_OFFSET_MS)
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base); d.setUTCDate(d.getUTCDate() - (6 - i))
      const key = d.toISOString().slice(0, 10)
      return { key, label: d.toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' }), count: 0 }
    }).map(day => ({ ...day, count: overviewSummaryLeads.filter(l => pktDateStr(l.captured_at) === day.key).length }))
  }, [overviewSummaryLeads])
  const chartMax = Math.max(...chartDays.map(d => d.count), 1)

  // ── Session filters ────────────────────────────────────────────────────────
  const sessionSites = Array.from(new Map(roleSessions.map(s => [s.site_id, s.site_name])).entries())
    .map(([id, name]) => ({ site_id: id, site_name: name }))

  // All distinct tags in scope (workspace-isolated — roleSessions is already
  // filtered to the member's sites), case-insensitively de-duped, for the filter.
  const sessionTags = useMemo(() => {
    const seen = new Map<string, string>()
    for (const s of roleSessions) for (const t of s.tags ?? []) {
      const key = t.toLowerCase()
      if (!seen.has(key)) seen.set(key, t)
    }
    return Array.from(seen.values()).sort((a, b) => a.localeCompare(b))
  }, [roleSessions])

  const filteredSessions = roleSessions.filter(s => {
    if (filterSite && s.site_id !== filterSite) return false
    if (filterStatus === 'bot' && s.mode !== 'bot') return false
    if (filterStatus === 'human' && s.mode !== 'human') return false
    if (filterStatus === 'lead' && !s.lead) return false
    if (filterStatus === 'no-response' && s.last_role !== 'user') return false
    if (filterTag && !(s.tags ?? []).some((t) => t.toLowerCase() === filterTag.toLowerCase())) return false
    if (searchQuery && !s.preview.toLowerCase().includes(searchQuery.toLowerCase())) return false
    return true
  })

  // ── Message date grouping ──────────────────────────────────────────────────
  const visibleMessages = messages.filter(m => m.message !== '(session started)')
  const messageDates = useMemo(() => {
    const seen = new Set<string>()
    return visibleMessages.map(m => {
      const label = msgDateLabel(m.created_at)
      if (seen.has(label)) return { ...m, showDate: false }
      seen.add(label)
      return { ...m, showDate: true, dateLabel: label }
    })
  }, [visibleMessages])

  // ── Render ─────────────────────────────────────────────────────────────────
  if (!authReady) {
    return (
      <div className="min-h-screen bg-gray-100 flex items-center justify-center gap-3 text-gray-500 text-sm">
        <div className="w-4 h-4 border-2 border-gray-300 border-t-gray-300 rounded-full animate-spin" />
        Loading dashboard…
      </div>
    )
  }
  return (
    <div className="min-h-screen bg-gray-100 text-gray-900">

      {/* Sound state, said where it cannot be missed (packaging + ZeeDesk,
          18 Dec 2026). Fixed, so it never moves the header. Muted: new chats,
          visitors and replies make no sound until it is turned back on.
          Blocked: the browser is holding sound back until the page is clicked,
          and the first click plays what was missed once. */}
      {chimeGated && soundHydrated && (!soundOn || soundBlocked) && (
        <button type="button" data-sound-pill={soundOn ? 'blocked' : 'off'}
          onClick={() => { if (!soundOn) toggleSound() }}
          className="print:hidden fixed bottom-4 left-4 z-[60] inline-flex items-center gap-2 rounded-full border border-amber-300 bg-amber-50 px-3.5 py-1.5 text-[12px] font-semibold text-amber-800 shadow-lg hover:bg-amber-100"
          title={soundOn ? 'The browser blocks sound until you click the page' : 'Sound is off: new chats, visitors and customer replies are silent. Click to turn it on.'}
          aria-live="polite">
          {soundOn ? <Bell size={14} strokeWidth={2} aria-hidden /> : <BellOff size={14} strokeWidth={2} aria-hidden />}
          {soundOn ? 'Sound blocked by the browser: click to turn it on' : 'Sound off: turn on'}
        </button>
      )}

      {/* ── Header ────────────────────────────────────────────────────────────
          Three bands, in order of how much authority each carries:

            1. BRAND    — logo and a short label. Identity (email, role) lives in
                          the account menu now; the user knows who they are.
            2. NAV      — the primary control, one segmented group.
            3. CONTROLS — bot state, search, then utilities that recede, then the
                          account menu. Members and Sign out are account-level
                          and belong together behind it, not loose in the bar.

          Everything sits on one row from `lg` up. Below that the nav takes its
          own full-width row (`order-last w-full`) — the SAME element, re-laid
          out, so there is only ever one Pipeline link in the DOM.

          Nothing here may change size after first paint: every count is
          reserved at a fixed width and merely hidden until it has a value, and
          the active tab is a background change only — no border, no extra
          padding — so selecting a tab cannot re-flow the row. See CLAUDE.md. */}
      <div ref={headerRef} data-appbar
        className="border-b border-gray-200 bg-white shadow-[0_1px_2px_rgba(15,23,42,0.06)] px-3 sm:px-5 pt-2.5 pb-2 sm:pt-3 sm:pb-2.5 flex items-center flex-wrap gap-x-2 xl:gap-x-3 sticky top-0 z-10">
        {/* The workspace accent, once, as a hairline across the top of the
            app bar — a div rather than a border, because the dark theme's
            border remaps are !important and would grey it out. */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-[3px]" style={{ backgroundColor: accentColor }} />

        {/* ── 1. Brand ── */}
        <button onClick={() => setTab('overview')} title="Go to Overview"
          className="flex items-center gap-2.5 shrink-0 text-left rounded-md outline-none focus-visible:ring-1 focus-visible:ring-gray-500 focus-visible:ring-offset-2 group cursor-pointer">
          <div className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0" style={{ backgroundColor: accentColor }}>
            <svg viewBox="0 0 24 24" className="w-4.5 h-4.5 fill-white"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>
          </div>
          {/* Shown from `sm` up, not just `xl`. Hiding it left the logo alone
              against a wide empty gap, and a bare mark does not tell someone
              looking at the screen what they are looking at. Only a phone,
              where the gap does not exist, falls back to the mark alone. */}
          <span className="hidden sm:block text-sm font-bold text-gray-900 whitespace-nowrap group-hover:text-gray-700">{dashTitle}</span>
          <span className="sm:hidden sr-only">{dashTitle}</span>
        </button>

        {/* ── 2. Primary navigation ──
            One element, two layouts: an equal-width grid on a phone, a
            segmented row from `lg` up. A phone gets a tidy block of same-sized
            targets rather than a ragged wrap, and every entry stays one tap
            away — which a "More" menu or a horizontal scroller would both cost.
            Pipeline and Tasks are routes, not tabs, so they keep real hrefs and
            can be middle-clicked into their own window. */}
        <nav aria-label="Sections" style={{ '--nav-accent': accentColor } as React.CSSProperties}
          className="order-last w-full -mb-2 sm:-mb-2.5 flex flex-nowrap items-stretch gap-0.5 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden 2xl:order-none 2xl:w-auto 2xl:mb-0 min-w-0">
          <a href="/?tab=overview" onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); setTab('overview') }} aria-current={tab === 'overview' ? 'page' : undefined} className={`${NAV_TAB} ${tab === 'overview' ? NAV_TAB_ON : NAV_TAB_OFF}`}>Overview</a>
          <a href="/?tab=conversations" onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); setTab('conversations') }} aria-current={tab === 'conversations' ? 'page' : undefined} className={`${NAV_TAB} ${tab === 'conversations' ? NAV_TAB_ON : NAV_TAB_OFF}`}>
            <span className="truncate">Chats</span>
            {/* Always present, and merely muted at zero. Hiding it would be
                tidier for about a second and then the count would arrive, widen
                this strip and move every tab to its right — a click already
                aimed at one of them then lands somewhere else. Reserving the
                space invisibly fixes that but leaves a conspicuous hole, which
                is what made the spacing here look wrong in the first place. A
                grey zero costs nothing and says something true. tabular-nums
                and a min-width keep 1, 2 and 3 digits the same width. */}
            <span className={`${NAV_COUNT} ${roleSessions.length > 0 ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'}`}>{!countsReady ? '…' : roleSessions.length > 999 ? '999+' : roleSessions.length}</span>
          </a>
          {!ownLeadsOnly && (<a href="/?tab=visitors" onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); setTab('visitors') }} aria-current={tab === 'visitors' ? 'page' : undefined} className={`${NAV_TAB} ${tab === 'visitors' ? NAV_TAB_ON : NAV_TAB_OFF}`}
            title={`${roleVisitors.length} visitor${roleVisitors.length === 1 ? '' : 's'} on your sites right now`}>
            <span className="truncate">Visitors</span>
            {/* A dot carries "live" in a fraction of the width the word did —
                the old "N live" pill was half again as wide as any other tab and
                was most of why the spacing round here read as uneven. */}
            <span className={`${NAV_COUNT} !min-w-[2.5rem] gap-1 ${roleVisitors.length > 0 ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-500'}`}>
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${roleVisitors.length > 0 ? 'bg-white/90' : 'bg-gray-400'}`} aria-hidden />
              {!countsReady ? '…' : roleVisitors.length > 999 ? '999+' : roleVisitors.length}
            </span>
          </a>)}
          {canEmail && (
            <a href="/inbox" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/inbox') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`}
              title={unreadReplies > 0 ? `${unreadReplies} unread customer repl${unreadReplies === 1 ? 'y' : 'ies'}` : 'Email conversations'}>
              <span className="truncate">Inbox</span>
              {/* Same always-rendered pattern as the Chats count: hiding a badge
                  that later appears widens the strip and moves every tab. */}
              <span className={`${NAV_COUNT} ${unreadReplies > 0 ? 'bg-blue-600 text-white' : 'bg-gray-100 text-gray-500'}`}>{!countsReady ? '…' : unreadReplies > 999 ? '999+' : unreadReplies}</span>
            </a>
          )}
          {canWhatsApp && (
            /* WhatsApp beside Inbox (owner, 2026-11-05): the team could not
               tell a WhatsApp had arrived — it showed only as a badge deep in
               the leads table. The count is who is waiting on a reply. */
            <a href="/whatsapp" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/whatsapp') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`}
              title={waWaitingCount > 0 ? `${waWaitingCount} WhatsApp conversation${waWaitingCount === 1 ? '' : 's'} waiting on a reply` : 'WhatsApp conversations'}>
              <span className="truncate">WhatsApp</span>
              <span className={`${NAV_COUNT} ${waWaitingCount > 0 ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-500'}`}>{!countsReady ? '…' : waWaitingCount > 999 ? '999+' : waWaitingCount}</span>
            </a>
          )}
          {/* Sports keeps its flat bar exactly as it was (it has few entries);
              packaging and ZeeDesk get these under the More / Reports groups. */}
          {!groupedNav && (<>
          {canMissedCalls && (
            // Every unanswered call of the last 60 days (lib/missedcalls.ts).
            // Text only, no count, so nothing in the bar moves when it loads.
            <a href="/calls" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/calls') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`} title="Missed calls and whether anyone called back, and the calls you dialled">Calls</a>
          )}
          {/* Billing is the month's revenue view and it carries the CSV export
              of every lead — an owner's page, not an agent's. Admins only here,
              in the view below, and in the endpoint, so there is no address bar
              to type past. */}
          {hasTrackedSite && userRole === 'admin' && (
            <a href="/?tab=billing" onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); setTab('billing') }} aria-current={tab === 'billing' ? 'page' : undefined} className={`${NAV_TAB} ${tab === 'billing' ? NAV_TAB_ON : NAV_TAB_OFF}`}>Billing</a>
          )}
          {userRole === 'admin' && (
            <a href="/?tab=performance" onClick={(e) => { if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return; e.preventDefault(); setTab('performance') }} aria-current={tab === 'performance' ? 'page' : undefined} className={`${NAV_TAB} ${tab === 'performance' ? NAV_TAB_ON : NAV_TAB_OFF}`}>Reports</a>
          )}
          </>)}
          {canPipeline && (
            <a href="/pipeline" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/pipeline') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`}>Pipeline</a>
          )}
          {!groupedNav && (<>
          {canOpportunities && (
            // Which deals can close (packaging only) — a real <a> like the
            // other routes, so it middle-clicks into a new tab.
            <a href="/opportunities" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/opportunities') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`} title="Deals that can close, invoices due, customers waiting">Opportunities</a>
          )}
          {canLost && (
            // Lost leads to win back — text only, no count, so nothing in the
            // bar moves when it loads.
            <a href="/lost" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/lost') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`} title="Lost inquiries to win back">Lost</a>
          )}
          </>)}
          {canTasks && (
            <a href="/tasks" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/tasks') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`}>
              <span className="truncate">Tasks</span>
              {/* Overdue + due today for this member, in Pakistan time. */}
              <span className={`${NAV_COUNT} ${taskBadge > 0 ? (taskBadgeOverdue > 0 ? 'bg-red-600 text-white' : 'bg-amber-500 text-white') : 'bg-gray-100 text-gray-500'}`}
                title={taskBadge > 0 ? `${taskBadgeOverdue} overdue · ${taskBadge - taskBadgeOverdue} due today` : 'Nothing due'}>
                {taskBadge > 99 ? '99+' : taskBadge}
              </span>
            </a>
          )}
          {!groupedNav && (<>
          {canJobs && (
            // A real <a> like every tab here: middle-click opens a new tab, a
            // plain click goes through navigateTo's stale-tab safety net.
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a href="/jobs" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/jobs') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`} title="Estimates, designs and production">Jobs</a>
          )}
          {canCosting && (
            // eslint-disable-next-line @next/next/no-html-link-for-pages
            <a href="/costing" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/costing') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`} title="Production cost of each order">Costing</a>
          )}
          {canSales && (
            <a href="/sales" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/sales') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`}>Sales</a>
          )}
          {canSeeGrowth({ role: userRole, workspace, email: userEmail }) && (
            <a href="/growth" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/growth') } }}
              className={`${NAV_TAB} ${NAV_TAB_OFF}`} title="Monthly sales target and what moves it">Growth</a>
          )}
          </>)}
          {groupedNav && navGroups.map((g) => g.items.length === 1 ? (
            <a key={g.items[0].href} href={g.items[0].href} onClick={g.items[0].onPlainClick} title={g.items[0].title}
              aria-current={g.items[0].active ? 'page' : undefined}
              className={`${NAV_TAB} ${g.items[0].active ? NAV_TAB_ON : NAV_TAB_OFF}`}>{g.items[0].label}</a>
          ) : g.items.length > 1 ? (
            <NavGroup key={g.label} label={g.label} title={g.title} items={g.items} tabClass={NAV_TAB} onClass={NAV_TAB_ON} offClass={NAV_TAB_OFF} />
          ) : null)}
        </nav>

        {/* ── 3. Controls ── */}
        <div className="ml-auto flex items-center gap-1 lg:gap-1.5 shrink-0 h-10">

          {/* Whether the AI is answering customers on the live sites. It is a
              standing fact about the product rather than a per-page detail, so
              it gets a bordered chip.
              Read-only: there is no global on/off control in this bar today, it
              follows lib/botflag.ts and the settings fetch.

              It used to be a bare dot with the words gated behind `xl`, which
              at every width below that was an unlabelled grey circle in a box
              — and a grey dot reads as "broken", not as "off". So the chip now
              always carries a Bot / BotOff glyph AND the word, and the two
              states differ by icon, colour and text at once rather than by the
              shade of one 8px circle. */}
          <span title={botGlobalOff
              ? 'The AI bot is OFF — every chat goes straight to a human'
              : botOffNow
                ? 'The AI bot is off right now — it answers Saturday 10am through Monday 4pm, and Tue–Fri 11am–4pm (PKT). Outside those hours every chat goes straight to a human.'
                : 'The AI bot is ON and answering visitors on your live sites'}
            className={`hidden sm:inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${botOffNow ? 'bg-white border-gray-200 text-gray-600' : 'bg-green-50 border-green-200 text-green-800'}`}>
            {botOffNow
              ? <BotOff size={14} strokeWidth={2} className="shrink-0" aria-hidden />
              : <Bot size={14} strokeWidth={2} className="shrink-0" aria-hidden />}
            <span>Bot {botOffNow ? 'off' : 'on'}</span>
          </span>

          {/* Replies waiting on this agent. Sits up here rather than only on a
              record, because the whole problem was that the signal lived on a
              page you had to already be looking at. Always in the bar and lit
              only when it has something to say — same reasoning as the tab
              counts: an element that appears later moves its neighbours. */}
          {canTasks && (
            <a href="/tasks" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); navigateTo('/tasks') } }}
              title={unreadReplies > 0 ? `${unreadReplies} customer repl${unreadReplies === 1 ? 'y' : 'ies'} you have not opened` : 'No unread customer replies'}
              className={`shrink-0 inline-flex items-center justify-center gap-1 h-8 min-w-8 px-2 rounded-md text-[11px] font-bold tabular-nums transition-colors ${unreadReplies > 0 ? 'bg-violet-600 text-white hover:bg-violet-700' : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100'}`}>
              <Inbox size={15} strokeWidth={2} aria-hidden />
              {unreadReplies > 99 ? '99+' : unreadReplies}
            </a>
          )}

          {/* The same palette the CRM pages carry, so ⌘K works wherever an agent
              happens to be when the phone rings. */}
          <NotifyBell />
          <GlobalSearch />

          <span className="hidden sm:block w-px h-5 bg-gray-200 mx-0.5" aria-hidden />

          {/* Utilities. Borderless and grey on purpose — they are switches you
              set once, not things to be drawn to. */}
          {pushState !== 'unsupported' && (
            <button onClick={togglePush}
              title={pushState === 'on' ? 'Push notifications ON for this device — new chats ping you even with the app closed. Click to turn off.' : 'Enable push notifications on this device — get pinged about new chats even when the app is closed'}
              aria-label={pushState === 'on' ? 'Push notifications on' : 'Push notifications off'}
              aria-pressed={pushState === 'on'}
              className={`${ICON_BTN} ${pushState === 'on' ? 'text-green-700 hover:bg-green-50' : ICON_BTN_IDLE}`}>
              <Vibrate size={15} strokeWidth={2} aria-hidden />
            </button>
          )}
          {/* Muted is the state worth shouting about: it is the one that loses
              a customer, and four grey icons in a row do not distinguish a
              bell from a struck-through bell at 15px. So OFF gets its own
              colour and a filled chip, not just a different glyph. */}
          <button onClick={toggleSound} aria-pressed={soundOn}
            aria-label={soundOn ? 'Sound on' : 'Sound off — dashboard is muted'}
            title={soundOn
              ? 'Sound on — chimes repeat every few seconds while a visitor or chat is waiting, and push notifications ping. Click to mute everything.'
              : 'Sound OFF — no chimes and no sound on push notifications. Alerts still appear, silently. Click to unmute.'}
            className={`${ICON_BTN} ${soundOn ? ICON_BTN_IDLE : 'text-amber-700 bg-amber-50 hover:bg-amber-100'}`}>
            {soundOn ? <Bell size={15} strokeWidth={2} aria-hidden /> : <BellOff size={15} strokeWidth={2} aria-hidden />}
          </button>
          <button onClick={toggleTheme} aria-pressed={darkMode}
            aria-label={darkMode ? 'Theme — dark' : 'Theme — light'}
            title={darkMode ? 'Dark mode on — click for light mode' : 'Light mode — click for dark mode'}
            className={`${ICON_BTN} ${ICON_BTN_IDLE}`}>
            {darkMode ? <Sun size={15} strokeWidth={2} aria-hidden /> : <Moon size={15} strokeWidth={2} aria-hidden />}
          </button>

          {/* Team presence — who is online right now (any member can see it). */}
          <div className="relative">
            <button onClick={() => setShowTeam((v) => !v)} title="See which teammates are online right now"
              aria-label={`Team presence — ${teamAgents.filter((a) => a.online).length} online`} aria-expanded={showTeam}
              className={`${ICON_BTN} ${ICON_BTN_IDLE} gap-1`}>
              <span className={`w-2 h-2 rounded-full shrink-0 ${teamAgents.some((a) => a.online) ? 'bg-green-500' : 'bg-gray-300'}`} aria-hidden />
              <span className="text-[11px] font-semibold tabular-nums">{teamAgents.filter((a) => a.online).length}</span>
            </button>
            {showTeam && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setShowTeam(false)} />
                <div className="absolute right-0 mt-1.5 w-60 max-h-80 overflow-y-auto bg-white border border-gray-200 rounded-xl shadow-xl z-30 py-1.5">
                  <div className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-gray-500 border-b border-gray-100 flex items-center justify-between">
                    <span>Team</span>
                    <span className="text-green-600">{teamAgents.filter((a) => a.online).length} online</span>
                  </div>
                  {teamAgents.length === 0 ? (
                    <p className="px-3 py-3 text-xs text-gray-500">No teammates found.</p>
                  ) : teamAgents.map((a) => (
                    <div key={a.email} className="px-3 py-1.5 flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${a.online ? 'bg-green-500' : 'bg-gray-300'}`} title={a.online ? 'Online' : 'Offline'} />
                      <span className={`text-xs truncate flex-1 ${a.online ? 'text-gray-900 font-medium' : 'text-gray-400'}`}>{agentShort(a.email)}</span>
                      <span className="text-[10px] text-gray-400 shrink-0">{a.online ? 'online' : a.lastSeen ? timeAgo(a.lastSeen) : '—'}</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          <span className="hidden sm:block w-px h-5 bg-gray-200 mx-0.5" aria-hidden />

          {/* Account. Identity and the two account-level actions live together
              here instead of as loose buttons that used to be the first things
              to fall onto a second row. */}
          <div className="relative">
            <button onClick={() => setShowAccount((v) => !v)} aria-expanded={showAccount}
              title={`${userEmail} — account`} aria-label="Account menu"
              className="shrink-0 flex items-center justify-center w-8 h-8 rounded-full text-white text-[11px] font-bold uppercase hover:opacity-90 transition-opacity outline-none focus-visible:ring-1 focus-visible:ring-gray-500 focus-visible:ring-offset-2"
              style={{ backgroundColor: accentColor }}>
              <span className="relative w-full h-full flex items-center justify-center overflow-hidden rounded-full">
                {(userEmail || '?').slice(0, 2)}
                {memberPhotoUrl(userEmail) && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={memberPhotoUrl(userEmail)!} alt="" className="absolute inset-0 w-full h-full object-cover" onError={(e) => e.currentTarget.remove()} />
                )}
              </span>
            </button>
            {showAccount && (
              <>
                <div className="fixed inset-0 z-20" onClick={() => setShowAccount(false)} />
                <div className="absolute right-0 mt-1.5 w-60 bg-white border border-gray-200 rounded-xl shadow-xl z-30 py-1.5">
                  <div className="px-3 py-2 border-b border-gray-100">
                    <p className="text-xs font-semibold text-gray-900 truncate">{userEmail}</p>
                    <span className={`mt-1 inline-block px-1.5 py-px rounded-full text-[9px] font-semibold uppercase tracking-wide ${userRole === 'admin' ? 'bg-purple-100 text-purple-700' : 'bg-gray-200 text-gray-600'}`}>{userRole}</span>
                  </div>
                  {userRole === 'admin' && (
                    <a href="/members" className="flex items-center gap-2 px-3 py-2 text-xs text-gray-700 hover:bg-gray-100 transition-colors">
                      <Users size={14} strokeWidth={2} aria-hidden /> Members
                    </a>
                  )}
                  {/* The "nothing hidden" watchman (lib/nothinghidden.ts): every stored
                      enquiry checked against the lists the team sees. Packaging
                      admins; the sports dashboard does not carry it. */}
                  {userRole === 'admin' && workspace === 'packaging' && !isZeeDesk && (
                    <a href="/nothing-hidden" className="flex items-center gap-2 px-3 py-2 text-xs text-gray-700 hover:bg-gray-100 transition-colors">
                      <ShieldCheck size={14} strokeWidth={2} aria-hidden /> Nothing hidden
                    </a>
                  )}
                  {/* Take a copy off the platform. An account-level action, so
                      it lives with the other two rather than as a button on a
                      tab — and admin-only, because a backup is the whole
                      customer list in one file. */}
                  {userRole === 'admin' && (
                    <>
                      <div className="my-1 border-t border-gray-100" />
                      <p className="px-3 pt-1 pb-0.5 text-[9px] font-semibold uppercase tracking-wider text-gray-400">Backup</p>
                      <a href="/api/admin/backup?format=csv" download
                        title="Every lead, as a spreadsheet. Open it in Excel."
                        className="flex items-center gap-2 px-3 py-2 text-xs text-gray-700 hover:bg-gray-100 transition-colors">
                        <Download size={14} strokeWidth={2} aria-hidden /> Leads (CSV)
                      </a>
                      <a href="/api/admin/backup" download
                        title="Leads plus the CRM history around them: notes, stages, deal values, tasks and email."
                        className="flex items-center gap-2 px-3 py-2 text-xs text-gray-700 hover:bg-gray-100 transition-colors">
                        <Download size={14} strokeWidth={2} aria-hidden /> Leads + CRM (JSON)
                      </a>
                      <a href="/api/admin/backup?full=1" download
                        title="Everything: the above plus every chat transcript, the site settings and the member list. Bigger file, may take a minute."
                        className="flex items-center gap-2 px-3 py-2 text-xs text-gray-700 hover:bg-gray-100 transition-colors">
                        <Download size={14} strokeWidth={2} aria-hidden /> Whole system (JSON)
                      </a>
                    </>
                  )}
                  <button onClick={handleLogout}
                    className="w-full flex items-center gap-2 px-3 py-2 text-xs text-gray-700 hover:bg-gray-100 transition-colors text-left">
                    <LogOut size={14} strokeWidth={2} aria-hidden /> Sign out
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* ── OVERVIEW TAB ── */}
      {tab === 'overview' && (
        <div className="p-6 max-w-6xl mx-auto animate-in">
          {hasFeature(team, 'askops') && <AskOps />}
          {overviewLoading ? (
            <OverviewSkeleton />
          ) : (
            <>
              {/* Stats row. EVERY tile does something — three of them used to be
                  dead numbers, which is a strange thing to put next to two that
                  respond to a click: you cannot tell by looking which is which,
                  so the two that work read as broken too.
                  Today's Leads and This Week filter the table by date; Total
                  Leads clears every filter and shows all of them; Total Sites
                  jumps to the per-site breakdown; Active Bots opens the
                  conversations those bots produced.
                  Clicking an already-active date tile does NOT clear it. It used
                  to, and a second click — easy to make, since the tile does not
                  visibly change on the first one until you scroll to the table —
                  silently put every lead back in the list. That reads as the
                  date filter being broken rather than as an undo. Clearing is
                  the date dropdown on the table, which says what it does. */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-6">
                {[
                  {
                    label: 'Total Sites', value: roleSites.length, icon: Trophy,
                    color: 'from-blue-100 to-blue-50', border: 'border-blue-200',
                    dateFilter: undefined,
                    hint: 'Jump to the site-by-site breakdown',
                    act: () => {
                      setOverviewLeadSite('')
                      setOverviewLeadPage(0)
                      // Whichever site breakdown this dashboard actually shows.
                      ;(sitesPanelRef.current ?? configuredSitesRef.current)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    },
                  },
                  {
                    label: 'Total Leads', value: overviewSummaryLeads.length, icon: Users,
                    color: 'from-green-100 to-green-50', border: 'border-green-200',
                    dateFilter: 'all' as const,
                    hint: 'Show every lead in the table below, with no filters',
                    act: () => {
                      setOverviewLeadDate('all')
                      setOverviewLeadSite('')
                      setOverviewLeadPage(0)
                      leadsTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    },
                  },
                  {
                    label: botOffNow ? 'Active Sites' : 'Active Bots', value: roleSites.length,
                    icon: botOffNow ? Globe : Bot,
                    color: 'from-purple-100 to-purple-50', border: 'border-purple-200',
                    dateFilter: undefined,
                    hint: 'Open the conversations these bots have had',
                    act: () => setTab('conversations'),
                  },
                  {
                    label: "Today's Leads", value: todayLeads, icon: Sun,
                    color: 'from-orange-100 to-orange-50', border: 'border-orange-200',
                    dateFilter: 'today' as const,
                    hint: 'Show today’s leads in the table below',
                    act: () => {
                      setOverviewLeadDate('today')
                      setOverviewLeadPage(0)
                      leadsTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    },
                  },
                  {
                    label: 'This Week', value: thisWeekLeads, icon: TrendingUp,
                    color: 'from-cyan-500/10 to-cyan-600/5', border: 'border-cyan-500/20',
                    dateFilter: 'week' as const,
                    hint: 'Show this week’s leads in the table below',
                    act: () => {
                      setOverviewLeadDate('week')
                      setOverviewLeadPage(0)
                      leadsTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    },
                  },
                ].map((s) => {
                  const active = s.dateFilter !== undefined && overviewLeadDate === s.dateFilter
                  return (
                    <button key={s.label}
                      onClick={s.act}
                      title={active
                        ? `The leads table below is showing ${s.label.toLowerCase()}. Use the date dropdown there to change it.`
                        : s.hint}
                      className={`group text-left bg-gradient-to-br ${s.color} rounded-2xl p-5 border ${active ? 'border-gray-400 ring-2 ring-gray-300' : s.border} bg-gray-100 transition-all duration-200 hover:-translate-y-0.5 hover:border-gray-400 hover:shadow-lg hover:shadow-black/20 cursor-pointer`}>
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide">{s.label}</p>
                        <span className="text-gray-500 opacity-80 group-hover:opacity-100 transition-opacity"><s.icon size={18} strokeWidth={2} aria-hidden /></span>
                      </div>
                      <p className="text-[2.5rem] leading-none font-extrabold text-gray-900 tracking-tight tabular-nums">{s.value}</p>
                    </button>
                  )
                })}
              </div>

              {/* Analytics over time */}
              <div className="bg-gray-100 rounded-xl border border-gray-200 p-5 mb-6">
                <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
                  <h2 className="text-sm font-semibold text-gray-900">Visitors &amp; Chats Over Time</h2>
                  <div className="flex gap-1 bg-white p-1 rounded-lg border border-gray-300">
                    {RANGES.map((r) => (
                      <button key={r.key} onClick={() => setAnalyticsRange(r.key)}
                        style={analyticsRange === r.key ? { backgroundColor: accentColor } : undefined}
                        className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-all ${analyticsRange === r.key ? 'text-white shadow-sm' : 'text-gray-600 hover:text-gray-900 hover:bg-gray-100'}`}>
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
                {/* A range the browser has not seen yet takes as long as its
                    query does — twelve months is seconds, not milliseconds. Say
                    so, in the chart's own space, rather than leaving the last
                    range's line under a lit-up button. */}
                {analyticsLoading ? (
                  <div className="h-[260px] flex flex-col items-center justify-center gap-2 text-gray-500">
                    <Loader2 size={18} strokeWidth={2} className="animate-spin" aria-hidden />
                    <p className="text-xs">Loading {analyticsRange} figures…</p>
                  </div>
                ) : (
                  <AnalyticsChart points={analytics} accent={accentColor} totalUnique={analyticsUnique} onPick={openBreakdown} />
                )}
                {breakdownOpen && (
                  <SiteBreakdown data={breakdown} loading={breakdownLoading} error={breakdownError}
                    accent={accentColor} onClose={() => setBreakdownOpen(false)}
                    canDrill={hasFeature(team, 'trafficdetail')} />
                )}
              </div>

              {/* Chart + Sites row */}
              <div className={`grid grid-cols-1 ${workspace === 'sports' ? 'lg:grid-cols-2' : ''} gap-6 mb-6`}>
                {/* Bar chart */}
                <div className="bg-gray-100 rounded-xl border border-gray-200 p-5">
                  <div className="flex items-center justify-between mb-4">
                    <h2 className="text-sm font-semibold text-gray-900">Leads — Last 7 Days</h2>
                    <span className="text-xs text-gray-500">{overviewSummaryLeads.length} total</span>
                  </div>
                  <div className="flex items-end gap-2 h-24">
                    {chartDays.map((day) => {
                      const pct = chartMax > 0 ? (day.count / chartMax) * 100 : 0
                      const isToday = day.key === todayStr
                      return (
                        <div key={day.key} className="flex-1 flex flex-col items-center gap-1">
                          {day.count > 0 && <span className="text-[10px] text-gray-500">{day.count}</span>}
                          <div className="w-full flex items-end" style={{ height: '72px' }}>
                            <div
                              className={`w-full rounded-t-md transition-all ${isToday ? 'opacity-100' : 'opacity-60'}`}
                              style={{
                                height: `${Math.max(pct, day.count > 0 ? 8 : 2)}%`,
                                minHeight: day.count > 0 ? '6px' : '2px',
                                backgroundColor: isToday ? accentColor : '#d1d5db',
                              }}
                            />
                          </div>
                          <span className={`text-[10px] ${isToday ? 'text-gray-900 font-semibold' : 'text-gray-500'}`}>{day.label}</span>
                        </div>
                      )
                    })}
                  </div>
                  {overviewSummaryLeads.length === 0 && (
                    <p className="text-xs text-gray-500 text-center mt-2">No leads captured yet</p>
                  )}
                </div>

                {/* Quick stats per site — sports only; see configuredSitesRef. */}
                {workspace === 'sports' && (
                <div ref={sitesPanelRef} className="bg-gray-100 rounded-xl border border-gray-200 p-5 scroll-mt-4">
                  <h2 className="text-sm font-semibold text-gray-900 mb-4">Leads by Site</h2>
                  <div className="space-y-2.5">
                    {roleSites.length === 0 ? (
                      <p className="text-xs text-gray-500">No sites configured</p>
                    ) : roleSites.map((site) => {
                      const count = overviewSummaryLeads.filter(l => l.site_id === site.site_id).length
                      const pct = overviewSummaryLeads.length > 0 ? Math.round((count / overviewSummaryLeads.length) * 100) : 0
                      const accent = SITE_ACCENT[site.site_id] ?? accentColor
                      const active = overviewLeadSite === site.site_id
                      return (
                        <button key={site.site_id}
                          onClick={() => {
                            setOverviewLeadSite(active ? '' : site.site_id)
                            setOverviewLeadPage(0)
                            if (!active) leadsTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                          }}
                          title={active ? 'Clear this site filter' : `Show ${site.name}'s leads in the table below`}
                          className={`block w-full text-left rounded-lg px-2 py-1.5 -mx-2 transition-colors ${active ? 'bg-white ring-1 ring-gray-300' : 'hover:bg-white/70'}`}>
                          <div className="flex items-center justify-between mb-1">
                            <span className={`text-xs truncate ${active ? 'text-gray-900 font-semibold' : 'text-gray-700'}`}>{site.name}</span>
                            <span className="text-xs text-gray-500 shrink-0 ml-2">{count} leads {active ? <X size={11} strokeWidth={2} aria-hidden /> : '→'}</span>
                          </div>
                          <div className="h-1.5 bg-gray-200 rounded-full overflow-hidden">
                            <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: accent }} />
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </div>
                )}
              </div>

              {/* Site cards */}
              <div ref={configuredSitesRef} className="mb-6 scroll-mt-4">
                {!sitesPeriodOn ? <h2 className="text-sm font-semibold text-gray-900 mb-3">Configured Sites</h2> : (
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-2 mb-3">
                    <h2 className="text-sm font-semibold text-gray-900">Configured Sites</h2>
                    <span className="ml-auto inline-flex flex-wrap items-center gap-1.5 text-xs text-gray-700" data-sites-period={sitesView}>
                      <span className="mr-1"><b className="tabular-nums">{sitesPeriodLeads.length}</b> lead{sitesPeriodLeads.length !== 1 ? 's' : ''} · {sitesPeriodLabel}</span>
                      <span className="inline-flex rounded-md border border-gray-300 overflow-hidden" role="group" aria-label="Leads period">
                        {(['all', 'month', 'day'] as const).map((v) => (
                          <button key={v} type="button" aria-pressed={sitesView === v}
                            onClick={() => pickSitesPeriod(v, v === 'month' ? (sitesMonth || todayStr.slice(0, 7)) : v === 'day' ? (sitesDay || todayStr) : '')}
                            className={`px-2.5 py-1 text-xs ${sitesView === v ? 'bg-blue-600 text-white' : 'bg-white text-gray-700 hover:bg-gray-100'}`}>
                            {v === 'all' ? 'All time' : v === 'month' ? 'Monthly' : 'Daily'}
                          </button>
                        ))}
                      </span>
                      {(sitesView === 'day' || sitesView === 'month') && (<>
                        <button type="button" onClick={() => sitesDay ? pickSitesPeriod('day', shiftDay(sitesDay, -1)) : pickSitesPeriod('month', shiftPeriodMonth(sitesMonth, -1))}
                          title={sitesDay ? 'Previous day' : 'Previous month'} aria-label={sitesDay ? 'Previous day' : 'Previous month'}
                          className="h-7 w-7 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 inline-flex items-center justify-center"><ChevronLeft size={14} aria-hidden /></button>
                        {sitesDay
                          ? <input type="date" value={sitesDay} max={todayStr} onChange={(e) => e.target.value && pickSitesPeriod('day', e.target.value)} aria-label="Day" className="h-7 rounded-md border border-gray-300 bg-white px-2 text-xs text-gray-700" />
                          : <input type="month" value={sitesMonth} max={todayStr.slice(0, 7)} onChange={(e) => e.target.value && pickSitesPeriod('month', e.target.value)} aria-label="Month" className="h-7 rounded-md border border-gray-300 bg-white px-2 text-xs text-gray-700" />}
                        <button type="button" disabled={sitesDay ? sitesDay >= todayStr : sitesMonth >= todayStr.slice(0, 7)}
                          onClick={() => sitesDay ? pickSitesPeriod('day', shiftDay(sitesDay, 1)) : pickSitesPeriod('month', shiftPeriodMonth(sitesMonth, 1))}
                          title={sitesDay ? 'Next day' : 'Next month'} aria-label={sitesDay ? 'Next day' : 'Next month'}
                          className="h-7 w-7 rounded-md border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 disabled:opacity-40 inline-flex items-center justify-center"><ChevronRight size={14} aria-hidden /></button>
                      </>)}
                    </span>
                  </div>
                )}
                <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
                  {roleSites.map((site) => {
                    const accent = SITE_ACCENT[site.site_id] ?? site.primary_color
                    const url = siteUrl(site.site_id)
                    // Counted off the same rows the table shows, so the number
                    // on the card is exactly what clicking it produces.
                    const count = sitesPeriodLeads.filter((l) => l.site_id === site.site_id).length
                    const picked = overviewLeadSite === site.site_id
                    // The whole card is the filter. It is a div with a button
                    // role rather than a <button> because the domain link lives
                    // inside it, and a button inside a button is invalid markup
                    // that browsers resolve by dropping one of them.
                    const openSite = () => {
                      setOverviewLeadSite(site.site_id)
                      // Cleared, so the count on the card and the rows below
                      // agree — a card reading "23 leads" that lands you on a
                      // list of 2 because a date filter was still on is the
                      // same broken promise the stat tiles used to make.
                      // A picked day or month stays on (packaging + ZeeDesk),
                      // so "3 leads" on the card is 3 rows below.
                      if (!sitesPeriodOn || sitesView === 'all' || sitesView === 'other') setOverviewLeadDate('all')
                      setOverviewLeadType('all')
                      setOverviewLeadAgent('')
                      setOverviewLeadPage(0)
                      leadsTableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }
                    return (
                      <div key={site.site_id}
                        role="button" tabIndex={0}
                        onClick={openSite}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openSite() } }}
                        title={`Show ${site.name}'s leads in the table below`}
                        className={`bg-gray-100 rounded-2xl border overflow-hidden transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg hover:shadow-black/20 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${picked ? 'border-gray-400 ring-2 ring-gray-300' : 'border-gray-200 hover:border-gray-300'}`}>
                        <div className="h-1" style={{ backgroundColor: accent }} />
                        <div className="p-4">
                          <div className="flex items-center gap-2.5 mb-3">
                            <SiteIcon siteId={site.site_id} name={site.name} size={36} accent={accent} />
                            <div className="min-w-0">
                              <p className="font-semibold text-gray-900 text-sm truncate">{site.name}</p>
                              <p className="text-gray-500 text-[11px] truncate">{site.bot_name}</p>
                            </div>
                          </div>
                          <div className="flex items-center justify-between pt-2 border-t border-gray-200">
                            <span className="text-xs font-medium" style={{ color: accent }}>{count} lead{count !== 1 ? 's' : ''}</span>
                            {url ? (
                              <a href={`https://${url}`} target="_blank" rel="noopener noreferrer"
                                onClick={(e) => e.stopPropagation()}
                                className="text-[11px] text-gray-500 hover:text-blue-700 transition-colors truncate max-w-[120px]" title={`Open ${url}`}>
                                {url}
                              </a>
                            ) : (
                              <span className="text-[11px] text-gray-500 font-mono">{site.site_id}</span>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>

              {/* Leads table */}
              <div ref={leadsTableRef}>
                <div className="flex items-center gap-2 mb-3 flex-wrap">
                  <h2 className="text-sm font-semibold text-gray-900">Recent Leads</h2>
                  <select value={overviewLeadDate}
                    onChange={(e) => {
                      const v = e.target.value as typeof overviewLeadDate
                      setOverviewLeadDate(v)
                      setOverviewLeadPage(0)
                      // Open the custom range on today so it is never an empty
                      // pair of boxes that appear to have filtered nothing.
                      if (v === 'custom' && !overviewLeadFrom && !overviewLeadTo) {
                        setOverviewLeadFrom(todayStr)
                        setOverviewLeadTo(todayStr)
                      }
                    }}
                    className={`text-xs rounded-full px-2.5 py-1 border focus:outline-none cursor-pointer ${overviewLeadDate !== 'all' ? 'bg-orange-100 border-orange-300 text-orange-700 font-semibold' : 'bg-white border-gray-300 text-gray-700'}`}>
                    <option value="all">All time</option>
                    <option value="today">Today</option>
                    <option value="yesterday">Yesterday</option>
                    <option value="week">This week</option>
                    <option value="month">This month</option>
                    <option value="custom">Pick dates…</option>
                  </select>
                  {/* The two date boxes only exist while the custom range is
                      chosen — a permanent pair of empty inputs beside four
                      presets is four extra things to read on every visit. */}
                  {overviewLeadDate === 'custom' && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-gray-600">
                      <input type="date" value={overviewLeadFrom} max={overviewLeadTo || undefined}
                        onChange={(e) => { setOverviewLeadFrom(e.target.value); setOverviewLeadPage(0) }}
                        aria-label="Leads from this date"
                        className="text-xs rounded-full border border-orange-300 bg-orange-50 px-2.5 py-1 text-orange-800 font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" />
                      <span className="text-gray-500">to</span>
                      <input type="date" value={overviewLeadTo} min={overviewLeadFrom || undefined}
                        onChange={(e) => { setOverviewLeadTo(e.target.value); setOverviewLeadPage(0) }}
                        aria-label="Leads up to this date"
                        className="text-xs rounded-full border border-orange-300 bg-orange-50 px-2.5 py-1 text-orange-800 font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" />
                      {(overviewLeadFrom || overviewLeadTo) && (
                        <button onClick={() => { setOverviewLeadFrom(''); setOverviewLeadTo(''); setOverviewLeadPage(0) }}
                          title="Clear both dates — the range becomes open-ended"
                          className="text-gray-500 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded">
                          <X size={12} strokeWidth={2} aria-hidden />
                        </button>
                      )}
                    </span>
                  )}
                  <select value={overviewLeadType} onChange={(e) => { setOverviewLeadType(e.target.value as typeof overviewLeadType); setOverviewLeadPage(0) }}
                    className={`text-xs rounded-full px-2.5 py-1 border focus:outline-none cursor-pointer ${overviewLeadType === 'quote' ? 'bg-amber-100 border-amber-300 text-amber-700 font-semibold' : overviewLeadType === 'checkout' ? 'bg-purple-100 border-purple-300 text-purple-700 font-semibold' : overviewLeadType === 'chat' ? 'bg-blue-100 border-blue-300 text-blue-700 font-semibold' : overviewLeadType === 'call' ? 'bg-emerald-100 border-emerald-300 text-emerald-700 font-semibold' : overviewLeadType === 'whatsapp' ? 'bg-green-100 border-green-300 text-green-700 font-semibold' : overviewLeadType === 'excluded' ? 'bg-amber-50 border-amber-300 text-amber-800 font-semibold' : 'bg-white border-gray-300 text-gray-700'}`}>
                    <option value="all">All types</option>
                    <option value="excluded">Not a lead (excluded)</option>
                    <option value="chat">Chat only</option>
                    <option value="call">Calls only</option>
                    <option value="whatsapp">WhatsApp only</option>
                    <option value="quote">Quote only</option>
                    <option value="checkout">Checkout only</option>
                  </select>
                  {/* Which agent's leads. Both workspaces since 2026-09-06 —
                      it began packaging-only while sports ran on one agent. */}
                  {(
                    <select value={overviewLeadAgent}
                      onChange={(e) => { setOverviewLeadAgent(e.target.value); setOverviewLeadPage(0) }}
                      className={`text-xs rounded-full px-2.5 py-1 border focus:outline-none cursor-pointer ${overviewLeadAgent !== '' ? 'bg-indigo-100 border-indigo-300 text-indigo-700 font-semibold' : 'bg-white border-gray-300 text-gray-700'}`}>
                      <option value="">All agents</option>
                      <option value="__unassigned__">Unassigned</option>
                      {teamAgents.filter((a) => a.assignable).map((a) => (
                        <option key={a.email} value={a.email.toLowerCase()}>{a.email.split('@')[0]}</option>
                      ))}
                    </select>
                  )}
                  {overviewLeadSite && (
                    <button onClick={() => { setOverviewLeadSite(''); setOverviewLeadPage(0) }}
                      className="text-[11px] font-medium text-blue-700 bg-blue-100 border border-blue-200 rounded-full px-2 py-0.5 hover:bg-blue-200 transition-colors"
                      title="Clear the site filter">
                      {roleSites.find((s) => s.site_id === overviewLeadSite)?.name ?? overviewLeadSite} <X size={11} strokeWidth={2} aria-hidden />
                    </button>
                  )}
                  {(overviewLeadSite || overviewLeadDate !== 'all' || overviewLeadType !== 'all' || overviewLeadAgent !== '') && (
                    <span className="text-[11px] text-gray-500">{agentFilteredLeads.length} result{agentFilteredLeads.length !== 1 ? 's' : ''}</span>
                  )}
                </div>
                <div className="bg-gray-100 rounded-xl border border-gray-200 overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm min-w-[950px]">
                      <thead>
                        <tr className="border-b border-gray-200 bg-gray-100">
                          {/* "Done" is the contact checkbox and "Stage" is the
                              deal stage — an agent scanning this table could not
                              previously tell who had been spoken to without
                              opening every record. */}
                          {/* "First response" is packaging's: who reached the lead
                              first, the quote bot or an agent, and how fast. */}
                          {['Type', 'Done', 'Stage', ...(showFirstResponse ? ['First response'] : []), 'Details', 'Name', 'Email', 'Phone', 'Message', 'Product', 'Qty', 'Site', 'Date', ''].map((h) => (
                            <th key={h} className="text-left px-3 py-2.5 text-[11px] text-gray-500 font-semibold uppercase tracking-wide whitespace-nowrap">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {agentFilteredLeads.length === 0 ? (
                          <tr>
                            <td colSpan={15} className="text-center py-8">
                              <div className="flex flex-col items-center">
                                <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center mb-2 text-gray-500"><Inbox size={18} strokeWidth={2} aria-hidden /></div>
                                <p className="text-gray-700 text-sm font-medium">{(overviewLeadSite || overviewLeadDate !== 'all' || overviewLeadType !== 'all') ? 'No leads match this filter' : 'No leads captured yet'}</p>
                                <p className="text-gray-500 text-xs mt-0.5">{(overviewLeadSite || overviewLeadDate !== 'all' || overviewLeadType !== 'all') ? 'Try a different date range, site, or type' : 'Leads appear here when the bot qualifies a visitor'}</p>
                              </div>
                            </td>
                          </tr>
                        ) : overviewLeadsPageRows.map((lead) => {
                          const msgLines: Record<string, string> = {}
                          for (const line of (lead.message ?? '').split('\n')) {
                            const colon = line.indexOf(': ')
                            if (colon > 0) msgLines[line.slice(0, colon).toLowerCase()] = line.slice(colon + 2)
                          }
                          const product = lead.product ?? msgLines['product'] ?? '-'
                          const quantity = lead.quantity ?? msgLines['quantity'] ?? '-'
                          // How complete this lead is: how many of the details
                          // an agent needs before they can quote are actually on
                          // it.
                          //
                          // It used to read `qualification_score` off the row,
                          // which is why every row said 0/7. That column is only
                          // ever written by one path — the bot extracting all
                          // SEVEN of name/email/phone/product/quantity/budget/
                          // timeline from a chat — and it has never fired: budget
                          // and timeline are on zero leads of a thousand, because
                          // no form asks for them. Everything else (a quote form,
                          // a forwarded email, WhatsApp, a call) leaves the column
                          // at its database default of 0. A score of 0/7 on every
                          // row for a year is worse than no column.
                          //
                          // So it is counted here, from what the row is already
                          // showing, out of the five things we genuinely collect.
                          const scoreParts = [lead.name, lead.email, lead.phone,
                            product !== '-' ? product : '', quantity !== '-' ? quantity : '']
                          const score = scoreParts.filter((v) => String(v ?? '').trim()).length
                          const SCORE_OUT_OF = scoreParts.length
                          const siteName = roleSites.find((s) => s.site_id === lead.site_id)?.name ?? sites.find((s) => s.site_id === lead.site_id)?.name ?? lead.site_id
                          const isEditing = editingLeadId === lead.id
                          const isConfirmingDelete = confirmLeadDeleteId === lead.id
                          const accent = SITE_ACCENT[lead.site_id] ?? '#6b7280'
                          // Quote and checkout leads both arrive by email and have
                          // no conversation behind them, so their row opens the
                          // message instead of a chat transcript.
                          const isEmailLead = leadSource(lead.message) !== 'chat'

                          if (isEditing) return (
                            <tr key={lead.id} className="border-b border-gray-200 bg-gray-100">
                              <td className="px-3 py-2 whitespace-nowrap">
                                <LeadSourceBadge message={lead.message} />
                              </td>
                              {/* Done and Stage are not editable here — they are
                                  changed by the checkbox and the dropdown on the
                                  normal row, so the edit form leaves them alone
                                  rather than offering a second way to set them. */}
                              <td className="px-3 py-2" />
                              <td className="px-3 py-2" />
                              {showFirstResponse && <td className="px-3 py-2" />}
                              <td className="px-3 py-2"><span title={`We have ${score} of the ${SCORE_OUT_OF} details needed to quote: name, email, phone, product, quantity`}
                                className={`text-xs font-bold px-2 py-0.5 rounded-full ${score >= SCORE_OUT_OF ? 'bg-green-100 text-green-600 border border-green-200' : score >= 3 ? 'bg-yellow-100 text-yellow-700 border border-yellow-300' : 'bg-gray-200 text-gray-500'}`}>{score}/{SCORE_OUT_OF}</span></td>
                              <td className="px-3 py-2"><input value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="bg-gray-200 border border-gray-300 rounded px-2 py-1 text-xs text-gray-900 w-full min-w-[80px] focus:outline-none focus:border-blue-500" placeholder="Name" /></td>
                              <td className="px-3 py-2"><input value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} className="bg-gray-200 border border-gray-300 rounded px-2 py-1 text-xs text-blue-700 w-full min-w-[140px] focus:outline-none focus:border-blue-500" placeholder="Email" /></td>
                              <td className="px-3 py-2"><input value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} className="bg-gray-200 border border-gray-300 rounded px-2 py-1 text-xs text-gray-700 w-full min-w-[100px] focus:outline-none focus:border-blue-500" placeholder="Phone" /></td>
                              <td className="px-3 py-2" colSpan={3}><input value={editForm.message} onChange={(e) => setEditForm({ ...editForm, message: e.target.value })} className="bg-gray-200 border border-gray-300 rounded px-2 py-1 text-xs text-gray-700 w-full focus:outline-none focus:border-blue-500" placeholder="Message" /></td>
                              <td className="px-3 py-2 text-gray-500 text-xs whitespace-nowrap">{siteName}</td>
                              <td className="px-3 py-2 text-gray-500 text-xs whitespace-nowrap">{lead.created_at ? formatDateTime(lead.created_at) : '-'}</td>
                              <td className="px-3 py-2"><div className="flex gap-1"><button onClick={() => saveEditLead(lead.id)} disabled={savingEdit} className="text-xs bg-green-600 hover:bg-green-700 text-white px-2 py-1 rounded transition-colors disabled:opacity-50">{savingEdit ? '…' : 'Save'}</button><button onClick={() => setEditingLeadId(null)} className="text-xs bg-gray-200 hover:bg-gray-300 text-gray-700 px-2 py-1 rounded transition-colors">Cancel</button></div></td>
                            </tr>
                          )

                          return (
                            <tr key={lead.id} onClick={() => setViewOverviewLead(lead)}
                              title="View this lead's details"
                              style={lead.missed ? { boxShadow: 'inset 3px 0 0 #ef4444' } : undefined}
                              className={`group border-b border-gray-100 hover:bg-gray-100 transition-colors cursor-pointer ${lead.missed ? 'bg-red-50' : ''}`}>
                              {/* Chat rows: the type badge is the shortcut straight
                                  into the conversation; everywhere else on the row
                                  opens the details popup. */}
                              <td onClick={(e) => { if (!isEmailLead) { e.stopPropagation(); openLeadConversation(lead) } }}
                                className="px-3 py-3 whitespace-nowrap" title={!isEmailLead ? 'Open the chat conversation' : undefined}>
                                {lead.missed && (
                                  <span title={`ZeeOps filed this enquiry late${lead.missed.reason ? ` (${lead.missed.reason})` : ''}. It stays at the top until somebody emails the customer.`}
                                    className="mr-1 text-[11px] font-bold border rounded-full px-2 py-0.5 whitespace-nowrap inline-flex items-center gap-1 text-red-700 bg-red-100 border-red-300">
                                    {MISSED_LABEL}
                                  </span>
                                )}
                                <LeadSourceBadge message={lead.message} />
                                {lead.possibleSpam && (
                                  <span title={`Possible spam: ${lead.possibleSpam}. Still a lead; mark it Not a lead if it is.`}
                                    className="ml-1 text-[11px] font-semibold border rounded-full px-2 py-0.5 whitespace-nowrap text-amber-800 bg-amber-50 border-amber-300">
                                    Possible spam
                                  </span>
                                )}
                                {lead.tier && <span className="ml-1 align-middle"><TierChip tier={lead.tier} /></span>}
                                {/* A customer wrote on WhatsApp and nobody has
                                    answered. The MESSAGE column shows the lead's
                                    FIRST message, so a WhatsApp reply arriving
                                    later left no trace here at all — which is how
                                    a real enquiry sat unanswered while its row sat
                                    in this table looking like every other one. */}
                                {lead.notALead && (
                                  <span title="Marked as not a lead — excluded from every count"
                                    className="ml-1 text-[11px] font-semibold border rounded-full px-2 py-0.5 whitespace-nowrap inline-flex items-center gap-1 text-amber-800 bg-amber-50 border-amber-300">
                                    Not a lead
                                  </span>
                                )}
                                {lead.waWaiting && (
                                  // On a lead that ALREADY came in over WhatsApp
                                  // this badge sat next to an identical one and
                                  // the row read "WhatsApp WhatsApp", which says
                                  // the channel twice and the actual news — that
                                  // nobody has replied — not at all. Say the news.
                                  <span title="The customer's WhatsApp message is the latest one and nobody has replied"
                                    className="ml-1 text-[11px] font-semibold border rounded-full px-2 py-0.5 whitespace-nowrap inline-flex items-center gap-1 text-green-700 bg-green-100 border-green-200">
                                    <MessageCircle size={11} strokeWidth={2} aria-hidden />
                                    {leadSource(lead.message) === 'whatsapp' ? 'Unanswered' : 'WhatsApp'}
                                  </span>
                                )}
                                {/* Who ran the conversation this lead came out of.
                                    The test is the one the Overview chart's "Picked"
                                    line already uses — a session carries an `admin`
                                    row only when a PERSON typed in it — so the badge
                                    and the chart can never tell different stories.
                                    It answers "how many of these did the bot bring in
                                    on its own?" without opening every chat. */}
                                {!isEmailLead && lead.handledBy && (
                                  <span title={lead.handledBy === 'bot'
                                    ? 'The bot handled this conversation — no agent replied in it'
                                    : 'An agent replied in this conversation'}
                                    className={`ml-1 text-[10px] font-semibold border rounded-full px-1.5 py-0.5 whitespace-nowrap ${
                                      lead.handledBy === 'bot'
                                        ? 'text-violet-700 bg-violet-100 border-violet-200'
                                        : 'text-emerald-700 bg-emerald-100 border-emerald-200'}`}>
                                    {lead.handledBy === 'bot' ? 'Bot' : 'Agent'}
                                  </span>
                                )}
                              </td>

                              {/* Contacted? One tick.
                                  It is not a second flag beside the stage — a
                                  separate "contacted" boolean would drift from
                                  the Stage column sitting right next to it
                                  within a day. Ticking moves a New lead to
                                  Contacted; a lead already further along shows
                                  as ticked and cannot be un-ticked here, because
                                  undoing "Quote Sent" from a checkbox is not
                                  something anybody means to do. */}
                              <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                                {(() => {
                                  const stage = lead.stage ?? 'new'
                                  const done = stage !== 'new'
                                  const beyond = done && stage !== 'contacted'
                                  const busy = stagingLeadId === lead.id
                                  return (
                                    <input type="checkbox" checked={done} disabled={beyond || busy}
                                      onChange={() => setLeadStage(lead, done ? 'new' : 'contacted')}
                                      aria-label={done ? `${lead.name || 'This lead'} has been contacted` : `Mark ${lead.name || 'this lead'} as contacted`}
                                      title={beyond
                                        ? `Already at ${CRM_STAGE_LABEL[stage]} — change it in the Stage column`
                                        : done ? 'Contacted. Untick to put it back to New.' : 'Tick when you have contacted this customer'}
                                      className={`h-4 w-4 rounded border-gray-400 accent-green-600 ${beyond || busy ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`} />
                                  )
                                })()}
                              </td>

                              {/* Where the deal has got to. The same value and
                                  the same vocabulary as the pipeline board, so
                                  the two can never disagree. */}
                              <td className="px-3 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                <select value={lead.stage ?? 'new'}
                                  disabled={stagingLeadId === lead.id}
                                  onChange={(e) => setLeadStage(lead, e.target.value as CrmStage)}
                                  aria-label="Deal stage"
                                  title={CRM_STAGE_LABEL[lead.stage ?? 'new']}
                                  className={`max-w-[8.5rem] text-[11px] font-semibold border rounded-full px-2 py-0.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-60 ${CRM_STAGE_STYLE[lead.stage ?? 'new']}`}>
                                  {/* The stages this dashboard has, plus whatever
                                      this lead already carries. */}
                                  {[...new Set([...stagesForWorkspace(workspace), lead.stage ?? 'new'])].map((st) => (
                                    <option key={st} value={st}>{CRM_STAGE_LABEL[st]}</option>
                                  ))}
                                </select>
                                {/* Priority sits under the stage (sports team, 2026-12-08). */}
                                {hasFeature(team, 'priority') && (
                                  <select value={lead.priority ?? ''}
                                    onChange={(e) => setLeadPriority(lead, (e.target.value || null) as LeadPriority | null)}
                                    aria-label="Priority"
                                    title="Priority: Low, Med or High"
                                    className={`mt-1 block max-w-[8.5rem] text-[11px] font-semibold border rounded-full px-2 py-0.5 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${lead.priority ? LEAD_PRIORITY_STYLE[lead.priority] : 'bg-white border-gray-300 text-gray-500'}`}>
                                    <option value="">Priority</option>
                                    {LEAD_PRIORITIES.map((p) => <option key={p} value={p}>{LEAD_PRIORITY_LABEL[p]}</option>)}
                                  </select>
                                )}
                                {lostAskLead?.id === lead.id && (
                                  <LostReasonDialog subject={displayName(lead).real ? displayName(lead).text : 'this lead'}
                                    busy={lostAskLead.busy} error={lostAskLead.err}
                                    onCancel={() => setLostAskLead(null)}
                                    onConfirm={(reason, note) => setLeadStage(lead, 'lost', { reason, note })} />
                                )}
                              </td>
                              {showFirstResponse && <td className="px-3 py-3 whitespace-nowrap"><FirstResponseCell lead={lead} /></td>}

                              <td className="px-3 py-3"><span title={`We have ${score} of the ${SCORE_OUT_OF} details needed to quote: name, email, phone, product, quantity`}
                                className={`text-xs font-bold px-2 py-0.5 rounded-full ${score >= SCORE_OUT_OF ? 'bg-green-100 text-green-600 border border-green-200' : score >= 3 ? 'bg-yellow-100 text-yellow-700 border border-yellow-300' : 'bg-gray-200 text-gray-500'}`}>{score}/{SCORE_OUT_OF}</span></td>
              {/* A plain anchor: normal click, middle-click and cmd-click all
                  behave the way the browser intends, with nothing intercepted. */}
                              <td className="px-3 py-3 text-gray-900 font-medium whitespace-nowrap">
                                {(() => {
                                  const d = displayName(lead)
                                  const inner = <span className={d.real ? '' : 'italic text-gray-500 font-normal'}
                                    title={d.real ? undefined : 'No name was captured for this lead'}>{d.text}</span>
                                  return canRecords ? (
                                    <a href={leadRecordHref(leadRecordId(lead))} onClick={(e) => e.stopPropagation()}
                                      className="hover:underline">{inner}</a>
                                  ) : inner
                                })()}
                              </td>
                              <td className="px-3 py-3 text-blue-600 whitespace-nowrap">{lead.email || '-'}</td>
                              <td className="px-3 py-3 text-gray-700 whitespace-nowrap">{lead.phone || '-'}</td>
                              {/* The row itself opens the details popup now, so a
                                  click here just bubbles up to it. */}
                              <td className="px-3 py-3 text-gray-500 max-w-[150px] truncate" title={cleanLeadMessage(lead.message) !== '-' ? cleanLeadMessage(lead.message) : undefined}>{cleanLeadMessage(lead.message)}</td>
                              <td className="px-3 py-3 text-gray-700 max-w-[120px] truncate" title={product !== '-' ? product : undefined}>{product}</td>
                              <td className="px-3 py-3 text-gray-500 whitespace-nowrap">{quantity}</td>
                              <td className="px-3 py-3 whitespace-nowrap">
                                <span className="text-xs px-2 py-0.5 rounded-full font-medium" style={{ backgroundColor: `${accent}20`, color: accent }}>{siteName}</span>
                              </td>
                              <td className="px-3 py-3 text-gray-500 text-xs whitespace-nowrap">{lead.created_at ? formatDateTime(lead.created_at) : '-'}</td>
                              <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                                {isConfirmingDelete ? (
                                  <div className="flex items-center gap-1">
                                    <span className="text-xs text-gray-700">Delete?</span>
                                    <button onClick={() => deleteLead(lead.id)} disabled={deletingLead} className="text-xs text-red-600 hover:text-red-700 font-semibold">Yes</button>
                                    <span className="text-xs text-gray-500 mx-0.5">·</span>
                                    <button onClick={() => setConfirmLeadDeleteId(null)} className="text-xs text-gray-500 hover:text-gray-600">No</button>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1">
                                    {/* Always visible: the row opens the details
                                        popup now, so the jump to the full CRM
                                        record lives on this button (a real link,
                                        so middle-click works too). */}
                                    {canRecords && (
                                      <a href={leadRecordHref(leadRecordId(lead))}
                                        onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); openLeadRecord(leadRecordId(lead)) }}
                                        className="p-1.5 text-gray-500 hover:text-blue-700 hover:bg-gray-200 rounded-lg transition-colors inline-flex" title="Open the lead record"><Contact size={13} strokeWidth={2} aria-hidden /></a>
                                    )}
                                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                                      {!isEmailLead && (
                                        <button onClick={() => openLeadConversation(lead)} className="p-1.5 text-gray-500 hover:text-blue-700 hover:bg-gray-200 rounded-lg transition-colors" title="Open the chat conversation"><MessageSquare size={13} strokeWidth={2} aria-hidden /></button>
                                      )}
                                      {/* Chat-captured rows (id `cap-<session>`) are synthetic — their
                                          contact lives in chat_logs, not the leads table, so the
                                          edit/delete endpoints have no row to touch. Edit on the CRM
                                          record page instead. */}
                                      {/* Editing and deleting a lead are admin-only on the
                                          server (both endpoints refuse a standard member).
                                          They are hidden here as well, because a button that
                                          fails when pressed is worse than no button: an agent
                                          reported seeing "Delete? Yes" on their own leads and
                                          reasonably assumed they could use it. */}
                                      {userRole === 'admin' && !lead.id.startsWith('cap-') && (<>
                                      <button onClick={() => startEditLead(lead)} className="p-1.5 text-gray-500 hover:text-blue-700 hover:bg-gray-200 rounded-lg transition-colors" title="Edit"><Pencil size={13} strokeWidth={2} aria-hidden /></button>
                                      <button onClick={() => setConfirmLeadDeleteId(lead.id)} className="p-1.5 text-gray-500 hover:text-red-600 hover:bg-gray-200 rounded-lg transition-colors" title="Delete"><Trash2 size={13} strokeWidth={2} aria-hidden /></button>
                                      </>)}
                                    </div>
                                  </div>
                                )}
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
                {/* Pagination */}
                {agentFilteredLeads.length > OVERVIEW_LEADS_PER_PAGE && (
                  <div className="flex items-center justify-between mt-3">
                    <span className="text-xs text-gray-500">
                      Showing {overviewLeadPageClamped * OVERVIEW_LEADS_PER_PAGE + 1}–{Math.min((overviewLeadPageClamped + 1) * OVERVIEW_LEADS_PER_PAGE, agentFilteredLeads.length)} of {agentFilteredLeads.length}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button onClick={() => setOverviewLeadPage(Math.max(0, overviewLeadPageClamped - 1))} disabled={overviewLeadPageClamped === 0}
                        className="px-3 py-1.5 text-xs font-medium bg-white border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"><ChevronLeft size={12} strokeWidth={2} aria-hidden /> Prev</button>
                      <span className="text-xs text-gray-600 px-2">Page {overviewLeadPageClamped + 1} / {overviewLeadPageCount}</span>
                      <button onClick={() => setOverviewLeadPage(Math.min(overviewLeadPageCount - 1, overviewLeadPageClamped + 1))} disabled={overviewLeadPageClamped >= overviewLeadPageCount - 1}
                        className="px-3 py-1.5 text-xs font-medium bg-white border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">Next <ChevronRight size={12} strokeWidth={2} aria-hidden /></button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* ── CONVERSATIONS TAB ── */}
      {tab === 'conversations' && (
        <div className="flex flex-col animate-in" style={{ height: `calc(100dvh - ${headerH}px)` }}>
         <div className="flex flex-1 min-h-0">

          {/* ── Left sidebar: live visitors + waiting chats ──
              Top: live visitors, so an agent can grab someone the moment they're
              on a site. Bottom: the reply queue — every chat whose last message
              is the customer's, oldest wait first (the same chats the alert
              chime rings for). Past visitors/chats live in the Visitors tab. */}
          {(() => {
            // Split live visitors by whether an agent has picked their chat up,
            // so "Assigned" ones sit above the still-free "Unassigned" pool.
            const assignedVisitors = roleVisitors.filter((v) => assignmentBySession[v.session_id])
            const unassignedVisitors = roleVisitors.filter((v) => !assignmentBySession[v.session_id])
            const renderVisitorCard = (v: Visitor) => {
              const accent = SITE_ACCENT[v.site_id] ?? '#16a34a'
              return (
                <button key={v.session_id} onClick={() => openVisitorSession(v)}
                  className="w-full text-left px-3 py-2 border-b border-gray-100 hover:bg-green-50 transition-colors flex items-start gap-2.5"
                  style={{ borderLeft: `3px solid ${accent}` }}>
                  <span className="shrink-0 mt-0.5 text-gray-500" title={[v.device_type, v.browser, v.os].filter(Boolean).join(' · ')}><DeviceIcon d={v.device_type} /></span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-gray-900 truncate">{v.site_name}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {v.visits > 1 && (
                          <span className="text-[9px] font-semibold text-amber-700 bg-amber-100 border border-amber-200 rounded-full px-1.5 py-px inline-flex items-center gap-1" title={`${v.visits} visits — returning visitor`}><Repeat size={8} strokeWidth={2.5} aria-hidden /> {v.visits}</span>
                        )}
                        {/* The live list only ever contains visitors active within the
                            last 60s (server-filtered), so these are genuinely live. */}
                        <span className="text-[10px] text-green-600 font-medium flex items-center gap-1 shrink-0" title={`Last activity ${timeAgo(v.last_seen)}`}>
                          <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />active now
                        </span>
                      </div>
                    </div>
                    {/* Currently viewing */}
                    <div className="text-[11px] text-gray-700 truncate mt-0.5" title={v.page_url ?? undefined}>
                      <span className="text-gray-500">Viewing:</span> {viewingLabel(v)}
                    </div>
                    {/* Location · referrer */}
                    <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                      {v.country && <span className="text-[11px] text-gray-500 truncate">{v.country}</span>}
                      {v.country && <span className="text-[10px] text-gray-500 shrink-0">·</span>}
                      <span className="text-[10px] text-gray-500 truncate" title={v.referrer ?? 'Direct'}>via {cleanReferrer(v.referrer)}</span>
                    </div>
                    <div className="flex items-center justify-between gap-1 mt-0.5">
                      <span className="text-[10px] text-green-600">on site {timeOnSite(v.created_at)}</span>
                      {assignmentBySession[v.session_id] && (
                        <AssignBadge email={assignmentBySession[v.session_id]} me={userEmail} />
                      )}
                    </div>
                  </div>
                </button>
              )
            }
            // On phones the sidebar IS the page until a chat is opened; the
            // chat then takes over with a ← back button. md+ shows both.
            return (
          <div className={`w-full md:w-[300px] flex-shrink-0 border-r border-gray-200 flex-col bg-gray-50 ${selectedSession ? 'hidden md:flex' : 'flex'}`}>
            <div className="px-3 py-2 flex items-center gap-2 bg-green-50 flex-shrink-0 border-b border-gray-200">
              <span className={`w-2 h-2 rounded-full shrink-0 ${roleVisitors.length > 0 ? 'bg-green-500 ring-2 ring-green-200 animate-pulse' : 'bg-gray-300'}`} />
              <p className={`text-[11px] font-semibold uppercase tracking-wider ${roleVisitors.length > 0 ? 'text-green-600' : 'text-gray-500'}`}>
                {roleVisitors.length > 0 ? `${roleVisitors.length} Live ${roleVisitors.length === 1 ? 'Visitor' : 'Visitors'}` : 'No live visitors'}
              </p>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto">
              {roleVisitors.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full text-center px-4 py-8 animate-in">
                  <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center mb-2 text-gray-500"><Eye size={18} strokeWidth={2} aria-hidden /></div>
                  <p className="text-sm text-gray-700 font-medium">Nobody on your sites right now</p>
                  <p className="text-xs text-gray-500 mt-0.5">Live visitors appear here the moment they land. Past visitors &amp; chats are in the Visitors tab.</p>
                </div>
              ) : (
                <>
                  {/* Assigned — chats an agent has already picked up. Only shown
                      once at least one is claimed, so it stays out of the way. */}
                  {assignedVisitors.length > 0 && (
                    <>
                      <div className="px-3 py-1.5 bg-green-50 border-b border-green-100 flex items-center gap-1.5 sticky top-0 z-[1]">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-green-700 inline-flex items-center gap-1"><Check size={10} strokeWidth={2.5} aria-hidden /> Currently served</span>
                        <span className="text-[10px] text-green-600">({assignedVisitors.length})</span>
                      </div>
                      {assignedVisitors.map(renderVisitorCard)}
                    </>
                  )}
                  {/* Unassigned — still up for grabs. Always labelled so agents
                      can always see which chats nobody has picked up yet. */}
                  {unassignedVisitors.length > 0 && (
                    <div className="px-3 py-1.5 bg-gray-100 border-b border-gray-200 flex items-center gap-1.5 sticky top-0 z-[1]">
                      <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500 inline-flex items-center gap-1"><Eye size={11} strokeWidth={2} aria-hidden /> Active visitors</span>
                      <span className="text-[10px] text-gray-400">({unassignedVisitors.length})</span>
                    </div>
                  )}
                  {unassignedVisitors.map(renderVisitorCard)}
                </>
              )}
            </div>
          </div>
            )
          })()}

          {/* ── Right panel ── */}
          <div className={`flex-1 flex-col min-w-0 ${selectedSession ? 'flex' : 'hidden md:flex'}`}>
            {!selectedSession ? (
              <div className="flex-1 flex items-center justify-center">
                <div className="text-center px-8 max-w-xs animate-in">
                  <div className="w-12 h-12 rounded-xl bg-gray-100 flex items-center justify-center mx-auto mb-3 border border-gray-200">
                    <svg viewBox="0 0 24 24" className="w-6 h-6 fill-gray-300"><path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/></svg>
                  </div>
                  <p className="text-gray-700 font-medium text-sm mb-1">Select a conversation</p>
                  <p className="text-gray-500 text-xs leading-relaxed">Click a live visitor or a waiting chat on the left, or find past visitors and chats in the Visitors tab.</p>
                </div>
              </div>
            ) : (
              <>
                {/* Conversation header */}
                <div className="px-3 sm:px-5 py-3 border-b border-gray-200 bg-white flex items-center justify-between flex-shrink-0">
                  <div className="flex items-center gap-2 sm:gap-3 min-w-0">
                    <button onClick={() => setSelectedSession(null)}
                      className="md:hidden shrink-0 p-1.5 -ml-1 rounded-lg text-gray-600 hover:bg-gray-100 text-lg leading-none" title="Back to list">←</button>
                    <SiteIcon siteId={selectedSession.site_id} name={selectedSession.site_name} size={32} accent={SITE_ACCENT[selectedSession.site_id] ?? accentColor} />
                    <div className="min-w-0">
                      <p className="font-semibold text-gray-900 text-sm">{selectedSession.site_name}</p>
                      <p className="text-[10px] text-gray-500 font-mono truncate">{selectedSession.session_id}</p>
                    </div>
                    {/* Additive: opening the CRM record is a separate link —
                        clicking the conversation itself behaves exactly as before. */}
                    {canRecords && <a href={leadRecordHref(selectedSession.session_id)}
                      title="Open the full lead record — stage, notes, deal value, activity"
                      className="shrink-0 text-[11px] font-medium px-2 py-1 rounded-lg border border-gray-200 bg-white text-gray-600 hover:text-gray-900 hover:bg-gray-100 transition-colors whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5"><Contact size={12} strokeWidth={2} aria-hidden /> Open record</span>
                    </a>}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    {/* Assignment control — pick up / release / take over a chat
                        so agents don't answer the same visitor at once. */}
                    {(() => {
                      const assignee = selectedSession.assignedTo
                      if (!assignee) {
                        return (
                          <button onClick={() => claimSession(true)} disabled={claimingSession}
                            title="Pick up this chat so other agents know you're handling it"
                            className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-green-300 bg-green-50 text-green-700 hover:bg-green-100 transition-colors disabled:opacity-50 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5"><UserPlus size={12} strokeWidth={2} aria-hidden /> Assign to me</span>
                          </button>
                        )
                      }
                      if (assignee === userEmail) {
                        return (
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-green-200 bg-green-100 text-green-700 whitespace-nowrap inline-flex items-center gap-1.5"><Check size={12} strokeWidth={2.5} aria-hidden /> You have this</span>
                            <button onClick={() => claimSession(false)} disabled={claimingSession}
                              title="Release this chat back to the unassigned pool"
                              className="text-[11px] text-gray-500 hover:text-gray-800 underline disabled:opacity-50">Release</button>
                          </div>
                        )
                      }
                      return (
                        <div className="flex items-center gap-1.5">
                          <span title={`${assignee} is handling this chat`}
                            className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-amber-200 bg-amber-100 text-amber-700 whitespace-nowrap"><span className="inline-flex items-center gap-1.5"><UserRound size={11} strokeWidth={2} aria-hidden /> {agentShort(assignee)} has this</span></span>
                          <button onClick={() => claimSession(true)} disabled={claimingSession}
                            title={`Take this chat over from ${assignee}`}
                            className="text-[11px] text-gray-500 hover:text-gray-800 underline disabled:opacity-50">Take over</button>
                        </div>
                      )
                    })()}
                    <span className="w-px h-5 bg-gray-200" />
                    <button onClick={() => setTranslateOn((v) => !v)}
                      title="Show English translations of non-English visitor messages"
                      className={`text-xs font-medium px-2.5 py-1 rounded-lg border transition-colors flex items-center gap-1.5 ${
                        translateOn ? 'bg-indigo-100 text-indigo-700 border-indigo-300' : 'bg-gray-200 text-gray-500 border-gray-300 hover:text-gray-700'
                      }`}>
                      <Languages size={12} strokeWidth={2} aria-hidden /> Translate{translateOn ? ' on' : ''}
                    </button>
                    {/* Download the transcript — a real link so it saves like any
                        file. Sports (the `chatpdf` feature) gets a PDF by default
                        with the HTML variant beside it (HTML renders emoji and
                        non-Latin text the PDF fonts cannot); packaging keeps its
                        original single self-contained HTML download, untouched.
                        The API route enforces the same gate server-side. */}
                    <a href={`/api/admin/chat-download?sessionId=${encodeURIComponent(selectedSession.session_id)}`} download
                      title={hasFeature(team, 'chatpdf')
                        ? 'Download this chat as a PDF, images included'
                        : 'Download this chat as an HTML file, images included'}
                      className="text-xs font-medium px-2.5 py-1 rounded-lg border border-gray-300 bg-gray-200 text-gray-500 hover:text-gray-700 transition-colors flex items-center gap-1.5">
                      <Download size={12} strokeWidth={2} aria-hidden /> {hasFeature(team, 'chatpdf') ? 'PDF' : 'Download'}
                    </a>
                    {hasFeature(team, 'chatpdf') && (
                      <a href={`/api/admin/chat-download?sessionId=${encodeURIComponent(selectedSession.session_id)}&format=html`} download
                        title="Download this chat as an HTML file instead (renders emoji and non-English text)"
                        className="text-[11px] text-gray-500 hover:text-gray-800 underline">HTML</a>
                    )}
                    {/* Global kill switch on: there is no bot to toggle and no
                        bot/AI wording should appear anywhere — show nothing. */}
                    {!botGlobalOff && (
                      <>
                        <span className="w-px h-5 bg-gray-200" />
                        <span className={`text-xs font-medium ${botEffectivelyActive ? 'text-blue-600' : 'text-gray-500'}`}>Bot</span>
                        <button onClick={toggleMode} disabled={togglingMode}
                          className={`relative w-10 h-5 rounded-full transition-colors focus:outline-none ${botEffectivelyActive ? 'bg-blue-600' : 'bg-orange-500'}`}>
                          <span className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white shadow transition-transform ${botEffectivelyActive ? 'translate-x-0' : 'translate-x-5'}`} />
                        </button>
                        <span className={`text-xs font-medium ${!botEffectivelyActive ? 'text-orange-600' : 'text-gray-500'}`}>Human</span>
                        {scheduledBotOff && selectedSession.mode === 'bot' ? (
                          <span className="text-[10px] bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full border border-indigo-200" title="The packaging bot is off on this schedule — replies are human-only right now"><span className="inline-flex items-center gap-1"><Moon size={10} strokeWidth={2} aria-hidden /> Bot off (scheduled)</span></span>
                        ) : selectedSession.mode === 'human' ? (
                          <span className="text-[10px] bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full border border-orange-200">AI off</span>
                        ) : null}
                      </>
                    )}
                  </div>
                </div>

                {/* Messages area */}
                <div ref={messagesScrollRef} onScroll={handleMessagesScroll}
                  className="flex-1 overflow-y-auto overscroll-contain px-5 py-4 bg-gray-50 space-y-1">
                  {messageDates.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-full text-center">
                      {messagesLoading ? (
                        <div className="w-5 h-5 border-2 border-gray-300 border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <p className="text-gray-500 text-sm">No messages yet</p>
                      )}
                    </div>
                  ) : messageDates.map((msg) => {
                    const isUser = msg.role === 'user'
                    const isAdmin = msg.role === 'admin'
                    const showDate = (msg as typeof msg & { showDate?: boolean; dateLabel?: string }).showDate
                    const dateLabel = (msg as typeof msg & { dateLabel?: string }).dateLabel
                    const dateDivider = showDate && (
                      <div className="flex items-center gap-3 my-4">
                        <div className="flex-1 h-px bg-gray-200" />
                        <span className="text-[11px] text-gray-500 font-medium px-2">{dateLabel}</span>
                        <div className="flex-1 h-px bg-gray-200" />
                      </div>
                    )
                    // The widget's contact-info form doesn't post as a normal
                    // chat message (it's a structured submission, not typed
                    // text) — without this marker an agent reading the
                    // transcript has no way to know the visitor ever handed
                    // over their email at all.
                    if (msg.role === LEAD_CAPTURE_ROLE) {
                      const lead = parseLeadCapture(msg.message)
                      if (!lead) return null
                      // A manual mark has no contact info at all, so there's no
                      // visitor bubble to draw — show it as a centered note
                      // instead, making clear it was the admin's call and not
                      // something the visitor actually submitted.
                      if (lead.manual) {
                        return (
                          <div key={msg.id}>
                            {dateDivider}
                            <div className="flex justify-center mb-2">
                              <span className="text-[10px] text-amber-800 bg-amber-100 border border-amber-300 rounded-full px-2.5 py-1">
                                <span className="inline-flex items-center gap-1.5"><Pin size={10} strokeWidth={2} aria-hidden /> Marked as a lead by an admin · {formatTime(msg.created_at)}</span>
                              </span>
                            </div>
                          </div>
                        )
                      }
                      const lines = [lead.name, lead.email, lead.phone].filter(Boolean).join('\n')
                      return (
                        <div key={msg.id}>
                          {dateDivider}
                          <div className="flex flex-col mb-2 items-end">
                            <div className="flex items-center gap-1.5 mb-1 px-1">
                              <span className="text-[11px] text-gray-500">Visitor</span>
                              <span className="text-[10px] text-gray-500">{formatTime(msg.created_at)}</span>
                            </div>
                            <div className="max-w-sm lg:max-w-md xl:max-w-lg px-4 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap shadow-sm bg-gray-200 text-gray-900 rounded-tr-sm border border-gray-300">
                              {lines}
                            </div>
                          </div>
                        </div>
                      )
                    }
                    const file = parseAttachment(msg.message)
                    return (
                      <div key={msg.id}>
                        {dateDivider}
                        <div className={`flex flex-col mb-2 ${isUser ? 'items-end' : 'items-start'}`}>
                          <div className="flex items-center gap-1.5 mb-1 px-1">
                            {!isUser && <span className={`text-[11px] font-semibold ${isAdmin ? 'text-orange-600' : 'text-blue-600'}`} title={isAdmin && msg.author ? msg.author : undefined}><span className="inline-flex items-center gap-1">{isAdmin
                              ? <><User size={10} strokeWidth={2.5} aria-hidden /> {msg.author ? agentShort(msg.author) : 'Agent'}</>
                              : botGlobalOff
                                ? <><MessageSquare size={10} strokeWidth={2.5} aria-hidden /> Auto-reply</>
                                : <><Bot size={10} strokeWidth={2.5} aria-hidden /> Bot</>}</span></span>}
                            {isUser && <span className="text-[11px] text-gray-500">Visitor</span>}
                            <span className="text-[10px] text-gray-500">{formatTime(msg.created_at)}</span>
                          </div>
                          {file ? (
                            <div className={`max-w-sm lg:max-w-md xl:max-w-lg rounded-2xl overflow-hidden shadow-sm border ${
                              isUser ? 'border-gray-300 rounded-tr-sm' : isAdmin ? 'border-amber-300 rounded-tl-sm' : 'border-gray-200 rounded-tl-sm'
                            }`}>
                              {isImageMime(file.mime) ? (
                                <a href={file.url} target="_blank" rel="noopener noreferrer" title={file.name}>
                                  {/* eslint-disable-next-line @next/next/no-img-element */}
                                  <img src={file.url} alt={file.name} className="block max-h-64 w-auto object-contain bg-gray-100" />
                                </a>
                              ) : (
                                <a href={file.url} target="_blank" rel="noopener noreferrer"
                                  className="flex items-center gap-2.5 px-4 py-3 bg-gray-100 hover:bg-gray-200 transition-colors">
                                  <span className="shrink-0 text-gray-500"><FileText size={24} strokeWidth={1.75} aria-hidden /></span>
                                  <span className="min-w-0">
                                    <span className="block text-sm text-blue-700 underline truncate max-w-[200px]">{file.name}</span>
                                    <span className="block text-[10px] text-gray-500">{file.size ? `${(file.size / 1024 / 1024).toFixed(1)} MB · ` : ''}Download</span>
                                  </span>
                                </a>
                              )}
                            </div>
                          ) : (
                            <div className={`max-w-sm lg:max-w-md xl:max-w-lg px-4 py-2.5 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap shadow-sm ${
                              isUser
                                ? 'bg-gray-200 text-gray-900 rounded-tr-sm border border-gray-300'
                                : isAdmin
                                ? 'bg-amber-100 text-amber-900 rounded-tl-sm border border-amber-300'
                                : 'bg-gray-100 text-gray-900 rounded-tl-sm border border-gray-200'
                            }`}>
                              {msg.message}
                            </div>
                          )}
                          {/* An assistant reply can be marked as a mistake (packaging only; lib/botmistake.ts). */}
                          {workspace === 'packaging' && !isUser && !isAdmin && !file && msg.role === 'assistant' && selectedSession && (
                            <MarkMistake sessionId={selectedSession.session_id} messageId={msg.id} />
                          )}
                          {/* Language detection + translation (visitor text messages only) */}
                          {isUser && !file && (() => {
                            const a = msgAnalysis[msg.id]
                            if (!a || a.isEnglish) return null
                            return (
                              <div className="mt-1 flex flex-col items-end gap-1 max-w-sm lg:max-w-md xl:max-w-lg">
                                <span className="text-[10px] text-indigo-600 bg-indigo-50 border border-indigo-200 rounded-full px-2 py-0.5">
                                  Detected: {a.langName}
                                </span>
                                {translateOn && (
                                  <div className="px-3 py-2 rounded-2xl rounded-tr-sm text-sm leading-relaxed whitespace-pre-wrap bg-indigo-50 border border-indigo-200 text-indigo-950">
                                    <span className="block text-[10px] uppercase tracking-wide text-indigo-700 mb-0.5">English</span>
                                    {a.english}
                                  </div>
                                )}
                              </div>
                            )
                          })()}
                        </div>
                      </div>
                    )
                  })}
                  {sending && (
                    <div className="flex items-start gap-2 mb-2">
                      <div className="bg-gray-100 border border-gray-200 rounded-2xl rounded-tl-sm px-4 py-3 flex items-center gap-1.5">
                        <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                        <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                        <span className="w-1.5 h-1.5 bg-gray-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                      </div>
                    </div>
                  )}
                  {visitorTyping && (
                    <div className="flex flex-col items-end mb-2 animate-in">
                      <div className="bg-gray-200 border border-gray-300 rounded-2xl rounded-tr-sm px-4 py-3 flex items-center gap-1.5">
                        <span className="text-[11px] text-gray-500 mr-1">Visitor is typing</span>
                        <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                        <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                        <span className="w-1.5 h-1.5 bg-gray-500 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                      </div>
                    </div>
                  )}
                </div>

                {/* Reply input */}
                <div className="px-4 py-3 border-t border-gray-200 bg-white flex-shrink-0">
                  {/* Hard lock — this chat belongs to another agent. Messaging is
                      blocked (below) until you take over; you can still read it. */}
                  {lockedByOther && (
                    <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2 flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5"><Lock size={12} strokeWidth={2} aria-hidden /> <b>{agentShort(selectedSession.assignedTo)}</b> is handling this chat — you can view but not message.</span>
                      <button onClick={() => claimSession(true)} disabled={claimingSession}
                        className="shrink-0 font-semibold text-amber-900 underline hover:text-amber-700 disabled:opacity-50">Take over</button>
                    </div>
                  )}
                  {botEffectivelyActive ? (
                    <p className="text-[11px] text-blue-700 mb-2 flex items-center gap-1.5">
                      <Bot size={13} strokeWidth={2} aria-hidden /> Bot is active — toggle to Human to reply, or send a file to take over
                    </p>
                  ) : !botGlobalOff && scheduledBotOff && selectedSession.mode === 'bot' ? (
                    <p className="text-[11px] text-indigo-700 mb-2 flex items-center gap-1.5">
                      <Moon size={13} strokeWidth={2} aria-hidden /> Bot is off (scheduled) — human only. The bot won&apos;t reply right now; type to respond.
                    </p>
                  ) : null}
                  {/* Quick replies: one-tap canned openers/answers the agent can
                      drop into the box and Send. Shown while the box is empty (so
                      they don't get in the way once the agent starts typing). The
                      first is product-aware from the page the visitor is on. */}
                  {!lockedByOther && !botEffectivelyActive && !replyText.trim() && (() => {
                    const v = visitors.find((x) => x.session_id === selectedSession.session_id)
                    const product = (v?.page_title || '').split(/ [|\-–—] |·/)[0].trim()
                    const hasProduct = !!product && product.length >= 3 && product.length <= 70
                    // `text` is the button label AND what gets inserted; there
                    // was also an emoji `label` here that nothing ever rendered.
                    const quicks: { text: string }[] = [
                      hasProduct
                        ? { text: `Hi! Are you looking for ${product}?` }
                        : { text: 'Hi! How can I help you today?' },
                      { text: 'Would you like a quick quote? Please share your size and quantity.' },
                      { text: 'We offer custom printing and design support. Would you like the details?' },
                      { text: 'We offer free shipping and design support on all orders.' },
                      { text: 'Happy to help with sizes, quantities, or pricing — what do you need?' },
                    ]
                    return (
                      <div className="flex flex-col gap-1 mb-2 max-h-40 overflow-y-auto">
                        {quicks.map((q, i) => (
                          <button key={i} onClick={() => setReplyText(q.text)} title="Click to insert, then Send"
                            className="text-[11px] text-left px-2.5 py-1.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors leading-snug">
                            {q.text}
                          </button>
                        ))}
                      </div>
                    )
                  })()}
                  {uploadError && (
                    <p className="text-[11px] text-red-600 mb-2">{uploadError}</p>
                  )}
                  {visitorLang && (
                    <label className="flex items-center gap-1.5 mb-2 text-[11px] text-indigo-700 cursor-pointer select-none w-fit">
                      <input type="checkbox" checked={translateOut} onChange={(e) => setTranslateOut(e.target.checked)}
                        className="rounded accent-indigo-500 cursor-pointer" />
                      <Languages size={12} strokeWidth={2} aria-hidden /> Translate my reply to {visitorLang} before sending
                    </label>
                  )}
                  <div className="flex gap-2">
                    <input ref={replyFileRef} type="file" className="hidden"
                      accept="image/jpeg,image/png,image/gif,image/webp,image/svg+xml,application/pdf"
                      onChange={(e) => { const f = e.target.files?.[0]; if (f) uploadReplyFile(f); e.target.value = '' }} />
                    <button
                      onClick={() => replyFileRef.current?.click()}
                      disabled={uploadingFile || lockedByOther}
                      title={lockedByOther ? 'Locked — take over to send' : 'Attach a file'}
                      className="px-3 py-2 bg-gray-100 border border-gray-300 text-gray-700 rounded-xl text-sm hover:bg-gray-200 hover:text-gray-900 transition-colors disabled:opacity-40 disabled:cursor-not-allowed self-center"
                    >
                      {uploadingFile ? '…' : <Paperclip size={16} strokeWidth={2} aria-hidden />}
                    </button>
                    <textarea
                      value={replyText}
                      onChange={(e) => {
                        setReplyText(e.target.value)
                        // Engaging (typing) claims + LOCKS an unassigned chat to
                        // this agent, so nobody else can message it.
                        if (selectedSession && e.target.value.trim() && !selectedSession.assignedTo) claimIfFree(selectedSession)
                        // Throttled "agent is typing" ping → shows dots in the widget.
                        const now = Date.now()
                        if (selectedSession && e.target.value.trim() && now - lastAgentTypingPing.current > 3000) {
                          lastAgentTypingPing.current = now
                          fetch('/api/admin/typing', {
                            method: 'POST', headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ sessionId: selectedSession.session_id }),
                          }).catch(() => {})
                        }
                      }}
                      onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendReply() } }}
                      placeholder={lockedByOther ? `${agentShort(selectedSession.assignedTo)} is handling this — take over to reply` : botEffectivelyActive ? 'Switch to Human to reply' : 'Type a reply…'}
                      disabled={botEffectivelyActive || sending || lockedByOther}
                      rows={2}
                      className="flex-1 bg-white border-2 border-orange-500 rounded-xl px-3 py-2.5 text-sm text-gray-900 placeholder-gray-400 resize-none focus:outline-none focus:border-orange-600 focus:ring-2 focus:ring-orange-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    />
                    <button
                      onClick={sendReply}
                      disabled={!replyText.trim() || sending || botEffectivelyActive || lockedByOther}
                      className="px-5 py-2.5 bg-orange-600 text-white rounded-xl text-sm font-semibold shadow-sm hover:bg-orange-700 active:bg-orange-800 transition-colors disabled:bg-orange-300 disabled:cursor-not-allowed self-center"
                    >
                      Send
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>

          {/* ── Visitor detail panel ── */}
          {selectedSession && (
            <aside className="hidden lg:block w-[320px] xl:w-[360px] flex-shrink-0 border-l border-gray-200 bg-gray-50 overflow-y-auto">
              <div className="px-4 py-3 border-b border-gray-200 bg-white sticky top-0 backdrop-blur z-10 flex items-center gap-2">
                <span className="text-gray-500"><DeviceIcon d={visitorDetail?.technical.device_type ?? null} /></span>
                <div className="min-w-0">
                  {/* Once an agent saves a contact name, show it here instead of
                      the generic "Visitor details" so this reads as the customer. */}
                  <p className="text-sm font-semibold text-gray-900 leading-tight truncate">
                    {visitorDetail?.contact?.name?.trim() || 'Visitor details'}
                  </p>
                  <p className="text-[10px] text-gray-500 font-mono truncate">{selectedSession.session_id}</p>
                </div>
              </div>

              {detailLoading && !visitorDetail ? (
                <div className="flex items-center gap-2 px-4 py-8 text-gray-500 text-xs">
                  <div className="w-3.5 h-3.5 border-2 border-gray-300 border-t-gray-300 rounded-full animate-spin" />
                  Loading visitor…
                </div>
              ) : (
                <div className="p-4 space-y-5">

                  {/* Tags */}
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-700 mb-2">Tags</h3>
                    {tags.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {tags.map((t) => (
                          <span key={t} className="group/tag inline-flex items-center gap-1 text-[11px] pl-2 pr-1 py-0.5 rounded-full text-gray-900"
                            style={{ backgroundColor: `${accentColor}cc` }}>
                            {t}
                            <button onClick={() => removeTag(t)} title="Remove tag"
                              className="w-3.5 h-3.5 inline-flex items-center justify-center rounded-full hover:bg-gray-100 text-gray-500 hover:text-gray-900 leading-none">×</button>
                          </span>
                        ))}
                      </div>
                    )}
                    <input
                      value={tagInput}
                      onChange={(e) => setTagInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); addTag(tagInput) }
                        else if (e.key === 'Backspace' && !tagInput && tags.length) removeTag(tags[tags.length - 1])
                      }}
                      placeholder="Add a tag, press Enter…"
                      className="w-full bg-white border border-gray-300 rounded-lg px-2.5 py-2 text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-400" />
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {['hot lead', 'got email', 'follow up', 'spam'].filter((q) => !tags.some((t) => t.toLowerCase() === q)).map((q) => (
                        <button key={q} onClick={() => addTag(q)}
                          className="text-[10px] px-2 py-0.5 rounded-full bg-white border border-gray-300 text-gray-500 hover:text-gray-700 hover:border-gray-400 transition-colors">
                          + {q}
                        </button>
                      ))}
                    </div>
                  </section>

                  {/* Contact (editable) */}
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-700 mb-2">Contact</h3>
                    <div className="space-y-2">
                      <input value={contactForm.name} onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                        placeholder="Name"
                        className="w-full bg-white border border-gray-300 rounded-lg px-2.5 py-2 text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-400" />
                      <input value={contactForm.email} onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                        placeholder="Email" type="email"
                        className="w-full bg-white border border-gray-300 rounded-lg px-2.5 py-2 text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-400" />
                      <input value={contactForm.phone} onChange={(e) => setContactForm({ ...contactForm, phone: e.target.value })}
                        placeholder="Phone"
                        className="w-full bg-white border border-gray-300 rounded-lg px-2.5 py-2 text-xs text-gray-900 placeholder-gray-400 focus:outline-none focus:border-gray-400" />
                      <textarea value={contactForm.notes} onChange={(e) => setContactForm({ ...contactForm, notes: e.target.value })}
                        placeholder="Notes…" rows={3}
                        className="w-full bg-white border border-gray-300 rounded-lg px-2.5 py-2 text-xs text-gray-900 placeholder-gray-400 resize-none focus:outline-none focus:border-gray-400" />
                      <div className="flex items-center gap-2">
                        <button onClick={saveContact} disabled={savingContact}
                          className="px-3 py-1.5 rounded-lg text-xs font-medium text-gray-900 disabled:opacity-50 transition-colors"
                          style={{ backgroundColor: accentColor }}>
                          {savingContact ? 'Saving…' : 'Save contact'}
                        </button>
                        {contactSaved && <span className="text-[11px] text-green-600 inline-flex items-center gap-1"><Check size={11} strokeWidth={2.5} aria-hidden /> Saved</span>}
                      </div>
                      {userRole === 'admin' && (
                        <div className="pt-2 mt-2 border-t border-gray-200">
                          <div className="flex items-center gap-2">
                            <button onClick={markAsLead} disabled={markingLead}
                              className="px-3 py-1.5 rounded-lg text-xs font-medium text-amber-800 bg-amber-100 border border-amber-300 hover:bg-amber-200 disabled:opacity-50 transition-colors">
                              <span className="inline-flex items-center gap-1.5"><Pin size={12} strokeWidth={2} aria-hidden /> {markingLead ? 'Marking…' : 'Mark as lead'}</span>
                            </button>
                            {leadMarked === 'new' && <span className="text-[11px] text-green-600 inline-flex items-center gap-1"><Check size={11} strokeWidth={2.5} aria-hidden /> Counted as a lead</span>}
                            {leadMarked === 'already' && <span className="text-[11px] text-gray-500">Already counted — no change</span>}
                          </div>
                          <p className="text-[10px] text-gray-500 mt-1">For when the customer clearly became a lead (e.g. &quot;I emailed you&quot;) without ever typing their email into the chat. Counts toward Billing with no contact info attached.</p>
                          {markLeadError && <p className="text-[10px] text-red-600 mt-1">{markLeadError}</p>}
                        </div>
                      )}
                    </div>
                  </section>

                  {/* Stats row */}
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-700 mb-2">Activity</h3>
                    <div className="grid grid-cols-3 gap-2">
                      {[
                        { label: 'Visits', value: visitorDetail?.stats.visits ?? '—' },
                        { label: 'Chats', value: visitorDetail?.stats.chats ?? '—' },
                        { label: 'On site', value: formatDuration(visitorDetail?.stats.first_seen ?? null, visitorDetail?.stats.last_seen ?? null) },
                      ].map((s) => (
                        <div key={s.label} className="bg-gray-100 border border-gray-200 rounded-lg px-2 py-2.5 text-center">
                          <p className="text-base font-bold text-gray-900 leading-tight">{s.value}</p>
                          <p className="text-[10px] text-gray-500 mt-0.5">{s.label}</p>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* This visitor's earlier conversations, openable. The Chats
                      tile above counts only THIS session; a returning customer's
                      history lived in older sessions nobody could reach without
                      hunting the Conversations list by eye. */}
                  {visitorDetail?.previousChats && visitorDetail.previousChats.length > 0 && (
                    <section>
                      <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-700 mb-2">
                        Previous chats <span className="text-gray-500 normal-case font-normal">· {visitorDetail.previousChats.length}</span>
                      </h3>
                      <div className="space-y-1.5">
                        {visitorDetail.previousChats.map((c) => (
                          <button key={c.session_id}
                            onClick={() => openConversationBySession({ sessionId: c.session_id, siteId: visitorDetail.site_id, preview: '', lastAt: c.last_at ?? '' })}
                            title="Open this earlier conversation"
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 bg-gray-100 hover:bg-gray-200 border border-gray-200 rounded-lg text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                            <span className="inline-flex items-center gap-1.5 text-xs text-gray-800">
                              <MessageSquare size={12} strokeWidth={2} className="text-gray-500 shrink-0" aria-hidden />
                              {c.last_at ? formatDateTime(c.last_at) : 'Earlier chat'}
                            </span>
                            <span className="text-[10px] text-gray-500 tabular-nums shrink-0">{c.messages} msg{c.messages !== 1 ? 's' : ''}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Visitor path */}
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-700 mb-2">
                      Visitor path {visitorDetail && visitorDetail.path.length > 0 && <span className="text-gray-500 normal-case font-normal">· {visitorDetail.path.length} page{visitorDetail.path.length !== 1 ? 's' : ''}</span>}
                    </h3>
                    {!visitorDetail || visitorDetail.path.length === 0 ? (
                      <p className="text-xs text-gray-500">No page history captured yet</p>
                    ) : (
                      <ol className="relative border-l border-gray-300 ml-1.5 space-y-3">
                        {visitorDetail.path.map((p, i) => (
                          <li key={i} className="ml-3.5 relative">
                            <span className="absolute -left-[1.18rem] top-1 w-2 h-2 rounded-full" style={{ backgroundColor: accentColor }} />
                            {/* The page itself, openable. An agent reading a
                                path is usually trying to see what the customer
                                was looking at; the URL was only in a tooltip,
                                so getting there meant retyping it. New tab, so
                                the conversation they are in the middle of does
                                not go away. */}
                            {p.url ? (
                              <a href={p.url} target="_blank" rel="noopener noreferrer"
                                title={`Open ${p.url}`}
                                className="text-xs text-blue-700 hover:text-blue-900 hover:underline leading-snug break-words inline-flex items-start gap-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded">
                                <span>{pageLabel(p)}</span>
                                <ExternalLink size={11} strokeWidth={2} className="mt-0.5 shrink-0 opacity-60" aria-hidden />
                              </a>
                            ) : (
                              <p className="text-xs text-gray-800 leading-snug break-words">{pageLabel(p)}</p>
                            )}
                            <div className="flex items-center gap-1.5 mt-0.5">
                              <span className="text-[10px] text-gray-500">{i + 1}.</span>
                              {p.at && <span className="text-[10px] text-gray-500">{formatDateTime(p.at)}</span>}
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>

                  {/* Technical info */}
                  <section>
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-700 mb-2">Technical</h3>
                    <dl className="space-y-1.5">
                      {[
                        { label: 'Location', value: [visitorDetail?.technical.country, visitorDetail?.technical.city].filter(Boolean).join(' · ') },
                        { label: 'Browser', value: visitorDetail?.technical.browser },
                        { label: 'Platform', value: visitorDetail?.technical.os },
                        { label: 'Device', value: visitorDetail?.technical.device_type },
                        { label: 'IP', value: visitorDetail?.technical.ip },
                        { label: 'Referrer', value: visitorDetail ? cleanReferrer(visitorDetail.technical.referrer) : null },
                      ].map((row) => (
                        <div key={row.label} className="flex items-start justify-between gap-3">
                          <dt className="text-[11px] text-gray-500 shrink-0">{row.label}</dt>
                          <dd className="text-[11px] text-gray-800 text-right break-all">{row.value || '—'}</dd>
                        </div>
                      ))}
                    </dl>
                  </section>

                  {/* Ban a spam/bot visitor by IP. Open to agents too, since
                      dealing with a spammer is their job and waiting for an
                      admin leaves it on the widget; the block is scoped to this
                      workspace's own sites and is reversible by anyone here. */}
                  {visitorDetail?.technical.ip && (
                    <section>
                      {blockedIps.includes(visitorDetail.technical.ip) ? (
                        <button onClick={() => toggleIpBlock(visitorDetail!.technical.ip!, false)}
                          className="w-full text-xs font-semibold px-3 py-2 rounded-lg border border-gray-300 bg-gray-100 text-gray-700 hover:bg-gray-200 transition-colors">
                          <span className="inline-flex items-center gap-1.5"><Check size={12} strokeWidth={2.5} aria-hidden /> Blocked — tap to unban</span>
                        </button>
                      ) : (
                        <button onClick={() => { const ip = visitorDetail!.technical.ip!; if (confirm(`Ban this visitor (IP ${ip})?\n\nThey won't be able to load the widget or chat on any of your sites. Use for spam / bots.`)) toggleIpBlock(ip, true) }}
                          className="w-full text-xs font-semibold px-3 py-2 rounded-lg border border-red-300 bg-red-50 text-red-700 hover:bg-red-100 transition-colors">
                          <span className="inline-flex items-center gap-1.5"><Ban size={12} strokeWidth={2} aria-hidden /> Ban visitor (spam / bot)</span>
                        </button>
                      )}
                      <p className="text-[10px] text-gray-500 mt-1.5 leading-relaxed">Blocks this IP across all sites — takes effect within a minute. Admins only.</p>
                    </section>
                  )}
                </div>
              )}
            </aside>
          )}
         </div>

          {/* ── My open chats tab bar (Zendesk-style) ──
              One tab per chat THIS agent is CURRENTLY handling: assigned to them
              AND either the visitor is live right now OR they exchanged a message
              in the last 15 min. This keeps last-night's finished chats out of the
              bar. Click to switch — reuses the single chat panel above, so only
              the open chat polls messages (no extra DB load). A red dot marks a
              chat whose last message is the customer's and isn't the one open. */}
          {(() => {
            const RECENT = 15 * 60 * 1000
            const liveIds = new Set(roleVisitors.map((v) => v.session_id))
            // The chat you're viewing always stays in the bar while it's open,
            // even if the visitor briefly goes idle, so it can't vanish mid-reply.
            const myChats = roleSessions
              .filter((s) => s.assignedTo === userEmail && (
                liveIds.has(s.session_id) ||
                s.session_id === selectedSession?.session_id ||
                Date.now() - new Date(s.last_at).getTime() <= RECENT))
              .sort((a, b) => new Date(b.last_at).getTime() - new Date(a.last_at).getTime())
            if (myChats.length === 0) return null
            return (
              <div className="flex items-stretch gap-1 px-2 py-1.5 border-t border-gray-200 bg-gray-100 overflow-x-auto flex-shrink-0">
                <span className="flex items-center text-[10px] font-semibold uppercase tracking-wider text-gray-500 px-2 shrink-0 gap-1"><MessageSquare size={11} strokeWidth={2} aria-hidden /> My chats ({myChats.length})</span>
                {myChats.map((s) => {
                  const active = selectedSession?.session_id === s.session_id
                  const waiting = s.last_role === 'user' && !active
                  const accent = SITE_ACCENT[s.site_id] ?? '#6b7280'
                  return (
                    <div key={s.session_id} onClick={() => setSelectedSession(s)}
                      title={`${s.site_name} · ${s.session_id}`}
                      className={`group/tab flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-t-lg text-xs whitespace-nowrap border-t-2 transition-colors shrink-0 cursor-pointer ${active ? 'bg-white text-gray-900 font-semibold shadow-sm' : 'bg-gray-200 text-gray-600 hover:bg-gray-300'}`}
                      style={{ borderTopColor: active ? accent : 'transparent' }}>
                      {waiting && <span className="w-1.5 h-1.5 rounded-full bg-red-500 animate-pulse shrink-0" />}
                      <SiteIcon siteId={s.site_id} name={s.site_name} size={16} accent={accent} />
                      <span className="max-w-[110px] truncate">{s.site_name}</span>
                      <button onClick={(e) => { e.stopPropagation(); closeChatTab(s.session_id, s.site_id) }}
                        title="Close chat (release it)"
                        className="w-4 h-4 inline-flex items-center justify-center rounded text-gray-400 hover:text-gray-800 hover:bg-gray-300 leading-none shrink-0">×</button>
                    </div>
                  )
                })}
              </div>
            )
          })()}
        </div>
      )}

      {/* ── VISITORS TAB (Zendesk-style history) ── */}
      {tab === 'visitors' && (() => {
        const now = Date.now()
        const isLiveV = (v: HistVisitor) => v.status === 'active' && now - new Date(v.last_seen).getTime() < 90000
        const q = histSearch.trim().toLowerCase()
        // Everything except the status filter — so the status dropdown can show
        // live/left counts that match what selecting each option would yield.
        const histDated = workspace !== 'sports'
        const isCrawler = (v: HistVisitor) => !!v.is_bot || !!v.automated_reason
        const crawlerCount = histDated ? visitorHistory.filter(isCrawler).length : 0
        const base = visitorHistory.filter((v) => {
          if (histDated && !histShowBots && isCrawler(v)) return false
          if (histSiteFilter && v.site_id !== histSiteFilter) return false
          if (histChatOnly && !v.has_chat) return false
          if (histHotOnly && !isHotVisitor(v)) return false
          if (histCountryFilter && (v.country ?? '') !== histCountryFilter) return false
          if (histDeviceFilter && (v.device_type ?? '') !== histDeviceFilter) return false
          if (q) {
            const hay = [v.page_title, v.page_url, v.referrer, v.country, v.city, v.site_name, v.browser, v.os]
              .filter(Boolean).join(' ').toLowerCase()
            if (!hay.includes(q)) return false
          }
          return true
        })
        const liveTotal = base.filter(isLiveV).length
        const filtered = base.filter((v) =>
          histStatusFilter === 'live' ? isLiveV(v) : histStatusFilter === 'left' ? !isLiveV(v) : true)
        const histSites = Array.from(new Map(visitorHistory.map((v) => [v.site_id, v.site_name])).entries())
        const histCountries = Array.from(new Set(visitorHistory.map((v) => v.country).filter(Boolean) as string[])).sort()
        const histDevices = Array.from(new Set(visitorHistory.map((v) => v.device_type).filter(Boolean) as string[])).sort()
        const liveCount = filtered.filter(isLiveV).length
        // Client-side pagination so a week of visitors doesn't render 1000+ rows.
        const PER_PAGE = 50
        const pageCount = Math.max(1, Math.ceil(filtered.length / PER_PAGE))
        const page = Math.min(histPage, pageCount - 1)
        const pageRows = filtered.slice(page * PER_PAGE, (page + 1) * PER_PAGE)
        const anyFilter = histSiteFilter || histChatOnly || histStatusFilter !== 'all' || histCountryFilter || histDeviceFilter || histHotOnly || q
        let lastDay = ''
        return (
          <div className="max-w-5xl mx-auto px-5 py-6 animate-in">
            <div className="flex items-center justify-between flex-wrap gap-3 mb-3">
              <div>
                <h2 className="text-lg font-bold text-gray-900">Visitors</h2>
                <p className="text-xs text-gray-500">Every widget session of {histDated && histWindow ? (histWindow.from === histWindow.to ? histWindow.from : `${histWindow.from} to ${histWindow.to}`) : 'the last 7 days'} — live and departed. {filtered.length} visitor{filtered.length !== 1 ? 's' : ''}{liveCount > 0 ? ` · ${liveCount} live now` : ''}{histDated && histWindow?.clamped ? ' · ranges are capped at 7 days, so the last 7 are shown' : ''}</p>
              </div>
              {histDated && (
                <div data-hist-dates className="flex items-center gap-1.5 flex-wrap text-xs text-gray-700">
                  <label className="flex items-center gap-1">From
                    <input type="date" value={histFrom} max={histTo || undefined} onChange={(e) => { setHistFrom(e.target.value); setHistPage(0) }}
                      className="bg-white border border-gray-300 rounded-lg px-2 py-1 text-xs text-gray-800 focus:outline-none focus:border-gray-400" />
                  </label>
                  <label className="flex items-center gap-1">to
                    <input type="date" value={histTo} min={histFrom || undefined} onChange={(e) => { setHistTo(e.target.value); setHistPage(0) }}
                      className="bg-white border border-gray-300 rounded-lg px-2 py-1 text-xs text-gray-800 focus:outline-none focus:border-gray-400" />
                  </label>
                  {(histFrom || histTo) && (
                    <button onClick={() => { setHistFrom(''); setHistTo(''); setHistPage(0) }} className="text-xs text-blue-600 hover:text-blue-700 font-medium">Last 7 days</button>
                  )}
                </div>
              )}
            </div>
            {/* Filters */}
            <div className="flex items-center gap-2 flex-wrap mb-4">
              <input value={histSearch} onChange={(e) => setHistFilter(setHistSearch)(e.target.value)} placeholder="Search page, referrer, country…"
                className="w-56 bg-white border border-gray-300 rounded-lg px-2.5 py-1.5 text-xs text-gray-800 placeholder-gray-400 focus:outline-none focus:border-blue-400" />
              <select value={histSiteFilter} onChange={(e) => setHistFilter(setHistSiteFilter)(e.target.value)}
                className="bg-white border border-gray-300 rounded-lg px-2 py-1.5 text-xs text-gray-800 focus:outline-none focus:border-gray-400">
                <option value="">All Sites</option>
                {histSites.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
              <select value={histStatusFilter} onChange={(e) => setHistFilter(setHistStatusFilter)(e.target.value as 'all' | 'live' | 'left')}
                className="bg-white border border-gray-300 rounded-lg px-2 py-1.5 text-xs text-gray-800 focus:outline-none focus:border-gray-400">
                <option value="all">All ({base.length})</option>
                <option value="live">Live now ({liveTotal})</option>
                <option value="left">Left ({base.length - liveTotal})</option>
              </select>
              <select value={histCountryFilter} onChange={(e) => setHistFilter(setHistCountryFilter)(e.target.value)}
                className="bg-white border border-gray-300 rounded-lg px-2 py-1.5 text-xs text-gray-800 focus:outline-none focus:border-gray-400">
                <option value="">All Countries</option>
                {histCountries.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={histDeviceFilter} onChange={(e) => setHistFilter(setHistDeviceFilter)(e.target.value)}
                className="bg-white border border-gray-300 rounded-lg px-2 py-1.5 text-xs text-gray-800 focus:outline-none focus:border-gray-400">
                <option value="">All Devices</option>
                {histDevices.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer select-none">
                <input type="checkbox" checked={histChatOnly} onChange={(e) => setHistFilter(setHistChatOnly)(e.target.checked)} className="rounded accent-blue-500 cursor-pointer" />
                With chats only
              </label>
              <label className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer select-none" title="High buying intent: browsed several pages, stayed a while, or keeps coming back">
                <input type="checkbox" checked={histHotOnly} onChange={(e) => setHistFilter(setHistHotOnly)(e.target.checked)} className="rounded accent-orange-500 cursor-pointer" />
                <span className="inline-flex items-center gap-1.5"><Flame size={12} strokeWidth={2} aria-hidden /> Hot only</span>
              </label>
              {histDated && (
                <label data-hist-crawlers className="flex items-center gap-1.5 text-xs text-gray-700 cursor-pointer select-none" title="Crawlers (Meta, Google, Bing, Amazon, Ahrefs, headless browsers, scripts) and clearly automated visits are hidden and left out of the counts">
                  <input type="checkbox" checked={histShowBots} onChange={(e) => setHistFilter(setHistShowBots)(e.target.checked)} className="rounded accent-gray-500 cursor-pointer" />
                  Show crawlers ({crawlerCount})
                </label>
              )}
              {anyFilter && (
                <button onClick={() => { setHistSiteFilter(''); setHistChatOnly(false); setHistStatusFilter('all'); setHistCountryFilter(''); setHistDeviceFilter(''); setHistSearch(''); setHistHotOnly(false); setHistPage(0) }}
                  className="text-xs text-blue-600 hover:text-blue-700 font-medium">Clear filters</button>
              )}
            </div>

            {blockedIps.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap mb-3">
                <span className="text-[11px] text-gray-500 font-medium"><span className="inline-flex items-center gap-1"><Ban size={11} strokeWidth={2} aria-hidden /> Blocked IPs:</span></span>
                {blockedIps.map((ip) => (
                  <button key={ip} onClick={() => { if (confirm(`Unblock ${ip}?`)) toggleIpBlock(ip, false) }}
                    className="text-[11px] font-mono text-red-700 bg-red-50 border border-red-200 rounded-full px-2 py-0.5 hover:bg-red-100 transition-colors" title="Click to unblock">
                    {ip} <X size={11} strokeWidth={2} aria-hidden />
                  </button>
                ))}
              </div>
            )}

            {!visitorHistoryLoaded ? (
              <p className="text-sm text-gray-500 py-12 text-center">Loading visitors…</p>
            ) : filtered.length === 0 ? (
              <p className="text-sm text-gray-500 py-12 text-center">No visitors in {histDated && histWindow ? 'these days' : 'the last 7 days'}{histChatOnly ? ' with chats' : ''}.</p>
            ) : (
              <div className="border border-gray-200 rounded-xl overflow-hidden bg-gray-50">
                {pageRows.map((v) => {
                  const day = dateDividerLabel(v.created_at)
                  const showDay = day !== lastDay
                  lastDay = day
                  const isLive = isLiveV(v)
                  const accent = SITE_ACCENT[v.site_id] ?? v.primary_color ?? '#2563eb'
                  const clickable = v.has_chat || isLive
                  const open = () => {
                    if (v.has_chat) {
                      openConversationBySession({ sessionId: v.session_id, siteId: v.site_id, siteName: v.site_name, lastAt: v.last_seen })
                    } else if (isLive) {
                      openVisitorSession(v); setTab('conversations')
                    }
                  }
                  return (
                    <div key={v.session_id}>
                      {showDay && (
                        <div className="px-4 py-1.5 bg-gray-100 border-b border-gray-200 text-[11px] font-semibold text-gray-500 uppercase tracking-wider">{day}</div>
                      )}
                      <div onClick={clickable ? open : undefined}
                        className={`px-4 py-2.5 border-b border-gray-100 flex items-start gap-3 ${clickable ? 'cursor-pointer hover:bg-gray-100 transition-colors' : ''}`}
                        style={{ borderLeft: `3px solid ${accent}` }}>
                        <span className="shrink-0 mt-0.5 text-gray-500" title={[v.device_type, v.browser, v.os].filter(Boolean).join(' · ')}><DeviceIcon d={v.device_type} size={16} /></span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-semibold text-gray-900">{v.site_name}</span>
                            {isLive ? (
                              <span className="text-[10px] text-green-600 font-medium flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" />live now</span>
                            ) : (
                              <span className="text-[10px] text-gray-500">left · {timeAgo(v.last_seen)}</span>
                            )}
                            {v.has_chat && (v.awaiting_reply ? (
                              <span className="text-[10px] font-bold text-red-700 bg-red-100 border border-red-300 rounded-full px-1.5 py-px" title="The visitor messaged and NO agent has replied yet — click to open and answer"><span className="inline-flex items-center gap-1"><AlertTriangle size={9} strokeWidth={2.5} aria-hidden /> no agent reply</span></span>
                            ) : (
                              <span className="text-[10px] font-semibold text-blue-700 bg-blue-100 border border-blue-200 rounded-full px-1.5 py-px" title="This visitor chatted and an agent replied — click to open the conversation"><span className="inline-flex items-center gap-1"><MessageSquare size={9} strokeWidth={2.5} aria-hidden /> chatted</span></span>
                            ))}
                            {isHotVisitor(v) && <span className="text-[10px] font-bold text-orange-700 bg-orange-100 border border-orange-300 rounded-full px-1.5 py-px" title={`High buying intent: ${v.pages} page${v.pages !== 1 ? 's' : ''}, ${formatDuration(v.created_at, v.last_seen)} on site, ${v.visits} visit${v.visits !== 1 ? 's' : ''}`}><span className="inline-flex items-center gap-1"><Flame size={9} strokeWidth={2.5} aria-hidden /> hot</span></span>}
                            {v.visits > 1 && <span className="text-[9px] font-semibold text-amber-700 bg-amber-100 border border-amber-200 rounded-full px-1.5 py-px inline-flex items-center gap-1" title={`${v.visits} visits — returning visitor`}><Repeat size={8} strokeWidth={2.5} aria-hidden /> {v.visits}</span>}
                            {v.pages > 1 && (
                              <button onClick={(e) => { e.stopPropagation(); setExpandedVisitor(expandedVisitor === v.session_id ? null : v.session_id) }}
                                className="text-[10px] font-medium text-gray-600 bg-gray-100 border border-gray-300 rounded-full px-1.5 py-px hover:bg-gray-200 transition-colors"
                                title="Show the pages this visitor browsed, in order">
                                <span className="inline-flex items-center gap-1"><FileText size={10} strokeWidth={2.5} aria-hidden /> {v.pages} pages {expandedVisitor === v.session_id ? <ChevronUp size={10} strokeWidth={2.5} aria-hidden /> : <ChevronDown size={10} strokeWidth={2.5} aria-hidden />}</span>
                              </button>
                            )}
                            {v.ip_blocked && (
                              <button onClick={(e) => { e.stopPropagation(); if (userRole === 'admin' && confirm(`Unblock ${v.ip}?`)) toggleIpBlock(v.ip!, false) }}
                                className="text-[10px] font-bold text-red-700 bg-red-100 border border-red-300 rounded-full px-1.5 py-px"
                                title={userRole === 'admin' ? `Blocked (${v.ip}) — click to unblock` : `This visitor's IP is blocked`}>
                                <span className="inline-flex items-center gap-1.5"><Ban size={10} strokeWidth={2.5} aria-hidden /> blocked</span>
                              </button>
                            )}
                            {userRole === 'admin' && v.ip && !v.ip_blocked && (
                              <button onClick={(e) => { e.stopPropagation(); if (confirm(`Block ${v.ip}?\n\nThis visitor won't see the widget or be able to chat on ANY of your sites until unblocked.`)) toggleIpBlock(v.ip!, true) }}
                                className="text-[10px] text-gray-400 hover:text-red-600 transition-colors"
                                title={`Block this visitor's IP (${v.ip}) — hides the widget and drops their messages on all sites`}>
                                <Ban size={12} strokeWidth={2} aria-hidden />
                              </button>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-700 truncate mt-0.5" title={v.page_url ?? undefined}>
                            <span className="text-gray-500">Viewed:</span> {viewingLabel(v)}
                          </div>
                          <div className="flex items-center gap-1.5 mt-0.5 text-[11px] text-gray-500 min-w-0">
                            {v.country && <><span className="truncate">{v.country}{v.city ? ` · ${v.city}` : ''}</span><span>·</span></>}
                            <span className="truncate" title={v.referrer ?? 'Direct'}>via {cleanReferrer(v.referrer)}</span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="text-[11px] text-gray-700">{formatTime(v.created_at)}</div>
                          <div className="text-[10px] text-gray-500 mt-0.5">on site {formatDuration(v.created_at, v.last_seen)}</div>
                        </div>
                      </div>
                      {/* Browsing trail (expanded via the pages chip) */}
                      {expandedVisitor === v.session_id && v.history.length > 0 && (
                        <div className="pl-12 pr-4 pb-2.5 bg-gray-100/60 border-b border-gray-100 animate-in">
                          {v.history.map((p, i) => (
                            <div key={i} className="flex items-center gap-2 text-[11px] py-0.5 min-w-0">
                              <span className="text-gray-400 tabular-nums shrink-0 w-4 text-right">{i + 1}.</span>
                              <a href={p.u ?? undefined} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
                                className="text-gray-700 truncate hover:text-blue-700 hover:underline" title={p.u ?? undefined}>
                                {pageLabel({ url: p.u, title: p.t })}
                              </a>
                              <span className="text-gray-400 shrink-0">{formatTime(p.ts)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}

            {/* Pagination */}
            {filtered.length > PER_PAGE && (
              <div className="flex items-center justify-between mt-4">
                <span className="text-xs text-gray-500">
                  Showing {page * PER_PAGE + 1}–{Math.min((page + 1) * PER_PAGE, filtered.length)} of {filtered.length}
                </span>
                <div className="flex items-center gap-1.5">
                  <button onClick={() => setHistPage(Math.max(0, page - 1))} disabled={page === 0}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"><ChevronLeft size={12} strokeWidth={2} aria-hidden /> Prev</button>
                  <span className="text-xs text-gray-600 px-2">Page {page + 1} / {pageCount}</span>
                  <button onClick={() => setHistPage(Math.min(pageCount - 1, page + 1))} disabled={page >= pageCount - 1}
                    className="px-3 py-1.5 text-xs font-medium bg-white border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-100 disabled:opacity-40 disabled:cursor-not-allowed transition-colors">Next <ChevronRight size={12} strokeWidth={2} aria-hidden /></button>
                </div>
              </div>
            )}
          </div>
        )
      })()}

      {/* ── BILLING TAB ── */}
      {tab === 'billing' && userRole === 'admin' && (
        <div className="p-6 max-w-5xl mx-auto animate-in">
          <div className="flex items-center justify-between flex-wrap gap-3 mb-5">
            <div>
              <h2 className="text-base font-bold text-gray-900">Leads &amp; Billing</h2>
              <p className="text-gray-500 text-xs mt-0.5">Auto-captured leads (email provided) for tracked sites — for monthly client billing.</p>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => { setBillingMonth(shiftMonth(billingMonth, -1)); setBillingSiteFilter(null) }}
                className="px-2.5 py-1.5 text-xs text-gray-700 bg-gray-100 border border-gray-200 rounded-lg hover:bg-gray-200 transition-colors" title="Previous month"><ChevronLeft size={13} strokeWidth={2} aria-hidden /></button>
              <input type="month" value={billingMonth} max={currentMonth()} onChange={(e) => { if (e.target.value) { setBillingMonth(e.target.value); setBillingSiteFilter(null) } }}
                className="bg-gray-100 border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs text-gray-800 focus:outline-none focus:border-gray-400 [color-scheme:dark]" />
              <button onClick={() => { const next = shiftMonth(billingMonth, 1); if (next <= currentMonth()) { setBillingMonth(next); setBillingSiteFilter(null) } }}
                disabled={billingMonth >= currentMonth()}
                className="px-2.5 py-1.5 text-xs text-gray-700 bg-gray-100 border border-gray-200 rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" title="Next month"><ChevronRight size={13} strokeWidth={2} aria-hidden /></button>
              <button onClick={downloadBillingCsv} disabled={!billing || billing.leads.length === 0}
                className="px-3 py-1.5 text-xs font-medium text-white rounded-lg transition-colors disabled:opacity-40" style={{ backgroundColor: accentColor }}>
                <span className="inline-flex items-center gap-1.5"><Download size={13} strokeWidth={2} aria-hidden /> Download CSV</span>
              </button>
            </div>
          </div>

          {billingLoading ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">{Array.from({ length: 3 }).map((_, i) => <Skel key={i} className="h-20" />)}</div>
              <Skel className="h-64 w-full" />
            </div>
          ) : (() => {
            const allLeads = billing?.leads ?? []
            const chatLeads = allLeads.filter((l) => l.source === 'chat')
            const quoteLeads = allLeads.filter((l) => l.source === 'quote')
            const checkoutLeads = allLeads.filter((l) => l.source === 'checkout')
            // By-site breakdowns are computed per type in the cards below, so
            // the numbers on screen always add up to what's in the table — the
            // server's combined billing.bySite mixed the types together.
            const chatLeadsShown = billingSiteFilter ? chatLeads.filter((l) => l.site_id === billingSiteFilter) : chatLeads
            // The non-chat table branch renders whichever email-sourced type is
            // active — quote and checkout leads have the identical shape.
            const emailLeadsSrc = billingLeadType === 'checkout' ? checkoutLeads : quoteLeads
            const emailLeadsShown = billingSiteFilter ? emailLeadsSrc.filter((l) => l.site_id === billingSiteFilter) : emailLeadsSrc
            return (
            <>
              {/* Total + type breakdown */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 mb-5">
                <div className="bg-gradient-to-br from-indigo-100 to-indigo-50 rounded-2xl p-5 border border-indigo-200">
                  <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide mb-2">Total leads this period</p>
                  <p className="text-[2.5rem] leading-none font-extrabold text-gray-900 tabular-nums">{billing?.total ?? 0}</p>
                  <p className="text-[11px] text-gray-500 mt-1">{chatLeads.length} chat + {quoteLeads.length} quote{checkoutLeads.length > 0 ? ` + ${checkoutLeads.length} checkout` : ''}</p>
                  {billing && (
                    <p className="text-[11px] text-gray-500 mt-2">
                      Last month: <span className="font-semibold text-gray-700">{billing.prevTotal}</span>
                      {billing.prevTotal > 0 && (
                        <span className={`ml-1.5 font-semibold ${billing.total >= billing.prevTotal ? 'text-green-600' : 'text-red-600'}`}>
                          <span className="inline-flex items-center gap-0.5">
                            {billing.total >= billing.prevTotal
                              ? <TrendingUp size={11} strokeWidth={2.5} aria-hidden />
                              : <TrendingDown size={11} strokeWidth={2.5} aria-hidden />}
                            {Math.abs(Math.round(((billing.total - billing.prevTotal) / billing.prevTotal) * 100))}%
                          </span>
                        </span>
                      )}
                    </p>
                  )}
                  {billing && billing.total > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-3">
                      {LEAD_STATUSES.map((s) => {
                        const n = billing.byStatus?.[s] ?? 0
                        if (n === 0) return null
                        return <span key={s} className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border capitalize ${LEAD_STATUS_STYLE[s]}`}>{s} {n}</span>
                      })}
                    </div>
                  )}
                </div>

                {/* The number to actually invoice on — if the same customer
                    (same email, same site) shows up in both Chat and Quote,
                    that's one customer and gets charged once. The Chat/Quote
                    tiles below stay as raw per-channel totals on purpose;
                    this is the only place the overlap is collapsed. */}
                <button type="button" onClick={() => { setBillingBillableView((v) => !v); setBillingSiteFilter(null) }} aria-pressed={billingBillableView}
                  className={`text-left bg-gradient-to-br from-emerald-100 to-emerald-50 rounded-2xl p-5 border transition-all ${billingBillableView ? 'border-emerald-400 ring-2 ring-emerald-200' : 'border-emerald-200 hover:border-emerald-300'}`}>
                  <p className="text-emerald-800 text-[11px] font-semibold uppercase tracking-wide mb-2 inline-flex items-center gap-1.5"><CreditCard size={11} strokeWidth={2} aria-hidden /> Billable Leads</p>
                  {/* Fixed light-green card — use emerald text (NOT gray, which the
                      dark theme remaps to near-white and would vanish here). */}
                  <p className="text-[2.5rem] leading-none font-extrabold text-emerald-900 tabular-nums">{billing?.billable ?? 0}</p>
                  <p className="text-[11px] text-emerald-800 mt-1">
                    {billing && (billing.billableBase ?? billing.total) > billing.billable
                      ? `${(billing.billableBase ?? billing.total) - billing.billable} overlap${(billing.billableBase ?? billing.total) - billing.billable === 1 ? '' : 's'} removed — same customer or same company`
                      : 'No overlap this period'}
                  </p>
                  {(billing?.markedOut ?? 0) > 0 && (
                    <p className="text-[11px] text-emerald-800 mt-1">{billing!.markedOut} more left out — marked Duplicate or Manufacturer by the team</p>
                  )}
                  <p className="text-[11px] text-emerald-700 mt-2">
                    Unique customers — this is what to charge per lead for.
                    {checkoutLeads.length > 0 ? ` Checkout orders (${checkoutLeads.length}) are counted in the total but never billed.` : ''}
                  </p>
                  <p className="text-[11px] font-semibold text-emerald-800 mt-2">{billingBillableView ? 'Showing billable by site — click to go back' : 'Click to see billable by site'}</p>
                </button>

                {/* Chat / Quote tabs — click either to switch the table below */}
                <button onClick={() => { setBillingLeadType('chat'); setBillingSiteFilter(null) }}
                  className={`text-left rounded-2xl p-5 border transition-all ${billingLeadType === 'chat' ? 'bg-blue-50 border-blue-300 ring-2 ring-blue-200' : 'bg-gray-100 border-gray-200 hover:border-gray-300'}`}>
                  <p className={`text-[11px] font-semibold uppercase tracking-wide mb-2 inline-flex items-center gap-1.5 ${billingLeadType === 'chat' ? 'text-blue-700' : 'text-gray-500'}`}><MessageSquare size={11} strokeWidth={2} aria-hidden /> Chat Leads</p>
                  {/* Plain gray text on purpose: these three tab cards get a dark
                      background in dark mode (see .bg-blue-50/.bg-amber-50/.bg-purple-50
                      in globals.css), so the theme's gray→near-white remap is what
                      keeps them readable. Only the Billable card, whose gradient
                      stays light in both themes, needs a hardcoded dark accent. */}
                  <p className="text-[2.5rem] leading-none font-extrabold text-gray-900 tabular-nums">{chatLeads.length}</p>
                  <p className="text-[11px] text-gray-500 mt-2">Someone typed their email while chatting on the widget.</p>
                </button>

                <button onClick={() => { setBillingLeadType('quote'); setBillingSiteFilter(null) }}
                  className={`text-left rounded-2xl p-5 border transition-all ${billingLeadType === 'quote' ? 'bg-amber-50 border-amber-300 ring-2 ring-amber-200' : 'bg-gray-100 border-gray-200 hover:border-gray-300'}`}>
                  <p className={`text-[11px] font-semibold uppercase tracking-wide mb-2 inline-flex items-center gap-1.5 ${billingLeadType === 'quote' ? 'text-amber-700' : 'text-gray-500'}`}><Mail size={11} strokeWidth={2} aria-hidden /> Quote Leads</p>
                  <p className="text-[2.5rem] leading-none font-extrabold text-gray-900 tabular-nums">{quoteLeads.length}</p>
                  <p className="text-[11px] text-gray-500 mt-2">From your Gmail-labeled custom-quote-request emails.</p>
                </button>

                {/* Cart orders. Deliberately NOT part of Billable above — these
                    are completed sales, counted so the period total is honest
                    but never charged for as generated leads. */}
                <button onClick={() => { setBillingLeadType('checkout'); setBillingSiteFilter(null) }}
                  className={`text-left rounded-2xl p-5 border transition-all ${billingLeadType === 'checkout' ? 'bg-purple-50 border-purple-300 ring-2 ring-purple-200' : 'bg-gray-100 border-gray-200 hover:border-gray-300'}`}>
                  <p className={`text-[11px] font-semibold uppercase tracking-wide mb-2 inline-flex items-center gap-1.5 ${billingLeadType === 'checkout' ? 'text-purple-700' : 'text-gray-500'}`}><ShoppingCart size={11} strokeWidth={2} aria-hidden /> Checkout Leads</p>
                  <p className="text-[2.5rem] leading-none font-extrabold text-gray-900 tabular-nums">{checkoutLeads.length}</p>
                  <p className="text-[11px] text-gray-500 mt-2">WooCommerce cart orders — counted in the total, not billed.</p>
                </button>
              </div>

              {/* By site — click a site to filter the table below to just
                  that site. Each card wears the site's own accent color
                  (SITE_ACCENT, same as the rest of the dashboard) with a
                  proportional bar so relative volume reads at a glance.
                  Chat and Quote sit SIDE BY SIDE (owner, 2026-10-20): the
                  quote breakdown used to appear only after clicking the
                  Quote tile, so it read as though there was none. Clicking
                  a site in either card switches the table to that type.
                  Checkout keeps its single card. */}
              {(() => {
                const bySiteCard = (type: 'chat' | 'quote' | 'checkout', leads: typeof allLeads, pair = false) => {
                  const m: Record<string, { name: string; count: number }> = {}
                  for (const l of leads) {
                    if (!m[l.site_id]) m[l.site_id] = { name: l.site_name, count: 0 }
                    m[l.site_id].count++
                  }
                  const rows = Object.entries(m).sort((x, y) => y[1].count - x[1].count)
                  const active = billingLeadType === type
                  const maxCount = rows.length ? Math.max(...rows.map(([, info]) => info.count)) : 0
                  return (
                    <div key={type} className={`bg-gray-100 rounded-2xl p-5 border mb-5 ${pair && active ? 'border-gray-300 ring-1 ring-gray-300' : 'border-gray-200'}`}>
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide">
                          By site — <span className="inline-flex items-center gap-1 align-middle">{type === 'chat'
                            ? <><MessageSquare size={11} strokeWidth={2} aria-hidden /> Chat</>
                            : type === 'quote'
                              ? <><Mail size={11} strokeWidth={2} aria-hidden /> Quote</>
                              : <><ShoppingCart size={11} strokeWidth={2} aria-hidden /> Checkout</>}</span>
                          {pair && <span className="ml-1.5 tabular-nums normal-case text-gray-400">{leads.length}</span>}
                        </p>
                        {active && billingSiteFilter && (
                          <button onClick={() => setBillingSiteFilter(null)}
                            className="text-[11px] font-medium text-indigo-700 hover:text-indigo-800 hover:underline"><span className="inline-flex items-center gap-1">Clear filter <X size={11} strokeWidth={2} aria-hidden /></span></button>
                        )}
                      </div>
                      {rows.length === 0 ? (
                        <p className="text-xs text-gray-500">No {type} leads in this period.</p>
                      ) : (
                        <div className={`grid grid-cols-1 sm:grid-cols-2 ${pair ? '' : 'lg:grid-cols-3'} gap-2.5`}>
                          {rows.map(([siteId, info]) => {
                            const accent = SITE_ACCENT[siteId] ?? '#6366f1'
                            const selected = active && billingSiteFilter === siteId
                            const pct = Math.max(8, Math.round((info.count / maxCount) * 100))
                            return (
                              <button key={siteId}
                                onClick={() => { setBillingLeadType(type); setBillingSiteFilter(selected ? null : siteId) }}
                                style={selected ? { backgroundColor: `${accent}14`, borderColor: accent, boxShadow: `0 0 0 1px ${accent}` } : undefined}
                                className={`group text-left rounded-xl px-3.5 py-3 border transition-all ${selected ? '' : 'bg-white border-gray-200 hover:border-gray-300 hover:-translate-y-0.5 hover:shadow-sm'}`}>
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                  <span className="flex items-center gap-2 min-w-0">
                                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: accent }} />
                                    <span className={`text-sm truncate ${selected ? 'font-semibold' : 'text-gray-800 group-hover:text-gray-900'}`} style={selected ? { color: accent } : undefined}>{info.name}</span>
                                  </span>
                                  <span className="text-lg font-extrabold tabular-nums flex-shrink-0" style={{ color: selected ? accent : '#111827' }}>{info.count}</span>
                                </div>
                                <div className="h-1 rounded-full bg-gray-100 overflow-hidden">
                                  <div className="h-full rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: accent, opacity: selected ? 1 : 0.55 }} />
                                </div>
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                }
                if (billingBillableView) {
                  // Same rule as the server's billable count (lib/billablekey.ts):
                  // one customer per site + email, or per site + company domain.
                  const m: Record<string, { name: string; keys: Set<string>; chat: number; quote: number }> = {}
                  for (const l of allLeads) {
                    if (l.source === 'checkout' || l.markedOut) continue
                    const r = (m[l.site_id] ??= { name: l.site_name, keys: new Set(), chat: 0, quote: 0 })
                    r.keys.add(billableKey(l.site_id, l.email, l.session_id))
                    if (l.source === 'chat') r.chat++; else r.quote++
                  }
                  const rows = Object.entries(m).map(([id, r]) => ({ id, name: r.name, billable: r.keys.size, chat: r.chat, quote: r.quote }))
                    .sort((a, b) => b.billable - a.billable)
                  const max = rows.length ? Math.max(...rows.map((r) => r.billable)) : 0
                  const sum = rows.reduce((a, r) => a + r.billable, 0)
                  return (
                    <div className="bg-gray-100 rounded-2xl p-5 border border-emerald-300 ring-1 ring-emerald-200 mb-5">
                      <div className="flex items-center justify-between mb-3">
                        <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide">
                          By site — <span className="inline-flex items-center gap-1 align-middle"><CreditCard size={11} strokeWidth={2} aria-hidden /> Billable</span>
                          <span className="ml-1.5 tabular-nums normal-case text-gray-400">{sum}</span>
                        </p>
                        <button onClick={() => setBillingBillableView(false)}
                          className="text-[11px] font-medium text-indigo-700 hover:text-indigo-800 hover:underline"><span className="inline-flex items-center gap-1">Back to chat / quote <X size={11} strokeWidth={2} aria-hidden /></span></button>
                      </div>
                      {rows.length === 0 ? <p className="text-xs text-gray-500">No billable leads in this period.</p> : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                          {rows.map((r) => {
                            const accent = SITE_ACCENT[r.id] ?? '#6366f1'
                            const overlap = r.chat + r.quote - r.billable
                            return (
                              <button type="button" key={r.id} onClick={() => setBillingBillableSite(billingBillableSite === r.id ? null : r.id)}
                                style={billingBillableSite === r.id ? { backgroundColor: `${accent}14`, borderColor: accent, boxShadow: `0 0 0 1px ${accent}` } : undefined}
                                className={`text-left rounded-xl px-3.5 py-3 border transition-all ${billingBillableSite === r.id ? '' : 'bg-white border-gray-200 hover:border-gray-300 hover:-translate-y-0.5 hover:shadow-sm'}`}>
                                <div className="flex items-center justify-between gap-2 mb-1">
                                  <span className="flex items-center gap-2 min-w-0">
                                    <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: accent }} />
                                    <span className="text-sm truncate text-gray-800">{r.name}</span>
                                  </span>
                                  <span className="text-lg font-extrabold tabular-nums flex-shrink-0 text-gray-900">{r.billable}</span>
                                </div>
                                <p className="text-[11px] text-gray-500 tabular-nums mb-1.5">{r.chat} chat + {r.quote} quote{overlap > 0 ? ` − ${overlap} same customer or company` : ''}</p>
                                <div className="h-1 rounded-full bg-gray-100 overflow-hidden">
                                  <div className="h-full rounded-full" style={{ width: `${Math.max(8, Math.round((r.billable / max) * 100))}%`, backgroundColor: accent, opacity: 0.55 }} />
                                </div>
                              </button>
                            )
                          })}
                        </div>
                      )}
                      {/* The customers behind the clicked site's number: one row per
                          billable customer, both channels folded together. */}
                      {billingBillableSite && (() => {
                        const groups = new Map<string, typeof allLeads>()
                        for (const l of allLeads) {
                          if (l.source === 'checkout' || l.markedOut || l.site_id !== billingBillableSite) continue
                          const k = billableKey(l.site_id, l.email, l.session_id)
                          groups.set(k, [...(groups.get(k) ?? []), l])
                        }
                        const list = [...groups.values()].map((g) => g.sort((a, b) => a.captured_at.localeCompare(b.captured_at)))
                          .sort((a, b) => b[0].captured_at.localeCompare(a[0].captured_at))
                        return (
                          <div className="mt-4 rounded-xl border border-gray-200 bg-white overflow-hidden">
                            <div className="flex items-center justify-between px-3 py-2 border-b border-gray-200">
                              <p className="text-xs font-semibold text-gray-800">{list[0]?.[0]?.site_name ?? billingBillableSite} — {list.length} billable customer{list.length === 1 ? '' : 's'}</p>
                              <button onClick={() => setBillingBillableSite(null)} className="text-[11px] font-medium text-indigo-700 hover:underline inline-flex items-center gap-1">Close <X size={11} aria-hidden /></button>
                            </div>
                            <ul className="divide-y divide-gray-100">
                              {list.map((g) => (
                                <li key={g[0].session_id} className="px-3 py-2">
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className="text-sm font-semibold text-gray-900">{g[0].name || g[0].email || 'Visitor'}</span>
                                    {g[0].email && <span className="text-[11px] text-gray-500">{g[0].email}</span>}
                                    <span className="ml-auto text-[11px] text-gray-500">{formatDateTime(g[0].captured_at)}</span>
                                  </div>
                                  <div className="mt-1 flex flex-wrap gap-1.5">
                                    {g.map((l) => (
                                      <a key={l.session_id} href={`/leads/${encodeURIComponent(l.session_id)}`}
                                        className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${l.source === 'chat' ? 'bg-blue-100 text-blue-700 border-blue-300' : 'bg-amber-100 text-amber-700 border-amber-300'}`}>
                                        {l.source === 'chat' ? 'Chat' : 'Quote'}{g.length > 1 && l.email && g[0].email && l.email.toLowerCase() !== g[0].email.toLowerCase() ? ` · ${l.email}` : ''} ↗
                                      </a>
                                    ))}
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )
                      })()}
                    </div>
                  )
                }
                if (billingLeadType === 'checkout') return bySiteCard('checkout', checkoutLeads)
                // Sports keeps its single card that follows the active tile —
                // the side-by-side view was asked for by packaging only.
                if (workspace !== 'packaging') return bySiteCard(billingLeadType, billingLeadType === 'chat' ? chatLeads : quoteLeads)
                return (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-x-4">
                    {bySiteCard('chat', chatLeads, true)}
                    {bySiteCard('quote', quoteLeads, true)}
                  </div>
                )
              })()}

              {/* Detail table — columns differ by tab: Chat has a real
                  conversation (Source/Agent/View chat); Quote has no chat
                  session, so it shows the raw email text instead. Filtered
                  down to the selected site, if any. */}
              <div className="bg-gray-100 rounded-2xl border border-gray-200 overflow-hidden">
                <div className="overflow-x-auto">
                  {billingLeadType === 'chat' ? (
                    <table className="w-full text-sm min-w-[1000px]">
                      <thead>
                        <tr className="border-b border-gray-200 bg-gray-100">
                          {['Email', 'Name', 'Phone', 'Site', 'Source', 'Agent', 'Status', 'Date Captured', ''].map((h) => (
                            <th key={h} className="text-left px-4 py-2.5 text-[11px] text-gray-500 font-semibold uppercase tracking-wide whitespace-nowrap">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {chatLeadsShown.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="text-center py-10">
                              <div className="flex flex-col items-center">
                                <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center mb-2 text-gray-500"><MessageSquare size={18} strokeWidth={2} aria-hidden /></div>
                                <p className="text-gray-700 text-sm font-medium">No chat leads this period{billingSiteFilter ? ' for this site' : ''}</p>
                                <p className="text-gray-500 text-xs mt-0.5">Recorded when a visitor shares an email while chatting on a tracked site.</p>
                              </div>
                            </td>
                          </tr>
                        ) : chatLeadsShown.map((l) => (
                          <tr key={l.session_id} onClick={() => setViewQuote(l)} title="View this lead's details"
                            className="border-b border-gray-100 hover:bg-gray-100 transition-colors cursor-pointer">
                            <td className="px-4 py-3 whitespace-nowrap">
                              {canRecords ? (
                                <a href={leadRecordHref(l.session_id)} className="text-blue-700 hover:underline"
                                  onClick={(e) => e.stopPropagation()}>
                                  {l.email ?? <span className="text-gray-500 italic">Marked as lead</span>}
                                </a>
                              ) : (l.email ?? <span className="text-gray-500 italic">Marked as lead</span>)}
                            </td>
                            <td className="px-4 py-3 text-gray-800 whitespace-nowrap">{(() => { const d = displayName(l); return <span className={d.real ? '' : 'italic text-gray-500'}>{d.text}</span> })()}</td>
                            <td className="px-4 py-3 text-gray-700 whitespace-nowrap">{l.phone || <span className="text-gray-500">—</span>}</td>
                            <td className="px-4 py-3 whitespace-nowrap"><span className="text-xs px-2 py-0.5 rounded-full bg-gray-200 border border-gray-300 text-gray-700">{l.site_name}</span></td>
                            <td className="px-4 py-3 text-xs text-gray-600 whitespace-nowrap" title={l.referrer ?? 'Direct'}>
                              {l.country ? <span>{l.country}</span> : <span className="text-gray-400">—</span>}
                              <span className="text-gray-400"> · </span>{cleanReferrer(l.referrer)}
                            </td>
                            <td className="px-4 py-3 text-xs text-gray-700 whitespace-nowrap" title={l.agent ?? undefined}>
                              {l.agent ? l.agent.split('@')[0] : <span className="text-gray-400">—</span>}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                              <select value={l.status} onChange={(e) => setLeadStatus(l, e.target.value as LeadStatus)}
                                className={`text-[11px] font-semibold px-2 py-1 rounded-full border capitalize cursor-pointer focus:outline-none ${LEAD_STATUS_STYLE[l.status]}`}>
                                {LEAD_STATUSES.map((s) => <option key={s} value={s} className="bg-white text-gray-800 capitalize">{s}</option>)}
                              </select>
                            </td>
                            <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{formatDateTime(l.captured_at)}</td>
                            <td className="px-4 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                              <a href={conversationHref(l.session_id, l.site_id)} className="text-xs text-indigo-700 hover:text-indigo-800 hover:underline"
                                onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); openConversation(l) }}>View chat →</a>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <table className="w-full text-sm min-w-[1000px]">
                      <thead>
                        <tr className="border-b border-gray-200 bg-gray-100">
                          {[...['Email', 'Name', 'Phone', 'Site', 'Message', 'Status', 'Date Captured'], ...(userRole === 'admin' ? [''] : [])].map((h, i) => (
                            <th key={h || i} className="text-left px-4 py-2.5 text-[11px] text-gray-500 font-semibold uppercase tracking-wide whitespace-nowrap">{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {emailLeadsShown.length === 0 ? (
                          <tr>
                            <td colSpan={userRole === 'admin' ? 8 : 7} className="text-center py-10">
                              <div className="flex flex-col items-center">
                                <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center mb-2 text-gray-500">{billingLeadType === 'checkout' ? <ShoppingCart size={18} strokeWidth={2} aria-hidden /> : <Mail size={18} strokeWidth={2} aria-hidden />}</div>
                                <p className="text-gray-700 text-sm font-medium">No {billingLeadType} leads this period{billingSiteFilter ? ' for this site' : ''}</p>
                                <p className="text-gray-500 text-xs mt-0.5">{billingLeadType === 'checkout' ? 'Sent by your Gmail Apps Script when a WooCommerce order email carries the checkout label.' : 'Sent by your Gmail Apps Script when a labeled quote-request email arrives.'}</p>
                              </div>
                            </td>
                          </tr>
                        ) : emailLeadsShown.map((l) => (
                          <tr key={l.session_id} onClick={() => setViewQuote(l)} title="View this lead's details"
                            className="border-b border-gray-100 hover:bg-gray-100 transition-colors cursor-pointer">
                            <td className="px-4 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                              <a href={`mailto:${l.email}`} className="text-blue-700 hover:underline">{l.email}</a>
                            </td>
                            <td className="px-4 py-3 text-gray-800 whitespace-nowrap">{(() => { const d = displayName(l); return <span className={d.real ? '' : 'italic text-gray-500'}>{d.text}</span> })()}</td>
                            <td className="px-4 py-3 text-gray-700 whitespace-nowrap">{l.phone || <span className="text-gray-500">—</span>}</td>
                            <td className="px-4 py-3 whitespace-nowrap"><span className="text-xs px-2 py-0.5 rounded-full bg-gray-200 border border-gray-300 text-gray-700">{l.site_name}</span></td>
                            {/* The row opens the record now; the full-message
                                popup stays one click away, right here. */}
                            <td onClick={(e) => { e.stopPropagation(); setViewQuote(l) }} title="View the full quote message"
                              className="px-4 py-3 text-gray-600 max-w-[220px] truncate hover:text-gray-900">{l.quote_message || <span className="text-gray-400">—</span>}</td>
                            <td className="px-4 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                              <select value={l.status} onChange={(e) => setLeadStatus(l, e.target.value as LeadStatus)}
                                className={`text-[11px] font-semibold px-2 py-1 rounded-full border capitalize cursor-pointer focus:outline-none ${LEAD_STATUS_STYLE[l.status]}`}>
                                {LEAD_STATUSES.map((s) => <option key={s} value={s} className="bg-white text-gray-800 capitalize">{s}</option>)}
                              </select>
                            </td>
                            <td className="px-4 py-3 text-gray-500 text-xs whitespace-nowrap">{formatDateTime(l.captured_at)}</td>
                            {userRole === 'admin' && (
                              <td className="px-4 py-3 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                                {confirmQuoteDeleteId === l.session_id ? (
                                  <div className="flex items-center gap-1">
                                    <span className="text-xs text-gray-700">Delete?</span>
                                    <button onClick={() => deleteQuoteLead(l.session_id)} disabled={deletingQuoteId === l.session_id}
                                      className="text-xs text-red-600 hover:text-red-700 font-semibold">{deletingQuoteId === l.session_id ? '…' : 'Yes'}</button>
                                    <span className="text-xs text-gray-500 mx-0.5">·</span>
                                    <button onClick={() => setConfirmQuoteDeleteId(null)} className="text-xs text-gray-500 hover:text-gray-600">No</button>
                                  </div>
                                ) : (
                                  <button onClick={() => setConfirmQuoteDeleteId(l.session_id)}
                                    className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-gray-200 rounded-lg transition-colors" title="Delete this quote lead"><Trash2 size={13} strokeWidth={2} aria-hidden /></button>
                                )}
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </>
            )
          })()}
        </div>
      )}

      {/* Recent Leads (Overview tab): clicking any row opens this details
          popup; from here the agent can jump to the chat (chat leads), the
          full CRM record, or reply by email. Prev/Next walk the same
          filtered list currently on screen, so browsing several leads
          doesn't mean closing and reopening the modal each time. */}
      {viewOverviewLead && (() => {
        const navList = agentFilteredLeads
        const idx = navList.findIndex((l) => l.id === viewOverviewLead.id)
        const hasPrev = idx > 0
        const hasNext = idx !== -1 && idx < navList.length - 1
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setViewOverviewLead(null)}>
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-lg max-h-[80vh] flex flex-col">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-gray-200">
              <div className="min-w-0">
                <LeadSourceBadge message={viewOverviewLead.message} className="inline-block mb-1.5" />
                <p className="text-sm font-semibold text-gray-900 truncate">{viewOverviewLead.name || viewOverviewLead.email}</p>
                <p className="text-xs text-gray-500 truncate">
                  {viewOverviewLead.email}
                  {viewOverviewLead.phone ? ` · ${viewOverviewLead.phone}` : ''} · {(roleSites.find((s) => s.site_id === viewOverviewLead.site_id)?.name) ?? viewOverviewLead.site_id}
                  {viewOverviewLead.created_at ? ` · ${formatDateTime(viewOverviewLead.created_at)}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {idx !== -1 && <span className="text-[11px] text-gray-400 tabular-nums mr-1">{idx + 1}/{navList.length}</span>}
                <button onClick={() => hasPrev && setViewOverviewLead(navList[idx - 1])} disabled={!hasPrev}
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent transition-colors" title="Previous lead">‹</button>
                <button onClick={() => hasNext && setViewOverviewLead(navList[idx + 1])} disabled={!hasNext}
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent transition-colors" title="Next lead">›</button>
                <button onClick={() => setViewOverviewLead(null)} className="text-gray-400 hover:text-gray-700 leading-none ml-1.5 px-1" title="Close"><X size={15} strokeWidth={2} aria-hidden /></button>
              </div>
            </div>
            <div className="px-5 py-4 overflow-y-auto">
              <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{stripQuoteTag(viewOverviewLead.message) || 'No message text.'}</p>
            </div>
            <div className="px-5 py-3 border-t border-gray-200 flex justify-end gap-2">
              {leadSource(viewOverviewLead.message) === 'chat' && viewOverviewLead.session_id && (
                <button onClick={() => { const l = viewOverviewLead; setViewOverviewLead(null); openLeadConversation(l) }}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-100 transition-colors">Open chat</button>
              )}
              {canRecords && (
                <label className="flex items-center gap-1.5 text-xs">
                  <span className="text-gray-500">Assign</span>
                  <select
                    value={assigned && assigned.id === viewOverviewLead.id ? assigned.email : ''}
                    disabled={assigning}
                    onChange={async (e) => {
                      const email = e.target.value
                      const recordId = leadRecordId(viewOverviewLead)
                      setAssigning(true)
                      try {
                        const r = await fetch(`/api/leads/${encodeURIComponent(recordId)}/owner`, {
                          method: 'POST', headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({ email }),
                        })
                        if (r.ok) { setAssigned({ id: viewOverviewLead.id, email }); setAssignError(null) }
                        else {
                          const j = await r.json().catch(() => ({}))
                          setAssignError({ id: viewOverviewLead.id, msg: String(j.error || 'That assignment did not save.') })
                        }
                      } finally { setAssigning(false) }
                    }}
                    className="text-xs bg-white border border-gray-300 rounded-lg px-2 py-1.5 text-gray-800 focus:outline-none focus:border-blue-500 cursor-pointer disabled:opacity-50 max-w-[190px]">
                    {/* Not "Unassigned" — the popup does not load who owns
                        this lead, and a box reading Unassigned over a lead that
                        already has an owner is a lie. It is an action list
                        until somebody picks, and then it shows what they
                        picked. */}
                    <option value="">{assigned && assigned.id === viewOverviewLead.id && assigned.email ? 'Unassign' : 'Assign to…'}</option>
                    {/* Agents only. Admins and the built-in account run the
                        system rather than working leads, and offering them made
                        the list twice as long as the team it describes. */}
                    {teamAgents.filter((a) => a.assignable).map((a) => (
                      <option key={a.email} value={a.email}>{a.email}</option>
                    ))}
                  </select>
                  {assignError && assignError.id === viewOverviewLead.id && (
                    <span role="alert" className="text-[11px] font-medium text-red-700 max-w-[220px]">{assignError.msg}</span>
                  )}
                </label>
              )}
              {canRecords && <a href={leadRecordHref(leadRecordId(viewOverviewLead))}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-100 transition-colors">Open record</a>}
              {viewOverviewLead.email && (
                <a href={`mailto:${viewOverviewLead.email}`} className="px-3 py-1.5 text-xs font-medium text-white rounded-lg transition-colors" style={{ backgroundColor: accentColor }}>Reply by email</a>
              )}
            </div>
          </div>
        </div>
        )
      })()}

      {/* Daily performance table: click a day's Chats count to see exactly
          those sessions instead of just a number. Each row jumps straight
          into that conversation on the Conversations tab. */}
      {viewDayChats && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setViewDayChats(null)}>
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-md max-h-[80vh] flex flex-col">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-gray-200">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">
                  {new Date(`${viewDayChats.date}T00:00:00Z`).toLocaleDateString('en', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}
                </p>
                <p className="text-xs text-gray-500">{viewDayChats.chatSessions.length} chat{viewDayChats.chatSessions.length !== 1 ? 's' : ''}</p>
              </div>
              <button onClick={() => setViewDayChats(null)} className="text-gray-400 hover:text-gray-700 leading-none flex-shrink-0" title="Close"><X size={15} strokeWidth={2} aria-hidden /></button>
            </div>
            <div className="overflow-y-auto">
              {viewDayChats.chatSessions.map((cs, i) => {
                const site = sites.find((s) => s.site_id === cs.site_id)
                const accent = SITE_ACCENT[cs.site_id] ?? '#6b7280'
                return (
                  <a key={cs.session_id + i} href={conversationHref(cs.session_id, cs.site_id)}
                    onClick={(e) => {
                      if (e.metaKey || e.ctrlKey || e.shiftKey) return // let the browser open a new tab/window
                      e.preventDefault()
                      openConversationBySession({ sessionId: cs.session_id, siteId: cs.site_id, siteName: site?.name })
                      setTab('conversations')
                      setViewDayChats(null)
                    }}
                    className="w-full text-left px-5 py-3 border-b border-gray-100 last:border-b-0 hover:bg-gray-100 transition-colors flex items-center justify-between gap-2"
                    style={{ borderLeft: `3px solid ${accent}` }}>
                    <span className="text-sm text-gray-800 truncate">{site?.name ?? cs.site_id}</span>
                    <span className="text-xs text-indigo-700 flex-shrink-0">View chat →</span>
                  </a>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* Per-agent breakdown for a single day: who picked up how many chats. */}
      {viewDayAgents && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setViewDayAgents(null)}>
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-sm max-h-[80vh] flex flex-col">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-gray-200">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-gray-900">
                  {new Date(`${viewDayAgents.date}T00:00:00Z`).toLocaleDateString('en', { weekday: 'long', month: 'short', day: 'numeric', timeZone: 'UTC' })}
                </p>
                <p className="text-xs text-gray-500">Chats picked up per agent · {viewDayAgents.picked} total</p>
              </div>
              <button onClick={() => setViewDayAgents(null)} className="text-gray-400 hover:text-gray-700 leading-none flex-shrink-0" title="Close"><X size={15} strokeWidth={2} aria-hidden /></button>
            </div>
            <div className="overflow-y-auto">
              {(viewDayAgents.byAgent ?? []).map((a, i) => (
                <div key={a.email + i} className="flex items-center justify-between gap-3 px-5 py-3 border-b border-gray-100 last:border-b-0">
                  <span className="text-sm text-gray-800 truncate">{agentShort(a.email)}<span className="text-gray-400 text-xs ml-1.5 hidden sm:inline">{a.email}</span></span>
                  <span className="text-sm font-semibold text-green-700 tabular-nums flex-shrink-0 bg-green-100 rounded-full px-2.5 py-0.5">{a.picked}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Billing lead details — any billing row (chat, quote or checkout)
          opens here. Quote/checkout show the full email text; chat leads
          show their capture details instead, with a jump into the chat.
          Prev/Next walk the same filtered list currently on screen (site
          filter included), so browsing several leads doesn't mean closing
          and reopening the modal each time. */}
      {viewQuote && (() => {
        const navList = (billing?.leads ?? [])
          .filter((l) => l.source === viewQuote.source)
          .filter((l) => !billingSiteFilter || l.site_id === billingSiteFilter)
        const idx = navList.findIndex((l) => l.session_id === viewQuote.session_id)
        const hasPrev = idx > 0
        const hasNext = idx !== -1 && idx < navList.length - 1
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setViewQuote(null)}>
          <div onClick={(e) => e.stopPropagation()} className="bg-white rounded-2xl border border-gray-200 shadow-xl w-full max-w-lg max-h-[80vh] flex flex-col">
            <div className="flex items-start justify-between gap-3 px-5 py-4 border-b border-gray-200">
              <div className="min-w-0">
                <p className={`text-[11px] font-semibold rounded-full px-2 py-0.5 inline-block mb-1.5 border ${viewQuote.source === 'checkout' ? 'text-purple-700 bg-purple-100 border-purple-200' : viewQuote.source === 'chat' ? 'text-blue-700 bg-blue-100 border-blue-200' : 'text-amber-700 bg-amber-100 border-amber-200'}`}><span className="inline-flex items-center gap-1.5">{viewQuote.source === 'checkout'
                  ? <><ShoppingCart size={11} strokeWidth={2} aria-hidden /> Checkout</>
                  : viewQuote.source === 'chat'
                    ? <><MessageSquare size={11} strokeWidth={2} aria-hidden /> Chat</>
                    : <><Mail size={11} strokeWidth={2} aria-hidden /> Quote</>}</span></p>
                <p className="text-sm font-semibold text-gray-900 truncate">{viewQuote.name || viewQuote.email || 'Marked as lead'}</p>
                <p className="text-xs text-gray-500 truncate">{viewQuote.email ?? '—'}{viewQuote.phone ? ` · ${viewQuote.phone}` : ''} · {viewQuote.site_name} · {formatDateTime(viewQuote.captured_at)}</p>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                {idx !== -1 && <span className="text-[11px] text-gray-400 tabular-nums mr-1">{idx + 1}/{navList.length}</span>}
                <button onClick={() => hasPrev && setViewQuote(navList[idx - 1])} disabled={!hasPrev}
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent transition-colors" title="Previous lead">‹</button>
                <button onClick={() => hasNext && setViewQuote(navList[idx + 1])} disabled={!hasNext}
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-gray-500 hover:text-gray-800 hover:bg-gray-100 disabled:opacity-30 disabled:hover:bg-transparent transition-colors" title="Next lead">›</button>
                <button onClick={() => setViewQuote(null)} className="text-gray-400 hover:text-gray-700 leading-none ml-1.5 px-1" title="Close"><X size={15} strokeWidth={2} aria-hidden /></button>
              </div>
            </div>
            <div className="px-5 py-4 overflow-y-auto">
              {viewQuote.quote_message ? (
                <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{viewQuote.quote_message}</p>
              ) : (
                <div className="text-sm text-gray-800 space-y-1.5">
                  <p><span className="text-gray-500">Phone:</span> {viewQuote.phone || '—'}</p>
                  <p><span className="text-gray-500">Country:</span> {viewQuote.country || '—'}</p>
                  <p><span className="text-gray-500">Source:</span> {cleanReferrer(viewQuote.referrer)}</p>
                  <p><span className="text-gray-500">Agent:</span> {viewQuote.agent ? viewQuote.agent.split('@')[0] : '—'}</p>
                  <p><span className="text-gray-500">Status:</span> <span className="capitalize">{viewQuote.status}</span></p>
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-gray-200 flex justify-end gap-2">
              {viewQuote.source === 'chat' && (
                <button onClick={() => { const l = viewQuote; setViewQuote(null); openConversation(l) }}
                  className="px-3 py-1.5 text-xs font-medium bg-white border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-100 transition-colors">Open chat</button>
              )}
              {canRecords && <a href={leadRecordHref(viewQuote.session_id)}
                className="px-3 py-1.5 text-xs font-medium bg-white border border-gray-300 rounded-lg text-gray-700 hover:bg-gray-100 transition-colors">Open record</a>}
              {viewQuote.email && (
                <a href={`mailto:${viewQuote.email}`} className="px-3 py-1.5 text-xs font-medium text-white rounded-lg transition-colors" style={{ backgroundColor: accentColor }}>Reply by email</a>
              )}
            </div>
          </div>
        </div>
        )
      })()}

      {tab === 'performance' && (
        <div className="p-6 max-w-6xl mx-auto animate-in">
          <div className="flex items-center justify-between flex-wrap gap-3 mb-5">
            <div>
              <h2 className="text-base font-bold text-gray-900">Agent Performance</h2>
              <p className="text-gray-500 text-xs mt-0.5">Per-agent responsiveness &amp; accountability for {WORKSPACE_LABEL[workspace]} — who&apos;s replying, who&apos;s slow, who&apos;s missing chats.</p>
            </div>
            <div className="flex items-center gap-2">
              {/* The full month-end report (all three breakdowns, CSV + PDF)
                  lives on its own route so this tab stays a quick daily view. */}
              {canReports && (
                <a href="/reports" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); router.push('/reports') } }}
                  title="Full month-end report with per-agent, per-site and daily breakdowns, plus CSV and PDF export"
                  className="px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                  Month-end report
                </a>
              )}
              {/* What went out and came back today, per agent (packaging). */}
              {canFollowups && (
                <a href="/followups" onClick={(e) => { if (!e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); router.push('/followups') } }}
                  title="Daily follow-ups: what was sent, who replied and who is waiting, per agent"
                  className="px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                  Daily follow-ups
                </a>
              )}
              <button onClick={() => setPerfMonth(shiftMonth(perfMonth, -1))}
                className="px-2.5 py-1.5 text-xs text-gray-700 bg-gray-100 border border-gray-200 rounded-lg hover:bg-gray-200 transition-colors" title="Previous month"><ChevronLeft size={13} strokeWidth={2} aria-hidden /></button>
              <input type="month" value={perfMonth} max={currentMonth()} onChange={(e) => e.target.value && setPerfMonth(e.target.value)}
                className="bg-gray-100 border border-gray-200 rounded-lg px-2.5 py-1.5 text-xs text-gray-800 focus:outline-none focus:border-gray-400 [color-scheme:dark]" />
              <button onClick={() => { const next = shiftMonth(perfMonth, 1); if (next <= currentMonth()) setPerfMonth(next) }}
                disabled={perfMonth >= currentMonth()}
                className="px-2.5 py-1.5 text-xs text-gray-700 bg-gray-100 border border-gray-200 rounded-lg hover:bg-gray-200 transition-colors disabled:opacity-40 disabled:cursor-not-allowed" title="Next month"><ChevronRight size={13} strokeWidth={2} aria-hidden /></button>
            </div>
          </div>

          {perfLoading ? (
            <div className="space-y-3">
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">{Array.from({ length: 5 }).map((_, i) => <Skel key={i} className="h-20" />)}</div>
              <Skel className="h-64 w-full" />
            </div>
          ) : (
            <>
              {/* Workspace-level summary */}
              <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3 mb-5">
                <div className="bg-gray-100 rounded-2xl p-4 border border-gray-200">
                  <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide mb-1.5">Conversations</p>
                  <p className="text-3xl leading-none font-extrabold text-gray-900 tabular-nums">{perf?.summary.totalConversations ?? 0}</p>
                </div>
                {(() => {
                  const total = perf?.summary.totalConversations ?? 0
                  const answered = perf?.summary.answeredConversations ?? 0
                  const pct = total ? Math.round((answered / total) * 100) : 0
                  const bad = total > 0 && pct < 80
                  return (
                    <div className={`rounded-2xl p-4 border ${bad ? 'bg-red-100 border-red-300' : 'bg-gray-100 border-gray-200'}`} title="Conversations that got at least one agent reply">
                      <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide mb-1.5">Answered</p>
                      <p className={`text-3xl leading-none font-extrabold tabular-nums ${bad ? 'text-red-700' : 'text-gray-900'}`}>{pct}%</p>
                      <p className="text-[10px] text-gray-500 mt-1">{answered} of {total}</p>
                    </div>
                  )
                })()}
                <div className="bg-gray-100 rounded-2xl p-4 border border-gray-200">
                  <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide mb-1.5">Leads</p>
                  <p className="text-3xl leading-none font-extrabold text-emerald-700 tabular-nums">{perf?.summary.totalLeads ?? 0}</p>
                </div>
                <div className="bg-gray-100 rounded-2xl p-4 border border-gray-200">
                  <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide mb-1.5">Avg response</p>
                  <p className="text-3xl leading-none font-extrabold text-gray-900 tabular-nums">{formatMs(perf?.summary.avgResponseMs)}</p>
                </div>
                <div className={`rounded-2xl p-4 border ${(perf?.summary.totalMissed ?? 0) > 0 ? 'bg-amber-50 border-amber-300' : 'bg-gray-100 border-gray-200'}`}>
                  <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide mb-1.5">Missed (slow)</p>
                  <p className={`text-3xl leading-none font-extrabold tabular-nums ${(perf?.summary.totalMissed ?? 0) > 0 ? 'text-amber-700' : 'text-gray-900'}`}>{perf?.summary.totalMissed ?? 0}</p>
                </div>
                <div className={`rounded-2xl p-4 border ${(perf?.summary.totalUnanswered ?? 0) > 0 ? 'bg-red-100 border-red-300' : 'bg-gray-100 border-gray-200'}`}>
                  <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide mb-1.5">Unanswered</p>
                  <p className={`text-3xl leading-none font-extrabold tabular-nums ${(perf?.summary.totalUnanswered ?? 0) > 0 ? 'text-red-700' : 'text-gray-900'}`}>{perf?.summary.totalUnanswered ?? 0}</p>
                </div>
                <div className={`rounded-2xl p-4 border ${(perf?.summary.ignoredVisitors ?? 0) > 0 ? 'bg-red-100 border-red-300' : 'bg-gray-100 border-gray-200'}`}
                  title="Visitors who came to a site this period and left without a single message — they never typed AND no agent ever reached out">
                  <p className="text-gray-500 text-[11px] font-medium uppercase tracking-wide mb-1.5">Ignored visitors</p>
                  <p className={`text-3xl leading-none font-extrabold tabular-nums ${(perf?.summary.ignoredVisitors ?? 0) > 0 ? 'text-red-700' : 'text-gray-900'}`}>{perf?.summary.ignoredVisitors ?? 0}</p>
                </div>
              </div>

              {/* Attribution status — historical-estimate vs accurate-going-forward */}
              {perf && perf.summary.totalReplies > 0 && perf.unattributedReplies > 0 && (
                <div className="mb-4 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-[11px] text-gray-500 flex items-start gap-2">
                  <span className="text-gray-500 mt-px shrink-0"><Info size={13} strokeWidth={2} aria-hidden /></span>
                  <span>
                    <span className="text-gray-700 font-medium">{perf.summary.attributedReplies}</span> of <span className="text-gray-700 font-medium">{perf.summary.totalReplies}</span> agent replies this period are attributed to a specific agent.
                    The remaining <span className="text-gray-700 font-medium">{perf.unattributedReplies}</span> were sent before per-agent tracking was added, so they aren&apos;t counted in the per-agent rows below (the workspace totals above include everything). Attribution is exact going forward.
                  </span>
                </div>
              )}

              {/* Per-agent table */}
              <div className="bg-gray-100 rounded-2xl border border-gray-200 overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-sm min-w-[720px]">
                    <thead>
                      <tr className="border-b border-gray-200 bg-gray-100">
                        {['Agent', 'Conversations', 'Proactive', 'Replies', 'Leads', 'Avg response', 'Slow replies', 'Dropped', 'Last active'].map((h, i) => (
                          <th key={h} className={`px-4 py-2.5 text-[11px] text-gray-500 font-semibold uppercase tracking-wide whitespace-nowrap ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {(perf?.agents ?? []).length === 0 ? (
                        <tr>
                          <td colSpan={9} className="text-center py-10">
                            <div className="flex flex-col items-center">
                              <div className="w-10 h-10 rounded-full bg-gray-200 flex items-center justify-center mb-2 text-gray-500"><Users size={18} strokeWidth={2} aria-hidden /></div>
                              <p className="text-gray-700 text-sm font-medium">No agents in this workspace</p>
                              <p className="text-gray-500 text-xs mt-0.5">Add members to see per-agent performance.</p>
                            </div>
                          </td>
                        </tr>
                      ) : perf!.agents.map((a) => {
                        const idle = a.replies === 0
                        const slowAvg = a.avgResponseMs !== null && a.avgResponseMs > 120000
                        return (
                          <tr key={a.id} className={`border-b border-gray-100 transition-colors ${idle ? 'opacity-60' : 'hover:bg-gray-100'}`}>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-2">
                                <span className="text-gray-800">{a.email}</span>
                                {a.builtin && <span className="text-[9px] px-1.5 py-px rounded-full bg-purple-100 text-purple-700 font-semibold uppercase tracking-wide">admin</span>}
                                {a.former && <span className="text-[9px] px-1.5 py-px rounded-full bg-gray-200 text-gray-500 font-semibold uppercase tracking-wide">former</span>}
                                {idle && <span className="text-[9px] px-1.5 py-px rounded-full bg-amber-100 text-amber-700 font-semibold uppercase tracking-wide">no replies</span>}
                              </div>
                            </td>
                            <td className="px-4 py-3 text-right text-gray-800 tabular-nums">{a.handled}</td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {a.proactive > 0
                                ? <span className="inline-block px-2 py-0.5 rounded-full bg-blue-100 text-blue-700 font-semibold" title="Chats this agent started themselves by messaging a browsing visitor first">{a.proactive}</span>
                                : <span className="text-gray-500">0</span>}
                            </td>
                            <td className="px-4 py-3 text-right text-gray-800 tabular-nums">{a.replies}</td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {a.leads > 0
                                ? <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 font-semibold">{a.leads}</span>
                                : <span className="text-gray-500">0</span>}
                            </td>
                            <td className={`px-4 py-3 text-right tabular-nums font-medium ${slowAvg ? 'text-red-700' : idle ? 'text-gray-500' : 'text-emerald-700'}`}>{formatMs(a.avgResponseMs)}</td>
                            <td className="px-4 py-3 text-right tabular-nums whitespace-nowrap">
                              {a.slowReplies > 0
                                ? <span className="inline-block px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-semibold" title={`${a.slowReplies} of ${a.measuredReplies} measured replies took over 2 minutes`}>{a.slowReplies}{a.measuredReplies > 0 ? ` (${Math.round((a.slowReplies / a.measuredReplies) * 100)}%)` : ''}</span>
                                : <span className="text-gray-500">0</span>}
                            </td>
                            <td className="px-4 py-3 text-right tabular-nums">
                              {a.dropped > 0
                                ? <span className="inline-block px-2 py-0.5 rounded-full bg-red-100 text-red-700 font-bold" title="Conversations where this agent replied last, the visitor followed up, and nobody answered">{a.dropped}</span>
                                : <span className="text-gray-500">0</span>}
                            </td>
                            <td className="px-4 py-3 text-right whitespace-nowrap">
                              {a.lastReplyAt
                                ? <span className={Date.now() - new Date(a.lastReplyAt).getTime() > 24 * 60 * 60 * 1000 ? 'text-amber-700 font-medium' : 'text-gray-600'} title={formatDateTime(a.lastReplyAt)}>{timeAgo(a.lastReplyAt)}</span>
                                : <span className="text-gray-400">—</span>}
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Daily pickup table: visitors that came each day vs how many the
                  team actually engaged (replied to or proactively messaged). */}
              {(perf?.daily ?? []).length > 0 && (
                <div className="bg-gray-100 rounded-2xl border border-gray-200 overflow-hidden mt-5">
                  <div className="px-4 pt-4 pb-1">
                    <h3 className="text-sm font-bold text-gray-900">Daily performance</h3>
                    <p className="text-[11px] text-gray-500 mt-0.5">Per day (Pakistan time): visitors that came, how many the team picked up (replied or proactively messaged), and how many got no contact at all.</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm min-w-[640px]">
                      <thead>
                        <tr className="border-b border-gray-200 bg-gray-100">
                          {['Date', 'Visitors', 'Chats', 'Picked up', 'Not picked', 'Pickup %'].map((h, i) => (
                            <th key={h} className={`px-4 py-2.5 text-[11px] text-gray-500 font-semibold uppercase tracking-wide whitespace-nowrap ${i === 0 ? 'text-left' : 'text-right'}`}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {perf!.daily.map((d) => {
                          const isToday = d.date === new Date(Date.now() + 5 * 3600 * 1000).toISOString().slice(0, 10)
                          const pct = d.visitors ? Math.round((d.picked / d.visitors) * 100) : 0
                          const label = new Date(`${d.date}T00:00:00Z`).toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
                          return (
                            <tr key={d.date} className={`border-b border-gray-100 ${isToday ? 'bg-blue-50/60' : ''}`}>
                              <td className="px-4 py-2.5 text-gray-800 whitespace-nowrap">{label}{isToday && <span className="ml-1.5 text-[9px] font-semibold text-blue-700 bg-blue-100 border border-blue-200 rounded-full px-1.5 py-px">today</span>}</td>
                              <td className="px-4 py-2.5 text-right text-gray-800 tabular-nums">{d.visitors}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums">
                                {d.chats > 0
                                  ? <button onClick={() => setViewDayChats(d)} className="text-blue-700 hover:underline hover:text-blue-800 font-medium" title="View these chats">{d.chats}</button>
                                  : <span className="text-gray-800">0</span>}
                              </td>
                              <td className="px-4 py-2.5 text-right tabular-nums">
                                {d.picked > 0
                                  ? (d.byAgent && d.byAgent.length > 0
                                      ? <button onClick={() => setViewDayAgents(d)} title="See which agent picked up how many" className="inline-block px-2 py-0.5 rounded-full bg-green-100 text-green-700 font-semibold hover:bg-green-200">{d.picked} ›</button>
                                      : <span className="inline-block px-2 py-0.5 rounded-full bg-green-100 text-green-700 font-semibold">{d.picked}</span>)
                                  : <span className="text-gray-500">0</span>}
                              </td>
                              <td className="px-4 py-2.5 text-right tabular-nums">
                                {d.notPicked > 0
                                  ? <span className={`font-semibold ${d.picked === 0 ? 'text-red-600' : 'text-gray-700'}`}>{d.notPicked}</span>
                                  : <span className="text-gray-500">0</span>}
                              </td>
                              <td className={`px-4 py-2.5 text-right tabular-nums font-semibold ${pct === 0 ? 'text-red-600' : pct < 10 ? 'text-amber-700' : 'text-green-700'}`}>{pct}%</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Attendance register: when each agent was online, per PKT day. */}
              {attendance.length > 0 && (
                <div className="bg-gray-100 rounded-2xl border border-gray-200 overflow-hidden mt-5">
                  <div className="px-4 pt-4 pb-1">
                    <h3 className="text-sm font-bold text-gray-900">Agent attendance</h3>
                    <p className="text-[11px] text-gray-500 mt-0.5">Dashboard online time per agent per day (Pakistan time) — when they signed on, when they were last seen, and total hours with the dashboard open.</p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm min-w-[640px]">
                      <thead>
                        <tr className="border-b border-gray-200 bg-gray-100">
                          {['Date', 'Agent', 'First seen', 'Last seen', 'Online time'].map((h, i) => (
                            <th key={h} className={`px-4 py-2.5 text-[11px] text-gray-500 font-semibold uppercase tracking-wide whitespace-nowrap ${i < 2 ? 'text-left' : 'text-right'}`}>{h}</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {attendance.map((a, i) => {
                          const showDate = i === 0 || attendance[i - 1].date !== a.date
                          const label = new Date(`${a.date}T00:00:00Z`).toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })
                          const hours = a.secs >= 3600 ? `${Math.floor(a.secs / 3600)}h ${Math.round((a.secs % 3600) / 60)}m` : `${Math.round(a.secs / 60)}m`
                          return (
                            <tr key={`${a.date}|${a.email}`} className="border-b border-gray-100">
                              <td className="px-4 py-2.5 text-gray-800 whitespace-nowrap">{showDate ? label : ''}</td>
                              <td className="px-4 py-2.5 text-gray-700 whitespace-nowrap">{a.email.split('@')[0]}</td>
                              <td className="px-4 py-2.5 text-right text-gray-600 text-xs whitespace-nowrap">{formatTime(a.first)}</td>
                              <td className="px-4 py-2.5 text-right text-gray-600 text-xs whitespace-nowrap">{formatTime(a.last)}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums font-semibold text-gray-800">{hours}</td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                  <p className="px-4 py-2 text-[10px] text-gray-400">Tracking starts today — days before this feature shipped have no data. An agent only accrues time while their dashboard tab is open.</p>
                </div>
              )}

              <p className="text-gray-500 text-[11px] mt-3 leading-relaxed">
                <span className="text-gray-500 font-medium">How to read this:</span> Avg response is the time between a visitor&apos;s message and the agent&apos;s reply.
                A reply is &quot;slow&quot; if it took longer than 2 minutes. <span className="text-emerald-700">Leads</span> = conversations the agent handled that captured a lead.
                <span className="text-red-600"> Dropped</span> = the agent replied last in a conversation, the visitor followed up, and nobody ever answered — owned by that agent.
                <span className="text-gray-700"> Last active</span> = the agent&apos;s most recent reply (amber if over a day ago).
                <span className="text-amber-700"> Missed</span> = a visitor messaged while the bot was off and no agent replied within 2 minutes.
                <span className="text-red-600"> Unanswered</span> = a conversation still waiting on its first agent reply.
                <span className="text-red-600"> Ignored visitors</span> = visitors who came and left without a single message — they never typed and no agent ever reached out.
                <span className="text-blue-700"> Proactive</span> = chats the agent started themselves by messaging a browsing visitor first.
                Missed, unanswered &amp; ignored are workspace-wide (no single agent owns them); <span className="text-gray-700">Answered %</span> is the share of conversations that got at least one agent reply.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  )
}

// Who reached a lead first and how long it took — the quote bot is meant to
// write within ~5 minutes, an agent may beat it. Green within 5 minutes, amber
// within the hour, red after that; a lead nobody has answered says so, with
// how long it has waited.
function FirstResponseCell({ lead }: { lead: Lead }) {
  const f = lead.firstResponse
  if (f === undefined) return <span className="text-gray-300" aria-label="Not tracked for leads older than two weeks">—</span>
  const age = (m: number) => (m < 60 ? `${m}m` : m < 1440 ? `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}` : `${Math.floor(m / 1440)}d`)
  if (!f) {
    const waited = lead.waitingMinutes ?? 0
    return <span className="text-[11px] text-gray-500" title="Nobody has emailed, messaged, called or chatted with this lead since it arrived">No reply yet · {age(waited)}</span>
  }
  const tone = f.minutes <= 5 ? 'bg-green-100 text-green-700 border-green-300' : f.minutes <= 60 ? 'bg-amber-100 text-amber-700 border-amber-300' : 'bg-red-100 text-red-700 border-red-300'
  const how = { email: 'email', whatsapp: 'WhatsApp', call: 'call', chat: 'chat' }[f.via]
  return (
    <span title={`${f.name} answered first by ${how}, ${age(f.minutes)} after the lead arrived`}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}>
      {f.by === 'bot' ? <Bot size={11} strokeWidth={2.2} aria-hidden /> : null}
      {f.by === 'bot' ? 'Bot' : f.name.split(' ')[0]} · {age(f.minutes)}
    </span>
  )
}

