'use client'

// ZeeDesk's home screen: every website the team answers for on one page, with
// what is happening on each (owner, 25 Nov: "dashboard to hona chahie"). The
// numbers come from the same workspace-scoped endpoints the other screens use:
// /api/admin/sites, /api/admin/visitors-history (7 days, crawlers left out), /api/visitor/active
// and /api/admin/leads-list. Nothing here decides whose data is shown.

import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowUpRight, Eye, MessageSquare, Contact, Radio, ChevronLeft, ChevronRight } from 'lucide-react'
import { SITE_DOMAINS } from '@/lib/sitedomains'
import { timeAgo, pktDayKey, pktDayKeyOffset } from '@/lib/datetime'
import { hasFeature } from '@/lib/workspaces'
import { PageHead, Chip, Empty, type ZdScreenProps } from '../ui'
import TrafficChart from '../TrafficChart'
import LeadsList, { type LeadsPreset } from '../LeadsList'
import AskBox from '../AskBox'
import { shiftDay, shiftMonth, periodRange, inPeriod, periodLabel, type PeriodView } from '@/lib/periodview'

interface Site { site_id: string; name: string; primary_color: string | null }
interface Visit { session_id: string; site_id: string; created_at: string; last_seen: string; has_chat?: boolean }
interface Live { session_id: string; site_id: string }
interface Lead { id: string; site_id: string; name: string | null; email: string | null; phone: string | null; product?: string | null; message: string | null; created_at: string; session_id?: string | null; notALead?: boolean }
export interface WaitingChat { session_id: string; site_id: string; site_name: string; preview: string; last_at: string; name: string }

const DAY = 86_400_000

export default function Dashboard({ me, openLead, openChat, waiting, goTo, openLeads }: ZdScreenProps & {
  waiting: WaitingChat[]
  /** Open another section of the shell. */
  goTo: (section: 'chats' | 'visitors' | 'leads') => void
  /** Open the Leads screen already filtered (a day range and/or one website). */
  openLeads: (preset: LeadsPreset) => void
}) {
  const [sites, setSites] = useState<Site[] | null>(null)
  // null until the first answer: a card must not say "No visits" while loading.
  const [visits, setVisits] = useState<Visit[] | null>(null)
  const [live, setLive] = useState<Live[]>([])
  const [leads, setLeads] = useState<Lead[]>([])
  // The clock the 'today' and '7 days' figures are measured against; moved on
  // with each refresh, never read during render.
  const [now, setNow] = useState(0)
  // The leads table at the foot of this page. A count or a website selected
  // above filters it in place and brings it into view, the way the tiles and
  // site cards of the other dashboard do; the Leads screen is one link away.
  const [table, setTable] = useState<{ n: number; preset: LeadsPreset }>({ n: 0, preset: {} })
  const tableRef = useRef<HTMLDivElement>(null)
  // The website cards' lead count: All time / Monthly / Daily (18 Dec 2026).
  // Clicking a card's count opens the table below on that site AND period.
  const [period, setPeriod] = useState<{ view: PeriodView; key: string }>({ view: 'all', key: '' })
  const showLeads = (preset: LeadsPreset) => {
    setTable((t) => ({ n: t.n + 1, preset }))
    setTimeout(() => tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 0)
  }

  useEffect(() => {
    const get = (u: string) => fetch(u).then((r) => (r.ok ? r.json() : null)).catch(() => null)
    get('/api/admin/sites').then((d) => setSites(d?.sites ?? []))
    get('/api/admin/leads-list').then((d) => setLeads((d?.leads ?? []).filter((l: Lead) => !l.notALead)))
    const load = () => {
      get('/api/admin/visitors-history').then((d) => { setNow(Date.now()); if (d) setVisits((d.visitors ?? []).filter((x: { is_bot?: boolean; automated_reason?: string | null }) => !x.is_bot && !x.automated_reason)) })
      get('/api/visitor/active').then((d) => { if (d) setLive(d.visitors ?? []) })
    }
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 30_000)
    return () => clearInterval(t)
  }, [])

  // Days are Karachi calendar days, the same days every date on screen is shown in.
  const days = useMemo(() => (now ? Array.from({ length: 7 }, (_, i) => pktDayKeyOffset(-(6 - i), new Date(now))) : []), [now])

  const rows = useMemo(() => {
    const mine = new Set(me.sites)
    return (sites ?? []).filter((s) => mine.size === 0 || mine.has(s.site_id)).map((s) => {
      const v = (visits ?? []).filter((x) => x.site_id === s.site_id)
      const perDay = days.map((d) => v.filter((x) => pktDayKey(x.created_at) === d).length)
      const last = v.reduce((m, x) => Math.max(m, new Date(x.last_seen || x.created_at).getTime() || 0), 0)
      const l = leads.filter((x) => x.site_id === s.site_id)
      return {
        site: s,
        domain: SITE_DOMAINS[s.site_id] ?? '',
        visitors7: v.length,
        today: perDay[6] ?? 0,
        perDay: perDay.length ? perDay : [0, 0, 0, 0, 0, 0, 0],
        chats7: v.filter((x) => x.has_chat).length,
        live: live.filter((x) => x.site_id === s.site_id).length,
        leads7: l.filter((x) => now > 0 && now - new Date(x.created_at).getTime() < 7 * DAY).length,
        leadsToday: l.filter((x) => !!days[6] && pktDayKey(x.created_at) === days[6]).length,
        leadsAll: l.length,
        leadsPeriod: l.filter((x) => inPeriod(pktDayKey(x.created_at), period.view, period.key)).length,
        last,
      }
    }).sort((a, b) => b.live - a.live || b.visitors7 - a.visitors7)
  }, [sites, visits, live, leads, days, me.sites, now, period])

  const today = days[6] ?? ''
  // Monday of this week, the same start the Leads screen's "This week" uses.
  const weekStart = useMemo(() => {
    if (!today) return ''
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay()
    return pktDayKeyOffset(-(dow === 0 ? 6 : dow - 1), new Date(now))
  }, [today, now])
  const leadDays = useMemo(() => leads.map((l) => pktDayKey(l.created_at)), [leads])
  const total = {
    live: live.length,
    visitors7: (visits ?? []).length,
    today: (visits ?? []).filter((x) => pktDayKey(x.created_at) === today).length,
    leadsToday: today ? leadDays.filter((d) => d === today).length : 0,
    leadsWeek: weekStart ? leadDays.filter((d) => d >= weekStart).length : 0,
  }
  const leadsPerDay = days.map((d) => leadDays.filter((x) => x === d).length)
  const leadsMax = Math.max(1, ...leadsPerDay)

  return (
    <main className="flex-1 min-w-0 overflow-y-auto bg-[#f8f9f9]">
      <PageHead title="Dashboard" sub={`${rows.length} websites · visitors over the last 7 days`} />
      <div className="px-6 pb-10 space-y-6">
        {hasFeature(me.workspace as Parameters<typeof hasFeature>[0], 'askops') && <AskBox openLead={openLead} />}
        {/* Every tile opens what it counts. */}
        <section className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3" aria-label="Totals">
          <Stat icon={<Radio size={16} />} label="On your sites now" value={total.live} accent onClick={() => goTo('visitors')} title="Open the visitors who are on your sites now" />
          <Stat icon={<Eye size={16} />} label="Visitors today" value={total.today} hint={`${total.visitors7.toLocaleString()} in 7 days`} onClick={() => goTo('visitors')} title="Open Visitors" />
          <Stat icon={<MessageSquare size={16} />} label="Chats waiting" value={waiting.length} warn={waiting.length > 0} onClick={() => goTo('chats')} title="Open the chats waiting for a reply" />
          <Stat icon={<Contact size={16} />} label="Leads today" value={total.leadsToday} onClick={() => showLeads({ date: 'today' })} title="Show today's leads in the table below" />
          <Stat icon={<Contact size={16} />} label="Leads this week" value={total.leadsWeek} hint={`${leads.length.toLocaleString()} in total`} onClick={() => showLeads({ date: 'week' })} title="Open this week's leads" />
        </section>

        {waiting.length > 0 && (
          <section aria-label="Chats waiting" className="rounded-xl border border-[#d8dcde] bg-white">
            <div className="px-4 pt-4 pb-2 flex items-baseline gap-2">
              <h2 className="text-[13px] font-semibold uppercase tracking-wide text-[#68737d]">Chats waiting for a reply</h2>
              <button type="button" onClick={() => goTo('chats')} className="ml-auto text-[12px] font-medium text-[#1f73b7] hover:text-[#144a75]">Open Chats</button>
            </div>
            <ul>{waiting.slice(0, 6).map((c) => (
              <li key={c.session_id}>
                <button type="button" onClick={() => openChat(c.session_id)} className="w-full border-t border-[#e9ebed] px-4 py-3 text-left hover:bg-[#f8f9f9]">
                  <span className="flex items-center gap-2"><span className="font-medium">{c.name}</span><span className="text-[12px] text-[#87929d]">{c.site_name} · {timeAgo(c.last_at)}</span></span>
                  <span className="block truncate text-[13px] text-[#49545c]">{c.preview}</span>
                </button>
              </li>
            ))}</ul>
          </section>
        )}

        <div className="grid grid-cols-1 gap-3 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <TrafficChart canDrill={hasFeature(me.workspace as Parameters<typeof hasFeature>[0], 'trafficdetail')} />
          <section aria-label="Leads, last 7 days" className="rounded-xl border border-[#d8dcde] bg-white p-4 flex flex-col">
            <div className="flex items-baseline gap-2">
              <h2 className="text-[13px] font-semibold uppercase tracking-wide text-[#68737d]">Leads, last 7 days</h2>
              <button type="button" onClick={() => showLeads({})} className="ml-auto text-[12px] font-medium text-[#1f73b7] hover:text-[#144a75]">All {leads.length.toLocaleString()} leads</button>
            </div>
            <div className="mt-4 flex flex-1 items-end gap-2 min-h-[120px]">
              {days.map((d, i) => {
                const n = leadsPerDay[i]
                const name = new Date(`${d}T00:00:00Z`).toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' })
                return (
                  <button key={d} type="button" onClick={() => showLeads({ date: 'custom', from: d, to: d })} title={`${n} lead${n === 1 ? '' : 's'} on ${name}. Select to open them.`}
                    className="flex-1 h-full flex flex-col items-center justify-end gap-1 rounded hover:bg-[#f8f9f9] outline-none focus-visible:bg-[#edf7ff]">
                    <span className="text-[11px] tabular-nums text-[#68737d]">{n || ''}</span>
                    <span className="w-full rounded-t-sm" style={{ height: `${n ? Math.max(8, (n / leadsMax) * 70) : 2}%`, backgroundColor: i === 6 ? '#1f73b7' : n ? '#c5e0f6' : '#e9ebed' }} />
                    <span className={`text-[11px] ${i === 6 ? 'font-semibold text-[#2f3941]' : 'text-[#87929d]'}`}>{name}</span>
                  </button>
                )
              })}
            </div>
            {leads.length === 0 && <p className="mt-2 text-[12px] text-[#68737d]">No leads yet.</p>}
          </section>
        </div>

        <section aria-label="Websites">
          <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2">
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-[#68737d]">Your websites</h2>
            {today && (
              <span className="ml-auto inline-flex flex-wrap items-center gap-1.5 text-[12px] text-[#49545c]" data-sites-period={period.view}>
                <span className="mr-1"><b className="tabular-nums text-[#2f3941]">{rows.reduce((n, r) => n + r.leadsPeriod, 0)}</b> lead{rows.reduce((n, r) => n + r.leadsPeriod, 0) === 1 ? '' : 's'} · {periodLabel(period.view, period.key)}</span>
                <span className="inline-flex overflow-hidden rounded-md border border-[#d8dcde]" role="group" aria-label="Leads period">
                  {(['all', 'month', 'day'] as const).map((v) => (
                    <button key={v} type="button" aria-pressed={period.view === v}
                      onClick={() => setPeriod({ view: v, key: v === 'month' ? (period.view === 'month' ? period.key : today.slice(0, 7)) : v === 'day' ? (period.view === 'day' ? period.key : today) : '' })}
                      className={`px-2.5 py-1 text-[12px] ${period.view === v ? 'bg-[#1f73b7] text-white' : 'bg-white text-[#2f3941] hover:bg-[#f8f9f9]'}`}>
                      {v === 'all' ? 'All time' : v === 'month' ? 'Monthly' : 'Daily'}
                    </button>
                  ))}
                </span>
                {period.view !== 'all' && (<>
                  <button type="button" aria-label={period.view === 'day' ? 'Previous day' : 'Previous month'} title={period.view === 'day' ? 'Previous day' : 'Previous month'}
                    onClick={() => setPeriod({ view: period.view, key: period.view === 'day' ? shiftDay(period.key, -1) : shiftMonth(period.key, -1) })}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#d8dcde] bg-white hover:bg-[#f8f9f9]"><ChevronLeft size={14} aria-hidden /></button>
                  {period.view === 'day'
                    ? <input type="date" value={period.key} max={today} onChange={(e) => e.target.value && setPeriod({ view: 'day', key: e.target.value })} aria-label="Day" className="h-7 rounded-md border border-[#d8dcde] bg-white px-2 text-[12px]" />
                    : <input type="month" value={period.key} max={today.slice(0, 7)} onChange={(e) => e.target.value && setPeriod({ view: 'month', key: e.target.value })} aria-label="Month" className="h-7 rounded-md border border-[#d8dcde] bg-white px-2 text-[12px]" />}
                  <button type="button" aria-label={period.view === 'day' ? 'Next day' : 'Next month'} title={period.view === 'day' ? 'Next day' : 'Next month'}
                    disabled={period.view === 'day' ? period.key >= today : period.key >= today.slice(0, 7)}
                    onClick={() => setPeriod({ view: period.view, key: period.view === 'day' ? shiftDay(period.key, 1) : shiftMonth(period.key, 1) })}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[#d8dcde] bg-white hover:bg-[#f8f9f9] disabled:opacity-40"><ChevronRight size={14} aria-hidden /></button>
                </>)}
              </span>
            )}
          </div>
          {sites === null ? <p className="text-[13px] text-[#68737d]">Loading…</p> : rows.length === 0 ? <Empty text="No websites are set up for this team yet." /> : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {rows.map((r) => <SiteCard key={r.site.site_id} r={r} now={now} loading={visits === null} openLeads={showLeads} goTo={goTo} period={period} />)}
            </div>
          )}
        </section>

        {/* Every lead, with the filters and the row controls of the Leads screen. */}
        <div ref={tableRef} className="scroll-mt-4">
          <LeadsList key={table.n} embedded me={me} openLead={openLead} openChat={openChat} preset={table.preset} onOpenFull={() => openLeads(table.preset)} />
        </div>
      </div>
    </main>
  )
}

function Stat({ icon, label, value, hint, accent, warn, onClick, title }: { icon: React.ReactNode; label: string; value: number; hint?: string; accent?: boolean; warn?: boolean; onClick: () => void; title: string }) {
  return (
    <button type="button" onClick={onClick} title={title}
      className={`rounded-xl border p-4 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 ${accent ? 'border-[#03363d] bg-[#03363d] text-white hover:bg-[#17494d]' : 'border-[#d8dcde] bg-white hover:border-[#1f73b7]'}`}>
      <span className={`flex items-center gap-1.5 text-[12px] font-medium ${accent ? 'text-white/70' : 'text-[#68737d]'}`}>{icon}{label}</span>
      <span className={`mt-2 block text-[28px] font-semibold leading-none tabular-nums ${warn ? 'text-[#cc3340]' : ''}`}>{value.toLocaleString()}</span>
      {hint && <span className={`mt-1.5 block text-[12px] ${accent ? 'text-white/60' : 'text-[#87929d]'}`}>{hint}</span>}
    </button>
  )
}

/** The site's own icon; a dot in its colour when it has none or it will not load. */
function SiteMark({ siteId, color }: { siteId: string; color: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden />
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/site-icon/${encodeURIComponent(siteId)}`} alt="" width={28} height={28} onError={() => setFailed(true)}
    className="h-7 w-7 shrink-0 rounded-md border border-[#e9ebed] bg-white object-contain p-0.5" />
}

type Row = { site: Site; domain: string; visitors7: number; today: number; perDay: number[]; chats7: number; live: number; leads7: number; leadsToday: number; leadsAll: number; leadsPeriod: number; last: number }

function SiteCard({ r, now, loading, openLeads, goTo, period }: { r: Row; now: number; loading: boolean; openLeads: (preset: LeadsPreset) => void; goTo: (section: 'chats' | 'visitors' | 'leads') => void; period: { view: PeriodView; key: string } }) {
  const range = periodRange(period.view, period.key)
  const max = Math.max(1, ...r.perDay)
  const quiet = loading ? 'loading' : r.last === 0 ? 'none' : now - r.last > DAY ? 'quiet' : 'ok'
  return (
    <article className="min-w-0 rounded-xl border border-[#d8dcde] bg-white p-4 flex flex-col gap-3">
      <header className="flex items-start gap-2.5">
        {r.domain ? <SiteMark siteId={r.site.site_id} color={r.site.primary_color || '#1f73b7'} /> : <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: r.site.primary_color || '#1f73b7' }} aria-hidden />}
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{r.site.name}</p>
          {r.domain ? (
            <a href={`https://${r.domain}`} target="_blank" rel="noopener noreferrer" title={`Open ${r.domain} in a new tab`} className="inline-flex items-center gap-0.5 text-[12px] text-[#1f73b7] hover:underline">{r.domain}<ArrowUpRight size={12} aria-hidden /></a>
          ) : <p className="text-[12px] text-[#87929d]">{r.site.site_id}</p>}
        </div>
        {r.live > 0 ? <button type="button" onClick={() => goTo('visitors')} title="Open the visitors on your sites now"><Chip tone="green">{r.live} live</Chip></button>
          : quiet === 'none' ? <Chip tone="red">No visits</Chip>
          : quiet === 'quiet' ? <Chip tone="amber">Quiet 24h</Chip> : null}
      </header>
      <div className="flex items-end gap-1 h-10" aria-label={`Visitors per day, last 7 days: ${r.perDay.join(', ')}`}>
        {r.perDay.map((n, i) => (
          <span key={i} className="flex-1 rounded-sm" style={{ height: `${Math.max(6, (n / max) * 100)}%`, backgroundColor: i === 6 ? '#1f73b7' : n ? '#c5e0f6' : '#e9ebed' }} title={`${n} visitor${n === 1 ? '' : 's'}`} />
        ))}
      </div>
      <dl className="grid grid-cols-3 gap-2 text-center">
        <Fig label="Today" value={r.today} />
        <Fig label="7 days" value={r.visitors7} />
        <Fig label="Leads 7d" value={r.leads7} strong={r.leads7 > 0} />
      </dl>
      <p className="text-[12px] text-[#87929d]">{loading ? 'Loading visits…' : r.last ? `Last visit ${timeAgo(new Date(r.last).toISOString())}` : 'No visit in 7 days'}{r.chats7 ? ` · ${r.chats7} chat${r.chats7 === 1 ? '' : 's'}` : ''}</p>
      <button type="button" onClick={() => openLeads(range ? { site: r.site.site_id, date: 'custom', from: range.from, to: range.to } : { site: r.site.site_id })} title={`Show ${r.site.name}'s leads${range ? ` for ${periodLabel(period.view, period.key)}` : ''} in the table below`}
        className="-mt-1 self-start text-[12px] font-medium text-[#1f73b7] hover:text-[#144a75] outline-none focus-visible:underline">
        {range
          ? <>{r.leadsPeriod.toLocaleString()} lead{r.leadsPeriod === 1 ? '' : 's'} · {periodLabel(period.view, period.key)}</>
          : <>{r.leadsAll.toLocaleString()} lead{r.leadsAll === 1 ? '' : 's'}{r.leadsToday ? ` · ${r.leadsToday} today` : ''}</>}
      </button>
    </article>
  )
}

function Fig({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <div className="rounded-lg bg-[#f8f9f9] py-2">
      <dt className="text-[11px] text-[#68737d]">{label}</dt>
      <dd className={`text-[17px] font-semibold tabular-nums ${strong ? 'text-[#038153]' : ''}`}>{value}</dd>
    </div>
  )
}
