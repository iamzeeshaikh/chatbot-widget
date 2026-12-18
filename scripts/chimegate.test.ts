// Alert sound gate (lib/chimegate.ts): one ring per event per browser, bursts
// debounced into one sound, failed polls change nothing, held-back events.
// Run: npm run test:chimegate
import assert from 'node:assert/strict'
import {
  decideChime, parseLedger, emptyLedger, countKey, unheard, addPending, visitorStep, visitorIdsOf,
  CHIME_GAP_MS, CHIME_KEY_TTL_MS, CHIME_MAX_KEYS, CHIME_MAX_PENDING, type ChimeLedger,
} from '../lib/chimegate.ts'

const T = 1_800_000_000_000

// ── One event = one sound ───────────────────────────────────────────────────
let l: ChimeLedger = emptyLedger()
let d = decideChime(l, ['v:a'], T)
assert.equal(d.ring, true, 'a first arrival rings')
assert.deepEqual(d.fresh, ['v:a'])
l = d.next
d = decideChime(l, ['v:a'], T + 60_000)
assert.equal(d.ring, false, 'the same arrival seen again (another poll, another tab) does not ring')
assert.deepEqual(d.fresh, [])

// ── Several events in one moment = ONE sound (debounce) ─────────────────────
l = emptyLedger()
d = decideChime(l, ['v:1', 'v:2', 'v:3'], T)
assert.equal(d.ring, true); assert.deepEqual(d.fresh, ['v:1', 'v:2', 'v:3'])
l = d.next
d = decideChime(l, ['m:1:2026-12-16T10:00:00Z'], T + 1000); assert.equal(d.ring, false, 'within the gap: absorbed'); l = d.next
d = decideChime(l, ['r:lead9:x'], T + CHIME_GAP_MS - 1); assert.equal(d.ring, false, 'still within the gap'); l = d.next
assert.ok('m:1:2026-12-16T10:00:00Z' in l.keys && 'r:lead9:x' in l.keys, 'absorbed events are remembered')
d = decideChime(l, ['r:lead9:x'], T + 10_000); assert.equal(d.ring, false, 'an absorbed event never rings later')
d = decideChime(l, ['v:4'], T + CHIME_GAP_MS); assert.equal(d.ring, true, 'a new event at the gap rings')
d = decideChime(emptyLedger(), ['v:x', 'v:x', ''], T)
assert.deepEqual(d.fresh, ['v:x'], 'duplicates and blanks inside one call')
assert.ok(CHIME_GAP_MS < 5000, 'the gap is shorter than the 5 s visitor poll: separate arrivals still ring')

// All pollers of a throttled hidden tab firing in the same instant
l = emptyLedger(); let rings = 0
for (const keys of [['v:a', 'v:b'], ['m:a:1'], ['p:c'], ['r:l:1'], ['w#3@1']]) { d = decideChime(l, keys, T + 5); l = d.next; if (d.ring) rings++ }
assert.equal(rings, 1, 'all pollers firing together make one sound')

// ── Tabs sharing the ledger (the Web Lock serialises them) ──────────────────
let shared = JSON.stringify(emptyLedger())
const tab = (keys: string[], at: number) => { const r = decideChime(parseLedger(shared), keys, at); shared = JSON.stringify(r.next); return r.ring }
assert.equal(tab(['v:z'], T), true, 'tab A rings')
assert.equal(tab(['v:z'], T + 200), false, 'tab B (top bar or dashboard) same visitor: silent')
assert.equal(tab(['v:z'], T + 70_000), false, 'a hidden tab polling a minute later: still silent')

// ── A visitor who drops out for a missed ping and comes back ────────────────
l = decideChime(emptyLedger(), ['v:flap'], T).next
assert.equal(decideChime(l, ['v:flap'], T + 65_000).ring, false)

// ── Visitor list steps (the caller's own known set) ─────────────────────────
let s = visitorStep(null, ['a', 'b'])
assert.deepEqual(s.arrivals, [], 'first good look seeds silently')
s = visitorStep(s.known, null)
assert.deepEqual(s.arrivals, [], 'a failed poll is not an empty list')
assert.deepEqual([...(s.known ?? [])].sort(), ['a', 'b'], 'a failed poll keeps what was known')
s = visitorStep(s.known, ['a', 'b', 'c', 'c', ''])
assert.deepEqual(s.arrivals, ['c'], 'only the new visitor is an arrival')
s = visitorStep(s.known, [])
assert.deepEqual(s.arrivals, [], 'everyone left: nothing rings')
s = visitorStep(s.known, ['a'])
assert.deepEqual(s.arrivals, ['a'], 'back after leaving the list is an arrival to the list...')
l = decideChime(emptyLedger(), ['v:a'], T).next
assert.equal(decideChime(l, s.arrivals.map((x) => `v:${x}`), T + 30_000).ring, false, '...but the ledger keeps it silent')
assert.equal(visitorStep(null, null).known, null, 'a first poll that fails stays unseeded')

assert.deepEqual(visitorIdsOf({ visitors: [{ session_id: 's1' }, { session_id: '' }, {}, null, { session_id: 's2' }] }), ['s1', 's2'])
assert.equal(visitorIdsOf({ error: 'x' }), null, 'an error body is not a list')
assert.equal(visitorIdsOf(null), null)
assert.deepEqual(visitorIdsOf({ visitors: [] }), [], 'an empty list is a real answer')

// ── Held back while sound is blocked; rung at most once later ───────────────
l = decideChime(emptyLedger(), ['v:rang'], T).next
assert.deepEqual(unheard(l, ['v:rang', 'v:new', 'v:new'], T + 1), ['v:new'], 'owed = not yet rung by any tab')
let p = addPending([], ['v:1', 'v:2'])
p = addPending(p, ['v:2', 'v:3'])
assert.deepEqual(p, ['v:1', 'v:2', 'v:3'])
assert.equal(addPending([], Array.from({ length: CHIME_MAX_PENDING + 10 }, (_, i) => `v:${i}`)).length, CHIME_MAX_PENDING, 'bounded')
// tab comes back: one call with all held events
l = emptyLedger()
d = decideChime(l, p, T); assert.equal(d.ring, true); l = d.next
assert.equal(decideChime(l, p, T + 10_000).ring, false, 'a second return does not ring again for the same visitors')
// another tab rang them meanwhile -> nothing owed
l = decideChime(emptyLedger(), ['v:1', 'v:2', 'v:3'], T).next
assert.equal(decideChime(l, p, T + 20_000).ring, false, 'already rung elsewhere: silent on return')

// ── Memory is bounded ───────────────────────────────────────────────────────
l = decideChime(emptyLedger(), ['v:ttl'], T).next
d = decideChime(l, ['v:other'], T + CHIME_KEY_TTL_MS + 1)
assert.ok(!('v:ttl' in d.next.keys), 'keys expire after the TTL')
const many: Record<string, number> = {}
for (let i = 0; i < CHIME_MAX_KEYS + 50; i++) many[`v:${i}`] = T - i
d = decideChime({ last: 0, keys: many }, ['v:last'], T + 1)
assert.ok(Object.keys(d.next.keys).length <= CHIME_MAX_KEYS + 1, 'the ledger is capped')

// ── Robust parsing and clocks ───────────────────────────────────────────────
assert.deepEqual(parseLedger(null), emptyLedger())
assert.deepEqual(parseLedger('not json'), emptyLedger())
assert.deepEqual(parseLedger('{"last":"x","keys":{"a":"b","c":5}}'), { last: 0, keys: { c: 5 } })
d = decideChime({ last: T + 3_600_000, keys: {} }, ['v:clock'], T)
assert.equal(d.ring, true, 'a ledger stamped in the future (clock change) does not mute forever')

// ── Count keys ──────────────────────────────────────────────────────────────
assert.equal(countKey('w', 3, 240_000), 'w#3@2')
assert.equal(countKey('w', 3, 240_000), countKey('w', 3, 359_999), 'same count in the same 2 minutes = one event')

console.log('chimegate: all assertions passed')
