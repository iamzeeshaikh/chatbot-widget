// Calls never off in silence: the pure rules (lib/callready.ts).
// Run: npm run test:callready
import assert from 'node:assert/strict'
import {
  PHONE_ONLINE_MS, MAX_RING_LEGS, cleanPhoneReport, parseBeatPhone, mergeBeatPhone, phoneIsOk, phoneIsOff,
  deviceProblem, readiness, alertsLabel, orderRingable, ringWhy, type BeatPhone,
} from '../lib/callready.ts'

let n = 0
const ok = (c: unknown, what: string) => { assert.ok(c, what); n++ }
const eq = <T,>(a: T, b: T, what: string) => { assert.deepEqual(a, b, what); n++ }
const NOW = Date.parse('2026-12-23T08:00:00Z')
const ph = (o: Partial<BeatPhone> = {}): BeatPhone => ({ ok: 0, off: 0, why: '', mic: 'granted', notif: 'granted', ...o })

// ── reports from a tab ───────────────────────────────────────────────────────
eq(cleanPhoneReport({ s: 'ok', why: 'lost', mic: 'granted', notif: 'granted' }), { s: 'ok', why: '', mic: 'granted', notif: 'granted' }, 'an ok report carries no reason')
eq(cleanPhoneReport({ s: 'off', why: 'line', mic: 'x', notif: 'y' }), { s: 'off', why: 'line', mic: 'unknown', notif: 'unsupported' }, 'unknown values are cleaned')
eq(cleanPhoneReport({ s: 'maybe' }), null, 'not a report')
eq(cleanPhoneReport(null), null, 'nothing')
eq(cleanPhoneReport('ok'), null, 'a string is not a report')
eq(parseBeatPhone({ ok: 0, off: 0 }), null, 'no time at all = nothing stored')
eq(parseBeatPhone({ ok: NOW, why: 'zzz' })?.why, '', 'a stored reason is cleaned')

// ── two tabs, one row ────────────────────────────────────────────────────────
let st = mergeBeatPhone(null, { s: 'off', why: 'connect', mic: 'granted', notif: 'default' }, NOW - 10_000)
ok(phoneIsOff(st, NOW) && !phoneIsOk(st, NOW), 'off only: the phone is off')
st = mergeBeatPhone(st, { s: 'ok', why: '', mic: 'granted', notif: 'default' }, NOW)
ok(phoneIsOk(st, NOW) && !phoneIsOff(st, NOW), 'a working tab beats a broken one')
ok(!phoneIsOff(ph({ off: NOW - PHONE_ONLINE_MS - 1 }), NOW), 'an old off report has expired')
ok(!phoneIsOk(ph({ ok: NOW - PHONE_ONLINE_MS - 1 }), NOW), 'an old ok report has expired')
ok(!phoneIsOff(null, NOW) && !phoneIsOk(undefined, NOW), 'no report = unknown, neither')

// ── the banner ───────────────────────────────────────────────────────────────
eq(deviceProblem({ phone: 'starting', why: '', mic: 'denied', notif: 'default' }), null, 'still connecting: no banner yet')
eq(deviceProblem({ phone: 'ok', why: '', mic: 'granted', notif: 'granted' }), null, 'all good: no banner')
const off = deviceProblem({ phone: 'off', why: 'lost', mic: 'denied', notif: 'default' })
eq([off?.level, off?.code, off?.action], ['red', 'phone', 'reload'], 'phone off beats everything, with Reload')
ok(/Reload the page/.test(off?.step ?? ''), 'one step')
ok(/team lead/.test(deviceProblem({ phone: 'off', why: 'line', mic: 'granted', notif: 'granted' })?.step ?? ''), 'no phone line: tell the team lead')
eq(deviceProblem({ phone: 'ok', why: '', mic: 'denied', notif: 'granted' })?.code, 'mic', 'blocked microphone is red')
eq(deviceProblem({ phone: 'ok', why: '', mic: 'denied', notif: 'granted' })?.level, 'red', 'red')
const al = deviceProblem({ phone: 'ok', why: '', mic: 'prompt', notif: 'default' })
eq([al?.level, al?.code, al?.action], ['amber', 'alerts', 'alerts'], 'alerts not asked yet: amber, Turn on alerts')
eq(deviceProblem({ phone: 'ok', why: '', mic: 'granted', notif: 'denied' })?.code, 'alerts_blocked', 'alerts blocked: the padlock step')
eq(deviceProblem({ phone: 'ok', why: '', mic: 'granted', notif: 'unsupported' }), null, 'a browser without alerts is not nagged')

// ── the "Who can receive calls" list ─────────────────────────────────────────
eq(readiness({ lastSeenMs: 0, phone: null }, NOW).kind, 'closed', 'never seen: not open')
eq(readiness({ lastSeenMs: NOW - PHONE_ONLINE_MS - 1, phone: ph({ ok: NOW - 1000 }) }, NOW).kind, 'closed', 'seen long ago: not open')
eq(readiness({ lastSeenMs: NOW - 1000, phone: null }, NOW).kind, 'unknown', 'open, older tab: not checked yet')
eq(readiness({ lastSeenMs: NOW - 1000, phone: null }, NOW).canRing, null, 'unknown can-ring')
eq(readiness({ lastSeenMs: NOW - 1000, phone: ph({ off: NOW - 1000 }) }, NOW).kind, 'phone_off', 'open, phone off')
eq(readiness({ lastSeenMs: NOW - 1000, phone: ph({ ok: NOW - 1000, mic: 'denied' }) }, NOW).kind, 'mic_blocked', 'mic blocked')
const rd = readiness({ lastSeenMs: NOW - 1000, phone: ph({ ok: NOW - 1000 }) }, NOW)
eq([rd.kind, rd.canRing, rd.detail], ['ready', true, ''], 'ready')
eq(alertsLabel(ph({ ok: NOW, notif: 'granted' }), NOW), 'On', 'alerts on')
eq(alertsLabel(ph({ ok: NOW, notif: 'denied' }), NOW), 'Blocked in the browser', 'alerts blocked')
eq(alertsLabel(ph({ ok: NOW - PHONE_ONLINE_MS - 1 }), NOW), 'Not known', 'stale = not known')
eq(alertsLabel(null, NOW), 'Not known', 'none = not known')

// ── who an incoming call rings ───────────────────────────────────────────────
const phones = new Map<string, BeatPhone>([
  ['b@x.test', ph({ ok: NOW - 5000 })],
  ['c@x.test', ph({ off: NOW - 5000 })],
  ['d@x.test', ph({ ok: NOW - 5000 })],
])
eq(orderRingable(['a@x.test', 'B@x.test', 'c@x.test', 'd@x.test', 'b@x.test'], phones, NOW),
  ['b@x.test', 'd@x.test', 'a@x.test'], 'working phones first, then unknown, phone-off skipped, no duplicates')
eq(orderRingable(['a@x.test', 'j@x.test'], new Map(), NOW, { skip: (e) => e === 'j@x.test' }), ['a@x.test'], 'the designer account is skipped')
const many = Array.from({ length: 12 }, (_, i) => `p${i}@x.test`)
eq(orderRingable(many, new Map(), NOW).length, MAX_RING_LEGS, 'never more legs than the cap')
const late = new Map<string, BeatPhone>([['p11@x.test', ph({ ok: NOW })]])
eq(orderRingable(many, late, NOW)[0], 'p11@x.test', 'a working phone past the cap gets a leg first')
eq(orderRingable(many, new Map(), NOW), many.slice(0, 8), 'with no reports at all: exactly the old first eight')
eq(orderRingable(['c@x.test'], phones, NOW), [], 'only phone-off people: nobody rung (voicemail, as before)')
eq(ringWhy('a@x.test', ['a@x.test'], rd, false), '', 'rung: no reason')
ok(/Designer/.test(ringWhy('j@x.test', [], rd, true)), 'designer reason')
ok(/Phone off/.test(ringWhy('c@x.test', [], readiness({ lastSeenMs: NOW, phone: ph({ off: NOW }) }, NOW), false)), 'phone off reason')
ok(/at most 8/.test(ringWhy('z@x.test', [], rd, false)), 'past the cap reason')

console.log(`calls never off in silence: ${n} checks passed`)
