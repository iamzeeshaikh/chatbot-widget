// Gmail-started leads (packaging + ZeeDesk, ported from WizPack 21 Dec 2026;
// owner decision 2026-12-23). The pure half; the I/O is lib/convolead.ts and the
// cron /api/crm/convo-leads. `npm run test:convolead`.
//
// WHY: the email sweep follows mail only for customers who already have a lead.
// A customer who writes straight to an agent's own address (a card handed out,
// an old thread, a forwarded contact) and whom the agent answers from Gmail
// never reaches the dashboard: the conversation lives in Gmail only.
//
// Once each morning, at the quiet hour, each packaging / ZeeDesk agent's last
// few days of mail are listed (ids, then headers; lib/gmail.ts convoLead*), and a
// customer who STARTED a thread with the agent, whom the agent has answered and
// who has no lead anywhere in the workspace gets one lead, owned by that agent,
// visible in their Leads and Inbox, and never counted in Billing.
//
// The address rules are WizPack's (its 3-month Gmail import), without any
// person's address in them: system / no-reply senders, couriers and print
// vendors, suppliers' domains, newsletters and bulk mail, pitches; plus ZeeOps'
// own: every member's address and company domain, our sites' domains, and
// anybody already on a lead, marked not-a-lead or dropped as spam.

import { QUOTE_TAG } from './quoteintake'

/** First words of such a lead's message, after the quote tag. */
export const CONVO_LEAD_LABEL = 'Started in Gmail'
export const CONVO_LEAD_PREFIX = `${QUOTE_TAG}${CONVO_LEAD_LABEL}: `
/** A PostgREST ilike pattern for these leads (no brackets or parentheses in it). */
export const CONVO_LEAD_LIKE = `%${CONVO_LEAD_LABEL}: %`
/** Author of the notes the job writes. */
export const CONVO_ACTOR = 'zeeops-gmail-started'
/** The run ledger (cursor, counts), reserved site. */
export const CONVO_RUN_ROLE = 'crm_convo_lead_run'
export const CONVO_RUN_SESSION = 'zeeops-convo-leads'

/** Per run and per mailbox: the narrow read's limits. */
export const CONVO_DAYS = 3
export const HEADER_CAP_PER_MAILBOX = 120
export const THREAD_CAP_PER_MAILBOX = 15
export const MAX_LEADS_PER_RUN = 20
export const MAX_MSGS_PER_LEAD = 60

export function isConvoLead(message: string | null | undefined): boolean {
  return typeof message === 'string' && message.startsWith(CONVO_LEAD_PREFIX)
}

/** What the PostgREST `ilike` in Billing does with CONVO_LEAD_LIKE (case-insensitive, % = anything). */
export function matchesConvoLike(message: string | null | undefined): boolean {
  const re = new RegExp(`^${CONVO_LEAD_LIKE.split('%').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 'is')
  return re.test(String(message ?? ''))
}

// ---------- the address rules (WizPack's import, 20 Dec 2026) ----------
export const SYSTEM_LOCAL = /(^|[._+-])(no-?reply|do-?not-?reply|donotreply|mailer-daemon|postmaster|bounces?|notifications?|notify|alerts?|automated|auto-?confirm|calendar|invitations?|billing-noreply|news(letter)?|marketing|digest|updates?|unsubscribe|support-noreply|receipts?|tracking|security|verify|verification|survey)([._+-]|$)|^(mailer-daemon|postmaster|noreply|no-reply|bounce)/i
export const SYSTEM_DOM = /(^|\.)(google\.com|accounts\.google\.com|youtube\.com|facebookmail\.com|facebook\.com|meta\.com|linkedin\.com|twitter\.com|x\.com|instagram\.com|microsoft\.com|office\.com|apple\.com|amazon\.com|amazonses\.com|paypal\.com|paypal\.co\.uk|stripe\.com|wise\.com|payoneer\.com|hubspot\.com|hubspotemail\.net|mailchimp\.com|mcsv\.net|sendgrid\.net|mailgun\.org|zendesk\.com|livechatinc\.com|livechat\.com|tidio\.co|intercom\.io|slack\.com|zoom\.us|canva\.com|godaddy\.com|namecheap\.com|cloudflare\.com|vercel\.com|github\.com|supabase\.(io|com)|twilio\.com|semrush\.com|ahrefs\.com|trustpilot\.com|wordpress\.com|wix\.com|shopify\.com|squarespace\.com|calendly\.com|docusign\.net|dropbox\.com|wetransfer\.com|grammarly\.com|upwork\.com|fiverr\.com|indeed\.com|glassdoor\.com|quora\.com|medium\.com|pinterest\.com|tiktok\.com|bing\.com|yelp\.com|clutch\.co|alibaba-inc\.com|alibaba\.com|aliexpress\.com|1688\.com|made-in-china\.com|globalsources\.com|ringcentral\.com|vonage\.com|openphone\.com|dialpad\.com|aircall\.io|whatsapp\.com|gstatic\.com|zohomail\.com|zoho\.com|freshdesk\.com|monday\.com|asana\.com|trello\.com|atlassian\.net|notion\.so|figma\.com|adobe\.com)$/i
export const COURIER_DOM = /(^|\.)(dhl\.(com|de|co\.uk)|fedex\.com|ups\.com|usps\.(com|gov)|royalmail\.(com|co\.uk)|parcelforce\.(com|co\.uk)|dpd\.(co\.uk|com)|dpdlocal\.co\.uk|tnt\.com|aramex\.com|canadapost\.ca|auspost\.com\.au|startrack\.com\.au|purolator\.com|shipstation\.com|easyship\.com|shippo\.com|freightos\.com|flexport\.com|evri\.com|hermes-europe\.co\.uk|yodel\.co\.uk|sendle\.com|shipbob\.com|stamps\.com|pirateship\.com|tcsexpress\.com|leopardscourier\.com|sfexpress\.com|cainiao\.com|4px\.com|yunexpress\.com|parcelmonkey\.co\.uk|interparcel\.com|uline\.com|uline\.ca|vistaprint\.com|printful\.com|packlane\.com|stickermule\.com|moo\.com|gotprint\.com|48hourprint\.com|psprint\.com|uprinting\.com|printingforless\.com|smartpress\.com|4over\.com|lumi\.com|noissue\.co|ecoenclose\.com|arkapackaging\.com)$/i
export const SUPPLIER_DOM = /(\.cn$|\.com\.cn$|\.hk$|\.com\.hk$|^(163|126|qq|foxmail|sina|sohu|aliyun|139|yeah|tom|21cn)\.(com|net|cn)$)/i
export const PITCH_SUBJ = /guest ?post|backlink|link ?build|link insertion|sponsored (post|article)|\bseo\b|search engine|rank(ing)? (on|in|your)|first page of google|website (design|redesign|development|audit|traffic)|web ?design|app development|lead generation|leads? for your|grow your (business|sales)|more (customers|sales|traffic)|digital marketing|social media (marketing|management)|google (ads|reviews|my business|business profile)|virtual assistant|bookkeeping|outsourc|offshore|partnership (opportunity|proposal)|collaboration (opportunity|request|proposal)|write for (you|your)|content writ|article (submission|placement)|domain (for sale|name)|press release|podcast|influencer|investment opportunity|business loan|funding|merchant (services|cash)|credit card processing|supplier of|manufacturer of|factory (direct|price)|we are (a )?(leading )?(manufacturer|factory|supplier)|\boem\b|\bodm\b|sourcing agent|catalog(ue)? 20\d\d|price list 20\d\d|exhibition|trade show|expo 20\d\d|canton fair/i
export const OOO_SUBJ = /^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|away from (the )?office|undeliverable|delivery status notification|mail delivery (failed|subsystem)|returned mail|read:|not read:|accepted:|declined:|tentative:|invitation:|updated invitation|new event:|reminder:|canceled event|cancelled event)/i
/** Our own link-building outreach, whatever the reply. */
export const SEO_OUT = /paid contribution|guest ?post|sponsored (post|article)|link insertion|backlink|write for us|link exchange/i
export const FREEMAIL = new Set(['gmail.com', 'yahoo.com', 'hotmail.com', 'outlook.com', 'icloud.com', 'aol.com', 'live.com', 'msn.com', 'me.com', 'ymail.com', 'hotmail.co.uk', 'yahoo.co.uk', 'googlemail.com', 'protonmail.com', 'proton.me', 'mail.com', 'gmx.com', 'comcast.net', 'btinternet.com', 'att.net', 'verizon.net', 'sky.com', 'bigpond.com', 'live.co.uk', 'outlook.co.uk', 'mac.com', 'zoho.com', 'yahoo.ca', 'hotmail.ca', 'rogers.com', 'shaw.ca', 'optusnet.com.au', 'icloud.co.uk', 'aim.com', 'sbcglobal.net', 'cox.net', 'charter.net'])

const EMAIL_RE = /[A-Za-z0-9._%+'-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g
/** Every address in a header value, lower-case, in order, no repeats. */
export function addrsIn(s: string | null | undefined): string[] {
  return [...new Set((String(s ?? '').match(EMAIL_RE) ?? []).map((a) => a.toLowerCase().replace(/\.+$/, '')))]
}
/** The address of a From header ("Name <a@b>" or "a@b"), lower-case, or ''. */
export function addrOf(s: string | null | undefined): string {
  const m = /<([^>]+)>/.exec(String(s ?? ''))
  return (addrsIn(m ? m[1] : s)[0] ?? '')
}
/** The display name of a From header, or ''. */
export function nameOf(s: string | null | undefined): string {
  const m = /^\s*"?([^"<]*?)"?\s*</.exec(String(s ?? ''))
  const n = m ? m[1].trim() : ''
  return n.includes('@') ? '' : n
}
export const domainOf = (a: string) => (a.split('@')[1] ?? '').toLowerCase()

/** Headers of one received message, as the narrow read returns them (lower-case names). */
export interface HeaderMsg { id: string; threadId: string; at: string; labelIds: string[]; headers: Record<string, string> }

/** Mail written by a machine or sent to a list: never the customer writing. */
export function isBulkOrAuto(h: Record<string, string>): boolean {
  if (h['list-unsubscribe'] || h['list-id']) return true
  if (/\b(bulk|list|junk|auto_reply)\b/i.test(h['precedence'] ?? '')) return true
  const auto = (h['auto-submitted'] ?? '').trim().toLowerCase()
  if (auto && auto !== 'no') return true
  if (h['x-autoreply'] || /\b(oof|autoreply|all)\b/i.test(h['x-auto-response-suppress'] ?? '')) return true
  if (/text\/calendar|multipart\/report/i.test(h['content-type'] ?? '')) return true
  return OOO_SUBJ.test((h['subject'] ?? '').trim())
}

export type ExcludeReason =
  | 'colleague_or_own' | 'system_or_notification' | 'courier_or_print_vendor' | 'supplier_domain'
  | 'newsletter_or_bulk' | 'pitch_subject' | 'known_vendor'

/** The facts the address rules need, gathered once per run. */
export interface Directory {
  /** Every member address, any workspace, and every connected mailbox. */
  colleagues: ReadonlySet<string>
  /** Our sites' domains, our company domains, and every non-freemail domain a member writes from. */
  ownDomains: ReadonlySet<string>
  /** Addresses dropped as spam / vendor by the intake (lib/intakedrop.ts). */
  vendors: ReadonlySet<string>
}

export function isOwnAddress(a: string, dir: Directory): boolean {
  const e = a.trim().toLowerCase()
  if (!e.includes('@')) return true
  if (dir.colleagues.has(e)) return true
  const d = domainOf(e)
  for (const o of dir.ownDomains) if (d === o || d.endsWith(`.${o}`)) return true
  return false
}

/** Why this sender of a received message is not a customer, or null. */
export function excludeSender(a: string, h: Record<string, string>, dir: Directory): ExcludeReason | null {
  if (isOwnAddress(a, dir)) return 'colleague_or_own'
  const [loc, d] = a.split('@')
  if (SYSTEM_LOCAL.test(loc) || SYSTEM_DOM.test(d)) return 'system_or_notification'
  if (COURIER_DOM.test(d)) return 'courier_or_print_vendor'
  if (SUPPLIER_DOM.test(d)) return 'supplier_domain'
  if (dir.vendors.has(a)) return 'known_vendor'
  if (isBulkOrAuto(h)) return 'newsletter_or_bulk'
  if (PITCH_SUBJ.test(h['subject'] ?? '')) return 'pitch_subject'
  return null
}

/**
 * The sender of a received message: From, or the customer behind one of our
 * Google Group relays ("Name via ... all-sites inbox"), whose own address rides
 * in Reply-To. `isRelay` is lib/emailsweep.ts isGroupRelay.
 */
export function senderOf(h: Record<string, string>, isRelay: (a: string) => boolean): { email: string; name: string } {
  const from = addrOf(h['from'])
  const name = nameOf(h['from']).replace(/\s+via\s+.*$/i, '').trim()
  if (from && isRelay(from)) {
    const r = addrsIn(h['reply-to']).find((x) => !isRelay(x)) ?? ''
    return { email: r || from, name }
  }
  return { email: from, name }
}

/** One thread's candidate customer, from headers only. */
export interface Candidate { customer: string; name: string; threadId: string; firstInAt: string; subject: string; to: string }

export type HeaderSkip = ExcludeReason | 'not_two_way'

/**
 * From the received messages' headers of one mailbox: per thread the agent has
 * also written in (`sentThreads`), the first received message whose sender is
 * an outside, non-excluded address. Excluded senders are counted by reason.
 */
export function candidatesFromHeaders(
  msgs: HeaderMsg[], sentThreads: ReadonlySet<string>, dir: Directory, isRelay: (a: string) => boolean,
): { candidates: Candidate[]; excluded: Record<string, number> } {
  const excluded: Record<string, number> = {}
  const seenAddr = new Map<string, ExcludeReason>()
  const byThread = new Map<string, Candidate>()
  for (const m of [...msgs].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!sentThreads.has(m.threadId)) { excluded.not_two_way = (excluded.not_two_way ?? 0) + 1; continue }
    if (byThread.has(m.threadId)) continue
    const s = senderOf(m.headers, isRelay)
    if (!s.email) continue
    const why = excludeSender(s.email, m.headers, dir)
    if (why) {
      // One count per address, so a chatty newsletter is one, not fifty.
      if (!seenAddr.has(s.email)) { seenAddr.set(s.email, why); excluded[why] = (excluded[why] ?? 0) + 1 }
      continue
    }
    byThread.set(m.threadId, { customer: s.email, name: s.name, threadId: m.threadId, firstInAt: m.at, subject: m.headers['subject'] ?? '', to: `${m.headers['to'] ?? ''}, ${m.headers['cc'] ?? ''}` })
  }
  return { candidates: [...byThread.values()], excluded }
}

/** One message of a candidate thread, read in full. */
export interface ConvoMsg {
  gmailId: string; threadId: string; messageId: string; inReplyTo: string | null
  sent: boolean; from: string; fromName: string; to: string; cc: string; subject: string; at: string
  bulk: boolean; body: string; files: string[]
}

export type ThreadSkip = 'started_by_us' | 'no_reply_from_agent' | 'customer_not_in_thread' | 'our_seo_outreach' | 'not_live'

/**
 * The thread rules on the full read:
 *  - the customer started it (a thread WE began is outreach, a vendor or an
 *    order we chased; it never becomes a lead here);
 *  - the agent answered in it from this mailbox (a real conversation);
 *  - the newest message is inside the window;
 *  - only the customer's own messages and the agent's sends are kept.
 */
export function threadVerdict(thread: ConvoMsg[], customer: string, now: Date, days: number): { ok: true; msgs: ConvoMsg[] } | { ok: false; why: ThreadSkip } {
  const tm = [...thread].sort((a, b) => a.at.localeCompare(b.at))
  const first = tm[0]
  if (!first) return { ok: false, why: 'customer_not_in_thread' }
  if (first.sent) return { ok: false, why: SEO_OUT.test(first.subject) ? 'our_seo_outreach' : 'started_by_us' }
  if (addrOf(first.from) !== customer) return { ok: false, why: 'customer_not_in_thread' }
  const msgs = tm.filter((m) => m.sent || addrOf(m.from) === customer)
  if (!msgs.some((m) => m.sent)) return { ok: false, why: 'no_reply_from_agent' }
  const last = msgs.reduce((t, m) => Math.max(t, Date.parse(m.at) || 0), 0)
  if (!(last > 0 && now.getTime() - last <= days * 86_400_000)) return { ok: false, why: 'not_live' }
  return { ok: true, msgs }
}

/**
 * Which of our sites the conversation belongs to: the site address the
 * customer wrote to (To / Cc of their first message), else the agent's own
 * sends' From alias, else the agent mailbox's own domain. Only sites of the
 * agent's workspace count; null = no site, no lead.
 */
export function siteFor(o: { customerTo: string; agentFroms: string[]; mailbox: string; siteOfDomain: (d: string) => string | null; allowed: ReadonlySet<string> }): string | null {
  const pick = (addrs: string[]) => {
    for (const a of addrs) { const s = o.siteOfDomain(domainOf(a)); if (s && o.allowed.has(s)) return s }
    return null
  }
  return pick(addrsIn(o.customerTo)) ?? pick(o.agentFroms.map(addrOf)) ?? pick([o.mailbox])
}

/** The message of a lead the job makes. */
export function convoLeadMessage(o: { firstSubject: string; mailbox: string; messages: number; run: string; possibleSpam: boolean; firstBody: string }): string {
  const subj = (o.firstSubject || '(no subject)').replace(/\s+/g, ' ').trim().slice(0, 160)
  const body = o.firstBody.replace(/\r/g, '').trim().slice(0, 1500)
  return `${CONVO_LEAD_PREFIX}${subj}\n\n`
    + (o.possibleSpam ? '[Possible spam] ' : '')
    + `This customer emailed ${o.mailbox} directly and was answered from Gmail, with no lead here: ${o.messages} email${o.messages === 1 ? '' : 's'} so far. `
    + 'New mail from them now comes in here by itself. Not counted in Billing (not a new enquiry from a site).\n'
    + `Run: ${o.run}`
    + (body ? `\n\n${body}` : '')
}

/** The note on the lead. */
export function convoNote(o: { out: number; inn: number; mailbox: string; owner: string; spamWhy?: string; truncated?: number }): string {
  return `Made from a Gmail conversation: ${o.inn} email${o.inn === 1 ? '' : 's'} from the customer and ${o.out} answered from Gmail (${o.mailbox}). `
    + `Assigned to ${o.owner}: they are emailing this customer. Not counted in Billing. Files stay in Gmail.`
    + (o.truncated ? ` The ${o.truncated} oldest emails were left in Gmail.` : '')
    + (o.spamWhy ? ` [Possible spam] ${o.spamWhy}` : '')
}

/**
 * How each customer email is filed: read when a send of ours came after it
 * (answered from Gmail); otherwise unread: the customer is waiting, and the
 * agent sees it in the Inbox.
 */
export function answeredLater(m: ConvoMsg, all: ConvoMsg[]): boolean {
  return !m.sent && all.some((x) => x.sent && x.at > m.at)
}

/** Pakistan time hour (0-24, fractional). */
export function pktHour(now: Date): number {
  const d = new Date(now.getTime() + 5 * 3_600_000)
  return d.getUTCHours() + d.getUTCMinutes() / 60
}
export function pktDay(now: Date): string {
  return new Date(now.getTime() + 5 * 3_600_000).toISOString().slice(0, 10)
}
/** The quiet hour for this job: 04:00-07:00 PKT (23:00-02:00 UTC), when nobody is at work. */
export function inQuietWindow(now: Date): boolean {
  const h = pktHour(now)
  return h >= 4 && h < 7
}

/** Agents in a fixed order, starting after `cursor` (the last one finished). */
export function rotateAgents<T extends { email: string }>(agents: T[], cursor: string | null): T[] {
  const sorted = [...agents].sort((a, b) => a.email.localeCompare(b.email))
  if (!cursor) return sorted
  return sorted.filter((p) => p.email > cursor)
}
