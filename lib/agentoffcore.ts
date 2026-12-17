// "Off for new leads" — the switch an admin flips on the Members / Team screen
// (ported from WizPack's "Takes leads" switch, lib/leavecore.ts there).
// Pure rules, no DB: lib/agentoff.ts stores and reads, lib/quotebot.ts skips.
//
// It replaces the hard-coded AGENTS_AWAY map that used to sit in
// lib/quotebot.ts, with EXACTLY its meaning and nothing else: an agent who is
// off gets no NEW lead dealt to them by the quote bot until the time given
// (or until switched back, when no time is given). Leads they already hold
// stay theirs. The even daily split among everyone else is untouched, and with
// no switch rows at all the pick is the one the bot always made.
//
// STORAGE (no DDL, CLAUDE.md §3): one `crm_agent_off` row per change on the
// reserved zeeops-crm site, session zeeops-crm-agent-off,
//   { email, off: true, until: ISO | null, by, at, note? }  or  { email, off: false, by, at }.
// Newest row per agent wins; older rows are the audit trail.

export const CRM_AGENT_OFF_ROLE = 'crm_agent_off'
export const AGENT_OFF_SESSION = 'zeeops-crm-agent-off'
/** The furthest ahead an end time may be set (a typo like 2072 must not park a person forever). */
export const MAX_OFF_DAYS = 120

export interface AgentOffEntry { email: string; until: string | null; by?: string; at?: string; note?: string }

/** One stored row → what it sets for whom. `entry: null` = taking new leads again. */
export function parseAgentOffRow(message: string | null | undefined): { email: string; entry: AgentOffEntry | null } | undefined {
  if (!message) return undefined
  try {
    const o = JSON.parse(message)
    const email = String(o?.email ?? '').trim().toLowerCase()
    if (!email.includes('@')) return undefined
    if (o.off !== true) return { email, entry: null }
    const until = typeof o.until === 'string' && !isNaN(Date.parse(o.until)) ? new Date(Date.parse(o.until)).toISOString() : null
    return {
      email,
      entry: {
        email, until,
        ...(typeof o.by === 'string' ? { by: o.by } : {}),
        ...(typeof o.at === 'string' ? { at: o.at } : {}),
        ...(typeof o.note === 'string' && o.note.trim() ? { note: o.note.trim().slice(0, 200) } : {}),
      },
    }
  } catch { return undefined }
}

/** Rows oldest-first → each agent's current switch (newest row wins; "on" removes it). */
export function foldAgentOff(rowsAscending: { message: string | null }[]): Map<string, AgentOffEntry> {
  const out = new Map<string, AgentOffEntry>()
  for (const r of rowsAscending) {
    const p = parseAgentOffRow(r.message)
    if (!p) continue
    if (p.entry) out.set(p.email, p.entry)
    else out.delete(p.email)
  }
  return out
}

/**
 * Is this agent off for new leads at `now`? The same test the old
 * `isAway()` made against AGENTS_AWAY (`now < until`), plus "no end time" =
 * off until switched back. An end time in the past means taking leads again,
 * with no row needing to be written.
 */
export function isOffAt(off: ReadonlyMap<string, AgentOffEntry>, agent: string, now: Date = new Date()): boolean {
  const e = off.get(agent.trim().toLowerCase())
  if (!e) return false
  return e.until === null || now.getTime() < Date.parse(e.until)
}

/**
 * The quote bot's pick order for an unassigned lead — moved here verbatim from
 * lib/quotebot.ts so it can be tested: drop anyone off, then fewest new leads
 * today, then fewest this week. Array.prototype.sort is stable, so ties keep
 * the roster order, exactly as before.
 */
export function orderBotCandidates(
  agents: readonly string[],
  tally: ReadonlyMap<string, { day: number; week: number }>,
  isOff: (agent: string) => boolean,
): string[] {
  return [...agents].filter((a) => !isOff(a)).sort((a, b) => {
    const x = tally.get(a)!, y = tally.get(b)!
    return (x.day - y.day) || (x.week - y.week)
  })
}

/** Why this end time cannot be saved, or null. `null` until = until switched back. */
export function offUntilError(until: string | null, now: Date = new Date()): string | null {
  if (until === null) return null
  const t = Date.parse(until)
  if (isNaN(t)) return 'Pick a valid end date and time.'
  if (t <= now.getTime()) return 'That end time has already passed.'
  if (t - now.getTime() > MAX_OFF_DAYS * 86_400_000) return `Pick an end time within ${MAX_OFF_DAYS} days, or leave it open until switched back.`
  return null
}

// ── Moving an agent's open leads (admin-triggered only) ─────────────────────
export interface MoveReceiver { email: string; /** assigned_sites; empty = every site of the workspace. */ sites: string[] }
export interface MoveLead { key: string; siteId: string }

/**
 * Spread `leads` evenly over `receivers`: each lead to the receiver who works
 * its site and has the fewest so far, ties by email — stable, so the preview
 * and the confirmed move give the same plan for the same input.
 */
export function planMove(leads: MoveLead[], receivers: MoveReceiver[], from: string): { key: string; to: string | null }[] {
  const me = from.trim().toLowerCase()
  const pool = receivers.filter((r) => r.email.trim().toLowerCase() !== me)
  const tally = new Map<string, number>()
  const out: { key: string; to: string | null }[] = []
  for (const l of [...leads].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))) {
    const el = pool.filter((r) => r.sites.length === 0 || r.sites.includes(l.siteId))
    if (!el.length) { out.push({ key: l.key, to: null }); continue }
    const pick = [...el].sort((a, b) => {
      const ta = tally.get(a.email.toLowerCase()) ?? 0, tb = tally.get(b.email.toLowerCase()) ?? 0
      if (ta !== tb) return ta - tb
      return a.email.toLowerCase() < b.email.toLowerCase() ? -1 : 1
    })[0]
    const k = pick.email.toLowerCase()
    tally.set(k, (tally.get(k) ?? 0) + 1)
    out.push({ key: l.key, to: k })
  }
  return out
}

/** "Off for new leads until 20 Dec, 6:00 am" / "Off for new leads until switched back" / "Taking new leads". */
export function offLabel(e: AgentOffEntry | null | undefined, now: Date, fmt: (iso: string) => string): string {
  if (!e) return 'Taking new leads'
  if (e.until === null) return 'Off for new leads until switched back'
  if (Date.parse(e.until) <= now.getTime()) return 'Taking new leads'
  return `Off for new leads until ${fmt(e.until)}`
}
