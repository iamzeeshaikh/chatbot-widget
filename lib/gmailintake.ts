// Quote intake, pulled by ZeeOps itself from the intake mailbox.
//
// Every packaging form notification is also delivered to dev@zeecustomboxes.com,
// which is Gmail-connected here with read access. On 15 Oct 2026 the Apps Script
// intake (scripts/quote-intake-apps-script.gs) stopped after its nightly run and
// six hours of leads never reached the dashboard. That script runs inside a
// Google account nobody here can see, has no logs we can read, and changes only
// when the owner pastes a new copy by hand. This pull runs on our own cron, with
// our own logs, and needs nothing pasted.
//
// It deliberately does NOT have its own parser. It loads the Apps Script file
// itself and calls the same codeFromMessageText_ / parseLeadBody_ /
// leadFromMessage_ functions, so the two intakes can never read a form
// differently. Both post into the same /api/quote-intake handler, whose dedupe
// (same body / same customer, same site, same day) makes the pair safe to run
// side by side: whichever sees a lead first files it, the other is a no-op.
//
// Packaging only. The sports forms arrive in a different mailbox.

import { readFileSync } from 'node:fs'
import { looksLikeFormBody } from './formbody'
import path from 'node:path'
import vm from 'node:vm'
import { NextRequest } from 'next/server'
import { supabase, fetchAllPages } from './supabase'
import { REMINDER_SITE } from './reminders'
import { siteIdFromQuoteCode, isMachineMessage, customerNameFromBody, quoteSessionId } from './quoteintake'
import { siteWorkspace, workspaceKind, isRetiredLeadSite } from './workspaces'
import { googleConfig, searchIntakeMessageIds, fetchThread, fetchAttachment, type InboundMessage } from './gmail'
import { POST as intakePost } from '@/app/api/quote-intake/route'
import { isOurAddress } from './customercc'
import { isDwdMailbox } from './gmaildwd'
import { SITE_DOMAINS } from './sitedomains'
import { QUOTE_SITE_CODES } from './quoteintake'
import { isOwnGroupRelay, senderDisplayName } from './grouprelay'
import { customerVerdict } from './spamgate'
import { parseNotALead } from './notalead'
import { CRM_NOT_A_LEAD_ROLE, CRM_EMAIL_ROLE } from './crm'

// The owners' own Gmail inboxes, which forward customer mail to the intake box.
// No person reads or writes from these: noreply.activation@trustpilot.com,
// do-not-reply@, notifications@. Our own domains are left alone, since a site's
// form can send its notice from its own no-reply address.
const AUTOMATED_LOCAL = /^(?:[^@]*[._+-])?(?:no-?reply|do-?not-?reply|donotreply|notifications?|mailer|bounces?)(?:[._+-][^@]*)?@/i
function automatedSender(from: string): string | null {
  const addr = (String(from || '').match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0] ?? '').toLowerCase()
  if (!addr || isOurAddress(addr)) return null
  // Trustpilot's review-invitation and account mail comes from support@ as well
  // as noreply.activation@: 12 of them were counted as November 2026 leads.
  if (/@(?:[a-z0-9-]+\.)*trustpilot\.com$/.test(addr)) return `automated sender ${addr}`
  if (!AUTOMATED_LOCAL.test(addr)) return null
  return `automated sender ${addr}`
}

const OWNER_INBOXES = /^(?:.*<)?(?:shanimazhar82|zeeshanmzhr3|shanzeeshan571|uzairzia19)@gmail\.com>?$/i

export const INTAKE_MAILBOX = 'dev@zeecustomboxes.com'

// The shared info@ mailbox, read for its SPAM only (lib/gmaildwd.ts). Mail to a
// site's info@ address reaches the intake mailbox above through that mailbox's
// Gmail filters, and a filter never forwards what Gmail files under Spam. So
// spam is read where it lies. Everything a stranger sent there goes through
// the one question below (see the SPAM comment in the loop) before it can
// become a lead. Older spam was read by hand on 4 Dec 2026 and its customers
// filed; the pass starts from that moment so they are not filed twice.
export const SPAM_ONLY_MAILBOXES: readonly string[] = ['info@zeecustomboxes.com']
const SPAM_PASS_START = '2026-12-04T11:30:00.000Z'
/** Spam verdicts before this were given by assessQuote, which turned customers
 *  away for asking about something other than a fresh quote. */
const REASK_BEFORE = '2026-12-16T13:00:00.000Z'
export const CRM_INTAKE_PULL_ROLE = 'crm_intake_pull'
const SESSION = 'zeeops-intake-pull'
/** How far back each run looks. Two days covers a weekend outage of the cron. */
const WINDOW = 'newer_than:2d'
/** Messages opened per run; the rest wait for the next run (5 minutes). */
const PER_RUN = 40
const FILE_BUDGET = 9 * 1024 * 1024
const FILE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp', 'image/svg+xml', 'application/pdf'])

type GsContext = {
  codeFromMessageText_: (body: string, from: string, to: string, subject?: string) => string | null
  leadFromMessage_: (msg: unknown) => (Record<string, unknown> & { email?: string; phone?: string; unreadable?: boolean }) | null
}
let gs: GsContext | null = null
function script(): GsContext {
  if (gs) return gs
  const src = readFileSync(path.join(process.cwd(), 'scripts', 'quote-intake-apps-script.gs'), 'utf8')
  const ctx: Record<string, unknown> = {
    Session: { getActiveUser: () => ({ getEmail: () => INTAKE_MAILBOX }) },
    Logger: { log: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty: () => {} }) },
    Utilities: {},
  }
  vm.createContext(ctx)
  vm.runInContext(src, ctx)
  gs = ctx as unknown as GsContext
  return gs
}

export interface PullResult {
  ranAt: string
  dryRun: boolean
  found: number
  opened: number
  posted: { gmailId: string; site: string; name: string; email: string; result: string }[]
  skipped: number
  errors: string[]
  /** Dry runs only: what was left as not-a-form, so a person can see what
   *  the intake is passing over (Stars Telemetry, 25 Nov 2026). */
  notForms?: { gmailId: string; from: string; subject: string; to: string; routedTo: string; at: string; excerpt: string }[]
}

async function processedIds(retryNotAForm = false, days = 4, ignoreFresh = false, reaskSpam = false): Promise<Set<string>> {
  const since = new Date(Date.now() - Math.max(4, days + 1) * 864e5).toISOString()
  // Paged: 732 rows in five days already, and a plain select stops at 1,000 —
  // past that the oldest-first page would hide the newest pulls and re-import them.
  const data = await fetchAllPages<{ message: string }>(() => supabase.from('chat_logs').select('message')
    .eq('session_id', SESSION).eq('role', CRM_INTAKE_PULL_ROLE).gte('created_at', since).order('created_at', { ascending: true }), 50000)
  const out = new Set<string>()
  // Newest result per message wins: a retried not-a-form that became a lead
  // is "done", and with retryNotAForm a still-not-a-form one is tried again.
  const last = new Map<string, { result: string; at: string }>()
  for (const r of data ?? []) { try { const o = JSON.parse(r.message); if (o?.gmailId) last.set(o.gmailId, { result: String(o.result ?? ''), at: String(o.at ?? '') }) } catch { /* skip */ } }
  // A not-a-form re-read in the last 6 hours stays done, or a backfill would
  // re-open the same newest 40 on every call and never get further back.
  const fresh = ignoreFresh ? new Date().toISOString() : new Date(Date.now() - 6 * 3600_000).toISOString()
  // reaskSpam: Spam verdicts given by the old question ("is this a quote
  // request?") are asked again with the customer question (16 Dec 2026).
  for (const [id, v] of last) {
    const retry = (retryNotAForm && v.result === 'not-a-form') || (reaskSpam && v.result === 'spam-folder' && v.at < REASK_BEFORE)
    if (!(retry && v.at < fresh)) out.add(id)
  }
  return out
}

/**
 * True when this address is a customer we are already working on THIS site:
 * a lead here that we have emailed and nobody has marked "not a lead". Any
 * looser test lets pitches back in, because sellers' mail was filed as leads
 * before (a re-ask on 16 Dec 2026 filed two through "has a lead somewhere").
 */
async function knownCustomer(email: string, siteId: string): Promise<boolean> {
  const e = email.trim().toLowerCase()
  if (!e || !e.includes('@') || isOurAddress(e)) return false
  const { data } = await supabase.from('leads').select('id').eq('site_id', siteId)
    .ilike('email', e.replace(/[%_\\]/g, (c) => `\\${c}`)).limit(10)
  for (const r of (data ?? []) as { id: string }[]) {
    const { data: rows } = await supabase.from('chat_logs').select('role, message').eq('session_id', quoteSessionId(r.id))
      .in('role', [CRM_NOT_A_LEAD_ROLE, CRM_EMAIL_ROLE]).order('created_at', { ascending: true }).limit(500)
    let emailed = false, notALead = false
    for (const x of (rows ?? []) as { role: string; message: string }[]) {
      if (x.role === CRM_EMAIL_ROLE) emailed = true
      else notALead = parseNotALead(x.message)?.spam ?? notALead
    }
    if (emailed && !notALead) return true
  }
  return false
}

async function remember(gmailId: string, result: string, extra: Record<string, unknown> = {}): Promise<void> {
  await supabase.from('chat_logs').insert({
    site_id: REMINDER_SITE, session_id: SESSION, role: CRM_INTAKE_PULL_ROLE,
    message: JSON.stringify({ gmailId, result, at: new Date().toISOString(), ...extra }),
  })
}

/**
 * opts.days widens the search (admin backfill, max 30); opts.retryNotAForm
 * re-reads messages earlier skipped as not-a-form — for when a site was
 * missing from the intake maps and has just been added (2026-10-26).
 */
export async function runIntakePull(origin: string, opts: { dryRun?: boolean; days?: number; retryNotAForm?: boolean; reaskSpam?: boolean; force?: boolean } = {}): Promise<PullResult> {
  const dryRun = !!opts.dryRun
  const out: PullResult = { ranAt: new Date().toISOString(), dryRun, found: 0, opened: 0, posted: [], skipped: 0, errors: [] }
  const cfg = googleConfig(origin)
  if (!cfg) { out.errors.push('Google OAuth is not configured'); return out }
  const secret = process.env.QUOTE_INTAKE_SECRET
  if (!secret) { out.errors.push('QUOTE_INTAKE_SECRET is not set'); return out }

  const days = Math.min(30, Math.max(0, Math.round(opts.days ?? 0)))
  type Ref = { id: string; threadId: string; box: string }
  const tag = (box: string) => (m: { id: string; threadId: string }): Ref => ({ ...m, box })
  const ids: Ref[] = (await searchIntakeMessageIds(INTAKE_MAILBOX, cfg, `${days ? `newer_than:${days}d` : WINDOW} -in:sent -in:chats`, days ? 5000 : 1000)).map(tag(INTAKE_MAILBOX))
  // Spam too. Gmail files a brand-new site's first form mails there (a
  // greaseproof-paper quote, 5 Nov 2026, never reached ZeeOps), and a plain
  // search never sees spam. Same parser and spam checks apply to these.
  const seen = new Set(ids.map((x) => x.id))
  const spam = await searchIntakeMessageIds(INTAKE_MAILBOX, cfg, `in:spam ${days ? `newer_than:${days}d` : WINDOW}`, days ? 5000 : 1000, true).catch(() => [])
  for (const m of spam) if (!seen.has(m.id)) { seen.add(m.id); ids.push(tag(INTAKE_MAILBOX)(m)) }
  // And the Spam of the shared info@ mailbox, which no filter ever forwards.
  // A failure here is reported, never swallowed: it is the only way that
  // mail is seen at all.
  for (const box of SPAM_ONLY_MAILBOXES) {
    if (!isDwdMailbox(box)) { out.errors.push(`${box}: its Spam is not being read (GOOGLE_DWD_SA_JSON is not set)`); continue }
    try {
      // About 190 a day: a single 500-id page cut a backfill to its newest 500.
      const more = await searchIntakeMessageIds(box, cfg, `in:spam ${days ? `newer_than:${days}d` : WINDOW}`, days ? 8000 : 1500, true)
      for (const m of more) if (!seen.has(m.id)) { seen.add(m.id); ids.push(tag(box)(m)) }
    } catch (e) {
      out.errors.push(`${box}: its Spam could not be read: ${e instanceof Error ? e.message : 'failed'}`)
    }
  }
  out.found = ids.length
  // A dry run writes nothing, so it may re-read everything; `force` lets an
  // admin re-file a message skipped within the last six hours.
  const done = await processedIds(!!opts.retryNotAForm, days || 4, dryRun || !!opts.force, !!opts.reaskSpam)
  const todo = ids.filter((m) => !done.has(m.id)).slice(0, PER_RUN)
  const threads = new Map<string, InboundMessage[]>()
  const g = script()

  for (const ref of todo) {
    try {
      const tkey = `${ref.box}:${ref.threadId}`
      if (!threads.has(tkey)) threads.set(tkey, await fetchThread(ref.box, cfg, ref.threadId))
      const m = threads.get(tkey)!.find((x) => x.gmailId === ref.id)
      out.opened++
      if (!m) { if (!dryRun) await remember(ref.id, 'gone'); out.skipped++; continue }
      if (ref.box !== INTAKE_MAILBOX && m.at < SPAM_PASS_START) { if (!dryRun) await remember(ref.id, 'before-spam-pass'); out.skipped++; continue }
      // DMARC reports and bounces name our domains and so look like ours;
      // they are nobody's enquiry. Dropped here, before a parse or a post.
      const machine = isMachineMessage(m.from, m.subject, m.bodyText)
      if (machine) { if (!dryRun) await remember(ref.id, 'machine', { detail: machine }); out.skipped++; continue }
      let code = g.codeFromMessageText_(m.bodyText, m.from, m.to, m.subject)
      // A customer's own email to info@<site>, forwarded here by one of us
      // (the owner's Gmail gets the original through the info-all group). The
      // forward's "To:" line names the site; the customer is the first address
      // in the body that is not ours. Gemma Aylott, 29 Oct 2026, was skipped.
      let fwdEmail: string | null = null
      const ours = (a: string) => isOurAddress(a) || OWNER_INBOXES.test(a)
      if (!code && ours(m.from) && /^-+\s*Forwarded message/im.test(m.bodyText)) {
        const toLine = (m.bodyText.match(/^To:\s*(.+)$/im)?.[1] ?? '').toLowerCase()
        const hit = Object.entries(SITE_DOMAINS).find(([, d]) => toLine.includes(`@${d.toLowerCase()}`))
        const c = hit ? Object.entries(QUOTE_SITE_CODES).find(([, sid]) => sid === hit[0] || sid === SITE_DOMAINS[hit[0]])?.[0] : undefined
        const addr = (m.bodyText.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []).find((a) => !ours(a))
        if (c && addr) { code = c; fwdEmail = addr }
      }
      // A customer who writes to info@<site> themselves, with no website form
      // at all (Stars Telemetry, 25 Nov 2026: one email to several suppliers,
      // us on Bcc, so the site is named only in the delivery headers). It is
      // an enquiry like any other and used to be passed over in silence.
      // Filed only when a stranger sent it, it is not a bulk or robot send,
      // and it was addressed or delivered to one of our own site addresses.
      let direct: { domain: string; bcc?: boolean } | null = null
      // Relayed by our own info@ Google Group: list headers, but a stranger's
      // own email, not a mailing (lib/grouprelay.ts).
      const relay = isOwnGroupRelay(m.listId)
      const notBulk = !m.bulk || relay
      if (!code) {
        const sender = (`${m.replyTo} ${m.from}`.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) ?? [''])[0]
        const chain = `${m.to} ${m.cc} ${m.routedTo}`.toLowerCase()
        const hit = Object.entries(SITE_DOMAINS).find(([sid, d]) => chain.includes(`@${d.toLowerCase()}`) && !isRetiredLeadSite(sid) && workspaceKind(siteWorkspace(sid) ?? 'sports') === 'packaging')
        const c = hit ? Object.entries(QUOTE_SITE_CODES).find(([, sid]) => sid === hit[0])?.[0] : undefined
        if (sender && !ours(sender) && !automatedSender(sender) && notBulk && !m.labelIds.includes('SENT') && c && m.bodyText.trim().length > 20) {
          // A group-relayed email that names the site only in its delivery
          // headers is how one email to many suppliers reaches us, and most of
          // those are pitches: such a one asks the customer question below.
          code = c; direct = { domain: hit![1], bcc: relay }
        }
      } else if (!fwdEmail) {
        // The same kind of email with the site address in plain sight on the
        // To line: the site is known, but there is no form in it, and the form
        // reader took the first line after the greeting for the product (Emma
        // Reardon, 27 Nov 2026: product "I hope you are well"). Filed as a
        // direct email, with the subject kept and no product guessed.
        const sender = (`${m.replyTo} ${m.from}`.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) ?? [''])[0]
        const sid = siteIdFromQuoteCode(code)
        const domain = sid ? SITE_DOMAINS[sid] : undefined
        // A form notification is never a direct email, whatever its Reply-To:
        // it comes FROM one of our own addresses (only the info-all group relay
        // of a customer's mail does too), and its body has field lines, which
        // several templates write without a colon ("Name Cassie Dye",
        // "*Name* Amanda", "*Name*" with the value on the next line). Filing
        // those as direct emails lost the phone and product (reviewer, 2 Dec 2026).
        const fromAddr = (m.from.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) ?? [''])[0].toLowerCase()
        const fromOurForm = !!fromAddr && ours(fromAddr) && !/^info-all@/i.test(fromAddr)
        if (domain && !fromOurForm && !looksLikeFormBody(m.bodyText) && sender && !ours(sender) && !automatedSender(sender) && notBulk && !m.labelIds.includes('SENT') && m.bodyText.trim().length > 20) {
          direct = { domain }
        }
      }
      const siteId = code ? siteIdFromQuoteCode(code) : null
      // Any packaging-kind site: the ZeeDesk team's form mail arrives in this
      // same intake mailbox, and /api/quote-intake files and announces each
      // lead under the workspace its site belongs to.
      const ws = siteId ? siteWorkspace(siteId) : null
      if (!code || !siteId || !ws || workspaceKind(ws) !== 'packaging') {
        if (!dryRun) await remember(ref.id, 'not-a-form')
        else (out.notForms ??= []).push({ gmailId: m.gmailId, from: m.from, subject: m.subject.slice(0, 120), to: `${m.to}${m.cc ? ` | cc ${m.cc}` : ''}`.slice(0, 200), routedTo: m.routedTo, at: m.at, excerpt: m.bodyText.replace(/\s+/g, ' ').slice(0, 260) })
        out.skipped++
        continue
      }
      // The same shim the Apps Script hands leadFromMessage_: a Gmail message.
      const parsed = direct ? {
        name: senderDisplayName(m.from, m.replyTo) || null,
        email: (`${m.replyTo} ${m.from}`.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) ?? [''])[0],
        phone: null, product: null, unreadable: false,
        message: `Direct email to info@${direct.domain} (not a website form).\nSubject: ${m.subject}\n\n${m.bodyText.trim()}`,
      } : g.leadFromMessage_({
        getPlainBody: () => m.bodyText, getSubject: () => m.subject,
        getFrom: () => m.from, getReplyTo: () => m.replyTo ?? '',
      })
      if (!parsed) { if (!dryRun) await remember(ref.id, 'own-reply'); out.skipped++; continue }
      // A stranger's email that Gmail put in SPAM. Most of it is exactly that
      // (suppliers, SEO, link sellers: about 110 a day across the site
      // addresses), but Gmail also files real customers there: 22 quote
      // requests between 27 Nov and 3 Dec 2026 sat in info@'s Spam and reached
      // nobody, because a Gmail filter never forwards spam. So spam is read,
      // and one question decides: is this a customer asking US for packaging?
      // Yes: a lead like any other, marked as found in Spam. No: left where it
      // is, with the reason kept on the ledger row so a person can list what
      // was passed over (`?dryRun=1` shows the same verdicts). No answer from
      // the model: nothing is recorded and the next run asks again.
      // Asked of everything in Spam that is not one of our own sites' form
      // notices. A stranger's mail relayed by an info@ Google Group carries
      // list headers, so it is not `direct` above, and its From may be the
      // group's own address ("'Jo' via Info All Brands"): both are strangers.
      let spamNote = ''
      const fromA = (m.from.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/) ?? [''])[0].toLowerCase()
      const ownNotice = !!fromA && (OWNER_INBOXES.test(fromA) || (isOurAddress(fromA) && !/^info-all@/i.test(fromA) && !/\svia\s/i.test(m.from)))
      const inSpam = m.labelIds.includes('SPAM')
      if ((inSpam && (direct || !ownNotice)) || direct?.bcc) {
        // The customer question, not "is this a quote request": that one
        // turned away Robert Viens (booklets, "outside our range", 15 Dec
        // 2026) and Sebastian Digby (a stock question, 9 Dec). A customer is a
        // lead whatever they ask; a seller is not.
        // Somebody who already has a lead with us is a customer: their reply
        // ("The mini is not necessary", 8 Dec 2026) has no question to judge.
        const known = await knownCustomer(String(parsed.email ?? ''), siteId)
        const verdict = known ? { customer: true, reason: 'already a customer' } : await customerVerdict({ site: SITE_DOMAINS[siteId] ?? siteId, from: `${parsed.name ?? ''} <${String(parsed.email ?? '')}>`, subject: m.subject, body: m.bodyText })
        if (!verdict) { out.skipped++; continue }
        if (!verdict.customer) {
          const why = String(verdict.reason ?? '').slice(0, 200)
          if (!dryRun) await remember(ref.id, inSpam ? 'spam-folder' : 'not-a-customer', { siteId, from: String(parsed.email ?? ''), subject: m.subject.slice(0, 120), detail: why })
          else out.posted.push({ gmailId: m.gmailId, site: siteId, name: String(parsed.name ?? ''), email: String(parsed.email ?? ''), result: `${inSpam ? 'would-leave in spam' : 'would-skip, not a customer'}: ${why}` })
          out.skipped++
          continue
        }
        if (inSpam) spamNote = '\n\n(Gmail had filed this email under Spam.)'
      }
      // Sign-up and account mail from outside services (Trustpilot's
      // noreply.activation@ to four sites' info@, 29 Oct 2026) is nobody's
      // enquiry. A form notice with a "Name:" field is kept even when its
      // sender is a no-reply address (Rebecca Knorr, 25 Sep 2026).
      const robotSender = automatedSender(String(parsed.email ?? ''))
      const robotLead = robotSender && (/trustpilot\.com$/.test(robotSender) || !customerNameFromBody(m.bodyText)) ? robotSender : null
      if (robotLead) { if (!dryRun) await remember(ref.id, 'machine', { detail: robotLead }); out.skipped++; continue }
      if (fwdEmail) {
        if (!parsed.email || isOurAddress(String(parsed.email))) { parsed.email = fwdEmail; parsed.unreadable = false }
        // A hand-written email has no "Name:" field: take the forwarded From
        // line's display name ("'Gemma Aylott' via Info All Brands" → Gemma Aylott).
        const fromLine = m.bodyText.match(/^From:\s*(.+)$/im)?.[1] ?? ''
        const nm = fromLine.replace(/<[^>]*>/, '').replace(/\s+via\s+.*$/i, '').replace(/["']/g, '').trim()
        if (nm && !nm.includes('@')) parsed.name = nm
      }

      // Files: posted straight into the handler, so Vercel's 4.5MB request cap
      // does not apply here; the store's own per-file limit still does.
      const files: { name: string; mime: string; data: string }[] = []
      const left: string[] = []
      let total = 0
      for (const a of m.attachments ?? []) {
        const mime = a.mime.toLowerCase().split(';')[0]
        if (!FILE_MIMES.has(mime)) continue
        if (files.length >= 5 || total + a.size > FILE_BUDGET) { left.push(a.name); continue }
        const bytes = dryRun ? null : await fetchAttachment(ref.box, cfg, m.gmailId, a.attachmentId)
        if (!dryRun && !bytes) { left.push(a.name); continue }
        total += a.size
        if (bytes) files.push({ name: a.name, mime, data: Buffer.from(bytes).toString('base64') })
      }
      const note = left.length ? `\n\nAttachments too large to bring in (open the original email in Gmail): ${left.join(', ')}` : ''
      // Who the customer copied, kept on the lead so replies can copy them too
      // (lib/customercc.ts). Only addresses that are not ours.
      const ccKeep = (m.cc.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? []).filter((a) => !isOurAddress(a))
      const ccNote = ccKeep.length ? `\n\nCc: ${ccKeep.join(', ')}` : ''
      const payload = {
        siteCode: code, name: parsed.name, email: parsed.email, phone: parsed.phone, product: parsed.product,
        message: String(parsed.message ?? '') + note + ccNote + spamNote, receivedAt: m.at,
        unreadable: parsed.unreadable === true, attachments: files,
      }
      if (dryRun) {
        out.posted.push({ gmailId: m.gmailId, site: siteId, name: String(parsed.name ?? ''), email: String(parsed.email ?? ''), result: spamNote ? 'would-post (customer email found in Spam)' : direct ? 'would-post (direct email)' : 'would-post' })
        continue
      }
      const res = await intakePost(new NextRequest(`${origin}/api/quote-intake`, {
        method: 'POST', headers: { 'x-quote-secret': secret, 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      }))
      const body = await res.json().catch(() => ({})) as Record<string, unknown>
      const result = res.status !== 200 ? `error ${res.status}` : body.deduped ? 'duplicate' : body.spam ? 'spam' : 'new lead'
      // A failed post is NOT remembered, so the next run tries it again.
      if (res.status === 200) await remember(m.gmailId, result, { siteId })
      else out.errors.push(`${m.gmailId}: ${res.status} ${JSON.stringify(body).slice(0, 200)}`)
      out.posted.push({ gmailId: m.gmailId, site: siteId, name: String(parsed.name ?? ''), email: String(parsed.email ?? ''), result })
    } catch (e) {
      out.errors.push(`${ref.id}: ${e instanceof Error ? e.message : 'failed'}`)
    }
  }
  return out
}
