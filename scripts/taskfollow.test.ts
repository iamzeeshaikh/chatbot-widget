// A lead's open tasks follow its owner (lib/taskfollow.ts). Run: npm run test:taskfollow
import assert from 'node:assert/strict'
import { tasksToFollow } from '../lib/taskfollowcore'

const task = (o: Record<string, unknown>) => ({ role: 'crm_task', message: JSON.stringify({ title: 'x', type: 'email', due_at: '2026-12-18T05:00:00Z', status: 'open', created_at: '2026-12-16T12:31:00Z', ...o }) })
const own = (email: string) => ({ role: 'assignment', message: email })
const ids = (rows: { role: string; message: string }[], next: string) => tasksToFollow(rows, next).map((t) => t.id)

// The case from the floor: auto-assign gave the lead to Lewis, the bot gave her
// the task, the lead moved to Steve. The task goes with it.
assert.deepEqual(ids([own('lewis@x.com'), task({ id: 't1', assignee: 'lewis@x.com', created_by: 'zeeops-bot' }), own('steve@x.com')], 'steve@x.com'), ['t1'])
// Already the new owner's: nothing to write.
assert.deepEqual(ids([own('steve@x.com'), task({ id: 't1', assignee: 'steve@x.com', created_by: 'zeeops-bot' })], 'Steve@X.com'), [])
// The owner's own task follows; unassign in between (Zack -> nobody -> Gino -> Jack) changes nothing.
assert.deepEqual(ids([own('zack@x.com'), task({ id: 't1', assignee: 'zack@x.com', created_by: 'zack@x.com' }), own(''), own('gino@x.com'), own('jack@x.com')], 'jack@x.com'), ['t1'])
// A task a person gave to somebody who never owned the lead stays with them.
assert.deepEqual(ids([own('amy@x.com'), task({ id: 't1', assignee: 'lead@x.com', created_by: 'lead@x.com' }), own('bob@x.com')], 'bob@x.com'), [])
// Done and deleted tasks are history: never moved. Newest revision decides.
assert.deepEqual(ids([own('amy@x.com'), task({ id: 't1', assignee: 'amy@x.com', created_by: 'zeeops-bot' }), task({ id: 't1', assignee: 'amy@x.com', created_by: 'zeeops-bot', status: 'done' }),
  task({ id: 't2', assignee: 'amy@x.com', created_by: 'amy@x.com', deleted: true }), own('bob@x.com')], 'bob@x.com'), [])
// Unassigning moves nothing; a task with no assignee is left alone.
assert.deepEqual(ids([own('amy@x.com'), task({ id: 't1', assignee: 'amy@x.com', created_by: 'zeeops-bot' }), own('')], ''), [])
assert.deepEqual(ids([own('amy@x.com'), task({ id: 't1', assignee: '', created_by: 'amy@x.com' }), own('bob@x.com')], 'bob@x.com'), [])
// Undo of a move: the task comes back with the lead.
assert.deepEqual(ids([own('amy@x.com'), task({ id: 't1', assignee: 'amy@x.com', created_by: 'amy@x.com' }), own('bob@x.com'), task({ id: 't1', assignee: 'bob@x.com', created_by: 'amy@x.com' }), own('amy@x.com')], 'amy@x.com'), ['t1'])
// The costing person's task is theirs, not the owner's (ZeeOps costing sweep).
assert.deepEqual(ids([own('samir@x.com'), task({ id: 't1', assignee: 'samir@x.com', created_by: 'zeeops-bot', title: 'Enter the production cost for Ann — Hang Tags (open Costing)' }), own('mark@x.com')], 'mark@x.com'), [])
console.log('taskfollow: all passed')
