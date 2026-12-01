'use client'

// "Lead quality" on /reports: the month's leads by the tier the sales people
// gave them, per agent and per site, and what became of each tier. Packaging
// admins only — /api/admin/tier-report refuses everyone else, and then this
// renders nothing. See lib/tierreport.ts.

import { useEffect, useState } from 'react'
import { Gauge, TriangleAlert } from 'lucide-react'
import { Card, Skeleton } from '@/app/leads/[id]/ui'
import type { TierReport, TierRow, TierKey, TierCell } from '@/lib/tierreport'

const KEYS: { k: TierKey; label: string }[] = [
  { k: 't1', label: 'Tier 1' }, { k: 't2', label: 'Tier 2' }, { k: 't3', label: 'Tier 3' }, { k: 'unmarked', label: 'Unmarked' },
]

function monthOptions(): { value: string; label: string }[] {
  // Karachi "now" is close enough for a month list; the server decides the range.
  const now = new Date(Date.now() + 5 * 3600_000)
  const out: { value: string; label: string }[] = []
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1))
    out.push({
      value: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
      label: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }),
    })
  }
  return out
}

// `monthOffset` follows the page's period (0 = this month, 1 = last month), so the
// card never shows December under a page that says "1-30 November".
export default function TierReportCard({ monthOffset = 0 }: { monthOffset?: number }) {
  const [months] = useState(monthOptions)
  const [month, setMonth] = useState(months[Math.min(monthOffset, months.length - 1)].value)
  const [data, setData] = useState<TierReport | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'hidden' | 'error'>('loading')

  useEffect(() => {
    let live = true
    fetch(`/api/admin/tier-report?month=${month}`)
      .then(async (r) => {
        if (!live) return
        if (r.status === 403 || r.status === 401) { setState('hidden'); return }
        if (!r.ok) { setState('error'); return }
        setData(await r.json()); setState('ok')
      })
      .catch(() => { if (live) setState('error') })
    return () => { live = false }
  }, [month])

  if (state === 'hidden') return null
  const loading = state === 'loading'

  return (
    <Card title="Lead quality" icon={Gauge}
      action={
        <select value={month} onChange={(e) => { setState('loading'); setMonth(e.target.value) }} aria-label="Month"
          className="text-[11px] border border-gray-300 rounded-md bg-white px-1.5 py-0.5 text-gray-700">
          {months.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
        </select>
      }>
      {state === 'error' && <p className="px-3 py-2 text-[11px] text-red-700">The quality report could not be built.</p>}
      {loading && <div className="p-3"><Skeleton className="h-24" /></div>}
      {state === 'ok' && data && (
        <div className="space-y-3 py-2">
          {data.capped && (
            <p className="mx-3 flex items-center gap-1.5 text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
              <TriangleAlert size={12} strokeWidth={2} aria-hidden />A row cap was hit — some figures may be undercounted.
            </p>
          )}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 px-3">
            <Stat label="Leads" value={data.totals.all} />
            {KEYS.map(({ k, label }) => (
              <Stat key={k} label={label} value={data.totals[k].leads}
                sub={data.totals[k].leads ? `${data.totals[k].won} won · ${data.totals[k].quoted} quoted` : undefined} />
            ))}
          </div>
          <TierTable title="Per agent (lead owner)" rows={data.agents} />
          <TierTable title="Per site" rows={data.sites} compact />
          <p className="px-3 text-[10px] text-gray-500">
            Leads that arrived in the month (Karachi time). Not counted: {data.excluded.notALead} marked “not a lead”,
            {' '}{data.excluded.duplicate} Duplicate and {data.excluded.manufacturer} Manufacturer.
            Quoted = Quote Sent, Follow-Up, Pending Design or On Hold; Lost includes No Response, Not Interested and Contact Not Successful; Open = New or Contacted.
          </p>
        </div>
      )}
    </Card>
  )
}

function Stat({ label, value, sub }: { label: string; value: number; sub?: string }) {
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-2.5 py-2">
      <p className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">{label}</p>
      <p className="text-lg font-bold text-gray-900 tabular-nums">{value.toLocaleString()}</p>
      {sub && <p className="text-[10px] text-gray-500">{sub}</p>}
    </div>
  )
}

function cellText(c: TierCell, compact?: boolean): string {
  if (!c.leads) return '—'
  return compact ? String(c.leads) : `${c.leads} · ${c.quoted}q ${c.won}w ${c.lost}l ${c.open}o`
}

function TierTable({ title, rows, compact }: { title: string; rows: TierRow[]; compact?: boolean }) {
  return (
    <div className="px-3">
      <p className="mb-1 text-[11px] font-semibold text-gray-700">{title}</p>
      <div className="overflow-x-auto rounded-lg border border-gray-200">
        <table className="w-full text-[11px]">
          <thead className="bg-gray-50 text-gray-500">
            <tr>
              <th className="px-2 py-1.5 text-left font-semibold">{compact ? 'Site' : 'Agent'}</th>
              <th className="px-2 py-1.5 text-right font-semibold">Leads</th>
              {KEYS.map(({ k, label }) => <th key={k} className="px-2 py-1.5 text-right font-semibold whitespace-nowrap">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={6} className="px-2 py-2 text-gray-500">No leads this month.</td></tr>}
            {rows.map((r) => (
              <tr key={r.key} className="border-t border-gray-100">
                <td className="px-2 py-1.5 text-gray-900 font-medium whitespace-nowrap">{r.label}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-gray-900">{r.total}</td>
                {KEYS.map(({ k }) => (
                  <td key={k} className="px-2 py-1.5 text-right tabular-nums text-gray-700 whitespace-nowrap"
                    title={r.tiers[k].leads ? `${r.tiers[k].leads} leads: ${r.tiers[k].quoted} quoted, ${r.tiers[k].won} won, ${r.tiers[k].lost} lost, ${r.tiers[k].open} open` : undefined}>
                    {cellText(r.tiers[k], compact)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!compact && <p className="mt-1 text-[10px] text-gray-500">Each cell: leads · q quoted, w won, l lost, o open.</p>}
    </div>
  )
}
