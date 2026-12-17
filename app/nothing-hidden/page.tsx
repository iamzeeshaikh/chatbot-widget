'use client'

// Nothing hidden — /nothing-hidden (packaging admins; ZeeDesk has its own
// screen, app/zd/screens/NothingHidden.tsx, and middleware sends its members there).
//
// The watchman (lib/nothinghidden.ts): every enquiry stored in the last 7 days
// checked against the lists the team actually sees — Leads, Live chat, the
// Inbox and its WhatsApp half — entry path by entry path, plus replies, row
// caps, intake, quiet sites, widgets and stranded bot tasks. Green or red per
// check with links to the records, what the intake held back, and the runs.

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, RefreshCw, TriangleAlert, Lock } from 'lucide-react'
import { formatDateTime, timeAgo } from '@/lib/datetime'

interface Item { id: string; label: string; href?: string; at?: string; site?: string }
interface Check { key: string; title: string; ok: boolean; count: number; summary: string; items: Item[] }
interface PathRow { key: string; label: string; stored: number; visible: number; where: string; note?: string }
interface Run { at: string; ok: boolean; trigger: string; checks: Check[]; paths: PathRow[]; errors: string[]; timings?: Record<string, number> }
interface HistoryRow { at: string; ok: boolean; trigger: string; red: string[]; alert: { keys: string[]; how: string[] } | null }
interface Held { id: string; at: string; site: string; reason: string; detail: string; name: string; excerpt: string; filed?: boolean }
type Status = 'loading' | 'ok' | 'error' | 'unavailable'

const BTN = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40'
const TH = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wider text-gray-500 whitespace-nowrap'
const TD = 'px-3 py-2 text-xs text-gray-800 align-top'
const HELD_LABEL: Record<string, string> = {
  spam: 'Wording filter', duplicate: 'Duplicate (merged)', unmatched: 'Site not identified', retired: 'Retired site',
  'left-in-spam': 'Left in Gmail Spam', 'not-a-customer': 'Not a customer (email)',
}
const heldKind = (h: Held) => (h.reason === 'spam' && h.detail ? 'Test or machine' : HELD_LABEL[h.reason] ?? h.reason)

function Pill({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${ok ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>{children}</span>
}

export default function NothingHiddenPage() {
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
      // Opened from a check's link (#held-<id>): show that message.
      const id = window.location.hash.replace(/^#held-/, '')
      if (id) setTimeout(() => document.getElementById(`held-${id}`)?.scrollIntoView({ block: 'center' }), 80)
    } finally { setBusy(false) }
  }, [])
  useEffect(() => { void load() }, [load])

  const kinds = useMemo(() => {
    const c = new Map<string, number>()
    for (const h of held) c.set(heldKind(h), (c.get(heldKind(h)) ?? 0) + 1)
    return [...c.entries()]
  }, [held])
  const heldRows = useMemo(() => held.filter((h) => kind === 'all' || heldKind(h) === kind).slice(0, 300), [held, kind])

  if (status === 'unavailable') {
    return (
      <Shell>
        <div className="max-w-md mx-auto mt-16 bg-white border border-gray-200 rounded-2xl p-6 text-center">
          <Lock className="mx-auto w-6 h-6 text-gray-400" aria-hidden />
          <p className="mt-3 text-sm font-semibold text-gray-900">Nothing hidden is for this dashboard&apos;s admins</p>
          <Link href="/" className="mt-4 inline-block text-xs font-semibold text-blue-700 hover:underline">Back to the dashboard</Link>
        </div>
      </Shell>
    )
  }

  return (
    <Shell subtitle="Every enquiry stored in the last 7 days, checked against the lists the team sees. Runs every 15 minutes; the owner is emailed when a check is red."
      actions={<button type="button" disabled={busy} onClick={() => { setBusy(true); void load(true) }} className={`${BTN} bg-blue-600 text-white hover:bg-blue-700`}>
        <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden />{busy ? 'Checking…' : 'Run now'}
      </button>}>
      {status === 'error' && (
        <div className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700" role="alert">
          <TriangleAlert className="w-4 h-4" aria-hidden />{error}
        </div>
      )}
      {status === 'loading' && !run && <p className="text-xs text-gray-500">Loading…</p>}
      {status === 'ok' && !run && <p className="text-xs text-gray-500">No run yet. The first scheduled run is within 15 minutes; Run now runs it at once.</p>}

      {run && (
        <p className="mb-3 text-xs text-gray-600">
          {run.ok ? <Pill ok>All checks green</Pill> : <Pill ok={false}>{run.checks.filter((c) => !c.ok).length} of {run.checks.length} checks red</Pill>}
          {' '}Last run {formatDateTime(run.at)} ({timeAgo(run.at)}).
          {run.errors?.length ? <span className="text-red-700"> Read errors: {run.errors.join('; ')}</span> : null}
        </p>
      )}

      {run && (
        <section className="mb-5 bg-white border border-gray-200 rounded-xl divide-y divide-gray-100">
          {run.checks.map((c) => (
            <details key={c.key} open={!c.ok} className="px-4 py-3">
              <summary className="cursor-pointer text-xs flex flex-wrap items-baseline gap-2">
                {c.ok ? <Pill ok>Green</Pill> : <Pill ok={false}>Red · {c.count}</Pill>}
                <b className="text-gray-900">{c.title}</b>
                <span className="text-gray-500">{c.summary}</span>
              </summary>
              {c.items.length > 0 && (
                <ul className="mt-2 ml-1 space-y-1 text-xs">
                  {c.items.map((i) => (
                    <li key={i.id} className="text-gray-700">
                      {i.href ? <a href={i.href} className="text-blue-700 hover:underline">{i.label}</a> : i.label}
                      {i.site && <span className="text-gray-400"> · {i.site}</span>}
                      {i.at && <span className="text-gray-400"> · {formatDateTime(i.at)}</span>}
                    </li>
                  ))}
                  {c.count > c.items.length && <li className="text-gray-400">and {c.count - c.items.length} more</li>}
                </ul>
              )}
            </details>
          ))}
        </section>
      )}

      {run && (
        <section className="mb-5">
          <h2 className="mb-2 text-sm font-bold text-gray-900">Stored and on a screen, by how it came in</h2>
          <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50"><tr><th className={TH}>Comes in as</th><th className={`${TH} text-right`}>Stored</th><th className={`${TH} text-right`}>On a screen</th><th className={TH}>Where</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {run.paths.map((p) => (
                  <tr key={p.key}>
                    <td className={TD}>{p.label}{p.note && <div className="text-[11px] text-gray-400">{p.note}</div>}</td>
                    <td className={`${TD} text-right tabular-nums`}>{p.stored}</td>
                    <td className={`${TD} text-right tabular-nums ${p.visible < p.stored ? 'font-bold text-red-700' : ''}`}>{p.visible}</td>
                    <td className={`${TD} text-gray-500`}>{p.where}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="mb-5">
        <h2 className="text-sm font-bold text-gray-900">Held back at intake</h2>
        <p className="mb-2 text-[11px] text-gray-500">Forms and emails of the last 30 days that were not filed as leads. A real customer among them can be added by hand.</p>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {[['all', held.length] as [string, number], ...kinds].map(([k, n]) => (
            <button key={k} type="button" onClick={() => setKind(k)}
              className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${kind === k ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-100'}`}>
              {k === 'all' ? 'All' : k} · <span className="tabular-nums">{n}</span>
            </button>
          ))}
        </div>
        <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto max-h-[560px] overflow-y-auto">
          {heldRows.length === 0 ? <p className="px-4 py-6 text-center text-xs text-gray-500">Nothing held back.</p> : (
            <table className="w-full">
              <thead className="bg-gray-50 sticky top-0"><tr><th className={TH}>Received</th><th className={TH}>Site</th><th className={TH}>Why</th><th className={TH}>Message</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {heldRows.map((h) => (
                  <tr key={h.id} id={`held-${h.id}`}>
                    <td className={`${TD} whitespace-nowrap`} title={formatDateTime(h.at)}>{timeAgo(h.at)}</td>
                    <td className={TD}>{h.site}</td>
                    <td className={TD}>{heldKind(h)}{h.detail && <div className="text-[11px] text-gray-400">{h.detail}</div>}{h.filed && <div className="text-[11px] font-semibold text-green-700">Now a lead</div>}</td>
                    <td className={`${TD} max-w-[560px]`}><b>{h.name || 'No name'}</b><div className="text-gray-500 break-words">{h.excerpt || '—'}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>

      <section>
        <h2 className="mb-2 text-sm font-bold text-gray-900">Runs</h2>
        <div className="bg-white border border-gray-200 rounded-xl overflow-x-auto">
          {history.length === 0 ? <p className="px-4 py-6 text-center text-xs text-gray-500">No runs yet.</p> : (
            <table className="w-full">
              <thead className="bg-gray-50"><tr><th className={TH}>Run</th><th className={TH}>Result</th><th className={TH}>Red checks</th><th className={TH}>Alert</th><th className={TH}>By</th></tr></thead>
              <tbody className="divide-y divide-gray-100">
                {history.slice(0, 48).map((h) => (
                  <tr key={h.at}>
                    <td className={`${TD} whitespace-nowrap`}>{formatDateTime(h.at)}</td>
                    <td className={TD}>{h.ok ? <Pill ok>All green</Pill> : <Pill ok={false}>{h.red.length} red</Pill>}</td>
                    <td className={`${TD} text-gray-500`}>{h.red.map((k) => run?.checks.find((c) => c.key === k)?.title ?? k).join(', ') || '—'}</td>
                    <td className={`${TD} text-gray-500`}>{h.alert ? h.alert.how.join('; ') : '—'}</td>
                    <td className={`${TD} text-gray-400`}>{h.trigger === 'admin' ? 'Run now' : 'Schedule'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </Shell>
  )
}

function Shell({ children, subtitle, actions }: { children: React.ReactNode; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-100">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-gray-200">
        <div className="max-w-[1400px] mx-auto px-3 sm:px-5 py-2.5 flex items-center gap-3 flex-wrap">
          <Link href="/" className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100" aria-label="Back to the dashboard">
            <ArrowLeft className="w-4 h-4" aria-hidden />
          </Link>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-gray-900 leading-tight">Nothing hidden</h1>
            {subtitle && <p className="text-[11px] text-gray-500 leading-tight">{subtitle}</p>}
          </div>
          <div className="ml-auto flex items-center gap-2">{actions}</div>
        </div>
      </header>
      <main className="max-w-[1400px] mx-auto px-3 sm:px-5 py-4">{children}</main>
    </div>
  )
}
