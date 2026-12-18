// Website chat bot (packaging + ZeeDesk): reply shaper, the one-measurement size question and
// "what number can I call you on" — ported from WizPack with its tests. Run: npm run test:chatshape
import assert from 'node:assert/strict'
import { shapeReply, replyIssues, modelPrompt, singleQuestion, flattenMarkdown } from '../lib/replyshape.ts'
import { priceIn } from '../lib/botprice.ts'
import { loneMeasurement, measureQuestion, withMeasureAsk, asksBothSides, measureTurnNote } from '../lib/onemeasure.ts'
import { asksOurNumber, wantsPerson, contactFacts, numberTurnNote, withOurNumber, ourNumberLine, saysOurNumber, telFromHtml, formatTel } from '../lib/chatnumber.ts'

const qCount = (t: string) => (t.match(/\?/g) ?? []).length
const wc = (t: string) => t.split(/\s+/).filter(Boolean).length

// Real long replies: every one ends with one question and fits the budget.
const REAL = [
  "Great brief — we can quote that for you. I can't see attachments here, but I'll get the team to work from your description. A specialist will confirm the exact board spec for hot fried chicken contact and whether we have a similar existing dieline. They'll also confirm sample availability, tooling costs and lead time on your custom quote. What's the best email to send everything to, and who should I make the quote out to?",
  "I'm sorry you couldn't reach us — the team may be outside business hours. The Tube Packaging is at (503) 358-0443, Monday to Saturday, 9:00 AM to 6:00 PM (local time). I'm not sure about a 980 number — could you share where you found that? What can I help you with today? What is the best email to send your custom quote to?",
  'Perfect! White lotion tubes are one of our specialties. To put together the right custom quote, what quantity are you looking for, and do you need any custom printing or branding on them? What is the best email to send your custom quote to?',
  "Perfect — kraft paper tubes are great for small products like lip balm, deodorant, or cosmetics. To put together a custom quote, what are those tubes for, and roughly how many do you need? What is the best email to send your custom quote to?",
]
for (const r of REAL) {
  assert.ok(replyIssues(r, { notFirst: true }).length > 0, `flagged: ${r.slice(0, 40)}`)
  const s = shapeReply(r, { notFirst: true }).text
  assert.ok(qCount(s) <= 1, `one question: ${s}`)
  assert.ok(wc(s) <= 45, `short (${wc(s)}): ${s}`)
  assert.deepEqual(replyIssues(s, { notFirst: true }), [], `clean after: ${s}`)
}

// Compound questions.
assert.equal(singleQuestion("What's the best email to send your custom quote to, and who should I make it out to?"), "What's the best email to send your custom quote to?")
assert.equal(singleQuestion('What size boxes do you need, and roughly how many?'), 'What size boxes do you need?')
assert.equal(singleQuestion('Kraft, white or black paper?'), 'Kraft, white or black paper?')
assert.equal(singleQuestion('Do you want matte or gloss?'), 'Do you want matte or gloss?')

// A second greeting goes; the first reply keeps its hello.
assert.equal(shapeReply('Hi! Looking for custom rigid boxes? I can help you get a quote.', { notFirst: true }).text, 'Looking for custom rigid boxes? I can help you get a quote.')
assert.ok(shapeReply('Hi! What are you packaging?', {}).text.startsWith('Hi!'))
// A sentence it already said goes.
assert.equal(shapeReply('Thanks. Who should I make the quote out to?', { notFirst: true, earlier: ['Who should I make the quote out to?'] }).text, 'Thanks.')

// Lists and bold become plain text.
assert.equal(flattenMarkdown('We offer:\n- **Kraft** tubes\n- White tubes'), 'We offer: Kraft tubes. White tubes.')
// Short replies pass untouched; decimals and sizes stay whole.
for (const ok of ['Got it — 3" length, 13" diameter. Is that correct?', 'Yes, we can make 0.040" walls. How many tubes do you need?', 'Our minimum order is 100 custom boxes.']) {
  assert.equal(shapeReply(ok, { notFirst: true }).text, ok)
}

// The email request replaces the model's own question instead of being a second one.

// The GREETING: line never reaches the model.
assert.equal(modelPrompt('GREETING: Hi! Looking for tubes?\n\nYou are a sales assistant.'), 'You are a sales assistant.')
assert.equal(modelPrompt('You are a sales assistant.'), 'You are a sales assistant.')

// Shaping never adds a price.
for (const r of REAL) assert.equal(priceIn(shapeReply(r).text), null)
// A request in statement form is a second question; filler gives way to the answer.
assert.equal(shapeReply("Thanks, so that's 5,000 at 3\" by 13\". Which product fits best? I'd also like your best email to send the custom quote to.", { notFirst: true }).text, "Thanks, so that's 5,000 at 3\" by 13\". Which product fits best?")
assert.equal(shapeReply('Thanks for the detail. We offer greaseproof board for hot food, confirmed on the quote. What is the best email to send it to?', { notFirst: true }).text, 'We offer greaseproof board for hot food, confirmed on the quote. What is the best email to send it to?')
console.log('replyshape: all passed')
let failed = 0
const bad = (m: string) => { failed++; console.error('FAIL', m) }
const eq = (got: unknown, want: unknown, what: string) => { if (got !== want) bad(`${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }

// ── which messages are "one measurement, side unknown" ──────────────────────
const YES: [string, string][] = [
  ['5,000. 13 inches', '13 inches'], ['13 inches', '13 inches'], ['5000 pcs 13 inch', '13 inch'], ['13"', '13 inches'],
  ['around 500, 8 cm', '8 cm'], ['I need 2000 of them, 120mm', '120mm'], ['size is 4.5 inches', '4.5 inches'], ['1000 boxes 13 in', '13 inches'],
  ['6-inch', '6 inch'], ['10 CM please', '10 CM'],
]
for (const [t, want] of YES) eq(loneMeasurement(t), want, `lone "${t}"`)
const NO = [
  '5,000', '5000 pieces', 'hello', '', '13 inches tall', '13 inch height', '3 inch diameter', '13 x 5 inches', '13x5x2 in', '4" x 6"',
  '13 inches high and 3 inches wide', '13 inches and 3 inches', 'L 13 W 5 H 2 inches', '10 inches long', '500 in total', 'I need 500 in 2 weeks',
  '12 oz cups', '250 ml bottle', 'need it in 13 days', 'my number is 0412 345 678', '13 inches by 5 inches', '8.5 x 11 inches', '2 inch deep',
  '13 inch square box', '5,000 13', '100 feet wide',
  '2"x2"x2"', '25cm x32cm', '10cm x 20cm', '4in x 6in',
]
for (const t of NO) if (loneMeasurement(t) !== null) bad(`should not be a lone measurement: "${t}" -> ${loneMeasurement(t)}`)
// An answer to a question about one side is not ambiguous, and it never loops.
eq(loneMeasurement('13 inches', 'Is 13 inches the diameter or the height, and what is the other measurement?'), null, 'answer to the size question')
eq(loneMeasurement('3 inches', 'Thanks. What is the diameter?'), null, 'answer to "what is the diameter"')
eq(loneMeasurement('5,000. 13 inches', 'Sure. What quantity and size do you need?'), '13 inches', 'answer to "quantity and size"')
eq(loneMeasurement('5,000. 13 inches', 'What is the best email to send your custom quote to?'), '13 inches', 'after the email ask')

// ── the question ────────────────────────────────────────────────────────────
eq(measureQuestion('13 inches', 'I want plain white candle tubes with a lid\n5,000. 13 inches'), 'Is 13 inches the diameter or the height, and what is the other measurement?', 'tube question')
eq(measureQuestion('13 inches', 'printed cone sleeves for ice cream cones'), 'Is 13 inches the diameter or the height, and what is the other measurement?', 'cone question')
eq(measureQuestion('13 inches', 'custom printed mailer bags for my shop'), 'Is 13 inches the width or the height, and what is the other measurement?', 'bag question: no diameter')
eq(measureQuestion('8 cm', 'mailer boxes'), 'Is 8 cm the width or the height, and what is the other measurement?', 'box question: no diameter')
if (!/Do not assume/.test(measureTurnNote('13 inches')) || !/not for an email/.test(measureTurnNote('13 inches'))) bad('turn note lost its two rules')

for (const t of ['2 mm rigid paperboard', '9” pizza box', '9 or 10 inch pizza boxes. maybe 200?', '3 mm thick board'])
  if (loneMeasurement(t) !== null) bad(`ZeeOps: not a missing side: "${t}"`)
eq(loneMeasurement('5” burger box'), '5 inches', 'a burger box still gets the question')
if (failed) { console.error(failed + ' one-measure checks failed'); process.exit(1) }
// ── 17 Dec 2026: "what number can I call you on" is a question about OUR number ──
// Asking FOR our number, or how/when to call us: answered, never a hand-off.
const ASK_NUMBER = [
  'what number can I call you on', 'What number can I call you on?', "what's your phone number", 'whats ur number',
  'wats your nmber', 'can I call you?', 'can i cal you', 'Can I ring you?', 'could I ring you tomorrow', 'how do I phone you',
  'how can I call you guys', 'is there a number I can call', 'do you have a phone number', 'Do you have a telephone number I can ring?',
  'contact number please', 'phone number?', 'your contact no', 'which number do I ring you on', 'can I give you a call',
  'is it ok if I call you', 'I want to call you, what is the number', 'what time can I call', 'when can I ring you',
  'do you have a helpline', 'what is the best number to reach you on', 'can we call your office', 'give me your phone numbr',
  'aap ka number kya hai', 'I’d rather call you, what’s the number', 'can I call you on +1 (839) 269-1435?',
]
for (const t of ASK_NUMBER) {
  assert.equal(asksOurNumber(t), true, `asks for our number: ${t}`)
  assert.equal(wantsPerson(t), false, `must NOT be a hand-off: ${t}`)
}
// Asking US to call THEM, or for a person: still a hand-off, never a number answer.
const CALL_ME = [
  'call me', 'please call me on 07700 900123', 'can someone call me', 'Can someone ring me please', 'have someone ring me',
  'could you ring me tomorrow', 'I want to talk to a human', 'I want to speak to an agent', 'let me talk to the manager',
  'give me a call', 'give us a ring', 'call back please', 'can you phone me', 'pls cal me bak, call me on 07700900123',
  'my number is 07700 900123, call me', 'ring 07700 900123 after 5', 'you can call on +1 718 395 8979', 'I would like a call',
  'can I speak to someone? what is your number', 'what is your number, I need a real person', 'phone me when you can',
  'get someone to call me', 'mujhe call karo', 'callback',
]
for (const t of CALL_ME) {
  assert.equal(wantsPerson(t), true, `still a hand-off: ${t}`)
  assert.equal(asksOurNumber(t), false, `not a number question: ${t}`)
}
// Neither: ordinary messages, and a phone number given with an order, stay ordinary.
for (const t of ['i need 500 phone case boxes', 'do you have phone boxes', 'John, john@x.com, phone 07700 900123', 'number of boxes is 500',
  'what is the minimum number', 'can I call it a mailer box', 'do you have any phone packaging', '5000 10000', 'my order number is 12345678901']) {
  assert.equal(asksOurNumber(t), false, `not a number question: ${t}`)
  assert.equal(wantsPerson(t), false, `not a hand-off: ${t}`)
}

// The site's own facts, read from its CONTACT line; nothing invented.
const US_PROMPT = 'You help.\nCONTACT (exactly as shown on the website; share it when asked, never change it): phone +1 (463) 307-6668; email info@zeecustomboxes.com; address 1121 neshaminy valley drive bensalem Pennsylvania, 19020, USA; hours 24/7 Available.\nPRICING: never.'
const UK_PROMPT = 'CONTACT (exactly as shown on the website; share it when asked, never change it): phone +44 7482 797986; email info@conesleeves.co.uk; address 7 Greys Court, Kingsland Grange, Warrington, WA1 4SH, United Kingdom.\nturnaround hours 24 of delivery'
assert.deepEqual(contactFacts(US_PROMPT), { phone: '+1 (463) 307-6668', hours: '24/7 Available' })
assert.deepEqual(contactFacts(UK_PROMPT), { phone: '+44 7482 797986', hours: null })
assert.deepEqual(contactFacts('CONTACT: email a@b.com; hours Mon-Fri 9am - 6:30pm EST.'), { phone: null, hours: 'Mon-Fri 9am - 6:30pm EST' })
assert.deepEqual(contactFacts('no contact line here, phone 123'), { phone: null, hours: null })
assert.deepEqual(contactFacts(null), { phone: null, hours: null })
const US = contactFacts(US_PROMPT), UK = contactFacts(UK_PROMPT)
// The reply always carries the number (and the hours when the site states them).
assert.equal(ourNumberLine(US), 'You can call us on +1 (463) 307-6668. Our hours: 24/7 Available.')
assert.equal(ourNumberLine(UK), 'You can call us on +44 7482 797986.')
assert.equal(ourNumberLine({ phone: null, hours: '24/7' }), '')
assert.equal(withOurNumber('Sure, happy to help with that.', US), 'You can call us on +1 (463) 307-6668. Our hours: 24/7 Available. Sure, happy to help with that.')
assert.equal(withOurNumber('You can reach us at +1 463-307-6668, we are available 24/7.', US), 'You can reach us at +1 463-307-6668, we are available 24/7.')
assert.equal(withOurNumber('Call +1 (463) 307-6668.', US), 'Call +1 (463) 307-6668. Our hours: 24/7 Available.')
// The line that started this: "passed your request to our team" is dropped, the number goes in.
const BAD = 'I am the virtual assistant. I have passed your request to our team and a team member will contact you. What is your name?'
const fixed = withOurNumber(BAD, UK)
assert.ok(saysOurNumber(fixed, UK.phone!), fixed); assert.doesNotMatch(fixed, /passed your request/i)
assert.equal(saysOurNumber('email 4474827979@x.com', '+44 7482 797986'), false)
assert.equal(withOurNumber('We have no phone line.', { phone: null, hours: null }), 'We have no phone line.')
// The turn note names the number, forbids the tag and the "passed to the team" line, and no price anywhere.
for (const f of [US, UK, { phone: null, hours: null }]) {
  const n = numberTurnNote(f)
  assert.match(n, /No price/); assert.doesNotMatch(n, /\[\[PERSON\]\]|HANDOFF/); assert.equal(priceIn(n), null)
  if (f.phone) { assert.ok(n.includes(f.phone)); assert.equal(priceIn(ourNumberLine(f)), null) }
  else assert.match(n, /Never invent a number/)
}
for (const p of ['+1 (839) 269-1435', '+44 7700 157838', '(503) 358-0443', '0161 496 0000'])
  assert.equal(priceIn(ourNumberLine({ phone: p, hours: 'Mon - Fri 8:00AM -8:00PM' })), null, `a phone number is not a price: ${p}`)

// ZeeOps prompts separate the CONTACT parts with commas.
assert.deepEqual(contactFacts('CONTACT: email info@thefoodtrays.com, phone (503) 461-4788, WhatsApp on the same number.'), { phone: '(503) 461-4788', hours: null })
assert.deepEqual(contactFacts('CONTACT: email info@x.com, WhatsApp +1 503-358-0443. The number is not a local office.'), { phone: null, hours: null })
// The live site's tel: link: the most used one wins; formatted for a reader.
assert.equal(telFromHtml('<a href="tel:+15034614788">x</a><a href="tel:+15034614788">y</a><a href="tel:+447458651107">z</a>'), '+1 (503) 461-4788')
assert.equal(telFromHtml('<a href="tel:123">short</a>'), null)
assert.equal(telFromHtml('no links'), null)
assert.equal(formatTel('+447458651107'), '+44 7458 651107')
assert.equal(formatTel('+19804605994'), '+1 (980) 460-5994')

console.log('chatshape: all checks passed')
