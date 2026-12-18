// The pure half of lib/taskfollow.ts (which states the rule): which of a lead's
// open tasks go to its new owner. No database, so scripts/taskfollow.test.ts runs it.

import { CRM_TASK_ROLE, parseCrmTask, type CrmTaskEntry } from './tasks'
import { isRoleTask } from './nothinghiddencore'

export const TASK_FOLLOW_BY = 'zeeops-owner-follow'
export const ASSIGNMENT = 'assignment' // ASSIGNMENT_ROLE; lib/assignment.ts imports lib/taskfollow.ts
const BOT = 'zeeops-bot'
export const lc = (s: string | null | undefined) => String(s ?? '').trim().toLowerCase()

/** Which open tasks move to `next`. Pure: `rows` are the lead's assignment and
 *  crm_task rows, oldest first. */
export function tasksToFollow(rows: { role: string; message: string }[], next: string): CrmTaskEntry[] {
  const to = lc(next)
  if (!to) return []
  const pastOwners = new Set<string>()
  const tasks = new Map<string, CrmTaskEntry>()
  for (const r of rows) {
    if (r.role === ASSIGNMENT) { const o = lc(r.message); if (o) pastOwners.add(o) }
    else if (r.role === CRM_TASK_ROLE) { const t = parseCrmTask(r.message); if (t) tasks.set(t.id, t) }
  }
  const out: CrmTaskEntry[] = []
  for (const t of tasks.values()) {
    if (t.deleted || t.status !== 'open') continue
    const a = lc(t.assignee)
    if (!a || a === to) continue
    // Not the owner's job even when the bot made it: the costing person's
    // production-cost ask and a late lead's "check Gmail (dev@)" stay put —
    // the same rule the nothing-hidden check uses (isRoleTask).
    if (isRoleTask(t.title)) continue
    if (t.created_by === BOT || pastOwners.has(a)) out.push(t)
  }
  return out
}
