// The Opportunities alert sweep — loads, decides (lib/oppalerts.ts), sends.
// PACKAGING AND ZEEDESK, one run per workspace (ZeeDesk joined 2026-12-18 —
// owner: ZeeDesk gets whatever packaging gets). Each run reads its own
// workspace's data as that workspace's admin, writes its own ledger session
// and pushes only its own members, so nothing here can reach a sports device
// or cross from one desk to the other. Sports is never a run (OPP_WORKSPACES).
//
// Runs every 5 minutes from Vercel Cron (vercel.json). Each run:
//   1. reads the Opportunities data as the packaging admin sees it — the same
//      cached loader the page uses, so an agent's push says what the page says;
//   2. reads the packaging members and their display names;
//   3. reads the ledger of alerts already sent (keys, 45 days);
//   4. asks planAlerts() what is owed now;
//   5. for each plan: writes the ledger row FIRST, then pushes (claim-then-send
//      — a crash between the two loses one push rather than repeating it).
//   6. an agent with NO push device (never pressed the dashboard bell) gets
//      the same alert as an email in their own inbox instead, sent through
//      their connected Gmail (owner, 2026-10-22: "turn Steve's on yourself" —
//      a browser subscription cannot be made for someone else, their mailbox
//      can). No connected Gmail either → recorded as unreachable, not lost
//      silently.
// `?dry=1` runs 1–4 and returns the plans without writing or pushing.

import { supabase, fetchAllPages, warnIfCapped } from './supabase'
import { REMINDER_SITE } from './reminders'
import { HARDCODED_ACCOUNTS, type Member } from './auth'
import { storedMemberNames } from './membername'
import { agentDisplayName } from './agentname'
import { sendPushToMember } from './push'
import { connectionFor, googleConfig, sendEmail } from './gmail'
import { loadOpportunities } from './opportunityload'
import type { Workspace } from './workspaces'
import { agentKey } from './opportunities'
import {
  CRM_OPP_ALERT_ROLE, OPP_ALERT_SESSION, planAlerts, uniqueByKey,
  type AgentInfo, type AgentCounts, type WaitingLead, type Plan, type Held,
} from './oppalerts'

/** The desks that get these alerts. Sports is deliberately absent. */
export const OPP_WORKSPACES = ['packaging', 'zeedesk'] as const
export type OppWorkspace = (typeof OPP_WORKSPACES)[number]

/** Packaging keeps the session it always had, so its ledger is untouched. */
export function oppAlertSession(ws: OppWorkspace): string {
  return ws === 'packaging' ? OPP_ALERT_SESSION : 'zeedesk-opp-alerts'
}

/** The built-in admin of each desk: every site of the desk is in its scope. */
export function deskAdmin(ws: OppWorkspace): Member {
  return ws === 'packaging'
    ? { id: 'builtin:packaging@zeeops.dev', email: 'packaging@zeeops.dev', workspace: 'packaging', role: 'admin', assigned_sites: [] }
    : { id: 'builtin:admin@zeedesk.dev', email: 'admin@zeedesk.dev', workspace: 'zeedesk', role: 'admin', assigned_sites: [] }
}

const LEDGER_DAYS = 45
const LEDGER_CAP = 20_000

export interface OppAlertRun {
  ok: boolean
  workspace: OppWorkspace
  dry: boolean
  now: string
  pktTime: string
  agents: { email: string; name: string; role: string; devices?: number }[]
  counts: Record<string, AgentCounts>
  /** `devices` = push endpoints reached; `email` = also (or instead) delivered to the agent's inbox. */
  sent: (Plan & { devices: number; email?: boolean; unreachable?: string })[]
  would: Plan[]
  held: Held[]
  alreadySent: number
  errors: string[]
}

async function loadLedger(ws: OppWorkspace): Promise<Set<string>> {
  const since = new Date(Date.now() - LEDGER_DAYS * 86_400_000).toISOString()
  const rows = await fetchAllPages<{ message: string; created_at: string }>(
    () => supabase.from('chat_logs').select('message, created_at')
      .eq('site_id', REMINDER_SITE).eq('session_id', oppAlertSession(ws)).eq('role', CRM_OPP_ALERT_ROLE)
      .gte('created_at', since).order('created_at', { ascending: true }),
    LEDGER_CAP)
  warnIfCapped(`opp alerts ledger (${ws})`, rows.length, LEDGER_CAP)
  const out = new Set<string>()
  for (const r of rows) { try { const o = JSON.parse(r.message); if (o?.k) out.add(String(o.k)) } catch { /* skip */ } }
  return out
}

async function claim(p: Plan, now: Date, ws: OppWorkspace): Promise<string | null> {
  const { error } = await supabase.from('chat_logs').insert({
    site_id: REMINDER_SITE, session_id: oppAlertSession(ws), role: CRM_OPP_ALERT_ROLE,
    message: JSON.stringify({ k: p.key, kind: p.kind, to: p.to, title: p.title, body: p.body, url: p.url, at: now.toISOString() }),
  })
  return error?.message ?? null
}

export async function packagingAgents(): Promise<AgentInfo[]> {
  return workspaceAgents('packaging')
}

/** One desk's members (and its built-in admin), with display names. */
export async function workspaceAgents(ws: OppWorkspace): Promise<AgentInfo[]> {
  const [{ data }, names] = await Promise.all([
    supabase.from('members').select('email, role, workspace'),
    storedMemberNames(),
  ])
  const out: AgentInfo[] = []
  for (const m of data ?? []) {
    if (m.workspace !== ws || !m.email) continue
    const email = String(m.email).toLowerCase()
    out.push({ email, key: agentKey(email), name: names.get(email) || agentDisplayName(email), role: m.role === 'admin' ? 'admin' : 'standard' })
  }
  // The desk's built-in admin account can hold a push subscription too.
  for (const a of HARDCODED_ACCOUNTS) {
    if (a.workspace !== ws) continue
    out.push({ email: a.email.toLowerCase(), key: agentKey(a.email), name: names.get(a.email.toLowerCase()) || 'Admin', role: 'admin' })
  }
  return out
}

const PUBLIC_BASE = (process.env.NEXT_PUBLIC_BASE_URL || 'https://chat.zeeops.dev').replace(/\/$/, '')
const ZEEDESK_BASE = 'https://app.zeedesk.dev'
/** Where a desk's links open, and what its emails call it. */
export function deskBase(ws: Workspace): string { return ws === 'zeedesk' ? ZEEDESK_BASE : PUBLIC_BASE }
export function deskName(ws: Workspace): string { return ws === 'zeedesk' ? 'ZeeDesk' : 'ZeeOps' }

// No push device for this agent: put the alert in their own inbox, from their
// own connected Gmail (a note to self — the only mailbox we can send from on
// their behalf). Gmail on a phone rings for it, which is the point.
export async function emailFallback(p: Pick<Plan, 'to' | 'title' | 'body' | 'url'>, alsoPushed = false, ws: Workspace = 'packaging'): Promise<{ email?: boolean; unreachable?: string }> {
  const base = deskBase(ws)
  const name = deskName(ws)
  const cfg = googleConfig(base)
  if (!cfg) return { unreachable: 'Google OAuth is not configured' }
  const conn = await connectionFor(p.to)
  if (!conn) return { unreachable: 'no push device and no connected Gmail' }
  const link = `${base}${p.url}`
  try {
    await sendEmail(p.to, cfg, {
      from: p.to, to: p.to,
      subject: `${name}: ${p.title}`,
      body: alsoPushed
        ? `${p.body}\n\nOpen: ${link}`
        : `${p.body}\n\nOpen: ${link}\n\n(Notifications are not turned on in your ${name} dashboard — click the bell there to also get these as push alerts.)`,
    })
    return { email: true }
  } catch (e) {
    return { unreachable: `email failed: ${e instanceof Error ? e.message : String(e)}` }
  }
}

export async function runOppAlerts(opts: { dry?: boolean; now?: Date; ws?: OppWorkspace } = {}): Promise<OppAlertRun> {
  const now = opts.now ?? new Date()
  const dry = !!opts.dry
  const ws: OppWorkspace = opts.ws ?? 'packaging'
  const pkt = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Karachi', dateStyle: 'medium', timeStyle: 'short' }).format(now)
  const result: OppAlertRun = { ok: true, workspace: ws, dry, now: now.toISOString(), pktTime: pkt, agents: [], counts: {}, sent: [], would: [], held: [], alreadySent: 0, errors: [] }

  // The numbers come from the same loader the page uses, read as the desk's
  // own admin so every site of that desk (and no other) is in scope.
  const [data, agents, ledger] = await Promise.all([loadOpportunities(deskAdmin(ws)), workspaceAgents(ws), loadLedger(ws)])

  const counts = new Map<string, AgentCounts>()
  const bump = (key: string | null, f: keyof AgentCounts) => {
    const k = key ?? ''
    const c = counts.get(k) ?? { waiting: 0, hot: 0, invoices: 0 }
    c[f]++
    counts.set(k, c)
  }
  for (const i of data.waiting) bump(i.owner, 'waiting')
  for (const i of data.hot) bump(i.owner, 'hot')
  for (const i of data.invoices) bump(i.owner, 'invoices')
  for (const i of data.noHuman) {
    const k = i.owner ?? ''
    const c = counts.get(k) ?? { waiting: 0, hot: 0, invoices: 0 }
    c.noHuman = (c.noHuman ?? 0) + 1
    counts.set(k, c)
  }
  for (const i of data.drafts ?? []) {
    const k = i.owner ?? ''
    const c = counts.get(k) ?? { waiting: 0, hot: 0, invoices: 0 }
    c.drafts = (c.drafts ?? 0) + 1
    counts.set(k, c)
  }
  const waiting: WaitingLead[] = data.waiting.map((i) => ({ id: i.id, name: i.name, owner: i.owner, hours: i.hours ?? 0, since: i.lastLineAt ?? i.createdAt }))
  const noHuman: WaitingLead[] = data.noHuman.map((i) => ({ id: i.id, name: i.name, owner: i.owner, hours: i.hours ?? 0, since: i.createdAt, ...(i.draftAt !== undefined ? { draft: true } : {}) }))

  const { plans, held } = planAlerts({
    now, agents, counts, waiting, noHuman, sent: ledger,
    monthLabel: data.monthLabel,
    leaderboard: data.leaderboard.map((r) => ({ key: r.agent, name: r.name, wonCount: r.wonCount, wonUsd: r.wonUsd })),
  })
  const todo = uniqueByKey(plans)
  result.agents = agents.map((a) => ({ email: a.email, name: a.name, role: a.role }))
  result.counts = Object.fromEntries(counts)
  result.held = held
  result.alreadySent = plans.length - todo.length + [...ledger].filter((k) => k.startsWith('morning:') && k.endsWith(now.toISOString().slice(0, 10))).length

  if (dry) { result.would = todo; return result }

  const roleOf = new Map(agents.map((a) => [a.email.toLowerCase(), a.role]))
  for (const p of todo) {
    const err = await claim(p, now, ws)
    if (err) { result.errors.push(`${p.key}: ${err}`); continue }
    try {
      const devices = await sendPushToMember(p.to, ws, { title: p.title, body: p.body, url: p.url, tag: `opp-${p.kind}-${p.to}`, sticky: p.kind !== 'morning' })
      // An agent gets every alert in their inbox as well as on their devices
      // (owner, 2026-11-19: Steve turned the bell on, the emails stopped, and he
      // took that for a fault). Admins keep email as the fallback only: their
      // escalations are many, and dev@ is the mailbox the quote intake reads.
      const isAgent = roleOf.get(p.to.toLowerCase()) === 'standard'
      if (devices > 0 && !isAgent) { result.sent.push({ ...p, devices }); continue }
      const mail = await emailFallback(p, devices > 0, ws)
      // A failed copy to the inbox is not a failed alert when a device got it.
      result.sent.push(devices > 0 ? { ...p, devices, ...(mail.email ? { email: true } : {}) } : { ...p, devices: 0, ...mail })
    } catch (e) {
      result.errors.push(`${p.key}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  result.ok = result.errors.length === 0
  return result
}
