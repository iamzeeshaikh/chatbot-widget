import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { createDraft, deleteDraft, draftTotalCents, paypalConfigured, restoreNumberSeries, type NewPpInvoice } from '@/lib/paypalapi'
import { expectedTotalCents, explainPaypalError, type Shape } from '@/lib/paypalinvoiceshape'
import { reportInvoiceFailure } from '@/lib/paypalalert'
import { safeEqual } from '@/lib/safeequal'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// Nightly PayPal invoice self-test (Vercel Cron 13:00 UTC = 18:00 PKT, before
// the US working day). Builds edge-case invoices as DRAFTS through the same
// body builder the send route uses, in both the normal and the safe shape,
// checks each total against what we expect, then deletes each draft. Nothing is
// ever sent. Numbers are SELFTEST-<date>-n, which nextInvoiceNumber() ignores
// (it only counts all-digit numbers). A failure pushes the admins. ?dryRun=1
// builds nothing and returns the cases. CRON_SECRET, or a packaging admin.

function cases(day: string): NewPpInvoice[] {
  const base = {
    date: day, recipient: { email: 'shanimazhar82@gmail.com', name: 'SELFTEST Invoice Check', company: 'TEST - ignore', address: '1 Test Street\nTest City', phone: '' },
    shipTo: null, taxPercent: 0, note: 'Automated self-test draft. Never sent.', terms: '', reference: 'SELFTEST', minimumDue: null,
  }
  return [
    { ...base, currency: 'USD', items: [{ name: 'Custom stickers (large run)', description: '35,500 pcs', quantity: 35500, unitPrice: 0.17 }] },
    { ...base, currency: 'USD', items: [{ name: 'Custom cartons', description: 'three-decimal rate', quantity: 7000, unitPrice: 0.248 }, { name: 'Setup', description: '', quantity: 1, unitPrice: 50 }] },
    { ...base, currency: 'GBP', items: [{ name: 'Rigid boxes with a very long descriptive name '.repeat(5), description: 'Long description. '.repeat(90), quantity: 500, unitPrice: 2.35 }],
      shipTo: { name: 'Test Receiver', company: 'TEST Ltd', address: 'London' } },
    { ...base, currency: 'USD', minimumDue: 412.5, taxPercent: 8.25, items: [{ name: 'Mailer boxes', description: 'deposit case', quantity: 300, unitPrice: 2.75 }] },
  ]
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const cron = !!secret && (safeEqual(req.headers.get('authorization'), `Bearer ${secret}`) || safeEqual(req.headers.get('x-cron-secret'), secret))
  if (!cron) {
    const member = await getMember(req)
    if (member?.role !== 'admin' || member.workspace !== 'packaging') {
      return NextResponse.json({ error: secret ? 'Unauthorized' : 'CRON_SECRET is not set' }, { status: 401 })
    }
  }
  if (!paypalConfigured()) return NextResponse.json({ error: 'PayPal is not connected.' }, { status: 503 })
  const day = new Date(Date.now() - 12 * 3600e3).toISOString().slice(0, 10) // PayPal's own (US) date, never a future one
  const list = cases(day)
  if (req.nextUrl.searchParams.get('dryRun') === '1') {
    return NextResponse.json({ dryRun: true, cases: list.map((c) => ({ currency: c.currency, items: c.items.length, expected: expectedTotalCents(c) / 100 })) })
  }
  const results: { n: string; shape: Shape; ok: boolean; expected: number; got: number | null; error?: string }[] = []
  let k = 0
  for (const c of list) {
    for (const shape of ['normal', 'safe'] as Shape[]) {
      const n = `SELFTEST-${day.replace(/-/g, '')}-${++k}-${Date.now().toString(36).slice(-4)}`
      const want = expectedTotalCents(c)
      let id = ''
      try {
        id = (await createDraft({ ...c, number: n }, shape)).id
        const got = await draftTotalCents(id)
        results.push({ n, shape, ok: Math.abs(got - want) <= c.items.length, expected: want / 100, got: got / 100 })
      } catch (e) {
        results.push({ n, shape, ok: false, expected: want / 100, got: null, error: explainPaypalError(e instanceof Error ? e.message : String(e)).reason })
      } finally {
        if (id) await deleteDraft(id).catch((e) => results.push({ n, shape, ok: false, expected: want / 100, got: null, error: `draft not deleted: ${e instanceof Error ? e.message : e}` }))
      }
    }
  }
  // The drafts above leave PayPal's own counter on a SELFTEST number, and the
  // next invoice made in PayPal's screen would carry it to a customer. Put the
  // counter back on the real series before anything else.
  let series: { next: string; ok: boolean; reset: boolean; error?: string }
  try { series = await restoreNumberSeries() } catch (e) { series = { next: '', ok: false, reset: false, error: e instanceof Error ? e.message.slice(0, 200) : String(e) } }
  const failed = results.filter((r) => !r.ok)
  // A case passes when at least ONE shape works: that is what the send route needs.
  const caseDown = list.map((_, i) => results.slice(i * 2, i * 2 + 2).every((r) => !r.ok)).some(Boolean)
  let alerted: string[] = []
  if (caseDown || !series.ok) {
    alerted = await reportInvoiceFailure({
      kind: 'selftest', siteId: null, leadId: null, agent: null, amount: null, currency: null, docNumber: null,
      first: null, second: null, saved: false, detail: [...(series.ok ? [] : [`PayPal's next invoice number is "${series.next}"${series.error ? ` (${series.error})` : ''}: an invoice made in PayPal now would carry a test number`]), ...failed.map((f) => `${f.shape} ${f.expected}: ${f.error ?? `total ${f.got}`}`)].join(' | ').slice(0, 400),
    })
  }
  return NextResponse.json({ ok: !caseDown && series.ok, results, failedShapes: failed.length, series, alerted })
}
