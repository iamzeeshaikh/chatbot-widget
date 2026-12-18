// Missed calls (packaging + ZeeDesk, ported from WizPack 10 Dec 2026): the
// pure core — gating, filing input, idempotent task ids, callback detection,
// the per-lead fold and Log a call. Run: npm run test:missedcalls
import assert from 'node:assert/strict'
import {
  missedCallsApply, missedCallInput, missedCallMessage, callbackTaskId, buildCallbackTask, closedCallbackTask,
  openCallbackTasks, isCallbackCall, isMissedCall, foldCall, missedOnLead, openMissedCall, buildManualCall,
  MISSED_CALL_STATUS, CALLBACK_DUE_MINUTES,
} from '../lib/missedcallcore.ts'
import { parseCall, type CallEntry } from '../lib/call.ts'
import { collapseRevisions, parseCrmTask } from '../lib/tasks.ts'
import { isCallLeadMessage, isOutboundCallLeadMessage, leadSource, MISSED_CALL_LEAD_MESSAGE, OUTBOUND_CALL_LEAD_MESSAGE, QUOTE_TAG, isLikelySpamQuote } from '../lib/quoteintake.ts'

// ── Gate: packaging + ZeeDesk, never sports ────────────────────────────────
assert.equal(missedCallsApply('packaging'), true)
assert.equal(missedCallsApply('zeedesk'), true)
assert.equal(missedCallsApply('sports'), false, 'sports has calls but is never filed')
assert.equal(missedCallsApply(null), false)

// ── Filing input ───────────────────────────────────────────────────────────
assert.deepEqual(missedCallInput({ caller: 'whatsapp:+1 213 449 3746', called: '+14125047473', callSid: 'CA1' }),
  { ok: true, caller: '+1 213 449 3746', called: '+14125047473', sid: 'CA1' })
assert.equal(missedCallInput({ caller: '+12134493746', called: '+1412', callSid: '' }).ok, false)
assert.equal(missedCallInput({ caller: 'Anonymous', called: '+1412', callSid: 'CA1' }).ok, false)
assert.equal(missedCallInput({ caller: '+266696687', called: '+1412', callSid: 'CA1' }).ok, false)
assert.equal(missedCallInput({ caller: '+12134493746', called: '', callSid: 'CA1' }).ok, false)

// The row parses back as an inbound missed call with the dialled line.
const row = parseCall(missedCallMessage({ sid: 'CA1', at: '2026-12-18T10:00:00.000Z', to: '+14125047473' }))!
assert.equal(row.status, MISSED_CALL_STATUS)
assert.equal(row.by, '')
assert.equal(row.to, '+14125047473')
assert.equal(isMissedCall(row), true)

// The new-lead sentence is a CALL lead, not spam.
const leadMsg = `${QUOTE_TAG}${MISSED_CALL_LEAD_MESSAGE}`
assert.equal(isCallLeadMessage(leadMsg), true)
assert.equal(leadSource(leadMsg), 'call')
assert.equal(isLikelySpamQuote(MISSED_CALL_LEAD_MESSAGE, null), false)

// A lead the dial pad made for a number an agent typed is a CALL too (it wore
// the Quote badge until 19 Dec 2026 and the Overview's "Calls only" filter hid
// it). Exactly the sentence app/api/calls/target writes.
const dialled = `${QUOTE_TAG}${OUTBOUND_CALL_LEAD_MESSAGE}stevehayes@shopcardboardboxes.com dialled this number from the dial pad. This record was created for the call — nothing is known about where the number came from.`
assert.equal(leadSource(dialled), 'call')
assert.equal(isCallLeadMessage(dialled), true)
assert.equal(isOutboundCallLeadMessage(dialled), true)
assert.equal(isOutboundCallLeadMessage(leadMsg), false)
// Only with the tag: a chat visitor typing the words is still a chat.
assert.equal(leadSource('Outbound call: hello'), 'chat')
assert.equal(isLikelySpamQuote(dialled.slice(QUOTE_TAG.length), null), false)

// ── Callback task: deterministic id → retries collapse into ONE task ───────
assert.equal(callbackTaskId('CA123'), 't_call_CA123')
assert.equal(callbackTaskId('CA"1%'), 't_call_CA1')
const now = new Date('2026-12-18T10:00:00.000Z')
const t1 = buildCallbackTask({ sid: 'CA123', owner: 'Samir@Example.com', label: 'Jane', now })
assert.equal(t1.assignee, 'samir@example.com')
assert.equal(t1.type, 'call')
assert.equal(t1.status, 'open')
assert.equal(Date.parse(t1.due_at) - now.getTime(), CALLBACK_DUE_MINUTES * 60_000)
assert.match(t1.title, /Call back: missed call from Jane/)
const unowned = buildCallbackTask({ sid: 'CA9', owner: null, label: '', now })
assert.equal(unowned.assignee, '', 'no owner → unassigned, never routed')
assert.match(unowned.title, /a new caller/)
// A retried webhook writes the same id twice: one task.
const retry = buildCallbackTask({ sid: 'CA123', owner: 'samir@example.com', label: 'Jane', now: new Date(now.getTime() + 5000) })
const collapsed = collapseRevisions([{ message: JSON.stringify(t1) }, { message: JSON.stringify(retry) }])
assert.equal(collapsed.size, 1)
// Round-trips through the real task parser.
assert.equal(parseCrmTask(JSON.stringify(t1))?.id, 't_call_CA123')

// Closing: only open callback tasks; newest revision wins.
const other = { ...t1, id: 't_abc', title: 'Send artwork' }
const open = openCallbackTasks([t1, other, unowned])
assert.deepEqual(open.map((t) => t.id).sort(), ['t_call_CA123', 't_call_CA9'])
const closed = closedCallbackTask(t1, 'mark@example.com', now)
assert.equal(closed.status, 'done')
assert.equal(closed.completed_by, 'mark@example.com')
assert.deepEqual(openCallbackTasks([t1, closed]).map((t) => t.id), [])

// ── Callback detection ─────────────────────────────────────────────────────
const C = (o: Partial<CallEntry> & { sid: string; at: string }): CallEntry => ({ by: '', status: '', ...o })
assert.equal(isCallbackCall(C({ sid: 'a', at: '', by: 'samir@x.com', status: 'ringing' })), true, 'a call placed by an agent')
assert.equal(isCallbackCall(C({ sid: 'a', at: '', by: 'samir@x.com', status: 'no-answer', manual: true })), true, 'a logged call')
assert.equal(isCallbackCall(C({ sid: 'a', at: '', status: 'inbound', duration: 40 })), true, 'their next call was answered')
assert.equal(isCallbackCall(C({ sid: 'a', at: '', status: 'inbound', duration: 0 })), false)
assert.equal(isCallbackCall(C({ sid: 'a', at: '', status: 'voicemail', duration: 30 })), false)
assert.equal(isCallbackCall(C({ sid: 'a', at: '', status: MISSED_CALL_STATUS })), false)

// ── Fold: a voicemail after the ring-out shares the sid and wins ───────────
const missedRow = C({ sid: 'CA1', at: '2026-12-18T10:00:00Z', status: MISSED_CALL_STATUS, duration: 0, to: '+1412' })
const vmRow = C({ sid: 'CA1', at: '2026-12-18T10:00:40Z', status: 'voicemail', duration: 22, recordingSid: 'RE1' })
const recOnly = C({ sid: 'CA1', at: '', status: '', recordingSid: 'RE1' })
const folded = foldCall(foldCall(foldCall(undefined, missedRow), vmRow), recOnly)
assert.equal(folded.status, 'voicemail')
assert.equal(folded.duration, 22)
assert.equal(folded.to, '+1412')
assert.equal(folded.at, '2026-12-18T10:00:40Z')

// ── Per lead: repeat caller, callbacks, window ─────────────────────────────
const since = Date.parse('2026-10-19T00:00:00Z')
const calls: CallEntry[] = [
  C({ sid: 'old', at: '2026-09-01T10:00:00Z', status: MISSED_CALL_STATUS }), // outside 60 days
  C({ sid: 'm1', at: '2026-12-10T10:00:00Z', status: MISSED_CALL_STATUS }),
  C({ sid: 'cb', at: '2026-12-10T11:00:00Z', status: 'completed', by: 'samir@x.com', duration: 60 }),
  C({ sid: 'm2', at: '2026-12-17T09:00:00Z', status: 'voicemail', duration: 12 }),
]
const per = missedOnLead(calls, since)
assert.deepEqual(per.map((p) => p.call.sid), ['m1', 'm2'])
assert.equal(per[0].callback?.sid, 'cb', 'm1 was called back')
assert.equal(per[1].callback, null, 'm2 still waiting')
assert.equal(per[0].firstInbound, false, 'the September call opened the lead → repeat caller')
assert.equal(openMissedCall(calls, since)?.sid, 'm2')
// A logged call after m2 clears it.
const logged = buildManualCall({ outcome: 'talked', minutes: 3, note: 'Wants 500 mailers' }, 'mark@x.com', new Date('2026-12-17T10:00:00Z'), () => 0.123456)
assert.ok(logged.ok)
if (logged.ok) {
  assert.equal(logged.row.duration, 180)
  assert.equal(logged.row.manual, true)
  assert.match(logged.row.sid, /^manual-/)
  const parsed = parseCall(JSON.stringify(logged.row))!
  assert.equal(parsed.manual, true)
  assert.equal(parsed.note, 'Wants 500 mailers')
  assert.equal(openMissedCall([...calls, parsed], since), null, 'Log a call clears the missed call')
}

// ── Log a call validation ──────────────────────────────────────────────────
assert.equal(buildManualCall({}, 'a@x.com').ok, false)
assert.equal(buildManualCall({ outcome: 'inbound' }, 'a@x.com').ok, false, 'cannot fake an inbound status')
const na = buildManualCall({ outcome: 'no-answer', minutes: 5, direction: 'inbound' }, 'a@x.com')
assert.ok(na.ok && na.row.duration === 0 && na.row.direction === 'inbound', 'minutes only count when talked')
const huge = buildManualCall({ outcome: 'talked', minutes: 99999 }, 'a@x.com')
assert.ok(huge.ok && huge.row.duration === 600 * 60)

console.log('missed calls: all assertions passed')
