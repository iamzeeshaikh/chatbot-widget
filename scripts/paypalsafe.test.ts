// The safe PayPal invoice shape keeps every total to the cent, writes the
// currency symbol in descriptions and stays inside PayPal's limits; the error
// reader turns PayPal's refusals into plain English. Run: npm run test:paypalsafe
import { buildDraftBody, expectedTotalCents, explainPaypalError, oneLineInvoice } from '../lib/paypalinvoiceshape.ts'
import type { NewPpInvoice } from '../lib/paypalapi.ts'

let failed = 0
const ok = (cond: boolean, what: string) => { if (!cond) { failed++; console.error('FAIL', what) } }

const base: Omit<NewPpInvoice, 'items'> = {
  number: '0099', currency: 'USD', date: '2026-12-01', dueDate: '2026-12-10',
  recipient: { email: 'test@example.com', name: 'Test Person', company: 'Co', address: 'a\nb', phone: '' },
  shipTo: { name: 'Ship Name', company: '', address: 'x' }, taxPercent: 0, note: 'n'.repeat(5000), terms: '', reference: 'R'.repeat(200), minimumDue: null,
}
type Item = { quantity: string; unit_amount: { value: string }; name: string; description?: string; tax?: { percent: string } }
const sumBody = (b: Record<string, unknown>, pct: number) => (b.items as Item[]).reduce((s, it) => {
  const line = Math.round(Number(it.quantity) * Number(it.unit_amount.value) * 100)
  return s + line + Math.round(line * pct / 100)
}, 0)

const cases: NewPpInvoice[] = [
  { ...base, items: [{ name: 'Stickers', description: '', quantity: 35500, unitPrice: 0.17 }] },
  { ...base, items: [{ name: 'Cartons', description: 'x', quantity: 7000, unitPrice: 0.248 }, { name: 'Setup', description: '', quantity: 1, unitPrice: 50 }] },
  { ...base, currency: 'GBP', items: [{ name: 'N'.repeat(300), description: 'd'.repeat(2000), quantity: 500, unitPrice: 2.35 }] },
  { ...base, taxPercent: 8.25, minimumDue: 412.5, items: [{ name: 'Mailers', description: '', quantity: 300, unitPrice: 2.75 }, { name: 'Inserts', description: '', quantity: 333, unitPrice: 0.333 }] },
]
for (const [n, c] of cases.entries()) {
  const want = expectedTotalCents(c)
  for (const shape of ['normal', 'safe'] as const) {
    const b = buildDraftBody(c, shape)
    ok(Math.abs(sumBody(b, c.taxPercent) - want) <= c.items.length, `case ${n} ${shape}: body total ${sumBody(b, c.taxPercent)} vs ${want}`)
    const items = b.items as Item[]
    ok(items.every((it) => Number(it.quantity) <= 10000), `case ${n} ${shape}: quantity over 10,000`)
    if (shape === 'safe') {
      ok(items.every((it) => it.quantity === '1'), `case ${n} safe: every line one unit`)
      ok(items.every((it) => it.name.length <= 127), `case ${n} safe: name ≤127`)
      ok(items.every((it) => (it.description ?? '').length <= 1000), `case ${n} safe: description ≤1000`)
      const d = b.detail as { reference?: string; note?: string; payment_term?: { due_date?: string } }
      ok((d.reference ?? '').length <= 120 && (d.note ?? '').length <= 4000, `case ${n} safe: reference/note limits`)
      ok(!d.payment_term?.due_date, `case ${n} safe: due on receipt`)
      ok(!('shipping_info' in ((b.primary_recipients as Record<string, unknown>[])[0])), `case ${n} safe: no shipping_info`)
      const sym = c.currency === 'GBP' ? '£' : '$'
      ok(items.every((it) => (it.description ?? '').includes(sym)), `case ${n} safe: currency symbol ${sym} in description`)
    }
  }
  const one = oneLineInvoice(c, 'TCS-047')
  ok(one.items.length === 1 && expectedTotalCents({ ...one, taxPercent: 0 }) === c.items.reduce((s, it) => s + Math.round(it.quantity * it.unitPrice * 100), 0), `case ${n}: one-line keeps the subtotal`)
  ok(one.items[0].name.startsWith('Order TCS-047 — '), `case ${n}: one-line name`)
}
// A deposit not below the total is dropped only in the safe shape.
const dep = buildDraftBody({ ...cases[0], minimumDue: 999999 }, 'safe').configuration as Record<string, unknown>
ok(!('partial_payment' in dep), 'safe: deposit above total dropped')

const e = explainPaypalError('PayPal POST /v2/invoicing/invoices 400: {"name":"INVALID_REQUEST","message":"Request is not well-formed","debug_id":"62e86d99844f7","details":[{"field":"/items/0/quantity","value":"35500","location":"body","issue":"must be less than or equal to 10000.99999"}]}')
ok(e.validation && e.status === 400 && e.debugId === '62e86d99844f7' && /10,000 units/.test(e.reason), `explain quantity: ${JSON.stringify(e)}`)
const t = explainPaypalError('PayPal POST /v2/invoicing/invoices 400: {"name":"INVALID_REQUEST","message":"Request is not well-formed","debug_id":"abc","details":[{"field":"/primary_recipients/0/shipping_info/name/given_name","issue":"x') // truncated
ok(t.validation && /ship-to/.test(t.reason) && t.debugId === 'abc', `explain truncated: ${JSON.stringify(t)}`)
const s5 = explainPaypalError('PayPal POST /v2/invoicing/invoices 503: Service Unavailable')
ok(!s5.validation && /not answering/.test(s5.reason), 'explain 503')

if (failed) { console.error(`${failed} paypal safe-shape check(s) failed`); process.exit(1) }
console.log('paypal safe shape: all checks passed')
