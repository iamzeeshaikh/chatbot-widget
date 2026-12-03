'use client'

// ZeeDesk: Opportunities. Which deals can close, read off what the customer
// and the agent actually wrote: who is waiting on us, which invoices are
// unpaid, which quotes can close this month and which older ones are worth
// another try, with this month's figures, the team's leaderboard, the sales
// booked this month and what the follow-ups brought back.
//
//   GET /api/opportunities[?fresh=1]     the strip, the lists, the leaderboard, the won list
//   GET /api/opportunities/followups     follow-ups sent and the replies they got
//
// Read-only. Every row opens the lead's record, where the work happens. The
// server decides what this member sees (own workspace, own sites, hidden
// contacts); nothing here filters or widens a list.

import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { CRM_STAGE_LABEL } from '@/lib/crm'
import { formatDate, formatDateTime, timeAgo } from '@/lib/datetime'
import type { LeaderRow, OppItem, OpportunitiesResult, WonItem } from '@/lib/opportunityload'
import type { FollowUpStats, ReplyMood } from '@/lib/followupstats'
import {
  Avatar, Chip, Drawer, Empty, LeadLink, Notice, PageHead, Table, short,
  BTN_PLAIN, CARD,
  type ZdScreenProps,
} from '../ui'

type Status = 'loading' | 'ok' | 'error' | 'unavailable' | 'own-leads'
type ListKey = 'waiting' | 'nohuman' | 'drafts' | 'invoices' | 'hot' | 'older'
type FocusKind = 'won' | 'pipeline' | 'hot' | 'waiting' | 'nohuman' | 'drafts'

const LISTS: { key: ListKey; label: string; hint: string; empty: string; urgent?: boolean }[] = [
  { key: 'waiting', label: 'Waiting on us', urgent: true,
    hint: 'The customer wrote last and nobody has answered yet. Longest wait first; red after 24 hours.',
    empty: 'Nobody is waiting for a reply.' },
  { key: 'nohuman', label: 'No reply from a person', urgent: true,
    hint: 'New leads from the last 14 days that only the assistant has written to. No email, WhatsApp, call or chat reply from a person yet.',
    empty: 'Every new lead has had a reply from a person.' },
  { key: 'drafts', label: 'Draft to send', urgent: true,
    hint: 'The assistant wrote the first reply and left it on the record. Nobody has sent it, so the customer has heard nothing. Open the lead, check the draft and send it.',
    empty: 'No draft is waiting to be sent.' },
  { key: 'invoices', label: 'Invoice due',
    hint: 'An invoice or payment link went out and no paid sale matches it yet. Newest first.',
    empty: 'No unpaid invoices.' },
  { key: 'hot', label: 'Can close this month',
    hint: 'A price went out and the customer answered it with a sign they want to buy, in the last two weeks.',
    empty: 'No quote looks ready to close right now.' },
  { key: 'older', label: 'Older',
    hint: 'Leads from before this month that are still open, where the customer did reply at some point. Biggest quotes first.',
    empty: 'Nothing older to pick up again.' },
]

const HEADS: Record<ListKey, string[]> = {
  waiting: ['Lead', 'Waiting', 'Owner', 'Stage', 'Last from the customer'],
  nohuman: ['Lead', 'Since it arrived', 'Owner', 'Stage', 'Last from the customer'],
  drafts: ['Lead', 'Draft waiting', 'Owner', 'Stage', 'Last from the customer'],
  invoices: ['Lead', 'Invoice', 'Amount', 'Owner', 'Stage', 'Last from the customer'],
  hot: ['Lead', 'Why it can close', 'Quote', 'Owner', 'Stage', 'Last from the customer'],
  older: ['Lead', 'Quote', 'Owner', 'Stage', 'Last from the customer'],
}

const FOCUS_LABEL: Record<FocusKind, string> = {
  won: 'Won this month',
  pipeline: 'Pipeline: hot quotes and unpaid invoices',
  hot: 'Can close this month',
  waiting: 'Customers waiting on us',
  nohuman: 'New leads with no reply from a person',
  drafts: 'Drafts waiting to be sent',
}

const MOOD: Record<ReplyMood, { label: string; tone: 'green' | 'amber' | 'red' }> = {
  interested: { label: 'Interested', tone: 'green' },
  later: { label: 'Will get back', tone: 'amber' },
  no: { label: 'Said no', tone: 'red' },
}

const LINK = 'text-left font-medium text-[#1f73b7] hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded'
const NUM_BTN = 'rounded px-1.5 py-0.5 tabular-nums hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40'
const cell = 'px-4 py-2.5 align-top text-[#49545c]'
const TH = 'px-4 py-2 font-semibold whitespace-nowrap text-[11px] uppercase tracking-wide text-[#68737d]'
const FAINT = 'text-[#87929d]'

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`
const money = (amount: number, currency: string) => (currency === 'USD' ? usd(amount) : `${currency} ${amount.toLocaleString('en-US')}`)
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

function waitLong(hours: number): string {
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`
  if (hours < 48) return plural(Math.round(hours), 'hour')
  return plural(Math.floor(hours / 24), 'day')
}

export default function Opportunities({ me, openLead }: ZdScreenProps) {
  const [data, setData] = useState<OpportunitiesResult | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [tab, setTab] = useState<ListKey>('waiting')
  const [allOlder, setAllOlder] = useState(false)
  const [focus, setFocus] = useState<{ agent: string; kind: FocusKind } | null>(null)
  // Only the newest request may paint.
  const seq = useRef(0)

  const load = useCallback(async (fresh = false) => {
    const mine = ++seq.current
    const res = await fetch(`/api/opportunities${fresh ? '?fresh=1' : ''}`).catch(() => null)
    if (mine !== seq.current) return
    if (!res) { setError('Could not reach the server. Check your connection and try again.'); setStatus('error'); return }
    if (res.status === 401) { window.location.href = '/login'; return }
    const body = await res.json().catch(() => null)
    if (mine !== seq.current) return
    if (res.status === 403) { setStatus(body?.ownLeadsOnly ? 'own-leads' : 'unavailable'); return }
    if (!res.ok || !body) { setError('Opportunities could not be loaded. Try again in a moment.'); setStatus('error'); return }
    setData(body as OpportunitiesResult)
    setStatus('ok'); setError('')
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  const refresh = async () => { setRefreshing(true); await load(true); setRefreshing(false) }

  const nameOf = useCallback((key: string) => {
    if (!key) return 'Unassigned'
    return data?.leaderboard.find((r) => r.agent === key)?.name || short(key) || 'Unassigned'
  }, [data])

  const sub = status === 'ok' && data
    ? `${data.monthLabel} · updated ${timeAgo(data.generatedAt)}`
    : 'Which deals can close, and who is waiting on us'

  let body: React.ReactNode
  if (status === 'unavailable') {
    body = <Empty text="Opportunities are not available for this workspace." />
  } else if (status === 'own-leads') {
    body = <Empty text="This screen covers everyone's leads, so it is not shown on your account. Your own leads are in Leads and Pipeline." />
  } else if (status === 'error') {
    body = (
      <div className="rounded-lg border border-[#d8dcde] bg-[#f8f9f9] px-5 py-8 text-center" role="alert">
        <p className="text-[13px] text-[#68737d] mb-3">{error || 'Opportunities could not be loaded.'}</p>
        <button type="button" className={BTN_PLAIN} onClick={() => { setStatus('loading'); void load(true) }}><RefreshCw size={14} aria-hidden />Try again</button>
      </div>
    )
  } else if (status === 'loading' || !data) {
    body = (
      <div aria-busy="true" aria-label="Loading opportunities">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-[84px] rounded-lg bg-[#e9ebed] animate-pulse" />)}
        </div>
        <p className="text-[12px] text-[#68737d]">Reading the quotes, replies and invoices of the last three months. The first load can take a little while.</p>
      </div>
    )
  } else {
    const s = data.strip
    const lists: Record<ListKey, OppItem[]> = {
      waiting: data.waiting, nohuman: data.noHuman ?? [], drafts: data.drafts ?? [],
      invoices: data.invoices, hot: data.hot, older: data.older,
    }
    const current = LISTS.find((l) => l.key === tab) ?? LISTS[0]
    const items = lists[current.key]
    const shown = current.key === 'older' && !allOlder ? items.slice(0, 25) : items
    const month = data.monthLabel.split(' ')[0]
    const left = [
      data.excluded.restricted ? `${plural(data.excluded.restricted, 'alcohol or religious order')} (decline those)` : '',
      data.excluded.notALead ? `${data.excluded.notALead} marked not a lead` : '',
      data.excluded.ownTests ? `${plural(data.excluded.ownTests, 'test lead')} from our own addresses` : '',
    ].filter(Boolean)

    body = (
      <div className="space-y-5">
        {data.truncated && <Notice text="Some history was left out because a row limit was reached, so the oldest weeks may be incomplete." />}

        {/* This month */}
        <div className={`${CARD} grid grid-cols-2 lg:grid-cols-4 divide-x divide-[#e9ebed] overflow-hidden`} role="group" aria-label={`${data.monthLabel} at a glance`}>
          <Tile label={`Booked in ${month}`} value={usd(s.bookedUsd)} sub={`${plural(s.bookedCount, 'sale')} recorded this month`} />
          <Tile label="Invoices due" value={usd(s.invoicesDueUsd)} sub={`${s.invoicesDueCount} sent, not paid`} tone={s.invoicesDueCount ? 'warn' : undefined} />
          <Tile label="Hot quotes" value={usd(s.hotUsd)} sub={`${s.hotCount} can close this month`} />
          <Tile label="Waiting on us" value={String(s.waitingCount)}
            sub={`${s.waitingOver24 ? `${s.waitingOver24} over 24 hours` : 'None over 24 hours'} · ${s.noHumanCount ?? 0} new with no reply from a person`}
            tone={s.waitingOver24 || s.noHumanCount ? 'bad' : undefined} />
        </div>

        {/* The lists */}
        <section aria-label="Opportunity lists">
          <div role="tablist" aria-label="Opportunity lists" className="flex flex-wrap gap-x-1 border-b border-[#d8dcde]">
            {LISTS.map((l) => {
              const on = l.key === current.key
              const n = lists[l.key].length
              return (
                <button key={l.key} type="button" role="tab" id={`zd-opp-tab-${l.key}`} aria-selected={on} aria-controls="zd-opp-panel"
                  onClick={() => setTab(l.key)}
                  className={`-mb-px h-9 px-3 border-b-2 text-[13px] font-medium inline-flex items-center gap-1.5 rounded-t outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 ${on ? 'border-[#1f73b7] text-[#144a75]' : 'border-transparent text-[#49545c] hover:text-[#2f3941] hover:border-[#c2c8cc]'}`}>
                  {l.label}
                  <span className={`tabular-nums text-[12px] ${n > 0 && l.urgent ? 'font-semibold text-[#cc3340]' : 'text-[#68737d]'}`}>{n}</span>
                </button>
              )
            })}
          </div>
          <div role="tabpanel" id="zd-opp-panel" aria-labelledby={`zd-opp-tab-${current.key}`} className="pt-3">
            <p className="mb-3 text-[12px] text-[#68737d]">{current.hint}</p>
            {items.length === 0 ? <Empty text={current.empty} /> : (
              <>
                <Table head={HEADS[current.key]}>
                  {shown.map((i) => <OppRow key={i.id} kind={current.key} item={i} openLead={openLead} />)}
                </Table>
                {current.key === 'older' && items.length > 25 && !allOlder && (
                  <button type="button" className={`${BTN_PLAIN} mt-3`} onClick={() => setAllOlder(true)}>Show all {items.length}</button>
                )}
              </>
            )}
          </div>
        </section>

        {/* Leaderboard */}
        <section className={CARD} aria-label="Leaderboard">
          <div className="px-4 py-3 border-b border-[#e9ebed]">
            <h2 className="text-[14px] font-semibold text-[#2f3941]">Leaderboard, {data.monthLabel}</h2>
            <p className="text-[12px] text-[#68737d]">Press a number to see the leads behind it. Won is sales recorded this month. Pipeline is hot quotes plus unpaid invoices on that person&apos;s leads.</p>
          </div>
          {data.leaderboard.length === 0 ? (
            <p className="px-4 py-6 text-center text-[13px] text-[#68737d]">Nobody is on the leaderboard yet. Team members show here as soon as they are added.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="bg-[#f8f9f9] text-left">
                    <th className={TH}>Agent</th>
                    <th className={`${TH} text-right`}>Won</th>
                    <th className={`${TH} text-right`}>Won $</th>
                    <th className={`${TH} text-right`}>Pipeline $</th>
                    <th className={`${TH} text-right`}>Hot</th>
                    <th className={`${TH} text-right`}>Waiting</th>
                    <th className={`${TH} text-right`} title="New leads only the assistant has answered">No reply yet</th>
                    <th className={`${TH} text-right`} title="Drafts on their leads that nobody has sent">Drafts to send</th>
                  </tr>
                </thead>
                <tbody>
                  {data.leaderboard.map((r, i) => (
                    <tr key={r.agent || '__none'} className="border-t border-[#e9ebed]">
                      <td className="px-4 py-2 whitespace-nowrap">
                        <span className="inline-flex items-center gap-2">
                          <span className={`w-4 text-right tabular-nums text-[12px] ${FAINT}`}>{i + 1}</span>
                          {r.agent ? <Avatar label={r.name} tone="agent" size={22} /> : null}
                          <span className={r.agent ? 'font-medium text-[#2f3941]' : FAINT}>{r.name}</span>
                        </span>
                      </td>
                      <BoardCell row={r} kind="won" value={r.wonCount} text={String(r.wonCount)} onOpen={setFocus} />
                      <BoardCell row={r} kind="won" value={r.wonUsd} text={usd(r.wonUsd)} onOpen={setFocus} strong />
                      <BoardCell row={r} kind="pipeline" value={r.pipelineUsd} text={usd(r.pipelineUsd)} onOpen={setFocus} />
                      <BoardCell row={r} kind="hot" value={r.hot} text={String(r.hot)} onOpen={setFocus} />
                      <BoardCell row={r} kind="waiting" value={r.waiting} text={String(r.waiting)} onOpen={setFocus} bad />
                      <BoardCell row={r} kind="nohuman" value={r.noHuman ?? 0} text={String(r.noHuman ?? 0)} onOpen={setFocus} bad />
                      <BoardCell row={r} kind="drafts" value={r.drafts ?? 0} text={String(r.drafts ?? 0)} onOpen={setFocus} bad />
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Won this month */}
        <section aria-label={`Won in ${month}`}>
          <h2 className="mb-2 text-[14px] font-semibold text-[#2f3941]">Won in {month}<span className="font-normal tabular-nums text-[#68737d]"> ({data.won.length})</span></h2>
          {data.won.length === 0
            ? <Empty text="No sale has been recorded for this month yet. A sale shows here once it is added with a date in this month." />
            : (
              <Table head={['Customer', 'Reference', 'Order date', 'Sold by', 'Amount']}>
                {data.won.map((w) => <WonRow key={w.saleId} won={w} nameOf={nameOf} openLead={openLead} admin={me.role === 'admin'} />)}
              </Table>
            )}
        </section>

        <FollowUps nameOf={nameOf} openLead={openLead} />

        <p className="text-[12px] text-[#68737d]">
          Left out: deals where the customer said they went with another company, found it too expensive or are not going ahead{left.length ? `; ${left.join('; ')}` : ''}.
          {' '}Covers leads since {formatDate(data.windowFrom)}.
        </p>
      </div>
    )
  }

  const focused = focus && data ? focusRows(data, focus) : null

  return (
    <main className="flex-1 min-w-0 overflow-y-auto bg-white text-[13px] text-[#2f3941]">
      <PageHead title="Opportunities" sub={sub} actions={
        <button type="button" className={BTN_PLAIN} onClick={() => void refresh()} disabled={refreshing || status === 'unavailable' || status === 'own-leads'}>
          <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />{refreshing ? 'Refreshing…' : 'Refresh'}
        </button>
      } />
      <div className="px-6 pb-10">{body}</div>

      {focus && focused && (
        <Drawer title={`${nameOf(focus.agent)} · ${FOCUS_LABEL[focus.kind]}`} onClose={() => setFocus(null)} width={560}>
          {focus.kind === 'won' ? (
            focused.won.length === 0 ? <Empty text="No sale recorded this month." /> : (
              <ul>
                {focused.won.map((w) => (
                  <li key={w.saleId} className="py-3 border-t first:border-t-0 border-[#e9ebed]">
                    <div className="flex items-baseline gap-2">
                      {w.leadId
                        ? <LeadLink id={w.leadId} openLead={openLead} className={`${LINK} min-w-0 truncate`} title="Open the full record">{w.customer || 'Customer'}</LeadLink>
                        : <span className="min-w-0 truncate font-medium">{w.customer || 'Customer'}</span>}
                      <span className="ml-auto shrink-0 font-semibold tabular-nums text-[#038153]">{money(w.amount, w.currency)}</span>
                    </div>
                    <p className="text-[12px] text-[#68737d]">{[w.reference, w.orderDate].filter(Boolean).join(' · ')}</p>
                  </li>
                ))}
              </ul>
            )
          ) : focused.items.length === 0 ? <Empty text="Nothing here." /> : (
            <ul>
              {focused.items.map((i) => <FocusRow key={i.id} kind={focus.kind} item={i} openLead={openLead} />)}
            </ul>
          )}
        </Drawer>
      )}
    </main>
  )
}

/** Exactly the leads behind one number on the leaderboard. */
function focusRows(data: OpportunitiesResult, focus: { agent: string; kind: FocusKind }): { won: WonItem[]; items: OppItem[] } {
  const mine = <T extends { owner: string | null }>(xs: T[]) => xs.filter((i) => (i.owner ?? '') === focus.agent)
  if (focus.kind === 'won') return { won: mine(data.won), items: [] }
  if (focus.kind === 'waiting') return { won: [], items: mine(data.waiting) }
  if (focus.kind === 'nohuman') return { won: [], items: mine(data.noHuman ?? []) }
  if (focus.kind === 'drafts') return { won: [], items: mine(data.drafts ?? []) }
  if (focus.kind === 'hot') return { won: [], items: mine(data.hot) }
  return { won: [], items: [...mine(data.invoices), ...mine(data.hot)] }
}

function Tile({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: 'warn' | 'bad' }) {
  return (
    <div className="px-4 py-3 min-w-0">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-[#68737d] truncate">{label}</p>
      <p className={`mt-1 text-[22px] leading-none font-semibold tabular-nums ${tone === 'bad' ? 'text-[#cc3340]' : tone === 'warn' ? 'text-[#ad5918]' : 'text-[#2f3941]'}`}>{value}</p>
      <p className="mt-1 text-[12px] text-[#68737d] truncate" title={sub}>{sub}</p>
    </div>
  )
}

/** One number on the leaderboard. Zero is plain text; anything else opens its leads. */
function BoardCell({ row, kind, value, text, onOpen, strong, bad }: {
  row: LeaderRow; kind: FocusKind; value: number; text: string
  onOpen: (f: { agent: string; kind: FocusKind }) => void; strong?: boolean; bad?: boolean
}) {
  return (
    <td className="px-4 py-2 text-right">
      {value ? (
        <button type="button" onClick={() => onOpen({ agent: row.agent, kind })}
          aria-label={`${row.name}, ${FOCUS_LABEL[kind]}: ${text}. Show the leads`}
          className={`${NUM_BTN} ${bad ? 'text-[#cc3340] font-semibold' : strong ? 'text-[#1f73b7] font-semibold' : 'text-[#1f73b7]'}`}>{text}</button>
      ) : <span className={`px-1.5 tabular-nums ${FAINT}`}>{text}</span>}
    </td>
  )
}

function Flags({ item, kind }: { item: OppItem; kind: ListKey | FocusKind }) {
  const waitingShown = kind === 'waiting'
  const flags: React.ReactNode[] = []
  if (item.restricted) flags.push(<Chip key="r" tone="red">Decline: {item.restricted}</Chip>)
  if (item.waiting && !waitingShown) flags.push(<Chip key="w" tone="red">{kind === 'nohuman' || kind === 'drafts' ? 'Customer wrote again' : 'Waiting on us'}</Chip>)
  if (kind === 'waiting' && item.hot) flags.push(<Chip key="h" tone="amber">Hot</Chip>)
  if (kind === 'nohuman' && item.draftAt !== undefined) flags.push(<Chip key="d" tone="amber">Draft ready to send</Chip>)
  if (item.invoice?.customerSaysPaid) flags.push(<Chip key="p" tone="green">Customer says paid</Chip>)
  if (item.invoice?.wonNoSale) flags.push(<Chip key="n" tone="amber">Won, no sale recorded</Chip>)
  if (item.invoice?.partial) flags.push(<Chip key="pp" tone="amber">Part paid</Chip>)
  if (flags.length === 0) return null
  return <div className="mt-1 flex flex-wrap gap-1">{flags}</div>
}

const Amount = ({ value }: { value: number | null | undefined }) => (
  value === null || value === undefined
    ? <span className={FAINT}>Not set</span>
    : <span className="font-semibold tabular-nums text-[#2f3941]">{usd(value)}</span>
)

function Wait({ hours, redFrom, suffix = '' }: { hours: number; redFrom: number; suffix?: string }) {
  return <span className={`font-medium tabular-nums ${hours >= redFrom ? 'text-[#cc3340]' : 'text-[#ad5918]'}`}>{waitLong(hours)}{suffix}</span>
}

function OppRow({ kind, item: i, openLead }: { kind: ListKey; item: OppItem; openLead: (id: string) => void }) {
  return (
    <tr className="border-t border-[#e9ebed] hover:bg-[#f8f9f9]">
      <td className={`${cell} min-w-[180px]`}>
        <LeadLink id={i.id} openLead={openLead} className={LINK} title="Open the full record">{i.name || 'Unnamed lead'}</LeadLink>
        <p className="text-[12px] text-[#68737d]">{i.siteName}</p>
        <Flags item={i} kind={kind} />
      </td>
      {kind === 'waiting' && (
        <td className={`${cell} whitespace-nowrap`} title="How long the customer has been waiting">
          <Wait hours={i.hours ?? 0} redFrom={24} />
          <p className="text-[12px] text-[#68737d]">{i.channel === 'whatsapp' ? 'on WhatsApp' : 'by email'}</p>
        </td>
      )}
      {kind === 'nohuman' && <td className={`${cell} whitespace-nowrap`} title="Since the lead arrived"><Wait hours={i.hours ?? 0} redFrom={24} /></td>}
      {kind === 'drafts' && <td className={`${cell} whitespace-nowrap`} title="How long the draft has been waiting"><Wait hours={i.hours ?? 0} redFrom={2} /></td>}
      {kind === 'invoices' && (
        <>
          <td className={`${cell} whitespace-nowrap`}>
            <p className="text-[#2f3941]">{i.invoice?.label || 'Invoice'}</p>
            <p className="text-[12px] text-[#68737d]" title={i.invoice?.sentAt ? formatDateTime(i.invoice.sentAt) : undefined}>sent {timeAgo(i.invoice?.sentAt)}</p>
          </td>
          <td className={`${cell} whitespace-nowrap`}><Amount value={i.invoice?.amount} /></td>
        </>
      )}
      {kind === 'hot' && (
        <>
          <td className={`${cell} min-w-[150px]`}>{i.reason ? <span className="text-[#2f3941]">{i.reason}</span> : <span className={FAINT}>Not stated</span>}</td>
          <td className={`${cell} whitespace-nowrap`}><Amount value={i.quote} /></td>
        </>
      )}
      {kind === 'older' && <td className={`${cell} whitespace-nowrap`}><Amount value={i.quote} /></td>}
      <td className={`${cell} whitespace-nowrap`}>{i.owner ? i.ownerName : <span className={FAINT}>Unassigned</span>}</td>
      <td className={`${cell} whitespace-nowrap`}>{CRM_STAGE_LABEL[i.stage] ?? i.stage}</td>
      <td className={`${cell} min-w-[220px]`}>
        {i.lastLine ? (
          <>
            <p className="max-w-[420px] line-clamp-2 break-words text-[#2f3941]" title={i.lastLine}>{i.lastLine}</p>
            {i.lastLineAt && <p className={`text-[12px] ${FAINT}`} title={formatDateTime(i.lastLineAt)}>{timeAgo(i.lastLineAt)}</p>}
          </>
        ) : <span className={FAINT}>Nothing yet</span>}
      </td>
    </tr>
  )
}

/** A lead in an agent's drill-down: the invoice, or for a hot quote its amount
 *  and the reason it is hot; for the waiting kinds, how long. */
function FocusRow({ kind, item: i, openLead }: { kind: FocusKind; item: OppItem; openLead: (id: string) => void }) {
  const amount = i.invoice ? i.invoice.amount : kind === 'hot' || kind === 'pipeline' ? i.quote : undefined
  let detail: React.ReactNode = null
  if (kind === 'waiting') detail = <>Waiting <Wait hours={i.hours ?? 0} redFrom={24} /> {i.channel === 'whatsapp' ? 'on WhatsApp' : 'by email'}</>
  else if (kind === 'nohuman') detail = <><Wait hours={i.hours ?? 0} redFrom={24} /> with no reply from a person</>
  else if (kind === 'drafts') detail = <>Draft waiting <Wait hours={i.hours ?? 0} redFrom={2} /></>
  else if (i.invoice) detail = <>{i.invoice.label || 'Invoice'}, sent {timeAgo(i.invoice.sentAt)}</>
  else if (i.reason) detail = <>Hot: {i.reason}</>
  return (
    <li className="py-3 border-t first:border-t-0 border-[#e9ebed]">
      <div className="flex items-baseline gap-2">
        <LeadLink id={i.id} openLead={openLead} className={`${LINK} min-w-0 truncate`} title="Open the full record">{i.name || 'Unnamed lead'}</LeadLink>
        {amount !== undefined && <span className="ml-auto shrink-0"><Amount value={amount} /></span>}
      </div>
      <p className="text-[12px] text-[#68737d]">{i.siteName} · {CRM_STAGE_LABEL[i.stage] ?? i.stage}</p>
      {detail && <p className="mt-1 text-[12px] text-[#49545c]">{detail}</p>}
      <Flags item={i} kind={kind} />
      {i.lastLine && <p className="mt-1 line-clamp-2 break-words text-[12px] text-[#49545c]">{i.lastLineAt ? `${timeAgo(i.lastLineAt)}: ` : ''}{i.lastLine}</p>}
    </li>
  )
}

function WonRow({ won: w, nameOf, openLead, admin }: { won: WonItem; nameOf: (key: string) => string; openLead: (id: string) => void; admin: boolean }) {
  const name = w.customer || 'Customer'
  return (
    <tr className="border-t border-[#e9ebed] hover:bg-[#f8f9f9]">
      <td className={`${cell} min-w-[180px]`}>
        {w.leadId
          ? <LeadLink id={w.leadId} openLead={openLead} className={LINK} title="Open the full record">{name}</LeadLink>
          // A sale with no lead behind it lives in Sales, which only admins have.
          : admin ? <a href="#sales" className={LINK} title="Open Sales">{name}</a> : <span className="font-medium text-[#2f3941]">{name}</span>}
      </td>
      <td className={cell}>{w.reference || <span className={FAINT}>None</span>}</td>
      <td className={`${cell} whitespace-nowrap tabular-nums`}>{w.orderDate}</td>
      <td className={`${cell} whitespace-nowrap`}>{w.owner ? nameOf(w.owner) : <span className={FAINT}>Unassigned</span>}</td>
      <td className={`${cell} whitespace-nowrap font-semibold tabular-nums text-[#038153]`}>{money(w.amount, w.currency)}</td>
    </tr>
  )
}

// ── Follow-up results ────────────────────────────────────────────────────────
// What the follow-ups achieved: how many went out, how many customers wrote
// back, and what they said, each reply linked to its lead.
function FollowUps({ nameOf, openLead }: { nameOf: (key: string) => string; openLead: (id: string) => void }) {
  const [f, setF] = useState<FollowUpStats | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading')
  const [mood, setMood] = useState<ReplyMood | 'all'>('all')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let alive = true
    fetch('/api/opportunities/followups')
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { if (!alive) return; if (j) { setF(j as FollowUpStats); setState('ok') } else setState('error') })
      .catch(() => { if (alive) setState('error') })
    return () => { alive = false }
  }, [attempt])

  // The record of a follow-up keeps the agent's address; the leaderboard knows
  // them by mailbox name.
  const who = (email: string) => {
    for (const k of [email, email.split('@')[0]]) { const n = nameOf(k); if (n && n !== 'Unassigned' && n !== short(k)) return n }
    return short(email) || 'Unassigned'
  }

  const head = (
    <h2 className="mb-2 text-[14px] font-semibold text-[#2f3941]">Follow-up results{f ? <span className="font-normal text-[#68737d]">, last {f.days} days</span> : null}</h2>
  )
  if (state === 'loading') {
    return <section aria-label="Follow-up results" aria-busy="true">{head}<div className="h-[84px] rounded-lg bg-[#e9ebed] animate-pulse" /></section>
  }
  if (state === 'error' || !f) {
    return (
      <section aria-label="Follow-up results">
        {head}
        <div className="flex flex-wrap items-center gap-3">
          <Notice text="Follow-up results could not be loaded." bad />
          <button type="button" className={BTN_PLAIN} onClick={() => { setState('loading'); setAttempt((n) => n + 1) }}><RefreshCw size={14} aria-hidden />Try again</button>
        </div>
      </section>
    )
  }

  const rate = f.leads ? Math.round((f.replied / f.leads) * 100) : 0
  const shown = mood === 'all' ? f.replies : f.replies.filter((r) => r.mood === mood)
  const filter = (k: ReplyMood | 'all', label: string, n: number) => (
    <button key={k} type="button" onClick={() => setMood(k)} aria-pressed={mood === k}
      className={`h-7 px-2.5 rounded-md border text-[12px] font-medium inline-flex items-center gap-1.5 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 ${mood === k ? 'border-[#1f73b7] bg-[#edf7ff] text-[#144a75]' : 'border-[#d8dcde] bg-white text-[#49545c] hover:bg-[#f8f9f9]'}`}>
      {label}<span className={`tabular-nums ${mood === k ? 'text-[#144a75]' : 'text-[#68737d]'}`}>{n}</span>
    </button>
  )

  return (
    <section aria-label="Follow-up results">
      {head}
      {f.sent === 0 ? (
        <Empty text={`No follow-up has gone out in the last ${f.days} days. Once follow-ups are sent, the replies they get are counted here.`} />
      ) : (
        <div className="space-y-3">
          <div className={`${CARD} grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-x divide-[#e9ebed] overflow-hidden`}>
            <Tile label="Follow-ups sent" value={String(f.sent)} sub={`to ${plural(f.leads, 'customer')}`} />
            <Tile label="Customers replied" value={String(f.replied)} sub={`${rate}% of those followed up`} />
            <Tile label="Interested" value={String(f.interested)} sub="Asked, sent details or said yes" />
            <Tile label="Will get back" value={String(f.later)} sub="Busy now, coming back" />
            <Tile label="Said no" value={String(f.no)} sub="Price, minimum or bought elsewhere" />
          </div>

          {f.byAgent.length > 0 && (
            <Table head={['Agent', 'Follow-ups', 'Customers', 'Replied', 'Still in play']}>
              {f.byAgent.map((a) => (
                <tr key={a.agent} className="border-t border-[#e9ebed]">
                  <td className={`${cell} font-medium text-[#2f3941]`}>{who(a.agent)}</td>
                  <td className={`${cell} tabular-nums`}>{a.sent}</td>
                  <td className={`${cell} tabular-nums`}>{a.leads}</td>
                  <td className={`${cell} tabular-nums font-semibold text-[#038153]`}>{a.replied}</td>
                  <td className={`${cell} tabular-nums`}>{a.interested}</td>
                </tr>
              ))}
            </Table>
          )}

          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Replies to show">
            {filter('all', 'All replies', f.replied)}
            {filter('interested', 'Interested', f.interested)}
            {filter('later', 'Will get back', f.later)}
            {filter('no', 'Said no', f.no)}
          </div>

          {shown.length === 0 ? <Empty text={f.replied === 0 ? 'No customer has replied to a follow-up yet.' : 'No reply of this kind.'} /> : (
            <ul className={`${CARD} divide-y divide-[#e9ebed]`}>
              {shown.map((r) => (
                <li key={r.leadId} className="px-4 py-3">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                    <Chip tone={MOOD[r.mood].tone}>{MOOD[r.mood].label}</Chip>
                    <LeadLink id={r.leadId} openLead={openLead} className={LINK} title="Open the full record">{r.name || 'Customer'}</LeadLink>
                    <span className="text-[12px] text-[#68737d]">{r.siteName}</span>
                    <span className="ml-auto text-[12px] text-[#68737d]" title={formatDateTime(r.repliedAt)}>
                      {who(r.agent)} · replied {timeAgo(r.repliedAt)} after {plural(r.followUps, 'follow-up')}
                    </span>
                  </div>
                  {r.said && <p className="mt-1 line-clamp-2 break-words text-[13px] text-[#49545c]">{r.said}</p>}
                </li>
              ))}
            </ul>
          )}
          <p className="text-[12px] text-[#68737d]">A reply is the customer&apos;s first email after the first follow-up. Interested, Will get back and Said no are read from their words. Open the lead for the full thread.</p>
        </div>
      )}
    </section>
  )
}
