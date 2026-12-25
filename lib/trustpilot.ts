// Which sites may ask a customer for a Trustpilot review, and where the link goes.
//
// Owner, 25 Dec 2026: ask for a review in two places — one neutral line at the
// end of a widget chat, and one email a few days after a packaging order is
// delivered (lib/reviewask.ts). Both follow Trustpilot's rules: the same ask to
// every customer, no "good review" / star wording, no incentive, no filtering
// by mood.
//
// ONLY domains with a CLAIMED Trustpilot profile are listed. Any other site
// gets nothing at all: no line, no email. The site → domain step goes through
// the app's one verified mapping (lib/sitedomains.ts), so this file holds the
// claimed list and nothing else. Pure, no imports beyond that map: the widget
// config route, the email sweep and the tests all read it.
import { SITE_DOMAINS } from './sitedomains'

/** Claimed Trustpilot profiles (owner's list, 25 Dec 2026). */
export const TRUSTPILOT_DOMAINS: readonly string[] = [
  // Packaging
  'cardboardcups.com', 'conesleeves.co.uk', 'customperfumeboxes.com', 'hotdogtrays.com',
  'insertshub.com', 'kraftboxpack.com', 'packmio.com', 'peptidesboxes.com',
  'shopbubblemailers.com', 'shopcardboardboxes.com', 'shopdisplayboxes.com', 'smallfoodboxes.com',
  'soapsleeves.com', 'theburgerboxes.com', 'thecerealboxes.com', 'theconesleeves.com',
  'thecustomfolders.com', 'thecustomstickers.co', 'thediecutstickers.com', 'thefoodtrays.com',
  'thepapercups.com', 'thepillowboxes.com', 'thepolymailers.com', 'theretailpackaging.com',
  'thewaxpapers.co', 'thewaxpapers.co.uk', 'zeecustomboxes.co.uk', 'zeecustomboxes.com.au',
  'zeepack.co', 'conesleeves.com', 'thecandlepackaging.com', 'thesoappackaging.com',
  // Sports
  'californiasoccerjerseys.com', 'floridabasketballjerseys.com', 'thebaseballjerseys.com',
  'thevolleyballuniforms.com', 'zeesportswear.com',
]

/** Never linked, whatever any list says (owner, 25 Dec 2026). */
export const TRUSTPILOT_NEVER: readonly string[] = ['thecoffeesleeves.com']
// zeecustomboxes.com is claimed but is a WizPack-only brand: never linked from this app.

const CLAIMED = new Set(TRUSTPILOT_DOMAINS.map((d) => d.toLowerCase()))
const NEVER = new Set(TRUSTPILOT_NEVER.map((d) => d.toLowerCase()))

/** The domain itself when it has a claimed profile, else null. */
export function claimedDomain(domain: string | null | undefined): string | null {
  const d = String(domain ?? '').trim().toLowerCase().replace(/^www\./, '')
  if (!d || NEVER.has(d) || !CLAIMED.has(d)) return null
  return d
}

/** A site id's claimed Trustpilot domain, or null (unknown site, or not claimed). */
export function trustpilotDomainForSite(siteId: string | null | undefined): string | null {
  if (!siteId) return null
  return claimedDomain(SITE_DOMAINS[siteId] ?? null)
}

/** The "write a review" page for a domain. */
export function trustpilotEvaluateUrl(domain: string): string {
  return `https://www.trustpilot.com/evaluate/${domain}`
}

/** A site id's review link, or null when it must show nothing. */
export function trustpilotUrlForSite(siteId: string | null | undefined): string | null {
  const d = trustpilotDomainForSite(siteId)
  return d ? trustpilotEvaluateUrl(d) : null
}

/**
 * Added to the packaging and ZeeDesk chat assistant's prompt: the assistant
 * never asks for a review in its own replies. The one review ask a visitor
 * sees is the widget's own line, shown to everyone alike.
 */
export const NO_REVIEW_ASK_RULE = `

— REVIEWS —
- Never ask the customer for a review, a rating or feedback on any review site, and never mention Trustpilot, Google reviews or stars.`
