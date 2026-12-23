// The Costing sheet (lib/costingsheet.ts): months, filters, chips, progress,
// the one-field quick entry, and that a costing item never carries sale money.
import assert from 'node:assert/strict'
import {
  sheetMonthOf, sheetMonthLabel, shortDay, NO_MONTH, matchesMonth, matchesStatus, matchesSearch, sheetRows,
  monthTabs, openingMonth, sheetCounts, progressLine, parseRupees, quickState, quickCostLines, quickDirty, nextRowId, specLine,
  keepOnPage, shipOpen, QUICK_LABEL, type SheetFilters,
} from '../lib/costingsheet.ts'
import { costingItem, costingBucket, cleanCostLines, type CostingItem } from '../lib/costing.ts'
import { figures, type Sale } from '../lib/salescore.ts'

let n = 0
const ok = (cond: unknown, what: string) => { assert.ok(cond, what); n++ }
const eq = <T,>(a: T, b: T, what: string) => { assert.deepEqual(a, b, what); n++ }

let seq = 0
function item(o: Partial<CostingItem> = {}): CostingItem {
  seq++
  return {
    id: `i${String(seq).padStart(3, '0')}`, bucket: 'needs', reference: `PB-${seq}`, customer: 'TEST - ignore', company: 'Acme', country: 'US',
    orderDate: '2026-11-10', product: 'Mailer boxes', size: '10x8x4', material: 'Kraft', printing: 'CMYK', quantity: '500',
    production: null, tracking: '', shippedAt: '', paypalTxns: 0, salesPerson: 'a@example.com', leadId: null, costs: [], editable: true,
    siteId: 'site-a', updatedAt: '', updatedBy: '', ...o,
  }
}
const F = (o: Partial<SheetFilters> = {}): SheetFilters => ({ month: '', site: '', status: 'all', q: '', ...o })
const cost = (amount: number, note = '', label = 'Production', id = 'c1') => ({ id, label, amount, note })

// ── months ───────────────────────────────────────────────────────────────────
eq(sheetMonthOf('2026-11-30'), '2026-11', 'month of a date')
eq(sheetMonthOf('30 Nov'), '', 'a malformed date has no month')
eq(sheetMonthLabel('2026-11'), 'Nov 2026', 'label')
eq(sheetMonthLabel(NO_MONTH), 'No order date', 'no-date label')
eq(shortDay('2026-11-03'), '3 Nov', 'short day')
eq(shortDay(''), '—', 'no day')

// ── filters ──────────────────────────────────────────────────────────────────
{
  const a = item({ orderDate: '2026-11-10' }), b = item({ orderDate: '' })
  ok(matchesMonth(a, '') && matchesMonth(a, '2026-11') && !matchesMonth(a, '2026-12'), 'month filter')
  ok(matchesMonth(b, NO_MONTH) && !matchesMonth(a, NO_MONTH) && !matchesMonth(b, '2026-11'), 'no order date')
  ok(matchesStatus(item({ bucket: 'needs' }), 'needs') && matchesStatus(item({ bucket: 'unpaid' }), 'needs'), 'an unpaid order with no cost still needs a cost')
  ok(!matchesStatus(item({ bucket: 'done' }), 'needs') && matchesStatus(item({ bucket: 'done' }), 'costed') && matchesStatus(item({ bucket: 'done' }), 'all'), 'costed')
  ok(shipOpen(item({ production: 'shipped' })) && shipOpen(item({ production: null })) && !shipOpen(item({ production: 'delivered' })), 'shipping list: every order not delivered yet, as before')
  ok(matchesStatus(item(), 'ship') && !matchesStatus(item({ production: 'delivered' }), 'ship'), 'status ship')
  const s = item({ customer: 'Test Person', company: 'Example MEDICAL', reference: 'PB-2288 (CH-955)', product: 'Rigid box', tracking: '1Z999' })
  ok(['test p', 'EXAMPLE', 'ch-955', 'rigid', '1z999', '  kraft '].every((q) => matchesSearch(s, q)), 'search: customer, company, order ref, product, specs, tracking')
  ok(!matchesSearch(s, 'gable') && matchesSearch(s, ''), 'search miss / empty')
}

// ── rows: order, month, status, and a saved row keeps its place ──────────────
{
  const a = item({ orderDate: '2026-11-10', reference: 'PB-10' }), b = item({ orderDate: '2026-11-28', reference: 'PB-9' })
  const c = item({ orderDate: '2026-11-28', reference: 'PB-2' }), d = item({ orderDate: '2026-12-02', siteId: 'site-c' })
  const e = item({ orderDate: '2026-11-15', bucket: 'done', costs: [cost(5000)] }), g = item({ orderDate: '2026-11-16', siteId: 'site-b' })
  const all = [a, b, c, d, e, g]
  eq(sheetRows(all, F({ month: '2026-11' })).map((x) => x.id), [c, b, g, e, a].map((x) => x.id), 'newest first; same day by order ref (PB-2 before PB-9)')
  eq(sheetRows(all, F({ month: '2026-11', status: 'needs' })).map((x) => x.id), [c, b, g, a].map((x) => x.id), 'Needs a cost leaves the costed one out')
  eq(sheetRows(all, F({ month: '2026-11', status: 'needs' }), new Set([e.id])).map((x) => x.id), [c, b, g, e, a].map((x) => x.id), 'a row saved in this view stays in its place')
  eq(sheetRows(all, F({ month: '2026-12', status: 'needs' }), new Set([e.id])).map((x) => x.id), [d.id], 'a pinned row never crosses the month filter')
  eq(sheetRows(all, F({ site: 'site-b' })).map((x) => x.id), [g.id], 'website filter')
  eq(sheetRows(all, F({ q: 'pb-2' })).map((x) => x.id), [c.id], 'search narrows the rows')

  // month tabs and where the page opens
  const tabs = monthTabs(all, F())
  eq(tabs.map((t) => [t.key, t.total, t.costed]), [['2026-12', 1, 0], ['2026-11', 5, 1]], 'tabs newest first with total and costed')
  eq(monthTabs(all, F({ site: 'site-a' })).map((t) => [t.key, t.total]), [['2026-11', 4]], 'tabs follow the website')
  eq(monthTabs([...all, item({ orderDate: '' })], F()).map((t) => t.key), ['2026-12', '2026-11', NO_MONTH], 'no order date last')
  eq(openingMonth(tabs), '2026-12', 'opens on the newest month that still needs costs')
  eq(openingMonth([{ key: '2026-12', label: '', total: 2, costed: 2 }, { key: '2026-11', label: '', total: 5, costed: 1 }]), '2026-11', 'a finished month is skipped')
  eq(openingMonth([{ key: '2026-12', label: '', total: 2, costed: 2 }]), '', 'nothing left: all months')
  eq(openingMonth(monthTabs(all, F({ site: 'site-a' }))), '2026-11', 'opens on November when December has none for that website')

  // chips and progress
  eq(sheetCounts(all, F({ month: '2026-11' })), { needs: 4, costed: 1, all: 5, ship: 5 }, 'chips for the month')
  eq(sheetCounts(all, F({ month: '2026-11', status: 'costed' })), sheetCounts(all, F({ month: '2026-11', status: 'needs' })), 'chips do not depend on the Status view')
  eq(sheetCounts([...all, item({ production: 'delivered' })], F()).ship, 6, 'shipping chip leaves delivered orders out')
  eq(progressLine({ costed: 12, all: 57 }, { month: '2026-11' }), 'Nov 2026: 12 of 57 costed', 'the progress line')
  eq(progressLine({ costed: 0, all: 153 }, { month: '' }), 'All months: 0 of 153 costed', 'no filters')
  eq(progressLine({ costed: 1, all: 2 }, { month: '2026-12' }, 'example.com'), 'Dec 2026 · example.com: 1 of 2 costed', 'with a website')
  eq(nextRowId([a, b, c], a.id), b.id, 'Enter moves one row down')
  eq(nextRowId([a, b, c], c.id), null, 'nothing after the last row')
  eq(specLine(a), '10x8x4 · Kraft · CMYK · qty 500', 'specs in one line')
  eq(specLine(item({ size: '', material: ' ', printing: '', quantity: '' })), '', 'no specs')
}

// ── quick entry ──────────────────────────────────────────────────────────────
eq([parseRupees('45000'), parseRupees('45,000'), parseRupees('Rs 45,000.50'), parseRupees(' PKR 1 200 '), parseRupees('')], [45000, 45000, 45000.5, 1200, 0], 'amounts as typed')
eq([parseRupees('45k'), parseRupees('-5'), parseRupees('12.345'), parseRupees('abc'), parseRupees('999999999')], [null, null, null, null, null], 'anything unclear is refused, never guessed')
eq(quickState([]), { amount: '', note: '', lines: 0, total: 0 }, 'no cost yet')
eq(quickState([cost(45000, 'ABC Printers')]), { amount: '45000', note: 'ABC Printers', lines: 1, total: 45000 }, 'one line shows in the row')
eq(quickState([cost(30000), cost(1500.5, 'x', 'Die / plate', 'c2')]), { amount: '31500.5', note: '', lines: 2, total: 31500.5 }, 'several lines: the total')
eq(quickCostLines([], '45,000', '  ABC   Printers bill 12 '), { costs: [{ id: '', label: QUICK_LABEL, amount: 45000, note: 'ABC Printers bill 12' }] }, 'a first cost is one Production line')
eq(quickCostLines([cost(45000, 'old', 'Printing & material', 'cost_x')], '47000', 'new'), { costs: [{ id: 'cost_x', label: 'Printing & material', amount: 47000, note: 'new' }] }, 'an edit keeps the line id and label')
eq(quickCostLines([cost(45000)], '', ''), { costs: [] }, 'clearing the amount removes the cost')
ok('error' in quickCostLines([], '', 'vendor only'), 'a note alone is not saved')
ok('error' in quickCostLines([], '45k', ''), 'an unclear amount is not saved')
ok('error' in quickCostLines([cost(1), cost(2, '', 'Inserts', 'c2')], '5', ''), 'several lines are the breakdown’s to edit')
ok(!quickDirty([], '', '') && quickDirty([], '500', '') && quickDirty([], '', 'x') && quickDirty([], 'abc', ''), 'dirty from empty')
ok(!quickDirty([cost(45000, 'n')], '45,000', ' n ') && quickDirty([cost(45000, 'n')], '45001', 'n') && quickDirty([cost(45000, 'n')], '45000', 'm') && quickDirty([cost(45000, 'n')], '', 'n'), 'dirty against a saved line')
ok(!quickDirty([cost(1), cost(2, '', 'Inserts', 'c2')], '9', 'z'), 'a breakdown row is never quick-dirty')
{
  // What the quick entry sends is what the API cleans into the sale's costs array.
  const sent = (quickCostLines([], '45,000', 'ABC') as { costs: unknown[] }).costs
  const stored = cleanCostLines(sent)
  eq(stored.map((c) => [c.label, c.amount, c.currency, c.rate, c.note]), [['Production', 45000, 'PKR', null, 'ABC']], 'stored as a normal PKR cost line')
  ok(stored[0].id.startsWith('cost_'), 'a new line gets an id')
}

// ── costed orders stay on the page ───────────────────────────────────────────
ok(keepOnPage('done', '2026-11-01', '2026-12-22'), 'an older order costed later stays (it left after 45 days before)')
ok(keepOnPage('needs', '2020-01-01', '2026-12-22') && keepOnPage('unpaid', '', '2026-12-22'), 'an order without a cost always stays')
ok(!keepOnPage('done', '2025-01-01', '2026-12-22') && keepOnPage('done', '', '2026-12-22'), 'old costed orders leave; undated ones stay')

// ── privacy: a costing item never carries the sale's money ───────────────────
{
  const sale = {
    id: 's1', stream: 'pk_direct', workspace: 'packaging', reference: 'PB-1', customer: 'TEST - ignore', company: '', email: 'secret@example.com', phone: '+1 555 0100',
    country: 'US', orderDate: '2026-11-10', product: 'Boxes', size: '', material: '', printing: '', quantity: '500', currency: 'GBP', orderAmount: 98765.43, rate: 351.77,
    agreedProfit: null, payments: [{ id: 'p1', date: '2026-11-11', amount: 98765.43, fee: 123.45, method: 'paypal', rate: 351.77, note: 'paid 98765.43' }],
    costs: [{ id: 'c1', label: 'Production', amount: 45000, currency: 'PKR', rate: null, note: 'ABC' }], statusOverride: null, production: null,
    salesPerson: 'a@example.com', source: '', counterparty: '', leadId: 'quote-1', notes: 'sold for 98765.43 GBP', createdAt: '', createdBy: '', updatedAt: '', updatedBy: '',
  } as unknown as Sale
  const fig = figures(sale, { GBP: 351.77, USD: 280, PKR: 1 })
  const it = costingItem(sale, costingBucket(sale, fig)!, 'site-a')
  const json = JSON.stringify(it)
  const keys = new Set<string>()
  const walk = (v: unknown) => { if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { keys.add(k); walk(x) } }
  walk(it)
  for (const k of ['orderAmount', 'payments', 'currency', 'rate', 'agreedProfit', 'profit', 'profitPkr', 'received', 'outstanding', 'fees', 'net', 'revenuePkr', 'notes', 'email', 'phone']) ok(!keys.has(k), `no "${k}" on a costing item`)
  ok(!/98765|351\.77|123\.45|GBP|secret@|555 0100/.test(json), 'no sale amount, rate, fee, currency, address or number anywhere in it')
  eq(it.costs, [{ id: 'c1', label: 'Production', amount: 45000, note: 'ABC' }], 'only the rupee cost lines')
  eq(it.siteId, 'site-a', 'the website id rides along')
}

console.log(`costingsheet: ${n} checks passed`)
