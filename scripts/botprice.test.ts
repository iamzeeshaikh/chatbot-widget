// No bot states a price (lib/botprice.ts). Run: npm run test:botprice
import assert from 'node:assert/strict'
import { priceIn, cutPricedSentences, withoutPrice, priceSafe, PRICE_FALLBACK_ASK, PRICE_FALLBACK_HAVE_EMAIL } from '../lib/botprice.ts'
import { replyProblem } from '../lib/wabot.ts'

// The reply that started this (Order Cardboard Boxes, 2026-12-03).
const SAORI = "No problem. A specialist will confirm the exact price, but our double wall boxes start from around £0.25 per unit — yours will be bespoke-sized, so I'll get a formal quote together for you. What's the best email to send it to?"
assert.equal(priceIn(SAORI), '£0.25')

// Every way a price gets said.
for (const t of [
  'Our boxes start from $0.30 per unit.',
  'Starting from £0.25 a box.',
  'That would be around 30 cents each.',
  'Prices begin at 25p per unit.',
  'It is about 2 pounds per box.',
  'Roughly 450 USD for that run.',
  'You get 10% off on 1,000 or more.',
  'We can offer a discount of 15 on that.',
  'Around €1.20 per piece.',
]) assert.ok(priceIn(t), `should be caught: ${t}`)

// What is not a price.
for (const t of [
  'Our minimum order is 100 boxes and production takes 4 to 6 business days.',
  'The box holds up to 20 pounds of product.',
  'Sizes run from 8 oz to 16 oz.',
  'Call us on +44 7578 382054.',
  'We print in up to 4 colours on 350gsm board.',
  'Our team will send the exact price in a custom quote.',
  'That size is 720 x 520 x 500 mm.',
]) assert.equal(priceIn(t), null, `should pass: ${t}`)

// The visitor's own budget, repeated back, is theirs.
assert.equal(priceIn('I have noted your budget of $500 for the team.', 'my budget is $500 in total'), null)
assert.equal(priceIn('I have noted your budget of $500, and boxes start from $0.30.', 'my budget is $500'), '$0.30')

// A decimal point does not split the priced sentence.
assert.equal(cutPricedSentences(SAORI), "No problem. What's the best email to send it to?")
// Too little left to stand alone: the fixed line goes out instead.
assert.equal(withoutPrice(SAORI, '', false), PRICE_FALLBACK_ASK)
assert.equal(withoutPrice(SAORI, 'me@example.com', true), PRICE_FALLBACK_HAVE_EMAIL)
const LONGER = 'Happy to help with that. Our mailer boxes start from $0.30 per unit. Could you tell me the size and the quantity you have in mind?'
assert.equal(withoutPrice(LONGER, '', false), 'Happy to help with that. Could you tell me the size and the quantity you have in mind?')
assert.equal(priceIn(PRICE_FALLBACK_ASK), null)
assert.equal(priceIn(PRICE_FALLBACK_HAVE_EMAIL), null)

// The check as the chat runs it.
let calls = 0
const clean = await priceSafe('What size do you need?', { visitorText: '', hasEmail: false, rewrite: async () => { calls++; return 'x' } })
assert.deepEqual([clean.text, clean.how, calls], ['What size do you need?', 'clean', 0])
const rewritten = await priceSafe(SAORI, { visitorText: '', hasEmail: false, rewrite: async () => 'Our team will send the exact price in a custom quote. What is the best email for it?' })
assert.deepEqual([rewritten.how, priceIn(rewritten.text)], ['rewritten', null])
// The rewrite states a price again, fails, or throws: still no price goes out.
for (const rewrite of [async () => 'Still from £0.25 per unit. Your email?', async () => null, async () => { throw new Error('model down') }]) {
  const r = await priceSafe(SAORI, { visitorText: '', hasEmail: false, rewrite })
  assert.equal(r.how, 'cut'); assert.equal(priceIn(r.text), null); assert.equal(r.found, '£0.25')
}

// WhatsApp assistant: a price is refused even when the site itself publishes it.
const FACTS = 'Minimum order is 100 boxes, starting from $0.30 per box. Production takes 4 to 6 business days.'
const base = { uk: false, siteKnown: true, firstReply: false, customerText: 'how much for 500 boxes' }
assert.match(String(replyProblem('Our boxes are starting from $0.30 per box. What size do you need?', FACTS, base)), /states a price/)
assert.equal(replyProblem('Our team will send the exact price in your custom quote. What size do you need?', FACTS, base), null)
assert.equal(replyProblem('Our minimum order is 100 boxes. What size do you need?', FACTS, base), null)

console.log('botprice: all checks passed')
