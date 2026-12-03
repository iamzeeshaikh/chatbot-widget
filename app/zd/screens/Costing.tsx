'use client'

// ZeeDesk: Costing. What each order cost to make, in rupees, and where it is:
// in production, shipped with its tracking number, or delivered. The orders
// show what was made, never what it sold for: no order value, payment or
// profit reaches this screen, so it can be handed to whoever knows the costs.
//
//   GET  /api/costing            the team's own direct orders, without any money
//   POST /api/costing            { saleId, costs[] }  replace that order's cost lines
//   POST /api/costing/shipping   { saleId, production, tracking }
//
// The server decides who may open it (the team's admins, plus anyone the owner
// names for costing) and lists only this team's own orders.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Plus, RefreshCw, Save, Trash2, Truck } from 'lucide-react'
import { COST_LABELS, SHIPPING_STATUSES, type CostingBucket, type CostingItem, type ShippingStatus } from '@/lib/costing'
import { PRODUCTION_LABEL } from '@/lib/salescore'
import {
  Chip, Empty, LeadLink, Notice, PageHead, postJson,
  BTN_PLAIN, BTN_PRIMARY, CARD, INPUT, SELECT,
  type ZdScreenProps,
} from '../ui'

interface Line { id: string; label: string; amount: string; note: string }
type Tab = CostingBucket | 'ship'
type Status = 'loading' | 'ok' | 'error' | 'unavailable'

const TABS: { key: Tab; label: string; hint: string }[] = [
  { key: 'ship', label: 'Shipping', hint: 'Orders not delivered yet. When one ships, set it to Shipped and paste the courier’s tracking number. It is saved on the order, and on PayPal when the order was paid there.' },
  { key: 'needs', label: 'Needs a cost', hint: 'Paid orders with no production cost yet. Enter what each one cost to make.' },
  { key: 'unpaid', label: 'Not paid yet', hint: 'Waiting for the customer’s payment. Add the cost once production starts.' },
  { key: 'done', label: 'Costed', hint: 'Orders from the last 45 days that have a cost. Correct a figure here if it was wrong.' },
]
const SHIP_LABEL: Record<ShippingStatus, string> = { in_production: 'In production', sample_sent: 'Sample sent (order not made yet)', shipped: 'Shipped', delivered: 'Delivered' }
const EMPTY: Record<Tab, string> = {
  ship: 'Every order is delivered. Nothing to ship.',
  needs: 'Every paid order has a cost. Nothing to do.',
  unpaid: 'No order is waiting for payment.',
  done: 'No costed order in the last 45 days.',
}

const toLines = (it: CostingItem): Line[] =>
  it.costs.length ? it.costs.map((c) => ({ id: c.id, label: c.label, amount: String(c.amount), note: c.note })) : [{ id: '', label: COST_LABELS[0], amount: '', note: '' }]
const pkr = (n: number) => `Rs ${Math.round(n).toLocaleString('en-PK')}`
const amountOf = (s: string) => Number(s.replace(/[,\s]/g, '')) || 0
const errorOf = (j: unknown, fallback: string): string => {
  const e = j && typeof j === 'object' ? (j as { error?: unknown }).error : null
  return typeof e === 'string' && e ? e : fallback
}

function ShippingRow({ item, onSaved }: { item: CostingItem; onSaved: (next: CostingItem | null, id: string) => void }) {
  const [production, setProduction] = useState<ShippingStatus>(() => ((SHIPPING_STATUSES as readonly string[]).includes(String(item.production)) ? (item.production as ShippingStatus) : 'in_production'))
  const [tracking, setTracking] = useState(item.tracking)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ bad: boolean; text: string } | null>(null)
  const dirty = production !== (item.production ?? 'in_production') || tracking.trim() !== item.tracking

  async function save() {
    setBusy(true); setMsg(null)
    const r = await fetch('/api/costing/shipping', postJson({ saleId: item.id, production, tracking })).catch(() => null)
    const j = r ? await r.json().catch(() => null) : null
    setBusy(false)
    if (!r || !r.ok) { setMsg({ bad: true, text: errorOf(j, 'The shipping status was not saved. Try again.') }); return }
    setMsg({ bad: false, text: j?.paypal ? `Saved. ${j.paypal}` : 'Saved.' })
    onSaved(j?.item ?? null, item.id)
  }

  return (
    <div className="mt-3 rounded-md border border-[#cfe9df] bg-[#f3faf7] p-2.5">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[13rem_1fr_auto] sm:items-center">
        <select aria-label="Shipping status" className={`${SELECT} w-full`} value={production} onChange={(e) => setProduction(e.target.value as ShippingStatus)}>
          {SHIPPING_STATUSES.map((s) => <option key={s} value={s}>{SHIP_LABEL[s]}</option>)}
        </select>
        <input aria-label="Tracking number" placeholder="Tracking number (DHL, UPS, FedEx…)" className={`${INPUT} font-mono`} value={tracking} onChange={(e) => setTracking(e.target.value)} />
        <button type="button" disabled={busy || !dirty} onClick={() => void save()} className={BTN_PLAIN}>
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Truck size={14} aria-hidden />}{busy ? 'Saving…' : 'Save shipping'}
        </button>
      </div>
      {item.shippedAt && <p className="mt-1 text-[11px] text-[#68737d]">Shipped {item.shippedAt}{item.tracking ? ` · tracking ${item.tracking}` : ''}{item.paypalTxns ? ' · on PayPal' : ''}</p>}
      {msg && <div className="mt-1"><Notice text={msg.text} bad={msg.bad} /></div>}
    </div>
  )
}

function OrderCard({ item, openLead, onSaved }: { item: CostingItem; openLead: (recordId: string) => void; onSaved: (next: CostingItem | null, id: string) => void }) {
  const [lines, setLines] = useState<Line[]>(() => toLines(item))
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [saved, setSaved] = useState(false)
  const total = lines.reduce((a, l) => a + amountOf(l.amount), 0)
  const set = (i: number, k: keyof Line, v: string) => { setSaved(false); setLines((ls) => ls.map((l, j) => (j === i ? { ...l, [k]: v } : l))) }

  async function save() {
    setBusy(true); setErr(''); setSaved(false)
    const r = await fetch('/api/costing', postJson({ saleId: item.id, costs: lines.filter((l) => l.amount.trim()) })).catch(() => null)
    const j = r ? await r.json().catch(() => null) : null
    setBusy(false)
    if (!r || !r.ok) { setErr(errorOf(j, 'The cost was not saved. Try again.')); return }
    setSaved(true)
    onSaved(j?.item ?? null, item.id)
  }

  const facts = ([['Size', item.size], ['Material', item.material], ['Printing', item.printing], ['Quantity', item.quantity]] as [string, string][]).filter(([, v]) => v && v.trim())

  return (
    <li className={`${CARD} p-4`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-[14px] font-semibold text-[#2f3941]">{item.customer || 'Customer'}{item.company ? <span className="font-normal text-[#68737d]"> · {item.company}</span> : null}</h2>
        <span className="text-[12px] text-[#68737d] tabular-nums">{item.orderDate}{item.country ? ` · ${item.country}` : ''}</span>
        {item.production && <Chip tone={item.production === 'delivered' ? 'green' : item.production === 'shipped' ? 'blue' : 'grey'}>{PRODUCTION_LABEL[item.production]}</Chip>}
        {item.leadId && <LeadLink id={item.leadId} openLead={openLead} className="ml-auto text-[12px] font-medium text-[#1f73b7] hover:underline" label={`Open the lead of ${item.customer || 'this order'}`}>Open lead</LeadLink>}
      </div>
      <p className="mt-1 text-[13px] text-[#2f3941]">{item.product || 'Packaging order'}</p>
      {facts.length > 0 && (
        <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[12px] text-[#49545c]">
          {facts.map(([k, v]) => <div key={k}><dt className="inline font-semibold">{k}:</dt> <dd className="inline">{v}</dd></div>)}
        </dl>
      )}
      {(item.reference || item.salesPerson) && <p className="mt-0.5 text-[11px] text-[#87929d]">{[item.reference ? `Ref: ${item.reference}` : '', item.salesPerson ? `Sold by ${item.salesPerson}` : ''].filter(Boolean).join(' · ')}</p>}

      <ShippingRow item={item} onSaved={onSaved} />

      {item.editable ? (
        <div className="mt-3 space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-1 gap-2 sm:grid-cols-[12rem_9rem_1fr_auto]">
              <input list="zd-cost-labels" aria-label="What the cost is for" className={INPUT} value={l.label} onChange={(e) => set(i, 'label', e.target.value)} />
              <input inputMode="decimal" aria-label="Amount in rupees" placeholder="Rs" className={`${INPUT} tabular-nums`} value={l.amount} onChange={(e) => set(i, 'amount', e.target.value)} />
              <input aria-label="Note" placeholder="Note (vendor, bill number)" className={INPUT} value={l.note} onChange={(e) => set(i, 'note', e.target.value)} />
              <button type="button" aria-label="Remove this line" title="Remove this line" onClick={() => { setSaved(false); setLines((ls) => ls.filter((_, j) => j !== i)) }}
                className="h-9 w-9 justify-self-start rounded-md inline-flex items-center justify-center text-[#68737d] hover:bg-[#fff0f1] hover:text-[#cc3340] outline-none focus-visible:ring-2 focus-visible:ring-[#cc3340]/40"><Trash2 size={15} aria-hidden /></button>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button type="button" onClick={() => { setSaved(false); setLines((ls) => [...ls, { id: '', label: COST_LABELS[ls.length] ?? 'Other', amount: '', note: '' }]) }} className={BTN_PLAIN}><Plus size={14} aria-hidden />Add a line</button>
            <span className="text-[13px] text-[#49545c]">Total <b className="tabular-nums text-[#2f3941]">{pkr(total)}</b></span>
            <span className="ml-auto flex items-center gap-2">
              {saved && <Notice text="Saved." />}
              <button type="button" disabled={busy} onClick={() => void save()} className={BTN_PRIMARY}>
                {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Save size={14} aria-hidden />}{busy ? 'Saving…' : 'Save cost'}
              </button>
            </span>
          </div>
          <Notice text={err} bad />
        </div>
      ) : (
        <p className="mt-3 text-[12px] text-[#68737d]">This order was costed in another currency. An admin can change it from Sales.</p>
      )}
    </li>
  )
}

export default function Costing({ openLead }: ZdScreenProps) {
  const [items, setItems] = useState<CostingItem[] | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [reason, setReason] = useState('')
  const [tab, setTab] = useState<Tab>('ship')
  const seq = useRef(0)

  const load = useCallback(async () => {
    const mine = ++seq.current
    const r = await fetch('/api/costing').catch(() => null)
    if (mine !== seq.current) return
    if (!r) { setStatus('error'); return }
    const j = await r.json().catch(() => null)
    if (mine !== seq.current) return
    if (r.status === 401 || r.status === 403) { setReason(errorOf(j, 'Costing is not open to this account.')); setStatus('unavailable'); return }
    if (!r.ok || !j || !Array.isArray(j.items)) { setStatus('error'); return }
    setItems(j.items as CostingItem[]); setStatus('ok')
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  const counts = useMemo(() => {
    const c: Record<Tab, number> = { ship: 0, needs: 0, unpaid: 0, done: 0 }
    for (const it of items ?? []) { c[it.bucket]++; if (it.production !== 'delivered') c.ship++ }
    return c
  }, [items])
  // Shipping: every order not delivered yet, whatever its costing state,
  // newest first. Ordered by date only, so a card stays where it is when its
  // status is saved; it leaves the list on Delivered and not before.
  const shown = useMemo(() => (tab === 'ship'
    ? (items ?? []).filter((it) => it.production !== 'delivered').sort((a, b) => b.orderDate.localeCompare(a.orderDate))
    : (items ?? []).filter((it) => it.bucket === tab)), [items, tab])

  const onSaved = (next: CostingItem | null, id: string) => setItems((list) => (list ?? []).flatMap((it) => (it.id !== id ? [it] : next ? [next] : [])))

  return (
    <main className="flex-1 min-w-0 overflow-y-auto bg-[#f8f9f9]">
      <datalist id="zd-cost-labels">{COST_LABELS.map((l) => <option key={l} value={l} />)}</datalist>
      <PageHead title="Costing" sub="Shipping status and tracking for every order, and what each one cost to make, in rupees."
        actions={<button type="button" onClick={() => { setStatus('loading'); void load() }} disabled={status === 'loading'} className={BTN_PLAIN}><RefreshCw size={14} aria-hidden />Refresh</button>} />
      <div className="px-6 pb-10">
        {status === 'unavailable' ? <Empty text={reason} /> : status === 'error' ? (
          <div className="space-y-3">
            <Empty text="The orders could not be loaded." />
            <button type="button" onClick={() => { setStatus('loading'); void load() }} className={BTN_PLAIN}>Try again</button>
          </div>
        ) : (
          <>
            <div role="tablist" aria-label="Orders" className="flex flex-wrap gap-1 border-b border-[#d8dcde]">
              {TABS.map((t) => (
                <button key={t.key} type="button" role="tab" aria-selected={tab === t.key} onClick={() => setTab(t.key)}
                  className={`-mb-px h-9 px-3 text-[13px] font-medium border-b-2 inline-flex items-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 ${tab === t.key ? 'border-[#1f73b7] text-[#1f73b7]' : 'border-transparent text-[#68737d] hover:text-[#2f3941]'}`}>
                  {t.label}
                  <span className={`min-w-[1.25rem] rounded px-1 text-center text-[11px] tabular-nums ${t.key === 'needs' && counts.needs > 0 ? 'bg-[#cc3340] text-white' : 'bg-[#e9ebed] text-[#49545c]'}`}>{items ? counts[t.key] : ''}</span>
                </button>
              ))}
            </div>
            <p className="mt-3 max-w-3xl text-[12px] text-[#68737d]">{TABS.find((t) => t.key === tab)?.hint}</p>
            {status === 'loading' && !items ? <p className="mt-4 text-[13px] text-[#68737d]">Loading…</p> : shown.length === 0 ? <div className="mt-4"><Empty text={EMPTY[tab]} /></div> : (
              <ul className="mt-4 max-w-4xl space-y-3">
                {shown.map((it) => <OrderCard key={`${it.id}-${it.updatedAt}`} item={it} openLead={openLead} onSaved={onSaved} />)}
              </ul>
            )}
          </>
        )}
      </div>
    </main>
  )
}
