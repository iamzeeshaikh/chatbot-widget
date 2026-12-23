// Costing — the production cost of each packaging sale, entered by the person
// who actually knows it (Shazzy, who works as samirkhan@ in ZeeOps).
//
// The owner read a red "Net profit" for October because 12 of 14 sales had no
// cost on them: the costs live with production, and nobody asked. This page
// asks. It shows the orders that are paid but have no cost yet, WITHOUT any
// money — no order value, no payments, no profit, no notes (notes quote
// prices) — and lets the costing person add PKR cost lines. Admins see the
// same page. Everything else about a sale stays admin-only (lib/salescore.ts).
//
// Client-safe module: the page and the API share these shapes.

import type { Member } from './auth'
import { hasFeature, type Workspace } from './workspaces'
import type { ProductionStatus, Sale, SaleCost, SaleFigures, SalesStream } from './salescore'

/** Who is asked for costs. Shazzy's ZeeOps login is samirkhan@ (owner, 2026-10-26). */
export const COSTING_MEMBERS = ['samirkhan@shopcardboardboxes.com']

// The teams that keep a Costing page, each over its OWN direct-sales stream
// and with its own costing people. ZeeDesk has the page since 2026-12-03 with
// nobody named yet: the owner decides who enters costs once its orders start
// (a CSR, a sales person, whoever is handed the costing), so until then its
// admins are the only ones let in. Add the address to `people` when he names one.
const COSTING_TEAMS: Partial<Record<Workspace, { stream: SalesStream; people: readonly string[] }>> = {
  packaging: { stream: 'pk_direct', people: COSTING_MEMBERS },
  zeedesk: { stream: 'zd_direct', people: [] },
}

/** The stream this workspace's Costing page lists, or null when it has no such page. */
export function costingStream(ws: Workspace | null | undefined): SalesStream | null {
  return (ws && COSTING_TEAMS[ws]?.stream) || null
}

export function canUseCosting(m: Pick<Member, 'role' | 'workspace' | 'email'> | null | undefined): boolean {
  const team = m ? COSTING_TEAMS[m.workspace] : undefined
  if (!m || !team || !hasFeature(m.workspace, 'sales')) return false
  return m.role === 'admin' || team.people.includes(String(m.email).trim().toLowerCase())
}

export const COST_LABELS = [
  'Printing & material', 'Die / plate', 'Lamination / foil', 'Inserts',
  'Packing', 'Shipping', 'Sample', 'Other',
] as const

export type CostingBucket = 'needs' | 'unpaid' | 'done'

/** A sale as the costing page may show it: the order, never the money. */
export interface CostingItem {
  id: string
  bucket: CostingBucket
  reference: string
  customer: string
  company: string
  country: string
  orderDate: string
  product: string
  size: string
  material: string
  printing: string
  quantity: string
  production: ProductionStatus | null
  tracking: string
  shippedAt: string
  /** The PayPal transactions this sale was paid on — how many the tracking reaches. */
  paypalTxns: number
  salesPerson: string
  leadId: string | null
  /** PKR lines only; a sale costed in another currency is read-only here. */
  costs: { id: string; label: string; amount: number; note: string }[]
  editable: boolean
  /** The website the order came from, read off its lead ('' = not known). A site id, see SITE_DOMAINS. */
  siteId: string
  updatedAt: string
  updatedBy: string
}

/**
 * Which list a sale belongs on. Only a team's own direct sales (Model Town's
 * pk_direct, ZeeDesk's zd_direct): the partner stream is costed by the
 * partner. Closed (refunded/cancelled) sales and ones whose profit the deal
 * already fixed need nothing.
 */
export function costingBucket(s: Sale, f: SaleFigures): CostingBucket | null {
  if (s.deleted || s.stream !== costingStream(s.workspace)) return null
  if (f.closed || s.agreedProfit) return null
  if (s.costs.length > 0) return 'done'
  return f.received > 0 ? 'needs' : 'unpaid'
}

export function costingItem(s: Sale, bucket: CostingBucket, siteId = ''): CostingItem {
  const pkrOnly = s.costs.every((c) => c.currency === 'PKR')
  return {
    id: s.id, bucket,
    // The reference can carry a PayPal invoice number; it never carries an amount.
    reference: s.reference, customer: s.customer, company: s.company, country: s.country,
    orderDate: s.orderDate, product: s.product, size: s.size, material: s.material,
    printing: s.printing, quantity: s.quantity, production: s.production,
    tracking: s.tracking ?? '', shippedAt: s.shippedAt ?? '',
    paypalTxns: s.payments.filter((p) => p.method === 'paypal' && p.id.startsWith('pay_pp_')).length,
    salesPerson: s.salesPerson, leadId: s.leadId,
    costs: s.costs.filter((c) => c.currency === 'PKR').map((c) => ({ id: c.id, label: c.label, amount: c.amount, note: c.note })),
    editable: pkrOnly,
    siteId,
    updatedAt: s.updatedAt, updatedBy: s.updatedBy,
  }
}

/** Clean what the page posts back: PKR lines, a label, a positive amount. */
export function cleanCostLines(raw: unknown): SaleCost[] {
  const out: SaleCost[] = []
  for (const r of (Array.isArray(raw) ? raw : []).slice(0, 30)) {
    const o = (r ?? {}) as Record<string, unknown>
    const amount = Math.round(Number(String(o.amount ?? '').replace(/[,\s]/g, '')) * 100) / 100
    if (!Number.isFinite(amount) || amount <= 0 || amount > 50_000_000) continue
    const label = String(o.label ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Production'
    const id = String(o.id ?? '').trim().slice(0, 40) || `cost_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
    out.push({ id, label, amount, currency: 'PKR', rate: null, note: String(o.note ?? '').trim().slice(0, 300) })
  }
  return out
}

/** The production statuses the Costing page may set. */
export const SHIPPING_STATUSES = ['in_production', 'sample_sent', 'shipped', 'delivered'] as const
export type ShippingStatus = (typeof SHIPPING_STATUSES)[number]

/** Clean what the shipping form posts: a status from the short list and a tracking number. */
export function cleanShipping(raw: unknown): { production: ShippingStatus | null; tracking: string } {
  const o = (raw ?? {}) as Record<string, unknown>
  const production = (SHIPPING_STATUSES as readonly string[]).includes(String(o.production)) ? (o.production as ShippingStatus) : null
  const tracking = String(o.tracking ?? '').replace(/\s+/g, '').slice(0, 120)
  return { production, tracking }
}
