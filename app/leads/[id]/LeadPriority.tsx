'use client'

// Priority on the lead record: Low / Med / High, the same mark the leads
// table sets under the deal stage (lib/leadpriority.ts). The sports team asked
// for it here (2026-12-10) because they work a lead from its record and should
// not have to go back to the table. Renders nothing where the endpoint 403s.

import { useEffect, useState } from 'react'
import { timeAgo } from '@/lib/datetime'
import { LEAD_PRIORITIES, LEAD_PRIORITY_LABEL, LEAD_PRIORITY_STYLE, type LeadPriority, type LeadPriorityMark } from '@/lib/leadprioritycore'

export default function LeadPriorityControl({ leadId }: { leadId: string }) {
  const [mark, setMark] = useState<LeadPriorityMark | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'hidden'>('loading')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    fetch(`/api/leads/${encodeURIComponent(leadId)}/priority`)
      .then(async (r) => {
        if (!live) return
        if (!r.ok) { setState('hidden'); return }
        const j = await r.json().catch(() => null)
        setMark(j?.mark ?? null)
        setState('ok')
      })
      .catch(() => { if (live) setState('hidden') })
    return () => { live = false }
  }, [leadId])

  if (state !== 'ok') return null

  async function save(priority: LeadPriority | null) {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const r = await fetch(`/api/leads/${encodeURIComponent(leadId)}/priority`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ priority }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setErr(j?.error || 'That did not save.'); return }
      setMark(j.mark ?? null)
    } catch {
      setErr('That did not save.')
    } finally { setBusy(false) }
  }

  const current = mark?.priority ?? null
  return (
    <div className="space-y-1" aria-label="Priority">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Priority</span>
        <div role="radiogroup" aria-label="Lead priority" className="inline-flex rounded-lg border border-gray-300 overflow-hidden">
          {LEAD_PRIORITIES.map((p, i) => (
            <button key={p} type="button" role="radio" aria-checked={current === p} disabled={busy}
              onClick={() => save(current === p ? null : p)}
              title={current === p ? 'Click again to clear' : `Mark ${LEAD_PRIORITY_LABEL[p]} priority`}
              className={`px-3 py-1 text-xs font-semibold disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${i ? 'border-l border-gray-300' : ''} ${current === p ? LEAD_PRIORITY_STYLE[p] : 'bg-white text-gray-700 hover:bg-gray-100'}`}>
              {LEAD_PRIORITY_LABEL[p]}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-gray-500">
          {busy ? 'Saving…' : mark?.priority ? `set ${timeAgo(mark.at)} by ${mark.by.split('@')[0]}` : 'Not set yet'}
        </span>
      </div>
      {err && <p role="alert" className="text-[11px] font-medium text-red-700">{err}</p>}
    </div>
  )
}
