// The Costing page as a sheet: months, filters, progress and the one-field
// quick entry. Pure and client-safe (test: npm run test:costingsheet).
//
// The person entering costs works month by month, one row after another: the
// page opens on the newest month that still has an order without a cost, one
// compact row per order, the cost typed straight into the row.
//
// Nothing here knows a price: it works on CostingItem (lib/costing.ts), which
// carries the order and its cost lines and never the money of the sale.

import type { CostingItem } from './costing'

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** YYYY-MM of the order date, '' when there is none. */
export function sheetMonthOf(ymd: string | null | undefined): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(ymd ?? '')) ? String(ymd).slice(0, 7) : ''
}
export function sheetMonthLabel(key: string): string {
  if (key === NO_MONTH) return 'No order date'
  const [y, m] = key.split('-').map(Number)
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${y}` : key
}
/** "2026-11-30" → "30 Nov". */
export function shortDay(ymd: string): string {
  if (!sheetMonthOf(ymd)) return '—'
  const [, m, d] = ymd.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]}`
}

// ── Filters ─────────────────────────────────────────────────────────────────

/** Month filter value for orders with no usable date. */
export const NO_MONTH = '@nodate'
export type SheetStatus = 'needs' | 'costed' | 'all' | 'ship'

export interface SheetFilters {
  /** '' = every month, 'YYYY-MM', or NO_MONTH. */
  month: string
  site: string
  status: SheetStatus
  q: string
}

export const isCosted = (it: Pick<CostingItem, 'bucket'>) => it.bucket === 'done'
/** On the Shipping list: not delivered yet (the same rule the old Shipping tab had). */
export const shipOpen = (it: Pick<CostingItem, 'production'>) => it.production !== 'delivered'

export function matchesMonth(it: Pick<CostingItem, 'orderDate'>, month: string): boolean {
  if (!month) return true
  const k = sheetMonthOf(it.orderDate)
  return month === NO_MONTH ? k === '' : k === month
}
export function matchesStatus(it: CostingItem, status: SheetStatus): boolean {
  if (status === 'needs') return !isCosted(it)
  if (status === 'costed') return isCosted(it)
  if (status === 'ship') return shipOpen(it)
  return true
}
/** Customer, company, order ref, product (and its specs), tracking. */
export function matchesSearch(it: CostingItem, q: string): boolean {
  const term = q.trim().toLowerCase()
  if (!term) return true
  return [it.customer, it.company, it.reference, it.product, it.size, it.material, it.printing, it.tracking]
    .some((x) => String(x ?? '').toLowerCase().includes(term))
}
/** Website and search: what the month tabs and the chips are counted under. */
export function matchesScope(it: CostingItem, f: Pick<SheetFilters, 'site' | 'q'>): boolean {
  return (!f.site || it.siteId === f.site) && matchesSearch(it, f.q)
}

/** Newest order first; the same day by reference, then id, so the order never depends on a save. */
export function sheetOrder(a: CostingItem, b: CostingItem): number {
  return (b.orderDate || '').localeCompare(a.orderDate || '')
    || (a.reference || '').localeCompare(b.reference || '', undefined, { numeric: true })
    || a.id.localeCompare(b.id)
}

/**
 * The rows of the sheet. `pinned` are orders saved since the filters were last
 * changed: they stay where they are even when they no longer match the Status
 * view (a row costed in "Needs a cost" must not jump away while someone types).
 */
export function sheetRows(items: CostingItem[], f: SheetFilters, pinned: ReadonlySet<string> = new Set()): CostingItem[] {
  return items
    .filter((it) => matchesScope(it, f) && matchesMonth(it, f.month) && (matchesStatus(it, f.status) || pinned.has(it.id)))
    .sort(sheetOrder)
}

// ── Months, chips, progress ─────────────────────────────────────────────────

export interface MonthTab { key: string; label: string; total: number; costed: number }

/** One tab per order month, newest first (no date last), counted under Website / search. */
export function monthTabs(items: CostingItem[], f: Pick<SheetFilters, 'site' | 'q'>): MonthTab[] {
  const by = new Map<string, MonthTab>()
  for (const it of items) {
    if (!matchesScope(it, f)) continue
    const key = sheetMonthOf(it.orderDate) || NO_MONTH
    const t = by.get(key) ?? { key, label: sheetMonthLabel(key), total: 0, costed: 0 }
    t.total++
    if (isCosted(it)) t.costed++
    by.set(key, t)
  }
  return [...by.values()].sort((a, b) => (a.key === NO_MONTH ? 1 : b.key === NO_MONTH ? -1 : b.key.localeCompare(a.key)))
}

/** The month the page opens on: the newest one that still has an order without a cost ('' = none left, show all). */
export function openingMonth(tabs: MonthTab[]): string {
  return tabs.find((t) => t.costed < t.total)?.key ?? ''
}

export interface SheetCounts { needs: number; costed: number; all: number; ship: number }

/** The chips: counted under the month and the scope filters, never under Status itself. */
export function sheetCounts(items: CostingItem[], f: Pick<SheetFilters, 'month' | 'site' | 'q'>): SheetCounts {
  const c: SheetCounts = { needs: 0, costed: 0, all: 0, ship: 0 }
  for (const it of items) {
    if (!matchesScope(it, f) || !matchesMonth(it, f.month)) continue
    c.all++
    if (isCosted(it)) c.costed++; else c.needs++
    if (shipOpen(it)) c.ship++
  }
  return c
}

/** "Nov 2026: 12 of 57 costed", "Dec 2026 · example.com: 1 of 2 costed". */
export function progressLine(c: Pick<SheetCounts, 'costed' | 'all'>, f: Pick<SheetFilters, 'month'>, siteLabel = ''): string {
  const where = [f.month ? sheetMonthLabel(f.month) : 'All months', siteLabel].filter(Boolean).join(' · ')
  return `${where}: ${c.costed} of ${c.all} costed`
}

// ── Quick entry: one amount in rupees and a short note ──────────────────────

/** The label a quick entry is stored under (the breakdown can rename it). */
export const QUICK_LABEL = 'Production'

/** "45,000", "Rs 45000", "45000.50" → the number; '' → 0; anything else → null. */
export function parseRupees(v: string): number | null {
  const s = String(v ?? '').replace(/rs\.?|pkr|[,\s]/gi, '')
  if (s === '') return 0
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null
  const n = Math.round(Number(s) * 100) / 100
  return Number.isFinite(n) && n <= 50_000_000 ? n : null
}

export interface CostLineIn { id: string; label: string; amount: number | string; note: string }

/** What the quick fields show for an order: its one line, or the total of several (then read-only). */
export function quickState(costs: { amount: number; note: string }[]): { amount: string; note: string; lines: number; total: number } {
  const total = Math.round(costs.reduce((a, c) => a + (Number(c.amount) || 0), 0) * 100) / 100
  return { amount: costs.length ? String(total) : '', note: costs.length === 1 ? costs[0].note : '', lines: costs.length, total }
}

/**
 * The cost lines a quick entry saves. One line at most on the order: that line
 * keeps its id and label and takes the new amount and note. An empty amount
 * with an empty note clears the cost. Several lines are the breakdown's to edit.
 */
export function quickCostLines(
  existing: { id: string; label: string; amount: number; note: string }[], amount: string, note: string,
): { costs: CostLineIn[] } | { error: string } {
  if (existing.length > 1) return { error: 'This order has several cost lines. Open the breakdown to change them.' }
  const n = parseRupees(amount)
  const text = String(note ?? '').replace(/\s+/g, ' ').trim().slice(0, 300)
  if (n === null) return { error: 'Type the amount in rupees, digits only (for example 45000).' }
  if (n === 0) return text ? { error: 'Type the amount in rupees; a note alone is not saved.' } : { costs: [] }
  const prev = existing[0]
  return { costs: [{ id: prev?.id ?? '', label: prev?.label || QUICK_LABEL, amount: n, note: text }] }
}

/** Has the quick entry changed from what is saved? */
export function quickDirty(existing: { amount: number; note: string }[], amount: string, note: string): boolean {
  if (existing.length > 1) return false
  const q = quickState(existing)
  const n = parseRupees(amount)
  return (n === null ? amount.trim() !== '' : n !== (existing.length ? q.total : 0)) || note.trim() !== q.note.trim()
}

/** The row Enter moves to: the next one down, none after the last. */
export function nextRowId(rows: { id: string }[], id: string): string | null {
  const i = rows.findIndex((r) => r.id === id)
  return i >= 0 && i + 1 < rows.length ? rows[i + 1].id : null
}

/** Size · material · printing · quantity, the parts that are filled. */
export function specLine(it: Pick<CostingItem, 'size' | 'material' | 'printing' | 'quantity'>): string {
  return [it.size, it.material, it.printing, it.quantity && `qty ${it.quantity}`]
    .map((x) => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ')
}

/** Costed orders stay on the page this long after the order date (was 45 days: a month's work vanished as it was entered). */
export const COSTED_KEEP_DAYS = 400
export function keepOnPage(bucket: CostingItem['bucket'], orderDate: string, today: string): boolean {
  if (bucket !== 'done' || !orderDate) return true
  const cutoff = new Date(Date.parse(`${today}T00:00:00Z`) - COSTED_KEEP_DAYS * 86400_000).toISOString().slice(0, 10)
  return (orderDate || '') >= cutoff
}
