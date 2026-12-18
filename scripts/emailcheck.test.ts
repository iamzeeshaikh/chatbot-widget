// Address checks and bounce reading: `npm run test:emailcheck`.
import assert from 'node:assert/strict'
import { typoProblem, isBounce, bounceDetails, bounceTaskTitle, wrongAddressTaskTitle, editDistance } from '../lib/emailcheckcore'

// ── typos of big providers (18 Dec 2026 real case: tausifrubab7@gmail.con) ──
for (const a of ['tausifrubab7@gmail.con', 'a@gmial.com', 'a@gmai.com', 'a@gnail.com', 'a@gmail.co', 'a@gmail.cm', 'a@gmail.comm',
  'a@hotmial.com', 'a@hotmai.com', 'a@yaho.com', 'a@yahooo.com', 'a@outlok.com', 'a@iclod.com', 'a@aol.con', 'a@gmail', 'a@company.con']) {
  assert.ok(typoProblem(a), `should flag ${a}`)
}
assert.equal(typoProblem('tausifrubab7@gmail.con')?.suggestion, 'tausifrubab7@gmail.com')
assert.equal(typoProblem('a@hotmial.com')?.suggestion, 'a@hotmail.com')
// ── real addresses must never be flagged ──
for (const a of ['a@gmail.com', 'a@googlemail.com', 'a@ymail.com', 'a@mail.com', 'a@email.com', 'a@gmx.com', 'a@yahoo.co.uk', 'a@yahoo.fr',
  'a@hotmail.co.uk', 'a@hotmail.fr', 'a@outlook.be', 'a@icloud.com', 'a@me.com', 'a@aol.com', 'a@btinternet.com', 'a@company.co.uk',
  'smfritscher@email.shc.edu', '5qu6dh@mail.instinct.com', 'janeane@tatsutea.com', 'jjm@lipf.com', 'x@zeecustomboxes.com', 'a@comcast.net']) {
  assert.equal(typoProblem(a), null, `should not flag ${a}`)
}
assert.equal(editDistance('gmial', 'gmail'), 1)
assert.equal(editDistance('hotmial', 'hotmail'), 1)

// ── bounces (texts as Gmail writes them, from real notices on file) ──
const tatsu = { from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Failure)',
  body: "** Address not found ** Your message wasn't delivered to janeane@tatsuetea.com because the domain tatsuetea.com couldn't be found. Check for typos or unnecessary spaces and try again." }
assert.equal(isBounce(tatsu), true)
assert.deepEqual(bounceDetails(tatsu.body), { address: 'janeane@tatsuetea.com', reason: 'that domain does not exist' })
const bibu = "** Address not found ** Your message wasn't delivered to bibu@gmail.com because the address couldn't be found, or is unable to receive mail."
assert.deepEqual(bounceDetails(bibu), { address: 'bibu@gmail.com', reason: 'no such mailbox' })
const full = "** Recipient inbox full ** Your message couldn't be delivered to rickyaqudelo@gmail.com. Their inbox is full, or it's getting too much mail right now."
assert.deepEqual(bounceDetails(full), { address: 'rickyaqudelo@gmail.com', reason: 'their mailbox is full' })
const blocked = '** Message blocked ** Your message to chez@chezstudio.com has been blocked. See technical details below for more information.'
assert.equal(bounceDetails(blocked).address, 'chez@chezstudio.com')
assert.equal(bounceDetails('something odd', 'Fallback@X.com').address, 'fallback@x.com')
// a delay is not a failure; a customer's own message is not a bounce
assert.equal(isBounce({ from: 'mailer-daemon@googlemail.com', subject: 'Delivery Status Notification (Delay)', body: 'still trying' }), false)
assert.equal(isBounce({ from: 'ann@shop.com', subject: 'Re: your quote', body: 'Thanks, the size is 4x4' }), false)
assert.equal(isBounce({ from: 'postmaster@outlook.com', subject: 'Undeliverable: Price quote', body: '' }), true)

assert.match(bounceTaskTitle('bibu@gmail.com', 'no such mailbox', 'Bibu'), /^Email to bibu@gmail.com bounced \(no such mailbox\) — get the correct email for Bibu$/)
assert.match(wrongAddressTaskTitle('janeane@tatsuetea.com', { reason: 'the domain tatsuetea.com does not exist' }, 'Tatsu tea'), /^Get the correct email from Tatsu tea — janeane@tatsuetea.com looks wrong \(the domain tatsuetea.com does not exist\)/)
console.log('emailcheck: all passed')
