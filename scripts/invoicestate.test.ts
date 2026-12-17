// An invoice sent from ZeeOps must reach the customer at once, and ZeeOps
// must say what PayPal says.
//
// 17 Dec 2026: invoices 0718 and 0719 were made at 22:23 and 22:25 UTC on the
// 16th (03:23 in Pakistan on the 17th) and dated 2026-12-17, the Pakistan day.
// For PayPal it was still the 16th, so its send call SCHEDULED them; PayPal
// emailed the customer at 05:01 UTC on the 17th, over six hours later, while
// ZeeOps showed them as sent / unpaid.
import assert from 'node:assert/strict'
import { paypalDates, paypalInvoiceDate, paypalToday, statusFromPaypal, statusText, isScheduled, PAYPAL_TIME_ZONE } from '../lib/invoicestate'
import { buildDraftBody } from '../lib/paypalinvoiceshape'
import type { NewPpInvoice } from '../lib/paypalapi'

const at = (iso: string) => new Date(iso)

// ── PayPal's today ──────────────────────────────────────────────────────────
assert.equal(PAYPAL_TIME_ZONE, 'America/Los_Angeles')
assert.equal(paypalToday(at('2026-12-16T22:23:05Z')), '2026-12-16', 'the moment 0718 was made: PayPal is on the 16th')
assert.equal(paypalToday(at('2026-12-17T07:59:59Z')), '2026-12-16', 'one second before Pacific midnight (winter)')
assert.equal(paypalToday(at('2026-12-17T08:00:00Z')), '2026-12-17', 'Pacific midnight (winter)')
assert.equal(paypalToday(at('2026-07-01T06:59:59Z')), '2026-06-30', 'summer time: midnight is 07:00 UTC')
assert.equal(paypalToday(at('2026-07-01T07:00:00Z')), '2026-07-01')
assert.equal(paypalToday(at('2027-01-01T03:00:00Z')), '2026-12-31', 'year end')

// ── the date PayPal gets is never in PayPal's future ────────────────────────
const incident = at('2026-12-16T22:23:05Z')
assert.equal(paypalInvoiceDate('2026-12-17', incident), '2026-12-16', 'the incident: Pakistan date pulled back to PayPal today')
assert.equal(paypalInvoiceDate('2026-12-16', incident), '2026-12-16', 'today is kept')
assert.equal(paypalInvoiceDate('2026-12-10', incident), '2026-12-10', 'a past date is kept: PayPal sends it at once')
assert.equal(paypalInvoiceDate('2026-12-25', incident), '2026-12-16', 'a future date typed by hand is pulled back too')
assert.equal(paypalInvoiceDate('', incident), '2026-12-16', 'no date')
assert.equal(paypalInvoiceDate(undefined, incident), '2026-12-16')
assert.equal(paypalInvoiceDate('17/12/2026', incident), '2026-12-16', 'not a date')
// Every hour of a whole day, both seasons: the Pakistan day never survives when it is ahead.
for (const day of ['2026-12-16', '2026-06-16', '2026-03-08', '2026-11-01']) {
  for (let h = 0; h < 24; h++) {
    const now = new Date(`${day}T${String(h).padStart(2, '0')}:30:00Z`)
    const pkt = new Date(+now + 5 * 3600_000).toISOString().slice(0, 10)
    const got = paypalInvoiceDate(pkt, now)
    assert.ok(got <= paypalToday(now), `${now.toISOString()}: ${got} is not after PayPal today`)
    // Never later than the day in US Eastern either (when PayPal released the two scheduled invoices).
    const eastern = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(now)
    assert.ok(got <= eastern, `${now.toISOString()}: ${got} is not after the Eastern day ${eastern}`)
    assert.ok(got <= now.toISOString().slice(0, 10), 'nor after the UTC day')
  }
}

// ── due date follows ────────────────────────────────────────────────────────
assert.deepEqual(paypalDates('2026-12-17', '2026-12-17', incident), { date: '2026-12-16', dueDate: '2026-12-16' }, 'due on receipt stays due on receipt')
assert.deepEqual(paypalDates('2026-12-17', '2026-12-31', incident), { date: '2026-12-16', dueDate: '2026-12-31' }, 'a real due date is kept')
assert.deepEqual(paypalDates('2026-12-10', '2026-12-10', incident), { date: '2026-12-10', dueDate: '2026-12-10' })
assert.deepEqual(paypalDates('2026-12-17', '', incident), { date: '2026-12-16', dueDate: '2026-12-16' })
assert.deepEqual(paypalDates('2026-12-17', '2026-12-01', incident), { date: '2026-12-16', dueDate: '2026-12-16' }, 'a due date before the invoice date is not sent')

// The body that goes to PayPal for the incident invoice.
const inv = (d: { date: string; dueDate: string }): NewPpInvoice => ({
  number: '0718', currency: 'USD', ...d,
  recipient: { email: 'customer@example.com', name: 'john willis', company: '', address: '', phone: '' },
  shipTo: null, items: [{ name: 'Shipping Cartons', description: 'Custom Color printing', quantity: 5000, unitPrice: 0.56 }],
  taxPercent: 0, note: '', terms: '', reference: 'TPB001', minimumDue: null,
})
for (const shape of ['normal', 'safe'] as const) {
  const detail = buildDraftBody(inv(paypalDates('2026-12-17', '2026-12-17', incident)), shape).detail as { invoice_date: string; payment_term: Record<string, string> }
  assert.equal(detail.invoice_date, '2026-12-16', `${shape}: invoice_date is PayPal's today`)
  assert.deepEqual(detail.payment_term, { term_type: 'DUE_ON_RECEIPT' }, `${shape}: still due on receipt`)
}

// ── status: SCHEDULED is never "sent" ───────────────────────────────────────
assert.equal(statusFromPaypal('SCHEDULED'), 'scheduled')
assert.equal(statusFromPaypal('scheduled'), 'scheduled')
assert.equal(statusFromPaypal('SENT'), 'unpaid')
assert.equal(statusFromPaypal('UNPAID'), 'unpaid')
assert.equal(statusFromPaypal('PAYMENT_PENDING'), 'unpaid')
assert.equal(statusFromPaypal('PAID'), 'paid')
assert.equal(statusFromPaypal('MARKED_AS_PAID'), 'paid')
assert.equal(statusFromPaypal('PARTIALLY_PAID'), 'partial')
assert.equal(statusFromPaypal('CANCELLED'), 'cancelled')
assert.equal(statusFromPaypal('REFUNDED'), 'refunded')
assert.equal(statusFromPaypal('PARTIALLY_REFUNDED'), 'refunded')
assert.equal(statusFromPaypal('MARKED_AS_REFUNDED'), 'refunded')
assert.equal(statusFromPaypal('DRAFT'), 'draft')
assert.equal(isScheduled('SCHEDULED'), true)
assert.equal(isScheduled('SENT'), false)
assert.equal(isScheduled(''), false)
assert.equal(isScheduled(undefined), false)

assert.equal(statusText('scheduled', '2026-12-17'), 'Scheduled (PayPal sends it on Dec 17, 2026)')
assert.equal(statusText('scheduled', null), 'Scheduled (PayPal has not sent it yet)')
assert.equal(statusText('scheduled'), 'Scheduled (PayPal has not sent it yet)')
for (const d of ['2026-12-17', null]) {
  const t = statusText('scheduled', d)
  assert.ok(!/\bsent\b/i.test(t.replace('has not sent', '')) && !/unpaid/i.test(t), `"${t}" never reads as sent or unpaid`)
}
assert.equal(statusText('unpaid', '2026-12-17'), 'Unpaid')
assert.equal(statusText('paid'), 'Paid')
assert.equal(statusText('partial'), 'Part paid')
assert.equal(statusText('sent'), 'Sent')
assert.equal(statusText('cancelled'), 'Cancelled')
assert.equal(statusText('refunded'), 'Refunded')
assert.equal(statusText('draft'), 'Not sent')

console.log('invoicestate: all passed')
