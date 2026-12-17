// The owner's evening email — the words, pure (scripts/ownerdigest.test.ts).
//
// Owner, 2026-12-18: every evening, by EMAIL (even when he has push), what
// needs a person on each desk: customers nobody has taken, customers waiting
// for a reply, bot drafts nobody has sent, quotes that can close, and invoices
// still unpaid 48 h after they went out — per agent. One email per desk
// (packaging and ZeeDesk), never sports. Built from the same Opportunities
// lists the page shows, so the email and the screen cannot disagree.

export const DIGEST_HOUR = 20
export const INVOICE_UNPAID_H = 48
export const LIST_MAX = 12

export interface DigestItem {
  id: string
  name: string
  siteName: string
  owner: string | null
  ownerName: string
  hours?: number
  quote?: number | null
  invoice?: { label: string; amount: number | null; sentAt: string } | null
  draftAt?: string
}

export interface DigestInput {
  desk: string
  base: string
  now: Date
  waiting: DigestItem[]
  noHuman: DigestItem[]
  drafts: DigestItem[]
  hot: DigestItem[]
  invoices: DigestItem[]
}

export interface DigestOut { subject: string; text: string; html: string; counts: Record<string, number> }

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] as string))
const hrs = (h?: number) => (h === undefined ? '' : h < 48 ? `${Math.floor(h)} h` : `${Math.floor(h / 24)} days`)
const usd = (n: number | null | undefined) => (n ? `$${Math.round(n).toLocaleString('en-US')}` : '')

/** Invoices whose newest send is at least 48 h old. */
export function unpaidOver48h(items: DigestItem[], now: Date): DigestItem[] {
  return items.filter((i) => i.invoice?.sentAt && now.getTime() - new Date(i.invoice.sentAt).getTime() >= INVOICE_UNPAID_H * 3_600_000)
}

function byAgent(items: DigestItem[]): [string, DigestItem[]][] {
  const m = new Map<string, DigestItem[]>()
  for (const i of items) {
    const k = i.owner ? i.ownerName || i.owner : 'Unassigned'
    m.set(k, [...(m.get(k) ?? []), i])
  }
  return [...m.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
}

export function buildDigest(i: DigestInput): DigestOut {
  const unassigned = [...i.waiting, ...i.noHuman].filter((x) => !x.owner)
  const seen = new Set<string>()
  const unassignedU = unassigned.filter((x) => (seen.has(x.id) ? false : (seen.add(x.id), true)))
  const unpaid = unpaidOver48h(i.invoices, i.now)
  const counts = { unassigned: unassignedU.length, waiting: i.waiting.length, noHuman: i.noHuman.length, drafts: i.drafts.length, hot: i.hot.length, unpaid48: unpaid.length }
  const link = (x: DigestItem) => `${i.base}/leads/${encodeURIComponent(x.id)}`
  const line = (x: DigestItem, extra: string) => `${x.name} (${x.siteName})${extra ? ` — ${extra}` : ''}`

  type Section = { title: string; empty: string; items: DigestItem[]; extra: (x: DigestItem) => string; grouped: boolean }
  const sections: Section[] = [
    { title: `Unassigned customers waiting (${unassignedU.length})`, empty: 'None — every waiting customer has an owner.', items: unassignedU, extra: (x) => (x.hours !== undefined ? `waiting ${hrs(x.hours)}` : ''), grouped: false },
    { title: `Customers waiting for a reply (${i.waiting.length})`, empty: 'None.', items: i.waiting, extra: (x) => `waiting ${hrs(x.hours)}`, grouped: true },
    { title: `New leads only the bot has answered (${i.noHuman.length})`, empty: 'None.', items: i.noHuman, extra: (x) => `came in ${hrs(x.hours)} ago`, grouped: true },
    { title: `Bot drafts not sent yet (${i.drafts.length})`, empty: 'None.', items: i.drafts, extra: (x) => (x.draftAt ? `drafted ${hrs((i.now.getTime() - new Date(x.draftAt).getTime()) / 3_600_000)} ago` : ''), grouped: true },
    { title: `Quotes that can close this month (${i.hot.length})`, empty: 'None.', items: i.hot, extra: (x) => usd(x.quote), grouped: true },
    { title: `Invoices unpaid 48 h after sending (${unpaid.length})`, empty: 'None.', items: unpaid, extra: (x) => [x.invoice?.label, usd(x.invoice?.amount ?? null), x.invoice?.sentAt ? `sent ${hrs((i.now.getTime() - new Date(x.invoice.sentAt).getTime()) / 3_600_000)} ago` : ''].filter(Boolean).join(', '), grouped: true },
  ]

  const text: string[] = [`${i.desk} — evening report`, '']
  const html: string[] = [`<div style="font-family:Arial,sans-serif;font-size:14px;color:#222"><h2 style="margin:0 0 8px">${esc(i.desk)} — evening report</h2>`]
  const summary = `Unassigned ${counts.unassigned} · Waiting ${counts.waiting} · Bot only ${counts.noHuman} · Drafts unsent ${counts.drafts} · Can close ${counts.hot} · Unpaid 48 h+ ${counts.unpaid48}`
  text.push(summary, '')
  html.push(`<p style="margin:0 0 12px;color:#555">${esc(summary)}</p>`)
  for (const s of sections) {
    text.push(s.title.toUpperCase())
    html.push(`<h3 style="margin:16px 0 4px;font-size:15px">${esc(s.title)}</h3>`)
    if (s.items.length === 0) { text.push(s.empty, ''); html.push(`<p style="margin:0;color:#777">${esc(s.empty)}</p>`); continue }
    const groups: [string, DigestItem[]][] = s.grouped ? byAgent(s.items) : [['', s.items]]
    for (const [agent, list] of groups) {
      if (agent) { text.push(`  ${agent}: ${list.length}`); html.push(`<p style="margin:6px 0 2px"><b>${esc(agent)}</b>: ${list.length}</p>`) }
      html.push('<ul style="margin:0 0 4px 18px;padding:0">')
      for (const x of list.slice(0, LIST_MAX)) {
        text.push(`   - ${line(x, s.extra(x))}  ${link(x)}`)
        html.push(`<li><a href="${esc(link(x))}">${esc(x.name)}</a> <span style="color:#666">(${esc(x.siteName)})${s.extra(x) ? ` — ${esc(s.extra(x))}` : ''}</span></li>`)
      }
      if (list.length > LIST_MAX) { text.push(`   … and ${list.length - LIST_MAX} more`); html.push(`<li style="color:#666">… and ${list.length - LIST_MAX} more</li>`) }
      html.push('</ul>')
    }
    text.push('')
  }
  text.push(`Open the Opportunities screen: ${i.base}/opportunities`)
  html.push(`<p style="margin-top:16px"><a href="${esc(i.base)}/opportunities">Open Opportunities</a></p><p style="color:#888;font-size:12px">Sent every evening at 20:00 PKT. Automatic report.</p></div>`)
  const total = counts.unassigned + counts.waiting + counts.drafts + counts.unpaid48
  return {
    subject: `${i.desk} evening: ${counts.unassigned} unassigned, ${counts.waiting} waiting for a reply, ${counts.drafts} drafts unsent, ${counts.hot} can close, ${counts.unpaid48} unpaid 48h+${total === 0 ? ' — all clear' : ''}`,
    text: text.join('\n'), html: html.join(''), counts,
  }
}
