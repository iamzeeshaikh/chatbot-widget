'use client'

// ZeeDesk: send a price quote from a lead's record.
//
// The form on the left, the email exactly as the customer will get it on the
// right: lib/pricequote.ts builds the preview here and the real email on the
// server from the same quote, so the two cannot differ. Sending goes from the
// agent's own mailbox, moves the lead to Quote Sent and records the value.
//
// Nothing is promised that the agent did not type. The "included" list starts
// without free shipping, the turnaround starts empty, and no line mentions a
// delivery time, a finish or a discount until somebody writes one for this
// order.

import { useEffect, useMemo, useState } from 'react'
import { Download, Loader2, Plus, Send, Trash2 } from 'lucide-react'
import { SITE_DOMAINS } from '@/lib/sitedomains'
import { matchSiteAlias } from '@/lib/sitealias'
import {
  QUOTE_CURRENCIES, blankItem, blankQuote, currencySymbol, dealValue, money, normalizeQuote, orderTotals,
  quoteHtml, quoteProblems, quoteTitle, type PriceQuote, type QuoteItem, type QuoteRow,
} from '@/lib/pricequote'
import { BTN_PLAIN, BTN_PRIMARY, CARD, Drawer, INPUT, LABEL, Notice, TEXTAREA, postJson } from '../ui'

interface Setup {
  name: string; siteId: string; siteName: string; toKnown: boolean; cc: string[]
  aliases: { email: string; displayName: string }[]; replyTo: { title: string } | null
}

const PLAIN = { plain: true } as const
const rowTotal = (r: QuoteRow) => (Number(r.quantity.replace(/[^0-9.]/g, '')) || 0) * (Number(r.unitPrice.replace(/[^0-9.]/g, '')) || 0)

export default function LeadQuote({ leadId, connectHref, onClose, onSent }: {
  leadId: string
  /** Where "Connect Gmail" goes when this account has no mailbox to send from. */
  connectHref: string
  onClose: () => void
  /** The quote went out: the record should be read again. */
  onSent: () => void
}) {
  const api = `/api/leads/${encodeURIComponent(leadId)}/price-quote`
  const key = `zd-quote-${leadId}`
  const [setup, setSetup] = useState<Setup | null>(null)
  const [loadErr, setLoadErr] = useState('')
  const [q, setQ] = useState<PriceQuote | null>(null)
  const [from, setFrom] = useState('')
  const [cc, setCc] = useState('')
  const [subject, setSubject] = useState('')
  const [attachPdf, setAttachPdf] = useState(true)
  const [busy, setBusy] = useState(false)
  const [pdfBusy, setPdfBusy] = useState(false)
  const [done, setDone] = useState(false)
  const [err, setErr] = useState('')
  /** The send failed because this account's Gmail connection has lapsed. */
  const [reconnect, setReconnect] = useState(false)

  useEffect(() => {
    let alive = true
    void (async () => {
      try {
        const res = await fetch(api)
        if (res.status === 401) { window.location.href = '/login'; return }
        const d = await res.json().catch(() => ({}))
        if (!alive) return
        if (!res.ok) { setLoadErr(d.error === 'Not allowed' ? 'You do not have permission to send a quote for this lead.' : d.error || 'This lead could not be loaded.'); return }
        const s: Setup = {
          name: String(d.name ?? ''), siteId: String(d.siteId ?? ''), siteName: String(d.siteName ?? ''), toKnown: !!d.toKnown,
          cc: Array.isArray(d.cc) ? d.cc.map(String) : [], aliases: Array.isArray(d.aliases) ? d.aliases : [], replyTo: d.replyTo ?? null,
        }
        // A quote left half-written on this lead comes back as it was.
        let saved: PriceQuote | null = null
        try { const raw = JSON.parse(localStorage.getItem(key) || 'null'); saved = raw ? normalizeQuote(raw, PLAIN) : null } catch { saved = null }
        // A UK site quotes in pounds unless the agent picks otherwise.
        const uk = /\.co\.uk$/i.test(SITE_DOMAINS[s.siteId] ?? '')
        setSetup(s)
        setQ(saved ?? { ...blankQuote(s.name, '', PLAIN), currency: uk ? 'GBP' : 'USD' })
        setFrom((matchSiteAlias(s.aliases, s.siteId, s.siteName) ?? s.aliases[0])?.email ?? '')
        setCc(s.cc.join(', '))
      } catch {
        if (alive) setLoadErr('This lead could not be loaded. Check your connection and try again.')
      }
    })()
    return () => { alive = false }
  }, [api, key])

  useEffect(() => {
    if (!q || done) return
    try { localStorage.setItem(key, JSON.stringify(q)) } catch { /* private window: the draft is simply not kept */ }
  }, [q, key, done])

  const set = (p: Partial<PriceQuote>) => setQ((x) => (x ? { ...x, ...p } : x))
  const setItem = (k: number, p: Partial<QuoteItem>) => setQ((x) => (x ? { ...x, items: x.items.map((it, n) => (n === k ? { ...it, ...p } : it)) } : x))
  const setRow = (k: number, i: number, p: Partial<QuoteRow>) => setQ((x) => (x ? { ...x, items: x.items.map((it, n) => (n === k ? { ...it, rows: it.rows.map((r, m) => (m === i ? { ...r, ...p } : r)) } : it)) } : x))

  const html = useMemo(() => (q ? quoteHtml(q, { pdf: attachPdf }) : ''), [q, attachPdf])
  const problems = q ? quoteProblems(q) : []
  const totals = q ? orderTotals(q) : []
  const value = q ? dealValue(q) : 0
  const defaultSubject = q && setup ? `Price quote — ${quoteTitle(q) || 'your order'} - ${setup.siteName}` : ''

  async function send() {
    if (!q || !setup || busy || done) return
    setBusy(true); setErr(''); setReconnect(false)
    try {
      const res = await fetch(api, postJson({ quote: q, attachPdf, from, cc, subject: subject.trim() || (setup.replyTo ? '' : defaultSubject) }))
      const d = await res.json().catch(() => ({}))
      // A lapsed Gmail connection also answers 401; only a lapsed sign-in goes to the sign-in page.
      if (res.status === 401 && !d.needsReconnect) { window.location.href = '/login'; return }
      if (!res.ok) {
        setReconnect(!!d.needsReconnect)
        setErr(d.needsReconnect ? 'Your Gmail connection has expired. Reconnect Gmail, then send the quote again.' : d.error === 'Not allowed' ? 'You do not have permission to send a quote for this lead.' : d.error || 'The quote was not sent.')
        return
      }
      try { localStorage.removeItem(key) } catch { /* nothing was kept */ }
      setDone(true)
      onSent()
    } catch {
      setErr('The quote was not sent. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  async function downloadPdf() {
    if (!q || pdfBusy) return
    setPdfBusy(true); setErr(''); setReconnect(false)
    try {
      const res = await fetch(`${api}/pdf`, postJson({ quote: q }))
      if (!res.ok) { const d = await res.json().catch(() => ({})); setErr(d.error && d.error !== 'Not allowed' ? d.error : 'The PDF could not be made.'); return }
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'Price Quotation.pdf'
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url; a.download = name
      document.body.appendChild(a); a.click(); a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 5000)
    } catch {
      setErr('The PDF could not be made. Check your connection and try again.')
    } finally {
      setPdfBusy(false)
    }
  }

  const ready = !!setup && !!q
  const noMailbox = !!setup && setup.aliases.length === 0
  const canSend = ready && !busy && !done && problems.length === 0 && !!from && !!setup?.toKnown

  const footer = done ? (
    <>
      <span role="status" className="mr-auto text-[12px] text-[#038153]">The quote was sent. The lead is now at Quote Sent.</span>
      <button type="button" onClick={onClose} className={BTN_PRIMARY}>Done</button>
    </>
  ) : (
    <>
      <div className="mr-auto min-w-0">
        {err ? (
          <div className="flex flex-wrap items-baseline gap-x-2">
            <Notice text={err} bad />
            {reconnect && <a href={connectHref} className="text-[12px] font-semibold text-[#1f73b7] underline">Reconnect Gmail</a>}
          </div>
        ) : ready && problems.length > 0 ? <Notice text={`Still needed: ${problems.join(' and ')}.`} /> : null}
      </div>
      <button type="button" onClick={onClose} disabled={busy} className={BTN_PLAIN}>Cancel</button>
      <button type="button" onClick={() => void downloadPdf()} disabled={!ready || pdfBusy || problems.length > 0} className={BTN_PLAIN}>
        {pdfBusy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Download size={14} aria-hidden />}{pdfBusy ? 'Making the PDF…' : 'Download PDF'}
      </button>
      <button type="button" onClick={() => void send()} disabled={!canSend} className={BTN_PRIMARY}>
        {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Send size={14} aria-hidden />}{busy ? 'Sending…' : 'Send quote'}
      </button>
    </>
  )

  return (
    <Drawer title="Send price quote" onClose={onClose} width={1120} footer={footer}>
      {loadErr ? <Notice text={loadErr} bad /> : !setup || !q ? (
        <p role="status" className="text-[13px] text-[#68737d]">Loading the lead…</p>
      ) : (
        <div className="grid gap-5 min-[900px]:grid-cols-2">
          <div className="space-y-3 min-w-0">
            <p className="text-[12px] text-[#68737d]">
              To {setup.name || 'the customer'} · {setup.siteName}{setup.replyTo ? ' · sent as a reply in the customer’s email thread' : ''}
            </p>
            {!setup.toKnown && <Notice text="This lead has no email address on file. Add one under Customer before sending a quote." bad />}
            {noMailbox && (
              <p role="alert" className="rounded-md border border-[#f1dfb4] bg-[#fff8e6] px-3 py-2 text-[12px] text-[#703815]">
                Your Gmail is not connected, so the quote has no mailbox to go from. <a href={connectHref} className="font-semibold underline">Connect Gmail</a>, then open this again. You can still download the PDF.
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="zq-from" className={LABEL}>From</label>
                <select id="zq-from" className={`${INPUT} cursor-pointer`} value={from} onChange={(e) => setFrom(e.target.value)} disabled={noMailbox || done}>
                  {noMailbox && <option value="">No mailbox connected</option>}
                  {setup.aliases.map((a) => <option key={a.email} value={a.email}>{a.email}</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="zq-cc" className={LABEL}>Cc (the customer’s colleagues)</label>
                <input id="zq-cc" className={INPUT} value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Nobody" aria-describedby="zq-cc-help" />
              </div>
            </div>
            <p id="zq-cc-help" className="-mt-1.5 text-[11px] text-[#87929d]">Only people the customer copied, or others at the customer’s own company, are kept on Cc.</p>
            {!setup.replyTo && (
              <div>
                <label htmlFor="zq-subject" className={LABEL}>Subject</label>
                <input id="zq-subject" className={INPUT} value={subject} maxLength={200} onChange={(e) => setSubject(e.target.value)} placeholder={defaultSubject} />
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="zq-name" className={LABEL}>Greeting name</label>
                <input id="zq-name" className={INPUT} value={q.greetingName} onChange={(e) => set({ greetingName: e.target.value })} />
              </div>
              <div>
                <label htmlFor="zq-cur" className={LABEL}>Currency</label>
                <select id="zq-cur" className={`${INPUT} cursor-pointer`} value={q.currency} onChange={(e) => set({ currency: e.target.value })}>
                  {QUOTE_CURRENCIES.map((c) => <option key={c} value={c}>{c} ({currencySymbol(c).trim()})</option>)}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="zq-intro" className={LABEL}>Opening line</label>
              <input id="zq-intro" className={INPUT} value={q.intro} onChange={(e) => set({ intro: e.target.value })} />
            </div>

            {q.items.map((it, k) => (
              <fieldset key={k} className={`${CARD} bg-[#f8f9f9] p-3 space-y-2`}>
                <legend className="sr-only">Product {k + 1}</legend>
                <div className="flex items-end gap-2">
                  <div className="flex-1 min-w-0">
                    <label htmlFor={`zq-prod-${k}`} className={LABEL}>Product{q.items.length > 1 ? ` ${k + 1}` : ''}</label>
                    <input id={`zq-prod-${k}`} className={INPUT} value={it.product} onChange={(e) => setItem(k, { product: e.target.value })} placeholder="Product name, for example Custom Mailer Boxes" />
                  </div>
                  {q.items.length > 1 && (
                    <button type="button" onClick={() => set({ items: q.items.filter((_, n) => n !== k) })} className={BTN_PLAIN} aria-label={`Remove product ${k + 1}`}><Trash2 size={14} aria-hidden />Remove</button>
                  )}
                </div>
                <div>
                  <label htmlFor={`zq-opt-${k}`} className={LABEL}>Option (optional)</label>
                  <input id={`zq-opt-${k}`} className={INPUT} value={it.option ?? ''} maxLength={80} onChange={(e) => setItem(k, { option: e.target.value })} placeholder="For example Option A" aria-describedby={`zq-opt-help-${k}`} />
                  <p id={`zq-opt-help-${k}`} className="mt-1 text-[11px] text-[#87929d]">Products under different options are alternatives, so they are never added into one total.</p>
                </div>
                <div>
                  <label htmlFor={`zq-specs-${k}`} className={LABEL}>Specifications (one per line)</label>
                  <textarea id={`zq-specs-${k}`} className={TEXTAREA} rows={3} value={it.specs} onChange={(e) => setItem(k, { specs: e.target.value })} placeholder={'Size\nMaterial\nPrinting'} />
                </div>
                <table className="w-full text-[13px]">
                  <thead>
                    <tr className="text-left text-[11px] uppercase tracking-wide text-[#68737d]">
                      <th scope="col" className="pb-1 pr-2 font-semibold">Quantity</th>
                      <th scope="col" className="pb-1 pr-2 font-semibold">Unit price ({currencySymbol(q.currency).trim()})</th>
                      <th scope="col" className="pb-1 pr-2 font-semibold text-right">Total</th>
                      <th scope="col"><span className="sr-only">Remove</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {it.rows.map((r, i) => {
                      const total = rowTotal(r)
                      return (
                        <tr key={i}>
                          <td className="py-1 pr-2"><input aria-label={`Quantity, row ${i + 1}`} className={INPUT} inputMode="numeric" value={r.quantity} onChange={(e) => setRow(k, i, { quantity: e.target.value })} placeholder="500" /></td>
                          <td className="py-1 pr-2"><input aria-label={`Unit price, row ${i + 1}`} className={INPUT} inputMode="decimal" value={r.unitPrice} onChange={(e) => setRow(k, i, { unitPrice: e.target.value })} placeholder="0.00" /></td>
                          <td className="py-1 pr-2 text-right tabular-nums font-medium">{total ? money(Math.round(total * 100) / 100, q.currency) : '-'}</td>
                          <td className="py-1 w-8">
                            {it.rows.length > 1 && (
                              <button type="button" onClick={() => setItem(k, { rows: it.rows.filter((_, n) => n !== i) })} aria-label={`Remove row ${i + 1}`}
                                className="w-7 h-7 rounded flex items-center justify-center text-[#68737d] hover:bg-[#e9ebed] hover:text-[#cc3340] outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40"><Trash2 size={14} aria-hidden /></button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                <button type="button" onClick={() => setItem(k, { rows: [...it.rows, { quantity: '', unitPrice: '' }] })} className={BTN_PLAIN}><Plus size={14} aria-hidden />Add a quantity</button>
              </fieldset>
            ))}
            <button type="button" disabled={q.items.length >= 15} onClick={() => set({ items: [...q.items, blankItem()] })} className={`${BTN_PLAIN} w-full justify-center`}><Plus size={14} aria-hidden />Add another product</button>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[#49545c]">
              <label className="inline-flex items-center gap-1.5 select-none font-medium text-[#2f3941]">
                <input type="checkbox" checked={q.showTotal !== false} onChange={(e) => set({ showTotal: e.target.checked })} />Show the order total
              </label>
              {totals.map((t) => <span key={t.label || 'all'}>{t.label ? `Total, ${t.label}` : `Order total (${t.count} products)`}: <b className="tabular-nums">{money(t.total, q.currency)}</b></span>)}
              {q.showTotal !== false && totals.length === 0 && q.items.length > 1 && <span>No total is shown, because a product has more than one quantity.</span>}
            </div>

            <div>
              <label htmlFor="zq-inc" className={LABEL}>Included (one per line)</label>
              <textarea id="zq-inc" className={TEXTAREA} rows={3} value={q.included} onChange={(e) => set({ included: e.target.value })} aria-describedby="zq-inc-help" />
              <p id="zq-inc-help" className="mt-1 text-[11px] text-[#87929d]">Only list what has been agreed for this order. Shipping terms and finishes are added here when they are confirmed.</p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="zq-turn" className={LABEL}>Turnaround (optional)</label>
                <input id="zq-turn" className={INPUT} value={q.turnaround} onChange={(e) => set({ turnaround: e.target.value })} placeholder="Leave empty unless confirmed" />
              </div>
              <div>
                <label htmlFor="zq-valid" className={LABEL}>Valid for</label>
                <input id="zq-valid" className={INPUT} value={q.validity} onChange={(e) => set({ validity: e.target.value })} />
              </div>
            </div>
            <div>
              <label htmlFor="zq-close" className={LABEL}>Closing line</label>
              <textarea id="zq-close" className={TEXTAREA} rows={2} value={q.closing} onChange={(e) => set({ closing: e.target.value })} />
            </div>
            <label className="inline-flex items-center gap-1.5 select-none text-[13px] text-[#2f3941]">
              <input type="checkbox" checked={attachPdf} onChange={(e) => setAttachPdf(e.target.checked)} />Attach the quotation as a PDF
            </label>
            <p className="text-[12px] text-[#68737d]">
              Sending moves this lead to Quote Sent and records {value ? money(value, q.currency) : 'the first total of each product'} as the deal value. If the customer does not answer, the assistant sends the first follow-up the next day, when it is switched on. Your email signature is added automatically.
            </p>
          </div>

          <section aria-label="Preview" className="min-w-0">
            <h3 className={LABEL}>Preview: what the customer receives{cc.trim() ? ` (Cc ${cc.trim()})` : ''}</h3>
            <div className={`${CARD} p-4`}>
              {/* The same function builds the real email on the server, and it escapes every typed value. */}
              <div className="text-[14px] leading-relaxed text-[#2f3941] break-words overflow-x-auto" dangerouslySetInnerHTML={{ __html: html }} />
              <p className="mt-2 text-[12px] text-[#87929d]">Followed by your email signature{attachPdf ? ', with the quotation PDF attached' : ''}.</p>
            </div>
          </section>
        </div>
      )}
    </Drawer>
  )
}
