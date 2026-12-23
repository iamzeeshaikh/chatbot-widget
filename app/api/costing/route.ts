import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { isOwnLeadsOnly, ownLeadsRefusal } from '@/lib/ownleads'
import { readSales, writeSale, suggestedRates, leadSitesFor } from '@/lib/sales'
import { keepOnPage } from '@/lib/costingsheet'
import { figures } from '@/lib/salescore'
import { canUseCosting, costingBucket, costingItem, costingStream, cleanCostLines, type CostingItem } from '@/lib/costing'
import { closeCostingTask } from '@/lib/costingsweep'

export const dynamic = 'force-dynamic'

// The costing page (lib/costing.ts). A team's admins and its costing people,
// each over their own workspace's direct sales and never another team's.
//   GET                       the orders, without any money
//   POST {saleId, costs[]}    replace that sale's PKR cost lines
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // Own-leads-only (lib/ownleads.ts): this screen is about everybody's leads.
  if (isOwnLeadsOnly(member)) return ownLeadsRefusal()
  if (!canUseCosting(member)) return NextResponse.json({ error: 'Costing is not open to this account.' }, { status: 403 })
  const [sales, rates] = await Promise.all([readSales(member.workspace), suggestedRates()])
  const suggested = rates?.rates ?? null
  const today = new Date().toISOString().slice(0, 10)
  const kept: { sale: (typeof sales)[number]; bucket: NonNullable<ReturnType<typeof costingBucket>> }[] = []
  for (const s of sales) {
    const b = costingBucket(s, figures(s, suggested))
    if (!b) continue
    // Costed ones stay visible (lib/costingsheet.ts) so a slip can be corrected
    // and the month's progress stays true while the costs are being entered.
    if (!keepOnPage(b, s.orderDate, today)) continue
    kept.push({ sale: s, bucket: b })
  }
  // The website of each order, for the Website filter: read off its lead, the id only.
  const sites = await leadSitesFor(kept.map((k) => k.sale.leadId)).catch(() => new Map<string, string>())
  const items: CostingItem[] = kept.map((k) => costingItem(k.sale, k.bucket, k.sale.leadId ? sites.get(k.sale.leadId) ?? '' : ''))
  return NextResponse.json({ items })
}

export async function POST(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  // Own-leads-only (lib/ownleads.ts): this screen is about everybody's leads.
  if (isOwnLeadsOnly(member)) return ownLeadsRefusal()
  if (!canUseCosting(member)) return NextResponse.json({ error: 'Costing is not open to this account.' }, { status: 403 })
  const body = await req.json().catch(() => ({}))
  const saleId = String(body?.saleId ?? '').trim()
  const sale = (await readSales(member.workspace)).find((s) => s.id === saleId)
  if (!sale || sale.stream !== costingStream(member.workspace)) return NextResponse.json({ error: 'Order not found.' }, { status: 404 })
  if (!sale.costs.every((c) => c.currency === 'PKR')) {
    return NextResponse.json({ error: 'This order has costs in another currency. Ask the owner to change it from Sales.' }, { status: 409 })
  }
  const costs = cleanCostLines(body?.costs)
  const now = new Date().toISOString()
  const err = await writeSale({ ...sale, costs, updatedAt: now, updatedBy: member.email })
  if (err) return NextResponse.json({ error: err }, { status: 500 })
  if (costs.length > 0) await closeCostingTask(sale.id, member.email).catch(() => false)
  const rates = await suggestedRates()
  const next = { ...sale, costs, updatedAt: now, updatedBy: member.email }
  const b = costingBucket(next, figures(next, rates?.rates ?? null))
  return NextResponse.json({ item: b ? costingItem(next, b) : null })
}
