// Which pending bot drafts are withdrawn: `npm run test:draftwithdraw`.
import assert from 'node:assert/strict'
import { withdrawable } from '../lib/draftwithdrawcore'
import type { BotDraft } from '../lib/botdraft'

const d = (id: string, at: string, extra: Partial<BotDraft> = {}): BotDraft => ({
  id, step: 'first', status: 'pending', agent: 'samir@x.com', from: 's@site.com', to: 'c@c.com',
  subject: 'S', text: 'T', complete: true, missing: [], at, ...extra,
})
const drafts = [
  d('old-first', '2026-12-17T10:00:00Z'),
  d('sent', '2026-12-17T09:00:00Z', { status: 'sent' }),
  d('gone', '2026-12-17T09:30:00Z', { status: 'discarded' }),
  d('reply-to-this', '2026-12-17T11:00:00Z', { step: 'reply', inboundId: 'g2' }),
  d('later', '2026-12-17T13:00:00Z', { step: 'reply', inboundId: 'g3' }),
]
// marked not a lead / duplicate: every pending draft, nothing already decided
assert.deepEqual(withdrawable(drafts).map((x) => x.id), ['old-first', 'reply-to-this', 'later'])
// the customer wrote at 12:00 (gmail g4): drafts written before then go
assert.deepEqual(withdrawable(drafts, { before: '2026-12-17T12:00:00Z', keepInbound: 'g4' }).map((x) => x.id), ['old-first', 'reply-to-this'])
// ...but never the draft that answers that very email
assert.deepEqual(withdrawable(drafts, { before: '2026-12-17T12:00:00Z', keepInbound: 'g2' }).map((x) => x.id), ['old-first'])
// a draft written after the reply arrived is the bot's answer to it: kept
assert.deepEqual(withdrawable(drafts, { before: '2026-12-17T10:00:00Z' }).map((x) => x.id), [])
// an unreadable time withdraws on the other rules only
assert.deepEqual(withdrawable(drafts, { before: 'not a date' }).map((x) => x.id), ['old-first', 'reply-to-this', 'later'])
console.log('draftwithdraw: all passed')
