'use client'

// Who can receive calls — /calls/ready (packaging + ZeeDesk, ported from
// WizPack 22 Dec 2026). Per person: whether a call can ring on their computer
// right now and the one step that fixes it when not (lib/callready.ts), whether
// a NEW caller would ring them now and why not, call alerts and last seen.
// Admins and team leads see everyone; anyone else their own row. Read-only:
// GET /api/calls/ready → lib/callreadyload.ts. Refreshes every 30 s.

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { timeAgo } from '@/lib/datetime'
import type { CallReady, CallReadyRow } from '@/lib/callreadyload'

const TONE: Record<CallReadyRow['kind'], string> = {
  ready: 'bg-green-100 text-green-800 border-green-300',
  phone_off: 'bg-red-100 text-red-800 border-red-300',
  mic_blocked: 'bg-red-100 text-red-800 border-red-300',
  unknown: 'bg-amber-100 text-amber-900 border-amber-300',
  closed: 'bg-gray-100 text-gray-700 border-gray-300',
}

export default function CallReadyPage() {
  const [data, setData] = useState<CallReady | null>(null)
  const [status, setStatus] = useState<'loading' | 'ok' | 'error' | 'unavailable'>('loading')
  const [refreshing, setRefreshing] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch('/api/calls/ready', { cache: 'no-store' }).catch(() => null)
    if (!res) { setStatus((s) => (s === 'ok' ? s : 'error')); return }
    if (res.status === 401) { window.location.href = '/login'; return }
    if (res.status === 403) { setStatus('unavailable'); return }
    if (!res.ok) { setStatus((s) => (s === 'ok' ? s : 'error')); return }
    setData(await res.json() as CallReady)
    setStatus('ok')
  }, [])

  useEffect(() => {
    void Promise.resolve().then(load)
    const iv = setInterval(() => { if (!document.hidden) void load() }, 30_000)
    return () => clearInterval(iv)
  }, [load])

  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }
  const cannot = data ? data.rows.filter((r) => r.canRing === false && r.kind !== 'closed').length : 0

  return (
    <div className="min-h-screen bg-gray-100">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-gray-200">
        <div className="max-w-[1400px] mx-auto px-3 sm:px-5 py-2.5 flex items-center gap-3 flex-wrap">
          <Link href="/calls" className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100" aria-label="Back to Calls">
            <ArrowLeft className="w-4 h-4" aria-hidden />
          </Link>
          <div className="min-w-0">
            <h1 className="text-base font-bold text-gray-900 leading-tight">Who can receive calls</h1>
            <p className="text-[11px] text-gray-500 leading-tight">A call rings only in an open dashboard tab whose phone is connected</p>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button type="button" onClick={() => void refresh()} disabled={refreshing || status === 'unavailable'}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-40">
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} aria-hidden />{refreshing ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>
      </header>
      <main className="max-w-[1400px] mx-auto px-3 sm:px-5 py-4" data-testid="call-ready">
        {status === 'loading' && <p className="text-sm text-gray-500">Loading…</p>}
        {status === 'unavailable' && <p className="text-sm text-gray-600">This page is not part of this dashboard.</p>}
        {status === 'error' && <p role="alert" className="text-sm text-red-700">The list could not load. Try again in a moment.</p>}
        {status === 'ok' && data && (
          <>
            <p className="mb-3 text-[13px] text-gray-700" data-testid="call-ready-summary">
              A new caller rings <b className="tabular-nums">{data.rung}</b> browser{data.rung === 1 ? '' : 's'} right now
              {data.scope === 'all' && <> (one call rings at most {data.max}; {data.people} people in this team)</>}.
              {cannot > 0 && <> <span className="font-semibold text-red-700">{cannot} cannot receive calls on the computer they have open.</span></>}
            </p>
            {data.rows.length === 0 ? (
              <p className="text-sm text-gray-600">Nobody to list.</p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-gray-200 bg-white">
                <table className="w-full text-left text-[13px]">
                  <thead className="border-b border-gray-200 bg-gray-50 text-[11px] uppercase tracking-wide text-gray-500">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Person</th>
                      <th className="px-3 py-2 font-semibold">Calls on their computer</th>
                      <th className="px-3 py-2 font-semibold">What to do</th>
                      <th className="px-3 py-2 font-semibold">New caller rings them now?</th>
                      <th className="px-3 py-2 font-semibold">Call alerts</th>
                      <th className="px-3 py-2 font-semibold">Last seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((r) => (
                      <tr key={r.email} className="border-b border-gray-100 last:border-b-0 align-top" data-kind={r.kind}>
                        <td className="px-3 py-2">
                          <span className="font-medium text-gray-900">{r.name}</span>
                          {r.admin && <span className="ml-1.5 rounded bg-gray-100 px-1 text-[10px] font-semibold text-gray-600">Admin</span>}
                          <span className="block text-[11px] text-gray-500">{r.email}</span>
                        </td>
                        <td className="px-3 py-2">
                          <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold ${TONE[r.kind]}`}>{r.label}</span>
                        </td>
                        <td className="px-3 py-2 text-[12px] text-gray-700">{r.detail || <span className="text-gray-400">Nothing</span>}</td>
                        <td className="px-3 py-2 text-[12px]">
                          {r.rings ? <span className="font-semibold text-green-800">Yes</span> : <span className="text-gray-700">No: {r.why}</span>}
                        </td>
                        <td className="px-3 py-2 text-[12px] text-gray-700">{r.alerts}</td>
                        <td className="px-3 py-2 text-[12px] text-gray-600">{r.lastSeen ? timeAgo(r.lastSeen) : 'Not seen'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-[11px] text-gray-500">
              A computer that reports its phone is off is skipped, so its place goes to the next person. Working phones are rung first.
            </p>
          </>
        )}
      </main>
    </div>
  )
}
