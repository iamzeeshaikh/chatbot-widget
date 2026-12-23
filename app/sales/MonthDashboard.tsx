'use client'

// The month dashboard on /sales. One row per order month: orders, order value
// and money received per currency (never added across currencies), how many
// open orders have a cost, and the profit of the ones whose profit is known.
// A click on a row sets the page's Month filter; the dashboard follows every
// other filter. Every figure comes from lib/salesmonths.ts. The same table on
// the ZeeOps /sales page and on ZeeDesk's Sales screen (`desk`, its own frame).

import { CalendarDays } from 'lucide-react'
import { money } from '@/lib/salescore'
import { bareAmount, currenciesIn, type MoneyBy, type MonthRow } from '@/lib/salesmonths'
import { Card } from '@/app/leads/[id]/ui'

function Amounts({ by }: { by: MoneyBy }) {
  const cs = currenciesIn(by)
  if (cs.length === 0) return <span className="text-gray-400">—</span>
  return (
    <>
      {cs.map((c) => (
        <span key={c} className="block leading-tight whitespace-nowrap">
          <i className="not-italic mr-1 text-[10px] text-gray-500">{c}</i>{bareAmount(by[c] ?? 0, c)}
        </span>
      ))}
    </>
  )
}

function Cells({ r }: { r: MonthRow }) {
  return (
    <>
      <td className="px-3 py-2 text-right tabular-nums align-top">
        {r.orders}
        {r.closed > 0 && <span className="block text-[10px] font-normal text-gray-500">{r.closed} refunded or cancelled</span>}
      </td>
      <td className="px-3 py-2 text-right tabular-nums align-top"><Amounts by={r.amounts} /></td>
      <td className="px-3 py-2 text-right tabular-nums align-top"><Amounts by={r.received} /></td>
      <td className="px-3 py-2 text-right tabular-nums align-top">{r.costable ? `${r.costed} of ${r.costable}` : '—'}</td>
      <td className="px-3 py-2 text-right tabular-nums align-top">
        {r.profitSales > 0 ? (
          <>
            <span className={r.profitPkr < 0 ? 'text-red-700' : ''}>{money(Math.round(r.profitPkr), 'PKR')}</span>
            {r.profitEstimated && <span className="text-[10px] text-amber-700"> est.</span>}
            <span className="block text-[10px] font-normal text-gray-500">on {r.profitSales} order{r.profitSales === 1 ? '' : 's'}</span>
          </>
        ) : <span className="text-gray-400 font-normal">no cost entered yet</span>}
      </td>
    </>
  )
}

export function MonthDashboard({ rows, total, month, onPick, narrowedBy, desk = false }: {
  rows: MonthRow[]
  total: MonthRow
  /** The Month filter as it stands; the matching row is marked. */
  month: string
  onPick: (filter: string) => void
  /** Plain words for the other filters in force ('' = none): the dashboard follows them. */
  narrowedBy: string
  /** ZeeDesk's Sales screen: its own plain frame instead of the dashboard card. */
  desk?: boolean
}) {
  const body = <Body rows={rows} total={total} month={month} onPick={onPick} narrowedBy={narrowedBy} />
  if (desk) {
    return (
      <section className="rounded-lg border border-[#d8dcde] bg-white overflow-hidden" aria-label="Sales by month">
        <header className="flex flex-wrap items-baseline gap-2 px-3 py-2 border-b border-[#e9ebed]">
          <h2 className="text-[14px] font-semibold text-[#2f3941]">Sales by month</h2>
          <span className="ml-auto text-[12px] text-[#68737d]">Click a month to see only that month</span>
        </header>
        {body}
      </section>
    )
  }
  return (
    <Card title="Sales by month" icon={CalendarDays} className="mb-4"
      action={<span className="text-[11px] text-gray-500">Click a month to see only that month</span>}>
      {body}
    </Card>
  )
}

function Body({ rows, total, month, onPick, narrowedBy }: {
  rows: MonthRow[]; total: MonthRow; month: string; onPick: (filter: string) => void; narrowedBy: string
}) {
  return (
    <>
      <p className="px-3 pt-2 text-[11px] text-gray-500">
        By order date. Each currency is its own figure; nothing is added across currencies. Profit is in rupees, over the orders that have a cost.
        {narrowedBy && <> Showing only: {narrowedBy}.</>}
      </p>
      {rows.length === 0 ? (
        <p className="px-3 py-4 text-xs text-gray-500">No orders match.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[10px] uppercase tracking-wider text-gray-500 border-b border-gray-200">
                <th className="px-3 py-2 font-semibold">Order month</th>
                <th className="px-3 py-2 font-semibold text-right">Orders</th>
                <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Order value</th>
                <th className="px-3 py-2 font-semibold text-right">Received</th>
                <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Cost entered</th>
                <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Profit (PKR)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const on = !!month && month === r.filter
                return (
                  <tr key={r.key} onClick={() => onPick(on ? '' : r.filter)}
                    className={`border-b border-gray-100 cursor-pointer ${on ? 'bg-blue-50' : 'hover:bg-gray-50'}`}>
                    <td className="px-3 py-2 align-top min-w-[9rem]">
                      <button type="button" aria-pressed={on}
                        onClick={(e) => { e.stopPropagation(); onPick(on ? '' : r.filter) }}
                        className={`font-semibold text-left hover:underline ${on ? 'text-blue-800' : 'text-gray-900'}`}>{r.label}</button>
                      {on && <span className="block text-[10px] text-blue-700">shown below · click to clear</span>}
                    </td>
                    <Cells r={r} />
                  </tr>
                )
              })}
              <tr className="font-bold text-gray-900">
                <td className="px-3 py-2 align-top">{total.label}</td>
                <Cells r={total} />
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
