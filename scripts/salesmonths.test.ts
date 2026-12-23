// The Sales page by order month (lib/salesmonths.ts): the month dashboard and
// the Month filter it sets.
import assert from 'node:assert/strict'
import {
  monthKeyOf, monthLabelOf, monthMatches, monthFilterLabel, olderThan, NO_DATE, plainMonth,
  sumByCurrency, currenciesIn, moneyLine, bareAmount, monthDashboard,
} from '../lib/salesmonths.ts'
import { figures, type Sale, type SaleView } from '../lib/salescore.ts'

let n = 0
const ok = (cond: unknown, what: string) => { assert.ok(cond, what); n++ }
const eq = <T,>(a: T, b: T, what: string) => { assert.deepEqual(a, b, what); n++ }

let seq = 0
function sale(o: Partial<Sale> = {}): Sale {
  seq++
  return {
    id: `s${seq}`, stream: 'pk_direct', workspace: 'packaging', reference: '', customer: 'TEST - ignore', company: '',
    email: 'test@example.com', phone: '', country: '', orderDate: '2026-11-10', product: 'Boxes', size: '', material: '',
    printing: '', quantity: '500', currency: 'USD', orderAmount: 100, rate: null, agreedProfit: null, payments: [], costs: [],
    statusOverride: null, production: null, salesPerson: 'a@example.com', source: '', counterparty: '', leadId: null, notes: '',
    createdAt: `2026-12-20T10:00:${String(seq).padStart(2, '0')}Z`, createdBy: 'a@example.com', updatedAt: '', updatedBy: '',
    ...o,
  } as Sale
}
const view = (s: Sale): SaleView => ({ sale: s, fig: figures(s, { USD: 280, GBP: 350, AUD: 180, EUR: 300, CAD: 200, PKR: 1 }) })
const V = (o: Partial<Sale> = {}) => view(sale(o))
const pay = (amount: number, rate: number | null = null) => ({ id: `p${seq}`, date: '2026-11-11', amount, fee: 0, method: 'wise' as const, rate, note: '' })
const cost = (amount: number) => ({ id: `c${seq}`, label: 'Production', amount, currency: 'PKR' as const, rate: null, note: '' })

// ── months and the Month filter ──────────────────────────────────────────────
eq(monthKeyOf('2026-11-30'), '2026-11', 'month of a date')
eq(monthKeyOf(''), '', 'no date, no month')
eq(monthKeyOf('30/11/2026'), '', 'a malformed date has no month')
eq(monthLabelOf('2026-09'), 'Sep 2026', 'label')
ok(monthMatches('2026-11-02', ''), 'no filter matches everything')
ok(monthMatches('2026-11-02', '2026-11') && !monthMatches('2026-12-01', '2026-11'), 'a single month (the filter the page always had)')
ok(monthMatches('2026-06-30', olderThan('2026-07')) && !monthMatches('2026-07-01', olderThan('2026-07')), 'older than a month')
ok(!monthMatches('', olderThan('2026-07')) && !monthMatches('', '2026-11'), 'an undated sale is in no month and not "older"')
ok(monthMatches('', NO_DATE) && !monthMatches('2026-11-02', NO_DATE), 'no order date')
eq(monthFilterLabel(olderThan('2026-07')), 'Before Jul 2026', 'older label')
eq(monthFilterLabel(''), 'All time', 'all time label')
eq(monthFilterLabel(NO_DATE), 'No order date', 'no date label')
eq([plainMonth('2026-11'), plainMonth(olderThan('2026-07')), plainMonth(NO_DATE), plainMonth('')], ['2026-11', '', '', ''], 'expenses follow one calendar month only')

// ── money per currency, never across ─────────────────────────────────────────
{
  const by = sumByCurrency([V({ orderAmount: 100.1 }), V({ orderAmount: 200.2 }), V({ currency: 'GBP', orderAmount: 50 }), V({ currency: 'AUD', orderAmount: 9.99 }),
    V({ orderAmount: 999, statusOverride: 'cancelled' })])
  eq(by, { USD: 300.3, GBP: 50, AUD: 9.99 }, 'one total per currency, cents exact, a cancelled sale adds nothing')
  eq(currenciesIn(by), ['USD', 'GBP', 'AUD'], 'currencies in the ledger order')
  eq(moneyLine(by), 'USD $300.30 · GBP £50.00 · AUD 9.99', 'every currency named')
  eq(moneyLine({}), 'no amount', 'nothing to show')
  eq(bareAmount(1733, 'GBP'), '£1,733.00', 'a symbol stays')
}

// ── the dashboard ────────────────────────────────────────────────────────────
{
  const views = [
    V({ orderDate: '2026-12-18', orderAmount: 420 }),
    V({ orderDate: '2026-12-02', currency: 'GBP', orderAmount: 1733, payments: [pay(866.5)] }),
    V({ orderDate: '2026-11-05', orderAmount: 1000, payments: [pay(1000, 280)], costs: [cost(100000)] }),
    V({ orderDate: '2026-11-10', orderAmount: 300 }),
    V({ orderDate: '2026-11-11', currency: 'GBP', orderAmount: 200 }),
    V({ orderDate: '2026-11-12', currency: 'GBP', orderAmount: 50, statusOverride: 'refunded', payments: [pay(50)] }),
    V({ orderDate: '2026-10-01', orderAmount: 10 }), V({ orderDate: '2026-09-01', orderAmount: 10 }), V({ orderDate: '2026-08-01', orderAmount: 10 }),
    V({ orderDate: '2026-07-01', orderAmount: 10 }), V({ orderDate: '2026-06-01', orderAmount: 7 }), V({ orderDate: '2026-05-01', currency: 'EUR', orderAmount: 3 }),
    V({ orderDate: '', orderAmount: 1 }),
    V({ orderDate: '2026-11-13', orderAmount: 7777, deleted: true }), // deleted: in no row
  ]
  const { rows, total } = monthDashboard(views)
  eq(rows.map((r) => r.key), ['2026-12', '2026-11', '2026-10', '2026-09', '2026-08', '2026-07', 'older', 'nodate'], 'six newest months, then Older, then no date')
  const dec = rows[0]
  eq([dec.orders, dec.amounts, dec.received], [2, { USD: 420, GBP: 1733 }, { GBP: 866.5 }], 'December: order value and received, per currency')
  const nov = rows[1]
  eq(nov.orders, 4, 'November: four orders (the deleted one is not counted)')
  eq(nov.amounts, { USD: 1300, GBP: 200 }, 'November order value per currency, the refunded one adds no money')
  eq(nov.received, { USD: 1000 }, 'money received on open orders only')
  eq(nov.closed, 1, 'refunded counted')
  eq([nov.costed, nov.costable], [1, 3], 'cost entered 1 of 3 open orders')
  eq(nov.profitSales, 1, 'profit only where a cost exists')
  eq(Math.round(nov.profitPkr), 1000 * 280 - 100000, 'profit of the costed order, in rupees')
  ok(!nov.profitEstimated, 'a locked rate is not an estimate')
  eq(nov.filter, '2026-11', 'a click filters to the month')
  const older = rows[6]
  eq(older.filter, olderThan('2026-07'), 'Older filters to everything before the oldest shown month')
  eq(older.label, 'Older (before Jul 2026)', 'Older says what it covers')
  eq(older.amounts, { USD: 7, EUR: 3 }, 'Older keeps currencies apart')
  eq(rows[7].filter, NO_DATE, 'undated orders have their own row')
  eq(total.orders, rows.reduce((a, r) => a + r.orders, 0), 'the total row is the rows together')
  eq(total.amounts, { USD: 1768, GBP: 1933, EUR: 3 }, 'total per currency')
  ok(views.filter((v) => !v.sale.deleted).every((v) => rows.some((r) => monthMatches(v.sale.orderDate, r.filter))), 'every row filter finds its own sales')
  const few = monthDashboard([V({ orderDate: '2026-11-10' })])
  eq(few.rows.map((r) => r.key), ['2026-11'], 'no Older row when nothing is older')
  eq(monthDashboard([]).rows, [], 'nothing, no rows')
}

console.log(`salesmonths: ${n} checks passed`)
