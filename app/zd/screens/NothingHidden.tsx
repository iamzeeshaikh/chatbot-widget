'use client'

// ZeeDesk: Nothing hidden. Every enquiry this team's sites stored in the last
// 7 days, checked against the lists the team actually sees (Leads, Chats, the
// Inbox and its WhatsApp half), entry path by entry path, plus the replies,
// row caps, intake and widgets around them. Admins only.
//
//   GET /api/crm/nothing-hidden          newest run, the run history, what the intake held back
//   GET /api/crm/nothing-hidden?run=1    run it now (stored; the owner is emailed if red)
//
// The server runs it every 15 minutes and reads only this team's own sites.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { formatDateTime, timeAgo } from '@/lib/datetime'
import { BTN_PRIMARY, CARD, Chip, Empty, Notice, PageHead, Table, Td, type ZdScreenProps } from '../ui'

interface Item { id: string; label: string; href?: string; at?: string; site?: string }
interface Check { key: string; title: string; ok: boolean; count: number; summary: string; items: Item[] }
interface PathRow { key: string; label: string; stored: number; visible: number; where: string; note?: string }
interface Run { at: string; ok: boolean; trigger: string; checks: Check[]; paths: PathRow[]; errors: string[]; alert?: { keys: string[]; how: string[] } }
interface HistoryRow { at: string; ok: boolean; trigger: string; red: string[]; alert: { keys: string[]; how: string[] } | null }
interface Held { id: string; at: string; site: string; reason: string; detail: string; name: string; excerpt: string; filed?: boolean }
type Status = 'loading' | 'ok' | 'error' | 'unavailable'

// Nothing in this team's interface names the other desk.
const own = (s: string) => s.replace(/ZeeOps/g, 'ZeeDesk')
const HELD_LABEL: Record<string, string> = {
  spam: 'Spam filter', duplicate: 'Duplicate (merged)', unmatched: 'Site not identified', retired: 'Retired site',
  'left-in-spam': 'Left in Gmail Spam', 'not-a-customer': 'Not a customer (email)',
}
const heldKind = (h: Held) => (h.reason === 'spam' && h.detail ? 'Test or machine' : HELD_LABEL[h.reason] ?? h.reason)

export default function NothingHidden({ openLead, openChat }: ZdScreenProps) {
  const [run, setRun] = useState<Run | null>(null)
  const [history, setHistory] = useState<HistoryRow[]>([])
  const [held, setHeld] = useState<Held[]>([])
  const [status, setStatus] = useState<Status>('loading')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [kind, setKind] = useState('all')

  // Busy is set by the button, not here: the first load runs from an effect.
  const load = useCallback(async (now = false) => {
    try {
      const r = await fetch(`/api/crm/nothing-hidden${now ? '?run=1' : ''}`, { cache: 'no-store' })
      const j = await r.json().catch(() => ({}))
      if (r.status === 403) { setStatus('unavailable'); return }
      if (!r.ok) { setError(j.error || `Could not load (${r.status})`); setStatus('error'); return }
      setRun(j.latest); setHistory(j.history ?? []); setHeld(j.held ?? []); setError(''); setStatus('ok')
    } finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const kinds = useMemo(() => {
    const c = new Map<string, number>()
    for (const h of held) c.set(heldKind(h), (c.get(heldKind(h)) ?? 0) + 1)
    return [...c.entries()]
  }, [held])
  const heldRows = useMemo(() => held.filter((h) => kind === 'all' || heldKind(h) === kind).slice(0, 300), [held, kind])

  // Item links are this team's own hash routes; opened through the shell so the rail stays.
  const open = (e: React.MouseEvent, href?: string) => {
    if (!href || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    const lead = href.match(/^\/#lead\/(.+)$/)
    const chat = href.match(/^\/#chats\/(.+)$/)
    if (lead) { e.preventDefault(); openLead(decodeURIComponent(lead[1])) }
    else if (chat) { e.preventDefault(); openChat(decodeURIComponent(chat[1])) }
  }

  if (status === 'unavailable') return <div className="p-6"><Empty text="Only this team's admins can open Nothing hidden." /></div>

  return (
    <div className="pb-10">
      <PageHead title="Nothing hidden"
        sub="Every enquiry stored in the last 7 days, checked against the lists the team sees. Runs every 15 minutes; the owner is emailed when a check is red."
        actions={<button type="button" className={BTN_PRIMARY} disabled={busy} onClick={() => { setBusy(true); void load(true) }}>
          {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RefreshCw size={14} aria-hidden />}{busy ? 'Checking…' : 'Run now'}
        </button>} />
      <div className="px-6 space-y-5">
        {error && <Notice bad text={error} />}
        {status === 'loading' && !run && <p className="text-[13px] text-[#68737d]">Loading…</p>}
        {status === 'ok' && !run && <Empty text="No run yet. The first scheduled run is within 15 minutes; Run now runs it at once." />}
        {run && (
          <p className="text-[13px] text-[#49545c]">
            {run.ok ? <Chip tone="green">All checks green</Chip> : <Chip tone="red">{run.checks.filter((c) => !c.ok).length} of {run.checks.length} checks red</Chip>}
            {' '}Last run {formatDateTime(run.at)} ({timeAgo(run.at)}).
            {run.errors?.length ? <span className="text-[#cc3340]"> Read errors: {run.errors.join('; ')}</span> : null}
          </p>
        )}

        {run && (
          <div className={`${CARD} divide-y divide-[#e9ebed]`}>
            {run.checks.map((c) => (
              <details key={c.key} open={!c.ok} className="px-4 py-3">
                <summary className="cursor-pointer text-[13px] flex flex-wrap items-baseline gap-2">
                  {c.ok ? <Chip tone="green">Green</Chip> : <Chip tone="red">Red · {c.count}</Chip>}
                  <b className="text-[#2f3941]">{c.title}</b>
                  <span className="text-[#68737d]">{own(c.summary)}</span>
                </summary>
                {c.items.length > 0 && (
                  <ul className="mt-2 ml-1 space-y-1 text-[13px]">
                    {c.items.map((i) => (
                      <li key={i.id}>
                        {i.href && !i.href.startsWith('#held') ? <a href={i.href} onClick={(e) => open(e, i.href)} className="text-[#1f73b7] hover:underline">{own(i.label)}</a> : own(i.label)}
                        {i.site && <span className="text-[#87929d]"> · {i.site}</span>}
                        {i.at && <span className="text-[#87929d]"> · {formatDateTime(i.at)}</span>}
                      </li>
                    ))}
                    {c.count > c.items.length && <li className="text-[#87929d]">and {c.count - c.items.length} more</li>}
                  </ul>
                )}
              </details>
            ))}
          </div>
        )}

        {run && (
          <section>
            <h2 className="text-[15px] font-semibold mb-2">Stored and on a screen, by how it came in</h2>
            <Table head={['Comes in as', 'Stored', 'On a screen', 'Where']}>
              {run.paths.map((p) => (
                <tr key={p.key} className="border-t border-[#e9ebed]">
                  <Td strong>{p.label}{p.note && <span className="block text-[11px] text-[#87929d] whitespace-normal">{p.note}</span>}</Td>
                  <Td>{p.stored}</Td>
                  <Td>{p.visible < p.stored ? <Chip tone="red">{p.visible}</Chip> : p.visible}</Td>
                  <Td>{p.where}</Td>
                </tr>
              ))}
            </Table>
          </section>
        )}

        <section>
          <h2 className="text-[15px] font-semibold mb-1">Held back at intake</h2>
          <p className="text-[12px] text-[#68737d] mb-2">Forms and emails of the last 30 days that were not filed as leads. A real customer among them can be added by hand.</p>
          <div className="flex flex-wrap gap-1.5 mb-2">
            {[['all', held.length] as [string, number], ...kinds].map(([k, n]) => (
              <button key={k} type="button" onClick={() => setKind(k)}
                className={`h-7 px-2.5 rounded-full border text-[12px] ${kind === k ? 'border-[#1f73b7] bg-[#edf7ff] text-[#144a75]' : 'border-[#d8dcde] bg-white text-[#49545c]'}`}>
                {k === 'all' ? 'All' : k} · {n}
              </button>
            ))}
          </div>
          {heldRows.length === 0 ? <Empty text="Nothing held back." /> : (
            <Table head={['Received', 'Site', 'Why', 'Message']}>
              {heldRows.map((h) => (
                <tr key={h.id} id={`held-${h.id}`} className="border-t border-[#e9ebed] align-top">
                  <Td>{timeAgo(h.at)}</Td>
                  <Td>{h.site}</Td>
                  <Td>{heldKind(h)}{h.detail && <span className="block text-[11px] text-[#87929d] whitespace-normal">{own(h.detail)}</span>}{h.filed && <Chip tone="green">Now a lead</Chip>}</Td>
                  <td className="px-4 py-2.5 text-[#49545c] whitespace-normal max-w-[560px]"><b className="text-[#2f3941]">{h.name || 'No name'}</b><div>{h.excerpt || '—'}</div></td>
                </tr>
              ))}
            </Table>
          )}
        </section>

        <section>
          <h2 className="text-[15px] font-semibold mb-2">Runs</h2>
          {history.length === 0 ? <Empty text="No runs yet." /> : (
            <Table head={['Run', 'Result', 'Red checks', 'Alert']}>
              {history.slice(0, 48).map((h) => (
                <tr key={h.at} className="border-t border-[#e9ebed]">
                  <Td>{formatDateTime(h.at)}</Td>
                  <Td>{h.ok ? <Chip tone="green">All green</Chip> : <Chip tone="red">{h.red.length} red</Chip>}</Td>
                  <Td>{h.red.map((k) => run?.checks.find((c) => c.key === k)?.title ?? k).join(', ') || '—'}</Td>
                  <Td>{h.alert ? 'Owner told' : '—'}</Td>
                </tr>
              ))}
            </Table>
          )}
        </section>
      </div>
    </div>
  )
}
