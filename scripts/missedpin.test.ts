// "Missed — reply now" pin (owner, 16 Dec 2026): leads ZeeOps filed late sit
// at the top of the leads list until the first email goes to the customer.
// Run: npm run test:missedpin
import assert from 'node:assert/strict'
import { parseMissedPin, pinStillOpen, missedFirst } from '../lib/missedleadcore.ts'
import { byDueAsc, parseCrmTask } from '../lib/tasks.ts'
import { CRM_ROLES } from '../lib/crm.ts'

// Parsing: on/off rows, junk ignored.
const pin = parseMissedPin(JSON.stringify({ on: true, by: 'packaging@zeeops.dev', at: '2026-12-16T14:00:00.000Z', reason: 'Bcc to info@' }))
assert.deepEqual(pin, { on: true, by: 'packaging@zeeops.dev', at: '2026-12-16T14:00:00.000Z', reason: 'Bcc to info@' })
assert.equal(parseMissedPin(JSON.stringify({ on: false, by: 'x', at: '2026-12-16T15:00:00Z' }))?.on, false)
assert.equal(parseMissedPin('not json'), null)
assert.equal(parseMissedPin(JSON.stringify({ on: 'yes', at: 'x' })), null)
assert.equal(parseMissedPin(null), null)

// Clears on the first outbound email AFTER the pin, not before it.
assert.equal(pinStillOpen(pin, []), true)
assert.equal(pinStillOpen(pin, ['2026-12-14T19:12:37.000Z']), true, 'an older email does not clear it')
assert.equal(pinStillOpen(pin, ['2026-12-16T14:05:00.000Z']), false, 'a reply after the pin clears it')
assert.equal(pinStillOpen(pin, ['2026-12-16T14:05:00']), false, 'naive-UTC timestamps read as UTC')
assert.equal(pinStillOpen({ ...pin!, on: false }, []), false, 'cleared by hand')
assert.equal(pinStillOpen(null, []), false)

// Sort: pinned first, the rest untouched, stable inside each half.
const rows = [
  { id: 'a', created_at: '2026-12-16' }, { id: 'b', created_at: '2026-12-15', missed: { at: 'x' } },
  { id: 'c', created_at: '2026-12-14' }, { id: 'd', created_at: '2026-12-05', missed: { at: 'x' } },
]
assert.deepEqual(missedFirst(rows).map((r) => r.id), ['b', 'd', 'a', 'c'])
const none: { id: string; missed?: { at: string } }[] = [{ id: 'a' }, { id: 'b' }]
assert.equal(missedFirst(none), none, 'no pins: the same array back')

// Urgent tasks sort above older overdue ones; the flag survives a round trip.
const t = (id: string, due: string, urgent?: boolean) => parseCrmTask(JSON.stringify({ id, title: id, type: 'email', due_at: due, assignee: 'a', status: 'open', created_by: 'x', created_at: due, ...(urgent ? { urgent } : {}) }))!
const sorted = [t('old', '2026-12-01T00:00:00Z'), t('missed', '2026-12-16T14:00:00Z', true), t('mid', '2026-12-10T00:00:00Z')].sort(byDueAsc)
assert.deepEqual(sorted.map((x) => x.id), ['missed', 'old', 'mid'])
assert.equal(t('plain', '2026-12-01T00:00:00Z').urgent, undefined)

// Registered as a control role, so the row never shows as a chat message.
assert.ok((CRM_ROLES as readonly string[]).includes('crm_missed'))
console.log('missedpin: all assertions passed')
