// Gmail-started leads: the I/O half (rules in lib/convoleadcore.ts,
// `npm run test:convolead`). Packaging + ZeeDesk only; owner decision
// 2026-12-23, ported from WizPack.
//
// Cron /api/crm/convo-leads every 10 minutes 23:00-00:50 UTC (04:00-05:50 PKT,
// the quiet hour; nothing outside 04:00-07:00 PKT unless forced). One pass a
// day over every agent with a connected, readable Gmail, a few agents per run,
// a cursor on the run ledger. For each agent mailbox:
//   1. ids of its own sends and of its received mail of the last 3 days
//      (lib/gmail.ts convoLeadMailIds: fixed queries, at most 300 a side);
//   2. HEADERS ONLY of the received mail in threads the agent also wrote in
//      (at most 120): colleagues, our own domains, system / notification
//      senders, couriers, suppliers, newsletters / bulk / auto-replies, pitch
//      subjects and the intake's known spam senders are dropped here;
//   3. one read of the leads / chat captures: anybody already on a lead (any
//      site, any owner, marked not-a-lead or not) is left alone;
//   4. the FULL thread only for what is left (at most 15): the customer must
//      have started it, the agent must have answered, the newest mail must be
//      inside the window; the site comes from the address the customer wrote to;
//   5. the spam check's model on the customer's first email: a clear pitch is
//      skipped, an unsure one becomes a lead marked "Possible spam" (never drop
//      a lead), the rest a plain lead;
//   6. the rows first (owner, the thread's mail, read marks, a note), then the
//      `leads` row LAST, so nothing ever sees the lead without its mail.
// Dry run = everything but the writes (and, with model=0, without the model).

import { randomUUID } from 'node:crypto'
import { supabase } from './supabase'
import { REMINDER_SITE } from './reminders'
import { ASSIGNMENT_ROLE } from './assignment'
import { CRM_NOTE_ROLE } from './crm'
import { CRM_EMAIL_ROLE, newEmailId, makeSnippet, type CrmEmailEntry } from './crmemail'
import { CRM_EMAIL_IN_ROLE, CRM_EMAIL_READ_ROLE, MAX_INBOUND_BODY, splitQuoted, inboundSnippet, type CrmEmailInEntry } from './emailreply'
import { quoteSessionId, isLikelySpamQuote } from './quoteintake'
import { workspaceKind, workspaceSites, type Workspace } from './workspaces'
import { SITE_DOMAINS } from './sitedomains'
import { isJobsOnly } from './jobsonly'
import { isDwdMailbox } from './gmaildwd'
import { INTAKE_DROP_ROLE, INTAKE_DROP_SESSION } from './intakedrop'
import { isGroupRelay, isNoiseSender, MIRRORED_MAILBOXES, WATCHED_MAILBOXES } from './emailsweep'
import { classify } from './spamcheck'
import { decideSpam, SPAM_CHECK_ROLE, SPAM_CHECK_SESSION } from './spamcheckcore'
import { googleConfig, connectedAddresses, connectionFor, convoLeadMailIds, convoLeadHeaders, fetchThread, htmlToText, type InboundMessage } from './gmail'
import {
  CONVO_ACTOR, CONVO_RUN_ROLE, CONVO_RUN_SESSION, CONVO_DAYS, HEADER_CAP_PER_MAILBOX, THREAD_CAP_PER_MAILBOX, MAX_LEADS_PER_RUN, MAX_MSGS_PER_LEAD,
  FREEMAIL, addrOf, nameOf, domainOf, candidatesFromHeaders, threadVerdict, siteFor, convoLeadMessage, convoNote, answeredLater,
  pktDay, inQuietWindow, rotateAgents, type Candidate, type ConvoMsg, type Directory, type HeaderMsg,
} from './convoleadcore'

/** Where mail comes from: Gmail in the app, a stub in the tests. */
export interface MailSource {
  canRead(mailbox: string): Promise<boolean>
  ids(mailbox: string, side: 'sent' | 'received', days: number): Promise<{ id: string; threadId: string }[]>
  headers(mailbox: string, id: string): Promise<HeaderMsg | null>
  thread(mailbox: string, threadId: string): Promise<ConvoMsg[]>
}

export function gmailSource(cfg: NonNullable<ReturnType<typeof googleConfig>>): MailSource {
  return {
    canRead: async (mb) => { const c = await connectionFor(mb); return !!c && !c.revoked && c.canRead },
    ids: (mb, side, days) => convoLeadMailIds(mb, cfg, side, days),
    headers: (mb, id) => convoLeadHeaders(mb, cfg, id),
    thread: async (mb, t) => (await fetchThread(mb, cfg, t)).filter((m) => !m.labelIds.includes('DRAFT')).map(toConvoMsg),
  }
}

export interface ConvoRunOptions {
  mail?: MailSource
  dryRun?: boolean
  /** Window, days (1-7, default 3). */
  days?: number
  maxLeads?: number
  /** Ignore the quiet hour and the "done today" mark. */
  force?: boolean
  /** Only these agents. */
  only?: string[]
  /** Read every agent, ignoring the cursor (a dry-run report). */
  allAgents?: boolean
  /** Ask the spam check's model (default true). */
  model?: boolean
  budgetMs?: number
  now?: Date
}

export interface ConvoItem {
  agent: string; ws: string; customerDomain: string; customer: string; site: string
  action: 'create' | string; possibleSpam?: boolean; why?: string; messages?: number; written?: boolean; sessionId?: string; error?: string
}

export interface ConvoAgentReport {
  agent: string; ws: string; received: number; sent: number; headersRead: number; threadsRead: number
  excluded: Record<string, number>; skipped: Record<string, number>; wouldCreate: number; created: number; error?: string
}

export interface ConvoRunResult {
  ok: boolean; dryRun: boolean; at: string; day: string; skipped?: string; stopped?: string
  agents: ConvoAgentReport[]; notEligible: { agent: string; why: string }[]
  wouldCreate: number; created: number; items: ConvoItem[]; cursor: string | null; cycleDone: boolean
}

const lc = (s: unknown) => String(s ?? '').trim().toLowerCase()
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const OUR_COMPANY_DOMAINS = ['zeeops.dev', 'zeedesk.dev', 'zeesportswear.com', 'shopcardboardboxes.com', 'zeecustomboxes.com']

function toConvoMsg(m: InboundMessage): ConvoMsg {
  const body = /<(?:div|p|br|html|body|span|table|font)\b/i.test(m.bodyText ?? '') ? htmlToText(m.bodyText) : (m.bodyText ?? '')
  return {
    gmailId: m.gmailId, threadId: m.threadId, messageId: m.messageId, inReplyTo: m.inReplyTo,
    sent: m.labelIds.includes('SENT') && !m.labelIds.includes('DRAFT'),
    from: m.from, fromName: nameOf(m.from), to: m.to, cc: m.cc, subject: m.subject, at: m.at, bulk: m.bulk,
    body, files: m.attachments.map((a) => a.name),
  }
}

async function lastRun(): Promise<{ day: string; cursor: string | null; cycleDone: boolean } | null> {
  const { data } = await supabase.from('chat_logs').select('message').eq('site_id', REMINDER_SITE).eq('session_id', CONVO_RUN_SESSION).eq('role', CONVO_RUN_ROLE)
    .order('created_at', { ascending: false }).limit(1)
  try { const o = JSON.parse(data?.[0]?.message ?? 'null'); return o ? { day: o.day, cursor: o.cursor ?? null, cycleDone: !!o.cycleDone } : null } catch { return null }
}

/** Members (any workspace) and the facts the address rules need. */
async function directory(connected: string[]): Promise<{ dir: Directory; members: Map<string, { ws: Workspace; role: string; sites: string[] }> }> {
  const { data, error } = await supabase.from('members').select('email, workspace, role, assigned_sites').limit(5000)
  if (error) throw new Error(`members: ${error.message}`)
  const members = new Map<string, { ws: Workspace; role: string; sites: string[] }>()
  const colleagues = new Set<string>(connected.map(lc))
  const ownDomains = new Set<string>([...Object.values(SITE_DOMAINS).map((d) => lc(d).replace(/^www\./, '')), ...OUR_COMPANY_DOMAINS])
  for (const d of String(process.env.GOOGLE_DWD_DOMAINS ?? '').toLowerCase().split(/[\s,;]+/).filter(Boolean)) ownDomains.add(d)
  for (const m of data ?? []) {
    const e = lc(m.email)
    if (!e) continue
    colleagues.add(e)
    const d = domainOf(e)
    if (d && !FREEMAIL.has(d)) ownDomains.add(d)
    members.set(e, { ws: m.workspace as Workspace, role: String(m.role ?? ''), sites: (m.assigned_sites as string[] | null) ?? [] })
  }
  for (const e of [...colleagues]) { const d = domainOf(e); if (d && !FREEMAIL.has(d)) ownDomains.add(d) }
  // The intake's known spam / vendor senders (lib/intakedrop.ts), last 180 days.
  const vendors = new Set<string>()
  const since = new Date(Date.now() - 180 * 86_400_000).toISOString()
  for (let from = 0; from < 20000; from += 1000) {
    const { data: drops, error: dErr } = await supabase.from('chat_logs').select('message').eq('session_id', INTAKE_DROP_SESSION).eq('role', INTAKE_DROP_ROLE)
      .gte('created_at', since).order('id', { ascending: true }).range(from, from + 999)
    if (dErr) throw new Error(`intake drops: ${dErr.message}`)
    for (const r of drops ?? []) { try { const o = JSON.parse(r.message); if (o?.reason === 'spam' && o.email) vendors.add(lc(o.email)) } catch { /* not a drop */ } }
    if (!drops || drops.length < 1000) break
  }
  return { dir: { colleagues, ownDomains, vendors }, members }
}

/** Addresses already on a lead or a chat capture, any site (exact, case-insensitive). */
async function onALead(addrs: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  const esc = (a: string) => a.replace(/[\\%_]/g, (c) => `\\${c}`)
  for (let i = 0; i < addrs.length; i += 8) {
    const part = addrs.slice(i, i + 8)
    const got = await Promise.all(part.map(async (a) => {
      const [l, c] = await Promise.all([
        supabase.from('leads').select('id').ilike('email', esc(a)).limit(1),
        supabase.from('chat_logs').select('id, message').eq('role', 'lead_capture').ilike('message', `%${esc(a)}%`).limit(5),
      ])
      if (l.error || c.error) throw new Error(`lead lookup: ${(l.error ?? c.error)!.message}`)
      const cap = (c.data ?? []).some((r) => { try { return lc(JSON.parse(r.message)?.email) === a } catch { return false } })
      return (l.data?.length ?? 0) > 0 || cap ? a : null
    }))
    for (const a of got) if (a) out.add(a)
  }
  return out
}

/** The rows of one new lead (owner, mail, read marks, note, spam label), written in one insert BEFORE the lead row. */
export function buildRows(p: { msgs: ConvoMsg[]; sessionId: string; siteId: string; owner: string; mailbox: string; leadId: string; run: string; truncated: number; spam?: { kind: string; sure: boolean; why: string } | null; at: string }) {
  const rows: { site_id: string; session_id: string; role: string; message: string }[] = []
  const row = (role: string, message: string, siteId = p.siteId, session = p.sessionId) => rows.push({ site_id: siteId, session_id: session, role, message })
  row(ASSIGNMENT_ROLE, p.owner)
  let out = 0, inn = 0, waiting = 0
  for (const m of p.msgs) {
    const at = m.at || p.at
    if (m.sent) {
      const sq = splitQuoted(m.body)
      const body = ((sq.quoted && sq.visible.trim() ? `${sq.visible}\n\n${sq.quoted.slice(0, 1500)}` : m.body).slice(0, 4000))
        + (m.files.length ? `\n\n[Files not copied: ${m.files.join(', ')}. They are in Gmail.]` : '')
      const e: CrmEmailEntry & { convoRun: string } = {
        id: newEmailId(), sentBy: p.mailbox, from: addrOf(m.from) || p.mailbox, fromName: m.fromName || undefined,
        to: m.to, subject: m.subject || '(no subject)', body, snippet: makeSnippet(sq.visible || body), at,
        gmailId: m.gmailId, threadId: m.threadId, messageId: m.messageId, direction: 'outbound', imported: true, convoRun: p.run,
      }
      row(CRM_EMAIL_ROLE, JSON.stringify(e))
      out++
      continue
    }
    const split = splitQuoted(m.body)
    const e: CrmEmailInEntry & { convoRun: string } = {
      gmailId: m.gmailId, threadId: m.threadId, messageId: m.messageId, inReplyTo: m.inReplyTo,
      from: addrOf(m.from), fromName: m.fromName || null, to: m.to, cc: m.cc || undefined, subject: m.subject,
      body: split.visible.slice(0, MAX_INBOUND_BODY), quoted: split.quoted ? split.quoted.slice(0, MAX_INBOUND_BODY) : null,
      snippet: inboundSnippet(split.visible), at, direction: 'inbound', attachments: [],
      skippedAttachments: m.files.length ? m.files.map((name) => ({ name, why: 'Not copied: open it in Gmail.' })) : undefined,
      convoRun: p.run,
    } as CrmEmailInEntry & { convoRun: string }
    row(CRM_EMAIL_IN_ROLE, JSON.stringify(e))
    inn++
    if (answeredLater(m, p.msgs)) row(CRM_EMAIL_READ_ROLE, JSON.stringify({ gmailId: m.gmailId, by: 'system:answered-in-gmail', at: p.at, convoRun: p.run }))
    else waiting++
  }
  row(CRM_NOTE_ROLE, JSON.stringify({
    id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, author: CONVO_ACTOR, at: p.at,
    body: convoNote({ out, inn, mailbox: p.mailbox, owner: p.owner, truncated: p.truncated, spamWhy: p.spam?.why }), convoRun: p.run,
  }))
  // "Possible spam" on the leads list comes from the spam check's ledger.
  if (p.spam) row(SPAM_CHECK_ROLE, JSON.stringify({ lead: p.leadId, site: p.siteId, kind: p.spam.kind, sure: p.spam.sure, decision: 'possible', why: p.spam.why.slice(0, 240), at: p.at }), REMINDER_SITE, SPAM_CHECK_SESSION)
  return { rows, out, inn, waiting }
}

export type ConvoAgent = { email: string; ws: Workspace; sites: string[] }

/**
 * Whose mail is read: packaging / ZeeDesk agents with a connected Gmail. Never
 * sports, admins, the designer's account or shared mailboxes (watched /
 * mirrored / service account). Database reads only.
 */
export async function convoAgents(): Promise<{ agents: ConvoAgent[]; notEligible: { agent: string; why: string }[]; dir: Directory }> {
  const connected = await connectedAddresses()
  const { dir, members } = await directory(connected)
  const agents: ConvoAgent[] = []
  const notEligible: { agent: string; why: string }[] = []
  for (const e of connected) {
    const m = members.get(e)
    const why = !m ? 'not a member'
      : workspaceKind(m.ws) !== 'packaging' ? 'not packaging or ZeeDesk'
      : m.role === 'admin' ? 'admin'
      : isJobsOnly(e) ? 'designer account'
      : WATCHED_MAILBOXES[e] || MIRRORED_MAILBOXES[e] || isDwdMailbox(e) ? 'shared mailbox' : ''
    if (why) { if (m && workspaceKind(m.ws) === 'packaging') notEligible.push({ agent: e, why }); continue }
    agents.push({ email: e, ws: m!.ws, sites: m!.sites })
  }
  return { agents, notEligible, dir }
}

export async function runConvoLeads(origin: string, opts: ConvoRunOptions = {}): Promise<ConvoRunResult> {
  const now = opts.now ?? new Date()
  const started = Date.now()
  const dryRun = opts.dryRun === true
  const days = Math.max(1, Math.min(7, Math.floor(opts.days ?? CONVO_DAYS)))
  const maxLeads = Math.max(0, Math.min(MAX_LEADS_PER_RUN, opts.maxLeads ?? MAX_LEADS_PER_RUN))
  const deadline = started + (opts.budgetMs ?? 230_000)
  const day = pktDay(now)
  const run = `convo-leads-${day}`
  const res: ConvoRunResult = { ok: true, dryRun, at: now.toISOString(), day, agents: [], notEligible: [], wouldCreate: 0, created: 0, items: [], cursor: null, cycleDone: false }
  if (!opts.force && !dryRun && !inQuietWindow(now)) return { ...res, skipped: 'outside the quiet hour (04:00-07:00 PKT)' }
  const cfg = opts.mail ? null : googleConfig(origin)
  if (!opts.mail && !cfg) return { ...res, ok: false, skipped: 'Gmail is not configured' }
  const mail = opts.mail ?? gmailSource(cfg!)
  const prev = await lastRun()
  if (!opts.force && !dryRun && prev?.day === day && prev.cycleDone) return { ...res, skipped: 'every agent was read today' }
  const cursor = opts.allAgents || !prev || prev.day !== day ? null : prev.cursor

  const { agents, notEligible, dir } = await convoAgents()
  res.notEligible = notEligible
  const siteByDomain = new Map(Object.entries(SITE_DOMAINS).map(([id, d]) => [lc(d).replace(/^www\./, ''), id]))
  const siteOfDomain = (d: string) => siteByDomain.get(lc(d).replace(/^www\./, '')) ?? null
  let queue = rotateAgents(agents, cursor)
  if (opts.only?.length) { const only = new Set(opts.only.map(lc)); queue = queue.filter((a) => only.has(a.email)) }

  const madeThisRun = new Set<string>()
  let leads = 0
  let lastDone: string | null = cursor
  let stoppedEarly = false

  for (const agent of queue) {
    if (Date.now() > deadline || (!dryRun && leads >= maxLeads)) { stoppedEarly = true; break }
    const rep: ConvoAgentReport = { agent: agent.email, ws: agent.ws, received: 0, sent: 0, headersRead: 0, threadsRead: 0, excluded: {}, skipped: {}, wouldCreate: 0, created: 0 }
    res.agents.push(rep)
    const skip = (why: string) => { rep.skipped[why] = (rep.skipped[why] ?? 0) + 1 }
    try {
      if (!(await mail.canRead(agent.email))) { rep.error = 'Gmail not connected with the read permission'; lastDone = agent.email; continue }
      // 1. ids, both sides.
      const [sentIds, recvIds] = await Promise.all([mail.ids(agent.email, 'sent', days), mail.ids(agent.email, 'received', days)])
      rep.sent = sentIds.length; rep.received = recvIds.length
      const sentThreads = new Set(sentIds.map((x) => x.threadId))
      // 2. headers of received mail in two-way threads only.
      const twoWay = recvIds.filter((x) => sentThreads.has(x.threadId)).slice(0, HEADER_CAP_PER_MAILBOX)
      rep.excluded.not_two_way = recvIds.length - recvIds.filter((x) => sentThreads.has(x.threadId)).length
      const heads: HeaderMsg[] = []
      for (let i = 0; i < twoWay.length; i += 5) {
        if (Date.now() > deadline) break
        const got = await Promise.all(twoWay.slice(i, i + 5).map((x) => mail.headers(agent.email, x.id).catch(() => null)))
        for (const g of got) if (g) heads.push(g)
      }
      rep.headersRead = heads.length
      const { candidates, excluded } = candidatesFromHeaders(heads, sentThreads, dir, isGroupRelay)
      for (const [k, v] of Object.entries(excluded)) if (k !== 'not_two_way') rep.excluded[k] = (rep.excluded[k] ?? 0) + v
      // 3. anybody already on a lead is left alone.
      const addrs = [...new Set(candidates.map((c) => c.customer))].filter((a) => !isNoiseSender(a))
      const known = addrs.length ? await onALead(addrs) : new Set<string>()
      const byCustomer = new Map<string, Candidate[]>()
      for (const c of candidates) {
        if (known.has(c.customer)) { skip('has_lead'); continue }
        if (madeThisRun.has(c.customer)) { skip('made_this_run'); continue }
        if (isNoiseSender(c.customer)) { skip('noise_sender'); continue }
        byCustomer.set(c.customer, [...(byCustomer.get(c.customer) ?? []), c])
      }
      // 4. full threads, only for what is left.
      const allowed = new Set(agent.sites.length ? agent.sites.filter((s) => workspaceSites(agent.ws).includes(s)) : workspaceSites(agent.ws))
      let threadBudget = THREAD_CAP_PER_MAILBOX
      for (const [customer, cands] of byCustomer) {
        if (Date.now() > deadline) { stoppedEarly = true; break }
        if (threadBudget <= 0) { skip('thread_cap'); continue }
        let msgs: ConvoMsg[] = []
        let site: string | null = null
        let lastWhy = ''
        for (const c of cands.sort((a, b) => a.firstInAt.localeCompare(b.firstInAt))) {
          if (threadBudget-- <= 0) break
          rep.threadsRead++
          const thread = await mail.thread(agent.email, c.threadId)
          const v = threadVerdict(thread, customer, now, days)
          if (!v.ok) { lastWhy = v.why; continue }
          const s = siteFor({ customerTo: c.to, agentFroms: v.msgs.filter((m) => m.sent).map((m) => m.from), mailbox: agent.email, siteOfDomain, allowed })
          if (!s) { lastWhy = 'no_site_of_this_agent'; continue }
          if (site && s !== site) continue
          site = s
          msgs.push(...v.msgs)
        }
        if (!site || !msgs.length) { skip(lastWhy || 'no_thread'); continue }
        const seen = new Set<string>()
        msgs = msgs.filter((m) => (seen.has(m.gmailId) ? false : (seen.add(m.gmailId), true))).sort((a, b) => a.at.localeCompare(b.at))
        // 5. the spam check on the customer's first email.
        const firstIn = msgs.find((m) => !m.sent)!
        const text = `${firstIn.subject}\n${splitQuoted(firstIn.body).visible}`.slice(0, 5000)
        const wordingFlag = isLikelySpamQuote(text, null)
        const verdict = opts.model === false ? null : await classify(text).catch(() => null)
        const d = decideSpam({ verdict, text, wordingFlag })
        const item: ConvoItem = { agent: agent.email, ws: agent.ws, customerDomain: domainOf(customer), customer, site, action: 'create', messages: msgs.length }
        if (d.decision === 'mark') { skip('spam_check_vendor'); res.items.push({ ...item, action: 'spam_check_vendor', why: d.why }); continue }
        const spam = d.decision === 'possible' ? { kind: verdict?.kind ?? 'unsure', sure: !!verdict?.sure, why: d.why } : null
        item.possibleSpam = !!spam
        rep.wouldCreate++; res.wouldCreate++
        madeThisRun.add(customer)
        res.items.push(item)
        if (dryRun) continue
        if (leads >= maxLeads) { item.error = 'left for the next run'; stoppedEarly = true; break }
        // 6. rows first, the lead LAST; a failed lead takes its rows away.
        const truncated = Math.max(0, msgs.length - MAX_MSGS_PER_LEAD)
        const kept = msgs.slice(-MAX_MSGS_PER_LEAD)
        const leadId = randomUUID()
        const sid = quoteSessionId(leadId)
        const built = buildRows({ msgs: kept, sessionId: sid, siteId: site, owner: agent.email, mailbox: agent.email, leadId, run, truncated, spam, at: new Date().toISOString() })
        try {
          // Looked at again just before writing: an enquiry may have made the lead meanwhile.
          if ((await onALead([customer])).has(customer)) { item.action = 'has_lead'; item.why = 'made meanwhile'; rep.wouldCreate--; res.wouldCreate--; continue }
          const { error: rErr } = await supabase.from('chat_logs').insert(built.rows)
          if (rErr) throw new Error(`rows: ${rErr.message}`)
          const message = convoLeadMessage({ firstSubject: kept[0]?.subject ?? '', mailbox: agent.email, messages: kept.length, run, possibleSpam: !!spam, firstBody: splitQuoted(firstIn.body).visible })
          const name = (firstIn.fromName || '').replace(/^["']|["']$/g, '').trim().slice(0, 80) || null
          const { error: lErr } = await supabase.from('leads').insert([{ id: leadId, site_id: site, name, email: customer, phone: null, message, created_at: firstIn.at || now.toISOString() }])
          if (lErr) {
            await supabase.from('chat_logs').delete().eq('session_id', sid)
            if (spam) await supabase.from('chat_logs').delete().eq('session_id', SPAM_CHECK_SESSION).eq('role', SPAM_CHECK_ROLE).like('message', `%"lead":"${leadId}"%`)
            throw new Error(`lead: ${lErr.message}`)
          }
          item.written = true; item.sessionId = sid
          rep.created++; res.created++; leads++
        } catch (e) {
          item.error = e instanceof Error ? e.message.slice(0, 200) : 'failed'
        }
        await sleep(300)
      }
    } catch (e) {
      rep.error = e instanceof Error ? e.message.slice(0, 200) : 'failed'
    }
    if (stoppedEarly) break
    lastDone = agent.email
  }
  res.cursor = lastDone
  res.cycleDone = !stoppedEarly && (queue.length === 0 || lastDone === queue[queue.length - 1]?.email)
  if (!dryRun) {
    await supabase.from('chat_logs').insert({
      site_id: REMINDER_SITE, session_id: CONVO_RUN_SESSION, role: CONVO_RUN_ROLE,
      message: JSON.stringify({ day, at: now.toISOString(), cursor: res.cursor, cycleDone: res.cycleDone, created: res.created,
        made: res.items.filter((i) => i.written).map((i) => i.sessionId), agents: res.agents.length, stopped: res.stopped ?? null, run }),
    })
  }
  return res
}
