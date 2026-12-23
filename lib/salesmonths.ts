// The Sales page by order month: the month dashboard at the top of /sales and
// the Month filter it sets. Pure: no database, no fetch
// (test: npm run test:salesmonths).
//
// Two rules run through all of it:
//   • Money is kept per currency. A dollar total and a pound total are never
//     added together here; each currency has its own figure.
//   • Every sale in the ledger counts (there is no separate review step in
//     this ledger), so the dashboard counts exactly the rows the table lists.
// A refunded or cancelled sale is counted as an order but adds no money, the
// same rule the page's totals follow.

import { SALE_CURRENCIES, money, type Sale, type SaleCurrency, type SaleView } from './salescore'

export type MoneyBy = Partial<Record<SaleCurrency, number>>

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** YYYY-MM of the order date, or '' when the date is missing or malformed. */
export function monthKeyOf(ymd: string | null | undefined): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(ymd ?? '')) ? String(ymd).slice(0, 7) : ''
}

/** "2026-11" → "Nov 2026". */
export function monthLabelOf(key: string): string {
  const [y, m] = key.split('-').map(Number)
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${y}` : key
}

// ── The Month filter ────────────────────────────────────────────────────────
// '' = all time, 'YYYY-MM' = that month, '<YYYY-MM' = every month before it
// (the dashboard's "Older" row), NO_DATE = sales with no usable order date.

export const NO_DATE = '@nodate'
export const olderThan = (month: string) => `<${month}`

export function monthMatches(orderDate: string, filter: string): boolean {
  if (!filter) return true
  const k = monthKeyOf(orderDate)
  if (filter === NO_DATE) return k === ''
  if (filter.startsWith('<')) return k !== '' && k < filter.slice(1)
  return k === filter
}

export function monthFilterLabel(filter: string): string {
  if (!filter) return 'All time'
  if (filter === NO_DATE) return 'No order date'
  if (filter.startsWith('<')) return `Before ${monthLabelOf(filter.slice(1))}`
  return monthLabelOf(filter)
}

/** The filter when it names ONE calendar month, else ''. Expenses and net profit follow only that. */
export function plainMonth(filter: string): string {
  return /^\d{4}-\d{2}$/.test(filter) ? filter : ''
}

// ── Money per currency ──────────────────────────────────────────────────────

const isClosed = (s: Pick<Sale, 'statusOverride'>) => s.statusOverride === 'refunded' || s.statusOverride === 'cancelled'

/** Order value of the open sales, one total per currency. */
export function sumByCurrency(views: SaleView[]): MoneyBy {
  const by: MoneyBy = {}
  for (const { sale: s } of views) {
    if (isClosed(s)) continue
    by[s.currency] = round2((by[s.currency] ?? 0) + (Number(s.orderAmount) || 0))
  }
  return by
}

/** The currencies that have a figure, in the ledger's own order. */
export function currenciesIn(by: MoneyBy): SaleCurrency[] {
  return SALE_CURRENCIES.filter((c) => by[c] !== undefined)
}

/** The amount without its currency code where money() writes one ("AUD 610.00" → "610.00"); symbols stay. */
export function bareAmount(n: number, c: SaleCurrency): string {
  const m = money(n, c)
  return m.startsWith(`${c} `) ? m.slice(c.length + 1) : m
}

/** "USD $44,088.50 · GBP £33,571.30 · AUD 610.00": every currency named, none added to another. */
export function moneyLine(by: MoneyBy): string {
  const cs = currenciesIn(by)
  return cs.length ? cs.map((c) => `${c} ${bareAmount(by[c] ?? 0, c)}`).join(' · ') : 'no amount'
}

// ── The month dashboard ─────────────────────────────────────────────────────

export interface MonthRow {
  /** 'YYYY-MM', 'older', 'nodate' or 'total'. */
  key: string
  label: string
  /** The Month filter value a click on this row sets. */
  filter: string
  orders: number
  /** Order value of the open orders, per currency. */
  amounts: MoneyBy
  /** Money received on the open orders, per currency (the order's own currency). */
  received: MoneyBy
  /** Refunded or cancelled orders: counted in `orders`, in no amount. */
  closed: number
  /** Open orders, and how many of them have a cost entered. */
  costable: number
  costed: number
  /** Profit of the open orders whose profit is known (a cost or an agreed profit), in rupees. */
  profitSales: number
  profitPkr: number
  profitEstimated: boolean
}

function emptyRow(key: string, label: string, filter: string): MonthRow {
  return {
    key, label, filter, orders: 0, amounts: {}, received: {},
    closed: 0, costable: 0, costed: 0, profitSales: 0, profitPkr: 0, profitEstimated: false,
  }
}

function addTo(row: MonthRow, v: SaleView) {
  const s = v.sale
  row.orders++
  if (isClosed(s)) { row.closed++; return }
  row.amounts[s.currency] = round2((row.amounts[s.currency] ?? 0) + (Number(s.orderAmount) || 0))
  if (v.fig.received > 0) row.received[s.currency] = round2((row.received[s.currency] ?? 0) + v.fig.received)
  row.costable++
  if ((s.costs ?? []).length > 0) row.costed++
  if (v.fig.profitKnown) {
    row.profitSales++
    row.profitPkr += v.fig.profitPkr
    row.profitEstimated ||= v.fig.profitEstimated
  }
}

/**
 * One row per order month, newest first: the last `keep` months that have any
 * order, then everything before them as one "Older" row, then orders with no
 * usable date (if any). `total` is every row together.
 */
export function monthDashboard(views: SaleView[], keep = 6): { rows: MonthRow[]; total: MonthRow } {
  const live = views.filter((v) => !v.sale.deleted)
  const keys = new Set<string>()
  for (const v of live) { const k = monthKeyOf(v.sale.orderDate); if (k) keys.add(k) }
  const shown = [...keys].sort((a, b) => b.localeCompare(a)).slice(0, keep)
  const oldest = shown[shown.length - 1] ?? ''
  const byKey = new Map(shown.map((k) => [k, emptyRow(k, monthLabelOf(k), k)]))
  const older = emptyRow('older', oldest ? `Older (before ${monthLabelOf(oldest)})` : 'Older', oldest ? olderThan(oldest) : '')
  const nodate = emptyRow('nodate', 'No order date', NO_DATE)
  const total = emptyRow('total', 'All months', '')
  for (const v of live) {
    const k = monthKeyOf(v.sale.orderDate)
    addTo(k === '' ? nodate : byKey.get(k) ?? older, v)
    addTo(total, v)
  }
  const rows = [...byKey.values()]
  if (older.orders) rows.push(older)
  if (nodate.orders) rows.push(nodate)
  return { rows, total }
}
