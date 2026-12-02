// No internal money (PayPal fees, PKR rates, costs) may reach the Ask ZeeOps
// model. Asserts the scrubber, and that a lead whose notes carry paypal-sync's
// "PayPal fee" never shows the fee in the built per-lead context (2 Dec 2026).
import { stripInternalMoney } from '../lib/internalmoney.ts'
import { buildLeadContext } from '../lib/askleadops.ts'

let fail = 0
const check = (ok: boolean, msg: string) => { if (!ok) { fail++; console.log('FAIL', msg) } }
const cases: [string, string[], string[]][] = [
  ['Payment received $1,550.00 · PayPal invoice 0039 · 2026-11-30 · PayPal fee $49.75', ['49.75', 'fee'], ['1,550.00', '0039']],
  ['rate 265.98 PKR/USD: PayPal turned $1500.25 into £1170', ['265.98', 'PKR'], []],
  ['Production cost Rs 155,000 and shipping cost PKR 57,450 confirmed', ['155,000', '57,450'], ['confirmed']],
  ['vendor cost $417.50 paid on Alibaba', ['417.50'], ['Alibaba']],
  ['fee: £9.67 charged', ['9.67'], ['charged']],
  ['Customer approved 500 boxes at $0.30 each, total $150', [], ['$0.30', '$150']],
]
for (const [inp, gone, kept] of cases) {
  const out = stripInternalMoney(inp)
  for (const g of gone) check(!out.toLowerCase().includes(g.toLowerCase()), `leak "${g}" in "${out}"`)
  for (const k of kept) check(out.includes(k), `lost "${k}" in "${out}"`)
}
check(stripInternalMoney('Shipping cost $25 to London', { costs: false }).includes('$25'), 'customer-facing cost kept in our emails')

const rec = {
  id: 'quote-test', contact: { name: 'Test' }, captured: { name: '' }, siteName: 'Test Site', stage: 'won', sourceLabel: 'Custom quote',
  createdAt: '2026-11-20T10:00:00Z', lastReplyAt: null, unreadReplies: 0, value: { estimated: 1550, won: 1550, currency: 'USD' },
  quoteMessage: '[Custom Quote] 500 folders', botDraft: null, openTasks: [{ title: 'Pay vendor Rs 120,000', type: 'todo', due_at: '2026-12-03' }],
  notes: [
    { id: 'n1', at: '2026-11-30T18:40:00Z', author: 'paypal-sync', body: 'Payment received $1,550.00 · PayPal invoice 0039 · 2026-11-30 · PayPal fee $49.75' },
    { id: 'n2', at: '2026-11-30T19:00:00Z', author: 'samirkhan@shopcardboardboxes.com', body: 'Customer paid; production cost Rs 98,000, fee $49.75' },
  ],
  timeline: [{ id: 'e1', at: '2026-11-25T10:00:00Z', kind: 'email', email: { subject: 'Quote', body: 'Total $1,550 for 500 folders, shipping cost $0' } }],
}
const ctx = JSON.stringify(buildLeadContext(rec as never, { tier: null, owner: 'Samir', siteDomain: 'thecustomfolders.com', payment: null }))
for (const g of ['49.75', '98,000', '120,000', 'PayPal fee']) check(!ctx.includes(g), `context leaks "${g}"`)
check(ctx.includes('1,550'), 'context keeps the price the customer was quoted')
console.log(fail ? `internal money: ${fail} failure(s)` : 'internal money: all checks passed')
if (fail) process.exit(1)
