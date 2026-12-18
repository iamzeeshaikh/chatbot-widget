// Dialled calls (packaging /calls?tab=dialled): the pure core — which folded
// crm_call rows count as a call a member placed, the outcome, the 60-day
// window, and who sees which call. Run: npm run test:dialledcalls
import assert from 'node:assert/strict'
import { foldDialled, isDialledCall, dialledOutcome, scopeDialled, dialledTotals, RINGING_STALE_MS } from '../lib/dialledcallcore.ts'

const NOW = Date.parse('2026-12-19T12:00:00.000Z')
const SINCE = NOW - 60 * 86_400_000
const row = (session: string, created: string, msg: Record<string, unknown>, site = 'thepapercups') =>
  ({ session_id: session, site_id: site, created_at: created, message: JSON.stringify(msg) })
const STEVE = 'stevehayes@example.com'
const MARK = 'marktaylor@example.com'

// ── A softphone call: placed, ended, recording — three rows, one call ──────
const softphone = [
  row('quote-a', '2026-12-18T20:03:00Z', { sid: 'CA1', by: STEVE, at: '2026-12-18T20:03:00.000Z', status: 'ringing', via: 'browser' }),
  row('quote-a', '2026-12-18T20:06:10Z', { sid: 'CA1', by: STEVE, at: '2026-12-18T20:03:00.000Z', status: 'completed', duration: 184 }),
  // The recording row arrives last with every other field blank: it must not
  // blank the outcome, the agent or the duration.
  row('quote-a', '2026-12-18T20:06:12Z', { sid: 'CA1', by: '', at: '', status: '', recordingSid: 'RE1' }),
]
{
  const [c, ...rest] = foldDialled(softphone, SINCE)
  assert.equal(rest.length, 0, 'three rows fold into one call')
  assert.equal(c.by, STEVE)
  assert.equal(c.status, 'completed')
  assert.equal(c.duration, 184)
  assert.equal(c.recordingSid, 'RE1')
  assert.equal(c.via, 'browser')
  assert.equal(c.leadId, 'quote-a')
  assert.equal(dialledOutcome(c, NOW), 'answered')
}
// Same fold whatever order the rows come back in (the read is newest first).
assert.deepEqual(foldDialled([...softphone].reverse(), SINCE), foldDialled(softphone, SINCE))

// ── Inbound rows are never "dialled" ───────────────────────────────────────
const inbound = [
  row('quote-b', '2026-12-18T10:00:00Z', { sid: 'CA2', by: '', at: '2026-12-18T10:00:00Z', status: 'inbound_missed', duration: 0, to: '+1412' }),
  row('quote-b', '2026-12-18T10:01:00Z', { sid: 'CA3', by: '', at: '2026-12-18T10:01:00Z', status: 'voicemail', duration: 20, recordingSid: 'RE2' }),
  row('quote-b', '2026-12-18T10:02:00Z', { sid: 'CA4', by: '', at: '2026-12-18T10:02:00Z', status: 'inbound', duration: 60 }),
  // An inbound call an agent logged by hand: they took it, they did not dial it.
  row('quote-b', '2026-12-18T10:03:00Z', { sid: 'manual-x', by: MARK, at: '2026-12-18T10:03:00Z', status: 'talked', duration: 60, manual: true, direction: 'inbound' }),
  // A recording row whose call row is outside this read: nothing to name.
  row('quote-b', '2026-12-18T10:04:00Z', { sid: 'CA5', by: '', at: '', status: '', recordingSid: 'RE3' }),
  row('quote-b', '2026-12-18T10:05:00Z', { not: 'a call' }),
]
assert.equal(foldDialled(inbound, SINCE).length, 0)
assert.equal(isDialledCall({ status: 'inbound', by: STEVE }), false, 'an inbound status wins over a name')
assert.equal(isDialledCall({ status: 'no-answer', by: STEVE }), true)

// ── Logged by hand, and ring-my-mobile ─────────────────────────────────────
const others = foldDialled([
  row('quote-c', '2026-12-17T09:00:00Z', { sid: 'manual-y', by: MARK, at: '2026-12-17T09:00:00Z', status: 'left-voicemail', duration: 0, manual: true, direction: 'outbound' }),
  row('quote-d', '2026-12-17T08:00:00Z', { sid: 'CA6', by: MARK, at: '2026-12-17T08:00:00Z', status: 'ringing' }),
  row('quote-d', '2026-12-17T08:01:00Z', { sid: 'CA6', by: MARK, at: '2026-12-17T08:00:00Z', status: 'no-answer', duration: 0 }),
], SINCE)
assert.deepEqual(others.map((c) => [c.sid, c.via, c.logged]), [['manual-y', 'logged', true], ['CA6', 'phone', false]])
assert.equal(dialledOutcome(others[0], NOW), 'voicemail')
assert.equal(dialledOutcome(others[1], NOW), 'no-answer')

// ── The same sid on two leads stays two calls ──────────────────────────────
assert.equal(foldDialled([
  row('quote-e', '2026-12-18T08:00:00Z', { sid: 'CA7', by: STEVE, at: '2026-12-18T08:00:00Z', status: 'busy' }),
  row('quote-f', '2026-12-18T08:00:00Z', { sid: 'CA7', by: STEVE, at: '2026-12-18T08:00:00Z', status: 'busy' }),
], SINCE).length, 2)

// ── Window: a call older than 60 days is out; newest first ─────────────────
const windowed = foldDialled([
  row('quote-g', '2026-10-01T08:00:00Z', { sid: 'OLD', by: STEVE, at: '2026-10-01T08:00:00Z', status: 'completed', duration: 5 }),
  row('quote-g', '2026-12-01T08:00:00Z', { sid: 'MID', by: STEVE, at: '2026-12-01T08:00:00Z', status: 'failed' }),
  row('quote-g', '2026-12-15T08:00:00Z', { sid: 'NEW', by: 'SteveHayes@Example.com', at: '2026-12-15T08:00:00Z', status: 'canceled' }),
], SINCE)
assert.deepEqual(windowed.map((c) => c.sid), ['NEW', 'MID'])
assert.equal(windowed[0].by, STEVE, 'the agent is compared lower-case')
assert.equal(dialledOutcome(windowed[0], NOW), 'cancelled')
assert.equal(dialledOutcome(windowed[1], NOW), 'failed')

// ── A 'ringing' that never reported back reads as no outcome, not live ─────
assert.equal(dialledOutcome({ status: 'ringing', duration: 0, at: new Date(NOW - 60_000).toISOString() }, NOW), 'ringing')
assert.equal(dialledOutcome({ status: 'ringing', duration: 0, at: new Date(NOW - RINGING_STALE_MS - 1).toISOString() }, NOW), 'unknown')
assert.equal(dialledOutcome({ status: '', duration: 0, at: '' }, NOW), 'unknown')

// ── Who sees what ──────────────────────────────────────────────────────────
const all = [...foldDialled(softphone, SINCE), ...others]
assert.deepEqual(scopeDialled(all, { email: STEVE, isAdmin: false }).map((c) => c.sid), ['CA1'], 'a member sees only their own')
assert.deepEqual(scopeDialled(all, { email: ' SteveHayes@example.com ', isAdmin: false }).map((c) => c.sid), ['CA1'])
assert.deepEqual(scopeDialled(all, { email: STEVE, isAdmin: false }, MARK).map((c) => c.sid), ['CA1'], 'an agent filter cannot widen a member')
assert.equal(scopeDialled(all, { email: 'admin@example.com', isAdmin: true }).length, 3, 'an admin sees all')
assert.deepEqual(scopeDialled(all, { email: 'admin@example.com', isAdmin: true }, MARK).map((c) => c.sid), ['manual-y', 'CA6'])

// ── Totals ─────────────────────────────────────────────────────────────────
assert.deepEqual(dialledTotals(all, NOW), { calls: 3, answered: 1, seconds: 184 })

console.log('dialled calls: all assertions passed')
