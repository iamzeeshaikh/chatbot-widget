// The notification panel under the bell in the top bar (packaging + ZeeDesk,
// ported from WizPack 20 Dec 2026).
//
// Agents missed things until they opened that section, and a browser push is
// gone once it is dismissed or was never switched on. So every alert sent to
// ONE member (lib/push.ts sendPushToMember) is also kept as a small row for that
// member, and the bell lists the last week of them with an unread count.
//
// Stored without DDL, like every other member-scoped row: on the reserved
// zeeops-crm site, ONE SESSION PER MEMBER, so a read is a lookup on the
// (session_id, created_at) index and never a scan:
//   crm_notify       { id, t, b, u, g?, at }   one alert
//   crm_notify_read  { upTo, ids }             what the member has read; newest wins
//
// Pure (no database, no clock of its own): the server, the browser and
// `npm run test:notify` share it.

export const CRM_NOTIFY_ROLE = 'crm_notify'
export const CRM_NOTIFY_READ_ROLE = 'crm_notify_read'
export const NOTIFY_DAYS = 7
export const NOTIFY_MAX = 50
/** Rows one read asks for: both roles together (see foldNotifications). */
export const NOTIFY_ROW_LIMIT = 100
const MAX_TITLE = 140
const MAX_BODY = 300
const MAX_URL = 400
const MAX_READ_IDS = 60

export function notifySession(workspace: string, email: string): string {
  return `zeeops-notify-${workspace}-${String(email ?? '').trim().toLowerCase()}`
}

/** As stored: short keys, because one is written for every alert. */
export interface NotifyRow { id: string; t: string; b: string; u: string; g?: string; at: string }
export interface NotifyItem { id: string; title: string; body: string; url: string; at: string; read: boolean }
export interface ReadMark { upTo: string; ids: string[] }
export const NO_MARK: ReadMark = { upTo: '', ids: [] }

// eslint-disable-next-line no-control-regex
const oneLine = (v: unknown, max: number) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max)

/** Only a page of this app is ever opened from the panel: `/…`, never another site, never a script. */
export function safeNotifyUrl(raw: unknown): string {
  const u = String(raw ?? '').trim()
  // eslint-disable-next-line no-control-regex
  if (!u.startsWith('/') || u.startsWith('//') || u.startsWith('/\\') || /[\u0000-\u001f\u007f\s]/.test(u) || u.length > MAX_URL) return '/'
  return u
}

export function buildNotifyRow(p: { title?: unknown; body?: unknown; url?: unknown; tag?: unknown }, nowMs: number, rand: string): NotifyRow {
  const tag = oneLine(p.tag, 120)
  return {
    id: `n_${nowMs.toString(36)}_${rand}`,
    t: oneLine(p.title, MAX_TITLE), b: oneLine(p.body, MAX_BODY), u: safeNotifyUrl(p.url),
    ...(tag ? { g: tag } : {}),
    at: new Date(nowMs).toISOString(),
  }
}

export function parseNotifyRow(message: string | null | undefined): NotifyRow | null {
  try {
    const o = JSON.parse(String(message ?? ''))
    if (!o || typeof o.id !== 'string' || !o.id || typeof o.at !== 'string') return null
    return { id: o.id, t: oneLine(o.t, MAX_TITLE), b: oneLine(o.b, MAX_BODY), u: safeNotifyUrl(o.u), ...(typeof o.g === 'string' && o.g ? { g: o.g } : {}), at: o.at }
  } catch { return null }
}

export function parseReadMark(message: string | null | undefined): ReadMark | null {
  try {
    const o = JSON.parse(String(message ?? ''))
    if (!o || typeof o !== 'object') return null
    return {
      upTo: typeof o.upTo === 'string' ? o.upTo : '',
      ids: Array.isArray(o.ids) ? o.ids.filter((x: unknown): x is string => typeof x === 'string' && !!x).slice(-MAX_READ_IDS) : [],
    }
  } catch { return null }
}

const ms = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? t : 0 }

export function isRead(mark: ReadMark, it: { id: string; at: string }): boolean {
  return (!!mark.upTo && ms(it.at) > 0 && ms(it.at) <= ms(mark.upTo)) || mark.ids.includes(it.id)
}

/** One item opened: it joins the list of read ids (the oldest fall off; "read up to" stays). */
export function markOneRead(mark: ReadMark, id: string): ReadMark {
  const clean = oneLine(id, 200)
  if (!clean || mark.ids.includes(clean)) return mark
  return { upTo: mark.upTo, ids: [...mark.ids, clean].slice(-MAX_READ_IDS) }
}

/** "Mark all as read": everything up to this moment. */
export function markAllRead(nowIso: string): ReadMark {
  return { upTo: nowIso, ids: [] }
}

/** The later of two marks, with both lists of ids: read never goes back to unread. */
export function mergeMarks(a: ReadMark, b: ReadMark): ReadMark {
  return { upTo: ms(a.upTo) >= ms(b.upTo) ? a.upTo : b.upTo, ids: [...new Set([...a.ids, ...b.ids])].slice(-MAX_READ_IDS) }
}

/**
 * The member's rows, NEWEST FIRST, both roles together, into the list the
 * panel shows. One query serves both because the newest read mark is either
 * among the newest NOTIFY_ROW_LIMIT rows, or at least that many alerts are
 * newer than it, in which case every alert shown is unread anyway.
 *
 * The same alert sent twice (a reminder repeated with the same words) is
 * listed once, at its newest time. `scrub` masks addresses and numbers for a
 * member whose contacts are hidden: the row is stored as it was sent, and the
 * push itself is masked the same way for that member (lib/push.ts).
 */
export function foldNotifications(
  rows: { role: string; message: string }[],
  opts: { nowMs: number; scrub?: ((s: string) => string) | null },
): { items: NotifyItem[]; mark: ReadMark } {
  let mark: ReadMark | null = null
  const since = opts.nowMs - NOTIFY_DAYS * 86_400_000
  const seen = new Set<string>()
  const items: NotifyItem[] = []
  const pending: NotifyRow[] = []
  for (const r of rows) {
    if (r.role === CRM_NOTIFY_READ_ROLE) { if (!mark) mark = parseReadMark(r.message); continue }
    if (r.role !== CRM_NOTIFY_ROLE) continue
    const n = parseNotifyRow(r.message)
    if (!n || !n.t || ms(n.at) < since) continue
    const key = `${n.g ?? ''}\u0001${n.t}\u0001${n.b}`
    if (seen.has(key)) continue
    seen.add(key)
    pending.push(n)
  }
  const m = mark ?? NO_MARK
  const scrub = opts.scrub ?? null
  for (const n of pending.sort((a, b) => ms(b.at) - ms(a.at)).slice(0, NOTIFY_MAX)) {
    items.push({ id: n.id, title: scrub ? scrub(n.t) : n.t, body: scrub ? scrub(n.b) : n.b, url: n.u, at: n.at, read: isRead(m, n) })
  }
  return { items, mark: m }
}

export function unreadCount(items: Pick<NotifyItem, 'read'>[]): number {
  return items.reduce((n, it) => n + (it.read ? 0 : 1), 0)
}

/** What was marked read in this tab, laid over a list that arrives later. */
export function withLocalMark(items: NotifyItem[], mark: ReadMark): NotifyItem[] {
  return items.map((it) => (it.read || !isRead(mark, it) ? it : { ...it, read: true }))
}

/** "9+" style, so the badge never grows wider than the button. */
export function badgeText(n: number): string {
  return n <= 0 ? '' : n > 9 ? '9+' : String(n)
}
