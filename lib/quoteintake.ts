import { isOurAddress } from './customercc'

/** The owner's and partners' personal inboxes: a form sent from one is a test. */
const OWNER_INBOX = /^(?:shanimazhar82|zeeshanmzhr3|shanzeeshan571|uzairzia19|nomanmazhar643)@gmail\.com$/i

// Custom-quote lead intake — leads that arrive as a WordPress contact-form
// email (never touch the chat widget at all) are pulled in via a small, free
// Google Apps Script running inside the user's own Gmail account (see
// scripts/quote-intake-apps-script.gs), which parses each matching email and
// POSTs the fields to /api/quote-intake.
//
// No DDL: quote leads are written into the EXISTING `leads` table (the same
// one the bot's own lead-qualification writes to) — there's no separate
// table or new column. They're told apart from chat-originated rows by
// prefixing `message` with QUOTE_TAG, and given a synthetic "session id" of
// `quote-<lead id>` so the SAME lead_status control-row mechanism used for
// chat leads (lib/leadstatus.ts) also gives quote leads a
// New/Contacted/Quoted/Won/Lost pill in the Billing tab.

export const QUOTE_TAG = '[Custom Quote] '

// A completed WooCommerce checkout arriving in the same labeled inbox. It is a
// real lead worth having on record and in the Overview counts, but it is NOT a
// lead the buying partner sourced, so it must never reach the Billing tab —
// which it can't, because Billing only ever queries for QUOTE_TAG.
export const CHECKOUT_TAG = '[Checkout] '

// A repeat order from a customer we already have, opened by an agent from the
// old record (Saifullah, 2026-10-22: "reorder portal pe kaise show karwayen?").
// Its own tag, so it is never billed as a newly sourced lead, the quote bot
// leaves it alone, and the pipeline does not fold it into the old won card.
export const REORDER_TAG = '[Reorder] '
export function isReorderLeadMessage(message: string | null | undefined): boolean {
  return !!message && message.startsWith(REORDER_TAG)
}

export function isQuoteLeadMessage(message: string | null | undefined): boolean {
  return !!message && message.startsWith(QUOTE_TAG)
}

export function isCheckoutLeadMessage(message: string | null | undefined): boolean {
  return !!message && message.startsWith(CHECKOUT_TAG)
}

// A lead born on the PHONE — somebody rang the business number, or left a
// voicemail, or pressed Call inside WhatsApp. lib/inbound.ts writes these with
// QUOTE_TAG deliberately: a caller who read the number off a website is a
// sourced lead and has to keep its place in Billing, which only ever queries
// that tag. So the tag cannot tell a call apart from an emailed quote — and
// until this existed, a call showed up in the dashboard badged "Quote", which
// is simply not what happened.
//
// The opening sentence can tell them apart. inbound.ts is the ONLY writer of
// these three lines and writes them verbatim, and the QUOTE_TAG requirement
// means a visitor who happens to type "Called the phone line" into the chat
// can never be reclassified by this.
// The three sentences live HERE, not next to the code that writes them, so the
// writer (lib/inbound.ts's callers) and the reader (leadSource, below) can only
// ever use the same string. When they were separate, a reworded sentence would
// have silently stopped classifying calls as calls, with nothing to fail.
export const CALL_LEAD_MESSAGE = 'Called the phone line and spoke to the team.'
export const WHATSAPP_CALL_LEAD_MESSAGE = 'Called on WhatsApp and spoke to the team.'
export const VOICEMAIL_LEAD_MESSAGE = 'Voicemail — the caller left a message on the phone line.'
/** A call nobody answered and no message was left on (lib/missedcall.ts,
 *  packaging + ZeeDesk only). Still a 'call' lead for the source badge. */
export const MISSED_CALL_LEAD_MESSAGE = 'Missed call — the caller rang the phone line, nobody answered and no message was left. Please call back.'

/** A lead the dial pad created for a number an agent typed and rang
 *  (app/api/calls/target). The writer appends who dialled and why the record
 *  exists. Until 19 Dec 2026 this opening was missing from the list below, so
 *  every dialled number's lead wore the Quote badge in the Overview and the
 *  "Calls only" filter left it out: agents read that as "the numbers we dial
 *  do not show". */
export const OUTBOUND_CALL_LEAD_MESSAGE = 'Outbound call: '

const CALL_LEAD_OPENINGS = [CALL_LEAD_MESSAGE, WHATSAPP_CALL_LEAD_MESSAGE, VOICEMAIL_LEAD_MESSAGE, MISSED_CALL_LEAD_MESSAGE, OUTBOUND_CALL_LEAD_MESSAGE]

export function isCallLeadMessage(message: string | null | undefined): boolean {
  if (!isQuoteLeadMessage(message)) return false
  const body = message!.slice(QUOTE_TAG.length)
  return CALL_LEAD_OPENINGS.some((opening) => body.startsWith(opening))
}

/** A call lead the AGENT started from the dial pad, not a customer ringing in.
 *  Still a 'call' for the badge and the type filter; the record only needs it
 *  to say "created for an outgoing call" instead of "Phone call received". */
export function isOutboundCallLeadMessage(message: string | null | undefined): boolean {
  if (!isQuoteLeadMessage(message)) return false
  return message!.slice(QUOTE_TAG.length).startsWith(OUTBOUND_CALL_LEAD_MESSAGE)
}

/** The opening line of a lead created by an inbound WhatsApp MESSAGE. Written
 *  by app/api/twilio/whatsapp, which imports this rather than repeating it. */
export const WHATSAPP_LEAD_MESSAGE = 'WhatsApp enquiry'

export function isWhatsAppLeadMessage(message: string | null | undefined): boolean {
  if (!isQuoteLeadMessage(message)) return false
  return message!.slice(QUOTE_TAG.length).startsWith(WHATSAPP_LEAD_MESSAGE)
}

// Where a lead came from, for the badge in the leads table and the type filter.
export type LeadSource = 'quote' | 'checkout' | 'chat' | 'call' | 'whatsapp' | 'reorder'

export function leadSource(message: string | null | undefined): LeadSource {
  // Calls first, and it matters: a customer who pressed Call inside WhatsApp
  // opens with "Called on WhatsApp…", which is a CALL, not a message thread.
  // Both tests are true of it and only this order gives the right answer.
  if (isReorderLeadMessage(message)) return 'reorder'
  if (isCallLeadMessage(message)) return 'call'
  if (isWhatsAppLeadMessage(message)) return 'whatsapp'
  // Both of the above are QUOTE_TAG'd too, so this has to come after them.
  if (isQuoteLeadMessage(message)) return 'quote'
  if (isCheckoutLeadMessage(message)) return 'checkout'
  return 'chat'
}

export function stripQuoteTag(message: string | null | undefined): string {
  if (!message) return ''
  if (isQuoteLeadMessage(message)) return message.slice(QUOTE_TAG.length)
  if (isCheckoutLeadMessage(message)) return message.slice(CHECKOUT_TAG.length)
  if (isReorderLeadMessage(message)) return message.slice(REORDER_TAG.length)
  return message
}

// Tidy a quote's subject line for DISPLAY. Gmail renders an inline image in the
// subject as a literal "[image: 📋]" placeholder, so leads arrive in the
// dashboard reading "[Custom Quote] [image: 📋] Multi-Step Quote Request".
//
// Display-only, and deliberately NOT folded into stripQuoteTag: that function
// feeds normalizeQuoteBody, which is the dedupe key. Changing what the dedupe
// sees would shift every existing key and let previously-deduped forwards back
// in as new leads. Nothing stored is rewritten either — cleaning at read time
// also fixes the leads already sitting in the table.
const IMAGE_PLACEHOLDER_RE = /\[\s*(?:image|cid|attachment|inline image)\s*:[^\]]*\]/gi
const EMOJI_RE = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0F}\u{200D}]/gu

export function cleanQuoteSubject(subject: string | null | undefined): string {
  if (!subject) return ''
  const stripped = subject.replace(IMAGE_PLACEHOLDER_RE, ' ').replace(EMOJI_RE, '')
  // Tidy-up only runs when something was actually removed. Applied
  // unconditionally it chewed a dash off subjects that legitimately end in a
  // rule — "---------- Forwarded message ---------" came back one short.
  const tidied = stripped === subject
    ? stripped
    : stripped
        .replace(/\(\s*\)|\[\s*\]/g, ' ')          // orphaned brackets
        .replace(/\s+[-–—|·]\s*$/, '')             // one stranded separator
  return tidied.replace(/\s{2,}/g, ' ').trim()
}

// Short code (matches the labels/mental-model the user already uses, e.g.
// "SCB" for Shop Cardboard Boxes) -> site_id. Extend as new sites join the
// lead-gen roster; the Apps Script has its own copy of this same map.
export const QUOTE_SITE_CODES: Record<string, string> = {
  SCB: 'shopcardboardboxes',
  TTP: 'thetubepackaging',
  SFB: 'smallfoodboxes',
  ZCB: 'zeecustomboxes',
  TPC: 'thepapercups',
  KBP: 'kraftboxpack',
  TCP: 'thecandlepackaging',
  TBB: 'theburgerboxes',
  PB: 'peptidesboxes',
  // 2026-07 roster. Only TCS is confirmed against a real Gmail label
  // ("Extra Outsource Projects/tcs"); the rest are internal identifiers so the
  // Apps Script's page-URL fallback has a code to resolve their domains to.
  // A code only ever gets matched against a Gmail label if it is ALSO listed in
  // SITE_CODES in the script — inventing one here cannot mis-file anything.
  TCS: 'thecoffeesleeves',
  TWP: 'thewaxpapers',
  TCST: 'thecustomstickers',
  ZP: 'zeepack',
  TCRB: 'thecerealboxes',
  HDT: 'hotdogtrays',
  TBSL: 'theburgersleeves',
  TCSL: 'thecandlesleeves',
  CBC: 'cardboardcups',
  SBM: 'shopbubblemailers',
  IH: 'insertshub',
  TDCS: 'thediecutstickers',
  CPB: 'customperfumeboxes',
  SDB: 'shopdisplayboxes',
  // 2026-09-19: live since 20 Aug 2026, but no code — so the Apps Script had
  // no way to name it and its form mail was never ingested.
  TRP: 'theretailpackaging',
  // 2026-09-20: three more sites that had a widget (so leads and a Billing row)
  // but no quote code, which left their FORM mail unplaceable — and
  // thepillowboxes, which was in no list whatsoever.
  LB: 'lipboxes',
  TPM: 'thepolymailers',
  TFT: 'thefoodtrays',
  TPB: 'thepillowboxes',
  // 2026-10-15: thecustomfolders.com (widget since 12 Oct) was in no intake
  // map; its first two forms were skipped as not-a-form.
  TCF: 'thecustomfolders',
  // 2026-10-26: eleven sites launched 19-22 Oct were in no intake map, so
  // their form mail was skipped as not-a-form (owner: Shop Mylar Bags lead
  // never counted). SMB matches the owner's Gmail label "smb".
  THT: 'thehangtags',
  TCB: 'thecookiebags',
  SMBX: 'shopmailerboxes',
  OCB: 'ordercardboardboxes',
  TPCU: 'thepapercupsuk',
  PBS: 'paperbagsupply',
  TFPU: 'thefoodpackaginguk',
  TCPU: 'thecosmeticpackaginguk',
  SMB: 'shopmylarbagsuk',
  SRB: 'shoprigidboxesuk',
  TBX: 'tuckboxesuk',
  // 2026-10-26: thekraftboxes.co.uk was registered without an intake code
  // (the regression test caught it before its first form).
  TKB: 'thekraftboxesuk',
  // 2026-10-29: packmio.com, Gmail label PM.
  PM: 'packmio',
  // 2026-11-05: fourteen sites launched 29 Oct - 4 Nov were in no intake map
  // (owner's "tgp" label on a greaseproof-paper form did nothing). TGP
  // matches that label.
  DLP: 'delipapers',
  TPP: 'theparchmentpaper',
  SBP: 'shopbutcherpaper',
  TGP: 'thegreaseproofpaper',
  TGPU: 'thegreaseproofpaperuk',
  TMBU: 'themailerboxesuk',
  TGBU: 'thegiftboxesuk',
  TCBU: 'thechocolateboxesuk',
  TCLU: 'thecustomlabelsuk',
  OCBUS: 'ordercardboardboxesus',
  TSBU: 'thesoapboxesuk',
  BCBU: 'buycardboardboxesuk',
  TDBU: 'thedisplayboxesuk',
  SCBU: 'shopcustomboxesuk',
  TPZUK: 'thepizzaboxesuk',
  // 2026-12-01: six new US packaging sites.
  TMB: 'themailingboxes',
  TSB: 'thesubscriptionboxes',
  CBX: 'shopcbdboxes',
  CAB: 'californiacustomboxes',
  TXB: 'texascustomboxes',
  FLB: 'floridacustomboxes',

  // 2026-08-29: the SPORTS workspace joins the quote intake. Nothing about the
  // routing changes — a lead's dashboard is decided by its site_id
  // (workspaceForSite in lib/workspaces.ts), so a sports code posted to this
  // same endpoint lands in the sports dashboard and is invisible to packaging,
  // exactly as the widget's sports leads already are. There is no second
  // endpoint and no second secret.
  //
  // Their form mail is the reason the Apps Script needed a new way to place a
  // site: all five send THROUGH A GMAIL ACCOUNT, so the sending domain says
  // nothing and there is no domain-bearing footer to read. A Gmail label (or
  // the sender's display name) is what identifies them.
  TFU: 'texasfootball',
  TVU: 'volleyballuniforms',
  CSJ: 'californiasoccer',
  FBJ: 'floridabasketball',
  TBJ: 'baseballjerseys',
  // The parent brand's own site, live 2026-09-08.
  ZSW: 'zeesportswear',
  // The seven sports sites launched in Oct-Nov 2026. Their codes were missing
  // here and in the sports script until 2026-11-17, so no form lead ever arrived.
  CABJ: 'californiabaseball',
  CABK: 'californiabasketball',
  TFBU: 'thefootballuniforms',
  THU: 'thehockeyuniforms',
  TBKU: 'thebasketballuniforms',
  CAHJ: 'californiahockey',
  TRU: 'therugbyuniforms',
}

/**
 * A Google Merchant Center test order, not a customer.
 *
 * Google's Storebot places real orders through a site's checkout to confirm
 * that products listed in Shopping can actually be bought: "John Smith",
 * johnsmith0NN@storebotmail.joonix.net, 650 253 0000, a US street address.
 * Keyed on the ADDRESS DOMAIN only — the phone alone also matches a genuine
 * 2024 enquiry from somebody who typed Google's number into a form.
 */
export function isMerchantTestOrder(email: string | null | undefined): boolean {
  const domain = String(email ?? '').trim().toLowerCase().split('@')[1] ?? ''
  return domain === 'joonix.net' || domain.endsWith('.joonix.net')
}

export function siteIdFromQuoteCode(code: string): string | null {
  return QUOTE_SITE_CODES[code.trim().toUpperCase()] ?? null
}

// Bot-spam signatures seen hitting these sites' public WordPress quote-forms
// directly (crypto/loan/casino/SEO promo content, sometimes with literal
// BBCode markup that no real customer would type). Deliberately narrow and
// content-specific — NOT a broad "contains a link" check, since real
// customers legitimately paste reference-image/attachment URLs into these
// forms and those must never be flagged.
const SPAM_SIGNATURE_RE = /link[- ]?building|video ads\b|content publication|websites (currently )?available for|\[url=|\[\/url\]|Yo investors|trading bot|crypto[- ]?(coin|trading)s?\b|payday loan|AI-based strateg|Just stumbled on|essay writing service|\bbacklink|guest post|SEO service|online casino|forex signals|\bjackpot\b|no rx\b|prescription without doctor|stop to opt-?out|reply stop|text stop|attendees list|complimentary (bid|quote|audit)|unsubscribe here|no longer wish to receive|live within 24 hours|drive (more )?traffic|directly in front of people|boost your (rankings|traffic|sales)|increase your (traffic|leads|sales)|grow your business online|first page of google|rank higher on google/i

// A rival packaging supplier pitching ITS services through the quote form —
// the sender wants to sell, not buy, so it is not a lead however polite it is.
// (Real example: "Senior Sales Executive at Premium Product Boxes … we
// specialize in premium packaging solutions … Here's what you'll get when
// working with us: Free Professional Design".)
//
// Every phrase here is one only a SELLER writes. Deliberately excluded:
// "we specialize in", "free design", "competitive wholesale pricing" and
// "hope this message finds you" — buyers write all of those constantly. The
// genuine leads in this table include a New York State agency's formal
// quotation request and a Fortune-100 vendor's branded-packaging enquiry, both
// of which open exactly like a pitch; catching one of those would cost far
// more than letting a pitch through. Checked against all 998 stored quote
// leads: this matches that one seller and nothing else.
const SELLER_PITCH_RE = /here'?s what you'?ll get|when working with us|why choose us\b|we can help you (enhance|elevate|boost|grow|improve) your (brand|business|sales|packaging)|allow me to introduce|i am reaching out to (offer|introduce)|(sales|business development) (executive|manager|representative) at\b|we would be (delighted|happy|glad) to (be|become) your (supplier|partner|vendor)|partner with us\b/i

// SEO / digital-marketing outreach sent through the quote form. Distinct from
// the bot spam above, which is crude and keyword-stuffed — this arrives as a
// short, plausible-looking form submission with a real name and phone number.
// (Real example: "Within 24 hours, we can have your brand appearing when people
// search for your top keywords. Want to see what kind of reach we can get you?")
//
// Matches only the language of someone SELLING marketing. "SEO agency",
// "advertising agency" and "marketing services" are deliberately absent: a
// genuine lead in this table is from Shane Coleman, who works at an advertising
// agency and wanted pricing on 6x9 presentation folders — naming your own
// industry is not a pitch. Checked against all 1,113 stored leads: this matches
// that one sender and nothing else.
const MARKETING_PITCH_RE = /when people search for|top keywords|what kind of reach|we can (get|bring|send) you|we can have your brand|free (seo )?(audit|analysis|consultation)|we noticed your (website|site)|increase your (online )?(visibility|presence)|organic traffic|domain authority|generate (more )?(leads|traffic) for your|page one of google|get you ranked|rank(ing)? on (the )?first page/i

// A MANUFACTURER pitching its own factory through the quote form. The sender
// wants to sell production capacity, not buy anything — so however detailed and
// professional it reads, it is not a lead.
//
// (Real example, 1 Sep 2026, texasfootball: "If you are scaling your custom
// apparel orders for the upcoming Fall 2026 rush, cut out the domestic
// middleman and secure your margins factory-direct … We manufacture elite
// sublimated team uniforms … True Factory Pricing: Premium cuts starting at
// $8/piece … Low MOQs engineered for both small sports clubs and bulk contract
// runs." It slipped past every filter above because it never uses marketing or
// SEO language — it talks about garments, exactly like a real customer.)
//
// What separates it from a buyer is DIRECTION, so every phrase here is one only
// the SUPPLYING side writes. Deliberately excluded: "MOQ", "sublimation",
// "wholesale pricing", "per piece" and "samples" — buyers ask about all of
// those constantly, and one of them is in half the genuine enquiries.
//
// Checked against all 1,429 stored leads on 1 Sep 2026: matches that one
// submission and nothing else.
// "we manufacture", "we are a leading manufacturer" and "our factory" moved to
// SELF_SELLER_RE (they need an offer too): brands that make their own product
// say exactly that when they ask us for boxes (reviewer, 2 Dec 2026).
const SUPPLIER_PITCH_RE = /cut out the (domestic )?middle ?man|factory[- ]direct|zero hidden customs|move production to us|low moqs\b|true factory pricing|starting at \$\d+(\.\d+)?\s*\/?\s*(piece|pc|unit)\b|why (us|our) [a-z ]{0,24}(partners|clients) (choose|move|switch)|scaling your (custom )?(apparel|uniform|garment) orders/i

// The same bot network generates a fake "phone number" as a single literal
// digit 8 followed by exactly 10 more digits (e.g. "86717731828") — seen
// across ~40 spam submissions with zero exceptions, while every real lead's
// phone is either a normal 10-digit US number or has a country-code prefix
// (0, +, etc.). Distinct from the content check above since some of these
// submissions carry no promotional text at all (empty or foreign-language
// filler), so the phone shape is often the only signal available.
const BOT_PHONE_RE = /^8\d{10}$/

// A completed WooCommerce checkout ("New order #6449 — You've received the
// following order...") is a real sale placed through the cart, not a quote
// request. It still gets recorded as a lead and shows a Checkout badge, but it
// carries CHECKOUT_TAG instead of QUOTE_TAG so it stays out of Billing.
//
// The colon after "order" is optional: the subject line these arrive under is
// "[Shop Cardboard Boxes]: New order #6449", while the body header uses
// "New Order: #6449".
const WOOCOMMERCE_ORDER_RE = /New order:?\s*#|Built with WooCommerce|You[’']ve received the following order/i

// The Astro storefronts' own COD cart (site/src/lib/email.ts) sends a different
// shape entirely — no WooCommerce wording anywhere:
//   Order: SCB-1787700487431
//   Payment: Cash on delivery
// Without this it read as an ordinary quote enquiry and would have been tagged
// [Custom Quote], i.e. counted as a BILLABLE sourced lead. A cart order is not
// one, which is the whole reason CHECKOUT_TAG exists.
const COD_ORDER_RE = /^\s*Order:\s*[A-Za-z]{2,5}-\d{6,}\s*$|Payment:\s*Cash on delivery/im

// The newer storefronts' order box (2026-10 on) sends a third shape:
//   PAYMENT: PayPal invoice: send the invoice after the customer approves the proof
//   Order CPB-261105-5R77
// No colon after "Order" and a dated id, so neither pattern above saw it and
// 24 such orders were counted as billable quote leads in November 2026. The
// owner's rule (2026-11-20): a website order is a checkout, never billed.
const STORE_ORDER_RE = /^\s*Order\s+([A-Za-z]{2,6}-\d{6}-[A-Za-z0-9]{4})\s*$/m
const STORE_PAYMENT_RE = /^\s*PAYMENT:\s/m

export function isCheckoutOrder(bodyText: string): boolean {
  return WOOCOMMERCE_ORDER_RE.test(bodyText) || COD_ORDER_RE.test(bodyText)
    || (STORE_PAYMENT_RE.test(bodyText) && STORE_ORDER_RE.test(bodyText))
}

// WooCommerce's order number, which is the only stable identity a checkout mail
// has. The generic body-text dedupe can't recognise the same order twice: when
// the SAME notification is also forwarded into the mailbox, the forward carries
// the store name in a "From:" header while the direct copy has it as the first
// body line, so the two normalise to different text and both get inserted.
// (Seen for real: orders #6453–#6457 each landed twice, doubling the count.)
// Matching on the order number instead makes a re-send — forwarded, re-labeled,
// or re-processed — collapse onto the original every time.
const ORDER_NUMBER_RE = /New Order:?\s*#(\d+)/i
// The COD cart's own id — "Order: SCB-1787700487431" — which serves the same
// purpose for those mails as the Woo number does for Woo's.
const COD_ORDER_NUMBER_RE = /^\s*Order:\s*([A-Za-z]{2,5}-\d{6,})\s*$/im

export function checkoutOrderNumber(bodyText: string): string | null {
  const cod = bodyText.match(COD_ORDER_NUMBER_RE)
  if (cod) return cod[1].toUpperCase()
  const store = STORE_PAYMENT_RE.test(bodyText) ? bodyText.match(STORE_ORDER_RE) : null
  if (store) return store[1].toUpperCase()
  const m = bodyText.match(ORDER_NUMBER_RE)
  return m ? m[1] : null
}

// OUR OWN numbers. A submission carrying the company's own phone line is a
// TEST — somebody checking a form after a migration — and never a customer: a
// real enquiry does not type the number it is trying to reach into the phone
// field. Four test leads reached the Overview count this way on 3 Sep alone,
// and marking them by hand afterwards is a job that repeats forever.
//
// Digits only, compared on the last nine (lib/identity.ts's rule) so the same
// line matches however it was typed: 503-358-0443, 5033580443, +1 503 358 0443.
const OWN_NUMBERS = [
  '5033580443',      // the old packaging line
  '5034614788',      // the current packaging line
  '2134493746',      // sports
  '447458651107',    // the UK line (conesleeves / wax papers)
  '447578382054',    // the UK packaging line (Meta Cloud API, lib/metawa.ts)
]

function isOwnNumber(phone: string | null | undefined): boolean {
  const digits = String(phone ?? '').replace(/\D/g, '')
  if (digits.length < 9) return false
  const tail = digits.slice(-9)
  return OWN_NUMBERS.some((n) => n.slice(-9) === tail)
}

// The telecom industry reserves 555-0100 through 555-0199 for fiction/testing
// — a real customer's phone can never fall in this block, so a submission
// carrying one (e.g. "416-555-0142") is someone testing the form, not a lead.
// NANP's fictional exchange (NNN-555-XXXX), in ANY format — the old anchored
// regex missed "+12025550139", so two bot submissions with the same mail.ru
// address and made-up 202-555 numbers became leads on 2026-09-06.
const TEST_PHONE_RE = /^(?:1)?\d{3}555\d{4}$/
// The same bot's template: "I would like more information. Please contact me
// by email — <site name>." — a form-filler that pastes the site's own name.
const FORM_BOT_TEMPLATE_RE = /i would like more information\.?\s*please contact me by email\s*[—–-]/i

// WooCommerce orders are deliberately NOT treated as spam any more — they are
// ingested as checkout leads instead (see isCheckoutOrder above).
// A security PROBE, not a customer. One of these became a real lead on
// 2026-09-05: every field "poc", email poc@lab.local, and a shell.php webshell
// attached through the live WP form. Reserved, non-routable domains
// (RFC 2606/6761) only ever appear in testing, and no buyer attaches server
// code to a quote — but the executable check is deliberately confined to an
// attachment/artwork LINE, because a forwarded old-site body can legitimately
// carry ".php" inside a Page URL.
const RESERVED_EMAIL_DOMAIN_RE = /@[A-Za-z0-9.-]*\.(?:local|test|invalid|example)\b|@localhost\b|@example\.(?:com|net|org)\b/i
const EXPLOIT_ATTACHMENT_RE = /^.*\b(?:attachment|attached|artwork|file)\b.*\.(?:php\d?|phtml|phar|asp|aspx|jsp|cgi|exe|bat)\b/im

// Everything else that is not a customer (owner, 2026-10-22: "koi bhi
// manufacturing, guest posting ya spam lead ZeeOps mein nahi aani chahiye").
// Built from the 45 records cleaned out of October by hand: freight brokers,
// China factories and DDP shippers on WhatsApp, review-site and search-index
// scams, "send me updates" form spam, product-review submissions, ingredient
// sellers and freelance designers pitching.
const NOT_A_CUSTOMER_RE = new RegExp([
  String.raw`send me (the )?(news|updates) (by|via) email|i built a (desktop |free |small )?tool|check the quality of (my|our) (brand|products?)`,
  String.raw`truck(load)? capacity|\bOTR and drayage|drayage trucking|are you moving any freight|competitive (freight )?quote for your (load|shipment)|reliable carriers|\bfreight (broker|forwarding|services)\b`,
  String.raw`\bDDP shipping\b|shipping from china to the usa|customs clearance procedures`,
  String.raw`left a \d-star review|review(s)? (platform|site) where consumers|\bwillro\b`,
  String.raw`submit [a-z0-9.-]+\.[a-z]{2,} in google'?s search index|google'?s search index to be visible|search[- ]index (submission|registration)`,
  String.raw`please send me updates about|send me (company news|email updates)|i look forward to updates`,
  String.raw`\bproduct id:\s*\d+\s*rating:\s*name:|\brating:\s*name:.*\breview:`,
  String.raw`(peptides?|sarms) (and|&) (sarms|peptides?) over \d+ years|high quality peptides and sarms`,
  String.raw`china[- ]based (source )?factory|source factory specializ|leading packing co|we supply disposable tableware|potential cooperation with|dear purchasing manager`,
  String.raw`bulk supply as well as private[- ]label|sourcing essential oils`,
  String.raw`manual vector tracing|logo recreation|i'?m a graphic designer specializ`,
  String.raw`in google'?s search index|\bindexhelper\.|^email:\s*domains@search-`,
  String.raw`visual case[- ]study series|can i show you a few ideas in`,
  String.raw`targeted visitors coming to your site|we launch campaigns in less than`,
  String.raw`share your pitch deck|explore business opportunities for your company`,
  String.raw`trucking capacity|\bFTL,? LTL\b|any shipments coming up|shipments that need (transportation|truck coverage)`,
  String.raw`editorially reviewed articles|articles include links back to your site|free visibility check`,
  String.raw`\(OEM/ODM\)|\bOEM/ODM\b`,
  String.raw`looks after systems, feel free to pass this on|software that works for the people using it`,
  String.raw`meet shoppers where they.?re\s+buying|join tiktok shop|\bm\.tiktok\.shop/`,
  String.raw`site options with established audiences|relevant content placements|share the current rates and placement`,
  // Owner, 2026-10-27: China factories / sourcing pitches and review-removal
  // offers are deleted, never leads (weikeqi, Winstar, Estelle Liu, Sterling).
  // Each pattern needs the factory to be OURS-to-be ("we are … factory in
  // China", "your sourcing dept") so a customer who mentions their own
  // supplier still gets through.
  String.raw`\bwe(?:'re| are) (?:a |an |the )?(?:leading |professional |direct |reliable |experienced )?(?:(?!\b(?:our|my)\b)[a-z &/,-]){0,60}(?:factory|manufacturer|supplier)\b(?:(?!\b(?:our|my)\b)[a-z0-9 &/,-]){0,60}\bin china\b|\bdirect factory in china\b|\bfactory in china\b[^.\n]{0,80}\b(?:sourcing|supplier|catalog(?:ue)?|samples?)\b`,
  String.raw`\byour sourcing (?:dept|department|team)\b|right person for supplier partnerships|supplier partnership|paid member (?:in|of|on) alibaba|\.en\.alibaba\.com\b`,
  String.raw`negative reviews? (?:removed|removal)|(?:remove|removing|delete|deleting|get rid of) (?:your |the |those |all )?(?:negative|bad|1[- ]star|one[- ]star) reviews|reviews? removed from your (?:trustpilot|google|yelp)`,
  // Owner, 2026-10-28 (audit of October's billable leads): SEO ranking offers,
  // paid link insertions, freelance writers, casino link spam, TikTok Shop
  // codes and supplier "who handles purchasing" pitches.
  // The form's own honeypot fired ("Spam check: hidden field filled") — no
  // person fills a field they cannot see — plus blog-comment spam (owner, 2026-10-29).
  String.raw`^\s*(?:\[[^\]]*\]\s*)?spam check:[^\n]*hidden field (?:was )?filled`,
  // Newer sites (the ZeeDesk ones, e.g. thecbdpackaging.com) label it as a
  // "Possible spam:" line further down the body instead (owner, 2026-12-07:
  // b.ri.ggses.man.d.tt.1986 bot got through twice in one minute).
  String.raw`^\s*possible spam:[^\n]*hidden field (?:was )?filled`,
  String.raw`enjoying the (?:template|theme)|perfect balance.{0,40}user friendliness|exceptional blog|\bthe blog loads\b|\bporno\b`,
  String.raw`competitors outrank you|outrank (?:your )?competitors|competitors' google ranking|let.?s outrank`,
  String.raw`\blink insertions?\b|contextual link added to an existing article|i pay the publisher`,
  String.raw`any use for a freelance writer|i'?m a freelance (?:writer|content writer)`,
  String.raw`\b(?:kazino|casino|betting|totalizators?)\b[^\n]{0,40}https?://`,
  String.raw`enter this code in tiktok shop|to verify your account, enter this code`,
  String.raw`right person for new product sourcing|share the purchasing contact`,
  // 1 Dec 2026 (team: "a very high influx of manufacturers in the leads"): 66
  // records the team had to mark Manufacturer by hand since 10 Nov, none of
  // which the patterns above caught. Suppliers introducing themselves (the
  // place names are where they write from, never where a customer is), link
  // and publisher sellers, products advertised through our own quote forms,
  // SEO and ads cold pitches, buy-out approaches, and Trustpilot's own mail.
  String.raw`thanks for using trustpilot|trustpilot\.com/evaluate-link`,
  String.raw`\bDA\s*\d{2}\s*\|\s*DR\s*\d{2}|websites from our (?:current )?inventory|collaborating on contextual links|quality publishers to partner with|contextual mentions and their pricing|secure similar placements|external partners for similar placements|databases of publishers|brand mentions on trusted sites`,
  // Pitches that need TWO signals live in pitchWithOffer() below: describing
  // yourself as a manufacturer, or mentioning a new product, is something
  // customers do too (reviewer, 2 Dec 2026: "we are a skincare brand and our
  // manufacturer is based in China"). Only the one-signal giveaways stay here.
  String.raw`\bpaid for your invoice number \d+`,
  String.raw`up to \d{2}% off \+ |shop now\s*(?:→|->)|discounts of up to \d{2}%|\bbundlepalace\b|\bpromocode\b`,
  String.raw`keyword-based advertising system|listed on top of search results|pulled your site up in ahrefs|sorry for using your contact form|add \d+ to \d+ new clients per quarter|vet chinese manufacturers`,
  String.raw`\bm&a advisory firm|considered a sale, could we talk|conversation we could have about backing you`,
  String.raw`reply "?unsubscribe"? if not interested|try (it )?free for \d+ days|no credit card\.? no commitment|\bfor woocommerce (retailers|merchants|stores)|amplify your product discovery|\bcatalogpilot\b`,
].join('|'), 'im')

// A seller describing ITSELF and, in the same message, OFFERING to supply us.
// Either half alone is ordinary customer talk ("we are a peptide brand and our
// factory is in Hangzhou", "we are looking for an OEM manufacturing partner"),
// so both are required. Never-drop-a-lead: when unsure, it is a lead.
const SELF_SELLER_RE = /\b(?:we are|we['’]re|i am|i['’]m|i represent|this is|greetings from|we have|as an?|i run|i work for)\b[\s\S]{0,160}?\b(?:manufacturers?|factory|factories|suppliers?|producers?|exporters?|sourcing (?:partner|agent|company)|production bases?)\b|\bwe manufacture\b|\bour (?:own )?(?:factory|production facility|manufacturing unit)\b|\bwe make [^.\n]{0,60}\bin[- ]house\b|\bself[- ]manufactured\b/i
const OFFER_TO_US_RE = /\bwe can (?:supply|produce|manufacture|make|offer|provide)\b[^.\n]{0,40}\b(?:for you|to you|for your|your (?:brand|company|business|store|shop))\b|\bbecom(?:e|ing) your\b|\byour (?:reliable|trusted|long[- ]term|oem|one[- ]stop|preferred|dependable|new)\s+(?:(?:oem|manufacturing|supply|sourcing|packaging)\s+)?(?:partner|supplier|vendor|manufacturer)\b|\b(?:seeking|seek|explore|establish)\s+(?:a\s+)?(?:business\s+)?(?:cooperation|partnership)\b|\bcooperat(?:e|ion) with (?:you|your)\b|\b(?:for|to) (?:dealers|brands|companies|businesses|clubs|retailers|shops) like (?:yours|you)\b|\bneeds of your (?:company|business|brand)\b|\b(?:attached|please find|sharing|share) (?:our|the) (?:catalog(?:ue)?|brochure|price list|company profile)\b|\bour (?:one[- ]stop )?services? includes?\b|\bwe work (?:closely )?with (?:oem|private[- ]label|brands)\b|\bhappy to (?:send|share) (?:you )?(?:our )?(?:catalog(?:ue)?|price list|samples)\b|\b(?:present|presenting) (?:a|our) (?:special )?(?:export )?offer\b|\bspecial export offer\b|\bcooperations? on\b|\b(?:works|factory)[- ]direct pricing\b|\bif you(?: are|['’]re)? (?:interested|in need)\b[^.\n]{0,60}\b(?:contact|reach|let me know|reply)\b/i
// A product advertised through our own quote form: an announcement AND a push.
const ADVERT_OPEN_RE = /\blet you know about our new\b|\bintroducing our new\b|\bcheck out our new\b|\bwe(?:'ve| have) just (?:launched|released)\b|\bjust released\b/i
const ADVERT_PUSH_RE = /\bshop now\b|\border now\b|\bbuy now\b|\b\d{2}% off\b|\bfree shipping\b|\blifetime warranty\b|\blimited[- ]time\b|\bwould love it\b|\bcheck (?:it|them) out\b/i
// A final chaser from a content / link seller, and a domain offered for sale.
const LAST_CHASER_RE = /\bthis is my last email\b/i
const CHASER_TOPIC_RE = /\bcontent or pr\b|\bguest posts?\b|\bbacklinks?\b|\blink building\b|\bseo\b|\bthe list\b/i
const DOMAIN_SALE_RE = /\bi own [a-z0-9-]+\.(?:com|net|io|co|org)\b[^\n]{0,160}\b(?:for sale|acquire|make (?:me )?an offer|selling it|it['’]?s available)\b/i

function pitchWithOffer(text: string): string | null {
  if (SELF_SELLER_RE.test(text) && OFFER_TO_US_RE.test(text)) return 'supplier offering to supply us'
  if (ADVERT_OPEN_RE.test(text) && ADVERT_PUSH_RE.test(text)) return 'product advert through the form'
  if (LAST_CHASER_RE.test(text) && CHASER_TOPIC_RE.test(text)) return 'content / link seller chaser'
  if (DOMAIN_SALE_RE.test(text)) return 'domain for sale'
  return null
}

export function notACustomerReason(bodyText: string): string | null {
  const t = String(bodyText || '')
  const m = NOT_A_CUSTOMER_RE.exec(t)
  if (m) return `not a customer: "${m[0].slice(0, 60)}"`
  const p = pitchWithOffer(t)
  return p ? `not a customer: ${p}` : null
}

export function isLikelySpamQuote(bodyText: string, phone?: string | null): boolean {
  const cleanPhone = phone?.trim()
  if (isOwnNumber(cleanPhone)) return true
  const digits = (cleanPhone ?? '').replace(/\D/g, '')
  if (cleanPhone && (BOT_PHONE_RE.test(cleanPhone) || TEST_PHONE_RE.test(digits))) return true
  if (FORM_BOT_TEMPLATE_RE.test(bodyText)) return true
  if (RESERVED_EMAIL_DOMAIN_RE.test(bodyText) || EXPLOIT_ATTACHMENT_RE.test(bodyText)) return true
  return SPAM_SIGNATURE_RE.test(bodyText) || SELLER_PITCH_RE.test(bodyText)
    || MARKETING_PITCH_RE.test(bodyText) || SUPPLIER_PITCH_RE.test(bodyText)
    || NOT_A_CUSTOMER_RE.test(bodyText) || !!pitchWithOffer(String(bodyText || ''))
}

// Strip the QUOTE_TAG, any forwarded-message header block, and the
// auto-appended "---" footer (Date/Time/Page URL/User Agent/etc.) — what's
// left is only what the visitor actually typed, used to recognize the same
// submission arriving twice (e.g. once directly, once as a forward days or
// weeks later) regardless of how far apart in time they land.
const HEADER_LINE_RE = /^(From|To|Cc|Bcc|Date|Subject|Sent):/i
const FWD_MARKER_RE = /^-+\s*Forwarded message\s*-+$/i

// The same form arrives twice in two shapes. Submitted straight to us, the
// mail's SUBJECT is repeated as the first line of the body ("[Contact Form]
// Nash Crawley"). Forwarded by hand, that same text is a "Subject:" header and
// gets stripped a few lines above. The two therefore differed at character
// zero and neither was a prefix of the other, so the duplicate check missed
// them completely — Nash Crawley ended up as three leads and Max D as two.
const SUBJECT_ECHO_RE = /^\[[^\]]{2,40}\]/

export function normalizeQuoteBody(raw: string): string {
  const body = stripQuoteTag(raw)
  const out: string[] = []
  for (const rawLine of body.split('\n')) {
    const line = rawLine.trim()
    if (line === '---') break
    if (!line || HEADER_LINE_RE.test(line) || FWD_MARKER_RE.test(line)) continue
    // Only the FIRST content line can be the echoed subject; a bracketed line
    // further down is part of what the customer wrote.
    if (out.length === 0 && SUBJECT_ECHO_RE.test(line)) continue
    out.push(line.toLowerCase())
  }
  return out.join(' ')
}

// Two normalized bodies are the same submission when one is a prefix of the
// other. An exact === comparison misses the commonest real case: the Apps
// Script caps `message` at 2000 characters, and a forwarded copy spends part of
// that budget on its From/Date/Subject/To block, so the forward's actual
// content gets truncated EARLIER than the original's. Stripping the headers
// afterwards leaves two strings that agree perfectly and then simply stop at
// different points (seen live: 1999 vs 1822 characters, identical throughout).
//
// The length floor keeps this from collapsing genuinely different short
// enquiries — "hi, need a quote" is a plausible prefix of half the inbox.
const MIN_PREFIX_MATCH = 120

export function isSameQuoteBody(a: string, b: string): boolean {
  if (!a || !b) return false
  if (a === b) return true
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a]
  if (shorter.length < MIN_PREFIX_MATCH) return false
  // A prefix match catches a copy with something appended (a footer, a later
  // reply). An ENDS-with match catches the mirror image — a copy with a line
  // removed from the FRONT, which is exactly what stripping a forwarded
  // header does. Both sides still have to clear MIN_PREFIX_MATCH, so a short
  // coincidence cannot merge two real enquiries.
  return longer.startsWith(shorter) || longer.endsWith(shorter)
}

export function quoteSessionId(leadId: string): string {
  return `quote-${leadId}`
}

export function isQuoteSessionId(sessionId: string | null | undefined): boolean {
  return !!sessionId && sessionId.startsWith('quote-')
}


// The customer's own name from a form body — "Full Name Kaija" / "Name: Kaija".
// The sports intake script took the mail's first line (the SITE's name) as the
// lead name, so records read "The Volleyball Uniforms" where "Kaija" belonged.
/**
 * A "name" the intake parser pulled off the wrong line. Forwarded customer
 * emails carry no "Name:" label, so the positional fallback took whatever
 * line came first — "Regards,", "currently pricing.", "*   500 pcs",
 * "receive this email." (53 of 448 packaging leads in the 30 days to
 * 2026-10-15). The bot greets by this, so it has to be caught here.
 */
export function isGarbageName(name: string | null | undefined): boolean {
  const n = (name ?? '').trim()
  if (!n) return false
  if (n.length > 40) return true
  if (/[.,:;!?*]$/.test(n) || /^[*\-\[#>]/.test(n)) return true
  if (/\b(regards|email|pricing|thank|hello|hi|please|quote|order|unsubscribe|forward|message|reply|moment|transportation|canada|looking|minimum)\b/i.test(n)) return true
  if (/\d{3}/.test(n) || !/[a-z]/i.test(n)) return true
  return false
}

/**
 * A form mail whose text part runs each label straight into its value:
 * "NameTom", "Emailtommy@gmail.com", "Phone—". The intake script's address
 * pattern then reads the label as part of the address ("Emailtommy@gmail.com"),
 * every reply to that lead bounces as "address not found", and the name falls
 * back to the mail's heading ("MOCKUP REQUEST") and the phone is lost. Seen on thebaseballjerseys.com's
 * Design Your Jersey and Quick forms: 8 leads between 2026-09-20 and
 * 2026-11-16, 3 of them real customers the team gave up on.
 *
 * Returns the fields as the customer typed them, or null when the body is not
 * in that glued shape (so an address that genuinely starts with "email" is
 * left alone).
 */
export function gluedFormFields(body: string, email: string): { email: string; name: string | null; phone: string | null } | null {
  const text = String(body || '')
  const m = text.match(/^[ \t]*E-?mail([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})[ \t]*$/m)
  if (!m) return null
  const typed = m[1]
  const got = String(email || '').trim().toLowerCase()
  if (got && got !== `email${typed}`.toLowerCase() && got !== `e-mail${typed}`.toLowerCase() && got !== typed.toLowerCase()) return null
  const n = text.match(/^[ \t]*(?:Full )?Name(?!s\b)([^\n:]{2,60})$/m)?.[1]?.trim() ?? ''
  const name = n && !/^[—–-]+$/.test(n) && !/@/.test(n) && !isGarbageName(n) ? n : null
  // The phone is glued the same way ("Phone6196093132") and was dropped.
  const phone = text.match(/^[ \t]*Phone[ \t]*([+\d][\d\s().-]{6,})$/m)?.[1]?.trim() ?? null
  return { email: typed, name, phone }
}

/** The sender named in a forwarded mail's own "From: Jane Doe <jane@x.com>" line. */
export function nameFromForwardHeader(body: string): string | null {
  const m = String(body || '').match(/^\s*>?\s*From:\s*"?([^"<\n]{2,60}?)"?\s*(?:\||<)/im)
  const v = m?.[1]?.trim().replace(/\s*\|.*$/, '') ?? ''
  if (!v || /@/.test(v) || isGarbageName(v)) return null
  return v
}

/** Machine mail that is never a lead: DMARC aggregate reports, ticket-system auto-replies. */
/**
 * A test submission — ours or a security audit's — not a customer. On
 * 15 Oct 2026 nine "[Security test] escape probe" forms (name "<b>x</b>",
 * email a@b.com / probe-a@example.com, phone 0000000000) sat in the pipeline
 * as New leads scored 3/5 and 4/5: example.com is reserved but the regex only
 * knew ".example" as a TLD, and nothing looked at the name or the phone.
 * Returns what gave it away, or null.
 */
export function isTestSubmission(name: string | null | undefined, email: string | null | undefined, phone: string | null | undefined, body: string): string | null {
  const n = (name ?? '').trim(), e = (email ?? '').trim().toLowerCase()
  // A form filled in from one of our own addresses — an owner's Gmail or any
  // address at our own sites — is always us testing (owner, 2026-11-05: "test
  // lead CRM men na aea kare", the sports team said the same).
  if (e && (OWNER_INBOX.test(e) || isOurAddress(e))) return `our own test (${e})`
  // Addresses that cannot exist (sample@email.tst): twelve widget test chats
  // were counted as November 2026 chat leads.
  if (e && /\.(?:tst|test|invalid|example|local)$|@example\.(?:com|net|org)$/i.test(e)) return `test address (${e})`
  if (/\[security test\]|security hardening probe|\bescape probe\b|\brelay probe\b|\bautoreply probe\b/i.test(body)) return 'security test probe'
  // Our own tests (owner, 2026-10-23: "claude test etc wali remove karo").
  // Launch/QA forms on new sites (2026-10-26 backfill: "TEST ux", "TEST smtp",
  // "QA Test", "Audit Test", "Live Test (Claude)", SMTP test sends).
  // "[TEST] November audit" (another session's form audit, 2 Nov 2026).
  if (/^\s*\[?\s*(test|qa)\b/i.test(n) || /\b(audit|live|qa|smtp|launch) test\b/i.test(n)) return 'our own test'
  if (/\bSMTP test\b|\bTest send from info@|\bTEST - ignore\b|\bTEST (ux|smtp|launch|audit|short|build|rail|diff|concept)/.test(body)) return 'our own test'
  if (/\bclaude[- ]?test\b|\bTEST LEAD\b|\bsmoke test\b|\bmigration test\b|\bfinal live test\b|please ignore \(|\(mail config check\)|\(redesign check\)/i.test(`${n}\n${body}`)) return 'our own test'
  // The daily form monitor's Mon/Thu real submits (name "Form Monitor") test the
  // site's mail, not ZeeOps (owner, 2026-10-29: "form monitor bh hata").
  if (/^form monitor$/i.test(n) || /\bForm Monitor\b/.test(body)) return 'our own test'
  if (/<\/?[a-z][^>]*>/i.test(n)) return 'HTML tag in the name'
  // A form bot fills the name with a random run of mixed-case letters
  // ("pHuTCiXAwgCucEpS", delipapers, Nov 2026): no person's name is 14+
  // letters with no space and four or more capitals inside it.
  if (/^[A-Za-z]{14,}$/.test(n) && (n.slice(1).match(/[A-Z]/g) ?? []).length >= 4) return 'random-letter name (form bot)'
  if (/@example\.(com|net|org)$|@[a-z0-9.-]*\.(local|test|invalid|example)$|@localhost$/i.test(e) || /^[a-z]@[a-z]\.(com|net|org)$/i.test(e)) return `test address ${e}`
  const digits = (phone ?? '').replace(/\D/g, '')
  // A filler phone (0000000, 1111111111) on its own is not a test: real
  // customers skip the field that way (Tucker's paper tubes, Zaccary's ice-cube
  // grid, a nonprofit's shoeboxes — all real, 2026-10-23 audit). Only with no
  // usable email as well is it a test.
  if (digits.length >= 7 && /^(\d)\1+$/.test(digits) && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e)) return `test phone ${phone}`
  return null
}

export function isMachineMail(email: string, body: string): string | null {
  if (/^(?:[^@]*[._+-])?dmarc(?:[._+-][^@]*)?@|@(?:[^@]*\.)?dmarc|mailer-daemon|postmaster@/i.test(email) || /DMARC (aggregate )?report|aggregate DMARC report|This domain has a DMARC record|^\s*Report[- ]Domain\s*:[^\n]*Submitter\s*:/im.test(body.slice(0, 1500))) return 'DMARC report'
  if (/##-\s*Please type your reply above this line\s*-##/i.test(body)) return 'ticket-system auto-reply'
  // OUR order confirmation to a customer ("Hi X, Thank you for your order
  // TPC-261023-CKYN … What happens next"), copied into the intake mailbox. The
  // order itself reaches ZeeOps through the checkout notification.
  // OUR acknowledgement to a customer ("Hi X, thanks for writing to us. A real
  // person reads every request…") copied into the intake mailbox.
  // Only the customer's own lines count: a REPLY quotes our acknowledgement
  // underneath, and that must not make the reply look like ours (Lone
  // Sorensen, 2026-10-26: "only 4 boxes, can that be done?" was dropped).
  const own = body.split(/\n\s*On .{4,160}wrote:\s*\n|\n-{2,}\s*Original Message/i)[0].split('\n').filter((l) => !/^\s*>/.test(l)).join('\n')
  if (/\bA (real )?person (on our team )?reads every (request|message|enquiry)/i.test(own)) return 'our own auto-reply'
  if (/Thank you for your order [A-Z]{2,6}-\d{6}-[A-Z0-9]{3,6}\b/.test(body) && /What happens next/i.test(body)) return 'our own order confirmation'
  return null
}

/** The same test on a mailbox message's headers, before anything is parsed or
 *  posted: a DMARC report is not a lead whichever site's domain it names. */
export function isMachineMessage(from: string, subject: string, body: string): string | null {
  const addr = String(from || '').toLowerCase()
  if (/^(?:[^@]*[._+-])?dmarc(?:[._+-][^@]*)?@|@(?:[^@]*\.)?dmarc|mailer-daemon|postmaster@/.test(addr)) return 'DMARC report'
  if (/report[- ]domain\s*:[^\n]*submitter\s*:|\bDMARC\b/i.test(String(subject || ''))) return 'DMARC report'
  return isMachineMail('', String(body || ''))
}

export function customerNameFromBody(body: string): string | null {
  const m = String(body || '').match(/^\s*(?:Full\s+)?Name:?\s+(.+?)\s*$/im)
  const v = m?.[1]?.trim() ?? ''
  if (!v || v.length > 80 || /@/.test(v)) return null
  return v
}
