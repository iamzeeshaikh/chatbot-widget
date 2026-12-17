// PayPal REST, read-only, for the PACKAGING business account (ZCB DIGITAL LTD).
// Credentials: Vercel env PAYPAL_PACKAGING_CLIENT_ID / PAYPAL_PACKAGING_SECRET
// (an app with Invoicing + Transaction search, created 2026-10-26). Nothing
// here creates, sends or changes anything in PayPal.

import { buildDraftBody, expectedTotalCents, explainPaypalError, safeShapeChanges, type Shape, type PaypalRefusal } from './paypalinvoiceshape'

const API = 'https://api-m.paypal.com'
let tok: { value: string; until: number } | null = null
/** The ZCB DIGITAL LTD PayPal REST app. */
export const EXPECTED_APP_ID = 'APP-96R413681Y2405533'

export function paypalConfigured(): boolean {
  return !!(process.env.PAYPAL_PACKAGING_CLIENT_ID && process.env.PAYPAL_PACKAGING_SECRET)
}

async function token(): Promise<string> {
  if (tok && Date.now() < tok.until) return tok.value
  const id = process.env.PAYPAL_PACKAGING_CLIENT_ID ?? '', secret = process.env.PAYPAL_PACKAGING_SECRET ?? ''
  const r = await fetch(`${API}/v1/oauth2/token`, {
    method: 'POST', body: 'grant_type=client_credentials',
    headers: { Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
  })
  if (!r.ok) throw new Error(`PayPal token ${r.status}`)
  const j = await r.json() as { access_token: string; expires_in: number; app_id?: string }
  // Owner rule (7 Dec 2026): ZeeOps, sports and ZeeDesk invoice on the ZCB PayPal only, never Shopzilla. Keys from any other
  // PayPal app are refused. If the app is ever recreated, update EXPECTED_APP_ID.
  if (j.app_id !== EXPECTED_APP_ID) throw new Error('PayPal keys are not the ZCB DIGITAL LTD account; refusing to use them')
  tok = { value: j.access_token, until: Date.now() + (j.expires_in - 300) * 1000 }
  return tok.value
}

async function call<T>(method: 'POST' | 'DELETE', path: string, body?: unknown): Promise<{ status: number; json: T | null; location: string | null }> {
  const r = await fetch(`${API}${path}`, {
    method, headers: { Authorization: `Bearer ${await token()}`, 'Content-Type': 'application/json', Prefer: 'return=representation' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await r.text()
  if (!r.ok) throw new Error(`PayPal ${method} ${path.split('?')[0]} ${r.status}: ${text.slice(0, 300)}`)
  let json: T | null = null
  try { json = text ? JSON.parse(text) as T : null } catch { json = null }
  return { status: r.status, json, location: r.headers.get('location') }
}

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${API}${path}`, { headers: { Authorization: `Bearer ${await token()}` } })
  if (!r.ok) throw new Error(`PayPal ${path.split('?')[0]} ${r.status}: ${(await r.text()).slice(0, 160)}`)
  return r.json() as Promise<T>
}

export interface PpInvoice {
  id: string                 // INV2-PVYD-CB5S-B2V7-56VM
  number: string             // 0013
  status: string             // DRAFT SENT UNPAID PAID PARTIALLY_PAID MARKED_AS_PAID CANCELLED …
  date: string
  amount: number
  due: number
  currency: string
  name: string
  business: string
  email: string
  /** The invoice's note to the customer (detail.note). */
  note: string
  payments: { paymentId: string; date: string; amount: number; method: string }[]
}

/** Electrician Times guest-post invoices go out from the same ZCB PayPal
 *  account but are NOT ZeeOps sales (owner, 2026-12-11: "alehda rakhna hai,
 *  ZeeOps mein shamil nahi karna"). They are recognised by their note, which
 *  always carries the electriciantimes.com live URL. Numbering still counts
 *  them (nextInvoiceNumber), so the series never repeats a number. */
export function isOutsideZeeOps(inv: Pick<PpInvoice, 'note'>): boolean {
  return /electriciantimes\.com|electrician times/i.test(inv.note || '')
}

/** "INV2-PVYD-CB5S-B2V7-56VM" → "PVYDCB5SB2V756VM", the code in the payer link. */
export const shortCode = (id: string) => id.replace(/^INV2-/i, '').replace(/-/g, '').toUpperCase()

/** Every invoice on the account, newest first (status + payments included). */
export async function listInvoices(max = 200): Promise<PpInvoice[]> {
  const out: PpInvoice[] = []
  for (let page = 1; out.length < max && page <= 10; page++) {
    const j = await get<{ items?: Record<string, unknown>[] }>(`/v2/invoicing/invoices?page=${page}&page_size=50&total_required=false&fields=amount`)
    const items = j.items ?? []
    for (const it of items) {
      const det = (it.detail ?? {}) as Record<string, unknown>
      const rec = ((it.primary_recipients as Record<string, unknown>[] | undefined)?.[0]?.billing_info ?? {}) as Record<string, unknown>
      const amt = (it.amount ?? {}) as { value?: string; currency_code?: string }
      const due = (it.due_amount ?? {}) as { value?: string }
      const pays = (((it.payments ?? {}) as { transactions?: Record<string, unknown>[] }).transactions ?? [])
      out.push({
        id: String(it.id ?? ''), number: String(det.invoice_number ?? ''), status: String(it.status ?? ''),
        date: String(det.invoice_date ?? ''), amount: Number(amt.value ?? 0), due: Number(due.value ?? 0),
        currency: String(amt.currency_code ?? 'USD'),
        name: String(((rec.name ?? {}) as { full_name?: string }).full_name ?? ''), business: String(rec.business_name ?? ''),
        email: String(rec.email_address ?? ''),
        note: String(det.note ?? ''),
        payments: pays.map((p) => ({ paymentId: String(p.payment_id ?? ''), date: String(p.payment_date ?? ''), amount: Number(((p.amount ?? {}) as { value?: string }).value ?? 0), method: String(p.method ?? '') })),
      })
    }
    if (items.length < 50) break
  }
  return out
}

/** The full invoice (the list leaves payments out on some accounts). */
export async function invoiceDetail(id: string): Promise<PpInvoice['payments']> {
  const j = await get<{ payments?: { transactions?: Record<string, unknown>[] } }>(`/v2/invoicing/invoices/${encodeURIComponent(id)}`)
  return (j.payments?.transactions ?? []).map((p) => ({ paymentId: String(p.payment_id ?? ''), date: String(p.payment_date ?? ''), amount: Number(((p.amount ?? {}) as { value?: string }).value ?? 0), method: String(p.method ?? '') }))
}

/** PayPal's fee on one payment (positive number), or null when not found. */
export async function feeFor(paymentId: string, day: string): Promise<number | null> {
  const d = new Date(`${day}T00:00:00Z`)
  const from = new Date(+d - 2 * 864e5).toISOString().replace(/\.\d{3}Z$/, '-0000')
  const to = new Date(Math.min(Date.now(), +d + 3 * 864e5)).toISOString().replace(/\.\d{3}Z$/, '-0000')
  const j = await get<{ transaction_details?: { transaction_info: { transaction_id: string; fee_amount?: { value?: string } } }[] }>(
    `/v1/reporting/transactions?transaction_id=${encodeURIComponent(paymentId)}&start_date=${from}&end_date=${to}&fields=transaction_info`)
  const t = j.transaction_details?.find((x) => x.transaction_info.transaction_id === paymentId)
  const v = t?.transaction_info.fee_amount?.value
  return v === undefined ? null : Math.abs(Number(v))
}

export interface PpTxn { id: string; code: string; date: string; amount: number; currency: string; fee: number; ref: string }

/** Transactions between two days (the API allows 31 days per call). */
export async function listTransactions(fromDay: string, toDay: string): Promise<PpTxn[]> {
  const out: PpTxn[] = []
  let start = new Date(`${fromDay}T00:00:00Z`)
  const end = new Date(Math.min(Date.now(), +new Date(`${toDay}T23:59:59Z`)))
  while (start < end) {
    const stop = new Date(Math.min(+end, +start + 30 * 864e5))
    const f = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, '-0000')
    for (let page = 1; page <= 20; page++) {
      const j = await get<{ transaction_details?: { transaction_info: Record<string, unknown> }[]; total_pages?: number }>(
        `/v1/reporting/transactions?start_date=${f(start)}&end_date=${f(stop)}&fields=transaction_info&page_size=500&page=${page}`)
      for (const x of j.transaction_details ?? []) {
        const t = x.transaction_info
        const a = (t.transaction_amount ?? {}) as { value?: string; currency_code?: string }
        out.push({ id: String(t.transaction_id ?? ''), code: String(t.transaction_event_code ?? ''), date: String(t.transaction_initiation_date ?? '').slice(0, 10),
          amount: Number(a.value ?? 0), currency: String(a.currency_code ?? ''), fee: Math.abs(Number(((t.fee_amount ?? {}) as { value?: string }).value ?? 0)), ref: String(t.paypal_reference_id ?? '') })
      }
      if (!j.total_pages || page >= j.total_pages) break
    }
    start = stop
  }
  return out
}

/** Mid-market GBP→PKR for a day (free daily rates, cached per process). */
const gbpPkrCache = new Map<string, number>()
export async function gbpPkrOn(day: string): Promise<number | null> {
  if (gbpPkrCache.has(day)) return gbpPkrCache.get(day)!
  for (const url of [`https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@${day}/v1/currencies/gbp.json`, `https://${day}.currency-api.pages.dev/v1/currencies/gbp.json`]) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(10000) })
      if (!r.ok) continue
      const v = Number(((await r.json()) as { gbp?: { pkr?: number } }).gbp?.pkr)
      if (v > 0) { gbpPkrCache.set(day, v); return v }
    } catch { /* next */ }
  }
  return null
}

export interface NewPpInvoice {
  number?: string
  currency: string
  date: string            // YYYY-MM-DD; never later than PayPal's today (paypalDates in lib/invoicestate.ts) or PayPal schedules instead of sending
  dueDate?: string
  recipient: { email: string; name: string; company: string; address: string; phone: string }
  shipTo?: { name: string; company: string; address: string } | null
  items: { name: string; description: string; quantity: number; unitPrice: number }[]
  taxPercent: number
  note: string
  terms: string
  reference: string
  /** Allow part payment with this minimum (a deposit), or null for full only. */
  minimumDue: number | null
}

/**
 * The next number in the account's OWN series ("0017"): the highest all-digit
 * invoice number + 1, same width. Not PayPal's generate-next-invoice-number —
 * that follows the LAST number used, and one test draft named "TEST-…" made it
 * hand out "TEST-mvp0bf90" (2026-10-26).
 */
export async function nextInvoiceNumber(): Promise<string> {
  const all = await listInvoices(500)
  const nums = all.map((i) => i.number).filter((n) => /^\d{1,8}$/.test(n))
  if (!nums.length) return '0001'
  const max = Math.max(...nums.map(Number))
  const width = Math.max(4, ...nums.map((n) => n.length))
  return String(max + 1).padStart(width, '0')
}

/** Cancel a SENT invoice (PayPal tells the customer it is cancelled). */
export async function cancelInvoice(id: string, note = 'Cancelled'): Promise<void> {
  await call('POST', `/v2/invoicing/invoices/${encodeURIComponent(id)}/cancel`, { subject: 'Invoice cancelled', note, send_to_invoicer: false, send_to_recipient: true })
}

/** Create a DRAFT invoice on the packaging PayPal account. Returns its id. */
export async function createDraft(i: NewPpInvoice, shape: Shape = 'normal'): Promise<{ id: string; number: string }> {
  const body = buildDraftBody(i, shape)
  const r = await call<{ id?: string; href?: string; detail?: { invoice_number?: string } }>('POST', '/v2/invoicing/invoices', body)
  const id = r.json?.id ?? String(r.json?.href ?? r.location ?? '').split('/').pop() ?? ''
  if (!id) throw new Error('PayPal did not return an invoice id')
  return { id, number: r.json?.detail?.invoice_number ?? i.number ?? '' }
}

/**
 * Send a draft and say what PayPal did with it. PayPal emails the customer at
 * once only when the invoice date is today or earlier for PayPal; a date in
 * its future makes the same call SCHEDULE the invoice instead (no email until
 * that day). So the status is read back, never assumed: `status` is PayPal's
 * own (SENT, or SCHEDULED with `date` the day it will go out). Ported from
 * WizPack 131c655 (2026-12-18).
 */
export async function sendInvoice(id: string): Promise<{ link: string; status: string; date: string }> {
  await call('POST', `/v2/invoicing/invoices/${encodeURIComponent(id)}/send`, { send_to_invoicer: true, send_to_recipient: true })
  const d = await get<{ status?: string; detail?: { invoice_date?: string; metadata?: { recipient_view_url?: string } } }>(`/v2/invoicing/invoices/${encodeURIComponent(id)}`)
  return {
    link: d.detail?.metadata?.recipient_view_url ?? `https://www.paypal.com/invoice/p/#${shortCode(id)}`,
    status: String(d.status ?? ''), date: String(d.detail?.invoice_date ?? ''),
  }
}

/** Delete a DRAFT (tests, or an agent changing their mind before sending). */
export async function deleteDraft(id: string): Promise<void> {
  await call('DELETE', `/v2/invoicing/invoices/${encodeURIComponent(id)}`)
}

/** The number PayPal itself would give the next invoice made in its own screens. */
export async function paypalNextNumber(): Promise<string> {
  const r = await call<{ invoice_number?: string }>('POST', '/v2/invoicing/generate-next-invoice-number', {})
  return String(r.json?.invoice_number ?? '')
}

/**
 * Put PayPal's own counter back on the account's all-digit series.
 *
 * PayPal suggests the LAST number created, deleted drafts included (that
 * number again when it is free, + 1 while it is in use). The nightly self-test
 * left "SELFTEST-<date>-8-c744" as that last number, so invoices people then
 * made in PayPal's own screen went to customers numbered "SELFTEST-…-c744",
 * "…-c745" (2026-12-02 and 12-03, six invoices). A draft carrying the right
 * next number, deleted at once, sets the counter back with no gap in the
 * series. Does nothing when the counter is already all digits.
 */
export async function restoreNumberSeries(): Promise<{ next: string; ok: boolean; reset: boolean }> {
  let next = await paypalNextNumber()
  if (/^\d+$/.test(next)) return { next, ok: true, reset: false }
  const number = await nextInvoiceNumber()
  const r = await call<{ id?: string; href?: string }>('POST', '/v2/invoicing/invoices', {
    detail: { invoice_number: number, currency_code: 'USD', note: 'Invoice number reset. Never sent.' },
    primary_recipients: [{ billing_info: { business_name: 'TEST - ignore (invoice number reset)' } }],
    items: [{ name: 'TEST - ignore', quantity: '1', unit_amount: { currency_code: 'USD', value: '1.00' } }],
  })
  const id = r.json?.id ?? String(r.json?.href ?? r.location ?? '').split('/').pop() ?? ''
  if (id) await deleteDraft(id)
  next = await paypalNextNumber()
  return { next, ok: /^\d+$/.test(next), reset: true }
}

/** The total PayPal holds for an invoice, in cents. */
export async function draftTotalCents(id: string): Promise<number> {
  const j = await get<{ amount?: { value?: string } }>(`/v2/invoicing/invoices/${encodeURIComponent(id)}`)
  return Math.round(Number(j.amount?.value ?? 0) * 100)
}

export interface ResilientDraft {
  id: string
  number: string
  /** null when the normal shape went through; else what the safe shape changed. */
  simplified: string[] | null
  /** PayPal's refusal of the normal shape, when there was one. */
  refusal: PaypalRefusal | null
}

/**
 * Create a draft, and when PayPal refuses the normal layout as malformed, try
 * ONCE more in the safe shape (lib/paypalinvoiceshape.ts). The same invoice
 * number is reused: a refused POST creates nothing, so no number is burnt. The
 * safe draft's total is checked against the expected total; a mismatch deletes
 * it and fails rather than send a different amount.
 */
export async function createDraftResilient(i: NewPpInvoice): Promise<ResilientDraft> {
  try {
    const d = await createDraft(i, 'normal')
    return { ...d, simplified: null, refusal: null }
  } catch (e) {
    const refusal = explainPaypalError(e instanceof Error ? e.message : String(e))
    if (!refusal.validation) throw new PaypalRefusalError(refusal, null)
    let d: { id: string; number: string }
    try {
      d = await createDraft(i, 'safe')
    } catch (e2) {
      throw new PaypalRefusalError(refusal, explainPaypalError(e2 instanceof Error ? e2.message : String(e2)))
    }
    const want = expectedTotalCents(i)
    const got = await draftTotalCents(d.id).catch(() => -1)
    // PayPal rounds tax per line; a cent per line is the most that can differ.
    if (got < 0 || Math.abs(got - want) > i.items.length) {
      await deleteDraft(d.id).catch(() => {})
      throw new PaypalRefusalError(refusal, { validation: false, status: 0, reason: `the simplified invoice came out at ${(got / 100).toFixed(2)} instead of ${(want / 100).toFixed(2)}, so it was not sent`, debugId: null })
    }
    return { ...d, simplified: safeShapeChanges(i), refusal }
  }
}

/** Both shapes refused (or a non-validation refusal): carries the readable reasons. */
export class PaypalRefusalError extends Error {
  first: PaypalRefusal
  second: PaypalRefusal | null
  constructor(first: PaypalRefusal, second: PaypalRefusal | null) {
    super((second ?? first).reason)
    this.name = 'PaypalRefusalError'
    this.first = first
    this.second = second
  }
}

/** Carrier from the number's shape — what PayPal's tracker needs. */
export function carrierFor(tracking: string): 'UPS' | 'DHL' | 'FEDEX' | 'USPS' | 'OTHER' {
  const t = tracking.replace(/\s/g, '').toUpperCase()
  if (/^1Z[0-9A-Z]{16}$/.test(t)) return 'UPS'
  if (/^\d{10,11}$/.test(t) || /^JD\d{18}$/.test(t)) return 'DHL'
  if (/^\d{12}$|^\d{15}$/.test(t)) return 'FEDEX'
  if (/^(94|93|92|95)\d{18,20}$|^\d{20,22}$/.test(t)) return 'USPS'
  return 'OTHER'
}

/** Add shipment tracking to a PayPal transaction — what lifts the new-account
 *  hold once the parcel is delivered. Returns PayPal's error text, or null. */
export type Carrier = ReturnType<typeof carrierFor>

export async function addTracking(transactionId: string, tracking: string, status: 'SHIPPED' | 'DELIVERED' = 'SHIPPED', carrier?: Carrier): Promise<string | null> {
  const r = await call<{ tracker_identifiers?: unknown[]; errors?: { message?: string }[] }>('POST', '/v1/shipping/trackers-batch', {
    trackers: [{ transaction_id: transactionId, tracking_number: tracking.replace(/\s/g, ''), carrier: carrier ?? carrierFor(tracking), status }],
  })
  const err = r.json?.errors?.[0]?.message
  return err ? String(err) : null
}

/** Does PayPal already hold this tracker on this transaction? true / false, or
 *  null when PayPal could not be asked (the caller then posts anyway — PayPal
 *  itself refuses an exact duplicate). */
export async function hasTracker(transactionId: string, tracking: string): Promise<boolean | null> {
  try {
    const id = `${transactionId}-${tracking.replace(/\s/g, '')}`
    const r = await fetch(`${API}/v1/shipping/trackers/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${await token()}` } })
    if (r.status === 404) return false
    return r.ok ? true : null
  } catch { return null }
}
