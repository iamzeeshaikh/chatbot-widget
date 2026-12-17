// Speed-to-lead ladder — loads, decides (lib/speedladdercore.ts), sends.
// Cron every minute (/api/crm/speed-ladder). Packaging and ZeeDesk only.
//
// Load per run (measured shape, both desks together): chat_logs `user`/`admin`
// rows of the desks' sites from the last 70 minutes (a few hundred at most),
// one lookup of earlier person replies for those sessions, `leads` created in
// the last 70 minutes, their quote-<id> rows, presence beats, and the ladder's
// own ledger for 3 hours. All bounded by time and paged; nothing per member.

import { supabase, fetchAllPages, inChunks, warnIfCapped } from './supabase'
import { REMINDER_SITE } from './reminders'
import { HARDCODED_ACCOUNTS, ownLeadsOnlyEmails } from './auth'
import { AGENT_DUTY_SITE } from './visitor'
import { workspaceSites } from './workspaces'
import { quoteSessionId } from './quoteintake'
import { CRM_NOT_A_LEAD_ROLE } from './crm'
import { sendPushToMember } from './push'
import { teamLeads } from './teamlead'
import { CRM_OPP_ALERT_ROLE, inQuiet } from './oppalerts'
import {
  planLadder, pushCopy, ownerMailCopy, isHumanReplyRow, itemUrl, STALE_MIN,
  type LadderItem, type LadderPlan,
} from './speedladdercore'
import { deskBaseUrl, deskLabel, mailOwner } from './ownermail'

export const LADDER_SESSION = 'zeeops-speed-ladder'
const DESKS = ['packaging', 'zeedesk'] as const
type Desk = (typeof DESKS)[number]
const WINDOW_MS = (STALE_MIN + 10) * 60_000
const ONLINE_MS = 2.5 * 60_000
const LEAD_TAG = /^\[(Custom Quote|Checkout|Reorder)\] /

export interface LadderRun {
  ok: boolean
  dry: boolean
  now: string
  quiet: boolean
  items: { kind: string; id: string; ws: string; site: string; ageMin: number; answered: boolean }[]
  would: { step: number; key: string; to: string[] }[]
  sent: { step: number; key: string; to: string[]; devices?: number; email?: boolean; error?: string }[]
  skipped: { key: string; why: string }[]
  errors: string[]
}

async function siteNames(): Promise<Map<string, string>> {
  const { data } = await supabase.from('sites').select('site_id, name')
  return new Map((data ?? []).map((r) => [String(r.site_id), String(r.name ?? r.site_id)]))
}

async function loadChats(ws: Desk, now: number, names: Map<string, string>): Promise<LadderItem[]> {
  const sites = workspaceSites(ws)
  const since = new Date(now - WINDOW_MS).toISOString()
  const rows = await fetchAllPages<{ session_id: string; site_id: string; role: string; message: string; created_at: string }>(
    () => supabase.from('chat_logs').select('session_id, site_id, role, message, created_at')
      .in('site_id', sites).in('role', ['user', 'admin']).gte('created_at', since)
      .order('created_at', { ascending: true }).order('id', { ascending: true }),
    20_000)
  warnIfCapped(`speed ladder chats (${ws})`, rows.length, 20_000)
  const by = new Map<string, typeof rows>()
  for (const r of rows) {
    if (r.session_id.startsWith('quote-')) continue
    by.set(r.session_id, [...(by.get(r.session_id) ?? []), r])
  }
  // Only chats no person has EVER answered: this ladder is about the first reply.
  const candidates = [...by.entries()].filter(([, rs]) => !rs.some((r) => r.role === 'admin') && rs.some((r) => r.role === 'user' && r.message !== '(session started)'))
  const answeredBefore = new Set<string>()
  if (candidates.length) {
    // Existence only, so a page of 1000 rows per chunk is ample (a chunk is
    // 150 sessions that have no person reply in the last hour).
    const ids = candidates.map(([s]) => s)
    const earlier = await inChunks<{ session_id: string }>(ids, (chunk) => supabase.from('chat_logs').select('session_id').in('session_id', chunk).in('role', ['admin', CRM_NOT_A_LEAD_ROLE]).limit(1000))
    if (earlier.error) throw new Error(`earlier replies: ${earlier.error.message}`)
    for (const r of earlier.data) answeredBefore.add(String(r.session_id))
  }
  const out: LadderItem[] = []
  for (const [sid, rs] of candidates) {
    if (answeredBefore.has(sid)) continue
    const firstUser = rs.find((r) => r.role === 'user' && r.message !== '(session started)')!
    const lastUser = [...rs].reverse().find((r) => r.role === 'user' && r.message !== '(session started)')!
    out.push({
      kind: 'chat', id: sid, ws, siteId: firstUser.site_id, siteName: names.get(firstUser.site_id) ?? firstUser.site_id,
      name: 'A visitor', text: String(lastUser.message ?? '').replace(/\s+/g, ' ').slice(0, 160),
      since: utcIso(firstUser.created_at), answered: false,
    })
  }
  return out
}

async function loadLeads(ws: Desk, now: number, names: Map<string, string>): Promise<LadderItem[]> {
  const sites = workspaceSites(ws)
  const since = new Date(now - WINDOW_MS).toISOString()
  const { data: leads, error } = await supabase.from('leads').select('id, site_id, name, email, message, created_at')
    .in('site_id', sites).gte('created_at', since).order('created_at', { ascending: true }).limit(500)
  if (error) throw new Error(`leads: ${error.message}`)
  const tagged = (leads ?? []).filter((l) => LEAD_TAG.test(String(l.message ?? '')))
  if (!tagged.length) return []
  const sessions = tagged.map((l) => quoteSessionId(String(l.id)))
  const got = await inChunks<{ session_id: string; role: string; message: string }>(sessions, (chunk) => supabase.from('chat_logs').select('session_id, role, message')
    .in('session_id', chunk).in('role', ['crm_email', 'crm_wa_out', 'crm_call', 'admin', CRM_NOT_A_LEAD_ROLE]).limit(1000))
  if (got.error) throw new Error(`lead replies: ${got.error.message}`)
  const rows = got.data
  const answered = new Set<string>()
  const closed = new Set<string>()
  for (const r of rows) {
    if (r.role === CRM_NOT_A_LEAD_ROLE) closed.add(r.session_id)
    else if (isHumanReplyRow(r.role, r.message)) answered.add(r.session_id)
  }
  return tagged.map((l) => {
    const sid = quoteSessionId(String(l.id))
    const body = String(l.message ?? '').replace(LEAD_TAG, '').replace(/\s+/g, ' ').trim()
    return {
      kind: 'lead' as const, id: String(l.id), ws, siteId: String(l.site_id), siteName: names.get(String(l.site_id)) ?? String(l.site_id),
      name: String(l.name || l.email || 'A customer'), text: body.slice(0, 160),
      since: utcIso(String(l.created_at)), answered: answered.has(sid), closed: closed.has(sid),
    }
  })
}

/** Stored timestamps may be naive UTC. */
function utcIso(ts: string): string {
  return new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(ts) ? ts : `${ts}Z`).toISOString()
}

async function onlineMembers(ws: Desk, now: number): Promise<string[]> {
  const { data } = await supabase.from('active_visitors').select('page_url, last_seen')
    .eq('site_id', AGENT_DUTY_SITE).gte('last_seen', new Date(now - 15 * 60_000).toISOString()).limit(500)
  const out = new Set<string>()
  for (const b of data ?? []) {
    try {
      const o = JSON.parse(b.page_url ?? '{}')
      const ms = new Date(utcIso(String(b.last_seen))).getTime()
      if (o?.ws === ws && o?.email && now - ms < ONLINE_MS) out.add(String(o.email).toLowerCase())
    } catch { /* skip */ }
  }
  // Own-leads-only members are left out, as from every workspace broadcast:
  // the push names a customer whose lead is not theirs.
  try { const skip = await ownLeadsOnlyEmails(ws); for (const e of skip) out.delete(e) } catch { /* fail open */ }
  return [...out]
}

/** Team leads and admins of one desk. */
async function deskLeads(ws: Desk): Promise<string[]> {
  const [{ data }, leads] = await Promise.all([supabase.from('members').select('email, role, workspace').eq('workspace', ws), teamLeads()])
  const out = new Set<string>()
  for (const m of data ?? []) {
    const e = String(m.email ?? '').toLowerCase()
    if (e && (m.role === 'admin' || leads.has(e))) out.add(e)
  }
  for (const a of HARDCODED_ACCOUNTS) if (a.workspace === ws) out.add(a.email.toLowerCase())
  return [...out]
}

async function loadLedger(now: number): Promise<{ keys: Set<string>; lastOwnerMailAt: Partial<Record<Desk, string>>; lastBeatAt: number }> {
  const rows = await fetchAllPages<{ message: string; created_at: string }>(
    () => supabase.from('chat_logs').select('message, created_at')
      .eq('site_id', REMINDER_SITE).eq('session_id', LADDER_SESSION).eq('role', CRM_OPP_ALERT_ROLE)
      .gte('created_at', new Date(now - 3 * 3_600_000).toISOString()).order('created_at', { ascending: true }),
    10_000)
  const keys = new Set<string>()
  const lastOwnerMailAt: Partial<Record<Desk, string>> = {}
  let lastBeatAt = 0
  for (const r of rows) {
    try {
      const o = JSON.parse(r.message)
      if (o?.k) keys.add(String(o.k))
      if (o?.kind === 'beat') lastBeatAt = Math.max(lastBeatAt, new Date(String(o.at ?? r.created_at)).getTime())
      if (o?.step === 15 && (o.ws === 'packaging' || o.ws === 'zeedesk')) lastOwnerMailAt[o.ws as Desk] = String(o.at ?? r.created_at)
    } catch { /* skip */ }
  }
  return { keys, lastOwnerMailAt, lastBeatAt }
}

export async function runSpeedLadder(opts: { dry?: boolean; now?: Date } = {}): Promise<LadderRun> {
  const nowD = opts.now ?? new Date()
  const now = nowD.getTime()
  const dry = !!opts.dry
  const quiet = inQuiet(nowD)
  const run: LadderRun = { ok: true, dry, now: nowD.toISOString(), quiet, items: [], would: [], sent: [], skipped: [], errors: [] }

  const names = await siteNames()
  const items: LadderItem[] = []
  for (const ws of DESKS) {
    try { items.push(...await loadChats(ws, now, names)) } catch (e) { run.errors.push(`chats ${ws}: ${e instanceof Error ? e.message : e}`) }
    try { items.push(...await loadLeads(ws, now, names)) } catch (e) { run.errors.push(`leads ${ws}: ${e instanceof Error ? e.message : e}`) }
  }
  run.items = items.map((it) => ({ kind: it.kind, id: it.id, ws: it.ws, site: it.siteId, ageMin: Math.round((now - new Date(it.since).getTime()) / 6000) / 10, answered: it.answered }))
  const ledger = await loadLedger(now)
  const { plans, skipped } = planLadder({ now: nowD, items, sent: ledger.keys, quiet, lastOwnerMailAt: ledger.lastOwnerMailAt })
  run.skipped = skipped

  const recipients = new Map<string, string[]>()
  const who = async (p: LadderPlan): Promise<string[]> => {
    const k = `${p.step}:${p.item.ws}`
    if (!recipients.has(k)) recipients.set(k, p.step === 0 ? await onlineMembers(p.item.ws, now) : p.step === 5 ? await deskLeads(p.item.ws) : [])
    return recipients.get(k)!
  }

  // Pushes (steps 0 and 5), one ledger row each, claimed before the send.
  for (const p of plans.filter((x) => x.step !== 15)) {
    const to = await who(p)
    if (dry) { run.would.push({ step: p.step, key: p.key, to }); continue }
    const { error } = await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: LADDER_SESSION, role: CRM_OPP_ALERT_ROLE, message: JSON.stringify({ k: p.key, step: p.step, ws: p.item.ws, to, at: nowD.toISOString() }) })
    if (error) { run.errors.push(`${p.key}: ${error.message}`); continue }
    const copy = pushCopy(p, nowD)
    let devices = 0
    for (const email of to) {
      try { devices += await sendPushToMember(email, p.item.ws, { title: copy.title, body: copy.body, url: itemUrl(p.item), tag: `ladder-${p.item.id}`, sticky: p.step === 5 }) }
      catch (e) { run.errors.push(`${p.key} → ${email}: ${e instanceof Error ? e.message : e}`) }
    }
    run.sent.push({ step: p.step, key: p.key, to, devices })
  }

  // The owner: one email per desk per run with every item now due.
  for (const ws of DESKS) {
    const due = plans.filter((x) => x.step === 15 && x.item.ws === ws)
    if (!due.length) continue
    const mail = ownerMailCopy(deskLabel(ws), deskBaseUrl(ws), due, nowD)
    if (dry) { for (const p of due) run.would.push({ step: 15, key: p.key, to: ['owner'] }); continue }
    const { error } = await supabase.from('chat_logs').insert(due.map((p) => ({ site_id: REMINDER_SITE, session_id: LADDER_SESSION, role: CRM_OPP_ALERT_ROLE, message: JSON.stringify({ k: p.key, step: 15, ws, at: nowD.toISOString() }) })))
    if (error) { run.errors.push(`owner ${ws}: ${error.message}`); continue }
    const r = await mailOwner(ws, mail)
    if (!r.ok) {
      run.errors.push(`owner email ${ws}: ${r.error}`)
      await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: LADDER_SESSION, role: CRM_OPP_ALERT_ROLE, message: JSON.stringify({ k: `ownerfail:${ws}:${nowD.toISOString()}`, kind: 'ladder-owner-failed', error: r.error, at: nowD.toISOString() }) })
    }
    for (const p of due) run.sent.push({ step: 15, key: p.key, to: [r.to ?? 'owner'], email: r.ok, ...(r.error ? { error: r.error } : {}) })
  }

  // A heartbeat the health watch reads: the ladder ran. About once an hour,
  // to keep the row count small (lib/healthwatch.ts alarms after 2 hours).
  if (!dry && now - ledger.lastBeatAt > 55 * 60_000) {
    await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: LADDER_SESSION, role: CRM_OPP_ALERT_ROLE, message: JSON.stringify({ k: `beat:${nowD.toISOString()}`, kind: 'beat', items: items.length, plans: plans.length, at: nowD.toISOString() }) })
  }
  run.ok = run.errors.length === 0
  return run
}
