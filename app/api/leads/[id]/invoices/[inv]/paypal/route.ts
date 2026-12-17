import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { guardLeadAccess, leadRecipient, loadLeadRecord, writeControlRow } from '@/lib/leadrecord'
import { listInvoices } from '@/lib/invoicestore'
import { num, totals } from '@/lib/invoicedoc'
import { CRM_NOTE_ROLE, type CrmNoteEntry } from '@/lib/crm'
import { createDraftResilient, sendInvoice, deleteDraft, nextInvoiceNumber, paypalConfigured, PaypalRefusalError, type NewPpInvoice } from '@/lib/paypalapi'
import { explainPaypalError, oneLineInvoice } from '@/lib/paypalinvoiceshape'
import { reportInvoiceFailure } from '@/lib/paypalalert'
import { siteWorkspace, workspaceKind } from '@/lib/workspaces'
import { isScheduled, paypalDates } from '@/lib/invoicestate'
import { dateLabel } from '@/lib/invoicedoc'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Send one saved invoice through PayPal (owner, 2026-10-26: "khud invoice bh
// bana sako"). Packaging-KIND workspaces only — packaging and ZeeDesk share the
// one PayPal account (ZCB DIGITAL); sports is refused.
// POST { deposit?: number }  → creates the PayPal invoice from the saved doc,
// sends it (PayPal emails the customer; the status PayPal reports back decides
// whether we say "sent" or "scheduled"), saves the payer link on the lead and
// writes a note. The paid side then arrives by itself (lib/paypalsync.ts).
export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string; inv: string }> }) {
  const { id, inv } = await ctx.params
  const member = await getMember(req)
  const access = await guardLeadAccess(member, id, 'records')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  const ws = siteWorkspace(access.siteId)
  if (!ws || workspaceKind(ws) !== 'packaging') return NextResponse.json({ error: 'PayPal invoices are for packaging leads.' }, { status: 400 })
  if (!paypalConfigured()) return NextResponse.json({ error: 'PayPal is not connected.' }, { status: 503 })
  const doc = (await listInvoices(id)).find((d) => d.id === inv)
  if (!doc) return NextResponse.json({ error: 'Save the invoice first.' }, { status: 404 })
  const record = await loadLeadRecord(access.member, id)
  if (!record) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  const to = await leadRecipient(id)
  if (!to) return NextResponse.json({ error: 'This lead has no email address, so PayPal cannot send the invoice.' }, { status: 400 })
  const items = doc.items
    .map((it) => ({ name: it.name.trim(), description: it.details.replace(/\n+/g, ', ').trim(), quantity: num(it.quantity), unitPrice: num(it.rate) }))
    .filter((it) => it.name && it.quantity > 0 && it.unitPrice > 0)
  if (!items.length) return NextResponse.json({ error: 'Add at least one item with a quantity and a price.' }, { status: 400 })
  const body = await req.json().catch(() => ({})) as { deposit?: number; oneLine?: boolean }
  const total = totals(doc).total
  const deposit = Number(body.deposit) > 0 && Number(body.deposit) < total ? Math.round(Number(body.deposit) * 100) / 100 : null
  const currency = doc.currency || 'USD'
  const oneLine = body.oneLine === true

  // PayPal refusing an invoice at night used to leave the team stuck until the
  // owner woke up (TCS-047, 1-2 Dec 2026). Now: the normal layout, then ONE
  // retry in a safe layout with the same total (lib/paypalinvoiceshape.ts),
  // then a readable reason with a one-line option. Every refusal is recorded
  // and pushed to the admins (lib/paypalalert.ts).
  let draftId = ''
  const failure = { kind: 'invoice' as const, siteId: access.siteId, leadId: id, agent: access.member.email, amount: total, currency, docNumber: doc.number }
  try {
    const number = await nextInvoiceNumber()
    // The team's day (Pakistan) runs ahead of PayPal's. An invoice dated in
    // PayPal's future is SCHEDULED, not sent (WizPack 0718 and 0719, 17 Dec
    // 2026: the customer got nothing for six hours; ZeeOps had the same code),
    // so the date PayPal gets is never later than PayPal's own today. Our own
    // invoice keeps its date.
    const when = paypalDates(doc.date, doc.dueDate)
    const base: NewPpInvoice = {
      number, currency, date: when.date, dueDate: when.dueDate,
      recipient: { email: to, name: doc.billTo.name || record.contact.name, company: doc.billTo.company, address: doc.billTo.address, phone: doc.billTo.phone },
      shipTo: doc.shipSame ? null : { name: doc.shipTo.name, company: doc.shipTo.company, address: doc.shipTo.address },
      items, taxPercent: num(doc.taxPercent), note: doc.notes, terms: doc.terms,
      reference: `${doc.number}${doc.poNumber ? ` · ${doc.poNumber}` : ''}`, minimumDue: deposit,
    }
    const draft = await createDraftResilient(oneLine ? oneLineInvoice(base, doc.number) : base)
    draftId = draft.id
    const sentAs = await sendInvoice(draft.id)
    const link = sentAs.link
    // What PayPal says it did, read back after the send: never assumed.
    const scheduled = isScheduled(sentAs.status)
    const sendsOn = scheduled ? sentAs.date : null
    const at = new Date().toISOString()
    await writeControlRow({ sessionId: id, siteId: access.siteId, role: 'crm_pay_link', message: JSON.stringify({ kind: 'link', url: link, by: access.member.email, at }) })
    const changed = draft.simplified
      ? ` PayPal refused the original layout (${draft.refusal?.reason ?? 'malformed'}); sent as a simplified invoice with the same total: ${draft.simplified.join('; ')}.`
      : ''
    const money = `${currency} ${total.toFixed(2)}${deposit ? ` (deposit allowed: ${deposit.toFixed(2)})` : ''}${oneLine ? ' as a one-line invoice' : ''}`
    const note: CrmNoteEntry = {
      id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`, author: access.member.email, at,
      body: scheduled
        ? `PayPal invoice ${draft.number} is SCHEDULED, not sent yet: PayPal will email ${to} on ${sendsOn ? dateLabel(sendsOn) : 'its invoice date'}. It is for invoice ${doc.number} — ${money}. Payer link (works now, share it by hand if the customer is waiting): ${link}${changed}`
        : `PayPal invoice ${draft.number} sent to ${to} for invoice ${doc.number} — ${money}. Payer link: ${link}${changed}`,
    }
    await writeControlRow({ sessionId: id, siteId: access.siteId, role: CRM_NOTE_ROLE, message: JSON.stringify(note) })
    if (draft.refusal) await reportInvoiceFailure({ ...failure, first: draft.refusal, second: null, saved: true })
    return NextResponse.json({ ok: true, paypalNumber: draft.number, paypalId: draft.id, link, paypalStatus: sentAs.status, scheduled, sendsOn, simplified: draft.simplified, refusal: draft.refusal?.reason ?? null, oneLine })
  } catch (e) {
    // A draft that could not be sent is removed, so PayPal keeps no stray copy
    // and its number is free again for the next try.
    if (draftId) await deleteDraft(draftId).catch(() => {})
    const first = e instanceof PaypalRefusalError ? e.first : explainPaypalError(e instanceof Error ? e.message : String(e))
    const second = e instanceof PaypalRefusalError ? e.second : null
    const shown = second ?? first
    await reportInvoiceFailure({ ...failure, first, second, saved: false, detail: oneLine ? 'one-line invoice' : undefined })
    return NextResponse.json({
      error: shown.reason, debugId: shown.debugId, firstReason: first.reason,
      // The one-line invoice is offered once; it is itself the last resort.
      canOneLine: !oneLine && items.length > 0, total, currency,
    }, { status: 502 })
  }
}
