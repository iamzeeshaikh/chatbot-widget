// PayPal → ZeeOps for the PACKAGING ledger (owner, 2026-10-26: "PayPal ko
// integrate karte hen take aap ko bh pata chal sake"), and ZeeDesk's own
// ledger for invoices sent from a ZeeDesk lead (see the end of this note).
//
// Every 30 minutes (cron) it reads the ZCB DIGITAL LTD invoices through the
// PayPal API (lib/paypalapi.ts) and, for each PAYMENT on a paid or part-paid
// invoice that the ledger does not have yet:
//   1. finds the Model Town sale: the invoice's code (PVYDCB5SB2V756VM, the
//      part of the payer link) or "PayPal 00NN" in the sale's reference/notes,
//      or a lead whose saved payment link carries that code;
//   2. adds the payment with PayPal's real fee (Transaction search);
//   3. writes a note on the lead, moves it to Won, and pushes the team.
// A payment is recorded once (payment id in a crm_paypal_sync row and on the
// payment itself). A paid invoice with no sale is reported and pushed — never
// guessed onto one. Unpaid invoices missing from the ledger are listed too.
//
// ZeeDesk (2026-11-20) sends its invoices from the SAME PayPal account but
// keeps its own ledger. An invoice is routed by the lead it was sent from: if
// that lead's site belongs to the zeedesk workspace, the sale is looked for,
// and opened, in the ZeeDesk ledger (stream zd_direct) and the pushes go to
// the ZeeDesk team. Every other invoice — packaging lead, or no lead at all —
// is packaging's, exactly as before. Nothing ever crosses between the two.

import { supabase, fetchAllPagesSerial, warnIfCapped } from './supabase'
import { REMINDER_SITE } from './reminders'
import { PACKAGING_SITES, ZEEDESK_SITES, productName, siteWorkspace } from './workspaces'
import { readSales, writeSale } from './sales'
import { cleanSale, directStream, type Sale, type SalesStream } from './salescore'
import { applyStageChange } from './stagechange'
import { writeControlRow } from './leadrecord'
import { CRM_NOTE_ROLE, type CrmNoteEntry, type CrmStage } from './crm'
import { sendPushToWorkspace } from './push'
import { currentStage } from './paypalpaid'
import { listInvoices, invoiceDetail, isOutsideZeeOps, feeFor, shortCode, paypalConfigured, listTransactions, gbpPkrOn, type PpInvoice } from './paypalapi'

export const CRM_PAYPAL_SYNC_ROLE = 'crm_paypal_sync'
const SESSION = 'zeeops-paypal-sync'
const ACTOR = 'paypal-sync'
const PAID = new Set(['PAID', 'PARTIALLY_PAID'])

const norm = (s: string) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
const money = (n: number, cur: string) => `${cur === 'USD' ? '$' : `${cur} `}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export interface PaypalSyncResult {
  ok: boolean
  dryRun: boolean
  invoices: number
  applied: { invoice: string; customer: string; amount: number; fee: number | null; saleId: string; leadId: string | null }[]
  unmatchedPaid: { invoice: string; customer: string; amount: number }[]
  unpaidNotInLedger: { invoice: string; customer: string; amount: number; status: string }[]
  /** Rates locked from PayPal's own USD→GBP conversion (see lockRates). */
  ratesLocked: { customer: string; date: string; usdNet: number; gbp: number; rate: number }[]
  feesFilled: { customer: string; date: string; fee: number }[]
  errors: string[]
}

/** Payments already handled, and those recorded as "no sale found" (which are
 *  retried once a sale exists, without a second push). */
async function doneIds(): Promise<Set<string> & { unmatched?: Set<string> }> {
  // Paged: .range(0, 9999) still comes back as 1,000 rows at most, and past
  // that the newest handled payments would look new and be applied again.
  const data = await fetchAllPagesSerial<{ message: string }>(() => supabase.from('chat_logs').select('message').eq('session_id', SESSION).eq('role', CRM_PAYPAL_SYNC_ROLE)
    .order('created_at', { ascending: true }).order('id', { ascending: true }), 50000)
  warnIfCapped('paypal sync ledger', data.length, 50000)
  const last = new Map<string, boolean>()
  for (const r of data) { try { const o = JSON.parse(r.message); if (o?.paymentId) last.set(o.paymentId, o.matched === null) } catch { /* skip */ } }
  const out: Set<string> & { unmatched?: Set<string> } = new Set([...last].filter(([, u]) => !u).map(([k]) => k))
  out.unmatched = new Set([...last].filter(([, u]) => u).map(([k]) => k))
  return out
}
async function remember(o: Record<string, unknown>) {
  await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: SESSION, role: CRM_PAYPAL_SYNC_ROLE, message: JSON.stringify({ ...o, at: new Date().toISOString() }) })
}

/** The two ledgers a PayPal invoice on this account can belong to. */
type PpWorkspace = 'packaging' | 'zeedesk'

/** Invoice code → lead, from the payment links saved on packaging and ZeeDesk leads. */
async function linkIndex(): Promise<Map<string, { leadId: string; siteId: string }>> {
  const out = new Map<string, { leadId: string; siteId: string }>()
  const data = await fetchAllPagesSerial<{ session_id: string; site_id: string; message: string }>(() => supabase.from('chat_logs').select('session_id, site_id, message')
    .eq('role', 'crm_pay_link').in('site_id', [...PACKAGING_SITES, ...ZEEDESK_SITES])
    .order('created_at', { ascending: true }).order('id', { ascending: true }), 20000)
  warnIfCapped('paypal sync pay links', data.length, 20000)
  for (const r of data) {
    const m = String(r.message ?? '').match(/invoice\/p\/#([A-Z0-9-]+)/i)
    if (m) out.set(norm(m[1]).replace(/^INV2/, ''), { leadId: r.session_id, siteId: r.site_id })
  }
  return out
}

function findSale(inv: PpInvoice, sales: Sale[], links: Map<string, { leadId: string; siteId: string }>, stream: SalesStream): Sale | null {
  const code = shortCode(inv.id)
  const live = sales.filter((s) => s.stream === stream && !s.deleted)
  const byCode = live.find((s) => norm(`${s.reference} ${s.notes}`).includes(code))
  if (byCode) return byCode
  const byNumber = live.filter((s) => new RegExp(`PayPal(?: invoice)? ${inv.number}\\b`, 'i').test(`${s.reference} ${s.notes}`))
  if (byNumber.length === 1) return byNumber[0]
  const lead = links.get(code)
  if (lead) { const byLead = live.filter((s) => s.leadId === lead.leadId); if (byLead.length === 1) return byLead[0] }
  return null
}

export async function runPaypalSync(opts: { dryRun?: boolean } = {}): Promise<PaypalSyncResult> {
  const dryRun = !!opts.dryRun
  const res: PaypalSyncResult = { ok: true, dryRun, invoices: 0, applied: [], unmatchedPaid: [], unpaidNotInLedger: [], ratesLocked: [], feesFilled: [], errors: [] }
  if (!paypalConfigured()) { res.ok = false; res.errors.push('PAYPAL_PACKAGING_CLIENT_ID / SECRET are not set'); return res }
  // A ZeeDesk ledger that cannot be read must not stop packaging's run, and
  // must never be mistaken for an empty one (that would open a second sale for
  // an invoice that already has one): its invoices are skipped until it reads.
  const [invoices, pkSales, zdSales, links, done] = await Promise.all([
    listInvoices(), readSales('packaging'),
    readSales('zeedesk').catch((e) => { res.errors.push(`zeedesk ledger: ${e instanceof Error ? e.message : String(e)}`); return null }),
    linkIndex(), doneIds(),
  ])
  res.invoices = invoices.length
  for (const inv of invoices) {
    // Electrician Times guest posts are billed from this account too, but they
    // are not ZeeOps sales: never opened, matched, pushed or listed here.
    if (isOutsideZeeOps(inv)) continue
    try {
      // Whose invoice: the workspace of the lead it was sent from. No lead, or
      // a packaging lead, is packaging.
      const linked = links.get(shortCode(inv.id))
      const ws: PpWorkspace = linked && siteWorkspace(linked.siteId) === 'zeedesk' ? 'zeedesk' : 'packaging'
      const sales = ws === 'zeedesk' ? zdSales : pkSales
      if (!sales) continue
      const stream = directStream(ws)
      let sale = findSale(inv, sales, links, stream)
      // Paid, no sale yet, but the invoice was sent from a lead in ZeeOps (its
      // link sits on that lead): open the sale from the invoice instead of only
      // pushing "add it in Sales" (Taylor Buser, IH-029, 28 Oct 2026).
      if (!sale && PAID.has(inv.status) && linked && !dryRun) {
        // What was sold: the newest saved invoice on that lead.
        const { data: docRows } = await supabase.from('chat_logs').select('message').eq('session_id', linked.leadId)
          .eq('role', 'crm_invoice_doc').order('created_at', { ascending: false }).limit(1)
        let doc: { number?: string; agentName?: string; items?: { name?: string; details?: string; quantity?: string }[] } = {}
        try { doc = JSON.parse(String(docRows?.[0]?.message ?? '{}')) } catch { doc = {} }
        const items = (doc.items ?? []).filter((i) => i?.name)
        const first = items[0]
        const lines = String(first?.details ?? '').split('\n').map((x) => x.trim()).filter(Boolean)
        const made = cleanSale({
          product: items.map((i) => i.name).join(' + ').slice(0, 200), quantity: items.length === 1 ? String(first?.quantity ?? '') : items.map((i) => `${i.quantity} ${i.name}`).join(', ').slice(0, 120),
          size: lines[0] ?? '', material: lines.filter((l) => /pt|gsm|board|kraft|paper|corrugat|sbs/i.test(l)).join(', ').slice(0, 120),
          printing: lines.filter((l) => /print|colou?r|lamin|foil|matte|gloss/i.test(l)).join(', ').slice(0, 120),
          stream, customer: inv.name || inv.business || 'PayPal customer', company: inv.business || '', email: inv.email || '',
          orderDate: inv.date || new Date().toISOString().slice(0, 10), currency: inv.currency, orderAmount: inv.amount,
          reference: `${doc.number ? `${doc.number} · ` : ''}PayPal ${inv.number} (${inv.id})`, leadId: linked.leadId,
          source: `PayPal invoice sent from ${productName(ws)} (sale opened automatically when it was paid)`,
          notes: 'Opened automatically from the paid PayPal invoice. Add the production cost when known.',
          payments: [],
        }, null, ACTOR, ws)
        if (!('error' in made)) {
          const err = await writeSale(made.sale)
          if (!err) { sale = made.sale; sales.push(made.sale) } else res.errors.push(`${inv.number}: could not open the sale (${err})`)
        }
      }
      if (!PAID.has(inv.status)) {
        if (!sale && ['SENT', 'UNPAID', 'SCHEDULED'].includes(inv.status)) res.unpaidNotInLedger.push({ invoice: inv.number, customer: inv.name || inv.business, amount: inv.amount, status: inv.status })
        continue
      }
      const payments = inv.payments.length ? inv.payments : await invoiceDetail(inv.id)
      for (const p of payments) {
        if (!p.paymentId || done.has(p.paymentId)) continue
        // Reported before as "not in Sales": only worth another pass once a sale exists.
        if (!sale && done.unmatched?.has(p.paymentId)) continue
        // Already there: by our id, by the transaction id in a note, or a
        // payment typed by hand for the same amount within a week (every
        // October payment was entered by hand before this sync existed).
        const near = (d: string) => Math.abs(Date.parse(d) - Date.parse(p.date || d)) <= 7 * 864e5
        if (sale && sale.payments.some((x) => x.id === `pay_pp_${p.paymentId}` || (x.note ?? '').includes(p.paymentId)
          || (Math.abs(x.amount - p.amount) < 0.01 && near(x.date)))) {
          if (!dryRun) await remember({ paymentId: p.paymentId, invoice: inv.number, saleId: sale.id, how: 'already in ledger' })
          continue
        }
        if (!sale) {
          res.unmatchedPaid.push({ invoice: inv.number, customer: inv.name || inv.business, amount: p.amount })
          if (!dryRun) {
            await remember({ paymentId: p.paymentId, invoice: inv.number, matched: null, customer: inv.name || inv.business, amount: p.amount })
            await sendPushToWorkspace(ws, {
              title: `PayPal payment — not in Sales`, body: `${inv.name || inv.business} paid ${money(p.amount, inv.currency)} on invoice ${inv.number}. Add the sale in Sales.`,
              url: '/sales', tag: `ppsync-${p.paymentId}`, sticky: true,
            })
          }
          continue
        }
        const fee = await feeFor(p.paymentId, p.date).catch(() => null)
        res.applied.push({ invoice: inv.number, customer: sale.customer, amount: p.amount, fee, saleId: sale.id, leadId: sale.leadId ?? null })
        if (dryRun) continue
        const now = new Date().toISOString()
        sale.payments = [...sale.payments, {
          id: `pay_pp_${p.paymentId}`, date: p.date || now.slice(0, 10), amount: p.amount, fee: fee ?? 0, method: 'paypal', rate: null,
          note: `PayPal invoice ${inv.number}, transaction ${p.paymentId} (synced from PayPal)${fee === null ? ' — fee not found yet' : ''}`,
        }]
        sale.updatedAt = now; sale.updatedBy = ACTOR
        const failed = await writeSale(sale)
        if (failed) { res.errors.push(`${inv.number}: ledger write failed`); continue }
        await remember({ paymentId: p.paymentId, invoice: inv.number, saleId: sale.id, amount: p.amount, fee })
        if (sale.leadId) {
          const site = await supabase.from('chat_logs').select('site_id').eq('session_id', sale.leadId).limit(1)
          const siteId = site.data?.[0]?.site_id
          if (siteId) {
            const note: CrmNoteEntry = { id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, author: ACTOR, at: now,
              body: `Payment received ${money(p.amount, inv.currency)} · PayPal invoice ${inv.number} · ${p.date}${fee !== null ? ` · PayPal fee ${money(fee, inv.currency)}` : ''} (synced from PayPal)` }
            await writeControlRow({ sessionId: sale.leadId, siteId, role: CRM_NOTE_ROLE, message: JSON.stringify(note) })
            const prev = await currentStage(sale.leadId)
            if (prev !== 'won') await applyStageChange({ leadId: sale.leadId, siteId, stage: 'won', previous: (prev ?? 'new') as CrmStage, actorEmail: ACTOR })
          }
        }
        await sendPushToWorkspace(ws, {
          title: `Payment received — ${money(p.amount, inv.currency)}`,
          body: `${sale.customer} paid PayPal invoice ${inv.number}. Recorded in Sales${sale.leadId ? ' and the lead moved to Won' : ''}.`,
          url: sale.leadId ? `/leads/${encodeURIComponent(sale.leadId)}` : '/sales', tag: `ppsync-${p.paymentId}`, sticky: true,
        })
      }
    } catch (e) {
      res.errors.push(`${inv.number}: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  try { await lockRates(dryRun, res, 'packaging') } catch (e) { res.errors.push(`rates: ${e instanceof Error ? e.message : String(e)}`) }
  // The same pass over ZeeDesk's own ledger, on its own so that nothing it
  // does (or fails at) can change what packaging's pass above reads or writes.
  try { await lockRates(dryRun, res, 'zeedesk') } catch (e) { res.errors.push(`rates (zeedesk): ${e instanceof Error ? e.message : String(e)}`) }
  return res
}

/** What a PayPal → Wise → bank PKR transfer keeps on the Wise leg (GBP→PKR). */
export const WISE_GBP_PKR_CUT = 0.006

/**
 * The real rate on PayPal payments (owner, 2026-10-26). PayPal converts every
 * USD sale to GBP at once (a T0200 pair whose paypal_reference_id is the sale)
 * — that leg, where PayPal's ~3.5% margin sits, is now EXACT from PayPal's own
 * record. The GBP then goes to Wise and on to PKR; that leg is the day's
 * mid-market GBP→PKR less Wise's ~0.6% until Wise itself is connected. The
 * result is locked onto the payment as PKR per USD of its NET amount, which is
 * what the ledger multiplies (lib/salescore.ts), so profit stops being an
 * estimate at a flat 4% haircut. Only payments with no rate yet are touched.
 * Run once per ledger (packaging, then ZeeDesk): both are paid into the same
 * PayPal account, so the same transaction report prices either one's payments.
 */
async function lockRates(dryRun: boolean, res: PaypalSyncResult, ws: PpWorkspace): Promise<void> {
  const stream = directStream(ws)
  const sales = (await readSales(ws)).filter((s) => s.stream === stream && !s.deleted && s.currency === 'USD')
  // A payment synced the moment it is paid has no fee yet (PayPal's
  // transaction report lags by hours); pick those up again here too.
  const FEE_MISSING = ' — fee not found yet'
  const open = sales.flatMap((s) => s.payments.filter((p) => p.method === 'paypal' && (!p.rate || (p.note ?? '').includes(FEE_MISSING))).map((p) => ({ s, p })))
  if (!open.length) return
  const first = open.map((x) => x.p.date).sort()[0]
  const from = new Date(Math.max(+new Date(`${first}T00:00:00Z`) - 3 * 864e5, Date.now() - 360 * 864e5)).toISOString().slice(0, 10)
  const txns = await listTransactions(from, new Date().toISOString().slice(0, 10))
  const sales0006 = txns.filter((t) => (t.code === 'T0006' || t.code === 'T0007' || t.code === 'T0011') && t.currency === 'USD' && t.amount > 0)
  const touched = new Set<Sale>()
  for (const { s, p } of open) {
    const txId = (p.note ?? '').match(/transaction ([A-Z0-9]{17})/)?.[1]
      ?? p.id.replace(/^pay_pp_/, '')
    let sale = sales0006.find((t) => t.id === txId)
    if (!sale) {
      const near = sales0006.filter((t) => Math.abs(t.amount - p.amount) < 0.01 && Math.abs(Date.parse(t.date) - Date.parse(p.date)) <= 3 * 864e5)
      if (near.length === 1) sale = near[0]
    }
    if (!sale) continue
    if ((p.note ?? '').includes(FEE_MISSING) && sale.fee > 0) {
      res.feesFilled.push({ customer: s.customer, date: p.date, fee: sale.fee })
      if (!dryRun) {
        p.fee = sale.fee
        // The rate was worked out on the gross; redo it on the net.
        p.rate = null
        p.note = (p.note ?? '').replace(FEE_MISSING, '').replace(/ · rate [\d.]+ PKR\/USD:.*$/, '')
        touched.add(s)
      }
    }
    if (p.rate) continue
    const gbp = txns.find((t) => t.code === 'T0200' && t.currency === 'GBP' && t.amount > 0 && t.ref === sale!.id)
    if (!gbp) continue
    const gbpPkr = await gbpPkrOn(gbp.date)
    if (!gbpPkr) continue
    const usdNet = p.amount - p.fee
    if (usdNet <= 0) continue
    const rate = Math.round((gbp.amount * gbpPkr * (1 - WISE_GBP_PKR_CUT) / usdNet) * 100) / 100
    res.ratesLocked.push({ customer: s.customer, date: p.date, usdNet, gbp: gbp.amount, rate })
    if (dryRun) continue
    p.rate = rate
    p.note = `${p.note ? `${p.note} · ` : ''}rate ${rate} PKR/USD: PayPal turned $${usdNet.toFixed(2)} into £${gbp.amount.toFixed(2)} (txn ${sale.id}); £→PKR at mid-market ${gbpPkr.toFixed(2)} on ${gbp.date} less Wise ~0.6%`
    touched.add(s)
  }
  for (const s of touched) {
    s.updatedAt = new Date().toISOString(); s.updatedBy = ACTOR
    const failed = await writeSale(s)
    if (failed) res.errors.push(`rates: could not save ${s.customer}`)
  }
}
