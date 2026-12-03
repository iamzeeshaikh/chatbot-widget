// What a second team gets from the shared Opportunities and Jobs code, and that
// the Model Town team's answers did not move when the code learned about teams.
// Pure modules only, no database.
// Run: node --import ./scripts/ts-resolve.mjs scripts/zdscope.test.ts
import assert from 'node:assert/strict'
import { oppTeam } from '../lib/oppteam'
import { jobUrl, jobDesigners, JOB_DESIGNERS } from '../lib/jobs'
import { directStream, STREAMS } from '../lib/salescore'
import { WORKSPACES } from '../lib/workspaces'

// ── Opportunities: whose ledger, whose domains, whose roster ────────────────
const pk = oppTeam('packaging')
assert.equal(pk.ledger, 'packaging')
assert.equal(pk.stream, 'pk_direct')
assert.deepEqual([...pk.domains], ['shopcardboardboxes.com', 'zeecustomboxes.com', 'zeeops.dev', 'thecosmeticboxes.com'])
assert.equal(pk.onRoster('samirkhan@shopcardboardboxes.com'), true)
assert.equal(pk.onRoster('dev@zeecustomboxes.com'), false, 'the Model Town roster is the @shopcardboardboxes.com mailboxes only')
assert.equal(pk.ownNames, false)

const zd = oppTeam('zeedesk')
assert.equal(zd.ledger, 'zeedesk', 'ZeeDesk reads its own ledger')
assert.equal(zd.stream, 'zd_direct')
assert.equal(STREAMS[zd.stream].workspace, 'zeedesk', 'and only a stream that belongs to it')
assert.equal(zd.onRoster('nathan@thewhiteboxes.com'), true, 'every ZeeDesk member is on its roster')
assert.equal(zd.onRoster(''), false)
assert.equal(zd.ownNames, true, 'ZeeDesk is shown its own members\' names only')
for (const d of pk.domains) assert.ok(!zd.domains.includes(d), `ZeeDesk must not carry the other team's domain ${d}`)

// A workspace without a ledger of its own in this screen reads none, as before.
assert.equal(oppTeam('sports').ledger, null)
// No team is ever handed a ledger or a stream that belongs to another.
for (const ws of WORKSPACES) {
  const t = oppTeam(ws)
  if (t.ledger) {
    assert.equal(t.ledger, ws, `${ws} reads the ${t.ledger} ledger`)
    assert.equal(STREAMS[t.stream].workspace, ws, `${ws} counts the stream ${t.stream}`)
    assert.equal(t.stream, directStream(ws))
  }
}

// ── Jobs: the link in a notification, and the default assignee ──────────────
assert.equal(jobUrl('packaging', 'job_abc_12345'), '/jobs/job_abc_12345')
assert.equal(jobUrl('sports', 'job_abc_12345'), '/jobs/job_abc_12345')
assert.equal(jobUrl('zeedesk', 'job_abc_12345'), '/#job/job_abc_12345')
assert.equal(jobUrl('zeedesk', 'a b/c'), '/#job/a%20b%2Fc')
assert.equal(jobUrl('packaging', 'a b/c'), '/jobs/a%20b%2Fc')

assert.deepEqual(jobDesigners('packaging'), JOB_DESIGNERS.packaging)
assert.deepEqual(jobDesigners('zeedesk'), [], 'ZeeDesk has no default assignee: a new job starts unassigned')
assert.deepEqual(jobDesigners('nowhere'), [])
for (const [ws, list] of Object.entries(JOB_DESIGNERS)) {
  if (ws !== 'zeedesk') for (const e of list) assert.ok(!jobDesigners('zeedesk').includes(e), 'another team\'s designer is never ZeeDesk\'s default')
}

console.log('zd scope: opportunities team profiles and job links hold')
