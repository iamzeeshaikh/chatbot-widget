// Speed-to-lead ladder decisions: `npm run test:speedladder`.
import assert from 'node:assert/strict'
import { planLadder, ladderKey, isHumanReplyRow, itemUrl, ownerMailCopy, type LadderItem } from '../lib/speedladdercore'

const now = new Date('2026-12-18T15:00:00Z') // 20:00 PKT
const ago = (m: number) => new Date(now.getTime() - m * 60_000).toISOString()
const item = (over: Partial<LadderItem>): LadderItem => ({ kind: 'lead', id: 'L1', ws: 'packaging', siteId: 's', siteName: 'Site', name: 'Ann', text: 'hi', since: ago(1), answered: false, ...over })
const steps = (r: ReturnType<typeof planLadder>) => r.plans.map((p) => `${p.step}:${p.item.id}`).sort()

// 0 min: packaging enquiry → online agents; chats and ZeeDesk get none (their intake already pushes everyone).
assert.deepEqual(steps(planLadder({ now, items: [item({ since: ago(1) })], sent: new Set(), quiet: false })), ['0:L1'])
assert.deepEqual(steps(planLadder({ now, items: [item({ kind: 'chat', since: ago(1) })], sent: new Set(), quiet: false })), [])
assert.deepEqual(steps(planLadder({ now, items: [item({ ws: 'zeedesk', since: ago(1) })], sent: new Set(), quiet: false })), [])
// 5 and 15 min
assert.deepEqual(steps(planLadder({ now, items: [item({ since: ago(6) })], sent: new Set(), quiet: false })), ['0:L1', '5:L1'])
assert.deepEqual(steps(planLadder({ now, items: [item({ kind: 'chat', ws: 'zeedesk', since: ago(16) })], sent: new Set(), quiet: false })), ['15:L1', '5:L1'])
// once per step: sent keys are never repeated
const it16 = item({ since: ago(16) })
const sent = new Set([ladderKey(0, it16), ladderKey(5, it16), ladderKey(15, it16)])
assert.deepEqual(steps(planLadder({ now, items: [it16], sent, quiet: false })), [])
// quiet if answered, closed, quiet hours, or stale (backlog after a deploy)
assert.deepEqual(steps(planLadder({ now, items: [item({ since: ago(16), answered: true })], sent: new Set(), quiet: false })), [])
assert.deepEqual(steps(planLadder({ now, items: [item({ since: ago(16), closed: true })], sent: new Set(), quiet: false })), [])
assert.deepEqual(steps(planLadder({ now, items: [item({ since: ago(16) })], sent: new Set(), quiet: true })), [])
assert.deepEqual(steps(planLadder({ now, items: [item({ since: ago(61) })], sent: new Set(), quiet: false })), [])
// owner email at most every 15 minutes per desk
const r = planLadder({ now, items: [item({ since: ago(20) })], sent: new Set([ladderKey(0, item({ since: ago(20) })), ladderKey(5, item({ since: ago(20) }))]), quiet: false, lastOwnerMailAt: { packaging: ago(5) } })
assert.deepEqual(steps(r), [])
assert.equal(r.skipped.length, 1)
const r2 = planLadder({ now, items: [item({ since: ago(20) })], sent: new Set(), quiet: false, lastOwnerMailAt: { zeedesk: ago(5) } })
assert.ok(steps(r2).includes('15:L1'), 'the other desk\'s email does not hold this one')
// a person's reply
assert.equal(isHumanReplyRow('crm_email', JSON.stringify({ bot: true })), false)
assert.equal(isHumanReplyRow('crm_email', JSON.stringify({ bot: true, reviewedBy: 'samir' })), true)
assert.equal(isHumanReplyRow('crm_email', JSON.stringify({ sentBy: 'samir' })), true)
assert.equal(isHumanReplyRow('crm_wa_out', JSON.stringify({ bot: true })), false)
assert.equal(isHumanReplyRow('crm_call', JSON.stringify({ by: 'x', status: 'completed' })), true)
assert.equal(isHumanReplyRow('crm_call', JSON.stringify({ status: 'no-answer' })), false)
assert.equal(isHumanReplyRow('admin', 'hello'), true)
// links open on the right desk
assert.equal(itemUrl(item({ kind: 'chat', ws: 'zeedesk', id: 'S1' })), '/#chats/S1')
assert.equal(itemUrl(item({ kind: 'lead', id: 'L9' })), '/leads/quote-L9')
const m = ownerMailCopy('ZeeDesk', 'https://app.zeedesk.dev', [{ step: 15, key: 'k', item: item({ ws: 'zeedesk', kind: 'chat', id: 'S1', since: ago(16) }) }], now)
assert.ok(m.text.includes('https://app.zeedesk.dev/#chats/S1') && !/ZeeOps/.test(m.text + m.subject))
console.log('speedladder: all passed')
