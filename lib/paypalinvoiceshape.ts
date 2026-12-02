// The PayPal invoice body, in two shapes, and what PayPal's refusals mean.
//
// Pure (no fetch) so scripts/paypalsafe.test.ts tests exactly what ships.
//
// Why two shapes: a PayPal 400 at night leaves the sales team stuck until the
// owner wakes up (TCS-047, 1-2 Dec 2026: 35,500 stickers on one line, "must be
// less than or equal to 10000.99999"; the agent split it into two invoices by
// hand). The NORMAL shape is what has always been sent. When PayPal refuses it
// as malformed, the route retries once in the SAFE shape: every line as ONE
// unit of its exact total, every text inside PayPal's limits, and the optional
// fields that are known to trip validation left out. The total and currency
// never change between the two; the route checks that against PayPal.

import type { NewPpInvoice } from './paypalapi'

export type Shape = 'normal' | 'safe'

const SYMBOL: Record<string, string> = { USD: '$', GBP: '£', EUR: '€', AUD: 'A$', CAD: 'C$' }
export const currencySymbol = (c: string) => SYMBOL[c] ?? `${c} `

const cents = (v: number) => Math.round(v * 100)
/** The exact money of one line, to the cent (the doc's own rounding). */
export const lineCents = (it: { quantity: number; unitPrice: number }) => cents(it.quantity * it.unitPrice)

/** What PayPal will charge for this body: lines plus a per-line tax. */
export function expectedTotalCents(i: Pick<NewPpInvoice, 'items' | 'taxPercent'>): number {
  const pct = i.taxPercent > 0 ? i.taxPercent : 0
  return i.items.reduce((s, it) => {
    const line = lineCents(it)
    return s + line + Math.round(line * pct / 100)
  }, 0)
}

/** Text trimmed to `max` characters without leaving a broken word mid-way. */
function clip(s: string, max: number): string {
  const t = (s || '').trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max - 1)
  const sp = cut.lastIndexOf(' ')
  return `${(sp > max * 0.6 ? cut.slice(0, sp) : cut).trimEnd()}…`
}

/** The JSON body POSTed to /v2/invoicing/invoices. */
export function buildDraftBody(i: NewPpInvoice, shape: Shape = 'normal'): Record<string, unknown> {
  const safe = shape === 'safe'
  const [given, ...rest] = (i.recipient.name || '').trim().split(/\s+/)
  const lines = (a: string) => (a || '').split(/\n+/).map((x) => x.trim()).filter(Boolean)
  const addr = lines(i.recipient.address)
  const sym = currencySymbol(i.currency)
  const totalCents = expectedTotalCents(i)
  const minimum = i.minimumDue && i.minimumDue > 0 ? cents(i.minimumDue) : 0
  // A deposit PayPal can accept: at least a cent and below the total.
  const minimumOk = minimum >= 1 && minimum < totalCents
  return {
    detail: {
      invoice_number: i.number || undefined,
      reference: (safe ? clip(i.reference, 120) : i.reference.slice(0, 120)) || undefined,
      invoice_date: i.date, currency_code: i.currency,
      note: (safe ? clip(i.note, 4000) : i.note.slice(0, 4000)) || undefined,
      term: (safe ? clip(i.terms, 4000) : i.terms.slice(0, 4000)) || undefined,
      payment_term: !safe && i.dueDate && i.dueDate !== i.date ? { due_date: i.dueDate } : { term_type: 'DUE_ON_RECEIPT' },
    },
    primary_recipients: [{
      billing_info: {
        name: safe
          ? { given_name: clip(given || i.recipient.name || 'Customer', 140), surname: rest.length ? clip(rest.join(' '), 140) : undefined }
          : { given_name: given || i.recipient.name, surname: rest.join(' ') || undefined },
        business_name: (safe ? clip(i.recipient.company, 300) : i.recipient.company) || undefined,
        email_address: i.recipient.email,
        additional_info: addr.length ? clip(addr.join(', '), safe ? 300 : 400) : undefined,
      },
      // Ship-to names are the field PayPal most often rejects; the safe shape
      // leaves the whole block out (the address stays on our own invoice PDF).
      ...(!safe && i.shipTo ? { shipping_info: { name: { given_name: i.shipTo.name || given }, business_name: i.shipTo.company || undefined } } : {}),
    }],
    items: i.items.map((it) => {
      // PayPal keeps 2 decimals on a unit price and CUTS the rest: 7,000 at
      // $0.248 became $0.24, and Amouage's $3,581 invoice came out $3,480
      // (TPC-030, 2026-10-30). Such a line goes as ONE unit of its exact
      // total, with the real quantity and rate written in the description.
      // PayPal also refuses a quantity above 10,000.99999 (TCS-047: 35,500
      // stickers, 400 "must be less than or equal to 10000.99999", 2 Dec 2026),
      // so a big run goes the same way. The safe shape does it for every line.
      const exact = !safe && Math.abs(Math.round(it.unitPrice * 100) - it.unitPrice * 100) < 1e-6 && it.quantity <= 10000
      const total = lineCents(it) / 100
      const rate = `${it.quantity.toLocaleString('en-US')} × ${sym}${it.unitPrice}`
      const desc = exact ? it.description : [rate, it.description].filter(Boolean).join('\n')
      return {
        name: safe ? clip(it.name, 127) : it.name.slice(0, 200),
        description: (safe ? clip(desc, 1000) : desc.slice(0, 1000)) || undefined,
        quantity: exact ? String(it.quantity) : '1',
        unit_amount: { currency_code: i.currency, value: (exact ? it.unitPrice : total).toFixed(2) },
        ...(i.taxPercent > 0 ? { tax: { name: 'Tax', percent: String(i.taxPercent) } } : {}),
        unit_of_measure: exact ? 'QUANTITY' : 'AMOUNT',
      }
    }),
    configuration: {
      allow_tip: false, tax_inclusive: false,
      ...((safe ? minimumOk : minimum > 0) ? { partial_payment: { allow_partial_payment: true, minimum_amount_due: { currency_code: i.currency, value: (minimum / 100).toFixed(2) } } } : {}),
    },
  }
}

/** What the safe shape changed, in words for the note and the response. */
export function safeShapeChanges(i: NewPpInvoice): string[] {
  const out: string[] = []
  out.push('each line sent as one amount, with the quantity and rate in its description')
  if (i.shipTo) out.push('ship-to block left out (it is still on our own invoice)')
  if (i.dueDate && i.dueDate !== i.date) out.push('due date sent as "due on receipt"')
  const total = expectedTotalCents(i), minimum = i.minimumDue && i.minimumDue > 0 ? cents(i.minimumDue) : 0
  if (minimum > 0 && !(minimum >= 1 && minimum < total)) out.push('deposit option left out (it was not below the total)')
  if (i.items.some((it) => it.name.length > 127)) out.push('long item names shortened')
  return out
}

/** One line for the whole order: the button offered when both shapes fail. */
export function oneLineInvoice(i: NewPpInvoice, docNumber: string): NewPpInvoice {
  const sym = currencySymbol(i.currency)
  const sub = i.items.reduce((s, it) => s + lineCents(it), 0)
  const first = i.items[0]?.name?.trim() || 'Custom order'
  const detail = i.items.map((it) => `${it.quantity.toLocaleString('en-US')} × ${it.name} @ ${sym}${it.unitPrice}`).join('; ')
  return {
    ...i,
    shipTo: null,
    dueDate: undefined,
    items: [{
      name: clip(`Order ${docNumber} — ${first}${i.items.length > 1 ? ' and more' : ''}`, 127),
      description: clip(detail, 1000),
      quantity: 1,
      unitPrice: sub / 100,
    }],
  }
}

/** A PayPal error body, as text, made readable. */
export interface PaypalRefusal {
  /** PayPal judged the request malformed or unprocessable: worth a reshaped retry. */
  validation: boolean
  status: number
  /** Plain English for the agent. */
  reason: string
  debugId: string | null
}

const FIELD_WORDS: [RegExp, string][] = [
  [/items\/\d+\/quantity/i, 'PayPal does not accept more than 10,000 units on one line'],
  [/items\/\d+\/unit_amount/i, 'PayPal did not accept a line price'],
  [/items\/\d+\/name/i, 'an item name is too long or empty for PayPal'],
  [/items\/\d+\/description/i, 'an item description is too long for PayPal'],
  [/items\/\d+\/tax/i, 'PayPal did not accept the tax on a line'],
  [/shipping_info/i, 'PayPal did not accept the ship-to details'],
  [/billing_info\/email_address/i, 'PayPal did not accept the customer email address'],
  [/billing_info\/name/i, 'PayPal did not accept the customer name'],
  [/billing_info/i, 'PayPal did not accept the bill-to details'],
  [/payment_term|due_date/i, 'PayPal did not accept the due date'],
  [/invoice_date/i, 'PayPal did not accept the invoice date'],
  [/partial_payment|minimum_amount_due/i, 'PayPal did not accept the deposit amount'],
  [/currency/i, 'PayPal did not accept the currency'],
  [/note|term|reference/i, 'a note on the invoice is too long for PayPal'],
]

/** `text` is what lib/paypalapi.ts put in the thrown error: "PayPal POST /path 400: {json}". */
export function explainPaypalError(text: string): PaypalRefusal {
  const status = Number(/\b(\d{3})\b:/.exec(text)?.[1] ?? 0)
  const jsonStart = text.indexOf('{')
  let body: { name?: string; message?: string; debug_id?: string; details?: { field?: string; issue?: string; description?: string; value?: string }[] } = {}
  try { body = JSON.parse(text.slice(jsonStart)) } catch { /* truncated: read it with regexes below */ }
  const name = body.name ?? /"name":"([A-Z_]+)"/.exec(text)?.[1] ?? ''
  const debugId = body.debug_id ?? /"debug_id":"([^"]+)"/.exec(text)?.[1] ?? null
  const details = body.details ?? []
  const field = details[0]?.field ?? /"field":"([^"]+)"/.exec(text)?.[1] ?? ''
  const issue = details[0]?.issue ?? details[0]?.description ?? /"issue":"([^"]+)"/.exec(text)?.[1] ?? ''
  const validation = (status === 400 || status === 422) && /INVALID_REQUEST|UNPROCESSABLE_ENTITY|VALIDATION|MALFORMED/i.test(name || text)
  const mapped = /invoice_number/i.test(field)
    ? (/DUPLICATE|ALREADY|EXIST/i.test(issue + name) ? 'PayPal says this invoice number is already used' : 'PayPal did not accept the invoice number')
    : FIELD_WORDS.find(([re]) => re.test(field))?.[1]
  const reason = mapped
    ? `${mapped}${issue && !/10,000/.test(mapped) ? ` (${issue})` : ''}`
    : status === 401 || status === 403
      ? 'PayPal refused our login (the PayPal connection needs checking)'
      : status >= 500 || status === 0
        ? 'PayPal is not answering right now'
        : issue || body.message || name || 'PayPal refused the invoice'
  return { validation, status, reason, debugId }
}
