// Unsent bot drafts: `npm run test:draftwait`.
import assert from 'node:assert/strict'
import { decideDraftAlert, draftWaitStage, draftTaskStep, draftAlertCopy, draftWaitKey } from '../lib/draftwaitcore'

const now = new Date('2026-12-18T15:00:00Z')
const ago = (h: number) => new Date(now.getTime() - h * 3_600_000).toISOString()
assert.equal(draftWaitStage(ago(23.9), now), 0)
assert.equal(draftWaitStage(ago(24), now), 1)
assert.equal(draftWaitStage(ago(48), now), 2)
const base = { draftId: 'd1', owner: 'samir@x.com', now, claimed: new Set<string>() }
assert.deepEqual(decideDraftAlert({ ...base, at: ago(10) }), { action: 'skip', why: 'young' })
assert.deepEqual(decideDraftAlert({ ...base, at: ago(25) }), { action: 'send', stage: 1, key: draftWaitKey('d1', 1), to: 'samir@x.com' })
assert.deepEqual(decideDraftAlert({ ...base, at: ago(25), claimed: new Set([draftWaitKey('d1', 1)]) }), { action: 'skip', why: 'done' })
assert.deepEqual(decideDraftAlert({ ...base, at: ago(49), claimed: new Set([draftWaitKey('d1', 1)]), lastAlertAt: now.getTime() - 25 * 3_600_000 }).action, 'send')
assert.deepEqual(decideDraftAlert({ ...base, at: ago(49), lastAlertAt: now.getTime() - 3_600_000 }), { action: 'skip', why: 'gap' })
assert.deepEqual(decideDraftAlert({ ...base, at: ago(30), owner: '' }), { action: 'skip', why: 'unowned' })
assert.deepEqual(decideDraftAlert({ ...base, at: ago(24 * 8) }), { action: 'skip', why: 'stale' })
// the task titles lib/quotebot.ts writes
assert.equal(draftTaskStep('Review and send the first reply to Ann — the bot drafted it on the record (all details given)', 'zeeops-bot'), 'first')
assert.equal(draftTaskStep('Review and send the reply to Ann — the bot drafted it on the record', 'zeeops-bot'), 'reply')
assert.equal(draftTaskStep('Review and send the first reply to Ann', 'samir@x.com'), null)
assert.equal(draftTaskStep('Call Ann', 'zeeops-bot'), null)
assert.match(draftAlertCopy(2, { who: 'Ann', site: 'Site', kind: 'First reply' }).title, /48h/)
console.log('draftwait: all passed')
