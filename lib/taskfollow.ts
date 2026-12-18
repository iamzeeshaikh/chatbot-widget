// A lead's open tasks follow the lead's owner (WizPack 17 Dec 2026; ZeeOps and
// ZeeDesk 18 Dec 2026 — never sports, whose dashboard was not asked for it).
//
// A CSR had a task pending in her name on the Tasks page; clicking the customer
// answered "This lead belongs to another agent", and the lead was not in her
// list. The lead had been moved to a colleague (the mail sweep gives a lead to
// whoever emailed the customer from Gmail; a team lead or the admin moves one by
// hand) and the bot's "Review and send the first reply" task had stayed behind
// with the first owner: 27 open tasks were like that, and the new owner never
// saw them, because the Tasks page lists a person's tasks by assignee.
//
// The rule, applied by setAssignment (lib/assignment.ts), so every way a lead
// changes hands gets it: when a lead gets an owner, its open tasks that were the
// OWNER'S job go to the new owner.
//   - a task the bot made is always the owner's job;
//   - a task held by anybody who has owned this lead was theirs as its owner.
// A task a person gave to somebody who never owned the lead (a team lead keeping
// one for themselves, an admin) was given on purpose and stays where it is.
// Unassigning a lead moves nothing: there is nobody to give the work to.
//
// Append-only like every task change: one new revision per task, by
// TASK_FOLLOW_BY, so the timeline reads "Task reassigned to <new owner>".
// An unwatched leftover would otherwise sit in the old owner's Tasks list.

import { supabase } from './supabase'
import { CRM_TASK_ROLE } from './tasks'
import { siteWorkspace, workspaceKind } from './workspaces'
import { ASSIGNMENT, TASK_FOLLOW_BY, lc, tasksToFollow } from './taskfollowcore'

export { TASK_FOLLOW_BY, tasksToFollow } from './taskfollowcore'

/**
 * Move the lead's open owner-tasks to its new owner. Called after the
 * assignment row is written. Never throws: an owner change must not fail
 * because a task could not be moved (the stored-vs-visible check reports any
 * task left behind in the logs). Returns how many tasks moved.
 */
export async function followTasksToOwner(sessionId: string, siteId: string, next: string | null): Promise<number> {
  if (!sessionId || !lc(next)) return 0
  const ws = siteWorkspace(siteId)
  if (!ws || workspaceKind(ws) !== 'packaging') return 0
  try {
    const { data, error } = await supabase.from('chat_logs').select('role, message')
      .eq('session_id', sessionId).in('role', [ASSIGNMENT, CRM_TASK_ROLE])
      .order('created_at', { ascending: true }).order('id', { ascending: true }).range(0, 1999)
    if (error) throw new Error(error.message)
    const rows = (data ?? []) as { role: string; message: string }[]
    if (!rows.some((r) => r.role === CRM_TASK_ROLE)) return 0
    const move = tasksToFollow(rows, next!)
    const now = new Date().toISOString()
    let n = 0
    for (const t of move) {
      const { error: wErr } = await supabase.from('chat_logs').insert({
        site_id: siteId, session_id: sessionId, role: CRM_TASK_ROLE,
        message: JSON.stringify({ ...t, assignee: lc(next), updated_by: TASK_FOLLOW_BY, updated_at: now }),
      })
      if (wErr) console.error('[taskfollow] task not moved:', sessionId, t.id, wErr.message)
      else n++
    }
    return n
  } catch (e) {
    console.error('[taskfollow] failed (non-fatal):', sessionId, e instanceof Error ? e.message : e)
    return 0
  }
}
