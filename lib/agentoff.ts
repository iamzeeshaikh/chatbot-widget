// "Off for new leads": storage (rules in lib/agentoffcore.ts). `crm_agent_off`
// rows on the reserved zeeops-crm site, session zeeops-crm-agent-off; newest
// per agent wins, older rows are the audit trail. Server only.

import { supabase, fetchAllPagesSerial, warnIfCapped } from './supabase'
import { REMINDER_SITE } from './reminders'
import { CRM_AGENT_OFF_ROLE, AGENT_OFF_SESSION, foldAgentOff, type AgentOffEntry } from './agentoffcore'

export * from './agentoffcore'

const ROW_CAP = 20_000
let cache: { at: number; value: Map<string, AgentOffEntry> } | null = null

/** Every agent's current switch. Cached 30s per instance; `fresh` skips the cache. */
export async function loadAgentOff(fresh = false): Promise<Map<string, AgentOffEntry>> {
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.value
  const rows = await fetchAllPagesSerial<{ message: string }>(() => supabase.from('chat_logs').select('message')
    .eq('site_id', REMINDER_SITE).eq('session_id', AGENT_OFF_SESSION).eq('role', CRM_AGENT_OFF_ROLE)
    .order('created_at', { ascending: true }).order('id', { ascending: true }), ROW_CAP)
  warnIfCapped('agent-off switches', rows.length, ROW_CAP)
  const value = foldAgentOff(rows)
  cache = { at: Date.now(), value }
  return value
}

/**
 * The same, but a failed read is an EMPTY map (everyone takes new leads — the
 * behaviour before the switch existed) rather than a stalled bot run. Logged.
 */
export async function loadAgentOffSafe(): Promise<Map<string, AgentOffEntry>> {
  try { return await loadAgentOff() } catch (e) {
    console.error('[agentoff] could not read the off-for-new-leads switches; treating everyone as taking leads:', e instanceof Error ? e.message : e)
    return new Map()
  }
}

/** Switch an agent off (until = ISO time, or null = until switched back) or back on. */
export async function setAgentOff(email: string, off: boolean, by: string, opts: { until?: string | null; note?: string } = {}): Promise<void> {
  const row = off
    ? { email: email.trim().toLowerCase(), off: true, until: opts.until ?? null, by, ...(opts.note?.trim() ? { note: opts.note.trim().slice(0, 200) } : {}) }
    : { email: email.trim().toLowerCase(), off: false, by }
  const { error } = await supabase.from('chat_logs').insert({
    site_id: REMINDER_SITE, session_id: AGENT_OFF_SESSION, role: CRM_AGENT_OFF_ROLE,
    message: JSON.stringify({ ...row, at: new Date().toISOString() }),
  })
  if (error) throw new Error(error.message)
  cache = null
}
