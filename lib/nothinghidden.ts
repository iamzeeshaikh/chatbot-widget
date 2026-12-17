// "Nothing hidden": every enquiry ZeeOps or ZeeDesk stores must be on a screen
// the team looks at. The detectors are pure (lib/nothinghiddencore.ts); this
// file reads what is stored, asks the dashboard's OWN list endpoints what they
// show, reconciles the two per entry path, keeps a history of runs and tells
// the owner when a check turns red.
//
// Ported from WizPack (lib/nothinghidden.ts there) on 18 Dec 2026, at the
// owner's rule: a record that is stored but visible to nobody is not
// acceptable, and a mismatch must reach him the same day.
//
// "Visible" is never re-implemented here. The four list endpoints the screens
// call (/api/admin/leads-list, /api/admin/conversations, /api/inbox,
// /api/inbox/whatsapp) are CALLED, in process, as the workspace's built-in
// admin, and their answer is the visible set. A filter bug or a row cap in any
// of them therefore shows up as a stored record that is missing, which is the
// whole point. The built-in admin sees every lead of the workspace (team-lead
// rule), so "missing for the admin" means missing for everybody.
//
// Packaging and ZeeDesk are checked separately, each against its own sites,
// its own lists and its own ledger. SPORTS IS NEVER READ: every query is scoped
// to the workspace's site roster, and the "on no dashboard" query excludes
// every rostered site, sports' included.
//
// Runs from Vercel Cron (/api/crm/nothing-hidden, hourly at :07 — 18 Dec 2026, to keep the load off work hours) and when an
// admin presses "Run now". It writes nothing but its own `crm_nh_run` /
// `crm_nh_alert` rows (reserved zeeops-crm site) and the alert email/push.

import { NextRequest } from 'next/server'
import { supabase, fetchAllPages, warnIfCapped, type PageQuery } from './supabase'
import { HARDCODED_ACCOUNTS, SESSION_COOKIE, signSession } from './auth'
import { REMINDER_SITE } from './reminders'
import { PACKAGING_SITES, SPORTS_SITES, ZEEDESK_SITES, siteWorkspace, workspaceSites, type Workspace } from './workspaces'
import { CRM_WA_IN_ROLE, CRM_CALL_ROLE, CRM_STAGE_ROLE } from './crm'
import { CRM_EMAIL_IN_ROLE, CRM_EMAIL_SWEEP_ROLE } from './emailreply'
import { CRM_TASK_ROLE, parseCrmTask } from './tasks'
import { INTAKE_DROP_ROLE, INTAKE_DROP_SESSION, parseIntakeDrop } from './intakedrop'
import { CRM_INTAKE_PULL_ROLE } from './gmailintake'
import { LEAD_CAPTURE_ROLE, parseLeadCapture } from './leadtracking'
import { CONTACT_ROLE } from './visitor'
import { leadSource, QUOTE_TAG } from './quoteintake'
import { sessionForLead } from './notalead'
import { connectionFor, googleConfig, sendEmail } from './gmail'
import { sendPushToMember } from './push'
import { PUSH_TO, zeedeskTeam } from './healthwatch'
import {
  reconcile, detectNoHome, detectHeldBack, isRoleTask, detectChatWaits, detectNoReply, detectCaps, detectIntake, detectSiteSilence, detectWidgetPings, detectTaskReach, alertDue, ms,
  NH_RUN_ROLE, NH_ALERT_ROLE, NH_WORKSPACES, isNhWorkspace, nhSession,
  type NhWorkspace, type Check, type StoredItem, type PathDef, type PathRow, type DropRow, type CapRow, type ChatSummary, type ListedLead, type AlertMark,
} from './nothinghiddencore'
import { GET as leadsListGET } from '@/app/api/admin/leads-list/route'
import { GET as conversationsGET } from '@/app/api/admin/conversations/route'
import { GET as inboxGET } from '@/app/api/inbox/route'
import { GET as whatsappGET } from '@/app/api/inbox/whatsapp/route'

export { NH_RUN_ROLE, NH_ALERT_ROLE, NH_WORKSPACES, isNhWorkspace, nhSession, type NhWorkspace }

const WINDOW_DAYS = 7
const DAY = 86_400_000
/** Same floor the leads list reads from (app/api/admin/leads-list). */
const TRACKING_START = '2026-06-01T00:00:00Z'
/** The owner's own address, as WizPack's alert uses (lib/brand.ts there). */
export const NH_OWNER_EMAIL = 'shanzeeshan571@gmail.com'
/** The one Workspace mailbox ZeeOps can send from without a person (lib/healthwatch.ts). */
const ALERT_FROM = 'dev@zeecustomboxes.com'
const PUBLIC_BASE: Record<NhWorkspace, string> = { packaging: 'https://chat.zeeops.dev', zeedesk: 'https://app.zeedesk.dev' }
const PAGE_PATH: Record<NhWorkspace, string> = { packaging: '/nothing-hidden', zeedesk: '/#nothinghidden' }
const PREFIX: Record<NhWorkspace, string> = { packaging: 'ZeeOps', zeedesk: 'ZeeDesk' }
/** Every rostered site: anything stored on a site outside it has no dashboard at all. */
const ALL_ROSTER = [...PACKAGING_SITES, ...ZEEDESK_SITES, ...SPORTS_SITES]
/** Reserved ledger sites (zeeops-crm, zeeops-push …) carry no enquiries. */
const isReservedSite = (s: string) => /^(zeeops|zeedesk|wizpack)-/.test(s)

export interface SiteRow { site: string; leads: number; chats: number; held: number; noHome: number }
export interface HeldItem { id: string; at: string; site: string; reason: string; detail: string; name: string; excerpt: string; filed?: boolean }
export interface NhRun {
  at: string; workspace: NhWorkspace; windowDays: number; ok: boolean
  checks: (Check & { ids?: string[] })[]; paths: PathRow[]; sites: SiteRow[]
  trigger: 'cron' | 'admin' | 'dry'
  alert?: { keys: string[]; how: string[] }
  /** How long each list endpoint took, ms: the load this run put on the app. */
  timings: Record<string, number>
  errors: string[]
}

const iso = (t: number) => new Date(t).toISOString()
const leadHref = (ws: NhWorkspace, rec: string) => ws === 'zeedesk' ? `/#lead/${encodeURIComponent(rec)}` : `/leads/${encodeURIComponent(rec)}`
const chatHref = (ws: NhWorkspace, sid: string, site: string) => ws === 'zeedesk' ? `/#chats/${encodeURIComponent(sid)}` : `/?session=${encodeURIComponent(sid)}&site=${encodeURIComponent(site)}`

// ── The screens' own answer ──────────────────────────────────────────────────

/** Calls a list endpoint in process as the workspace's built-in admin. */
async function asAdmin<T>(ws: NhWorkspace, path: string, handler: (req: NextRequest) => Promise<Response>, timings: Record<string, number>): Promise<T> {
  const acct = HARDCODED_ACCOUNTS.find((a) => a.workspace === ws)
  if (!acct) throw new Error(`no built-in admin for ${ws}`)
  // An unlisted host binds no workspace (lib/workspaces.ts HOST_WORKSPACES).
  const req = new NextRequest(`http://nothing-hidden.internal${path}`, {
    headers: { cookie: `${SESSION_COOKIE}=${signSession({ t: 'h', e: acct.email })}` },
  })
  const t0 = Date.now()
  const res = await handler(req)
  timings[path] = Date.now() - t0
  if (!res.ok) throw new Error(`${path} answered ${res.status}`)
  return await res.json() as T
}

interface ListLeadRow {
  id: string; site_id: string; created_at: string; email?: string | null; session_id?: string | null; message?: string | null
  notALead?: boolean; stage?: string; firstResponse?: unknown; owner?: string | null
}

// ── What is stored ───────────────────────────────────────────────────────────

/** The entry paths, in the order the page shows them. */
const PATHS: PathDef[] = [
  { key: 'quote', label: 'Quote forms', where: 'Leads' },
  { key: 'direct', label: 'Emails to info@ (direct)', where: 'Leads' },
  { key: 'spam_rescue', label: 'Customer emails rescued from Gmail Spam', where: 'Leads' },
  { key: 'checkout', label: 'Cart orders', where: 'Leads' },
  { key: 'whatsapp_lead', label: 'New WhatsApp enquirers', where: 'Leads' },
  { key: 'call_lead', label: 'New callers (calls, voicemail)', where: 'Leads' },
  { key: 'chat_form', label: 'Chat widget lead form', where: 'Leads' },
  { key: 'reorder', label: 'Reorders', where: 'Leads' },
  { key: 'chat_lead', label: 'Chat leads (contact left in chat)', where: 'Leads' },
  { key: 'chat', label: 'Chat conversations', where: 'Live chat' },
  { key: 'reply', label: 'Customer email replies', where: 'Inbox' },
  { key: 'whatsapp', label: 'WhatsApp messages', where: 'Inbox → WhatsApp' },
  { key: 'call', label: 'Calls and voicemails', where: 'The lead record (Leads)' },
  { key: 'orphan', label: 'Stored on a site no dashboard lists', where: 'Nowhere' },
]

function leadPath(message: string | null | undefined): string {
  const src = leadSource(message)
  if (src === 'quote') {
    const body = String(message ?? '').slice(QUOTE_TAG.length)
    if (body.startsWith('Direct email to info@')) return 'direct'
    if (/\(Gmail had filed this email under Spam\.\)/.test(String(message ?? ''))) return 'spam_rescue'
    return 'quote'
  }
  return src === 'whatsapp' ? 'whatsapp_lead' : src === 'call' ? 'call_lead' : src === 'chat' ? 'chat_form' : src
}

/** A crm_call row a customer started (not one an agent placed). */
function inboundCall(message: string): boolean {
  try {
    const o = JSON.parse(message) as { by?: string; status?: string }
    const st = String(o.status ?? '')
    return !String(o.by ?? '').includes('@') || st.startsWith('inbound') || st === 'voicemail' || st === 'missed'
  } catch { return false }
}

type Row = { session_id: string; site_id: string; created_at: string }

async function headCount(build: () => PromiseLike<{ count: number | null; error: { message: string } | null }>, errors: string[], what: string): Promise<number> {
  const { count, error } = await build()
  if (error) { errors.push(`${what}: ${error.message}`); return 0 }
  return count ?? 0
}

function firstPerSession<T extends Row>(rows: T[]): T[] {
  const m = new Map<string, T>()
  for (const r of rows) if (!m.has(r.session_id)) m.set(r.session_id, r)
  return [...m.values()]
}

/** Messages the intake did not file as leads, for this workspace (unknown sites count as packaging's). */
export async function heldBackItems(ws: NhWorkspace, days = 30): Promise<HeldItem[]> {
  const since = iso(Date.now() - days * DAY)
  const [drops, pulls] = await Promise.all([
    fetchAllPages<{ id: number | string; message: string; created_at: string }>(() => supabase.from('chat_logs')
      .select('id, message, created_at').eq('session_id', INTAKE_DROP_SESSION).eq('role', INTAKE_DROP_ROLE)
      .gte('created_at', since).order('created_at', { ascending: false }).order('id', { ascending: false }), 20_000),
    // What the Gmail pull read in Spam (or as a direct email) and left there
    // because the model said it was not a customer: listed so a person can see it.
    fetchAllPages<{ id: number | string; message: string; created_at: string }>(() => supabase.from('chat_logs')
      .select('id, message, created_at').eq('session_id', 'zeeops-intake-pull').eq('role', CRM_INTAKE_PULL_ROLE)
      .or('message.like.%"result":"spam-folder"%,message.like.%"result":"not-a-customer"%')
      .gte('created_at', since).order('created_at', { ascending: false }).order('id', { ascending: false }), 20_000),
  ])
  const mine = (site: string) => { const w = siteWorkspace(site); return w === ws || (!w && ws === 'packaging') }
  const out: HeldItem[] = []
  const emails = new Map<string, string>()
  for (const r of drops) {
    const d = parseIntakeDrop(r.message)
    if (!d || !mine(d.siteId)) continue
    out.push({ id: String(r.id), at: d.at || r.created_at, site: d.siteId, reason: d.reason, detail: d.detail ?? '', name: d.name ?? '', excerpt: String(d.excerpt ?? '').slice(0, 600) })
    if (d.email && (d.reason === 'unmatched' || (d.reason === 'spam' && !d.detail))) emails.set(String(r.id), d.email.trim().toLowerCase())
  }
  for (const r of pulls) {
    try {
      const o = JSON.parse(r.message) as Record<string, string>
      const site = String(o.siteId ?? '')
      if (!mine(site)) continue
      out.push({ id: `pull-${r.id}`, at: o.at || r.created_at, site, reason: o.result === 'spam-folder' ? 'left-in-spam' : 'not-a-customer', detail: String(o.detail ?? ''), name: String(o.from ?? ''), excerpt: String(o.subject ?? '') })
    } catch { /* skip */ }
  }
  // Settled once that customer is a lead of ours (filed by hand, or wrote again).
  const ask = [...new Set(emails.values())].filter((e) => /^[^\s,()%*]+@[^\s,()%*]+$/.test(e))
  const found = new Set<string>()
  for (let i = 0; i < ask.length; i += 50) {
    const { data } = await supabase.from('leads').select('email').in('email', ask.slice(i, i + 50))
    for (const r of data ?? []) found.add(String(r.email ?? '').toLowerCase())
  }
  for (const h of out) { const e = emails.get(h.id); if (e && found.has(e)) h.filed = true }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

// ── One pass ─────────────────────────────────────────────────────────────────

/** One full pass for one workspace: read, reconcile, detect. Writes nothing. */
export async function inspect(ws: NhWorkspace, now = Date.now()): Promise<Omit<NhRun, 'trigger' | 'alert'>> {
  const errors: string[] = []
  const timings: Record<string, number> = {}
  const sites = workspaceSites(ws as Workspace)
  // A few minutes inside the lists' own 7-day windows, so a record on the
  // boundary is not called missing because the clock moved between reads.
  const since = iso(now - WINDOW_DAYS * DAY + 15 * 60_000)
  const since14 = iso(now - 14 * DAY)
  const notRoster = `(${ALL_ROSTER.map((s) => `"${s}"`).join(',')})`
  const safe = async <T,>(what: string, p: Promise<T>, fallback: T): Promise<T> => {
    try { return await p } catch (e) { errors.push(`${what}: ${e instanceof Error ? e.message : String(e)}`); return fallback }
  }

  // The four lists, exactly as the screens get them.
  const [list, convs, inbox, wa] = await Promise.all([
    safe('leads list', asAdmin<{ leads: ListLeadRow[] }>(ws, '/api/admin/leads-list', leadsListGET, timings), { leads: [] }),
    safe('conversations', asAdmin<{ sessions: ChatSummary[] }>(ws, '/api/admin/conversations', conversationsGET, timings), { sessions: [] }),
    safe('inbox', asAdmin<{ threads: { leadId: string }[] }>(ws, '/api/inbox', inboxGET, timings), { threads: [] }),
    safe('whatsapp inbox', asAdmin<{ threads: { leadId: string }[] }>(ws, '/api/inbox/whatsapp', whatsappGET, timings), { threads: [] }),
  ])
  const listFailed = errors.length > 0

  const visible = new Set<string>()
  for (const l of list.leads) {
    visible.add(`lead:${l.id}`)
    visible.add(`sess:${sessionForLead(l)}`)
    if (l.session_id) visible.add(`sess:${l.session_id}`)
    if (!String(l.id).startsWith('cap-')) visible.add(`sess:quote-${l.id}`)
    const e = String(l.email ?? '').trim().toLowerCase()
    if (e) visible.add(`key:${l.site_id}|${e}`)
  }
  for (const s of convs.sessions) visible.add(`chat:${s.session_id}`)
  for (const t of inbox.threads) visible.add(`mail:${t.leadId}`)
  for (const t of wa.threads) visible.add(`wa:${t.leadId}`)

  // What is stored in the window, on this workspace's sites.
  const page = <T,>(what: string, cap: number, make: () => PageQuery<T>) =>
    fetchAllPages<T>(make, cap).then((r) => { warnIfCapped(`nothing-hidden ${ws}: ${what}`, r.length, cap); return r })
  const t0 = Date.now()
  const [leads, leads14, captures, chats, replies, waIn, calls, held, pingRows, pullLast, sweepLast, taskRows, orphanLeads, orphanChats, orphanWa, orphanCalls] = await Promise.all([
    page<{ id: string; site_id: string; created_at: string; message: string | null }>('leads', 20_000, () => supabase.from('leads')
      .select('id, site_id, created_at, message').in('site_id', sites).gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: true })),
    page<{ site_id: string; created_at: string }>('leads 14d', 20_000, () => supabase.from('leads')
      .select('site_id, created_at').in('site_id', sites).gte('created_at', since14)
      .order('created_at', { ascending: false }).order('id', { ascending: true })),
    page<Row & { message: string }>('chat leads', 20_000, () => supabase.from('chat_logs')
      .select('session_id, site_id, created_at, message').eq('role', LEAD_CAPTURE_ROLE).in('site_id', sites).gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: true })),
    page<Row>('chats', 50_000, () => supabase.from('chat_logs')
      .select('session_id, site_id, created_at').eq('role', 'user').in('site_id', sites).gte('created_at', since)
      .not('session_id', 'like', 'quote-%')
      .order('created_at', { ascending: false }).order('id', { ascending: true })),
    page<Row>('replies', 20_000, () => supabase.from('chat_logs')
      .select('session_id, site_id, created_at').eq('role', CRM_EMAIL_IN_ROLE).in('site_id', sites).gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: true })),
    page<Row>('whatsapp', 20_000, () => supabase.from('chat_logs')
      .select('session_id, site_id, created_at').eq('role', CRM_WA_IN_ROLE).in('site_id', sites).gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: true })),
    page<Row & { message: string }>('calls', 20_000, () => supabase.from('chat_logs')
      .select('session_id, site_id, created_at, message').eq('role', CRM_CALL_ROLE).in('site_id', sites).gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: true })),
    heldBackItems(ws),
    page<{ site_id: string; last_seen: string }>('widget pings', 100_000, () => supabase.from('active_visitors')
      .select('site_id, last_seen').in('site_id', sites).gte('last_seen', iso(now - 72 * 3_600_000))
      .order('last_seen', { ascending: false }).order('session_id', { ascending: true })),
    supabase.from('chat_logs').select('created_at').eq('session_id', 'zeeops-intake-pull').eq('role', CRM_INTAKE_PULL_ROLE)
      .order('created_at', { ascending: false }).limit(1),
    supabase.from('chat_logs').select('created_at').eq('role', CRM_EMAIL_SWEEP_ROLE).order('created_at', { ascending: false }).limit(1),
    page<{ session_id: string; site_id: string; message: string }>('tasks', 30_000, () => supabase.from('chat_logs')
      .select('session_id, site_id, message').eq('role', CRM_TASK_ROLE).in('site_id', sites).gte('created_at', iso(now - 60 * DAY))
      // Only the bot's tasks: every revision is a full snapshot carrying created_by.
      .like('message', '%"created_by":"zeeops-bot"%')
      .order('created_at', { ascending: false }).order('id', { ascending: false })),
    // On no dashboard at all: a site no roster lists (never a sports site, which
    // is rostered). Told to the packaging run only; ZeeDesk reads none of it.
    ws === 'packaging' ? page<{ id: string; site_id: string; created_at: string }>('orphan leads', 5_000, () => supabase.from('leads')
      .select('id, site_id, created_at').not('site_id', 'in', notRoster).gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: true })) : Promise.resolve([]),
    ws === 'packaging' ? page<Row>('orphan chats', 5_000, () => supabase.from('chat_logs')
      .select('session_id, site_id, created_at').eq('role', 'user').not('site_id', 'in', notRoster).gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: true })) : Promise.resolve([]),
    ws === 'packaging' ? page<Row>('orphan whatsapp', 5_000, () => supabase.from('chat_logs')
      .select('session_id, site_id, created_at').eq('role', CRM_WA_IN_ROLE).not('site_id', 'in', notRoster).gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: true })) : Promise.resolve([]),
    ws === 'packaging' ? page<Row>('orphan calls', 5_000, () => supabase.from('chat_logs')
      .select('session_id, site_id, created_at').eq('role', CRM_CALL_ROLE).not('site_id', 'in', notRoster).gte('created_at', since)
      .order('created_at', { ascending: false }).order('id', { ascending: true })) : Promise.resolve([]),
  ])
  timings.stored = Date.now() - t0

  const stored: StoredItem[] = []
  for (const l of leads) {
    const path = leadPath(l.message)
    stored.push({ id: `lead-${l.id}`, path, site: l.site_id, at: l.created_at, label: `${PATHS.find((p) => p.key === path)?.label ?? 'Lead'}: not on Leads`, href: leadHref(ws, `quote-${l.id}`), keys: [`lead:${l.id}`] })
  }
  for (const c of firstPerSession(captures)) {
    const cap = parseLeadCapture(c.message)
    const e = String(cap?.email ?? '').trim().toLowerCase()
    stored.push({ id: c.session_id, path: 'chat_lead', site: c.site_id, at: c.created_at, label: 'Chat lead: not on Leads', href: leadHref(ws, c.session_id),
      keys: [`lead:cap-${c.session_id}`, `sess:${c.session_id}`, ...(e ? [`key:${c.site_id}|${e}`] : [])] })
  }
  for (const c of firstPerSession(chats)) stored.push({ id: c.session_id, path: 'chat', site: c.site_id, at: c.created_at, label: 'Chat: not on Live chat', href: chatHref(ws, c.session_id, c.site_id), keys: [`chat:${c.session_id}`] })
  for (const r of firstPerSession(replies)) stored.push({ id: `reply-${r.session_id}`, path: 'reply', site: r.site_id, at: r.created_at, label: 'Customer email reply: not in the Inbox', href: leadHref(ws, r.session_id), keys: [`mail:${r.session_id}`] })
  for (const r of firstPerSession(waIn)) stored.push({ id: `wa-${r.session_id}`, path: 'whatsapp', site: r.site_id, at: r.created_at, label: 'WhatsApp message: not in the Inbox', href: leadHref(ws, r.session_id), keys: [`wa:${r.session_id}`] })
  for (const r of firstPerSession(calls.filter((c) => inboundCall(c.message)))) stored.push({ id: `call-${r.session_id}`, path: 'call', site: r.site_id, at: r.created_at, label: 'Call or voicemail: its lead is not on Leads', href: leadHref(ws, r.session_id), keys: [`sess:${r.session_id}`] })
  const orphan = (id: string, what: string, site: string, at: string) => stored.push({ id, path: 'orphan', site, at, label: `${what} on "${site || '(no site)'}", a site no dashboard lists`, keys: [] })
  for (const l of orphanLeads) orphan(`lead-${l.id}`, 'Lead', l.site_id, l.created_at)
  for (const c of firstPerSession(orphanChats.filter((r) => !isReservedSite(r.site_id)))) orphan(c.session_id, 'Chat', c.site_id, c.created_at)
  for (const r of firstPerSession(orphanWa)) orphan(`wa-${r.session_id}`, 'WhatsApp message', r.site_id, r.created_at)
  for (const r of firstPerSession(orphanCalls)) orphan(`call-${r.session_id}`, 'Call', r.site_id, r.created_at)

  // A list that failed to answer would make everything look missing: say so
  // once, as an error, instead of calling hundreds of records hidden.
  const { paths, missing } = reconcile(PATHS, listFailed ? stored.filter((s) => s.path === 'orphan') : stored, visible)
  if (listFailed) for (const p of paths) if (p.key !== 'orphan') p.note = 'Not checked this run: a list did not answer (see errors).'

  const drops: DropRow[] = held.filter((h) => !h.id.startsWith('pull-') && ms(h.at) >= ms(since))
    .map((h) => ({ id: h.id, siteId: h.site, reason: h.reason, detail: h.detail || undefined, at: h.at, name: h.name || undefined, filed: h.filed }))

  // Leads list rows as the no-reply check needs them.
  const listed: ListedLead[] = list.leads.map((l) => ({
    id: String(l.id), site_id: l.site_id, created_at: String(l.created_at ?? ''), source: l.message ? leadSource(l.message) : (String(l.id).startsWith('cap-') ? 'chat' : 'quote'),
    notALead: !!l.notALead, stage: String(l.stage ?? 'new'), firstResponse: l.firstResponse ?? null, hasFirstResponse: 'firstResponse' in l,
  }))
  const recOf = new Map(list.leads.map((l) => [String(l.id), sessionForLead(l)]))

  // Open bot tasks whose assignee is not the lead's owner (owner as the leads list says).
  const ownerOf = new Map<string, string>()
  for (const l of list.leads) { const o = String(l.owner ?? '').trim().toLowerCase(); if (o && !l.notALead) ownerOf.set(sessionForLead(l), o) }
  const latestTask = new Map<string, { t: NonNullable<ReturnType<typeof parseCrmTask>>; leadId: string; site: string }>()
  for (const r of taskRows) { const t = parseCrmTask(r.message); if (t && !latestTask.has(t.id)) latestTask.set(t.id, { t, leadId: r.session_id, site: r.site_id }) }
  const stranded = [...latestTask.values()]
    .filter((e) => !e.t.deleted && e.t.status === 'open' && e.t.created_by === 'zeeops-bot' && e.t.assignee.trim() && !isRoleTask(e.t.title))
    .filter((e) => { const o = ownerOf.get(e.leadId); return !!o && o !== e.t.assignee.trim().toLowerCase() })
    .map((e) => ({ taskId: e.t.id, leadId: e.leadId, site: e.site, title: e.t.title, assignee: e.t.assignee, owner: ownerOf.get(e.leadId)! }))

  // The reads behind the lists, against the cap each list reads up to.
  const linkOr = `role.in.(${LEAD_CAPTURE_ROLE},${CONTACT_ROLE}),and(role.eq.user,message.like.%@%)`
  const [allLeads, allCaps, linkRows, stageRows, taskCount, rpcSessions] = await Promise.all([
    headCount(() => supabase.from('leads').select('id', { count: 'exact', head: true }).in('site_id', sites).gte('created_at', TRACKING_START), errors, 'leads count'),
    headCount(() => supabase.from('chat_logs').select('id', { count: 'exact', head: true }).eq('role', LEAD_CAPTURE_ROLE).in('site_id', sites).gte('created_at', TRACKING_START), errors, 'chat leads count'),
    headCount(() => supabase.from('chat_logs').select('id', { count: 'exact', head: true }).in('site_id', sites).or(linkOr), errors, 'conversation links count'),
    headCount(() => supabase.from('chat_logs').select('id', { count: 'exact', head: true }).eq('role', CRM_STAGE_ROLE).in('site_id', sites), errors, 'stage rows count'),
    headCount(() => supabase.from('chat_logs').select('id', { count: 'exact', head: true }).eq('role', CRM_TASK_ROLE).in('site_id', sites), errors, 'task rows count'),
    // The Live chat list's database summary returns at most 1,000 sessions and
    // is read for every dashboard at once, before any site filter.
    headCount(() => supabase.rpc('session_message_summaries', { since: iso(now - WINDOW_DAYS * DAY) }, { count: 'exact', head: true }), errors, 'chat summaries count'),
  ])
  const caps: CapRow[] = [
    { name: 'Leads since June', rows: allLeads, cap: 20_000, where: 'Leads' },
    { name: 'Chat leads since June', rows: allCaps, cap: 20_000, where: 'Leads' },
    { name: 'Conversation-link rows', rows: linkRows, cap: 20_000, where: 'Leads (chat links)' },
    { name: 'Deal stage rows', rows: stageRows, cap: 100_000, where: 'Leads (stage column)' },
    { name: 'Task rows', rows: taskCount, cap: 30_000, where: 'Tasks' },
    { name: 'Chats of the last 7 days, all dashboards together', rows: rpcSessions, cap: 1_000, where: 'Live chat' },
    { name: 'Email threads listed', rows: inbox.threads.length, cap: 500, where: 'Inbox' },
    { name: 'WhatsApp threads listed', rows: wa.threads.length, cap: 500, where: 'Inbox → WhatsApp' },
  ]

  const pingBySite: Record<string, { count72h: number; last: string }> = {}
  for (const p of pingRows) { const s = (pingBySite[p.site_id] ??= { count72h: 0, last: p.last_seen }); s.count72h++; if (p.last_seen > s.last) s.last = p.last_seen }
  const leadsBySite: Record<string, string[]> = {}
  for (const l of leads14) (leadsBySite[l.site_id] ??= []).push(l.created_at)

  const checks: Check[] = [
    detectNoHome({ missing, drops }),
    detectHeldBack(drops),
    detectChatWaits({ now, sessions: convs.sessions, href: (sid) => chatHref(ws, sid, convs.sessions.find((s) => s.session_id === sid)?.site_id ?? '') }),
    detectNoReply({ now, leads: listed, href: (id) => leadHref(ws, recOf.get(id) ?? `quote-${id}`) }),
    detectCaps(caps),
    detectIntake({ now, lastPullAt: ms(pullLast.data?.[0]?.created_at), lastSweepAt: ms(sweepLast.data?.[0]?.created_at) }),
    detectSiteSilence({ now, bySite: leadsBySite }),
    detectWidgetPings({ now, bySite: pingBySite }),
    detectTaskReach(stranded, (leadId) => leadHref(ws, leadId)),
  ]

  const noHomeSites = new Map<string, number>()
  for (const i of checks[0].items) if (i.site) noHomeSites.set(i.site, (noHomeSites.get(i.site) ?? 0) + 1)
  const chatSessions = firstPerSession(chats)
  const siteRows: SiteRow[] = [...new Set([...sites, ...noHomeSites.keys()])].sort().map((s) => ({
    site: s, leads: leads.filter((l) => l.site_id === s).length, chats: chatSessions.filter((c) => c.site_id === s).length,
    held: drops.filter((d) => d.siteId === s).length, noHome: noHomeSites.get(s) ?? 0,
  }))
  return { at: iso(now), workspace: ws, windowDays: WINDOW_DAYS, ok: checks.every((c) => c.ok) && !listFailed, checks, paths, sites: siteRows, timings, errors }
}

// ── History, alerts, the run ─────────────────────────────────────────────────

/** The newest stored runs of a workspace, newest first. */
export async function runHistory(ws: NhWorkspace, limit = 60): Promise<NhRun[]> {
  const { data } = await supabase.from('chat_logs').select('message').eq('site_id', REMINDER_SITE).eq('session_id', nhSession(ws)).eq('role', NH_RUN_ROLE)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(Math.min(limit, 200))
  const out: NhRun[] = []
  for (const r of data ?? []) { try { out.push(JSON.parse(r.message) as NhRun) } catch { /* skip */ } }
  return out
}

async function recentAlerts(ws: NhWorkspace, now: number): Promise<AlertMark[]> {
  const { data } = await supabase.from('chat_logs').select('message').eq('site_id', REMINDER_SITE).eq('session_id', nhSession(ws)).eq('role', NH_ALERT_ROLE)
    .gte('created_at', iso(now - 2 * DAY)).order('created_at', { ascending: false }).limit(200)
  const out: AlertMark[] = []
  for (const r of data ?? []) { try { const o = JSON.parse(r.message) as AlertMark; if (o.key) out.push({ key: o.key, at: o.at, ids: o.ids ?? [] }) } catch { /* skip */ } }
  return out
}

/** Tells the owner (email) and the workspace's admins (push). Returns what reached whom. */
async function tell(ws: NhWorkspace, red: Check[]): Promise<string[]> {
  const how: string[] = []
  const title = red.length === 1 ? `${PREFIX[ws]}: ${red[0].title} is red` : `${PREFIX[ws]}: ${red.length} checks are red`
  const lines = red.map((c) => `${c.title}: ${c.summary}${c.items.length ? `\n${c.items.slice(0, 8).map((i) => `  - ${i.label}${i.site ? ` (${i.site})` : ''}`).join('\n')}${c.count > 8 ? `\n  - and ${c.count - 8} more` : ''}` : ''}`)
  const body = `${lines.join('\n\n')}\n\nOpen the check: ${PUBLIC_BASE[ws]}${PAGE_PATH[ws]}\n\nThis automatic check runs every hour. A red check is reported once a day, and again sooner only when it finds a new hidden record.`
  // Push: the health watch's people for packaging, that team's own admins for ZeeDesk.
  const pushTo = ws === 'packaging' ? PUSH_TO : (await zeedeskTeam()).admins
  for (const to of pushTo) {
    try {
      if (await sendPushToMember(to, ws, { title, body: red.map((c) => c.summary).join(' ').slice(0, 220), url: PAGE_PATH[ws], tag: `nothing-hidden-${ws}`, sticky: true }) > 0) how.push(`push:${to}`)
    } catch { /* the email still goes */ }
  }
  try {
    const cfg = googleConfig(PUBLIC_BASE.packaging)
    const conn = cfg ? await connectionFor(ALERT_FROM) : null
    if (!cfg) how.push('email: Google is not configured')
    else if (!conn || conn.revoked) how.push(`email: ${ALERT_FROM} is not connected`)
    else {
      const sent = await sendEmail(ALERT_FROM, cfg, { from: ALERT_FROM, to: NH_OWNER_EMAIL, subject: title, body })
      how.push(`email:${ALERT_FROM}->${NH_OWNER_EMAIL} gmail:${sent.id}`)
    }
  } catch (e) {
    how.push(`email failed: ${e instanceof Error ? e.message.slice(0, 160) : String(e)}`)
  }
  return how
}

/** Inspect, alert on what is due, store the run. `dry` computes only. */
export async function runNothingHidden(ws: NhWorkspace, opts: { dry?: boolean; trigger?: 'cron' | 'admin' } = {}): Promise<NhRun> {
  const now = Date.now()
  const result = await inspect(ws, now)
  if (opts.dry) return { ...result, trigger: 'dry' }
  const run: NhRun = { ...result, trigger: opts.trigger ?? 'cron' }
  const due = alertDue(await recentAlerts(ws, now), now, result.checks)
  if (due.length) {
    // Claimed in the ledger before the send: a crash after this loses one
    // alert rather than repeating it every 15 minutes.
    const red = result.checks.filter((c) => due.includes(c.key))
    const { error } = await supabase.from('chat_logs').insert(red.map((c) => ({
      site_id: REMINDER_SITE, session_id: nhSession(ws), role: NH_ALERT_ROLE,
      message: JSON.stringify({ key: c.key, at: iso(now), ids: c.items.slice(0, 300).map((i) => i.id), count: c.count }),
    })))
    if (error) run.errors.push(`alert not claimed: ${error.message}`)
    else run.alert = { keys: due, how: await tell(ws, red) }
  }
  // Items kept to 20 per check in history (ids to 300, so a page can still say
  // what was red); the page's Run now shows the full live run.
  const storedRun = { ...run, checks: run.checks.map((c) => ({ ...c, items: c.items.slice(0, 20), ids: c.items.slice(0, 300).map((i) => i.id) })) }
  const { error } = await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: nhSession(ws), role: NH_RUN_ROLE, message: JSON.stringify(storedRun) })
  if (error) run.errors.push(`run not stored: ${error.message}`)
  return run
}
