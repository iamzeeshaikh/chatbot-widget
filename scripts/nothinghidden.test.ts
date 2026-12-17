// "Nothing hidden" watchman (lib/nothinghiddencore.ts): every detector fires
// on fixtures, stays green on clean data, and the owner is told once a day per
// check unless an urgent check finds something new.
// Run: npm run test:nothinghidden
import assert from 'node:assert/strict'
import {
  reconcile, detectNoHome, detectHeldBack, isRoleTask, detectChatWaits, detectNoReply, detectCaps, detectIntake,
  detectSiteSilence, detectWidgetPings, detectTaskReach, alertDue, ms, NH_RUN_ROLE, NH_ALERT_ROLE, NH_WORKSPACES, isNhWorkspace,
  type StoredItem, type ListedLead,
} from '../lib/nothinghiddencore.ts'
import { CRM_ROLES } from '../lib/crm.ts'

const NOW = Date.parse('2026-12-18T12:00:00Z')
const H = 3_600_000
const at = (hoursAgo: number) => new Date(NOW - hoursAgo * H).toISOString()

// Roles are registered (no raw JSON in transcripts, subtracted from counts).
assert.ok((CRM_ROLES as readonly string[]).includes(NH_RUN_ROLE))
assert.ok((CRM_ROLES as readonly string[]).includes(NH_ALERT_ROLE))
// Sports is never a watched workspace.
assert.deepEqual([...NH_WORKSPACES], ['packaging', 'zeedesk'])
assert.equal(isNhWorkspace('sports'), false)
assert.equal(isNhWorkspace('zeedesk'), true)

// Naive DB timestamps are UTC.
assert.equal(ms('2026-12-18T12:00:00'), NOW)

// reconcile: visible when ANY key is listed; every path gets a row.
const item = (id: string, path: string, keys: string[], h = 1): StoredItem => ({ id, path, site: 's', at: at(h), label: `${path}: x`, keys })
const rec = reconcile(
  [{ key: 'quote', label: 'Quote forms', where: 'Leads' }, { key: 'chat', label: 'Chats', where: 'Live chat' }, { key: 'call', label: 'Calls', where: 'Leads' }],
  [item('a', 'quote', ['lead:1']), item('b', 'quote', ['lead:2'], 2), item('c', 'chat', ['chat:x', 'sess:x']), item('d', 'chat', ['chat:y'], 3)],
  new Set(['lead:1', 'sess:x']),
)
assert.deepEqual(rec.paths.map((p) => [p.key, p.stored, p.visible]), [['quote', 2, 1], ['chat', 2, 1], ['call', 0, 0]])
assert.deepEqual(rec.missing.map((m) => m.id), ['b', 'd'], 'missing, newest first')

// no_home: missing records and unplaced mail; a filed customer is settled; wording-filter drops are NOT here.
const nh = detectNoHome({ missing: rec.missing, drops: [
  { id: '9', siteId: 'unknown', reason: 'unmatched', at: at(0.5), detail: 'no footer' },
  { id: '10', siteId: 'unknown', reason: 'unmatched', at: at(0.5), filed: true },
  { id: '11', siteId: 's', reason: 'spam', at: at(0.5) },
] })
assert.equal(nh.ok, false)
assert.equal(nh.count, 3)
assert.match(nh.summary, /1 × quote/)
assert.equal(detectNoHome({ missing: [], drops: [] }).ok, true)

// held_back: only the wording filter's own drops (no detail), not tests or duplicates.
const hb = detectHeldBack([
  { id: '1', siteId: 's', reason: 'spam', at: at(1) },
  { id: '2', siteId: 's', reason: 'spam', at: at(1), detail: 'test submission: x' },
  { id: '3', siteId: 's', reason: 'duplicate', at: at(1), detail: 'same' },
  { id: '4', siteId: 's', reason: 'spam', at: at(1), filed: true },
])
assert.equal(hb.count, 1)
assert.equal(detectHeldBack([]).ok, true)

// Role tasks are not "stranded".
assert.equal(isRoleTask('Enter the production cost for Jo — Boxes (open Costing)'), true)
assert.equal(isRoleTask('jo@x.com reached ZeeOps 90 min late — check Gmail (dev@) for a reply already sent, then answer from here'), true)
assert.equal(isRoleTask('Send the price quote — jo gave size'), false)

// chat_wait: visitor wrote last, 10 min .. 3 h ago.
const cw = detectChatWaits({ now: NOW, href: (s) => `/c/${s}`, sessions: [
  { session_id: 'w', site_id: 's', last_role: 'user', last_at: at(0.5) },
  { session_id: 'fresh', site_id: 's', last_role: 'user', last_at: at(0.05) },
  { session_id: 'old', site_id: 's', last_role: 'user', last_at: at(5) },
  { session_id: 'answered', site_id: 's', last_role: 'admin', last_at: at(0.5) },
  { session_id: 'bot', site_id: 's', last_role: 'assistant', last_at: at(0.5) },
] })
assert.deepEqual(cw.items.map((i) => i.id), ['w'])

// no_reply: new, unanswered, 24 h .. 7 days; not calls, reorders, marked, or rows without the column.
const lead = (id: string, h: number, o: Partial<ListedLead> = {}): ListedLead => ({ id, site_id: 's', created_at: at(h), source: 'quote', notALead: false, stage: 'new', firstResponse: null, hasFirstResponse: true, ...o })
const nr = detectNoReply({ now: NOW, href: (id) => `/leads/${id}`, leads: [
  lead('late', 30), lead('young', 5), lead('ancient', 24 * 8), lead('answered', 30, { firstResponse: { by: 'bot' } }),
  lead('contacted', 30, { stage: 'contacted' }), lead('spam', 30, { notALead: true }), lead('call', 30, { source: 'call' }),
  lead('reorder', 30, { source: 'reorder' }), lead('nocol', 30, { hasFirstResponse: false }), lead('cart', 48, { source: 'checkout' }),
] })
assert.deepEqual(nr.items.map((i) => i.id), ['lead-cart', 'lead-late'])

// row caps at 90%.
const caps = detectCaps([{ name: 'A', rows: 900, cap: 1000, where: 'X' }, { name: 'B', rows: 10, cap: 1000, where: 'Y' }])
assert.deepEqual(caps.items.map((i) => i.id), ['A'])
assert.equal(detectCaps([{ name: 'B', rows: 10, cap: 1000, where: 'Y' }]).ok, true)

// intake: silence of the pull (3 h) and of the reply check (30 min).
assert.equal(detectIntake({ now: NOW, lastPullAt: NOW - 1 * H, lastSweepAt: NOW - 0.1 * H }).ok, true)
assert.deepEqual(detectIntake({ now: NOW, lastPullAt: NOW - 4 * H, lastSweepAt: NOW - 1 * H }).items.map((i) => i.id), ['intake-silent', 'sweep-silent'])
assert.equal(detectIntake({ now: NOW, lastPullAt: 0, lastSweepAt: NOW }).count, 1)

// site silence: a busy site (4/day) quiet for 2 days goes red; a quiet site never does.
const busy = Array.from({ length: 56 }, (_, i) => at(48 + i * 5))
assert.deepEqual(detectSiteSilence({ now: NOW, bySite: { busy, slow: [at(100)] } }).items.map((i) => i.id), ['busy'])
assert.equal(detectSiteSilence({ now: NOW, bySite: { busy: [...busy, at(2)] } }).ok, true)

// widget pings: steady reporter gone quiet.
assert.deepEqual(detectWidgetPings({ now: NOW, bySite: { a: { count72h: 100, last: at(12) }, b: { count72h: 100, last: at(1) }, c: { count72h: 5, last: at(60) } } }).items.map((i) => i.id), ['a'])

// task reach.
assert.equal(detectTaskReach([], (l) => l).ok, true)
assert.equal(detectTaskReach([{ taskId: 't', leadId: 'l', site: 's', title: 'x', assignee: 'a@x', owner: 'b@x' }], (l) => l).count, 1)

// Alerts: first red tells; same red within 24 h does not; after 24 h it does;
// an urgent check with a new id tells at once; a non-urgent one waits the day.
const red = [{ key: 'no_home', ok: false, items: [{ id: '1' }] }, { key: 'no_reply', ok: false, items: [{ id: 'x' }] }, { key: 'intake', ok: true, items: [] }]
assert.deepEqual(alertDue([], NOW, red), ['no_home', 'no_reply'])
const told = [{ key: 'no_home', at: at(2), ids: ['1'] }, { key: 'no_reply', at: at(2), ids: ['x'] }]
assert.deepEqual(alertDue(told, NOW, red), [])
assert.deepEqual(alertDue(told, NOW, [{ key: 'no_home', ok: false, items: [{ id: '1' }, { id: '2' }] }, { key: 'no_reply', ok: false, items: [{ id: 'x' }, { id: 'y' }] }]), ['no_home'])
assert.deepEqual(alertDue([{ key: 'no_reply', at: at(25), ids: ['x'] }], NOW, red.slice(1)), ['no_reply'])
assert.deepEqual(alertDue([{ key: 'no_home', at: at(30), ids: [] }, { key: 'no_home', at: at(1), ids: ['1'] }], NOW, red.slice(0, 1)), [], 'the newest alert counts')
assert.deepEqual(alertDue([], NOW, [{ key: 'intake', ok: true, items: [] }]), [], 'green never tells')

console.log('nothinghidden: all assertions passed')
