// The Trustpilot email after delivery — the sweep. Who is due and what it says
// live in lib/reviewaskcore.ts (pure, tested); this file reads the rows, picks
// the mailbox and sends.
//
// Run by /api/crm/review-ask (Vercel Cron, daily). Off unless
// TRUSTPILOT_ASK=on; `dryRun` works either way and writes and sends nothing.
//
// The mail goes out the way the customer's other emails did: from the agent
// mailbox that last emailed the lead (the lead's current assignee wins when
// their Gmail has an alias on the site — lib/leadsender.ts), through the same
// sendEmail() path and signature builder the quote bot uses. It lands on the
// lead's timeline as a crm_email, and the agent gets the usual notice.
//
// Never twice: a `crm_review_ask` row on the reserved site is CLAIMED before the
// send and marked sent/failed after it. A claim with no outcome is treated as
// sent — a crash mid-send must not produce a second email.
import { supabase, fetchAllPagesSerial, warnIfCapped } from './supabase'
import { REMINDER_SITE } from './reminders'
import { readSaleHistory, leadSitesFor } from './sales'
import { siteDomain, siteIdForSender } from './sitedomains'
import { siteWorkspace, type Workspace } from './workspaces'
import { unsubscribedSet } from './unsubscribe'
import { getAssignment } from './assignment'
import { currentSender } from './leadsender'
import { matchSiteAlias } from './sitealias'
import { buildSendSignature } from './sendsignature'
import { googleConfig, sendEmail, verifiedAliases, connectionFor, GmailAuthError, GmailRateError } from './gmail'
import { CRM_EMAIL_ROLE, parseCrmEmail, makeSnippet, newEmailId, type CrmEmailEntry } from './crmemail'
import { writeControlRow } from './leadrecord'
import { emailHtml } from './quotebotcore'
import { openPixelHtml } from './emailtrack'
import { noticeAgentOfBotEmail } from './botmailnotice'
import { pktDayKey } from './datetime'
import { trustpilotDomainForSite } from './trustpilot'
import {
  REVIEW_ASK_ROLE, REVIEW_ASK_SESSION, buildReviewAskEmail, foldMarkers, foldSaleHistory,
  parseReviewAskMarker, reviewAskDecision, type AskBasis, type ReviewAskMarker,
} from './reviewaskcore'

const WORKSPACES: Workspace[] = ['packaging', 'zeedesk']
/** Sends per run: a daily job, so a backlog drains over a few days, never in one burst. */
const MAX_SENDS_PER_RUN = 15
const MARKER_CAP = 20_000

/** Where a customer's mail client fetches the logo and the open pixel (never a ZeeOps host for ZeeDesk). */
function publicBase(ws: Workspace): string {
  if (ws === 'zeedesk') return 'https://chat.zeedesk.dev'
  return (process.env.NEXT_PUBLIC_BASE_URL || 'https://chat.zeeops.dev').replace(/\/$/, '')
}

export function reviewAskEnabled(): boolean {
  return String(process.env.TRUSTPILOT_ASK ?? '').trim().toLowerCase() === 'on'
}

export interface ReviewAskItem {
  saleId: string
  workspace: Workspace
  leadId: string | null
  siteId: string
  domain: string
  to: string
  basis: AskBasis
  refDay: string
  dueDay: string
  agent: string | null
  from: string | null
  state: 'would-send' | 'sent' | 'failed' | 'skipped'
  why?: string
}

export interface ReviewAskResult {
  enabled: boolean
  dryRun: boolean
  today: string
  rules: string
  checked: number
  due: number
  items: ReviewAskItem[]
  skipped: Record<string, number>
  errors: string[]
}

async function readMarkers(): Promise<ReviewAskMarker[]> {
  const rows = await fetchAllPagesSerial<{ message: string }>(() => supabase.from('chat_logs')
    .select('message').eq('site_id', REMINDER_SITE).eq('session_id', REVIEW_ASK_SESSION).eq('role', REVIEW_ASK_ROLE)
    .order('created_at', { ascending: true }).order('id', { ascending: true }), MARKER_CAP)
  warnIfCapped('review ask markers', rows.length, MARKER_CAP)
  return rows.map((r) => parseReviewAskMarker(r.message)).filter((m): m is ReviewAskMarker => !!m)
}

async function writeMarker(m: ReviewAskMarker): Promise<boolean> {
  const { error } = await writeControlRow({ sessionId: REVIEW_ASK_SESSION, siteId: REMINDER_SITE, role: REVIEW_ASK_ROLE, message: JSON.stringify(m) })
  if (error) console.error('[review-ask] marker write failed:', error)
  return !error
}

/** The mailbox the customer's emails on this lead came from: the newest outbound email, else the assignee. */
async function storedSender(leadId: string): Promise<{ agent: string; from: string | null } | null> {
  const { data } = await supabase.from('chat_logs').select('message')
    .eq('session_id', leadId).eq('role', CRM_EMAIL_ROLE)
    .order('created_at', { ascending: false }).limit(30)
  for (const r of data ?? []) {
    const e = parseCrmEmail(r.message)
    if (e && e.direction === 'outbound' && e.sentBy && e.from && !e.imported) return { agent: e.sentBy.toLowerCase(), from: e.from }
  }
  const owner = (await getAssignment(leadId))?.toLowerCase()
  return owner ? { agent: owner, from: null } : null
}

export async function runReviewAsk(opts: { dryRun: boolean; now?: Date }): Promise<ReviewAskResult> {
  const now = opts.now ?? new Date()
  const today = pktDayKey(now)
  const enabled = reviewAskEnabled()
  const result: ReviewAskResult = {
    enabled, dryRun: opts.dryRun, today,
    rules: 'delivered + 4 days, or shipped (never marked delivered) + 10 days; not more than 45 days past that; one per sale; same address at most once in 90 days',
    checked: 0, due: 0, items: [], skipped: {}, errors: [],
  }
  if (!enabled && !opts.dryRun) {
    result.errors.push('TRUSTPILOT_ASK is not "on" — nothing sent (use ?dryRun=1 to preview)')
    return result
  }
  const skip = (why: string) => { result.skipped[why] = (result.skipped[why] ?? 0) + 1 }

  const [markers, unsubscribed, siteRows] = await Promise.all([
    readMarkers(), unsubscribedSet(), supabase.from('sites').select('site_id, name'),
  ])
  const unsub = new Set(Array.from(unsubscribed, (e) => e.toLowerCase()))
  const history = foldMarkers(markers)
  const siteName = new Map((siteRows.data ?? []).map((r) => [String(r.site_id), String(r.name ?? '')]))

  const due: ReviewAskItem[] = []
  const customerOf = new Map<string, string>()
  for (const ws of WORKSPACES) {
    const timelines = Array.from(foldSaleHistory(await readSaleHistory(ws)).values()).filter((t) => !t.sale.deleted)
    for (const t of timelines) customerOf.set(t.sale.id, t.sale.customer)
    result.checked += timelines.length
    const sites = await leadSitesFor(timelines.map((t) => t.sale.leadId))
    for (const t of timelines) {
      const siteId = (t.sale.leadId && sites.get(t.sale.leadId)) || t.sale.siteId || null
      const d = reviewAskDecision(t, {
        today, workspace: ws, siteId,
        siteWorkspace: siteId ? siteWorkspace(siteId) : null,
        siteDomain: siteId ? siteDomain(siteId) : null,
        history, unsubscribed: unsub,
      })
      if (!d.ok) { skip(d.why); continue }
      due.push({
        saleId: t.sale.id, workspace: ws, leadId: t.sale.leadId, siteId: siteId!, domain: d.domain, to: d.to,
        basis: d.basis, refDay: d.refDay, dueDay: d.dueDay, agent: null, from: null, state: 'would-send',
      })
    }
  }
  // Oldest due first, so a backlog drains in order.
  due.sort((a, b) => a.dueDay.localeCompare(b.dueDay))
  result.due = due.length

  const cfg = opts.dryRun ? null : googleConfig(publicBase('packaging'))
  if (!opts.dryRun && !cfg) { result.errors.push('Google OAuth is not configured'); return result }
  const sentThisRun = new Set<string>()
  let sends = 0

  for (const item of due) {
    const out = (state: ReviewAskItem['state'], why?: string) => { result.items.push({ ...item, state, ...(why ? { why } : {}) }); if (state === 'skipped' && why) skip(why) }
    if (sentThisRun.has(item.to)) { out('skipped', 'address asked recently on another order'); continue }
    const stored = item.leadId ? await storedSender(item.leadId) : null
    if (!stored) { out('skipped', 'no mailbox has emailed this customer'); continue }
    item.agent = stored.agent
    item.from = stored.from
    // The brand the customer has been writing to. A lead filed under one site
    // but worked from another site's address (a UK customer on the .co.uk
    // alias of a .com lead) is asked about the brand on their emails — and when
    // that brand has no claimed profile, not asked at all.
    if (stored.from && !trustpilotDomainForSite(siteIdForSender(stored.from, item.siteId))) {
      out('skipped', 'sending brand has no Trustpilot profile'); continue
    }

    if (opts.dryRun) { out('would-send'); sentThisRun.add(item.to); continue }
    if (sends >= MAX_SENDS_PER_RUN) { out('skipped', 'run limit reached — next run'); continue }

    // ── live send ─────────────────────────────────────────────────────────────
    let agent = stored.agent, from = stored.from
    try {
      const conn = await connectionFor(agent)
      if (!conn || conn.revoked) { out('skipped', 'agent Gmail not connected'); continue }
      if (item.leadId && from) {
        // The lead's current assignee wins when their Gmail has an alias on the site.
        const s = await currentSender(item.leadId, item.siteId, agent, from, cfg!)
        agent = s.agent; from = s.from
      }
      // Never emailed from the CRM (assignee only): their alias on the sale's site.
      if (!from) from = matchSiteAlias(await verifiedAliases(agent, cfg!), item.siteId, siteName.get(item.siteId) ?? '')?.email ?? null
    } catch (e) {
      out('skipped', e instanceof GmailAuthError ? 'agent Gmail needs reconnecting' : 'could not read the agent mailbox')
      continue
    }
    if (!from) { out('skipped', 'no send-as address for this site'); continue }
    const brandSite = siteIdForSender(from, item.siteId)
    const domain = trustpilotDomainForSite(brandSite)
    if (!domain) { out('skipped', 'sending brand has no Trustpilot profile'); continue }
    item.agent = agent; item.from = from; item.domain = domain

    const mail = buildReviewAskEmail({ customer: customerOf.get(item.saleId), siteName: siteName.get(brandSite) ?? '', domain })
    const base = publicBase(item.workspace)
    const sig = await buildSendSignature({ memberEmail: agent, workspace: item.workspace, siteId: item.siteId, from, base })
    const emailId = newEmailId()
    const text = sig.text ? `${mail.text}\n\n${sig.text}` : mail.text
    const html = `${emailHtml(mail.text)}${sig.html}${item.leadId ? openPixelHtml(base, item.leadId, emailId) : ''}`
    const marker = { saleId: item.saleId, workspace: item.workspace, leadId: item.leadId, to: item.to, domain, agent, from }

    if (!(await writeMarker({ ...marker, state: 'claimed', at: new Date().toISOString() }))) { out('failed', 'marker write failed'); continue }
    let sent
    try {
      sent = await sendEmail(agent, cfg!, { from, to: item.to, subject: mail.subject, body: text, html })
    } catch (e) {
      const why = e instanceof GmailAuthError ? 'agent Gmail needs reconnecting' : (e instanceof Error ? e.message.slice(0, 200) : 'Gmail rejected the message')
      await writeMarker({ ...marker, state: 'failed', at: new Date().toISOString(), why })
      out('failed', why)
      result.errors.push(`${item.saleId}: ${why}`)
      if (e instanceof GmailRateError) break
      continue
    }
    sends++
    sentThisRun.add(item.to)
    const at = new Date().toISOString()
    await writeMarker({ ...marker, state: 'sent', at, emailId })
    if (item.leadId) {
      const entry: CrmEmailEntry = {
        id: emailId, sentBy: agent, from, to: item.to, subject: mail.subject, body: text, html,
        snippet: makeSnippet(mail.text), at, gmailId: sent.id, threadId: sent.threadId, messageId: sent.messageId,
        direction: 'outbound', bot: true,
      }
      await writeControlRow({ sessionId: item.leadId, siteId: item.siteId, role: CRM_EMAIL_ROLE, message: JSON.stringify(entry) })
      await noticeAgentOfBotEmail({ agent, kind: 'review_ask', customer: item.to, subject: mail.subject, siteId: item.siteId, sessionId: item.leadId })
    }
    out('sent')
  }
  return result
}
