// Design jobs (Dec 2026): status mapping, the request → link → review loop and
// the Jobs board's filters and counts. Pure: no database, no network.
import assert from 'node:assert/strict'
import { parseJob, statusesOf, statusLabel, cleanJobInput, JOB_STATUS_LABEL, type Job } from '../lib/jobs.ts'
import {
  actionAllowedFrom, carriesFile, cleanDesignLink, cleanFolder, cleanRequestFiles, designEvent, designFileFolder,
  latestLink, linkHref, openRejection, patchMoveAllowed, statusAfter, usesDesignFlow, withEvent,
} from '../lib/designflow.ts'
import {
  assignOptions, boardTotals, columnCards, filterJobs, jobOverdue, jobReviewer, jobTurn, monthKeyOf, monthOptionsOf,
  optionsOf, reviewQueue, shortDayLabel, waitWords, DONE_CAP,
} from '../lib/jobboard.ts'

const H = 3_600_000
const NOW = Date.parse('2026-12-23T10:00:00Z')
const ago = (h: number) => new Date(NOW - h * H).toISOString()

function job(p: Partial<Job> = {}): Job {
  return {
    id: p.id ?? `job_${Math.random().toString(36).slice(2, 8)}`, number: 'J-0001', title: 'Mailer box design', type: 'design_2d3d', track: 'design',
    status: 'pending', requirements: '', assignee: 'designer@example.com', leadId: 'lead1', leadName: 'A customer', siteId: 'shopcardboardboxes',
    dueAt: '', estimate: null, createdBy: 'csr@example.com', createdAt: ago(5), updatedBy: 'csr@example.com', updatedAt: ago(5), statusAt: ago(5),
    ...p,
  }
}
const raw = (o: Record<string, unknown>) => parseJob(JSON.stringify({ ...job(), ...o }))

// ── Old jobs read exactly as before ─────────────────────────────────────────
for (const st of ['pending', 'in_process', 'verification', 'approved'] as const) {
  assert.equal(raw({ status: st, track: 'design' })?.status, st, `design ${st} kept`)
  assert.equal(raw({ status: st, track: 'estimate', type: 'estimate' })?.status, st, `estimate ${st} kept`)
}
assert.equal(raw({ status: 'in_progress', track: undefined })?.status, 'in_process')
assert.equal(raw({ status: 'completed', track: undefined })?.status, 'approved')
const prod = raw({ status: 'in_production', track: undefined, type: 'production' })
assert.equal(prod?.status, 'stock'); assert.equal(prod?.track, 'production')
for (const st of ['stock', 'printing', 'lamination', 'die_cutting', 'packing', 'shipped'] as const) {
  assert.equal(raw({ status: st, track: 'production', type: 'production' })?.status, st, `production ${st} kept`)
}
// "Changes requested" lives on the Design board only.
assert.equal(raw({ status: 'changes', track: 'design' })?.status, 'changes')
assert.equal(raw({ status: 'changes', track: 'estimate', type: 'estimate' })?.status, 'in_process')
assert.equal(raw({ status: 'changes', track: 'design', type: 'estimate' })?.status, 'in_process', 'a design job retyped as an estimate leaves the detour')
// An old job with no new fields still parses and has no history.
const old = raw({ status: 'verification' })
assert.equal(old?.designLog, undefined); assert.equal(latestLink(old!), null)

// Boards and plain names
assert.deepEqual([...statusesOf('design')], ['pending', 'in_process', 'changes', 'verification', 'approved'])
assert.deepEqual([...statusesOf('estimate')], ['pending', 'in_process', 'verification', 'approved'])
assert.equal(statusesOf('production')[0], 'stock')
assert.equal(statusLabel('verification', 'design'), 'Ready for review')
assert.equal(statusLabel('changes', 'design'), 'Changes requested')
assert.equal(statusLabel('pending', 'design'), 'Not started')
assert.equal(statusLabel('verification', 'estimate'), JOB_STATUS_LABEL.verification)
assert.equal(statusLabel('printing', 'production'), 'Printing')
assert.ok(usesDesignFlow({ track: 'design' }))
assert.ok(!usesDesignFlow({ track: 'estimate' }) && !usesDesignFlow({ track: 'production' }))

// cleanJobInput: the folder is one plain line; history and files are never the browser's.
const ci = cleanJobInput({ folder: '  \\\\server\\Designs\n\\Client  ', designLog: [{ kind: 'approved' }], attachments: [{ path: 'x' }], status: 'changes' })
assert.equal(ci.folder, '\\\\server\\Designs \\Client')
assert.equal('designLog' in ci, false); assert.equal('attachments' in ci, false)
assert.equal(ci.status, 'changes')

// ── The loop ────────────────────────────────────────────────────────────────
assert.ok(actionAllowedFrom('start', 'pending') && actionAllowedFrom('start', 'changes'))
assert.ok(!actionAllowedFrom('start', 'verification'))
assert.ok(actionAllowedFrom('submit', 'in_process') && actionAllowedFrom('submit', 'changes') && actionAllowedFrom('submit', 'pending'))
assert.ok(!actionAllowedFrom('submit', 'verification') && !actionAllowedFrom('submit', 'approved'))
assert.ok(actionAllowedFrom('approve', 'verification') && actionAllowedFrom('reject', 'verification'))
assert.ok(!actionAllowedFrom('approve', 'in_process') && !actionAllowedFrom('reject', 'approved'))
assert.equal(statusAfter('start'), 'in_process'); assert.equal(statusAfter('submit'), 'verification')
assert.equal(statusAfter('approve'), 'approved'); assert.equal(statusAfter('reject'), 'changes')

// A plain save on a design job: back to Not started / Designer working only; out of review only for a reviewer.
assert.ok(patchMoveAllowed('pending', 'in_process', false))
assert.ok(!patchMoveAllowed('in_process', 'verification', true), 'review goes through the loop')
assert.ok(!patchMoveAllowed('verification', 'approved', true))
assert.ok(!patchMoveAllowed('verification', 'in_process', false))
assert.ok(patchMoveAllowed('verification', 'in_process', true))
assert.ok(patchMoveAllowed('approved', 'pending', true) && !patchMoveAllowed('approved', 'pending', false))
assert.ok(patchMoveAllowed('changes', 'changes', false), 'no move is always fine')

// Links: web, shares and drives; never javascript/data.
for (const ok of ['https://drive.example.com/x', 'smb://nas/designs/a.pdf', '\\\\server\\Designs\\a.ai', 'Z:\\Designs\\a.pdf', 'sftp://files/x']) assert.ok(cleanDesignLink(ok).ok, ok)
for (const bad of ['', 'javascript:alert(1)', 'data:text/html,x', 'just words', 'https://a\u0007b']) assert.ok(!cleanDesignLink(bad).ok, bad)
assert.equal(linkHref('https://x.example'), 'https://x.example'); assert.equal(linkHref('\\\\server\\x'), null)
assert.ok(carriesFile({ action: 'submit', file: 'abc' }) && carriesFile({ base64: 'x' }))
assert.ok(!carriesFile({ action: 'submit', link: 'https://x', note: '' }))
assert.equal(cleanFolder('a\u0000b'), 'a b')

// Request files: only this lead's own folder, no dupes, at most ten.
const folder = designFileFolder('shopcardboardboxes', 'lead1')
assert.equal(folder, 'jobs/shopcardboardboxes/lead1')
const files = cleanRequestFiles([
  { path: `${folder}/req-1.pdf`, name: 'logo.pdf', mime: 'application/pdf', size: 1200 },
  { path: `${folder}/req-1.pdf`, name: 'dupe.pdf' },
  { path: 'jobs/othersite/lead9/req-2.pdf', name: 'not ours' },
  { path: `${folder}/../x/req-3.pdf`, name: 'escape' },
  { path: `${folder}/out-4.pdf`, name: 'not a request file' },
], 'shopcardboardboxes', 'lead1')
assert.equal(files.length, 1); assert.equal(files[0].name, 'logo.pdf')
assert.equal(cleanRequestFiles(Array.from({ length: 15 }, (_, i) => ({ path: `${folder}/req-${i}.png`, name: `${i}.png` })), 'shopcardboardboxes', 'lead1').length, 10)

// History: newest link, open "ask for changes".
let j = job({ status: 'in_process' })
j = { ...j, designLog: withEvent(j, designEvent('link', 'designer@example.com', { link: 'https://a' }, ago(3))) }
j = { ...j, designLog: withEvent(j, designEvent('rejected', 'csr@example.com', { note: 'Bigger logo' }, ago(2))) }
j = { ...j, designLog: withEvent(j, designEvent('link', 'designer@example.com', { link: 'https://b' }, ago(1))) }
assert.equal(latestLink(j)?.link, 'https://b')
assert.equal(openRejection({ ...j, status: 'changes' })?.note, 'Bigger logo')
assert.equal(openRejection({ ...j, status: 'verification' }), null)

// ── The board ───────────────────────────────────────────────────────────────
const review = job({ id: 'r1', status: 'verification', statusAt: ago(80), designLog: [designEvent('link', 'designer@example.com', { link: 'https://x' })] })
const selfLinked = job({ id: 'r2', status: 'verification', statusAt: ago(2), designLog: [designEvent('link', 'csr@example.com', { link: 'https://y' })] })
const oldReview = job({ id: 'r3', status: 'verification', statusAt: ago(4), createdBy: 'lead@example.com', designLog: undefined })
assert.equal(jobReviewer(review), 'csr@example.com')
assert.equal(jobReviewer(selfLinked), '', 'nobody reviews their own link: the lead owner does')
assert.equal(jobReviewer(oldReview), 'lead@example.com', 'an older job with no link waits on whoever asked')
assert.equal(jobReviewer(job({ status: 'in_process' })), '')
assert.deepEqual(jobTurn(job({ status: 'changes' })), { who: 'designer@example.com', role: 'designer' })
assert.deepEqual(jobTurn(review), { who: 'csr@example.com', role: 'reviewer' })
assert.deepEqual(jobTurn(job({ status: 'approved' })), { who: '', role: 'done' })
const q = reviewQueue([review, selfLinked, oldReview, job({ status: 'pending' })], NOW)
assert.deepEqual(q.map((x) => x.key).sort(), ['-', 'csr@example.com', 'lead@example.com'])
assert.equal(Math.round(q.find((x) => x.key === 'csr@example.com')!.hours), 80)

// Overdue: past the needed-by day and not finished.
assert.ok(jobOverdue(job({ dueAt: '2026-12-20', status: 'in_process' }), '2026-12-23'))
assert.ok(!jobOverdue(job({ dueAt: '2026-12-20', status: 'approved' }), '2026-12-23'))
assert.ok(!jobOverdue(job({ dueAt: '2026-12-23', status: 'pending' }), '2026-12-23'))
assert.ok(!jobOverdue(job({ dueAt: '' }), '2026-12-23'))

// Filters
const board: Job[] = [
  job({ id: 'a', assignee: 'designer@example.com', createdBy: 'csr@example.com', siteId: 'shopcardboardboxes', createdAt: '2026-12-05T10:00:00Z', title: 'Kraft mailer' }),
  job({ id: 'b', assignee: 'other@example.com', createdBy: 'CSR2@example.com', siteId: 'site-b', createdAt: '2026-11-28T10:00:00Z', title: 'Tuck end' }),
  job({ id: 'c', assignee: '', createdBy: 'csr@example.com', siteId: '', leadId: '', createdAt: '2026-11-30T20:00:00Z', title: 'Logo cleanup' }),
  job({ id: 'd', track: 'estimate', type: 'estimate', createdAt: '2026-12-01T10:00:00Z' }),
  { ...review, id: 'e', createdAt: '2026-12-10T10:00:00Z' },
]
const ids = (l: Job[]) => l.map((x) => x.id).sort().join('')
assert.equal(ids(filterJobs(board, { track: 'design' })), 'abce')
assert.equal(ids(filterJobs(board, { track: 'estimate' })), 'd')
assert.equal(ids(filterJobs(board, { track: 'design', designer: 'designer@example.com' })), 'ae')
assert.equal(ids(filterJobs(board, { track: 'design', designer: '-' })), 'c', "'-' = nobody assigned")
assert.equal(ids(filterJobs(board, { track: 'design', requester: 'csr2@example.com' })), 'b', 'asked-by ignores case')
assert.equal(ids(filterJobs(board, { track: 'design', site: '-' })), 'c')
assert.equal(ids(filterJobs(board, { track: 'design', site: 'site-b' })), 'b')
// Month is the Karachi month: 30 Nov 20:00 UTC is 1 Dec in Karachi.
assert.equal(monthKeyOf('2026-11-30T20:00:00Z'), '2026-12')
assert.equal(ids(filterJobs(board, { track: 'design', month: '2026-11' })), 'b')
assert.equal(ids(filterJobs(board, { track: 'design', month: '2026-12' })), 'ace')
assert.equal(ids(filterJobs(board, { track: 'design', mine: 'OTHER@example.com' })), 'b')
assert.equal(ids(filterJobs(board, { track: 'design', mine: 'csr@example.com' })), 'ace')
assert.equal(ids(filterJobs(board, { track: 'design', term: 'kraft' })), 'a')
assert.equal(ids(filterJobs(board, { track: 'design', term: 'Designer Name' }, (e) => (e === 'designer@example.com' ? 'Designer Name' : e))), 'ae')
assert.equal(ids(filterJobs(board, { track: 'design', waitFor: 'csr@example.com' })), 'e')
assert.equal(ids(filterJobs(board, { track: 'design', designer: 'designer@example.com', month: '2026-12', site: 'shopcardboardboxes' })), 'ae')
assert.deepEqual(monthOptionsOf(filterJobs(board, { track: 'design' })).map((o) => o.value), ['2026-12', '2026-11'])
assert.deepEqual(optionsOf(board, (x) => x.assignee || '-', (x) => x.assignee || 'Nobody').map((o) => o.label), ['designer@example.com (3)', 'Nobody (1)', 'other@example.com (1)'])

// Totals
const t = boardTotals([job({ status: 'in_process', dueAt: '2026-12-01' }), job({ status: 'changes' }), review, job({ status: 'approved', statusAt: ago(24) }), job({ status: 'approved', statusAt: ago(24 * 9) })], NOW, '2026-12-23')
assert.deepEqual(t, { open: 3, inProcess: 1, changes: 1, inReview: 1, doneThisWeek: 1, overdue: 1 })

// The Approved column: last 7 days, newest first, at most DONE_CAP; "Show older" shows all.
const approved = Array.from({ length: 14 }, (_, i) => job({ id: `ap${i}`, status: 'approved', statusAt: ago(i * 12) }))
const c1 = columnCards(approved, 'approved', NOW, false)
assert.equal(c1.cards.length, DONE_CAP); assert.equal(c1.hidden, 4); assert.equal(c1.cards[0].id, 'ap0')
assert.equal(columnCards(approved, 'approved', NOW, true).cards.length, 14)
const c2 = columnCards([job({ status: 'approved', statusAt: ago(24 * 10) })], 'approved', NOW, false)
assert.equal(c2.cards.length, 0); assert.equal(c2.hidden, 1)
// Ready for review: the longest wait first.
assert.deepEqual(columnCards([selfLinked, review], 'verification', NOW, false).cards.map((x) => x.id), ['r1', 'r2'])

// Assign to: designers first on design and estimate jobs; everyone by name on production.
const members = [{ email: 'b@example.com', name: 'Bilal' }, { email: 'designer@example.com', name: 'Zed' }, { email: 'a@example.com', name: 'Amna' }]
const ao = assignOptions(members, ['DESIGNER@example.com'], 'design')
assert.deepEqual(ao.designers.map((m) => m.name), ['Zed']); assert.deepEqual(ao.others.map((m) => m.name), ['Amna', 'Bilal'])
assert.deepEqual(assignOptions(members, ['designer@example.com'], 'estimate').designers.map((m) => m.name), ['Zed'])
const ap = assignOptions(members, ['designer@example.com'], 'production')
assert.equal(ap.designers.length, 0); assert.deepEqual(ap.others.map((m) => m.name), ['Amna', 'Bilal', 'Zed'])

assert.equal(shortDayLabel('2026-12-05'), '5 Dec'); assert.equal(shortDayLabel(''), '—')
assert.equal(waitWords(0.25), '15 min'); assert.equal(waitWords(5), '5 hours'); assert.equal(waitWords(80), '3 days')

console.log('jobsdesign ok')
