// The Trustpilot email after delivery — who is due, and what it says. Pure: the
// sweep (lib/reviewask.ts) folds the real rows through these functions, and
// scripts/reviewask.test.ts runs the same functions with a fixed clock.
//
// WHEN (owner, 25 Dec 2026: "a few days after the order is delivered"):
//   • the sale says DELIVERED → 4 days after the first day the ledger recorded
//     it as delivered;
//   • the sale says SHIPPED and never reached delivered → 10 days after it
//     shipped (the day `shippedAt` names, or the first snapshot that said
//     shipped). Most orders stay at "shipped" in the ledger after they land,
//     so without this branch half the customers would never be asked.
//   • more than LATE_DAYS past that due day, it is too late to ask about "your
//     order arriving" — skipped and said so, never sent months late.
// WHO: every customer alike — one email per sale, never twice, no filtering
// by order size, mood, payment or anything else. Skipped only when there is
// no address to write to, the site has no claimed Trustpilot profile, the
// customer unsubscribed, the order was refunded/cancelled, the sale is a
// partner order (that customer is the partner's, not ours), or the same
// address was already asked within REPEAT_DAYS on another order.
import { pktDayKey } from './datetime'
import type { Sale } from './salescore'
import { claimedDomain, trustpilotEvaluateUrl } from './trustpilot'

export const REVIEW_ASK_RULES = {
  deliveredWaitDays: 4,
  shippedWaitDays: 10,
  lateDays: 45,
  repeatDays: 90,
  maxFailures: 3,
} as const

/** The ledgers this runs on: packaging and ZeeDesk direct sales only. */
export const REVIEW_ASK_STREAMS = ['pk_direct', 'zd_direct'] as const

export const REVIEW_ASK_ROLE = 'crm_review_ask'
export const REVIEW_ASK_SESSION = 'zeeops-review-ask'

/** One state change of one ask. Newest wins per sale; older rows are history. */
export interface ReviewAskMarker {
  saleId: string
  workspace: string
  leadId: string | null
  to: string
  domain: string
  state: 'claimed' | 'sent' | 'failed'
  at: string
  agent?: string
  from?: string
  emailId?: string
  why?: string
}

export function parseReviewAskMarker(message: string | null | undefined): ReviewAskMarker | null {
  try {
    const o = JSON.parse(String(message ?? '')) as ReviewAskMarker
    if (!o || typeof o.saleId !== 'string' || !o.saleId) return null
    if (o.state !== 'claimed' && o.state !== 'sent' && o.state !== 'failed') return null
    return o
  } catch { return null }
}

export interface AskHistory {
  /** Sales already handled for good: sent, or claimed with no outcome (the
   *  send may have gone out — never risk a second one), or failed too often. */
  doneSales: Set<string>
  /** Failures so far per sale (a failure that clearly did not send may retry). */
  failures: Map<string, number>
  /** Address (lower case) → the Karachi day it was last sent a review ask. */
  sentTo: Map<string, string>
}

/** Fold the marker rows (oldest first) into what the decision needs. */
export function foldMarkers(markers: ReviewAskMarker[]): AskHistory {
  const last = new Map<string, ReviewAskMarker>()
  const failures = new Map<string, number>()
  const sentTo = new Map<string, string>()
  const sent = new Set<string>()
  for (const m of markers) {
    last.set(m.saleId, m)
    if (m.state === 'failed') failures.set(m.saleId, (failures.get(m.saleId) ?? 0) + 1)
    if (m.state === 'sent') {
      sent.add(m.saleId)
      const day = pktDayKey(m.at)
      const to = m.to.trim().toLowerCase()
      if (to && (!sentTo.has(to) || day > sentTo.get(to)!)) sentTo.set(to, day)
    }
  }
  const doneSales = new Set<string>(sent)
  for (const [id, m] of last) {
    if (m.state === 'claimed') doneSales.add(id)
    if ((failures.get(id) ?? 0) >= REVIEW_ASK_RULES.maxFailures) doneSales.add(id)
  }
  return { doneSales, failures, sentTo }
}

/** A sale as of its newest snapshot, plus the days its history says it shipped and was delivered. */
export interface SaleTimeline {
  sale: Sale
  shippedDay: string | null
  deliveredDay: string | null
}

/**
 * Fold every saved snapshot (oldest first, `at` = the row's created_at) into one
 * timeline per sale. The ledger keeps no "delivered on" field, so the first
 * snapshot that said delivered is the delivered day.
 */
export function foldSaleHistory(rows: { sale: Sale; at: string }[]): Map<string, SaleTimeline> {
  const out = new Map<string, SaleTimeline>()
  for (const { sale, at } of rows) {
    if (!sale?.id) continue
    const prev = out.get(sale.id)
    const day = pktDayKey(at) || null
    let shippedDay = prev?.shippedDay ?? null
    let deliveredDay = prev?.deliveredDay ?? null
    if (sale.shippedAt && /^\d{4}-\d{2}-\d{2}$/.test(sale.shippedAt) && (!shippedDay || sale.shippedAt < shippedDay)) shippedDay = sale.shippedAt
    if ((sale.production === 'shipped' || sale.production === 'delivered') && !shippedDay) shippedDay = day
    if (sale.production === 'delivered' && !deliveredDay) deliveredDay = day
    out.set(sale.id, { sale, shippedDay, deliveredDay })
  }
  return out
}

/** Whole days from `from` to `to`, both "YYYY-MM-DD". */
export function daysBetween(from: string, to: string): number {
  const a = Date.UTC(+from.slice(0, 4), +from.slice(5, 7) - 1, +from.slice(8, 10))
  const b = Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 1, +to.slice(8, 10))
  return Math.round((b - a) / 86_400_000)
}

export function addDays(day: string, n: number): string {
  const d = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10)) + n * 86_400_000)
  return d.toISOString().slice(0, 10)
}

/** The first plain address in what was typed ("a@b.com; c@d.com", "Name <a@b.com>"). */
export function firstAddress(raw: string | null | undefined): string | null {
  const m = String(raw ?? '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/)
  return m ? m[0].toLowerCase() : null
}

export type AskBasis = 'delivered' | 'shipped'

export type AskDecision =
  | { ok: true; to: string; domain: string; basis: AskBasis; refDay: string; dueDay: string }
  | { ok: false; why: string; dueDay?: string }

export interface AskContext {
  /** Karachi day today. */
  today: string
  /** The workspace whose ledger the sale was read from. */
  workspace: string
  /** The website the sale came from (from its linked lead), or null. */
  siteId: string | null
  /** That site's workspace — must be the ledger's own. */
  siteWorkspace: string | null
  /** That site's domain (lib/sitedomains), or null. */
  siteDomain: string | null
  history: AskHistory
  unsubscribed: Set<string>
}

/** Is this sale's customer due the review email today? Every skip says why. */
export function reviewAskDecision(t: SaleTimeline, c: AskContext): AskDecision {
  const s = t.sale
  if (s.deleted) return { ok: false, why: 'deleted' }
  if (!(REVIEW_ASK_STREAMS as readonly string[]).includes(s.stream)) return { ok: false, why: 'not a direct packaging sale' }
  if (s.workspace !== c.workspace) return { ok: false, why: 'wrong ledger' }
  if (s.statusOverride) return { ok: false, why: `order ${s.statusOverride}` }
  if (c.history.doneSales.has(s.id)) return { ok: false, why: 'already asked' }

  let basis: AskBasis, refDay: string | null, wait: number
  if (s.production === 'delivered') { basis = 'delivered'; refDay = t.deliveredDay; wait = REVIEW_ASK_RULES.deliveredWaitDays }
  else if (s.production === 'shipped') { basis = 'shipped'; refDay = t.shippedDay; wait = REVIEW_ASK_RULES.shippedWaitDays }
  else return { ok: false, why: `not shipped yet (${s.production ?? 'no status'})` }
  if (!refDay) return { ok: false, why: `${basis} with no date` }
  const dueDay = addDays(refDay, wait)
  if (c.today < dueDay) return { ok: false, why: 'not due yet', dueDay }
  if (daysBetween(dueDay, c.today) > REVIEW_ASK_RULES.lateDays) return { ok: false, why: 'too long since delivery', dueDay }

  const to = firstAddress(s.email)
  if (!to) return { ok: false, why: 'no customer email', dueDay }
  if (/@(?:[a-z0-9-]+\.)*joonix\.net$/.test(to)) return { ok: false, why: 'test order', dueDay }
  if (!c.siteId) return { ok: false, why: 'no website on the sale', dueDay }
  if (c.siteWorkspace !== c.workspace) return { ok: false, why: 'website belongs to another desk', dueDay }
  const domain = claimedDomain(c.siteDomain)
  if (!domain) return { ok: false, why: 'site has no Trustpilot profile', dueDay }
  if (c.unsubscribed.has(to)) return { ok: false, why: 'unsubscribed', dueDay }
  const lastTo = c.history.sentTo.get(to)
  if (lastTo && daysBetween(lastTo, c.today) < REVIEW_ASK_RULES.repeatDays) return { ok: false, why: 'address asked recently on another order', dueDay }
  return { ok: true, to, domain, basis, refDay, dueDay }
}

/** "Jane" out of "jane smith"; null when it does not read as a first name. */
export function firstNameOf(customer: string | null | undefined): string | null {
  const w = String(customer ?? '').trim().split(/\s+/)[0] ?? ''
  if (!/^[A-Za-z][A-Za-z'-]{1,19}$/.test(w)) return null
  return w[0].toUpperCase() + w.slice(1).toLowerCase()
}

/**
 * The email. Short, plain, the same words for every customer: did it arrive,
 * how did we do, the Trustpilot link. No stars, no "good review", no offer.
 */
export function buildReviewAskEmail(p: { customer: string | null | undefined; siteName: string; domain: string }): { subject: string; text: string; url: string } {
  const name = firstNameOf(p.customer)
  const brand = p.siteName.trim() || p.domain
  const url = trustpilotEvaluateUrl(p.domain)
  const text = [
    name ? `Hello ${name},` : 'Hello,',
    '',
    `I hope your order from ${brand} arrived safely.`,
    '',
    `How did we do? If you have a minute, you can share your experience with other customers on Trustpilot:`,
    url,
    '',
    'If anything is not right with your order, just reply to this email and I will help.',
    '',
    'Thank you for ordering with us.',
  ].join('\n')
  return { subject: `Your order from ${brand}`, text, url }
}
