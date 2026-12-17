// The pure part of "where does this invoice stand with PayPal": the date an
// invoice is sent with, PayPal's status as ours, and the words shown.
// No fetch and no env, so the client pages and scripts/invoicestate.test.ts
// use exactly what the server uses.
//
// Why the date matters (17 Dec 2026, invoices 0718 and 0719): a new invoice is
// dated with the Pakistan day (the team's day). At 03:23 in Pakistan on the
// 17th it was still the 16th for PayPal, and PayPal's send call does not send
// an invoice whose date is in its future: it SCHEDULES it and emails the
// customer only when that date arrives (those two went out at 05:01 UTC, more
// than six hours later, while WizPack said "sent" — ZeeOps had the same code). So the date given to
// PayPal is never later than PayPal's own today, and a scheduled invoice is
// called scheduled, with the day PayPal will send it.

import { dateLabel } from './invoicedoc'

export type InvoiceStatus = 'paid' | 'partial' | 'unpaid' | 'scheduled' | 'cancelled' | 'refunded' | 'sent' | 'draft'

/**
 * The time zone "today" is taken in for PayPal. PayPal documents none. What
 * the account shows: invoices made in PayPal's own screens are dated by US
 * Pacific time, and the two scheduled invoices were released at midnight US
 * Eastern. Pacific is the later of the two to reach a new day, so a date that
 * is not in the future there is not in the future for PayPal either way.
 */
export const PAYPAL_TIME_ZONE = 'America/Los_Angeles'

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/
const paypalDayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: PAYPAL_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

/** PayPal's own "today" as YYYY-MM-DD. */
export function paypalToday(now: Date = new Date()): string {
  const p: Record<string, string> = {}
  for (const x of paypalDayFmt.formatToParts(now)) if (x.type !== 'literal') p[x.type] = x.value
  return `${p.year}-${p.month}-${p.day}`
}

/**
 * The invoice_date sent to PayPal: the invoice's own date, unless that is
 * still in PayPal's future (or missing), then PayPal's today. A past date is
 * kept: PayPal sends a past-dated invoice at once.
 */
export function paypalInvoiceDate(docDate: string | null | undefined, now: Date = new Date()): string {
  const today = paypalToday(now)
  const d = String(docDate ?? '')
  return ISO_DAY.test(d) && d <= today ? d : today
}

/**
 * The date and due date for PayPal. "Due on receipt" (due date = invoice date)
 * stays so when the date is pulled back; a real later due date is kept.
 */
export function paypalDates(docDate: string | null | undefined, docDue: string | null | undefined, now: Date = new Date()): { date: string; dueDate: string } {
  const date = paypalInvoiceDate(docDate, now)
  const due = String(docDue ?? '')
  const onReceipt = !ISO_DAY.test(due) || due === String(docDate ?? '') || due <= date
  return { date, dueDate: onReceipt ? date : due }
}

/** PayPal's status → ours. SCHEDULED is its own state: PayPal has NOT emailed the customer yet. */
export function statusFromPaypal(s: string): InvoiceStatus {
  const v = String(s ?? '').toUpperCase()
  if (v === 'PAID' || v === 'MARKED_AS_PAID') return 'paid'
  if (v === 'PARTIALLY_PAID') return 'partial'
  if (v === 'CANCELLED') return 'cancelled'
  if (v === 'REFUNDED' || v === 'PARTIALLY_REFUNDED' || v === 'MARKED_AS_REFUNDED') return 'refunded'
  if (v === 'DRAFT') return 'draft'
  if (v === 'SCHEDULED') return 'scheduled'
  return 'unpaid' // SENT, UNPAID, PAYMENT_PENDING
}

export const isScheduled = (paypalStatus: string | null | undefined) => String(paypalStatus ?? '').toUpperCase() === 'SCHEDULED'

const TEXT: Record<InvoiceStatus, string> = {
  paid: 'Paid', partial: 'Part paid', unpaid: 'Unpaid', scheduled: 'Scheduled', sent: 'Sent',
  cancelled: 'Cancelled', refunded: 'Refunded', draft: 'Not sent',
}

/**
 * The words on a status label. A scheduled invoice names the day PayPal will
 * send it (the PayPal invoice's own date): "Scheduled (PayPal sends it on Dec 17, 2026)".
 */
export function statusText(status: InvoiceStatus, paypalDate?: string | null): string {
  if (status !== 'scheduled') return TEXT[status] ?? String(status)
  return paypalDate && ISO_DAY.test(paypalDate) ? `Scheduled (PayPal sends it on ${dateLabel(paypalDate)})` : 'Scheduled (PayPal has not sent it yet)'
}
