// "Off for new leads" (lib/agentoffcore.ts). Run: npm run test:agentoff
import assert from 'node:assert/strict'
import {
  foldAgentOff, isOffAt, orderBotCandidates, offUntilError, planMove, parseAgentOffRow, offLabel, MAX_OFF_DAYS,
  type AgentOffEntry,
} from '../lib/agentoffcore.ts'

const SAMIR = 'samirkhan@shopcardboardboxes.com'
const STEVE = 'stevehayes@shopcardboardboxes.com'
const MARK = 'marktaylor@shopcardboardboxes.com'
const AGENTS = [SAMIR, STEVE, MARK] as const
const NOW = new Date('2026-12-18T09:00:00Z')

// The pick exactly as lib/quotebot.ts made it before this change, with the
// hard-coded AGENTS_AWAY map it read (Steve's date is in the past).
const LEGACY_AWAY: Record<string, string> = { [STEVE]: '2026-12-13T01:00:00Z' }
function legacyIsAway(agent: string, now: Date): boolean {
  const until = LEGACY_AWAY[agent]
  return !!until && now.getTime() < Date.parse(until)
}
function legacyPick(agents: readonly string[], tally: Map<string, { day: number; week: number }>, now: Date): string[] {
  return [...agents].filter((a) => !legacyIsAway(a, now)).sort((a, b) => {
    const x = tally.get(a)!, y = tally.get(b)!
    return (x.day - y.day) || (x.week - y.week)
  })
}
const isAway = (off: ReadonlyMap<string, AgentOffEntry>, now: Date) => (a: string) => isOffAt(off, a, now)

// Fixtures: ties, day-first ordering, week tie-break, all zero.
const fixtures: Map<string, { day: number; week: number }>[] = [
  new Map([[SAMIR, { day: 0, week: 0 }], [STEVE, { day: 0, week: 0 }], [MARK, { day: 0, week: 0 }]]),
  new Map([[SAMIR, { day: 3, week: 10 }], [STEVE, { day: 2, week: 14 }], [MARK, { day: 2, week: 9 }]]),
  new Map([[SAMIR, { day: 1, week: 5 }], [STEVE, { day: 1, week: 5 }], [MARK, { day: 4, week: 1 }]]),
  new Map([[SAMIR, { day: 7, week: 7 }], [STEVE, { day: 0, week: 30 }], [MARK, { day: 0, week: 30 }]]),
]

// 1. No rows → identical to the old pick, on every fixture, now and on the old leave window.
const none = foldAgentOff([])
assert.equal(none.size, 0)
for (const t of fixtures) {
  assert.deepEqual(orderBotCandidates(AGENTS, t, isAway(none, NOW)), legacyPick(AGENTS, t, NOW))
}
// Running the even split forward lead by lead gives the same sequence too.
{
  const a = new Map([...fixtures[1]].map(([k, v]) => [k, { ...v }]))
  const b = new Map([...fixtures[1]].map(([k, v]) => [k, { ...v }]))
  for (let i = 0; i < 30; i++) {
    const pa = orderBotCandidates(AGENTS, a, isAway(none, NOW))[0]
    const pb = legacyPick(AGENTS, b, NOW)[0]
    assert.equal(pa, pb, `lead ${i}`)
    a.get(pa)!.day++; a.get(pa)!.week++
    b.get(pb)!.day++; b.get(pb)!.week++
  }
}
// ZeeDesk's single agent: always picked when nobody is off.
assert.deepEqual(orderBotCandidates(['nathan@thewhiteboxes.com'], new Map([['nathan@thewhiteboxes.com', { day: 9, week: 9 }]]), isAway(none, NOW)), ['nathan@thewhiteboxes.com'])

// 2. Agent switched off → skipped (indefinite and with a future end time).
const row = (o: object) => ({ message: JSON.stringify(o) })
const offSteve = foldAgentOff([row({ email: STEVE, off: true, until: null, by: 'admin', at: '2026-12-18T08:00:00Z' })])
for (const t of fixtures) {
  const got = orderBotCandidates(AGENTS, t, isAway(offSteve, NOW))
  assert.ok(!got.includes(STEVE))
  assert.deepEqual(got, legacyPick(AGENTS, t, NOW).filter((a) => a !== STEVE), 'the others keep their order')
}
const offMarkUntil = foldAgentOff([row({ email: MARK.toUpperCase(), off: true, until: '2026-12-20T01:00:00Z' })])
assert.equal(isOffAt(offMarkUntil, MARK, NOW), true, 'email matched case-insensitively')
assert.ok(!orderBotCandidates(AGENTS, fixtures[0], isAway(offMarkUntil, NOW)).includes(MARK))

// 3. Expired until → back in, with no row written.
const later = new Date('2026-12-20T01:00:00Z')
assert.equal(isOffAt(offMarkUntil, MARK, later), false, 'the instant the end time arrives, they take leads (now < until, as isAway did)')
assert.equal(isOffAt(offMarkUntil, MARK, new Date('2026-12-20T00:59:59Z')), true)
for (const t of fixtures) assert.deepEqual(orderBotCandidates(AGENTS, t, isAway(offMarkUntil, later)), legacyPick(AGENTS, t, later))
// The old Steve leave, replayed as a stored row, behaves exactly like the old map.
const steveOld = foldAgentOff([row({ email: STEVE, off: true, until: '2026-12-13T01:00:00Z' })])
for (const at of ['2026-12-12T00:00:00Z', '2026-12-13T00:59:59Z', '2026-12-13T01:00:00Z', '2026-12-18T00:00:00Z']) {
  const d = new Date(at)
  for (const t of fixtures) {
    const legacy = (a: string) => a === STEVE && d.getTime() < Date.parse('2026-12-13T01:00:00Z')
    const expect = [...AGENTS].filter((a) => !legacy(a)).sort((a, b) => (t.get(a)!.day - t.get(b)!.day) || (t.get(a)!.week - t.get(b)!.week))
    assert.deepEqual(orderBotCandidates(AGENTS, t, isAway(steveOld, d)), expect, at)
  }
}

// 4. Newest row wins; switching back on removes it; junk is ignored.
const flip = foldAgentOff([
  row({ email: SAMIR, off: true, until: null }),
  { message: 'not json' }, { message: null }, row({ email: 'nobody', off: true }),
  row({ email: SAMIR, off: false }),
  row({ email: MARK, off: true, until: null }),
])
assert.equal(flip.has(SAMIR), false)
assert.equal(flip.has(MARK), true)
assert.equal(parseAgentOffRow(JSON.stringify({ email: STEVE, off: true, until: 'garbage' }))?.entry?.until, null, 'an unreadable end time = until switched back')

// 5. End time validation.
assert.equal(offUntilError(null, NOW), null)
assert.match(offUntilError('2026-12-17T00:00:00Z', NOW)!, /passed/)
assert.match(offUntilError('nope', NOW)!, /valid/)
assert.match(offUntilError(new Date(NOW.getTime() + (MAX_OFF_DAYS + 1) * 864e5).toISOString(), NOW)!, /within/)
assert.equal(offUntilError('2026-12-19T01:00:00Z', NOW), null)

// 6. Move plan: even, stable, never to the person, respects sites.
const leads = Array.from({ length: 7 }, (_, i) => ({ key: `quote-${i}`, siteId: i === 6 ? 'onlysamir' : 'any' }))
const recv = [{ email: STEVE, sites: [] }, { email: MARK, sites: ['any'] }, { email: SAMIR, sites: [] }]
const plan = planMove(leads, recv, SAMIR)
assert.ok(plan.every((p) => p.to !== SAMIR))
const per = (p: typeof plan) => p.reduce((m, x) => (x.to ? m.set(x.to, (m.get(x.to) ?? 0) + 1) : m), new Map<string, number>())
assert.equal(per(plan).get(STEVE), 4)
assert.equal(per(plan).get(MARK), 3)
assert.equal(plan.find((p) => p.key === 'quote-6')!.to, STEVE, 'only Steve works that site')
assert.deepEqual(planMove([...leads].reverse(), recv, SAMIR), plan, 'same input in another order, same plan')
assert.deepEqual(planMove(leads, [{ email: SAMIR, sites: [] }], SAMIR).map((p) => p.to), leads.map(() => null), 'nobody else → nothing moves')

// 7. Labels.
const fmt = (iso: string) => iso.slice(0, 10)
assert.equal(offLabel(undefined, NOW, fmt), 'Taking new leads')
assert.equal(offLabel(offSteve.get(STEVE), NOW, fmt), 'Off for new leads until switched back')
assert.equal(offLabel(offMarkUntil.get(MARK), NOW, fmt), 'Off for new leads until 2026-12-20')
assert.equal(offLabel(offMarkUntil.get(MARK), later, fmt), 'Taking new leads')

console.log('agentoff: all assertions passed')
