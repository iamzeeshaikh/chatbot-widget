// The spam check's rules, pure (no database, no model call), so the decision
// is testable on its own: `npm run test:spamcheck`. Ported from WizPack
// 18 Dec 2026 for packaging + ZeeDesk (sports is never read).
//
// What ZeeOps already had, and still runs: the quote bot's first-email run marks
// senders SELLING to us (lib/quotebot.ts, isVendorPitch), the chat and WhatsApp
// intakes mark pitches by wording (lib/chatleads.ts, lib/inbound.ts), and the
// Gmail Spam pass (lib/spamgate.ts) decides what leaves the Spam folder. Nothing
// swept the leads already filed for scams, SEO bait or job seekers. This does.
//
// Owner, 16 Dec 2026 (WizPack): spam must not sit among the day's leads. The pitch
// screening (lib/quotebot.ts) marks only senders SELLING to us, and only unowned
// quote leads in its first run; on the last 7 days that left scams, job seekers,
// "can I send you a screenshot?" SEO bait, copyright and grant phishing among the
// leads, and the intake filter's own marks were lifted by any follow-up from the
// same sender ("A later message from the same customer passed the filter"), so a
// link-building pitch followed by "just following up" came back as a lead.
//
// Hard rules (the owner's): nothing is deleted or dropped — a mark is a
// reversible crm_not_a_lead row, listed under the "Not a lead" filter with a
// count; a real customer is never marked — when unsure, the lead stays a lead
// with a "Possible spam" label.

/** The model's own reason says the sender asks US for a price or a quote: a buyer, whatever else it says. */
export function asksUsForPrice(reason: string): boolean {
  return /\b(?:asks?|asking|asked|wants?|wanting|requests?|requesting|requested|needs?|looking for|enquir(?:es|ing|y)|inquir(?:es|ing|y))\b[^.]{0,40}\b(?:price|prices|pricing|quote|quotation|cost|costs)\b/i.test(String(reason || ''))
}

import { PACKAGING_SITES, ZEEDESK_SITES } from './workspaces'

/** The sites the check reads: packaging and ZeeDesk, never sports. */
export const SPAM_CHECK_SITES: string[] = [...new Set([...PACKAGING_SITES, ...ZEEDESK_SITES])]

export const SPAM_CHECK_BY = 'zeeops-spam-check'
/** Ledger row per lead read. Registered in CRM_ROLES (lib/crm.ts). */
export const SPAM_CHECK_ROLE = 'crm_spam_check'
export const SPAM_CHECK_SESSION = 'zeeops-spam-check'

export type SpamKind = 'customer' | 'supplier_pitch' | 'marketing_pitch' | 'scam' | 'job_seeker' | 'not_for_us' | 'unsure'
export const JUNK_KINDS: SpamKind[] = ['supplier_pitch', 'marketing_pitch', 'scam', 'job_seeker', 'not_for_us']

export const KIND_LABEL: Record<SpamKind, string> = {
  customer: 'customer',
  supplier_pitch: 'supplier or factory selling to us',
  marketing_pitch: 'SEO / marketing / service pitch',
  scam: 'scam or phishing',
  job_seeker: 'job seeker',
  not_for_us: 'not a customer enquiry',
  unsure: 'unsure',
}

export interface SpamVerdict { kind: SpamKind; sure: boolean; reason: string }
export type SpamDecision = 'mark' | 'possible' | 'keep'

export const SPAM_CHECK_SYSTEM = `You screen messages that reached a custom packaging company's websites (boxes, cups, sleeves, wax paper, stickers, mailers, tubes, bags, trays, inserts, folders). The company runs many sites; the site named in the message is OUR OWN site. Decide whether the sender is a possible CUSTOMER or not.

Return JSON only: {"kind": "...", "sure": true|false, "reason": "one short English sentence"}

kind is exactly one of:
- "customer": anyone who might buy packaging from us or is already a customer: asks for a price, quote, sample, catalogue, minimums, sizes, an order or its status, a complaint, a question about our products, a reseller, printer, agency, distributor or packaging company buying FROM us for itself or its clients, even with no details at all, even badly written, even an empty quote form.
- "supplier_pitch": a factory, manufacturer, supplier or distributor offering US its own products or raw materials.
- "marketing_pitch": SEO, link building, guest posts, press mentions, ads, web/app design, "I found an error / ranking issue on your website, can I send a screenshot?", listings in a directory or catalogue, leads or data lists, reviews removal, recruitment, funding, logistics or any other service offered TO us.
- "scam": phishing, fake account / password / domain expiry notices, fake grants, investment or charity money offers, advance-fee fraud, copyright or legal threats demanding payment, fake invoices.
- "job_seeker": someone asking us for a job or work.
- "not_for_us": not about buying from us and none of the above: automated system mail, our own staff's emails or quotes, a message plainly meant for another business that does not want packaging.
- "unsure": anything you cannot place.

sure: true ONLY when the message leaves no reasonable doubt. Any sign the sender wants packaging from us (a product, size, quantity, artwork, a price or quote request) means kind "customer". When in doubt choose "customer" or "unsure" and sure false: a real customer wrongly hidden costs far more than a pitch left in the list.`

/** The model's answer, made safe. Anything malformed is null — never guessed. */
export function parseSpamVerdict(text: string): SpamVerdict | null {
  const m = String(text || '').match(/\{[\s\S]*\}/)
  if (!m) return null
  let o: Record<string, unknown>
  try { o = JSON.parse(m[0]) } catch { return null }
  const kinds: SpamKind[] = ['customer', ...JUNK_KINDS, 'unsure']
  const kind = kinds.find((k) => k === o.kind)
  if (!kind) return null
  return { kind, sure: o.sure === true, reason: typeof o.reason === 'string' ? o.reason.replace(/\s+/g, ' ').trim().slice(0, 240) : '' }
}

// Signs of a buyer in the sender's own words. Any of these and a "junk" verdict
// is only a guess: the lead stays a lead, labelled "Possible spam".
const BUYER_SIGNALS: RegExp[] = [
  /\b(quote|quotation|pricing|price list|how much|cost of|your (best )?price|send (me|us) (a |the )?price)\b/i,
  /\b\d{1,3}(?:[,.]?\d{3})*\s*(?:pcs|pieces|units|boxes|bags|sleeves|cups|tubes|mailers|labels|stickers|sheets|rolls|pouches|jars|trays)\b/i,
  /\b\d+(?:\.\d+)?\s*(?:"|in|inch(?:es)?|cm|mm)?\s*[x×]\s*\d+(?:\.\d+)?/i,
  /\b(order (number|#|no\.?|id)|my order|our order|your order|invoice ?(number|#|no\.?)|tracking)\b/i,
  // A customer paying us (Prime Supplies, 10 Dec 2026: "send us your bank details,
  // and I will process payment for Invoice # 1615" read to the model as a scam).
  /\b(purchase order|bank details|process (the )?payment|remittance|payment for (the )?invoice|pay (the |your |our )?invoice)\b/i,
  /\b(we need|i need|we are looking for|i am looking for|i'm looking for|we're looking for|looking to (order|buy|source)|interested in (ordering|buying|your))\b/i,
]

/** Phrases that are the pitch's own opening, which a buyer never writes. With
 *  one of these a buyer signal does not make it a guess (a link-building pitch
 *  "looking for" partners, a factory quoting its own "500 pcs" MOQ). */
const SELLER_OWN_WORDS = /\b(link building|guest post|backlinks?|link insertion|press mentions?|seo (services|placement|plan)|domain authority|organic traffic|we are (a |an )?(professional |leading |experienced )?(manufacturer|factory|supplier)|factory[- ]direct|our factory|moq\b|trust ?pilot|can i (send|email|share) (you )?(the |a )?screenshots?|portfolio manager|grant payout|password (key )?expired|investment (opportunity|international)|warehouse work)\b/i

export interface DecideInput {
  verdict: SpamVerdict | null
  /** The sender's own text (form or email body, chat lines), for the buyer-signal check. */
  text: string
  /** The intake's wording filter (isLikelySpamQuote) also flags it. */
  wordingFlag: boolean
}

/**
 * mark = not a lead (reversible); possible = stays a lead, labelled "Possible
 * spam"; keep = a lead, nothing said.
 *  - Marked only when the model is SURE it is junk, its reason does not say the
 *    sender asks us for a price, and the sender's own words carry no buyer
 *    signal unless they also carry the pitch's own wording.
 *  - Anything short of that which still reads as junk, or that only the wording
 *    filter flags, is "possible".
 *  - No model answer is never a mark.
 */
export function decideSpam(i: DecideInput): { decision: SpamDecision; why: string } {
  const v = i.verdict
  if (!v) return i.wordingFlag ? { decision: 'possible', why: 'the wording filter flagged it; the check could not read it' } : { decision: 'keep', why: 'no answer from the check' }
  const junk = JUNK_KINDS.includes(v.kind)
  if (!junk) {
    if (i.wordingFlag) return { decision: 'possible', why: `wording reads like a pitch, the check says ${KIND_LABEL[v.kind]}: ${v.reason}` }
    return { decision: 'keep', why: v.reason }
  }
  const label = `${KIND_LABEL[v.kind]}: ${v.reason}`
  if (!v.sure) return { decision: 'possible', why: `${label} (not sure)` }
  if (asksUsForPrice(v.reason)) return { decision: 'possible', why: `${label} (the reason says they ask us for a price)` }
  const text = senderText(i.text)
  const buyer = BUYER_SIGNALS.some((re) => re.test(text))
  // The wording filter does NOT outweigh a buyer signal: it is a pattern match too.
  if (buyer && !SELLER_OWN_WORDS.test(text)) return { decision: 'possible', why: `${label} (but the message reads like a buyer in places)` }
  return { decision: 'mark', why: label }
}

/** The sender's own words: the intake's lead tag ("[Custom Quote]") and its
 *  own header lines are ZeeOps' wording, not the sender's, and "Quote" in
 *  the tag read as a buyer signal on every lead. */
export function senderText(text: string): string {
  return String(text || '')
    .replace(/^\s*\[[^\]]{1,40}\]\s*/, '')
    .replace(/^Direct email to \S+ \(not a website form\)\.\s*/i, '')
    .replace(/^Needs a look:[^.]*\.[^.]*\.\s*/i, '')
}

/** Who wrote a not-a-lead mark: a machine (may be revisited) or a person (final).
 *  'zeeops-bot' is the quote bot's and the intakes' pitch mark (BOT_ACTOR). */
export function isMachineMark(by: string): boolean {
  return /^zeeops-(bot|filter|spam-check)$/.test(String(by || ''))
}
