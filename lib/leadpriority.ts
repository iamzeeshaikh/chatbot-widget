// Lead priority — Low / Med / High, set by the agent from the leads table
// under the deal stage (asked for by the sports team, 2026-12-08; on every
// dashboard, feature 'priority'). The agent's own call: nothing sets it
// automatically and no behaviour hangs on it.
//
// Storage: a `crm_priority` control row on the lead's session, JSON
// { priority: 'low'|'med'|'high'|null, by, at }. Append-only, newest wins,
// null = cleared. A chat lead's other record (quote-<leadId>) gets the same
// mark, the way lib/leadtier.ts does it.

import { supabase, fetchAllPages, warnIfCapped } from './supabase'
import { writeControlRow } from './leadrecord'
import { CRM_PRIORITY_ROLE, CRM_NOTE_ROLE, type CrmNoteEntry } from './crm'
import { siblingSession } from './leadtier'
import { parseLeadPriority, LEAD_PRIORITY_LABEL, type LeadPriority, type LeadPriorityMark } from './leadprioritycore'

export * from './leadprioritycore'

/** The one writer: the crm_priority row(s) + a CRM note for the timeline. */
export async function writeLeadPriority(opts: {
  leadId: string; siteId: string; priority: LeadPriority | null; by: string
}): Promise<{ error: string | null; mark: LeadPriorityMark }> {
  const at = new Date().toISOString()
  const mark: LeadPriorityMark = { priority: opts.priority, by: opts.by, at }
  const { error } = await writeControlRow({
    sessionId: opts.leadId, siteId: opts.siteId, role: CRM_PRIORITY_ROLE, at, message: JSON.stringify(mark),
  })
  if (error) return { error, mark }
  const sib = await siblingSession(opts.leadId).catch(() => null)
  if (sib) await writeControlRow({ sessionId: sib, siteId: opts.siteId, role: CRM_PRIORITY_ROLE, at, message: JSON.stringify(mark) })
  const n: CrmNoteEntry = {
    id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    body: opts.priority ? `Priority: ${LEAD_PRIORITY_LABEL[opts.priority]}` : 'Priority cleared',
    author: opts.by, at,
  }
  await writeControlRow({ sessionId: opts.leadId, siteId: opts.siteId, role: CRM_NOTE_ROLE, at, message: JSON.stringify(n) })
  return { error: null, mark }
}

/** The current priority of one lead (either of its records; newest wins). */
export async function readLeadPriority(id: string): Promise<LeadPriorityMark | null> {
  const sib = await siblingSession(id).catch(() => null)
  const ids = sib ? [id, sib] : [id]
  const { data } = await supabase.from('chat_logs').select('message, created_at')
    .in('session_id', ids).eq('role', CRM_PRIORITY_ROLE)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1)
  const m = parseLeadPriority(data?.[0]?.message)
  return m && m.priority ? m : null
}

/** The current priority of every marked session on these sites (role-filtered
 *  and capped, CLAUDE.md §6). Newest row per session wins; null clears. */
export async function priorityBySession(siteIds: string[]): Promise<Map<string, LeadPriorityMark & { priority: LeadPriority }>> {
  const marks = new Map<string, LeadPriorityMark & { priority: LeadPriority }>()
  if (!siteIds.length) return marks
  const CAP = 50000
  const rows = await fetchAllPages<{ session_id: string; message: string; created_at: string }>(
    () => supabase.from('chat_logs').select('session_id, message, created_at')
      .in('site_id', siteIds).eq('role', CRM_PRIORITY_ROLE)
      .order('created_at', { ascending: true }).order('id', { ascending: true }),
    CAP,
  )
  warnIfCapped('leadpriority', rows.length, CAP)
  for (const r of rows) {
    const m = parseLeadPriority(r.message)
    if (!m) continue
    if (m.priority) marks.set(r.session_id, { ...m, priority: m.priority, at: m.at || String(r.created_at) })
    else marks.delete(r.session_id)
  }
  return marks
}
