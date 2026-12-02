// The intake's "not a customer" rules must never drop a real enquiry. These
// customers were wrongly caught by the 1 Dec patterns (reviewer, 2 Dec 2026);
// the pitches below must still be caught. Run: npm run test:pitchfilter
import { isLikelySpamQuote, notACustomerReason } from '../lib/quoteintake.ts'

const customers = [
  'Hi, we are a skincare brand and our manufacturer is based in China. We need 2,000 printed cartons for serum bottles.',
  'We are a peptide brand and our factory is in Hangzhou. Please quote 1000 vial boxes.',
  'Our gloves are made in Sialkot and we need custom retail boxes for them, 500 pcs.',
  'Let me introduce my company: we are a bakery in Leeds and need 300 cake boxes with our logo.',
  'I am a supplier of organic soaps to shops in Texas and need 5000 boxes with a window.',
  'We are a leading manufacturer and supplier of CBD tinctures, looking for 10k printed boxes.',
  'We are looking for an OEM manufacturing partner for our packaging, can you help with 2,000 mailer boxes?',
  'I wanted to let you know about our new candle line, we need boxes for 3 sizes, 400 each.',
  'This is my last email on this, we went with another supplier for now but may come back next year.',
  'I own sweetco.com and the domain should be printed on the lid of 500 boxes.',
  'Hi, our manufacturer is from China and ships the products to us; we need the boxes made in the US.',
  'We are a candle factory, we specialize in producing soy candles, and need 5000 boxes.',
]
const pitches = [
  'Dear Shop Bubble Mailers Team, Greetings from STARPACK, China! As a professional packaging manufacturer, STARPACK would like to explore the possibility of becoming your reliable OEM manufacturing partner in China.',
  "I'm Wajid from Auriqo Sports, a custom manufacturer in Sialkot, Pakistan. We make custom teamwear in house for dealers like yours.",
  'Good day I wanted to let you know about our new dog harness. It is personalized for each dog. Plus, we offer a lifetime warranty and I think your dog would love it.',
  "Hi, I'm Sophia Henry. I own taptog.com — a short, memorable domain for tap-to-pay. It's available, and I thought of you.",
  'Hi, This is my last email on this. If someone else on your team handles content or PR, I would be glad to know who.',
  'Hi, I am Alyssa Lee from Kexin Packaging, a Chinese manufacturer specializing in custom flexible pouches. Our one-stop service includes printing options.',
]
let fail = 0
for (const c of customers) if (isLikelySpamQuote(c, null)) { fail++; console.log('DROPPED CUSTOMER:', notACustomerReason(c), '|', c.slice(0, 90)) }
for (const p of pitches) if (!isLikelySpamQuote(p, null)) { fail++; console.log('PITCH LET THROUGH:', p.slice(0, 90)) }
console.log(fail ? `pitch filter: ${fail} failure(s)` : `pitch filter: ${customers.length} customers kept, ${pitches.length} pitches caught`)
if (fail) process.exit(1)
