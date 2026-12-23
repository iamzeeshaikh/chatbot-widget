// Who can receive a call right now: the reads behind /calls/ready and the ring
// list of an incoming call (server only; the rules are lib/callready.ts).
// Packaging + ZeeDesk. Small reads: the workspace's members, the last 15
// minutes of duty beats and phone reports, team leads, display names.

import { supabase } from './supabase'
import { HARDCODED_ACCOUNTS, type Member } from './auth'
import { isJobsOnly } from './jobsonly'
import { canSeeAllLeads } from './teamlead'
import { storedMemberNames } from './membername'
import { agentDisplayName } from './agentname'
import { loadPhonePresence, type PhonePresence } from './phonepresence'
import { orderRingable, readiness, alertsLabel, ringWhy, MAX_RING_LEGS, type ReadyKind } from './callready'
import type { Workspace } from './workspaces'

/** Every member of the workspace, in the order the database returns them, then the built-in account. */
export async function workspaceRingCandidates(ws: Workspace): Promise<{ email: string; role: string }[]> {
  const { data, error } = await supabase.from('members').select('email, role').eq('workspace', ws).limit(2000)
  if (error) throw new Error(`members: ${error.message}`)
  const out = (data ?? []).map((m) => ({ email: String(m.email ?? '').trim().toLowerCase(), role: String(m.role ?? '') })).filter((m) => m.email)
  const builtin = HARDCODED_ACCOUNTS.find((a) => a.workspace === ws)?.email?.toLowerCase()
  if (builtin && !out.some((m) => m.email === builtin)) out.push({ email: builtin, role: 'admin' })
  return out
}

/** The browsers an incoming call rings now (lib/callready.ts orderRingable). Throws on a failed read. */
export async function ringableNow(ws: Workspace, nowMs = Date.now(), presence?: PhonePresence): Promise<string[]> {
  const [people, pres] = await Promise.all([workspaceRingCandidates(ws), presence ? Promise.resolve(presence) : loadPhonePresence(ws, nowMs)])
  return orderRingable(people.map((p) => p.email), pres.phones, nowMs, { skip: isJobsOnly, max: MAX_RING_LEGS })
}

export interface CallReadyRow {
  email: string
  name: string
  admin: boolean
  kind: ReadyKind
  canRing: boolean | null
  label: string
  detail: string
  alerts: string
  lastSeen: string | null
  /** Would a NEW caller ring them now, and if not why. */
  rings: boolean
  why: string
}

export interface CallReady {
  at: string
  /** 'all' = everyone, 'self' = only the viewer. */
  scope: 'all' | 'self'
  rows: CallReadyRow[]
  max: number
  /** How many browsers a new call rings now, out of how many people. */
  rung: number
  people: number
}

export async function loadCallReady(member: Member, nowMs = Date.now()): Promise<CallReady> {
  const ws = member.workspace
  const [people, presence, names, seesAll] = await Promise.all([
    workspaceRingCandidates(ws),
    loadPhonePresence(ws, nowMs),
    storedMemberNames().catch(() => new Map<string, string>()),
    canSeeAllLeads(member).catch(() => false),
  ])
  const rung = orderRingable(people.map((p) => p.email), presence.phones, nowMs, { skip: isJobsOnly, max: MAX_RING_LEGS })
  const self = member.email.trim().toLowerCase()
  const scope: CallReady['scope'] = seesAll ? 'all' : 'self'
  const rows: CallReadyRow[] = []
  for (const p of people) {
    if (scope === 'self' && p.email !== self) continue
    const jobsOnly = isJobsOnly(p.email)
    if (jobsOnly && p.email !== self) continue
    const ph = presence.phones.get(p.email) ?? null
    const lastSeenMs = presence.seen.get(p.email) ?? 0
    const r = readiness({ lastSeenMs, phone: ph }, nowMs)
    const why = ringWhy(p.email, rung, r, jobsOnly)
    rows.push({
      email: p.email, name: names.get(p.email) || agentDisplayName(p.email), admin: p.role === 'admin',
      kind: r.kind, canRing: r.canRing, label: r.label, detail: r.detail,
      alerts: alertsLabel(ph, nowMs), lastSeen: lastSeenMs ? new Date(lastSeenMs).toISOString() : null,
      rings: !why, why,
    })
  }
  const order: Record<ReadyKind, number> = { phone_off: 0, mic_blocked: 1, unknown: 2, ready: 3, closed: 4 }
  rows.sort((a, b) => (order[a.kind] - order[b.kind]) || a.name.localeCompare(b.name))
  return { at: new Date(nowMs).toISOString(), scope, rows, max: MAX_RING_LEGS, rung: rung.length, people: people.filter((p) => !isJobsOnly(p.email)).length }
}
