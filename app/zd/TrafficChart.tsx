'use client'

// Visitors and chats over time, on the home screen: by the hour, day, week or
// month. Selecting a column opens that period split by site, and a site opens
// its sources, pages, countries and devices. Both endpoints scope themselves
// to the signed-in member's sites:
//   /api/admin/analytics?range=…                      the series
//   /api/admin/analytics/breakdown?range=…&bucket=…   one period by site (&site=… for one site)

import { useEffect, useRef, useState } from 'react'
import { BTN_PLAIN, Drawer, Empty, Notice } from './ui'

type Range = 'hourly' | 'daily' | 'weekly' | 'monthly'
interface Point { label: string; visitors: number; unique: number; chats: number; picked?: number; notPicked?: number; chatLeads?: number; bots?: number; automated?: number }
interface BreakdownSite { siteId: string; name: string; visits: number; unique: number; chats: number; picked: number; notPicked: number }
interface Breakdown { label: string; sites: BreakdownSite[]; total: { visits: number; unique: number; chats: number; picked: number; notPicked: number } | null }
interface Count { key: string; label: string; visits: number; picked: number }
interface SiteDetail {
  chats: number
  detail: {
    visits: number; unique: number; picked: number; notPicked: number; newVisitors: number; returning: number; crawler: number
    countries: Count[]; sources: Count[]; landingPages: Count[]; pagesViewed: Count[]; devices: Count[]
  }
}

const RANGES: { key: Range; label: string; noun: string }[] = [
  { key: 'hourly', label: 'Hourly', noun: 'hour' },
  { key: 'daily', label: 'Daily', noun: 'day' },
  { key: 'weekly', label: 'Weekly', noun: 'week' },
  { key: 'monthly', label: 'Monthly', noun: 'month' },
]
const num = (v: number) => v.toLocaleString('en-US')
const VISIT = '#1f73b7'
const CHAT = '#ad5918'
const PICKED = '#038153'
const LEADS = '#6a27b8'

export default function TrafficChart({ canDrill }: { canDrill: boolean }) {
  const [range, setRange] = useState<Range>('daily')
  const [series, setSeries] = useState<{ range: Range; points: Point[]; unique: number } | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<{ bucket: number; label: string } | null>(null)
  // Answers already seen, so going back to a range shows it at once.
  const cache = useRef<Partial<Record<Range, { points: Point[]; unique: number }>>>({})

  useEffect(() => {
    let alive = true
    fetch(`/api/admin/analytics?range=${range}`).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => {
      if (!alive) return
      if (!d || !Array.isArray(d.points)) { setFailed(true); return }
      const entry = { points: d.points as Point[], unique: typeof d.totalUnique === 'number' ? d.totalUnique : 0 }
      cache.current[range] = entry
      setFailed(false)
      setSeries({ range, ...entry })
    })
    return () => { alive = false }
  }, [range])

  function choose(next: Range) {
    if (next === range) return
    const seen = cache.current[next]
    // A range never seen must not sit under the old range's columns while its
    // (slower) answer is on the way.
    setSeries(seen ? { range: next, ...seen } : null)
    setFailed(false)
    setRange(next)
  }

  const points = series && series.range === range ? series.points : null
  const max = Math.max(1, ...(points ?? []).map((p) => Math.max(p.visitors, p.chats)))
  const total = (points ?? []).reduce((t, p) => ({ visitors: t.visitors + p.visitors, chats: t.chats + p.chats, picked: t.picked + (p.picked ?? 0), chatLeads: t.chatLeads + (p.chatLeads ?? 0), bots: t.bots + (p.bots ?? 0), automated: t.automated + (p.automated ?? 0) }), { visitors: 0, chats: 0, picked: 0, chatLeads: 0, bots: 0, automated: 0 })
  const noun = RANGES.find((r) => r.key === range)?.noun ?? 'period'
  // Roughly eight labels under the columns, however many columns there are.
  const every = Math.max(1, Math.ceil((points?.length ?? 0) / 8))

  return (
    <section aria-label="Visitors and chats over time" className="rounded-xl border border-[#d8dcde] bg-white p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="text-[13px] font-semibold uppercase tracking-wide text-[#68737d]">Visitors and chats over time</h2>
        <div className="ml-auto flex gap-1 p-0.5 rounded-lg bg-[#f8f9f9]" role="tablist" aria-label="Period">
          {RANGES.map((r) => (
            <button key={r.key} type="button" role="tab" aria-selected={range === r.key} onClick={() => choose(r.key)}
              className={`h-7 px-2.5 rounded-md text-[12px] font-medium transition-colors ${range === r.key ? 'bg-white text-[#1f73b7] shadow-[0_0_0_1px_#d8dcde]' : 'text-[#68737d] hover:bg-[#e9ebed]'}`}>{r.label}</button>
          ))}
        </div>
      </div>

      {failed && !points ? (
        <div className="mt-4"><Notice text="These figures did not load. Pick the period again to retry." bad /></div>
      ) : !points ? (
        <p className="mt-4 h-[168px] flex items-center justify-center text-[13px] text-[#68737d]">Loading the {range} figures…</p>
      ) : points.length === 0 ? (
        <div className="mt-4"><Empty text="Nothing recorded for this period yet." /></div>
      ) : (
        <>
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[13px]">
            <div className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: VISIT }} aria-hidden /><dt className="text-[#68737d]">Visits</dt><dd className="font-semibold tabular-nums">{num(total.visitors)}</dd></div>
            <div className="flex items-center gap-1.5"><dt className="text-[#68737d]">People</dt><dd className="font-semibold tabular-nums">{num(series?.unique ?? 0)}</dd></div>
            <div className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: CHAT }} aria-hidden /><dt className="text-[#68737d]">Chats</dt><dd className="font-semibold tabular-nums">{num(total.chats)}</dd></div>
            <div className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: PICKED }} aria-hidden /><dt className="text-[#68737d]">Picked up by an agent</dt><dd className="font-semibold tabular-nums">{num(total.picked)}</dd></div>
            <div className="flex items-center gap-1.5" title="New chats in which the visitor left their contact details"><span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: LEADS }} aria-hidden /><dt className="text-[#68737d]">Chat leads</dt><dd className="font-semibold tabular-nums">{num(total.chatLeads)}</dd></div>
            <div className="ml-auto text-[12px] text-[#87929d]" title="Visits and People count real people only. Crawlers (Meta, Google, Bing, Amazon, Ahrefs, headless browsers, scripts) and clearly automated visits are left out.">Real people only · left out: {num(total.bots)} crawlers, {num(total.automated)} automated</div>
          </dl>
          <div className="mt-3 flex items-stretch gap-[3px] h-[140px]">
            {points.map((p, i) => {
              const tip = `${p.label}: ${num(p.visitors)} visit${p.visitors === 1 ? '' : 's'} (${num(p.unique)} people), ${num(p.chats)} chat${p.chats === 1 ? '' : 's'}${p.picked !== undefined ? `, ${num(p.picked)} picked up, ${num(p.notPicked ?? 0)} not` : ''}, ${num(p.chatLeads ?? 0)} chat lead${p.chatLeads === 1 ? '' : 's'}; left out ${num(p.bots ?? 0)} crawlers, ${num(p.automated ?? 0)} automated`
              return (
                <button key={i} type="button" onClick={() => setPicked({ bucket: i, label: p.label })} title={`${tip}. Select for the split by site.`} aria-label={`${tip}. Show the split by site.`}
                  className="group flex-1 min-w-0 flex items-end justify-center gap-px rounded-sm hover:bg-[#edf7ff] outline-none focus-visible:bg-[#edf7ff]">
                  <span className="w-1/2 max-w-[14px] rounded-t-sm relative" style={{ height: `${p.visitors ? Math.max(3, (p.visitors / max) * 100) : 0}%`, backgroundColor: VISIT }}>
                    {!!p.picked && <span className="absolute inset-x-0 bottom-0 rounded-t-sm" style={{ height: `${Math.min(100, (p.picked / Math.max(1, p.visitors)) * 100)}%`, backgroundColor: PICKED }} />}
                  </span>
                  <span className="w-1/3 max-w-[9px] rounded-t-sm relative" style={{ height: `${p.chats ? Math.max(3, (p.chats / max) * 100) : 0}%`, backgroundColor: CHAT }}>
                    {!!p.chatLeads && <span className="absolute inset-x-0 bottom-0 rounded-t-sm" style={{ height: `${Math.min(100, (p.chatLeads / Math.max(1, p.chats)) * 100)}%`, backgroundColor: LEADS }} />}
                  </span>
                </button>
              )
            })}
          </div>
          <div className="mt-1 flex gap-[3px] text-[10px] text-[#87929d]" aria-hidden>
            {points.map((p, i) => <span key={i} className="flex-1 min-w-0 text-center whitespace-nowrap overflow-visible">{i % every === 0 ? p.label : ''}</span>)}
          </div>
          <p className="mt-2 text-[12px] text-[#68737d]">Select a column to see that {noun} split by website.</p>
        </>
      )}
      {picked && <BreakdownDrawer range={range} bucket={picked.bucket} label={picked.label} canDrill={canDrill} onClose={() => setPicked(null)} />}
    </section>
  )
}

function useGet<T>(url: string | null): { data: T | null; state: 'idle' | 'loading' | 'ok' | 'failed'; error: string } {
  const [got, setGot] = useState<{ url: string; data: T | null; error: string } | null>(null)
  useEffect(() => {
    if (!url) return
    let alive = true
    fetch(url).then(async (r) => {
      const body = await r.json().catch(() => null)
      if (!alive) return
      if (!r.ok || !body) setGot({ url, data: null, error: (body && typeof body.error === 'string' && body.error) || 'That could not be loaded. Try again.' })
      else setGot({ url, data: body as T, error: '' })
    }).catch(() => { if (alive) setGot({ url, data: null, error: 'That could not be loaded. Check your connection and try again.' }) })
    return () => { alive = false }
  }, [url])
  if (!url) return { data: null, state: 'idle', error: '' }
  if (!got || got.url !== url) return { data: null, state: 'loading', error: '' }
  return { data: got.data, state: got.data ? 'ok' : 'failed', error: got.error }
}

function BreakdownDrawer({ range, bucket, label, canDrill, onClose }: { range: Range; bucket: number; label: string; canDrill: boolean; onClose: () => void }) {
  const [site, setSite] = useState<{ id: string; name: string } | null>(null)
  const base = `/api/admin/analytics/breakdown?range=${range}&bucket=${bucket}`
  const sites = useGet<Breakdown>(base)
  const detail = useGet<SiteDetail>(site ? `${base}&site=${encodeURIComponent(site.id)}` : null)
  const d = detail.data?.detail
  const when = sites.data?.label || label
  const th = 'px-3 py-2 text-[11px] font-semibold uppercase tracking-wide text-[#68737d] whitespace-nowrap'
  const td = 'px-3 py-2 text-[#49545c]'
  return (
    <Drawer title={site ? `${site.name} · ${when}` : `Visitors by website · ${when}`} onClose={onClose} width={520}>
      {site ? (
        <>
          <button type="button" className={BTN_PLAIN} onClick={() => setSite(null)}>Back to all websites</button>
          {detail.state === 'loading' && <p className="mt-4 text-[13px] text-[#68737d]">Loading…</p>}
          {detail.state === 'failed' && <div className="mt-4"><Notice bad text={detail.error} /></div>}
          {d && (
            <>
              <dl className="mt-4 grid grid-cols-3 gap-3 text-[13px]">
                {([['Visits', d.visits], ['People', d.unique], ['Chats', detail.data?.chats ?? 0], ['Picked up', d.picked], ['Not picked up', d.notPicked], ['New / returning', `${num(d.newVisitors)} / ${num(d.returning)}`]] as [string, number | string][]).map(([k, v]) => (
                  <div key={k}><dt className="text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">{k}</dt><dd className="text-[16px] font-semibold tabular-nums text-[#2f3941]">{typeof v === 'number' ? num(v) : v}</dd></div>
                ))}
              </dl>
              {d.crawler > 0 && <p className="mt-2 text-[12px] text-[#68737d]">{num(d.crawler)} of these visits came from search-engine crawlers.</p>}
              {d.visits === 0 && <div className="mt-4"><Empty text="This website had no visits in this period." /></div>}
              <CountList title="Countries" rows={d.countries} />
              <CountList title="Sources" rows={d.sources} />
              <CountList title="Landing pages" rows={d.landingPages} />
              <CountList title="Pages viewed" rows={d.pagesViewed} />
              <CountList title="Devices" rows={d.devices} />
            </>
          )}
        </>
      ) : (
        <>
          {sites.state === 'loading' && <p className="text-[13px] text-[#68737d]">Loading…</p>}
          {sites.state === 'failed' && <Notice bad text={sites.error} />}
          {sites.data && (sites.data.sites.length === 0 ? <Empty text="No website recorded a visit or a chat in this period." /> : (
            <div className="rounded-lg border border-[#d8dcde] overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="bg-[#f8f9f9] text-left">{['Website', 'Visits', 'People', 'Chats', 'Picked up', 'Not picked up'].map((h, i) => <th key={h} scope="col" className={`${th} ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
                <tbody>
                  {sites.data.sites.map((s) => (
                    <tr key={s.siteId} className="border-t border-[#e9ebed]">
                      <td className={`${td} max-w-[180px] truncate`}>
                        {canDrill
                          ? <button type="button" className="font-medium text-[#1f73b7] hover:underline outline-none focus-visible:underline" onClick={() => setSite({ id: s.siteId, name: s.name })} aria-label={`${s.name}: show countries, sources and pages`}>{s.name}</button>
                          : <span className="font-medium text-[#2f3941]">{s.name}</span>}
                      </td>
                      {[s.visits, s.unique, s.chats, s.picked, s.notPicked].map((v, i) => <td key={i} className={`${td} text-right tabular-nums`}>{num(v)}</td>)}
                    </tr>
                  ))}
                </tbody>
                {sites.data.total && (
                  <tfoot><tr className="border-t border-[#d8dcde] bg-[#f8f9f9] font-semibold text-[#2f3941]">
                    <td className="px-3 py-2">All websites</td>
                    {[sites.data.total.visits, sites.data.total.unique, sites.data.total.chats, sites.data.total.picked, sites.data.total.notPicked].map((v, i) => <td key={i} className="px-3 py-2 text-right tabular-nums">{num(v)}</td>)}
                  </tr></tfoot>
                )}
              </table>
            </div>
          ))}
          {sites.data && sites.data.sites.length > 0 && (
            <p className="mt-2 text-[12px] text-[#68737d]">A person who visited two websites counts once in the total and once on each website, so People does not add up.{canDrill ? ' Select a website for its countries, sources and pages.' : ''}</p>
          )}
        </>
      )}
    </Drawer>
  )
}

function CountList({ title, rows }: { title: string; rows: Count[] }) {
  const max = Math.max(1, ...rows.map((r) => r.visits))
  return (
    <div className="mt-4">
      <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">{title}</h3>
      {rows.length === 0 ? <p className="text-[13px] text-[#68737d]">Nothing recorded.</p> : (
        <ul className="rounded-lg border border-[#d8dcde] divide-y divide-[#e9ebed]">
          {rows.map((r) => (
            <li key={r.key} className="px-3 py-1.5">
              <div className="flex items-baseline justify-between gap-2 text-[13px]">
                <span className="min-w-0 truncate text-[#2f3941]" title={r.label}>{r.label}</span>
                <span className="shrink-0 tabular-nums font-semibold text-[#2f3941]">{num(r.visits)}{r.picked > 0 && <span className="ml-1.5 font-normal text-[#038153]">{num(r.picked)} picked up</span>}</span>
              </div>
              <span className="mt-1 block h-1 rounded-full bg-[#e9ebed]" aria-hidden><span className="block h-1 rounded-full bg-[#1f73b7]" style={{ width: `${(r.visits / max) * 100}%` }} /></span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
