import assert from 'node:assert/strict'
import { botNoticeText, QUIET_KINDS } from '../lib/botmailnotice.ts'
const m = botNoticeText({ kind: 'first', customer: 'a@b.com', subject: 'Custom <boxes>', siteId: 'thecookiebags', url: 'https://chat.zeeops.dev/leads/quote-1' })
assert.equal(m.subject, 'Bot sent a first email to a@b.com')
assert.match(m.text, /Open the lead: https:\/\/chat\.zeeops\.dev\/leads\/quote-1/)
assert.match(m.html, /Custom &lt;boxes&gt;/)
assert.doesNotMatch(m.text + m.html, /claude|anthropic/i)
assert.equal(botNoticeText({ kind: 'quote_fu', customer: 'x', subject: 's', siteId: 'y', url: 'u' }).subject, 'Bot sent a quote follow-up to x')
assert.deepEqual([...QUIET_KINDS].sort(), ['followup', 'quote_fu'])
assert.ok(!QUIET_KINDS.has('first') && !QUIET_KINDS.has('reply') && !QUIET_KINDS.has('review_ask'))
console.log('botnotice ok')
