'use client'

// ZeeDesk: Lead count. One calendar month (Pakistan time) of the leads counted
// for this workspace's sites: how many came in, how many of them are unique
// customers, where they came from, and the list behind every number.
//
//   GET    /api/admin/leads-billing?from&to   the month's leads, the server's counts, last month's total
//   POST   /api/admin/lead-status             set one lead's status
//   DELETE /api/admin/delete-lead             remove a quote or checkout lead (admins)
//
// The server decides which leads this member receives (its own sites only) and
// re-checks the lead's site on both writes. Nothing here filters by workspace
// or widens a list. Admins only: a standard member is sent the dates and sites
// alone, which is not enough to draw this screen, so it is not asked for.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, RefreshCw, Trash2 } from 'lucide-react'
import { describeRange, formatDateTime, formatShortDateTime, pktDayKeyOffset, pktMonthRange } from '@/lib/datetime'
import { LEAD_STATUSES, type LeadStatus } from '@/lib/leadstatus'
import { billableKey } from '@/lib/billablekey'
import { exportStem } from '@/lib/workspaces'
import {
  Chip, Drawer, Empty, LeadLink, Notice, PageHead, Pager, Table, postJson, short,
  BTN_PLAIN, BTN_PRIMARY, CARD, INPUT,
  type ZdScreenProps,
} from '../ui'

type Source = 'chat' | 'quote' | 'checkout'
interface CountLead {
  session_id: string; site_id: string; site_name: string
  email: string | null; name: string | null; phone: string | null
  captured_at: string; status: LeadStatus; agent: string | null
  country: string | null; referrer: string | null; source: Source
  /** An admin marked the chat as a lead by hand: there is no contact on it. */
  manual?: boolean
  quote_message?: string | null
  /** The team marked it Duplicate or Manufacturer, so it is not a unique customer. */
  markedOut?: 'duplicate' | 'manufacturer'
}
interface CountData {
  from: string; to: string; total: number
  /** Unique customers, and the leads that number was reduced from. */
  billable: number; billableBase: number; markedOut?: number
  prevTotal: number
  leads: CountLead[]
  trackedInScope?: { site_id: string; site_name: string }[]
}
type Status = 'loading' | 'ok' | 'error'

const PER_PAGE = 50
const SOURCE_LABEL: Record<Source, string> = { chat: 'Chat', quote: 'Quote', checkout: 'Checkout' }
const TAB_LABEL: Record<Source, string> = { chat: 'Chat leads', quote: 'Quote leads', checkout: 'Checkout orders' }
const STATUS_LABEL: Record<LeadStatus, string> = { new: 'New', contacted: 'Contacted', quoted: 'Quoted', won: 'Won', lost: 'Lost' }
const NO_LEADS: Record<Source, string> = {
  chat: 'A chat lead is counted when a visitor leaves an email address while chatting on a site.',
  quote: 'A quote lead is counted when a request from a site’s quote form arrives by email.',
  checkout: 'An order placed through a site’s cart is listed here. It is part of the total and never a unique customer.',
}

const num = (n: number) => n.toLocaleString('en-US')
const SMALL = 'h-7 px-2 rounded-md border border-[#d8dcde] bg-white text-[12px] text-[#2f3941] inline-flex items-center gap-1 hover:bg-[#f8f9f9] disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40'
const SELECT_SM = 'h-7 pl-1.5 pr-5 rounded-md border border-[#d8dcde] bg-white text-[12px] text-[#2f3941] outline-none cursor-pointer focus:border-[#1f73b7] disabled:opacity-40'
const LINK = 'text-left font-medium text-[#1f73b7] hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded'
const COUNT = 'tabular-nums font-medium text-[#1f73b7] hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded'
const cell = 'px-4 py-2.5 align-top text-[#49545c]'
const numCell = 'px-4 py-2.5 text-right tabular-nums text-[#49545c]'

/** Server messages are written for the other dashboard. Nothing here names it. */
function clean(text: unknown): string {
  return typeof text === 'string' ? text.replace(/\bzeeops\b/gi, 'this app').trim() : ''
}

/** One write. The server's own wording is never shown: it can be a database
 *  message. The caller says what failed in its own words, by status. */
async function send(url: string, init: RequestInit): Promise<{ ok: boolean; status: number; error: string }> {
  try {
    const res = await fetch(url, init)
    if (res.status === 401) return { ok: false, status: 401, error: 'Your session has ended. Sign in again to continue.' }
    if (res.status === 403) return { ok: false, status: 403, error: 'You are not allowed to change this lead.' }
    return { ok: res.ok, status: res.status, error: '' }
  } catch {
    return { ok: false, status: 0, error: 'Could not reach the server. Check your connection and try again.' }
  }
}

/** "2026-11" moved by whole months. */
function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`
}

/** The first and last instant (Pakistan time) of a "YYYY-MM" month, or null. */
function monthRange(ym: string): { from: string; to: string } | null {
  const [y, m] = ym.split('-').map(Number)
  if (!y || !m || m < 1 || m > 12) return null
  try { return pktMonthRange(y, m) } catch { return null }
}

/** Where the visitor came from: the site's name without the address around it. */
function cameFrom(referrer: string | null): string {
  if (!referrer || !referrer.trim()) return 'Direct'
  try { return new URL(referrer).hostname.replace(/^www\./, '') || 'Direct' } catch { return 'Direct' }
}

const leadName = (l: CountLead) => l.name?.trim() || l.email?.trim() || (l.manual ? 'Marked as a lead' : 'No name')

/** One spreadsheet cell. A value that a spreadsheet would run as a formula is
 *  written as text: names and messages here are typed by strangers. */
function csvCell(v: string | null | undefined): string {
  let s = String(v ?? '')
  if (/^[=@\t\r]/.test(s) || /^[+-](?![\d\s(])/.test(s)) s = `'${s}`
  return `"${s.replace(/"/g, '""')}"`
}

export default function Billing({ me, openLead, openChat }: ZdScreenProps) {
  const admin = me.role === 'admin'
  const thisMonth = useMemo(() => pktDayKeyOffset(0).slice(0, 7), [])
  const [month, setMonth] = useState(thisMonth)
  const [data, setData] = useState<CountData | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [tab, setTab] = useState<Source>('chat')
  const [site, setSite] = useState('')
  const [page, setPage] = useState(0)
  const [detail, setDetail] = useState<string | null>(null)
  const [unique, setUnique] = useState<{ site: string } | null>(null)
  const [saving, setSaving] = useState('')
  const [confirm, setConfirm] = useState('')
  const [deleting, setDeleting] = useState('')
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  // Only the newest request may paint: a slow answer for a month the member has
  // already left must not replace the one on screen.
  const seq = useRef(0)

  const range = useMemo(() => monthRange(month), [month])
  const monthText = range ? describeRange(range) : month

  const load = useCallback(async (quiet = false) => {
    if (!admin || !range) return
    const mine = ++seq.current
    if (!quiet) setStatus('loading')
    const res = await fetch(`/api/admin/leads-billing?from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`).catch(() => null)
    if (mine !== seq.current) return
    if (!res) { if (!quiet) { setError('Could not reach the server. Check your connection and try again.'); setStatus('error') } return }
    if (res.status === 401) { window.location.href = '/login'; return }
    const body = await res.json().catch(() => null) as CountData | { error?: unknown } | null
    if (mine !== seq.current) return
    if (!res.ok || !body || !Array.isArray((body as CountData).leads)) {
      if (!quiet) { setError(clean((body as { error?: unknown } | null)?.error) || 'The lead count could not be loaded.'); setStatus('error') }
      return
    }
    setData(body as CountData); setStatus('ok'); setError('')
  }, [admin, range])

  useEffect(() => {
    const t = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  const pickMonth = (next: string) => { setMonth(next); setSite(''); setPage(0); setDetail(null); setUnique(null); setConfirm(''); setNote(null) }
  const refresh = async () => { setRefreshing(true); await load(true); setRefreshing(false) }

  const leads = useMemo(() => data?.leads ?? [], [data])
  const bySource = useMemo(() => ({
    chat: leads.filter((l) => l.source === 'chat'),
    quote: leads.filter((l) => l.source === 'quote'),
    checkout: leads.filter((l) => l.source === 'checkout'),
  }), [leads])

  // One row per site. "Unique" follows the server's own rule (lib/billablekey.ts):
  // one customer per site and email, or per site and company domain, with
  // checkout orders and leads the team marked out left aside.
  const sites = useMemo(() => {
    const m = new Map<string, { id: string; name: string; chat: number; quote: number; checkout: number; keys: Set<string> }>()
    for (const l of leads) {
      let r = m.get(l.site_id)
      if (!r) { r = { id: l.site_id, name: l.site_name, chat: 0, quote: 0, checkout: 0, keys: new Set() }; m.set(l.site_id, r) }
      r[l.source]++
      if (l.source !== 'checkout' && !l.markedOut) r.keys.add(billableKey(l.site_id, l.email, l.session_id))
    }
    return [...m.values()].map((r) => ({ ...r, all: r.chat + r.quote + r.checkout, unique: r.keys.size }))
      .sort((a, b) => b.all - a.all || a.name.localeCompare(b.name))
  }, [leads])

  const statusLine = useMemo(() => {
    const n: Record<string, number> = {}
    for (const l of leads) n[l.status] = (n[l.status] ?? 0) + 1
    return LEAD_STATUSES.filter((s) => n[s]).map((s) => `${STATUS_LABEL[s]} ${num(n[s])}`).join(' · ')
  }, [leads])

  const shown = useMemo(() => bySource[tab].filter((l) => !site || l.site_id === site), [bySource, tab, site])
  const pages = Math.max(1, Math.ceil(shown.length / PER_PAGE))
  const at = Math.min(page, pages - 1)
  const rows = shown.slice(at * PER_PAGE, (at + 1) * PER_PAGE)
  const detailIndex = detail ? shown.findIndex((l) => l.session_id === detail) : -1
  const detailLead = detailIndex >= 0 ? shown[detailIndex] : null

  const showList = (source: Source, siteId = '') => {
    setTab(source); setSite(siteId); setPage(0); setConfirm('')
    window.setTimeout(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30)
  }

  const patch = (id: string, change: Partial<CountLead>) =>
    setData((d) => (d ? { ...d, leads: d.leads.map((l) => (l.session_id === id ? { ...l, ...change } : l)) } : d))

  async function saveStatus(l: CountLead, next: LeadStatus) {
    if (next === l.status || saving) return
    const before = l.status
    patch(l.session_id, { status: next }); setSaving(l.session_id); setNote(null)
    const r = await send('/api/admin/lead-status', postJson({ sessionId: l.session_id, siteId: l.site_id, status: next }))
    setSaving('')
    if (!r.ok) {
      patch(l.session_id, { status: before })
      setNote({ text: r.error || (r.status === 404 ? `${leadName(l)} no longer exists, so its status was not saved.` : `The status of ${leadName(l)} was not saved. Try again.`), bad: true })
      if (r.status === 404) void load(true)
      return
    }
    // A new status can bring a lead marked Duplicate back into the unique
    // count, and only the server knows: ask again without clearing the screen.
    void load(true)
  }

  async function remove(l: CountLead) {
    if (deleting) return
    setDeleting(l.session_id); setNote(null)
    const r = await send('/api/admin/delete-lead', postJson({ id: l.session_id.replace(/^quote-/, '') }, 'DELETE'))
    setDeleting(''); setConfirm('')
    if (r.status === 404) { setNote({ text: `${leadName(l)} had already been deleted.`, bad: false }); void load(true); return }
    if (!r.ok) { setNote({ text: r.error || `${leadName(l)} was not deleted. Try again.`, bad: true }); return }
    setData((d) => (d ? { ...d, leads: d.leads.filter((x) => x.session_id !== l.session_id), total: Math.max(0, d.total - 1) } : d))
    if (detail === l.session_id) setDetail(null)
    setNote({ text: `${leadName(l)} was deleted.`, bad: false })
    void load(true)
  }

  function exportCsv() {
    if (!data || leads.length === 0) return
    const head = ['Type', 'Email', 'Name', 'Phone', 'Site', 'Status', 'Agent', 'Country', 'Came from', 'Date captured (UTC)', 'Left out as']
    const lines = leads.map((l) => [
      l.source === 'quote' ? 'Quote' : l.source === 'checkout' ? 'Checkout' : 'Chat',
      l.email ?? (l.manual ? 'Marked as a lead (no contact)' : ''), l.name, l.phone, l.site_name,
      STATUS_LABEL[l.status] ?? l.status, l.agent, l.country, cameFrom(l.referrer),
      new Date(l.captured_at).toISOString(), l.markedOut ?? '',
    ].map(csvCell).join(','))
    const blob = new Blob([[head.map(csvCell).join(','), ...lines].join('\r\n')], { type: 'text/csv;charset=utf-8;' })
    const href = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = href
    a.download = `${exportStem(me.workspace)}-lead-count-${month}.csv`
    document.body.appendChild(a); a.click(); a.remove()
    window.setTimeout(() => URL.revokeObjectURL(href), 1000)
  }

  if (!admin) {
    return (
      <main className="flex-1 min-w-0 overflow-y-auto">
        <PageHead title="Lead count" sub="The month’s counted leads, by site." />
        <div className="px-6 pb-10"><Empty text="Lead count is for the admins of this workspace." /></div>
      </main>
    )
  }

  const siteCount = data?.trackedInScope?.length ?? 0
  const sub = `${monthText}${status === 'ok' && siteCount ? ` · ${num(siteCount)} site${siteCount === 1 ? '' : 's'} counted` : ''} · Pakistan time`
  const loading = status === 'loading'
  const total = data?.total ?? 0
  const prev = data?.prevTotal ?? 0
  const change = prev > 0 ? Math.round(((total - prev) / prev) * 100) : null
  const repeats = data ? Math.max(0, data.billableBase - data.billable) : 0
  const out = data?.markedOut ?? 0

  return (
    <main className="flex-1 min-w-0 overflow-y-auto text-[13px] text-[#2f3941]">
      <PageHead title="Lead count" sub={sub} actions={
        <>
          <button type="button" className={`${BTN_PLAIN} !px-2`} onClick={() => pickMonth(shiftMonth(month, -1))} aria-label="Previous month" title="Previous month"><ChevronLeft size={14} aria-hidden /></button>
          <input type="month" value={month} max={thisMonth} onChange={(e) => { if (/^\d{4}-\d{2}$/.test(e.target.value) && e.target.value <= thisMonth && monthRange(e.target.value)) pickMonth(e.target.value) }} aria-label="Month" className={`${INPUT} !w-auto !h-8 tabular-nums`} />
          <button type="button" className={`${BTN_PLAIN} !px-2`} disabled={month >= thisMonth} onClick={() => pickMonth(shiftMonth(month, 1))} aria-label="Next month" title="Next month"><ChevronRight size={14} aria-hidden /></button>
          <button type="button" className={BTN_PLAIN} onClick={() => void refresh()} disabled={refreshing || loading}>
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />{refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button type="button" className={BTN_PRIMARY} onClick={exportCsv} disabled={status !== 'ok' || leads.length === 0} title="Every lead of this month as a spreadsheet file">
            <Download size={14} aria-hidden />Export CSV
          </button>
        </>
      } />

      <div className="px-6 pb-10 space-y-4 max-w-[1400px]">
        {status === 'error' ? (
          <div className="rounded-lg border border-[#d8dcde] bg-[#f8f9f9] px-5 py-8 text-center" role="alert">
            <p className="text-[13px] text-[#68737d] mb-3">{error || 'The lead count could not be loaded.'}</p>
            <button type="button" className={BTN_PLAIN} onClick={() => void load()}><RefreshCw size={14} aria-hidden />Try again</button>
          </div>
        ) : (
          <>
            <div className={`${CARD} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-x divide-[#e9ebed] overflow-hidden`}>
              <Tile label="Total leads" value={num(total)} loading={loading}
                sub={`Month before: ${num(prev)}${change === null ? '' : change === 0 ? ', no change' : `, ${change > 0 ? 'up' : 'down'} ${Math.abs(change)}%`}`} />
              <Tile label="Unique customers" value={num(data?.billable ?? 0)} loading={loading} onOpen={data && data.billable > 0 ? () => setUnique({ site: '' }) : undefined}
                sub={`${repeats > 0 ? `${num(repeats)} repeat${repeats === 1 ? '' : 's'} removed` : 'No repeats'}${out > 0 ? ` · ${num(out)} marked out` : ''}`} />
              <Tile label="Chat leads" value={num(bySource.chat.length)} loading={loading} sub="Email left in a chat" onOpen={bySource.chat.length ? () => showList('chat') : undefined} />
              <Tile label="Quote leads" value={num(bySource.quote.length)} loading={loading} sub="Quote requests by email" onOpen={bySource.quote.length ? () => showList('quote') : undefined} />
              <Tile label="Checkout orders" value={num(bySource.checkout.length)} loading={loading} sub="In the total only" onOpen={bySource.checkout.length ? () => showList('checkout') : undefined} />
            </div>

            {note && <Notice text={note.text} bad={note.bad} />}

            {loading || !data ? (
              <div className="space-y-2" aria-busy="true" aria-label="Loading the lead count">
                {Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-11 rounded-lg bg-[#e9ebed] animate-pulse" />)}
              </div>
            ) : leads.length === 0 ? (
              <Empty text={`No lead was counted in ${monthText}. A lead is counted when a visitor leaves an email address in a chat, or when a quote request arrives by email.`} />
            ) : (
              <>
                <section className={CARD} aria-label="By site">
                  <div className="px-4 py-3 border-b border-[#e9ebed]">
                    <h2 className="text-[14px] font-semibold text-[#2f3941]">By site</h2>
                    <p className="text-[12px] text-[#68737d]">
                      A unique customer is one person or one company, counted once per site across chat and quote.
                      Checkout orders and leads marked Duplicate or Manufacturer are left out of it. Press a number to see its leads.
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-[13px]">
                      <thead>
                        <tr className="bg-[#f8f9f9] text-[11px] uppercase tracking-wide text-[#68737d]">
                          <th className="px-4 py-2.5 text-left font-semibold">Site</th>
                          {['Chat', 'Quote', 'Checkout', 'All leads', 'Unique customers'].map((h) => <th key={h} className="px-4 py-2.5 text-right font-semibold whitespace-nowrap">{h}</th>)}
                        </tr>
                      </thead>
                      <tbody>
                        {sites.map((s) => (
                          <tr key={s.id} className="border-t border-[#e9ebed] hover:bg-[#f8f9f9]">
                            <td className="px-4 py-2.5 font-medium text-[#2f3941]">{s.name}</td>
                            <td className={numCell}><Count n={s.chat} label={`${s.name}: chat leads`} onOpen={() => showList('chat', s.id)} /></td>
                            <td className={numCell}><Count n={s.quote} label={`${s.name}: quote leads`} onOpen={() => showList('quote', s.id)} /></td>
                            <td className={numCell}><Count n={s.checkout} label={`${s.name}: checkout orders`} onOpen={() => showList('checkout', s.id)} /></td>
                            <td className={numCell}>{num(s.all)}</td>
                            <td className={numCell}><Count n={s.unique} label={`${s.name}: unique customers`} onOpen={() => setUnique({ site: s.id })} /></td>
                          </tr>
                        ))}
                      </tbody>
                      {sites.length > 1 && (
                        <tfoot>
                          <tr className="border-t border-[#d8dcde] bg-[#f8f9f9] font-semibold text-[#2f3941]">
                            <td className="px-4 py-2.5">All sites</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{num(bySource.chat.length)}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{num(bySource.quote.length)}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{num(bySource.checkout.length)}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{num(leads.length)}</td>
                            <td className="px-4 py-2.5 text-right tabular-nums">{num(data.billable)}</td>
                          </tr>
                        </tfoot>
                      )}
                    </table>
                  </div>
                </section>

                <div ref={listRef} className="scroll-mt-4">
                  <div className="flex flex-wrap items-end gap-x-5 gap-y-2 border-b border-[#d8dcde]">
                    <div className="flex gap-5" role="tablist" aria-label="Kind of lead">
                      {(['chat', 'quote', 'checkout'] as const).map((k) => (
                        <button key={k} type="button" role="tab" id={`zd-count-tab-${k}`} aria-selected={tab === k} aria-controls="zd-count-panel"
                          onClick={() => { setTab(k); setPage(0); setConfirm('') }}
                          className={`relative -mb-px pb-2.5 pt-1 text-[14px] border-b-2 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded-t ${tab === k ? 'border-[#1f73b7] text-[#1f73b7] font-semibold' : 'border-transparent text-[#49545c] hover:text-[#2f3941]'}`}>
                          {TAB_LABEL[k]} <span className="tabular-nums font-normal text-[#68737d]">{num(bySource[k].length)}</span>
                        </button>
                      ))}
                    </div>
                    <div className="ml-auto pb-2 flex flex-wrap items-center gap-2">
                      {statusLine && <span className="text-[12px] text-[#68737d]">All leads: {statusLine}</span>}
                      <select aria-label="Site" value={site} onChange={(e) => { setSite(e.target.value); setPage(0) }}
                        className={`h-8 max-w-[240px] pl-2 pr-6 rounded-md border text-[13px] outline-none cursor-pointer focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 ${site ? 'border-[#1f73b7] bg-[#edf7ff] text-[#144a75] font-medium' : 'border-[#d8dcde] bg-white text-[#2f3941]'}`}>
                        <option value="">All sites</option>
                        {sites.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </select>
                    </div>
                  </div>

                  <div id="zd-count-panel" role="tabpanel" aria-labelledby={`zd-count-tab-${tab}`} className="pt-4">
                    {shown.length === 0 ? (
                      <Empty text={`No ${tab === 'checkout' ? 'checkout order' : `${tab} lead`} in ${monthText}${site ? ' for this site' : ''}. ${NO_LEADS[tab]}`} />
                    ) : (
                      <>
                        <Table head={tab === 'chat'
                          ? ['Lead', 'Phone', 'Site', 'Came from', 'Agent', 'Status', 'Captured', 'Actions']
                          : ['Lead', 'Phone', 'Site', 'Message', 'Status', 'Captured', 'Actions']}>
                          {rows.map((l) => (
                            <tr key={l.session_id} className="border-t border-[#e9ebed] hover:bg-[#f8f9f9]">
                              <td className={`${cell} min-w-[190px]`}>
                                <LeadLink id={l.session_id} openLead={openLead} className={LINK} title="Open the full record">{leadName(l)}</LeadLink>
                                {l.markedOut && <span className="ml-2"><Chip tone="amber">{l.markedOut === 'duplicate' ? 'Duplicate' : 'Manufacturer'}</Chip></span>}
                                {l.email && l.name?.trim() && <p className="text-[12px] text-[#68737d] truncate max-w-[240px]" title={l.email}>{l.email}</p>}
                              </td>
                              <td className={`${cell} whitespace-nowrap`}>{l.phone || <Faint>None</Faint>}</td>
                              <td className={`${cell} whitespace-nowrap`}>{l.site_name}</td>
                              {tab === 'chat' ? (
                                <>
                                  <td className={`${cell} whitespace-nowrap`} title={l.referrer ?? undefined}>{l.country ? `${l.country} · ` : ''}{cameFrom(l.referrer)}</td>
                                  <td className={`${cell} whitespace-nowrap`} title={l.agent ?? undefined}>{l.agent ? short(l.agent) : <Faint>Nobody yet</Faint>}</td>
                                </>
                              ) : (
                                <td className={`${cell} max-w-[260px]`}>
                                  {l.quote_message
                                    ? <button type="button" onClick={() => setDetail(l.session_id)} title="Read the whole message" className="block w-full truncate text-left text-[#49545c] hover:text-[#1f73b7] outline-none focus-visible:underline">{l.quote_message}</button>
                                    : <Faint>No message</Faint>}
                                </td>
                              )}
                              <td className={`${cell} whitespace-nowrap`}>
                                <select aria-label={`Status of ${leadName(l)}`} className={SELECT_SM} value={l.status} disabled={saving === l.session_id}
                                  onChange={(e) => void saveStatus(l, e.target.value as LeadStatus)}>
                                  {LEAD_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
                                </select>
                              </td>
                              <td className={`${cell} whitespace-nowrap`} title={formatDateTime(l.captured_at)}>{formatShortDateTime(l.captured_at)}</td>
                              <td className={`${cell} whitespace-nowrap`}>
                                {confirm === l.session_id ? (
                                  <span className="flex items-center gap-2">
                                    <span className="text-[12px] text-[#2f3941]">Delete for good?</span>
                                    <button type="button" className={`${SMALL} !border-[#cc3340] !text-[#cc3340]`} disabled={deleting === l.session_id} onClick={() => void remove(l)}>{deleting === l.session_id ? 'Deleting…' : 'Delete'}</button>
                                    <button type="button" className={SMALL} disabled={deleting === l.session_id} onClick={() => setConfirm('')}>Keep</button>
                                  </span>
                                ) : (
                                  <span className="flex items-center gap-2">
                                    <button type="button" className={SMALL} onClick={() => setDetail(l.session_id)} aria-label={`Details of ${leadName(l)}`}>Details</button>
                                    {tab === 'chat'
                                      ? <button type="button" className={SMALL} onClick={() => openChat(l.session_id)} aria-label={`Open the chat with ${leadName(l)}`}>Open chat</button>
                                      : <button type="button" className={SMALL} onClick={() => setConfirm(l.session_id)} aria-label={`Delete ${leadName(l)}`} title="Delete this lead"><Trash2 size={13} aria-hidden /></button>}
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </Table>
                        <Pager page={at} pages={pages} total={shown.length} per={PER_PAGE} onPage={setPage} noun={tab === 'checkout' ? 'orders' : 'leads'} />
                      </>
                    )}
                  </div>
                </div>
              </>
            )}
          </>
        )}
      </div>

      {detailLead && (
        <DetailDrawer key={detailLead.session_id} lead={detailLead} index={detailIndex} count={shown.length}
          onStep={(by) => { const next = shown[detailIndex + by]; if (next) setDetail(next.session_id) }}
          openLead={openLead} openChat={openChat} onClose={() => setDetail(null)} />
      )}
      {unique && (
        <UniqueDrawer leads={leads} site={unique.site} siteName={sites.find((s) => s.id === unique.site)?.name ?? ''} openLead={openLead} onClose={() => setUnique(null)} />
      )}
    </main>
  )
}

function Faint({ children }: { children: React.ReactNode }) {
  return <span className="text-[#87929d]">{children}</span>
}

/** A count that opens the leads behind it; a zero has nothing to open. */
function Count({ n, label, onOpen }: { n: number; label: string; onOpen: () => void }) {
  if (!n) return <Faint>0</Faint>
  return <button type="button" className={COUNT} onClick={onOpen} aria-label={`${label}: ${num(n)}. Show them`}>{num(n)}</button>
}

function Tile({ label, value, sub, loading, onOpen }: { label: string; value: string; sub: string; loading: boolean; onOpen?: () => void }) {
  return (
    <div className="px-4 py-3 min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#68737d] truncate">{label}</p>
      <div className="h-8 flex items-end">
        {loading ? <span className="inline-block h-4 w-16 rounded bg-[#e9ebed] animate-pulse" aria-hidden />
          : onOpen
            ? <button type="button" onClick={onOpen} aria-label={`${label}: ${value}. Show the list`} className="text-[22px] leading-none font-semibold tabular-nums text-[#1f73b7] hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded">{value}</button>
            : <p className="text-[22px] leading-none font-semibold tabular-nums text-[#2f3941]">{value}</p>}
      </div>
      <p className="text-[12px] text-[#68737d] h-4 truncate" title={sub}>{loading ? '' : sub}</p>
    </div>
  )
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 py-1.5 text-[13px]">
      <dt className="w-24 shrink-0 text-[#68737d]">{label}</dt>
      <dd className="min-w-0 break-words text-[#2f3941]">{children}</dd>
    </div>
  )
}

/** Everything the count knows about one lead, with the next and the previous
 *  of the list on screen one press away. */
function DetailDrawer({ lead, index, count, onStep, openLead, openChat, onClose }: {
  lead: CountLead; index: number; count: number; onStep: (by: number) => void
  openLead: (id: string) => void; openChat: (id: string) => void; onClose: () => void
}) {
  return (
    <Drawer title={leadName(lead)} onClose={onClose} width={480} footer={
      <>
        <span className="mr-auto flex items-center gap-2 text-[12px] text-[#68737d]">
          <button type="button" className={`${BTN_PLAIN} !px-2`} disabled={index <= 0} onClick={() => onStep(-1)} aria-label="Previous lead"><ChevronLeft size={14} aria-hidden /></button>
          <span className="tabular-nums">{index + 1} of {num(count)}</span>
          <button type="button" className={`${BTN_PLAIN} !px-2`} disabled={index >= count - 1} onClick={() => onStep(1)} aria-label="Next lead"><ChevronRight size={14} aria-hidden /></button>
        </span>
        {lead.source === 'chat' && <button type="button" className={BTN_PLAIN} onClick={() => { onClose(); openChat(lead.session_id) }}>Open chat</button>}
        <LeadLink id={lead.session_id} openLead={(id) => { onClose(); openLead(id) }} className={BTN_PRIMARY}>Open record</LeadLink>
      </>
    }>
      <p className="mb-3 flex flex-wrap items-center gap-2">
        <Chip tone={lead.source === 'chat' ? 'blue' : 'grey'}>{SOURCE_LABEL[lead.source]}</Chip>
        {lead.markedOut && <Chip tone="amber">{lead.markedOut === 'duplicate' ? 'Marked Duplicate' : 'Marked Manufacturer'}</Chip>}
      </p>
      <dl className="divide-y divide-[#e9ebed]">
        <Row label="Email">{lead.email ? <a href={`mailto:${lead.email}`} className="text-[#1f73b7] hover:underline">{lead.email}</a> : <Faint>{lead.manual ? 'None: marked as a lead by hand' : 'None'}</Faint>}</Row>
        <Row label="Phone">{lead.phone || <Faint>None</Faint>}</Row>
        <Row label="Site">{lead.site_name}</Row>
        <Row label="Captured">{formatDateTime(lead.captured_at)}</Row>
        <Row label="Status">{STATUS_LABEL[lead.status] ?? lead.status}</Row>
        {lead.source === 'chat' && (
          <>
            <Row label="Country">{lead.country || <Faint>Not known</Faint>}</Row>
            <Row label="Came from">{cameFrom(lead.referrer)}</Row>
            <Row label="Agent">{lead.agent ? short(lead.agent) : <Faint>Nobody yet</Faint>}</Row>
          </>
        )}
      </dl>
      {lead.markedOut && <p className="mt-3 text-[12px] text-[#68737d]">Not part of the unique customers: the team marked this lead {lead.markedOut === 'duplicate' ? 'Duplicate' : 'Manufacturer'}.</p>}
      {lead.source === 'checkout' && <p className="mt-3 text-[12px] text-[#68737d]">A checkout order is part of the month’s total and never a unique customer.</p>}
      {lead.source !== 'chat' && (
        <>
          <h3 className="mt-5 mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">Message</h3>
          {lead.quote_message
            ? <p className="rounded-md border border-[#e9ebed] bg-[#f8f9f9] px-3 py-2.5 text-[13px] leading-5 text-[#2f3941] whitespace-pre-wrap break-words">{lead.quote_message}</p>
            : <p className="text-[13px] text-[#68737d]">This lead arrived with no message.</p>}
        </>
      )}
    </Drawer>
  )
}

/** The customers behind a unique count: one row per customer, with every lead
 *  that was folded into them. */
function UniqueDrawer({ leads, site, siteName, openLead, onClose }: {
  leads: CountLead[]; site: string; siteName: string; openLead: (id: string) => void; onClose: () => void
}) {
  const list = useMemo(() => {
    const groups = new Map<string, CountLead[]>()
    for (const l of leads) {
      if (l.source === 'checkout' || l.markedOut || (site && l.site_id !== site)) continue
      const k = billableKey(l.site_id, l.email, l.session_id)
      groups.set(k, [...(groups.get(k) ?? []), l])
    }
    return [...groups.values()]
      .map((g) => g.slice().sort((a, b) => a.captured_at.localeCompare(b.captured_at)))
      .sort((a, b) => b[0].captured_at.localeCompare(a[0].captured_at))
  }, [leads, site])
  return (
    <Drawer title={`Unique customers${siteName ? ` · ${siteName}` : ''} (${num(list.length)})`} onClose={onClose} width={480}>
      {list.length === 0 ? <Empty text="No unique customer here." /> : (
        <ul className="divide-y divide-[#e9ebed] -mx-5">
          {list.map((g) => (
            <li key={g[0].session_id} className="px-5 py-2.5">
              <p className="flex items-baseline gap-2">
                <span className="font-medium text-[#2f3941] truncate">{leadName(g[0])}</span>
                <span className="ml-auto shrink-0 text-[12px] text-[#68737d]" title={formatDateTime(g[0].captured_at)}>{formatShortDateTime(g[0].captured_at)}</span>
              </p>
              {(g[0].name?.trim() && g[0].email || !site) && (
                <p className="text-[12px] text-[#68737d] truncate">{[g[0].name?.trim() ? g[0].email : '', site ? '' : g[0].site_name].filter(Boolean).join(' · ')}</p>
              )}
              <p className="mt-0.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12px]">
                {g.map((l) => {
                  const other = g.length > 1 && l.email && g[0].email && l.email.toLowerCase() !== g[0].email.toLowerCase() ? ` (${l.email})` : ''
                  return (
                    <LeadLink key={l.session_id} id={l.session_id} openLead={(id) => { onClose(); openLead(id) }} className={LINK}>
                      {SOURCE_LABEL[l.source]} record{other}
                    </LeadLink>
                  )
                })}
                {g.length > 1 && <span className="text-[#68737d]">{num(g.length)} leads, counted once</span>}
              </p>
            </li>
          ))}
        </ul>
      )}
    </Drawer>
  )
}
