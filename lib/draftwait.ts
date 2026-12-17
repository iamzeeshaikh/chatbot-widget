// Bot drafts nobody sent: the loader behind the Pending drafts list and the
// Tasks list's red "Draft waiting 24h" mark, and the 24h / 48h re-alert run
// from the opp-alerts cron (every 5 minutes). Ported from WizPack
// (lib/draftwait.ts, owner 16 Dec 2026: "if a CSR forgets a bot draft there
// must be a reminder and the team lead must see it as pending"), 2026-12-18.
// PACKAGING AND ZEEDESK only: drafts on any other site are never read.
//
// Nothing here writes to a lead or reaches a customer: the alert is a push to
// the lead's CURRENT owner and a `crm_reminder` ledger row on the reserved
// zeeops-crm site (claimed BEFORE the push). Quiet hours hold the push (no
// ledger row), so it goes at the first run after 12:00 PKT.

import { supabase, fetchAllPages, fetchAllPagesSerial, warnIfCapped } from './supabase'
import { CRM_BOT_DRAFT_ROLE, foldDrafts, type BotDraft } from './botdraft'
import { CRM_NOT_A_LEAD_ROLE } from './crm'
import { parseNotALead } from './notalead'
import { currentStateForIds } from './leadstate'
import { siteWorkspace, workspaceKind, workspaceSites } from './workspaces'
import { sendPushToMember } from './push'
import { CRM_REMINDER_ROLE, REMINDER_SITE, LEDGER_SESSION, parseLedger } from './reminders'
import { chunks } from './bulk'
import { isTestSubmission } from './quoteintake'
import { inQuiet } from './oppalerts'
import { decideDraftAlert, draftAgeHours, draftAlertCopy, draftKindLabel, draftWaitStage } from './draftwaitcore'

const DRAFT_WINDOW_DAYS = 30
const DRAFT_ROW_CAP = 20000
const CACHE_MS = 60_000

export interface PendingDraft {
  draftId: string
  leadId: string
  siteId: string
  siteName: string
  leadName: string
  /** Current owner, '' when unowned. */
  owner: string
  step: BotDraft['step']
  kind: string
  at: string
  ageHours: number
  /** 0 under 24h, 1 = 24h+, 2 = 48h+. */
  stage: 0 | 1 | 2
}

let cache: { at: number; list: PendingDraft[] } | null = null

const DESK_SITES = () => [...workspaceSites('packaging'), ...workspaceSites('zeedesk')]

/** Every bot draft still pending on a packaging or ZeeDesk lead, not on a lead
 *  marked not-a-lead, with its current owner. Cached a minute. */
export async function loadPendingDrafts(opts: { fresh?: boolean; now?: Date; maxAgeMs?: number } = {}): Promise<PendingDraft[]> {
  if (!opts.fresh && cache && Date.now() - cache.at < (opts.maxAgeMs ?? CACHE_MS)) return cache.list
  const now = opts.now ?? new Date()
  const since = new Date(now.getTime() - DRAFT_WINDOW_DAYS * 864e5).toISOString()
  const rows = await fetchAllPages<{ session_id: string; site_id: string; role: string; message: string }>(() => supabase
    .from('chat_logs').select('session_id, site_id, role, message, created_at')
    .eq('role', CRM_BOT_DRAFT_ROLE).in('site_id', DESK_SITES()).gte('created_at', since)
    .order('created_at', { ascending: true }).order('id', { ascending: true }), DRAFT_ROW_CAP)
  warnIfCapped('draftwait: drafts', rows.length, DRAFT_ROW_CAP)

  const bySession = new Map<string, { siteId: string; rows: { role: string; message: string }[] }>()
  for (const r of rows) {
    const ws = siteWorkspace(r.site_id)
    if (!ws || workspaceKind(ws) !== 'packaging') continue
    const cur = bySession.get(r.session_id) ?? { siteId: r.site_id, rows: [] }
    cur.rows.push({ role: r.role, message: r.message })
    bySession.set(r.session_id, cur)
  }
  const pending: { d: BotDraft; leadId: string; siteId: string }[] = []
  for (const [leadId, v] of bySession) {
    for (const d of foldDrafts(v.rows)) if (d.status === 'pending') pending.push({ d, leadId, siteId: v.siteId })
  }
  if (pending.length === 0) { cache = { at: Date.now(), list: [] }; return [] }

  const ids = [...new Set(pending.map((p) => p.leadId))]
  const marked = new Set<string>()
  for (const chunk of chunks(ids, 200)) {
    const marks = await fetchAllPagesSerial<{ session_id: string; message: string }>(() => supabase.from('chat_logs')
      .select('session_id, message, created_at').eq('role', CRM_NOT_A_LEAD_ROLE).in('session_id', chunk)
      .order('created_at', { ascending: true }).order('id', { ascending: true }), 20000)
    const last = new Map<string, boolean>()
    for (const m of marks) { const p = parseNotALead(m.message); if (p) last.set(m.session_id, p.spam) }
    for (const [sid, spam] of last) if (spam) marked.add(sid)
  }
  const names = new Map<string, string>()
  const quoteIds = ids.filter((i) => i.startsWith('quote-')).map((i) => i.slice(6))
  for (const chunk of chunks(quoteIds, 200)) {
    const { data } = await supabase.from('leads').select('id, name, email, phone').in('id', chunk)
    for (const l of data ?? []) {
      if (isTestSubmission(String(l.name ?? ''), String(l.email ?? ''), String(l.phone ?? ''), '')) marked.add(`quote-${l.id}`)
      names.set(`quote-${l.id}`, String(l.name || l.email || ''))
    }
  }
  const live = pending.filter((p) => !marked.has(p.leadId))
  const liveIds = [...new Set(live.map((p) => p.leadId))]
  const [states, { data: siteRows }] = await Promise.all([currentStateForIds(liveIds), supabase.from('sites').select('site_id, name')])
  const siteNames = new Map((siteRows ?? []).map((s) => [String(s.site_id), String(s.name ?? s.site_id)]))
  const list = live.map(({ d, leadId, siteId }): PendingDraft => ({
    draftId: d.id, leadId, siteId, siteName: siteNames.get(siteId) ?? siteId,
    leadName: names.get(leadId) || d.to || 'Unnamed lead',
    owner: (states.get(leadId)?.owner ?? '').trim().toLowerCase(),
    step: d.step, kind: draftKindLabel(d), at: d.at,
    ageHours: draftAgeHours(d.at, now), stage: draftWaitStage(d.at, now),
  })).sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
  cache = { at: Date.now(), list }
  return list
}

export interface DraftWaitResult {
  pending: number
  sent: { draftId: string; leadId: string; to: string; stage: 1 | 2; title: string }[]
  skipped: Record<string, number>
  unowned: { draftId: string; leadId: string; ageHours: number }[]
  held: number
  errors: string[]
}

/** The 24h / 48h re-alert. `dryRun` neither writes nor pushes. */
export async function runDraftWaitAlerts(now = new Date(), opts: { dryRun?: boolean } = {}): Promise<DraftWaitResult> {
  const out: DraftWaitResult = { pending: 0, sent: [], skipped: {}, unowned: [], held: 0, errors: [] }
  const drafts = await loadPendingDrafts({ fresh: true, now })
  out.pending = drafts.length
  const due = drafts.filter((d) => d.stage > 0)
  if (due.length === 0) return out

  const ledgerRows = await fetchAllPagesSerial<{ message: string; created_at: string }>(() => supabase.from('chat_logs')
    .select('message, created_at').eq('role', CRM_REMINDER_ROLE).eq('session_id', LEDGER_SESSION)
    .gte('created_at', new Date(now.getTime() - 14 * 864e5).toISOString()).ilike('message', '%"k":"draftwait:%')
    .order('created_at', { ascending: true }).order('id', { ascending: true }), 20000)
  const claimed = new Set<string>()
  const lastAt = new Map<string, number>()
  for (const r of ledgerRows) {
    const e = parseLedger(r.message)
    if (!e) continue
    claimed.add(e.k)
    const id = e.k.split(':')[1]
    const t = Date.parse(e.at) || 0
    if (t > (lastAt.get(id) ?? 0)) lastAt.set(id, t)
  }

  const quiet = inQuiet(now)
  // At most PER_RUN pushes per person per run (the rest go 5 minutes later):
  // the first run after deploy found 23 drafts already past 24 h.
  const PER_RUN = 5
  const perTo = new Map<string, number>()
  for (const d of due) {
    const dec = decideDraftAlert({ draftId: d.draftId, at: d.at, owner: d.owner, now, claimed, lastAlertAt: lastAt.get(d.draftId) })
    if (dec.action === 'skip') {
      out.skipped[dec.why] = (out.skipped[dec.why] ?? 0) + 1
      if (dec.why === 'unowned') out.unowned.push({ draftId: d.draftId, leadId: d.leadId, ageHours: d.ageHours })
      continue
    }
    if (quiet) { out.held++; continue }
    if ((perTo.get(dec.to) ?? 0) >= PER_RUN) { out.held++; continue }
    perTo.set(dec.to, (perTo.get(dec.to) ?? 0) + 1)
    const copy = draftAlertCopy(dec.stage, { who: d.leadName, site: d.siteName, kind: d.kind })
    if (opts.dryRun) { out.sent.push({ draftId: d.draftId, leadId: d.leadId, to: dec.to, stage: dec.stage, title: copy.title }); continue }
    const ws = siteWorkspace(d.siteId)
    if (!ws) { out.errors.push(`no workspace for ${d.siteId}`); continue }
    const { error } = await supabase.from('chat_logs').insert({
      site_id: REMINDER_SITE, session_id: LEDGER_SESSION, role: CRM_REMINDER_ROLE,
      message: JSON.stringify({ k: dec.key, kind: 'draftwait', to: dec.to, at: now.toISOString(), state: 'sent', draftId: d.draftId, leadId: d.leadId }),
    })
    if (error) { out.errors.push(`ledger write failed for ${dec.key}: ${error.message}`); continue }
    claimed.add(dec.key); lastAt.set(d.draftId, now.getTime())
    await sendPushToMember(dec.to, ws, {
      title: copy.title, body: copy.body, url: `/leads/${encodeURIComponent(d.leadId)}`, tag: `draftwait-${d.draftId}`, sticky: true,
    }).catch((e) => { out.errors.push(`push failed for ${dec.key}: ${e instanceof Error ? e.message : e}`) })
    out.sent.push({ draftId: d.draftId, leadId: d.leadId, to: dec.to, stage: dec.stage, title: copy.title })
  }
  return out
}
