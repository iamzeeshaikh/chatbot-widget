// One customer, one lead, PER SITE, within 30 days (ported from WizPack,
// owner 16 Dec 2026). The pure half: which earlier lead a new quote-form
// arrival belongs to. The intake (app/api/quote-intake) does the I/O.
//
// What ZeeOps already did, and still does first, untouched (CLAUDE.md §8):
//   • identical body already stored → dropped as a duplicate;
//   • same customer, same site, SAME DAY → merged into that day's lead text;
//   • a hand-written reply (no form lines) within 30 days → on the lead's timeline.
// The gap this closes: a NEW form from the same address on the same site 1–30
// days later became a second lead. Now it goes on the first lead's timeline
// (an inbound email row + a note), the intake-drop record says where it went,
// and the team is told. Never across sites (the site is part of every match).
//
// Conservative on purpose (never hide a lead):
//   • the earlier lead must be a quote-form/email lead (not a checkout order, a
//     chat, a call or a WhatsApp record), not marked Not a lead, and not closed
//     (won, lost and the other ending stages): a customer coming back after the
//     deal ended is a new lead;
//   • the newest open lead in the window wins (the one being worked now);
//   • packaging and ZeeDesk sites only; sports is unchanged.
//   • Billing counts change only going forward: no existing lead is touched.

export const SAME_CUSTOMER_DAYS = 30
const DAY_MS = 86_400_000
const SKEW_MS = 5 * 60_000

/** Stages where the deal has ended: a new form after one of these is a new lead. */
export const CLOSED_STAGES: readonly string[] = ['won', 'lost', 'not_interested', 'duplicate', 'manufacturer', 'contact_not_successful', 'no_response']

export interface PriorLead {
  id: string
  siteId: string
  email: string | null
  at: string
  /** leadSource() of the row's message. */
  source: string
  notALead: boolean
  stage: string
}

/** The address as compared: first address of a list, trimmed, lower case. */
export function customerKey(email: string | null | undefined): string {
  const e = String(email ?? '').split(',')[0].trim().toLowerCase()
  return e.includes('@') ? e : ''
}

function ms(iso: string): number {
  const s = String(iso ?? '')
  const t = Date.parse(/Z|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`)
  return Number.isFinite(t) ? t : NaN
}

/** The lead a new form on `siteId` from `email` at `arrivalAt` joins, or null (a new lead). */
export function sameCustomerTarget(siteId: string, email: string | null | undefined, arrivalAt: string, prior: PriorLead[]): PriorLead | null {
  const key = customerKey(email)
  if (!siteId || !key) return null
  const t = ms(arrivalAt)
  const now = Number.isFinite(t) ? t : Date.now()
  const from = now - SAME_CUSTOMER_DAYS * DAY_MS
  const ok = prior.filter((p) => {
    if (p.siteId !== siteId) return false
    if (customerKey(p.email) !== key) return false
    if (p.source !== 'quote') return false
    if (p.notALead) return false
    if (CLOSED_STAGES.includes(p.stage)) return false
    const at = ms(p.at)
    return Number.isFinite(at) && at >= from && at <= now + SKEW_MS
  })
  return ok.sort((a, b) => ms(b.at) - ms(a.at))[0] ?? null
}

/** The timeline note on the lead the form joined. */
export function sameCustomerNote(siteName?: string | null): string {
  return `Same customer sent the quote form again${siteName ? ` on ${siteName}` : ''} within ${SAME_CUSTOMER_DAYS} days: kept on this lead and its owner, not a new lead (counted once). The new form is on the timeline.`
}
