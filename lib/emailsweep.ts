// Pull customer replies into the lead timeline.
//
// ── Why polling, not Gmail push ──────────────────────────────────────────────
// Gmail push (users.watch + Cloud Pub/Sub) is real-time, but it watches the
// WHOLE mailbox: every message an agent receives would hit our endpoint and we
// would filter afterwards, which is exactly the "read the agent's wider inbox"
// this phase is supposed to avoid. It also needs a Pub/Sub topic, a public
// subscriber endpoint, and a watch that must be renewed every 7 days — and when
// that renewal lapses, replies stop arriving with nothing to notice it by.
//
// Polling threads we started is the opposite trade: a few minutes of latency in
// exchange for reading only what we already have a thread id for, no new
// infrastructure, and a job that is safe to run late, twice, or after a missed
// window because it is keyed on Gmail's immutable message ids. It reuses the
// cron pattern lib/reminderssweep.ts already established.
//
// ── Nothing fails silently ───────────────────────────────────────────────────
// Every per-agent failure is recorded on the reserved zeeops-crm site as a
// sweep-status row, surfaced by /api/crm/email/status and shown on the record.
// A token that expired, a connection missing the read scope, or a Gmail outage
// are all visible rather than swallowed.

import { supabase } from './supabase'
import { chunks } from './bulk'
import { writeControlRow } from './leadrecord'
import {
  REMINDER_SITE, LEDGER_SESSION, CRM_PREFS_ROLE, CRM_REMINDER_ROLE, PREFS_SESSION,
  parsePrefs, prefsFor, quietHoldUntil,
} from './reminders'
import { sendPushToMember } from './push'
import { siteWorkspace, workspaceKind, hasFeature, SPORTS_SITES, ZEEDESK_SITES, type Workspace } from './workspaces'
import { isDwdMailbox } from './gmaildwd'
import { SITE_DOMAINS } from './sitedomains'
import { QUOTE_TAG, isLikelySpamQuote } from './quoteintake'
import { recordIntakeDrop, INTAKE_DROP_ROLE, INTAKE_DROP_SESSION } from './intakedrop'
import { customerVerdict } from './spamgate'
import { currentStateForIds } from './leadstate'
import { CRM_EMAIL_ROLE, parseCrmEmail, newEmailId, makeSnippet, type CrmEmailEntry } from './crmemail'
import { harvestContact } from './contactharvest'
import { isBounce } from './emailcheckcore'
import { fileBounce } from './bouncefile'
import { withdrawPendingDrafts } from './draftretire'
import { raiseDupWork } from './dupwork'
import { getAssignment } from './assignment'
import {
  CRM_EMAIL_IN_ROLE, parseCrmEmailIn, splitQuoted, inboundSnippet, parseFromHeader,
  MAX_INBOUND_BODY, CRM_EMAIL_SWEEP_ROLE, type CrmEmailInEntry, CRM_EMAIL_READ_ROLE } from './emailreply'
import {
  googleConfig, fetchThread, fetchAttachment, connectionFor, GmailAuthError, GmailScopeError, searchCustomerMail, searchIntakeMessageIds,
  GmailRateError,
  type GoogleConfig, type InboundMessage,
} from './gmail'
import {
  EMAIL_ATTACHMENT_BUCKET, MAX_INBOUND_ATTACHMENT_BYTES, MAX_INBOUND_TOTAL_BYTES,
  MAX_EMAIL_ATTACHMENTS, isAllowedEmailAttachment, attachmentPath, humanSize,
  type EmailAttachment,
} from './emailattach'

export const SWEEP_STATUS_SESSION = 'zeeops-crm-email-sweep'

// ── TUNING ───────────────────────────────────────────────────────────────────
// Everything that decides how much work one run does lives here.

/** Threads older than this stop being polled — a dead thread is not worth a call. */
export const THREAD_ACTIVE_DAYS = 30

/**
 * Gmail thread fetches per run.
 *
 * The binding constraint is the FUNCTION TIMEOUT, not Gmail's quota and not the
 * database. threads.get costs 10 quota units against a 15,000/user/minute
 * budget, so even 300 fetches is ~2% of it; the DB side is one paginated read.
 * What actually runs out is the 60s maxDuration, and only because the fetches
 * used to be sequential. They now run THREAD_CONCURRENCY at a time, so 240
 * threads cost roughly 60/2 x ~300ms = 9s of the budget.
 */
// Was 240, which was more than the number of threads that exist — so the
// rotation below never rotated and every thread was re-read from Gmail every
// five minutes, forever, whether anything had changed in it or not. 215 live
// threads x 10 units x 12 runs an hour is 25,800 units an hour spent proving
// that nothing happened.
//
// At 60 the rotation does its job: anything active in the last three hours is
// still checked on EVERY run (see FRESH_ACTIVITY_MS), and a quiet thread comes
// round roughly every fourth run instead. A reply to a months-old thread now
// appears within about twenty minutes rather than five — which is the right
// trade for a quarter of the quota and an agent who can send.
export const MAX_THREADS_PER_RUN = 60

/**
 * Parallel Gmail fetches.
 *
 * Was 8, then 5, now 2 — and the reason is worth stating plainly, because it
 * was costing agents their replies.
 *
 * Gmail enforces ~250 quota units per user per SECOND, and the sweep shares
 * that budget with whatever the same person is doing in the composer. A
 * threads.get costs 10 units and a messages.send costs 100. At five concurrent
 * fetches returning in ~300ms the sweep sustains ~165 units/second, which
 * leaves 85 — not enough for a send, so an agent hitting Send during a sweep
 * burst was refused. At two it sustains ~66 and a send fits alongside it.
 *
 * The sweep can afford to be slow. The person waiting on a composer cannot.
 */
export const THREAD_CONCURRENCY = 2

/**
 * A thread with activity this recent is checked on EVERY run regardless of
 * rotation — a conversation someone is in the middle of should not wait for its
 * turn in the queue.
 */
export const FRESH_ACTIVITY_MS = 3 * 60 * 60 * 1000

export interface SweepAgentResult {
  agent: string
  threads: number
  captured: number
  error?: string
  needsReconnect?: boolean
  /** Gmail throttled us. Nothing is broken; the next run retries. */
  rateLimited?: boolean
  /** Threads a customer started themselves, found by the customer-mail search. */
  customerThreads?: number
  /** Mirrored mailbox only: other inbound threads read this run, and leads created for strangers. */
  mirrored?: number
  newLeads?: number
  /** Pending bot drafts withdrawn because the customer wrote again. */
  withdrawn?: number
  /** Delivery failures filed on their leads this run (lib/bouncefile.ts). */
  bounces?: number
  /** Gmail sends to another member's customer: alerts raised (or, on a dry run, that would be). lib/dupwork.ts */
  dupWork?: number
}

export interface SweepResult {
  ranAt: string
  agents: SweepAgentResult[]
  /** On a dry run this is what WOULD have been captured. */
  captured: number
  errors: number
  dryRun?: boolean
  /** One entry per reply we tried to notify someone about. */
  notices?: ReplyNotice[]
  /** Live threads in the window, vs how many this run checked. */
  totalThreads?: number
  checkedThreads?: number
  /** Where rotation resumes next run. */
  cursor?: string | null
  /** True when there are more live threads than one run can cover. */
  rotating?: boolean
  /** Runs needed to visit every thread once, at the current cap. */
  fullCycleRuns?: number
}

export interface ThreadRef {
  threadId: string; sessionId: string; siteId: string; agent: string
  /** Newest activity on the thread, sent OR received. */
  lastAt: string
  /** The customer address our send went to — feeds the customer-mail search. */
  to?: string
}

/**
 * Every thread we started inside the window — ALL of them, not a page.
 *
 * The previous version took the 500 newest crm_email rows and then the 60
 * newest threads out of those. Both were silent truncations: with more than 60
 * live threads the same 60 won every run forever and thread 61 was never
 * looked at again, so its replies were never captured and nothing said so.
 */
async function allThreads(now: Date, inboundThreadIds?: Set<string>, inboundGmailIds?: Set<string>): Promise<ThreadRef[]> {
  const since = new Date(now.getTime() - THREAD_ACTIVE_DAYS * 86_400_000).toISOString()

  const seen = new Map<string, ThreadRef>()
  // Outbound rows define which threads exist and who owns them.
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from('chat_logs')
      .select('session_id, site_id, message, created_at')
      .eq('role', CRM_EMAIL_ROLE)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .range(from, from + 999)
    for (const r of data ?? []) {
      const e = parseCrmEmail(r.message)
      if (!e?.threadId || !e.sentBy) continue
      // A Gmail-side send is written when the sweep finds it, possibly weeks
      // late; its row time would mark a long-quiet thread fresh and crowd real
      // replies out of the per-run cap. Its own send time is the activity.
      const lastAt = e.imported && e.at ? e.at.replace(/Z$/, '') : r.created_at
      const prev = seen.get(e.threadId)
      if (prev) {
        if (lastAt > prev.lastAt) prev.lastAt = lastAt
        continue
      }
      seen.set(e.threadId, {
        threadId: e.threadId, sessionId: r.session_id, siteId: r.site_id,
        agent: e.sentBy, lastAt, to: addressOf(e.to),
      })
    }
    if (!data || data.length < 1000) break
  }

  // A captured reply also counts as activity, so an active back-and-forth stays
  // in the fresh tier rather than ageing out because we happened not to send.
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from('chat_logs')
      .select('message, created_at')
      .eq('role', CRM_EMAIL_IN_ROLE)
      .gte('created_at', since)
      .range(from, from + 999)
    for (const r of data ?? []) {
      const e = parseCrmEmailIn(r.message)
      if (!e?.threadId) continue
      inboundThreadIds?.add(e.threadId)
      if (e.gmailId) inboundGmailIds?.add(e.gmailId)
      const t = seen.get(e.threadId)
      if (t && r.created_at > t.lastAt) t.lastAt = r.created_at
    }
    if (!data || data.length < 1000) break
  }

  return [...seen.values()]
}

export interface Selection { picked: ThreadRef[]; nextCursor: string | null; total: number; starved: boolean }

/**
 * Choose which threads this run checks. Pure, so it can be tested without Gmail.
 *
 * Two tiers:
 *  1. FRESH — anything active within FRESH_ACTIVITY_MS is always included. A
 *     live conversation should not wait its turn.
 *  2. ROTATION — everything else is walked in a stable threadId order from a
 *     persisted cursor, wrapping at the end. That is what makes coverage a
 *     guarantee rather than a hope: every thread is reached within
 *     ceil(total / cap) runs no matter how many there are.
 *
 * threadId is used for the ordering rather than a timestamp because it never
 * changes. Ordering by "last sent" would let a thread move under the cursor
 * whenever someone emailed it, and a thread that keeps moving can be stepped
 * over forever — the same starvation in a subtler form.
 */
export function selectThreads(
  all: ThreadRef[],
  opts: { cursor?: string | null; now?: Date; cap?: number; freshMs?: number } = {},
): Selection {
  const now = opts.now ?? new Date()
  const cap = opts.cap ?? MAX_THREADS_PER_RUN
  const freshMs = opts.freshMs ?? FRESH_ACTIVITY_MS
  const cursor = opts.cursor ?? null

  const cutoff = now.getTime() - freshMs
  const fresh: ThreadRef[] = []
  const rest: ThreadRef[] = []
  for (const t of all) {
    const at = new Date(t.lastAt.endsWith('Z') ? t.lastAt : `${t.lastAt}Z`).getTime()
    if (Number.isFinite(at) && at >= cutoff) fresh.push(t)
    else rest.push(t)
  }
  fresh.sort((a, b) => b.lastAt.localeCompare(a.lastAt))
  rest.sort((a, b) => a.threadId.localeCompare(b.threadId))

  const picked = fresh.slice(0, cap)
  let nextCursor = cursor
  const room = cap - picked.length

  if (room > 0 && rest.length > 0) {
    // Start just after the cursor, then wrap — so a run that reaches the end
    // continues from the beginning instead of stopping short.
    let start = rest.findIndex((t) => t.threadId > (cursor ?? ''))
    if (start < 0) start = 0
    const take = Math.min(room, rest.length)
    for (let i = 0; i < take; i++) picked.push(rest[(start + i) % rest.length])
    nextCursor = picked[picked.length - 1]?.threadId ?? cursor
  }

  return {
    picked,
    nextCursor,
    total: all.length,
    // True when one run cannot cover everything, i.e. rotation is doing work.
    starved: all.length > cap,
  }
}

/** Back-compat helper used by diagnostics: what this run would check. */
export async function activeThreads(now = new Date(), cursor: string | null = null): Promise<ThreadRef[]> {
  return selectThreads(await allThreads(now), { now, cursor }).picked
}

/** Gmail ids already captured for these leads, so the sweep never duplicates. */
async function alreadyCaptured(sessionIds: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  if (sessionIds.length === 0) return out
  // Both directions: an agent's reply sent from Gmail itself is recorded as an
  // outbound row, and a CRM send already is one — neither may be written twice.
  // Read in pages, in a fixed order, until there are no more. This asked for
  // 4000 rows in one go, but the database hands back 1000 at most and said
  // nothing: once a run's leads held more than 1000 email rows, the ones left
  // out looked new and were written again, which made more rows, which left
  // more out. On 2026-11-17 one mailbox's 102 sent emails became 1,791 rows.
  // A read that fails stops the run rather than letting it write duplicates.
  const PAGE = 1000
  for (let i = 0; i < sessionIds.length; i += 150) {
    const chunk = sessionIds.slice(i, i + 150)
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await supabase
        .from('chat_logs')
        .select('role, message')
        .in('role', [CRM_EMAIL_IN_ROLE, CRM_EMAIL_ROLE])
        .in('session_id', chunk)
        .order('id', { ascending: true })
        .range(from, from + PAGE - 1)
      if (error) throw new Error(`Could not read captured emails: ${error.message}`)
      for (const r of data ?? []) {
        const e = r.role === CRM_EMAIL_ROLE ? parseCrmEmail(r.message) : parseCrmEmailIn(r.message)
        if (e?.gmailId) out.add(e.gmailId)
      }
      if (!data || data.length < PAGE) break
    }
  }
  return out
}

function addressOf(v: string | undefined): string | undefined {
  const m = (v ?? '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)
  return m ? m[0].toLowerCase() : undefined
}

/** How far back the customer-mail search looks on a routine run. */
const CUSTOMER_SEARCH_DAYS = 2
const CUSTOMER_SEARCH_BATCH = 20
/** Tracked threads with a reply not yet on record, pulled ahead of the rotation: per agent, per run. */
const WAITING_REPLY_CAP = 15

/**
 * Mail a customer started THEMSELVES — a new subject, a forward — rather than
 * a reply in a thread we began. The thread-only read below never saw it:
 * Jennifer Overman wrote six times between 29 Sep and 12 Oct under new
 * subjects ("Proof and payment", "Update"), every one sat unread in Gmail, and
 * she nearly opened a payment dispute (2026-10-15). So each agent's mailbox is
 * searched for mail FROM the customers that agent has emailed — that exact
 * address list and nothing else; the rest of the inbox stays unread by us.
 * Returns the threads to read, as refs on the customer's lead.
 */
async function customerThreads(
  agent: string, cfg: NonNullable<ReturnType<typeof googleConfig>>, refsOfAgent: ThreadRef[],
  known: Set<string>, captured: Set<string>, days: number, deadline: number,
  // Every reply already on record (by Gmail id) and the threads this run is
  // already checking: what the "waiting reply" promotion below needs.
  capturedIn: Set<string> = new Set(), alreadyPicked: Set<string> = new Set(),
): Promise<ThreadRef[]> {
  // Newest send per address wins: that is the lead the conversation is on.
  const byAddr = new Map<string, ThreadRef>()
  for (const r of [...refsOfAgent].sort((a, b) => a.lastAt.localeCompare(b.lastAt))) {
    if (r.to && !isNoiseSender(r.to)) byAddr.set(r.to, r)
  }
  const out = new Map<string, ThreadRef>()
  const addrs = [...byAddr.keys()]
  const batches: string[][] = []
  for (let i = 0; i < addrs.length; i += CUSTOMER_SEARCH_BATCH) batches.push(addrs.slice(i, i + CUSTOMER_SEARCH_BATCH))
  const found: { id: string; threadId: string }[] = []
  for (const wave of chunks(batches, 5)) {
    if (Date.now() > deadline) break
    const got = await Promise.all(wave.map((b) => searchCustomerMail(agent, cfg, `from:(${b.join(' OR ')}) newer_than:${days}d -in:sent -in:chats`)))
    for (const g of got) found.push(...g)
  }
  {
    for (const h of found) {
      if (known.has(h.threadId) || captured.has(h.id) || out.has(h.threadId)) continue
      // Which customer? The search does not say, so the thread is read and the
      // lead picked from its first customer message (below, via `pickLead`).
      out.set(h.threadId, { threadId: h.threadId, sessionId: '', siteId: '', agent, lastAt: new Date().toISOString() })
    }
  }
  // A reply on a thread we ALREADY track must not wait for the rotation. With
  // 1,340 tracked threads and 60 checked per run, a thread nobody had touched
  // for three hours was reached once every ~2 hours, so a customer's answer sat
  // in Gmail that long before the CRM showed it (Travon Cervantes, 20 Nov
  // 2026). The search above has already found that message; if it is not on
  // record yet, its thread is checked NOW. Capped so a message that is never
  // recorded (an auto-reply, say) cannot crowd a run for the two days it stays
  // in the search window.
  const promoted: ThreadRef[] = []
  {
    const byThread = new Map(refsOfAgent.map((r) => [r.threadId, r]))
    const seenThread = new Set<string>()
    for (const h of found) {
      if (promoted.length >= WAITING_REPLY_CAP) break
      const ref = byThread.get(h.threadId)
      if (!ref || capturedIn.has(h.id) || captured.has(h.id) || alreadyPicked.has(h.threadId) || seenThread.has(h.threadId)) continue
      seenThread.add(h.threadId)
      promoted.push(ref)
    }
  }

  // Attach each new thread to the lead of whichever listed customer wrote it.
  const resolved: ThreadRef[] = [...promoted]
  for (const wave of chunks([...out.values()].slice(0, 30), 5)) {
    if (Date.now() > deadline) break
    const read = await Promise.all(wave.map(async (ref) => ({ ref, msgs: await fetchThread(agent, cfg, ref.threadId) })))
    for (const { ref, msgs } of read) {
      const first = msgs.find((m) => byAddr.has(parseFromHeader(m.from).email))
      if (!first) continue
      const lead = byAddr.get(parseFromHeader(first.from).email)!
      resolved.push({ ...ref, sessionId: lead.sessionId, siteId: lead.siteId, to: lead.to })
    }
  }
  return resolved
}

/**
 * Mailboxes mirrored IN FULL: every email that lands there reaches the CRM
 * Inbox, the way it reaches Gmail — a known customer's mail on their record, a
 * stranger's as a new lead. Sports has exactly one mailbox and the owner asked
 * for this on 2026-10-15 after Jennifer Overman's "Proof and payment" mails sat
 * in Gmail for two weeks. Packaging agents keep the narrower customer search.
 */
export const MIRRORED_MAILBOXES: Record<string, { workspace: Workspace; fallbackSite: string }> = {
  'info@thebaseballjerseys.com': { workspace: 'sports', fallbackSite: 'baseballjerseys' },
}
/**
 * Mailboxes read ONLY for one workspace's own customers, through the Workspace
 * service account (lib/gmaildwd.ts) rather than a "Connect Gmail".
 *
 * irish@theproductboxes.com (owner, 22 Dec 2026): ZeeDesk's CSR answered
 * ZeeDesk customers from it (prices among them), and
 * none of it reached ZeeDesk. So the sweep searches it for mail FROM or TO an
 * address that already has a ZeeDesk lead, and files what it finds on that
 * lead: the customer's messages and the mailbox's own sends, nothing else. It
 * never creates a lead, nothing is ever sent from it (sendEmail refuses), and
 * the rest of the mailbox, The Product Boxes' own work, is never read.
 */
export const WATCHED_MAILBOXES: Record<string, { sites: readonly string[]; leadsBefore?: string }> = {
  // Only the customers this mailbox was already dealing with (owner, 22 Dec
  // 2026): new ZeeDesk customers are handled from a ZeeDesk mailbox, so a lead
  // made after this date is never looked for here.
  'irish@theproductboxes.com': { sites: ZEEDESK_SITES, leadsBefore: '2026-12-22T19:00:00Z' },
}
const WATCH_LOOKBACK_DAYS = 90
const WATCH_THREADS_PER_RUN = 30

/** Every customer address with a lead on `sites` in the last 90 days. */
async function watchedCustomers(sites: readonly string[], now: Date, before = '9999-12-31'): Promise<Set<string>> {
  const since = new Date(now.getTime() - WATCH_LOOKBACK_DAYS * 86_400_000).toISOString()
  const out = new Set<string>()
  const add = (v: unknown) => {
    const e = addressOf(String(v ?? ''))
    if (e && !isNoiseSender(e) && !OWN_DOMAINS.has(e.split('@')[1] ?? '')) out.add(e)
  }
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from('leads').select('email').in('site_id', [...sites]).gte('created_at', since).lt('created_at', before).range(from, from + 999)
    for (const r of data ?? []) add(r.email)
    if (!data || data.length < 1000) break
  }
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase.from('chat_logs').select('message').eq('role', 'lead_capture')
      .in('site_id', [...sites]).gte('created_at', since).lt('created_at', before).range(from, from + 999)
    for (const r of data ?? []) { try { add(JSON.parse(r.message)?.email) } catch { /* skip */ } }
    if (!data || data.length < 1000) break
  }
  return out
}

/** Threads in a watched mailbox that involve a known customer, as refs on that customer's lead. */
async function watchedThreads(
  agent: string, cfg: NonNullable<ReturnType<typeof googleConfig>>, now: Date,
  known: Set<string>, capturedIn: Set<string>, days: number, deadline: number,
): Promise<ThreadRef[]> {
  const w = WATCHED_MAILBOXES[agent.toLowerCase()]
  if (!w) return []
  const customers = await watchedCustomers(w.sites, now, w.leadsBefore)
  const addrs = [...customers]
  const hits: { id: string; threadId: string; inbound: boolean }[] = []
  for (let i = 0; i < addrs.length; i += CUSTOMER_SEARCH_BATCH) {
    if (Date.now() > deadline) break
    const b = addrs.slice(i, i + CUSTOMER_SEARCH_BATCH).join(' OR ')
    const [inb, outb] = await Promise.all([
      searchIntakeMessageIds(agent, cfg, `from:(${b}) newer_than:${days}d -in:chats`, 100),
      searchIntakeMessageIds(agent, cfg, `in:sent to:(${b}) newer_than:${days}d`, 100),
    ])
    hits.push(...inb.map((h) => ({ ...h, inbound: true })), ...outb.map((h) => ({ ...h, inbound: false })))
  }
  // A thread already tracked is read again only for a customer message not yet
  // on record; the rotation reaches its later sends anyway.
  const threadIds = [...new Set(hits
    .filter((h) => !known.has(h.threadId) || (h.inbound && !capturedIn.has(h.id)))
    .map((h) => h.threadId))].slice(0, WATCH_THREADS_PER_RUN)
  const refs: ThreadRef[] = []
  for (const wave of chunks(threadIds, 5)) {
    if (Date.now() > deadline) break
    const read = await Promise.all(wave.map(async (threadId) => ({ threadId, msgs: await fetchThread(agent, cfg, threadId) })))
    for (const { threadId, msgs } of read) {
      let email: string | undefined
      for (const m of [...msgs].sort((a, b) => a.at.localeCompare(b.at))) {
        const f = parseFromHeader(m.from).email.toLowerCase()
        if (customers.has(f)) { email = f; break }
        const t = `${m.to ?? ''} ${m.cc ?? ''}`.toLowerCase().match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g) ?? []
        email = t.find((a) => customers.has(a))
        if (email) break
      }
      if (!email) continue
      const lead = await leadFor(email, w.sites)
      if (!lead) continue   // never a new lead from a watched mailbox
      refs.push({ threadId, sessionId: lead.sessionId, siteId: lead.siteId, agent, lastAt: new Date().toISOString(), to: email })
    }
  }
  return refs
}

const OWN_DOMAINS = new Set([...Object.values(SITE_DOMAINS), 'zeeops.dev', 'zeesportswear.com', 'shopcardboardboxes.com', 'zeecustomboxes.com'])

function isOurs(email: string, agent: string): boolean {
  const e = email.toLowerCase()
  if (!e || e === agent.toLowerCase()) return true
  const d = e.split('@')[1] ?? ''
  return OWN_DOMAINS.has(d) || isNoiseSender(e) || /dmarc|abuse@|postmaster|notification/.test(e)
}

/** The site an inbound mail belongs to, from the alias it was addressed to. */
function siteFromRecipients(to: string, sites: readonly string[], fallback: string): string {
  const lower = (to || '').toLowerCase()
  for (const site of sites) {
    const d = SITE_DOMAINS[site]
    if (d && lower.includes(`@${d}`)) return site
  }
  return fallback
}

/** The lead this customer is already on in the workspace, newest first. */
async function leadFor(email: string, sites: readonly string[]): Promise<{ sessionId: string; siteId: string } | null> {
  const { data: rows } = await supabase.from('leads').select('id, site_id, created_at')
    .ilike('email', email).in('site_id', sites).order('created_at', { ascending: false }).limit(1)
  const { data: caps } = await supabase.from('chat_logs').select('session_id, site_id, message, created_at')
    .eq('role', 'lead_capture').in('site_id', sites).ilike('message', `%${email.replace(/%/g, '')}%`)
    .order('created_at', { ascending: false }).limit(5)
  const cap = (caps ?? []).find((c) => { try { return String(JSON.parse(c.message)?.email ?? '').toLowerCase() === email } catch { return false } })
  const lead = rows?.[0]
  if (lead && (!cap || lead.created_at >= cap.created_at)) return { sessionId: `quote-${lead.id}`, siteId: lead.site_id }
  if (cap) return { sessionId: cap.session_id, siteId: cap.site_id }
  return null
}

async function mirrorThreads(
  agent: string, cfg: NonNullable<ReturnType<typeof googleConfig>>,
  known: Set<string>, days: number, deadline: number, dryRun: boolean,
  // Threads known ONLY from a captured inbound message (the customer wrote,
  // nobody has emailed back from the CRM yet). They are in `known`, but no
  // other path re-reads them: the rotation and the customer search follow our
  // OUTBOUND mail. So a customer's follow-up on such a thread sat in Gmail and
  // never reached the lead (Logan Anderson, californiabaseball, 12 Dec 2026).
  // A hit on one of these threads is read again when its message is new.
  inboundOnly: Set<string> = new Set(), capturedIds: Set<string> = new Set(),
): Promise<{ refs: ThreadRef[]; newLeads: number }> {
  const mb = MIRRORED_MAILBOXES[agent.toLowerCase()]
  if (!mb) return { refs: [], newLeads: 0 }
  const sites = mb.workspace === 'sports' ? SPORTS_SITES : []
  const hits = await searchIntakeMessageIds(agent, cfg, `newer_than:${days}d -in:sent -in:chats -in:spam -in:trash`, 200)
  // Spam too (owner, 4 Dec 2026: "spam bhi check kia karo"). A thread found
  // only there is a stranger's until proven otherwise: a known customer's mail
  // goes on their record as always, and a new sender becomes a lead only when
  // lib/spamgate.ts says they are a customer. The rest is recorded once as a
  // drop, keyed on the thread like the pitches below, and not read again.
  const spamHits = await searchIntakeMessageIds(agent, cfg, `in:spam newer_than:${days}d`, 200, true).catch(() => [])
  const inSpam = new Set(spamHits.map((h) => h.threadId))
  for (const h of hits) inSpam.delete(h.threadId)
  const reopen = new Set([...hits, ...spamHits].filter((h) => inboundOnly.has(h.threadId) && !capturedIds.has(h.id)).map((h) => h.threadId))
  const threadIds = [...new Set([...hits, ...spamHits].map((h) => h.threadId))].filter((t) => !known.has(t) || reopen.has(t)).slice(0, 30)
  const refs: ThreadRef[] = []
  let newLeads = 0
  for (const wave of chunks(threadIds, 5)) {
    if (Date.now() > deadline) break
    const read = await Promise.all(wave.map(async (threadId) => ({ threadId, msgs: await fetchThread(agent, cfg, threadId) })))
    for (const { threadId, msgs } of read) {
      const first = [...msgs].sort((a, b) => a.at.localeCompare(b.at)).find((m) => !isOurs(parseFromHeader(m.from).email, agent))
      if (!first) continue   // our own outbound, a bounce, a system notice
      const from = parseFromHeader(first.from)
      const email = from.email.toLowerCase()
      let lead = await leadFor(email, sites)
      if (!lead && dryRun) { if (!inSpam.has(threadId)) newLeads++; continue }   // would create a lead; a dry run writes nothing
      if (!lead) {
        // To, then Cc, then the delivery headers: a customer who puts us on Bcc
        // names the site address nowhere else, and the lead went to the fallback site.
        // To and Cc first. The delivery headers always carry the mirrored
        // mailbox itself (info@thebaseballjerseys.com), which would win over a
        // later sports site, so they are read only when To/Cc name no site,
        // and without the mailbox's own address (reviewer, 2 Dec 2026).
        const own = agent.toLowerCase()
        const routed = String(first.routedTo ?? '').split(/[\s,]+/).filter((a) => a && !a.toLowerCase().includes(own)).join(' ')
        const siteId = siteFromRecipients(`${first.to ?? ''} ${first.cc ?? ''}`, sites, '') || siteFromRecipients(routed, sites, mb.fallbackSite)
        const body = splitQuoted(first.bodyText ?? '').visible.trim().slice(0, 1500)
        // Factory / sourcing / SEO pitches mailed straight to a site inbox are
        // not leads. Recorded once as an intake drop (keyed on the thread) and
        // the thread is then skipped on every later run.
        if (isLikelySpamQuote(`${first.subject ?? ''}\n${body}`, null)) {
          const tag = `mirror thread ${threadId}`
          const { data: seen } = await supabase.from('chat_logs').select('id')
            .eq('session_id', INTAKE_DROP_SESSION).eq('role', INTAKE_DROP_ROLE).like('message', `%${tag}%`).limit(1)
          if (!seen?.length) await recordIntakeDrop({ siteId, reason: 'spam', detail: tag, name: from.name ?? undefined, email, excerpt: `${first.subject ?? ''} — ${body}` })
          continue
        }
        let spamNote = ''
        if (inSpam.has(threadId)) {
          const verdict = await customerVerdict({ site: SITE_DOMAINS[siteId] ?? siteId, from: `${from.name ?? ''} <${email}>`, subject: first.subject ?? '', body })
          if (!verdict) continue   // no answer: nothing recorded, asked again next run
          if (!verdict.customer) {
            await recordIntakeDrop({ siteId, reason: 'spam', detail: `mirror thread ${threadId} (left in Gmail Spam: ${verdict.reason})`, name: from.name ?? undefined, email, excerpt: `${first.subject ?? ''} — ${body}` })
            continue
          }
          spamNote = '\n\n(Gmail had filed this email under Spam.)'
        }
        const { data: ins, error } = await supabase.from('leads').insert([{
          site_id: siteId, name: from.name?.replace(/^["']|["']$/g, '').trim() || null, email, phone: null,
          message: `${QUOTE_TAG}Emailed ${addressOf(first.to) ?? agent} directly — ${first.subject || '(no subject)'}\n\n${body}${spamNote}`,
          created_at: first.at,
        }]).select('id').single()
        if (error || !ins?.id) continue
        lead = { sessionId: `quote-${ins.id}`, siteId }
        newLeads++
      }
      refs.push({ threadId, sessionId: lead.sessionId, siteId: lead.siteId, agent, lastAt: new Date().toISOString(), to: email })
    }
  }
  return { refs, newLeads }
}

/**
 * One pass. `origin` is needed only to build the Google redirect URI, which the
 * token refresh requires; nothing here depends on the request.
 */
export async function runEmailSweep(
  origin: string,
  now = new Date(),
  opts: { dryRun?: boolean; customerDays?: number; onlyAgent?: string } = {},
): Promise<SweepResult> {
  const dryRun = opts.dryRun === true
  const ranAt = now.toISOString()
  const cfg = googleConfig(origin)
  if (!cfg) {
    return { ranAt, agents: [], captured: 0, errors: 0, dryRun }
  }

  // Rotation state rides on the previous run's status row, so no new storage
  // and nothing to keep in sync.
  const prev = await lastSweepStatus()
  const inboundThreadIds = new Set<string>()
  const inboundGmailIds = new Set<string>()
  const all = await allThreads(now, inboundThreadIds, inboundGmailIds)
  const sel = selectThreads(all, { now, cursor: prev?.cursor ?? null })
  const threads = sel.picked
  const captured = await alreadyCaptured([...new Set(threads.map((t) => t.sessionId))])

  // Group by agent: one connection check and one token refresh per agent
  // rather than per thread.
  const byAgent = new Map<string, ThreadRef[]>()
  for (const t of all) if (!byAgent.has(t.agent)) byAgent.set(t.agent, [])
  for (const a of Object.keys(MIRRORED_MAILBOXES)) if (!byAgent.has(a)) byAgent.set(a, [])
  for (const a of Object.keys(WATCHED_MAILBOXES)) if (!byAgent.has(a)) byAgent.set(a, [])
  for (const t of threads) byAgent.get(t.agent)!.push(t)
  const knownThreads = new Set([...all.map((t) => t.threadId), ...inboundThreadIds])
  // Mirrored-mailbox threads already dropped as pitches: never re-read them, or
  // they would fill the 30-thread budget of every run and starve real mail.
  {
    const { data: drops } = await supabase.from('chat_logs').select('message')
      .eq('session_id', INTAKE_DROP_SESSION).eq('role', INTAKE_DROP_ROLE)
      .gte('created_at', new Date(now.getTime() - 60 * 86400_000).toISOString())
      .like('message', '%mirror thread %').limit(2000)
    for (const d of drops ?? []) { const m = /mirror thread ([\w-]+)/.exec(d.message ?? ''); if (m) knownThreads.add(m[1]) }
  }

  const results: SweepAgentResult[] = []
  // Replies captured THIS run — the only ones worth notifying about. Anything
  // already on the record was notified when it arrived.
  const fresh: { entry: CrmEmailInEntry; sessionId: string; siteId: string; agent: string }[] = []
  // Each lead's owner, read once per run, for the duplicate-work check below.
  const ownerOf = new Map<string, string>()
  for (const [agent, refs] of byAgent) {
    if (opts.onlyAgent && agent.toLowerCase() !== opts.onlyAgent.toLowerCase()) continue
    const res: SweepAgentResult = { agent, threads: refs.length, captured: 0 }
    const watched = WATCHED_MAILBOXES[agent.toLowerCase()]
    if (watched && !isDwdMailbox(agent)) {
      res.error = 'This watched mailbox needs the Workspace service account (GOOGLE_DWD_SA_JSON).'
      results.push(res)
      continue
    }
    const conn = watched ? { revoked: false, revokedReason: undefined, canRead: true } : await connectionFor(agent)
    if (!conn || conn.revoked) {
      res.error = conn?.revokedReason ?? 'Gmail is not connected for this agent.'
      res.needsReconnect = true
      results.push(res)
      continue
    }
    if (!conn.canRead) {
      res.error = 'This Gmail connection predates reply capture. Reconnect Gmail to let replies appear here.'
      res.needsReconnect = true
      results.push(res)
      continue
    }

    // Customer-started mail (see customerThreads). Its threads join this
    // agent's list and go through exactly the same capture below.
    try {
      const extra = await customerThreads(agent, cfg, all.filter((t) => t.agent === agent), knownThreads, captured,
        Math.max(1, Math.min(60, opts.customerDays ?? CUSTOMER_SEARCH_DAYS)), Date.now() + 12_000,
        inboundGmailIds, new Set(refs.map((r) => r.threadId)))
      if (extra.length) {
        for (const id of await alreadyCaptured([...new Set(extra.map((t) => t.sessionId))])) captured.add(id)
        refs.push(...extra)
        res.threads = refs.length
        res.customerThreads = extra.length
      }
    } catch (e) {
      res.error = `customer-mail search: ${e instanceof Error ? e.message : 'failed'}`
    }
    // A watched mailbox: mail with a known customer of its workspace (see WATCHED_MAILBOXES).
    if (watched) {
      try {
        const wr = await watchedThreads(agent, cfg, now, new Set([...knownThreads, ...refs.map((r) => r.threadId)]),
          inboundGmailIds, Math.max(1, Math.min(60, opts.customerDays ?? CUSTOMER_SEARCH_DAYS)), Date.now() + 15_000)
        if (wr.length) {
          for (const id of await alreadyCaptured([...new Set(wr.map((t) => t.sessionId))])) captured.add(id)
          const have = new Set(refs.map((r) => r.threadId))
          refs.push(...wr.filter((r) => !have.has(r.threadId)))
          res.threads = refs.length
          res.customerThreads = (res.customerThreads ?? 0) + wr.length
        }
      } catch (e) {
        res.error = `watched mailbox: ${e instanceof Error ? e.message : 'failed'}`
      }
    }
    // A mirrored mailbox: everything else that arrived, too (see MIRRORED_MAILBOXES).
    if (MIRRORED_MAILBOXES[agent.toLowerCase()]) {
      try {
        const outbound = new Set([...all.map((t) => t.threadId), ...refs.map((r) => r.threadId)])
        const inboundOnly = new Set([...inboundThreadIds].filter((t) => !outbound.has(t)))
        const m = await mirrorThreads(agent, cfg, new Set([...knownThreads, ...refs.map((r) => r.threadId)]),
          Math.max(1, Math.min(60, opts.customerDays ?? CUSTOMER_SEARCH_DAYS)), Date.now() + 15_000, dryRun,
          inboundOnly, inboundGmailIds)
        if (m.refs.length) {
          for (const id of await alreadyCaptured([...new Set(m.refs.map((t) => t.sessionId))])) captured.add(id)
          refs.push(...m.refs)
          res.threads = refs.length
          res.mirrored = m.refs.length
          res.newLeads = m.newLeads
        }
      } catch (e) {
        res.error = `mailbox mirror: ${e instanceof Error ? e.message : 'failed'}`
      }
    }

    // Fetches run in waves rather than one after another: sequentially, 240
    // threads at ~300ms each would blow the 60s function budget, which is the
    // real ceiling on the cap (not Gmail quota, not the database).
    let stop = false
    for (const wave of chunks(refs, THREAD_CONCURRENCY)) {
      if (stop) break
      const settled = await Promise.allSettled(wave.map(async (ref: ThreadRef) => {
        const messages = await fetchThread(agent, cfg, ref.threadId)
        return { ref, messages }
      }))
      for (const outcome of settled) {
        if (outcome.status === 'rejected') {
          const e = outcome.reason
          const scopey = e instanceof GmailScopeError
          const authy = e instanceof GmailAuthError
          const ratey = e instanceof GmailRateError
          res.error = e instanceof Error ? e.message : 'Could not read Gmail.'
          // A throttle is NOT a broken connection. Saying so here put a
          // "reconnect Gmail" warning in front of agents whose only problem was
          // a busy minute.
          res.needsReconnect = scopey || authy
          res.rateLimited = ratey
          // A dead token, a missing scope or an exhausted quota will fail
          // identically for every other thread this run, so stop this agent
          // rather than hammering the API. The cursor is untouched, so the next
          // run picks these threads up where this one left off.
          if (scopey || authy || ratey) stop = true
          continue
        }
        const { ref, messages } = outcome.value
        for (const m of messages) {
          if (captured.has(m.gmailId)) continue
          if (!m.from) continue
          const from = unwrapGroupRelay(parseFromHeader(m.from), m.replyTo)

          // A SENT message we have no row for is the agent answering from Gmail
          // itself rather than from the record. Skipping those (as this once
          // did) left the customer's side of the thread on the timeline and the
          // agent's side only as quoted text inside the next reply, so nobody
          // could tell who had said what. Recorded as an outbound send marked
          // `imported` (the "sent from Gmail" badge), in the agent's name.
          // SENT is the test, not the From address: agents send through
          // per-site aliases (samirkhan@theburgerboxes.com from the
          // shopcardboardboxes mailbox), so a reply from Gmail carries the alias.
          if (m.labelIds.includes('SENT') || from.email === agent.toLowerCase()) {
            // Both packaging teams (Model Town and ZeeDesk): the sports
            // dashboard was not asked for this. Nothing below is tied to one
            // team's mailbox: the thread is read with the agent's own token,
            // which refreshes through the Google app that issued it
            // (accessTokenFor, `client` on the token row), and the row is
            // written on the lead the thread already belongs to.
            const sentWs = siteWorkspace(ref.siteId)
            if (!m.labelIds.includes('SENT') || !sentWs || workspaceKind(sentWs) !== 'packaging') continue
            // The agent's words plus a short tail of the quoted chain — the
            // whole chain is already on the record as the customer's own
            // messages, and storing it again made every mail poll heavier.
            const sq = splitQuoted(m.bodyText ?? '')
            const body = (sq.quoted && sq.visible.trim()
              ? `${sq.visible}\n\n${sq.quoted.slice(0, 1500)}`
              : (m.bodyText ?? '')).slice(0, 4000)
            const out: CrmEmailEntry = {
              id: newEmailId(), sentBy: agent, from: from.email || agent, fromName: from.name ?? undefined,
              to: m.to, subject: m.subject || '(no subject)',
              body, snippet: makeSnippet(sq.visible || body),
              at: m.at || ranAt,
              gmailId: m.gmailId, threadId: m.threadId, messageId: m.messageId,
              direction: 'outbound', imported: true,
            }
            if (!dryRun) {
              // created_at stays NOW for the same live-update reason as replies
              // below; the timeline places an imported send by its own `at`.
              const { error } = await writeControlRow({
                sessionId: ref.sessionId, siteId: ref.siteId,
                role: CRM_EMAIL_ROLE, message: JSON.stringify(out),
              })
              if (error) throw new Error(error)
            }
            captured.add(m.gmailId)
            res.captured++
            // Two people working one customer (lib/dupworkcore.ts, packaging +
            // ZeeDesk): this member answered from Gmail on a lead that belongs
            // to somebody else. Both are told, once per sender per lead per
            // day. A shared mailbox (watched or mirrored) is never a sender.
            if (!watched && !MIRRORED_MAILBOXES[agent.toLowerCase()]) {
              try {
                if (!ownerOf.has(ref.sessionId)) ownerOf.set(ref.sessionId, (await getAssignment(ref.sessionId))?.trim().toLowerCase() ?? '')
                const owner = ownerOf.get(ref.sessionId) ?? ''
                if (owner && owner !== agent.toLowerCase()) {
                  const dup = await raiseDupWork({ lead: ref.sessionId, siteId: ref.siteId, owner, sender: agent, customer: ref.to ?? '', dryRun })
                  if (dup.raised) res.dupWork = (res.dupWork ?? 0) + 1
                }
              } catch (e) {
                console.error('[dup-work] check failed (non-fatal):', e instanceof Error ? e.message : e)
              }
            }
            continue
          }
          // A watched mailbox's thread can carry colleagues' forwards and
          // notes: only the customer's own messages go on the lead.
          if (watched && (!ref.to || from.email.toLowerCase() !== ref.to.toLowerCase())) continue
          const grabbed = await grabAttachments(agent, cfg, m, ref.siteId, ref.sessionId)
          const split = splitQuoted(m.bodyText)
          const entry: CrmEmailInEntry = {
            gmailId: m.gmailId,
            threadId: m.threadId,
            messageId: m.messageId,
            inReplyTo: m.inReplyTo,
            from: from.email,
            fromName: from.name,
            to: m.to,
            cc: m.cc || undefined,
            subject: m.subject,
            body: split.visible.slice(0, MAX_INBOUND_BODY),
            quoted: split.quoted ? split.quoted.slice(0, MAX_INBOUND_BODY) : null,
            snippet: inboundSnippet(split.visible),
            at: m.at || ranAt,
            direction: 'inbound',
            attachments: grabbed.saved,
            skippedAttachments: grabbed.skipped.length ? grabbed.skipped : undefined,
          }
          // dryRun reports exactly what WOULD be captured and writes nothing —
          // the same escape hatch the reminder sweep offers, so this can be
          // inspected against a live mailbox without touching a lead.
          if (!dryRun) {
            // created_at is left to default to NOW — the moment we learned of
            // the reply — and deliberately NOT backdated to the email's send
            // time. The timeline orders inbound by `entry.at` (the JSON field),
            // so display is unaffected, while the row's created_at stays a
            // truthful "when was this written".
            //
            // Backdating broke live updates: /api/crm/version reports
            // max(created_at) for the lead, so a reply captured after any later
            // row (a read-mark, a note) landed BELOW the marker, the marker
            // never moved, and an open record never refetched. The reply only
            // appeared on a manual refresh.
            const { error } = await writeControlRow({
              sessionId: ref.sessionId, siteId: ref.siteId,
              role: CRM_EMAIL_IN_ROLE, message: JSON.stringify(entry),
            })
            if (error) throw new Error(error)
            if (isNoiseSender(from.email)) {
              await writeControlRow({
                sessionId: ref.sessionId, siteId: ref.siteId, role: CRM_EMAIL_READ_ROLE,
                message: JSON.stringify({ gmailId: m.gmailId, by: 'system:noise', at: ranAt }),
              })
              // A delivery failure: a note on the lead (and its chat twin) and a
              // task for its owner (lib/bouncefile.ts). Packaging and ZeeDesk
              // only — the sports dashboard was not asked for this.
              const bws = siteWorkspace(ref.siteId)
              if (bws && workspaceKind(bws) === 'packaging' && isBounce({ from: from.email, subject: m.subject, body: m.bodyText })) {
                try {
                  await fileBounce({ sessionId: ref.sessionId, siteId: ref.siteId, entry, agent, sentTo: ref.to })
                  res.bounces = (res.bounces ?? 0) + 1
                } catch (e) {
                  res.error = `bounce filing: ${e instanceof Error ? e.message : 'failed'}`
                }
              }
            } else {
              // A reply saying "call me on …" fills the empty Phone field by
              // itself — from the UNQUOTED body only, because the quoted chain
              // carries OUR signature and our signature now carries our number.
              await harvestContact(ref.sessionId, ref.siteId, entry.body ?? '')
              // The customer wrote after the bot parked a draft: that draft
              // answers an older message, so it is withdrawn with its task and
              // an agent reads the new email instead (lib/draftretire.ts —
              // packaging and ZeeDesk only). The draft that answers this very
              // email, if the bot already wrote one, stays.
              const pulled = await withdrawPendingDrafts(ref.sessionId, ref.siteId, 'zeeops-bot',
                'the customer wrote again after it was drafted, so it answers an older message; read their new email and reply',
                { before: entry.at, keepInbound: entry.gmailId })
              if (pulled) res.withdrawn = (res.withdrawn ?? 0) + pulled
            }
          }
          if (dryRun && isNoiseSender(from.email) && isBounce({ from: from.email, subject: m.subject, body: m.bodyText })) {
            const bws = siteWorkspace(ref.siteId)
            if (bws && workspaceKind(bws) === 'packaging') res.bounces = (res.bounces ?? 0) + 1
          }
          captured.add(m.gmailId)
          res.captured++
          if (!dryRun && !isNoiseSender(from.email)) fresh.push({ entry, sessionId: ref.sessionId, siteId: ref.siteId, agent })
        }
      }
    }
    results.push(res)
  }

  const notices = dryRun ? [] : await notifyReplies(fresh, now)

  const out: SweepResult = {
    ranAt,
    agents: results,
    notices,
    captured: results.reduce((n, r) => n + r.captured, 0),
    errors: results.filter((r) => r.error).length,
    dryRun,
    totalThreads: sel.total,
    checkedThreads: threads.length,
    // A dry run must not advance rotation, or it would skip threads for the
    // real run that follows it.
    cursor: dryRun ? (prev?.cursor ?? null) : sel.nextCursor,
    rotating: sel.starved,
    fullCycleRuns: Math.max(1, Math.ceil(sel.total / MAX_THREADS_PER_RUN)),
  }
  // A dry run must not overwrite the real last-run status either.
  if (!dryRun) await recordSweepStatus(out)
  return out
}

/** Last run, on the reserved site so it can never reach a lead or a preview. */
async function recordSweepStatus(result: SweepResult): Promise<void> {
  await writeControlRow({
    sessionId: SWEEP_STATUS_SESSION, siteId: REMINDER_SITE,
    role: CRM_EMAIL_SWEEP_ROLE, message: JSON.stringify(result),
  })
}

export async function lastSweepStatus(): Promise<SweepResult | null> {
  const { data } = await supabase
    .from('chat_logs')
    .select('message')
    .eq('session_id', SWEEP_STATUS_SESSION)
    .eq('role', CRM_EMAIL_SWEEP_ROLE)
    .order('created_at', { ascending: false })
    .limit(1)
  if (!data?.length) return null
  try { return JSON.parse(data[0].message) as SweepResult } catch { return null }
}

export function describeSweep(s: SweepResult | null): string {
  if (!s) return 'Reply checking has not run yet.'
  const bad = s.agents.filter((a) => a.error)
  if (bad.length === 0) return `Replies checked — ${s.captured} new.`
  return `${bad.length} mailbox${bad.length === 1 ? '' : 'es'} could not be checked: ${bad[0].error}`
}

// ── replying into an existing thread (Phase 6) ───────────────────────────────
export interface ThreadContext {
  threadId: string
  /** Message-ID of the message being replied to. */
  inReplyTo: string
  /** Every Message-ID in the conversation, oldest first. */
  references: string[]
}

/**
 * Rebuild the threading headers for a reply, from OUR OWN rows on this lead.
 *
 * The browser only says which message it is replying to; everything else is
 * derived here. That is deliberate — a client-supplied threadId would let a
 * request drop a message into a Gmail conversation belonging to a different
 * lead, or one this member cannot see. Nothing is used unless it is on the lead
 * the caller already passed guardLeadAccess for.
 *
 * Returns null when the id is not one of this lead's messages, in which case
 * the caller sends a fresh (unthreaded) email rather than guessing.
 */

// A bounce, an auto-responder or one of OUR OWN addresses replying inside a
// customer thread is worth keeping on the timeline — but it is not a customer
// waiting on us. Recorded, then marked read at once, and never pushed: fourteen
// "unread replies" on 2026-09-06 were mailer-daemon notices and internal forwards.
const NOISE_SENDERS = ['mailer-daemon', 'postmaster', 'noreply', 'no-reply', 'shanimazhar82@gmail.com', 'service@paypal']
const NOISE_DOMAINS = ['shopcardboardboxes.com', 'zeecustomboxes.com']
// An agent's "-all" Google Group relays a CUSTOMER's mail with the group as
// the From ("'Michael Kret' via Mark Taylor all-sites inbox"
// <marktaylor-all@zeecustomboxes.com>). Matching the domain rule below made
// every such reply "noise": marked read at once, never pushed, and invisible
// to the quote bot, which kept following up customers who had already
// answered (46 replies, 25 Nov – 9 Dec 2026).
export function isGroupRelay(email: string): boolean {
  return /^[a-z0-9._%+-]+-all@zeecustomboxes\.com$/.test((email || '').trim().toLowerCase())
}
/** A customer's mail relayed by an agent's "-all" group is recorded as the
 *  customer's: Reply-To carries their own address, and "'Name' via Group"
 *  becomes "Name". Without a usable Reply-To the relay address is kept, which
 *  isNoiseSender no longer treats as ours. */
export function unwrapGroupRelay(from: { name: string | null; email: string }, replyTo?: string | null): { name: string | null; email: string } {
  if (!isGroupRelay(from.email)) return from
  const name = from.name ? from.name.replace(/\s+via\s+.*$/i, '').replace(/^["']|["']$/g, '').trim() || null : null
  const addr = ((replyTo || '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) ?? [''])[0].toLowerCase()
  if (addr && !isGroupRelay(addr) && !addr.endsWith('@zeecustomboxes.com') && !addr.endsWith('@shopcardboardboxes.com')) return { name, email: addr }
  return { name, email: from.email }
}
export function isNoiseSender(email: string): boolean {
  const e = (email || '').toLowerCase()
  if (NOISE_SENDERS.some((n) => e.includes(n))) return true
  if (isGroupRelay(e)) return false
  const d = e.split('@')[1] ?? ''
  return NOISE_DOMAINS.includes(d)
}

export async function threadContextFor(sessionId: string, replyToGmailId: string): Promise<ThreadContext | null> {
  const { data } = await supabase
    .from('chat_logs')
    .select('role, message, created_at')
    .eq('session_id', sessionId)
    .in('role', [CRM_EMAIL_ROLE, CRM_EMAIL_IN_ROLE])
    .order('created_at', { ascending: true })
    .limit(500)

  interface Msg { gmailId: string; threadId: string; messageId: string }
  const all: Msg[] = []
  for (const r of data ?? []) {
    if (r.role === CRM_EMAIL_ROLE) {
      const e = parseCrmEmail(r.message)
      if (e?.gmailId) all.push({ gmailId: e.gmailId, threadId: e.threadId, messageId: e.messageId })
    } else {
      const e = parseCrmEmailIn(r.message)
      if (e?.gmailId) all.push({ gmailId: e.gmailId, threadId: e.threadId, messageId: e.messageId })
    }
  }

  const target = all.find((m) => m.gmailId === replyToGmailId)
  if (!target?.threadId) return null

  // References is the ancestry of THIS thread only, oldest first.
  const references = all
    .filter((m) => m.threadId === target.threadId && m.messageId)
    .map((m) => m.messageId)

  return {
    threadId: target.threadId,
    inReplyTo: target.messageId,
    references,
  }
}

// ── notifying the owner of a reply (Phase 6) ─────────────────────────────────
// Reuses the Phase 3 push stack wholesale — same subscriptions, same
// preferences, same quiet-hours rule, same claim-before-send ledger — rather
// than inventing a second notification channel with its own bugs.
//
// WHO IS TOLD
//   1. the lead's owner, when it has one
//   2. otherwise the agent whose mailbox the reply actually landed in, i.e.
//      whoever sent the message being answered
// An unassigned lead is not nobody's problem: the reply is sitting in a real
// person's inbox, and that person is the one who can act on it. Broadcasting to
// the whole workspace would make every reply everyone's notification, which is
// how a team learns to ignore them.
//
// EXACTLY ONCE, EVER
// Claimed on `reply:<gmailId>:<recipient>` before the push is attempted, so a
// re-run, a double cron fire or a retry cannot notify twice. Quiet hours HOLD
// (no ledger row, retried later) rather than dropping.

export interface ReplyNotice { to: string; gmailId: string; leadId: string; state: 'sent' | 'held' | 'skipped'; why?: string }

export function replyNotifyKey(gmailId: string, to: string): string {
  return `reply:${gmailId}:${to.trim().toLowerCase()}`
}

async function notifiedAlready(): Promise<Set<string>> {
  const out = new Set<string>()
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from('chat_logs')
      .select('message')
      .eq('session_id', LEDGER_SESSION)
      .eq('role', CRM_REMINDER_ROLE)
      .range(from, from + 999)
    for (const r of data ?? []) {
      try {
        const o = JSON.parse(r.message)
        if (typeof o?.k === 'string' && o.k.startsWith('reply:')) out.add(o.k)
      } catch { /* not ours */ }
    }
    if (!data || data.length < 1000) break
  }
  return out
}

/** Push one notification per newly captured reply, to exactly one person. */
async function notifyReplies(
  fresh: { entry: CrmEmailInEntry; sessionId: string; siteId: string; agent: string }[],
  now: Date,
): Promise<ReplyNotice[]> {
  const out: ReplyNotice[] = []
  if (fresh.length === 0) return out

  const [owners, already, prefsRows] = await Promise.all([
    currentStateForIds([...new Set(fresh.map((f) => f.sessionId))]),
    notifiedAlready(),
    supabase.from('chat_logs').select('message')
      .eq('session_id', PREFS_SESSION).eq('role', CRM_PREFS_ROLE)
      .order('created_at', { ascending: true }).limit(500),
  ])

  // Newest prefs row per member wins, the same fold the reminder sweep uses.
  const prefsByEmail = new Map<string, ReturnType<typeof parsePrefs>>()
  for (const r of prefsRows.data ?? []) {
    const p = parsePrefs(r.message)
    if (p?.email) prefsByEmail.set(p.email.toLowerCase(), p)
  }

  for (const f of fresh) {
    // Owner first; otherwise whoever's mailbox it landed in.
    const to = (owners.get(f.sessionId)?.owner || f.agent || '').trim().toLowerCase()
    if (!to) { out.push({ to: '', gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'skipped', why: 'nobody-to-notify' }); continue }

    const k = replyNotifyKey(f.entry.gmailId, to)
    if (already.has(k)) { out.push({ to, gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'skipped', why: 'already-notified' }); continue }

    const prefs = prefsFor(to, prefsByEmail.get(to) ?? undefined)
    // `enabled` is the member's master switch for push; respected here so one
    // toggle silences task reminders and reply alerts alike.
    if (!prefs.enabled) { out.push({ to, gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'skipped', why: 'notifications-off' }); continue }

    // Quiet hours HOLD rather than drop: no ledger row is written, so the next
    // run after the window opens picks it up and it is still delivered once.
    const hold = quietHoldUntil(now, prefs)
    if (hold) { out.push({ to, gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'held', why: `quiet until ${hold.toISOString()}` }); continue }

    const ws = siteWorkspace(f.siteId)
    if (!ws) { out.push({ to, gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'skipped', why: 'unknown-workspace' }); continue }
    if (!hasFeature(ws, 'email')) { out.push({ to, gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'skipped', why: 'workspace-has-no-email' }); continue }

    // Claim BEFORE sending — a push that succeeds after a crash must not be
    // repeatable, and a duplicate notification is worse than a missed retry.
    const { error } = await supabase.from('chat_logs').insert({
      site_id: REMINDER_SITE, session_id: LEDGER_SESSION, role: CRM_REMINDER_ROLE,
      message: JSON.stringify({ k, kind: 'reply', to, at: now.toISOString(), state: 'sent', gmailId: f.entry.gmailId }),
    })
    if (error) { out.push({ to, gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'skipped', why: 'ledger-write-failed' }); continue }
    already.add(k)

    try {
      const who = f.entry.fromName || f.entry.from
      const devices = await sendPushToMember(to, ws, {
        title: `${who} replied`,
        body: f.entry.snippet || f.entry.subject || 'New email reply',
        url: `/leads/${encodeURIComponent(f.sessionId)}`,
        tag: `reply-${f.entry.gmailId}`,
        sticky: ws === 'packaging',
      })
      // Zero devices is not "sent": it is the agent with notifications off,
      // and it has to read as that or nobody ever finds out.
      out.push(devices > 0
        ? { to, gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'sent' }
        : { to, gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'skipped', why: 'no-device-registered' })
    } catch (e) {
      // The claim stands: retrying would risk a double notification, and the
      // reply is on the record either way.
      out.push({ to, gmailId: f.entry.gmailId, leadId: f.sessionId, state: 'skipped', why: `push failed: ${e instanceof Error ? e.message : 'error'}` })
    }
  }
  return out
}

/**
 * Copy a customer's attachments into the private bucket.
 *
 * Three guards, because this runs unattended against files a stranger chose:
 *  • an ALLOWLIST of types, plus an extension check, so an .exe announced as a
 *    PDF is still refused — nothing executable is ever fetched, let alone stored
 *  • a per-file and a per-message byte ceiling, checked against Gmail's declared
 *    size BEFORE downloading, so one 200MB attachment cannot eat the sweep's
 *    60-second budget
 *  • a count cap
 *
 * Anything refused is RECORDED rather than dropped silently: the timeline says
 * "2 attachments were not saved" and why, so nobody assumes a file arrived.
 */
async function grabAttachments(
  agent: string, cfg: GoogleConfig, m: InboundMessage, siteId: string, sessionId: string,
): Promise<{ saved: EmailAttachment[]; skipped: { name: string; why: string }[] }> {
  const saved: EmailAttachment[] = []
  const skipped: { name: string; why: string }[] = []
  let total = 0

  for (const a of m.attachments ?? []) {
    if (saved.length >= MAX_EMAIL_ATTACHMENTS) {
      skipped.push({ name: a.name, why: 'too many attachments on one message' })
      continue
    }
    if (!isAllowedEmailAttachment(a.mime, a.name)) {
      skipped.push({ name: a.name, why: 'file type not allowed' })
      continue
    }
    // Checked from the declared size first — refusing before the download is
    // the whole point of the budget.
    if (a.size > MAX_INBOUND_ATTACHMENT_BYTES) {
      skipped.push({ name: a.name, why: `too large (${humanSize(a.size)})` })
      continue
    }
    if (total + a.size > MAX_INBOUND_TOTAL_BYTES) {
      skipped.push({ name: a.name, why: 'message attachment total too large' })
      continue
    }

    try {
      const bytes = await fetchAttachment(agent, cfg, m.gmailId, a.attachmentId)
      if (!bytes) { skipped.push({ name: a.name, why: 'could not be downloaded' }); continue }
      // Gmail's declared size can differ from what arrives; re-check the truth.
      if (bytes.byteLength > MAX_INBOUND_ATTACHMENT_BYTES) {
        skipped.push({ name: a.name, why: `too large (${humanSize(bytes.byteLength)})` })
        continue
      }
      const path = attachmentPath(siteId, sessionId, 'in', a.name)
      const { error } = await supabase.storage
        .from(EMAIL_ATTACHMENT_BUCKET)
        .upload(path, bytes, { contentType: a.mime, upsert: false })
      if (error) { skipped.push({ name: a.name, why: 'could not be stored' }); continue }
      total += bytes.byteLength
      saved.push({ path, name: a.name, mime: a.mime, size: bytes.byteLength })
    } catch {
      skipped.push({ name: a.name, why: 'could not be downloaded' })
    }
  }
  return { saved, skipped }
}
