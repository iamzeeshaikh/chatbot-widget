// "Nothing hidden": the pure half of the watchman (lib/nothinghidden.ts reads
// the rows, asks the dashboard's own list endpoints what they show, stores each
// run and tells the owner when a check turns red).
//
// Owner's rule (WizPack, 9 Dec 2026, ported here 18 Dec 2026): an enquiry that
// is STORED but that no screen shows the team is unacceptable. WizPack's audit
// that day found 549 held-back messages no screen read, 350 quote forms missing
// from the Inbox because one read stopped at 1,000 rows, and orders the intake
// could not place. ZeeOps has had the same class of bug again and again (the
// 1,000-row cap that hid every task after 27 Oct, the conversation links that
// reached back two weeks) and each was found by a person, days late.
//
// So every stored enquiry of the window must appear in what the dashboard's
// own list endpoints return for its workspace, entry path by entry path. The
// "visible" side is never re-implemented here: it is the set of ids those
// endpoints actually returned, so a filter bug or a row cap in them shows up
// as a stored record that is missing.
//
// Every function takes plain rows and the time, so `npm run test:nothinghidden`
// proves each detector on fixtures.

export const NH_RUN_ROLE = 'crm_nh_run'
export const NH_ALERT_ROLE = 'crm_nh_alert'
/** The two workspaces the watchman checks. Sports is deliberately not one of them. */
export const NH_WORKSPACES = ['packaging', 'zeedesk'] as const
export type NhWorkspace = (typeof NH_WORKSPACES)[number]
export function isNhWorkspace(ws: unknown): ws is NhWorkspace {
  return ws === 'packaging' || ws === 'zeedesk'
}
/** One ledger session per workspace, on the reserved zeeops-crm site. */
export const nhSession = (ws: NhWorkspace) => `zeeops-nothing-hidden-${ws}`

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

/** A visitor's last chat message unanswered this long goes red. */
export const CHAT_WAIT_MS = 10 * MIN
/** ...and stops counting after this long (the visitor has gone; it is then
 *  a chat lead or nothing, and the no-reply check covers the lead). */
export const CHAT_WAIT_MAX_MS = 3 * HOUR
/** The reply standard the Opportunities page already holds a lead to. */
export const NO_REPLY_MS = 24 * HOUR
/** A list read at this share of its row cap is reported before it cuts anything. */
export const CAP_WARN_SHARE = 0.9
/** The intake pull writes a ledger row for every mail it reads; the longest
 *  quiet spell in the week before this was ported was 2 hours. */
export const INTAKE_SILENT_MS = 3 * HOUR
/** The reply check runs every 5 minutes. */
export const SWEEP_SILENT_MS = 30 * MIN
/** Re-tell the owner about a check that stays red after this long. */
export const REALERT_MS = 24 * HOUR

export type CheckKey = 'no_home' | 'held_back' | 'chat_wait' | 'no_reply' | 'row_caps' | 'intake' | 'site_silence' | 'widget_pings' | 'task_reach'

export interface CheckItem { id: string; label: string; href?: string; at?: string; site?: string }
export interface Check {
  key: CheckKey
  title: string
  ok: boolean
  /** How many records or problems the check found. */
  count: number
  summary: string
  items: CheckItem[]
}

/** One stored enquiry, and every key under which a list endpoint could show it. */
export interface StoredItem {
  id: string
  path: string
  site: string
  at: string
  label: string
  href?: string
  /** Visible when ANY of these is in the visible set. */
  keys: string[]
}
export interface PathDef { key: string; label: string; where: string }
export interface PathRow { key: string; label: string; stored: number; visible: number; where: string; note?: string }
export interface DropRow { id: string; siteId: string; reason: string; detail?: string; at: string; name?: string; filed?: boolean }
export interface CapRow { name: string; rows: number; cap: number; where: string }
export interface ChatSummary { session_id: string; site_id: string; last_role: string; last_at: string }
export interface ListedLead {
  id: string; site_id: string; created_at: string; source: string
  notALead: boolean; stage: string; firstResponse: unknown; hasFirstResponse: boolean
}

/** Times without a zone are UTC (the database's way). */
export function ms(ts: string | null | undefined): number {
  if (!ts) return 0
  return Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts}Z`) || 0
}

const ago = (now: number, at: number) => {
  const m = Math.max(0, Math.round((now - at) / MIN))
  return m < 120 ? `${m} min` : m < 2880 ? `${Math.round(m / 60)} h` : `${Math.round(m / 1440)} days`
}
const cut = <T,>(items: T[], n = 50) => items.slice(0, n)
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/**
 * Stored vs on a screen, per entry path. `visible` is the set of keys the
 * dashboard's list endpoints returned. Every path in `defs` gets a row, so a
 * path with nothing stored still says so (and a missing path is obvious).
 */
export function reconcile(defs: PathDef[], stored: StoredItem[], visible: Set<string>): { paths: PathRow[]; missing: StoredItem[] } {
  const missing: StoredItem[] = []
  const rows = new Map<string, PathRow>(defs.map((d) => [d.key, { key: d.key, label: d.label, where: d.where, stored: 0, visible: 0 }]))
  for (const s of stored) {
    const row = rows.get(s.path) ?? rows.set(s.path, { key: s.path, label: s.path, where: '', stored: 0, visible: 0 }).get(s.path)!
    row.stored++
    if (s.keys.some((k) => visible.has(k))) row.visible++
    else missing.push(s)
  }
  missing.sort((a, b) => b.at.localeCompare(a.at))
  return { paths: [...rows.values()], missing }
}

/**
 * Enquiries with no screen that shows them: anything stored that the
 * dashboard's lists did not return, and a mail the intake could not place on
 * a site. A customer who has since become a lead (`filed`) is settled.
 */
export function detectNoHome(o: { missing: StoredItem[]; drops: DropRow[] }): Check {
  const items: CheckItem[] = o.missing.map((m) => ({ id: m.id, label: m.label, href: m.href, at: m.at, site: m.site }))
  for (const d of o.drops) {
    if (d.filed || d.reason !== 'unmatched') continue
    items.push({ id: `drop-${d.id}`, label: `Not placed on a site: ${d.detail ?? 'the intake could not tell the site'}${d.name ? ` (${d.name})` : ''}`, at: d.at, site: d.siteId, href: `#held-${d.id}` })
  }
  items.sort((a, b) => String(b.at).localeCompare(String(a.at)))
  // Said per kind, so "61 replies not in the Inbox" reads as one cause, not 61.
  const kinds = new Map<string, number>()
  for (const i of items) { const k = i.label.split(':')[0]; kinds.set(k, (kinds.get(k) ?? 0) + 1) }
  return {
    key: 'no_home', title: 'Every enquiry is on a screen', ok: items.length === 0, count: items.length,
    summary: items.length
      ? `${items.length} ${plural(items.length, 'record is', 'records are')} stored but on no screen the team uses: ${[...kinds].map(([k, n]) => `${n} × ${k.toLowerCase()}`).join(', ')}.`
      : 'Every stored enquiry of the last 7 days is on Leads, Live chat or the Inbox.',
    items: cut(items, 150),
  }
}

/**
 * Forms the intake's wording filter dropped as spam without filing them
 * (app/api/quote-intake records each in an audit ledger no team screen reads).
 * The owner's rule is that a possible spam is labelled and kept, never dropped,
 * so every one of them is a stored enquiry nobody sees. Machine mail, test
 * submissions and Storebot orders carry a `detail` and are not counted here.
 */
export function detectHeldBack(drops: DropRow[]): Check {
  const held = drops.filter((d) => d.reason === 'spam' && !d.detail && !d.filed)
    .sort((a, b) => b.at.localeCompare(a.at))
  return {
    key: 'held_back', title: 'Nothing dropped by the spam filter', ok: held.length === 0, count: held.length,
    summary: held.length
      ? `${held.length} ${plural(held.length, 'form was', 'forms were')} dropped by the wording filter in the last 7 days and never filed, not even as "Possible spam". Most are bots; read them on this page, a real customer among them is on no other screen.`
      : 'The wording filter dropped no form in the last 7 days.',
    items: cut(held.map((d) => ({ id: `drop-${d.id}`, label: `Dropped by the wording filter${d.name ? `: ${d.name}` : ''}`, at: d.at, site: d.siteId, href: `#held-${d.id}` })), 100),
  }
}

/**
 * A task that belongs with a role, not with the lead's owner: the production
 * cost goes to the costing person (lib/costingsweep.ts), and a late lead's
 * "check Gmail (dev@)" goes to whoever reads that mailbox (lib/quotebot.ts).
 */
export function isRoleTask(title: string): boolean {
  return /^Enter the production cost for /.test(title) || / late — check Gmail \(dev@\)/.test(title)
}

/** Chats whose visitor wrote last and nobody (bot or person) has answered. */
export function detectChatWaits(o: { now: number; sessions: ChatSummary[]; minMs?: number; maxMs?: number; href: (sid: string) => string }): Check {
  const min = o.minMs ?? CHAT_WAIT_MS
  const max = o.maxMs ?? CHAT_WAIT_MAX_MS
  const items: CheckItem[] = []
  for (const s of o.sessions) {
    if (s.last_role !== 'user') continue
    const at = ms(s.last_at)
    const wait = o.now - at
    if (wait < min || wait > max) continue
    items.push({ id: s.session_id, label: `Visitor's message unanswered for ${ago(o.now, at)}`, href: o.href(s.session_id), at: s.last_at, site: s.site_id })
  }
  items.sort((a, b) => String(a.at).localeCompare(String(b.at)))
  return {
    key: 'chat_wait', title: 'Chat visitors answered', ok: items.length === 0, count: items.length,
    summary: items.length
      ? `${items.length} ${plural(items.length, 'chat visitor has', 'chat visitors have')} had no answer for over ${Math.round(min / MIN)} minutes (last ${Math.round(max / HOUR)} hours).`
      : `No chat visitor of the last ${Math.round(max / HOUR)} hours waited over ${Math.round(min / MIN)} minutes.`,
    items: cut(items),
  }
}

/**
 * Leads still New with no first answer (the leads list's own "First response"
 * column, lib/firstresponse.ts) a day after they came in, under a week old.
 * A call lead is one the team already spoke to; a reorder is opened by an
 * agent; a lead marked not-a-lead is settled.
 */
export function detectNoReply(o: { now: number; leads: ListedLead[]; limitMs?: number; href: (id: string) => string }): Check {
  const limit = o.limitMs ?? NO_REPLY_MS
  const late = o.leads.filter((l) => {
    const age = o.now - ms(l.created_at)
    return age >= limit && age < 7 * DAY && l.hasFirstResponse && !l.firstResponse && !l.notALead
      && l.stage === 'new' && l.source !== 'call' && l.source !== 'reorder'
  }).sort((a, b) => a.created_at.localeCompare(b.created_at))
  const what = (s: string) => (s === 'checkout' ? 'Cart order' : s === 'chat' ? 'Chat lead' : s === 'whatsapp' ? 'WhatsApp enquiry' : 'Quote request')
  return {
    key: 'no_reply', title: 'New enquiries answered within a day', ok: late.length === 0, count: late.length,
    summary: late.length
      ? `${late.length} ${plural(late.length, 'lead is', 'leads are')} still New with no email, WhatsApp, call or chat reply recorded after 24 hours (under a week old).`
      : 'Every lead under a week old had a first answer within 24 hours, or was marked.',
    items: cut(late.map((l) => ({ id: `lead-${l.id}`, label: `${what(l.source)} waiting ${ago(o.now, ms(l.created_at))}`, href: o.href(l.id), at: l.created_at, site: l.site_id })), 100),
  }
}

/** A list endpoint whose source rows are near the cap it reads up to. */
export function detectCaps(caps: CapRow[]): Check {
  const hot = caps.filter((c) => c.rows >= c.cap * CAP_WARN_SHARE)
  const n = (x: number) => x.toLocaleString('en-US')
  return {
    key: 'row_caps', title: 'Lists read every row', ok: hot.length === 0, count: hot.length,
    summary: hot.length
      ? `${hot.map((c) => `${c.name} (${n(c.rows)} of ${n(c.cap)})`).join(', ')} at or past the row cap: past it, records drop out of ${[...new Set(hot.map((c) => c.where))].join(', ')}.`
      : `All ${caps.length} list reads are well under their row caps.`,
    items: hot.map((c) => ({ id: c.name, label: `${c.name}: ${n(c.rows)} rows, cap ${n(c.cap)} (${c.where})` })),
  }
}

/** The bot's open tasks held by somebody who is not the lead's owner. */
export function detectTaskReach(rows: { taskId: string; leadId: string; site: string; title: string; assignee: string; owner: string }[], href: (leadId: string) => string): Check {
  const short = (e: string) => e.split('@')[0]
  return {
    key: 'task_reach', title: 'Tasks sit with the lead\'s owner', ok: rows.length === 0, count: rows.length,
    summary: rows.length
      ? `${rows.length} open bot ${plural(rows.length, 'task is', 'tasks are')} in the name of somebody who is not the lead's owner, so the person working the lead does not see ${plural(rows.length, 'it', 'them')}.`
      : 'Every open bot task is in the name of its lead\'s owner.',
    items: cut(rows.map((r) => ({ id: r.taskId, label: `${r.title.slice(0, 80)}: task with ${short(r.assignee)}, lead with ${short(r.owner)}`, href: href(r.leadId), site: r.site })), 100),
  }
}

/** The mail intake and the reply check: silent for too long. */
export function detectIntake(o: { now: number; lastPullAt: number; lastSweepAt: number }): Check {
  const items: CheckItem[] = []
  if (!o.lastPullAt || o.now - o.lastPullAt > INTAKE_SILENT_MS) items.push({ id: 'intake-silent', label: `The mail intake has read nothing for ${o.lastPullAt ? ago(o.now, o.lastPullAt) : 'ever'}` })
  if (!o.lastSweepAt || o.now - o.lastSweepAt > SWEEP_SILENT_MS) items.push({ id: 'sweep-silent', label: `The customer-reply check has not run for ${o.lastSweepAt ? ago(o.now, o.lastSweepAt) : 'ever'}` })
  return {
    key: 'intake', title: 'Mail intake and reply check running', ok: items.length === 0, count: items.length,
    summary: items.length ? items.map((i) => i.label).join('. ') + '.' : 'Website forms, info@ mail and customer replies are being read.',
    items,
  }
}

/**
 * A site that normally sends enquiries and has gone quiet. Only sites with at
 * least `minPerDay` a day over the 14 days before count; quiet means more than
 * six of its usual gaps and never under a day.
 */
export function detectSiteSilence(o: { now: number; bySite: Record<string, string[]>; minPerDay?: number }): Check {
  const items: CheckItem[] = []
  const from = o.now - 14 * DAY
  for (const [site, times] of Object.entries(o.bySite)) {
    const t = times.map(ms).filter((x) => x >= from && x <= o.now).sort((a, b) => a - b)
    if (t.length < 14 * (o.minPerDay ?? 1)) continue
    const gap = (14 * DAY) / t.length
    const allowed = Math.max(DAY, 6 * gap)
    const last = t[t.length - 1]
    if (o.now - last > allowed) items.push({ id: site, label: `${site}: no enquiry for ${ago(o.now, last)} (usually about ${Math.round(t.length / 14)} a day)`, site, at: new Date(last).toISOString() })
  }
  return {
    key: 'site_silence', title: 'Busy sites still sending enquiries', ok: items.length === 0, count: items.length,
    summary: items.length
      ? `${items.length} ${plural(items.length, 'site that usually sends enquiries every day has', 'sites that usually send enquiries every day have')} gone quiet. A form or its notice mail may have stopped.`
      : 'Every site that usually sends enquiries daily has sent one recently.',
    items,
  }
}

/** A site whose chat widget reported visitors steadily and has stopped. */
export function detectWidgetPings(o: { now: number; bySite: Record<string, { count72h: number; last: string }>; minPings?: number }): Check {
  const items: CheckItem[] = []
  for (const [site, p] of Object.entries(o.bySite)) {
    if (p.count72h < (o.minPings ?? 24)) continue
    const gap = (72 * HOUR) / p.count72h
    const allowed = Math.max(4 * HOUR, 10 * gap)
    const last = ms(p.last)
    if (o.now - last > allowed) items.push({ id: site, label: `${site}: no chat widget visitor for ${ago(o.now, last)} (${p.count72h} in the 3 days before)`, site, at: p.last })
  }
  return {
    key: 'widget_pings', title: 'Chat widgets still reporting', ok: items.length === 0, count: items.length,
    summary: items.length
      ? `${items.length} ${plural(items.length, 'site\'s chat widget has', 'sites\' chat widgets have')} stopped reporting visitors.`
      : 'Every site whose chat widget reports visitors is still reporting.',
    items,
  }
}

/** Checks whose every new item is worth telling the owner about while already red. */
export const URGENT = new Set<string>(['no_home', 'intake', 'row_caps', 'widget_pings', 'site_silence'])

export interface AlertMark { key: string; at: string; ids: string[] }

/**
 * Which red checks to tell the owner about now. Once per check per day: a red
 * check is told when it has not been told in the last 24 hours, or, for the
 * urgent checks, when it holds an id the last alert did not (a newly hidden
 * enquiry must not wait a day). A green check is never told. The first run
 * with no ledger tells every red check once.
 */
export function alertDue(prev: AlertMark[], now: number, checks: { key: string; ok: boolean; items: { id: string }[] }[]): string[] {
  const last = new Map<string, AlertMark>()
  for (const p of prev) { const had = last.get(p.key); if (!had || ms(p.at) > ms(had.at)) last.set(p.key, p) }
  return checks.filter((c) => {
    if (c.ok) return false
    const was = last.get(c.key)
    if (!was || now - ms(was.at) >= REALERT_MS) return true
    if (!URGENT.has(c.key)) return false
    const seen = new Set(was.ids)
    return c.items.some((i) => !seen.has(i.id))
  }).map((c) => c.key)
}
