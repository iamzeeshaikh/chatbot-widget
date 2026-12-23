'use client'
// The Costing sheet, shared by the ZeeOps /costing page and ZeeDesk's Costing
// screen (`desk`). The orders show what was made, never what it sold for
// (lib/costing.ts).
//
// A sheet (lib/costingsheet.ts): month tabs first, then one compact row per
// order with the cost typed straight into the row. Enter saves the row and
// moves to the next amount; leaving a changed row saves it too. A saved row
// stays where it is until the filters change. The itemised lines
// ("breakdown") and the shipping controls (status + tracking, which also goes
// onto PayPal) open under the row.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Plus, Trash2, Check, ChevronDown, ChevronUp, Search, Truck } from 'lucide-react'
import { COST_LABELS, SHIPPING_STATUSES, type CostingItem, type ShippingStatus } from '@/lib/costing'
import {
  sheetRows, monthTabs, openingMonth, sheetCounts, progressLine, quickState, quickCostLines, quickDirty, nextRowId,
  specLine, shortDay, isCosted, type SheetFilters, type SheetStatus,
} from '@/lib/costingsheet'
import { PRODUCTION_LABEL } from '@/lib/salescore'
import { SITE_DOMAINS } from '@/lib/sitedomains'

interface Line { id: string; label: string; amount: string; note: string }

const STATUS_TABS: { key: SheetStatus; label: string; hint: string }[] = [
  { key: 'needs', label: 'Needs a cost', hint: 'Orders with no production cost yet, paid or not. Type the cost in the row and press Enter.' },
  { key: 'costed', label: 'Costed', hint: 'Orders that have a cost. Fix a figure here if it was wrong.' },
  { key: 'all', label: 'All orders', hint: 'Every order in the month, costed or not.' },
  { key: 'ship', label: 'Shipping', hint: 'Orders not delivered yet. When one ships, open its Shipping, set it to Shipped and paste the courier\u2019s tracking number \u2014 it goes onto the order and onto PayPal by itself.' },
]

const INPUT = 'rounded-md border border-gray-300 bg-white px-2 py-1 text-sm text-gray-900 outline-none focus:border-gray-900 focus:ring-2 focus:ring-gray-900/10'
const toLines = (it: CostingItem): Line[] =>
  it.costs.length ? it.costs.map((c) => ({ id: c.id, label: c.label, amount: String(c.amount), note: c.note })) : [{ id: '', label: COST_LABELS[0], amount: '', note: '' }]
const pkr = (n: number) => `Rs ${Math.round(n).toLocaleString('en-PK')}`
const siteName = (id: string) => (id ? SITE_DOMAINS[id] ?? id : '')

const SHIP_LABEL: Record<ShippingStatus, string> = { in_production: 'In production', sample_sent: 'Sample sent (order not made yet)', shipped: 'Shipped', delivered: 'Delivered' }

type Saved = (next: CostingItem | null, id: string) => void

async function postCosts(saleId: string, costs: unknown[]): Promise<{ item: CostingItem | null } | { error: string }> {
  try {
    const r = await fetch('/api/costing', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ saleId, costs }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) return { error: String(j.error || 'Could not save') }
    return { item: j.item ?? null }
  } catch { return { error: 'Could not save: the connection dropped.' } }
}

/** The shipping controls, opened under a row. Same request as before: the tracking goes onto PayPal. */
function ShippingBox({ item, onSaved }: { item: CostingItem; onSaved: Saved }) {
  const [production, setProduction] = useState<ShippingStatus>(() => (SHIPPING_STATUSES as readonly string[]).includes(String(item.production)) ? (item.production as ShippingStatus) : 'in_production')
  const [tracking, setTracking] = useState(item.tracking)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const dirty = production !== (item.production ?? 'in_production') || tracking.trim() !== item.tracking

  async function save() {
    setBusy(true); setMsg(null)
    const r = await fetch('/api/costing/shipping', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ saleId: item.id, production, tracking }),
    }).catch(() => null)
    const j = r ? await r.json().catch(() => ({})) : {}
    setBusy(false)
    if (!r || !r.ok) { setMsg({ ok: false, text: j.error || 'Could not save' }); return }
    setMsg({ ok: true, text: j.paypal ? `Saved. ${j.paypal}` : 'Saved.' })
    onSaved(j.item ?? null, item.id)
  }

  return (
    <div className="ml-auto max-w-3xl rounded-lg border border-emerald-200 bg-emerald-50/60 p-2.5">
      <p className="mb-2 text-xs font-semibold text-gray-900">Shipping <span className="font-normal text-gray-500">When the order ships, set it to Shipped and paste the courier’s tracking number. It goes onto the order and onto PayPal by itself.</span></p>
      <div className="grid grid-cols-1 sm:grid-cols-[13rem_1fr_auto] gap-2 items-center">
        <select aria-label="Shipping status" className={INPUT} value={production} onChange={(e) => setProduction(e.target.value as ShippingStatus)}>
          {SHIPPING_STATUSES.map((s) => <option key={s} value={s}>{SHIP_LABEL[s]}</option>)}
        </select>
        <input aria-label="Tracking number" placeholder="Tracking number (DHL, UPS, FedEx…)" className={`${INPUT} font-mono`} value={tracking} onChange={(e) => setTracking(e.target.value)} />
        <button type="button" disabled={busy || !dirty} onClick={() => void save()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"><Truck size={14} aria-hidden /> {busy ? 'Saving…' : 'Save shipping'}</button>
      </div>
      {item.shippedAt && <p className="mt-1 text-[11px] text-gray-600">Shipped {item.shippedAt}{item.tracking ? ` · tracking ${item.tracking}` : ''}{item.paypalTxns ? ' · on PayPal' : ''}</p>}
      {msg && <p role="alert" className={`mt-1 text-xs ${msg.ok ? 'text-emerald-800' : 'text-red-700'}`}>{msg.text}</p>}
    </div>
  )
}

/** The itemised cost lines (Printing & material, Die / plate, …), opened under a row. */
function BreakdownBox({ item, onSaved, onDone }: { item: CostingItem; onSaved: Saved; onDone: (next: CostingItem | null) => void }) {
  const [lines, setLines] = useState<Line[]>(() => toLines(item))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const total = lines.reduce((a, l) => a + (Number(l.amount.replace(/[,\s]/g, '')) || 0), 0)
  const set = (i: number, k: keyof Line, v: string) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l)))
  const dirty = JSON.stringify(lines.filter((l) => l.amount.trim()).map((l) => [l.label, l.amount, l.note])) !== JSON.stringify(item.costs.map((c) => [c.label, String(c.amount), c.note]))

  async function save() {
    setBusy(true); setErr('')
    const r = await postCosts(item.id, lines.filter((l) => l.amount.trim()))
    setBusy(false)
    if ('error' in r) { setErr(r.error); return }
    onSaved(r.item, item.id)
    onDone(r.item)
  }

  return (
    <div className="ml-auto max-w-3xl rounded-lg border border-gray-200 bg-white p-2.5">
      <p className="mb-2 text-xs font-semibold text-gray-900">Cost breakdown <span className="font-normal text-gray-500">One line per cost, in rupees. The total is what the order cost to make.</span></p>
      <div className="space-y-1.5">
        {lines.map((l, i) => (
          <div key={i} className="grid grid-cols-1 sm:grid-cols-[11rem_8rem_1fr_auto] gap-2 items-center">
            <input list="cost-labels" aria-label="What the cost is for" className={INPUT} value={l.label} onChange={(e) => set(i, 'label', e.target.value)} />
            <input inputMode="decimal" aria-label="Amount in rupees" placeholder="Rs" className={`${INPUT} tabular-nums text-right`} value={l.amount} onChange={(e) => set(i, 'amount', e.target.value)} />
            <input aria-label="Note" placeholder="Note (vendor, bill no.)" className={INPUT} value={l.note} onChange={(e) => set(i, 'note', e.target.value)} />
            <button type="button" aria-label="Remove this line" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}
              className="justify-self-start p-1.5 rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-700"><Trash2 size={15} aria-hidden /></button>
          </div>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => setLines((ls) => [...ls, { id: '', label: COST_LABELS[ls.length] ?? 'Other', amount: '', note: '' }])}
          className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-xs font-semibold text-gray-800 hover:bg-gray-50"><Plus size={13} aria-hidden /> Add a line</button>
        <span className="ml-auto text-sm text-gray-700">Total <b className="tabular-nums">{pkr(total)}</b></span>
        <button type="button" disabled={busy || !dirty} onClick={() => void save()}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">{busy ? 'Saving…' : 'Save breakdown'}</button>
      </div>
      {err && <p role="alert" className="mt-1 text-sm text-red-700">{err}</p>}
    </div>
  )
}

const COLS = 9
const TD = 'px-2 py-1 h-10 align-middle border-b border-gray-100'
const ONE = 'block truncate'
const SUB = 'block truncate text-[11px] leading-tight text-gray-500'

export type LeadLinkRender = (item: CostingItem, label: React.ReactNode) => React.ReactNode

function SheetRow({ item, onSaved, onNext, leadLink }: { item: CostingItem; onSaved: Saved; onNext: (id: string) => void; leadLink: LeadLinkRender }) {
  const q0 = quickState(item.costs)
  const [amount, setAmount] = useState(q0.amount)
  const [note, setNote] = useState(q0.note)
  const [state, setState] = useState<'' | 'saving' | 'saved'>('')
  const [err, setErr] = useState('')
  const [open, setOpen] = useState<'' | 'cost' | 'ship'>('')
  // What was last sent, so Enter (which also moves the focus away) saves once.
  const sent = useRef('')
  const many = item.costs.length > 1
  const specs = specLine(item)

  async function save(thenNext: boolean) {
    if (!item.editable || many) { if (thenNext) onNext(item.id); return }
    const sig = `${amount}|${note}`
    if (!quickDirty(item.costs, amount, note) || sent.current === sig) { if (thenNext) onNext(item.id); return }
    const r = quickCostLines(item.costs, amount, note)
    if ('error' in r) { setErr(r.error); return }
    sent.current = sig
    setErr(''); setState('saving')
    if (thenNext) onNext(item.id)
    const res = await postCosts(item.id, r.costs)
    if ('error' in res) { sent.current = ''; setState(''); setErr(res.error); return }
    setState('saved')
    onSaved(res.item, item.id)
  }

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); void save(true) }
    else if (e.key === 'Escape') { const q = quickState(item.costs); setAmount(q.amount); setNote(q.note); setErr('') }
  }
  const edit = (set: (v: string) => void) => (e: React.ChangeEvent<HTMLInputElement>) => { set(e.target.value); if (state === 'saved') setState(''); if (err) setErr('') }

  const shipText = item.production ? PRODUCTION_LABEL[item.production] : 'Not set'
  const dirty = !many && item.editable && quickDirty(item.costs, amount, note)

  return (
    <>
      <tr className={`text-[13px] hover:bg-gray-50 focus-within:bg-blue-50/60 ${open ? 'bg-blue-50/60' : ''}`}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void save(false) }}>
        <td className={`${TD} pl-3 whitespace-nowrap tabular-nums`} title={item.orderDate}>{shortDay(item.orderDate)}</td>
        <td className={TD} title={item.reference}>
          <span className={ONE}>{item.reference || '—'}</span>
          {item.bucket === 'unpaid' && <span className="block text-[11px] leading-tight font-semibold text-amber-700">not paid yet</span>}
        </td>
        <td className={TD} title={siteName(item.siteId)}><span className={ONE}>{siteName(item.siteId) || <span className="text-gray-400">not set</span>}</span></td>
        <td className={TD} title={[item.customer, item.company].filter(Boolean).join(' · ')}>
          <span className={`${ONE} font-medium`}>
            {item.leadId ? leadLink(item, item.customer || 'Customer') : (item.customer || 'Customer')}
          </span>
          {item.company && <span className={SUB}>{item.company}</span>}
        </td>
        <td className={TD} title={[item.product, specs].filter(Boolean).join(' — ')}>
          <span className={ONE}>{item.product || 'Packaging order'}</span>
          {specs && <span className={SUB}>{specs}</span>}
        </td>
        <td className={TD}>
          <button type="button" tabIndex={-1} aria-expanded={open === 'ship'} title="Set the shipping status and tracking number"
            onClick={() => setOpen(open === 'ship' ? '' : 'ship')}
            className="inline-flex max-w-full items-center gap-0.5 text-[12.5px] text-gray-700 hover:text-gray-900 hover:underline">
            <span className="truncate">{shipText}</span>{open === 'ship' ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
          </button>
          {item.tracking && <span className={`${SUB} font-mono`}>{item.tracking}</span>}
        </td>
        {!item.editable ? (
          <td colSpan={2} className={`${TD} text-xs text-gray-500`}>Costed in another currency. Ask the owner to change it from Sales.</td>
        ) : many ? (
          <>
            <td className={`${TD} text-right tabular-nums`}><b>{pkr(q0.total)}</b></td>
            <td className={`${TD} text-xs text-gray-500`}>{item.costs.length} lines, in the breakdown</td>
          </>
        ) : (
          <>
            <td className={TD}>
              <input id={`co-amt-${item.id}`} inputMode="decimal" autoComplete="off" aria-label={`Production cost in rupees, ${item.customer || 'order'}`} placeholder="Rs"
                className={`${INPUT} h-7 w-full text-right font-medium tabular-nums ${err ? 'border-red-500 ring-1 ring-red-500' : ''}`} value={amount} onChange={edit(setAmount)} onKeyDown={onKey} />
            </td>
            <td className={TD}>
              <input autoComplete="off" aria-label="Note: vendor or bill number" placeholder="Vendor / bill no." maxLength={300}
                className={`${INPUT} h-7 w-full`} value={note} onChange={edit(setNote)} onKeyDown={onKey} />
            </td>
          </>
        )}
        <td className={`${TD} pr-3`}>
          <span className="block min-h-4 whitespace-nowrap text-xs" aria-live="polite">
            {state === 'saving' ? <span className="text-gray-500">Saving…</span>
              : err ? <span className="font-semibold text-red-700">Not saved</span>
              : dirty ? <span className="text-gray-500">Enter to save</span>
              : state === 'saved' ? <span className="inline-flex items-center gap-0.5 font-semibold text-emerald-700"><Check size={14} strokeWidth={2.25} aria-hidden />Saved</span>
              : isCosted(item) ? <span className="inline-flex items-center gap-0.5 text-emerald-700"><Check size={14} aria-hidden />Costed</span> : null}
          </span>
          {item.editable && (
            <button type="button" tabIndex={-1} aria-expanded={open === 'cost'}
              title="Itemised cost lines: printing and material, die or plate, lamination, inserts, packing, shipping"
              onClick={() => setOpen(open === 'cost' ? '' : 'cost')}
              className={`whitespace-nowrap text-[11px] hover:text-blue-700 hover:underline ${open === 'cost' ? 'text-blue-700 underline' : 'text-gray-500'}`}>
              {many ? 'Breakdown' : 'Add breakdown'}
            </button>
          )}
        </td>
      </tr>
      {err && <tr><td colSpan={COLS} role="alert" className="px-3 pb-1.5 pt-0.5 text-xs text-red-700">{err}</td></tr>}
      {open && (
        <tr className="bg-gray-50">
          <td colSpan={COLS} className="px-3 py-2.5 border-b border-gray-100">
            {open === 'ship'
              ? <ShippingBox key={`s-${item.updatedAt}`} item={item} onSaved={onSaved} />
              : <BreakdownBox key={`c-${item.updatedAt}`} item={item} onSaved={onSaved}
                  onDone={(next) => { const q = quickState(next?.costs ?? []); setAmount(q.amount); setNote(q.note); setErr(''); sent.current = ''; setState('saved'); setOpen('') }} />}
          </td>
        </tr>
      )}
    </>
  )
}

const defaultLeadLink: LeadLinkRender = (item, label) => (
  <a className="hover:underline" tabIndex={-1} href={`/leads/${encodeURIComponent(item.leadId ?? '')}`} target="_blank" rel="noreferrer">{label}</a>
)

const NO_FILTERS: SheetFilters = { month: '', site: '', status: 'needs', q: '' }

/** The whole sheet: chips, search, website, month tabs, progress and the rows. */
export function CostingSheet({ desk = false, leadLink = defaultLeadLink }: { desk?: boolean; leadLink?: LeadLinkRender }) {
  const [items, setItems] = useState<CostingItem[] | null>(null)
  const [err, setErr] = useState('')
  const [f, setF] = useState<SheetFilters>(NO_FILTERS)
  // Orders saved since the filters last changed: they keep their row (lib/costingsheet.ts sheetRows).
  const [pinned, setPinned] = useState<Set<string>>(() => new Set())

  useEffect(() => {
    void fetch('/api/costing').then(async (r) => {
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setErr(j.error || 'Not allowed'); return }
      const list = (j.items ?? []) as CostingItem[]
      setItems(list)
      // Open on the newest month that still has an order without a cost.
      setF({ ...NO_FILTERS, month: openingMonth(monthTabs(list, { site: '', q: '' })) })
    }).catch(() => setErr('Costing could not load. Try again.'))
  }, [])

  const change = (patch: Partial<SheetFilters>) => { setF((cur) => ({ ...cur, ...patch })); setPinned(new Set()) }

  const all = useMemo(() => items ?? [], [items])
  const rows = useMemo(() => sheetRows(all, f, pinned), [all, f, pinned])
  const tabs = useMemo(() => monthTabs(all, f), [all, f])
  const counts = useMemo(() => sheetCounts(all, f), [all, f])
  const everyMonth = useMemo(() => sheetCounts(all, { ...f, month: '' }), [all, f])
  const sites = useMemo(() => {
    const m = new Map<string, number>()
    for (const it of all) if (it.siteId) m.set(it.siteId, (m.get(it.siteId) ?? 0) + 1)
    return [...m].map(([value, n]) => ({ value, label: `${siteName(value)} (${n})` })).sort((a, b) => a.label.localeCompare(b.label))
  }, [all])

  const onSaved: Saved = useCallback((next, id) => {
    // The API's answer carries no website (it is read off the lead on load): keep the one we have.
    setItems((list) => (list ?? []).flatMap((it) => (it.id !== id ? [it] : next ? [{ ...next, siteId: next.siteId || it.siteId }] : [])))
    setPinned((p) => new Set(p).add(id))
  }, [])

  const rowsRef = useRef(rows)
  useEffect(() => { rowsRef.current = rows }, [rows])
  const onNext = useCallback((id: string) => {
    // The next row down that has an amount field (a row with a breakdown has none).
    let cur: string | null = id
    while ((cur = nextRowId(rowsRef.current, cur))) {
      const el = document.getElementById(`co-amt-${cur}`) as HTMLInputElement | null
      if (el) { el.focus(); el.select(); return }
    }
  }, [])

  const pct = counts.all ? Math.round((counts.costed / counts.all) * 100) : 0
  const narrowed = !!(f.site || f.q.trim())
  const countOf = (k: SheetStatus) => (k === 'needs' ? counts.needs : k === 'costed' ? counts.costed : k === 'ship' ? counts.ship : counts.all)

  const on = desk ? 'bg-[#1f73b7] border-[#1f73b7] text-white' : 'bg-blue-600 border-blue-600 text-white'

  return (
    <>
      <datalist id="cost-labels">{COST_LABELS.map((l) => <option key={l} value={l} />)}</datalist>
      <div className={`border-b ${desk ? 'border-[#d8dcde] bg-white' : 'border-gray-200 bg-white'}`}>
        <div className={`${desk ? 'px-6' : 'max-w-[1400px] mx-auto px-4'} pt-2 pb-2 flex flex-wrap items-center gap-2`}>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Which orders">
            {STATUS_TABS.map((t) => {
              const sel = f.status === t.key
              const n = items ? countOf(t.key) : null
              return (
                <button key={t.key} type="button" aria-pressed={sel} onClick={() => change({ status: t.key })}
                  className={`rounded-full border px-3 py-1 text-xs font-semibold ${sel ? on : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50'}`}>
                  {t.label}
                  {n !== null && <span className={`ml-1 rounded-full px-1.5 text-[11px] tabular-nums ${sel ? 'bg-white/20' : t.key === 'needs' && n > 0 ? 'bg-red-600 text-white' : t.key === 'ship' && n > 0 ? 'bg-emerald-600 text-white' : 'bg-gray-100 text-gray-600'}`}>{n}</span>}
                </button>
              )
            })}
          </div>
          <label className="relative ml-auto">
            <span className="sr-only">Search orders</span>
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" aria-hidden />
            <input value={f.q} onChange={(e) => change({ q: e.target.value })} placeholder="Search customer, company, order ref, product"
              className="w-64 sm:w-80 rounded-lg border border-gray-300 bg-white pl-7 pr-2 py-1 text-xs text-gray-900 outline-none focus:border-gray-900" />
          </label>
          {sites.length > 0 && (
            <label className="inline-flex items-center gap-1.5">
              <span className="text-[10px] font-semibold uppercase tracking-wide text-gray-500">Website</span>
              <select value={f.site} onChange={(e) => change({ site: e.target.value })}
                className={`rounded-lg border bg-white px-2 py-1 text-xs text-gray-900 max-w-[13rem] ${f.site ? 'border-blue-500 text-blue-800 font-semibold' : 'border-gray-300'}`}>
                <option value="">All websites</option>
                {sites.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
          )}
          {narrowed && <button type="button" onClick={() => change({ site: '', q: '' })} className="rounded-full border border-gray-300 bg-white px-2 py-0.5 text-[11px] font-semibold text-gray-700 hover:bg-gray-100">Clear</button>}
          <span className="text-[11px] text-gray-500 tabular-nums">{items ? `${rows.length} order${rows.length === 1 ? '' : 's'} shown` : ''}</span>
        </div>
        <div className={`${desk ? 'px-6' : 'max-w-[1400px] mx-auto px-4'} pb-2 flex flex-wrap items-center gap-x-5 gap-y-1.5`}>
          <div className="flex gap-1.5 overflow-x-auto min-w-0" role="tablist" aria-label="Order month">
            {[{ key: '', label: 'All months', total: everyMonth.all, costed: everyMonth.costed }, ...tabs].map((t) => {
              const on = f.month === t.key
              const full = t.total > 0 && t.costed >= t.total
              return (
                <button key={t.key || 'all'} type="button" role="tab" aria-selected={on} onClick={() => change({ month: t.key })}
                  className={`flex-none flex flex-col items-start rounded-md border px-3 py-1 text-left ${on ? 'border-gray-900 bg-gray-50 shadow-[inset_0_-2px_0_#d97706]' : 'border-gray-200 bg-white hover:bg-gray-50'}`}>
                  <b className="text-[13px] font-semibold text-gray-900 leading-tight">{t.label}</b>
                  <span className={`text-[11px] leading-tight tabular-nums ${full ? 'text-emerald-700' : 'text-gray-500'}`}>{t.costed} of {t.total} costed</span>
                </button>
              )
            })}
          </div>
          {items !== null && (
            <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]" aria-live="polite">
              <b className="font-semibold tabular-nums">{progressLine(counts, f, siteName(f.site))}</b>
              <span className="h-1.5 w-28 overflow-hidden rounded bg-gray-200" aria-hidden><i className="block h-full bg-emerald-600" style={{ width: `${pct}%` }} /></span>
              <span className="text-gray-500 tabular-nums">{counts.needs} still need a cost</span>
            </div>
          )}
        </div>
      </div>

      <div className={`${desk ? 'px-6 pb-10 pt-3' : 'max-w-[1400px] mx-auto p-4'} space-y-2`}>
        {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
        {items === null && !err && <p className="text-sm text-gray-500">Loading…</p>}
        {items && <p className="text-xs text-gray-500">{STATUS_TABS.find((t) => t.key === f.status)?.hint}</p>}
        {items && (rows.length === 0 ? (
          <p className="rounded-xl border border-gray-200 bg-white p-6 text-center text-sm text-gray-500">
            {all.length === 0 ? 'No orders to cost yet. Orders show here once a sale is recorded.'
              : narrowed ? 'No orders match. Try another name, order ref or product, or clear the filters.'
              : f.status === 'needs' ? 'Every order here has a cost. Pick another month above, or look at Costed to fix a figure.'
              : f.status === 'ship' ? 'Every order here is delivered. Nothing to ship.'
              : 'Nothing here. Pick another month above.'}
          </p>
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white overflow-x-auto">
            <table className="w-full min-w-[1040px] table-fixed border-separate border-spacing-0">
              <colgroup>
                <col className="w-[66px]" /><col className="w-[11%]" /><col className="w-[13%]" /><col className="w-[15%]" /><col />
                <col className="w-[120px]" /><col className="w-[112px]" /><col className="w-[15%]" /><col className="w-[112px]" />
              </colgroup>
              <thead>
                <tr className="text-left text-[11px] font-semibold uppercase tracking-wide text-gray-500">
                  <th className="px-2 py-2 pl-3 bg-gray-50 border-b border-gray-200 rounded-tl-xl">Date</th>
                  <th className="px-2 py-2 bg-gray-50 border-b border-gray-200">Order ref</th>
                  <th className="px-2 py-2 bg-gray-50 border-b border-gray-200">Website</th>
                  <th className="px-2 py-2 bg-gray-50 border-b border-gray-200">Customer</th>
                  <th className="px-2 py-2 bg-gray-50 border-b border-gray-200">Product</th>
                  <th className="px-2 py-2 bg-gray-50 border-b border-gray-200">Shipping</th>
                  <th className="px-2 py-2 bg-gray-50 border-b border-gray-200 text-right">Cost (Rs)</th>
                  <th className="px-2 py-2 bg-gray-50 border-b border-gray-200">Note</th>
                  <th className="px-2 py-2 bg-gray-50 border-b border-gray-200 rounded-tr-xl" />
                </tr>
              </thead>
              <tbody>
                {rows.map((it) => <SheetRow key={it.id} item={it} onSaved={onSaved} onNext={onNext} leadLink={leadLink} />)}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </>
  )
}
