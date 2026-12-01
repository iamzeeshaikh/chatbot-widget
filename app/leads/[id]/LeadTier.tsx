'use client'

// "Lead quality" on the lead record: the sales person marks the lead Tier 1
// (top quality), Tier 2 or Tier 3, or clears the mark. The judgement is
// theirs; nothing here defines the tiers. Packaging only — the endpoint 403s
// elsewhere and this then renders nothing. See lib/leadtier.ts.

import { useEffect, useState } from 'react'
import { timeAgo } from '@/lib/datetime'
import { LEAD_TIERS, LEAD_TIER_HINT, LEAD_TIER_LABEL, MAX_TIER_NOTE, type LeadTier, type LeadTierMark } from '@/lib/leadtiercore'

// Light shades only: globals.css remaps them for the dark theme.
const ON: Record<LeadTier, string> = {
  1: 'bg-emerald-100 border-emerald-300 text-emerald-700',
  2: 'bg-blue-100 border-blue-300 text-blue-700',
  3: 'bg-amber-100 border-amber-300 text-amber-700',
}

export default function LeadTierControl({ leadId }: { leadId: string }) {
  const [mark, setMark] = useState<LeadTierMark | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'hidden'>('loading')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)

  useEffect(() => {
    let live = true
    fetch(`/api/leads/${encodeURIComponent(leadId)}/tier`)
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

  async function save(tier: LeadTier | null) {
    if (busy) return
    setBusy(true); setErr('')
    const prev = mark
    try {
      const r = await fetch(`/api/leads/${encodeURIComponent(leadId)}/tier`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier, note: noteOpen ? note : '' }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setErr(j?.error || 'That did not save.'); setMark(prev); return }
      setMark(j.mark ?? null)
      setNote(''); setNoteOpen(false)
    } catch {
      setErr('That did not save.'); setMark(prev)
    } finally { setBusy(false) }
  }

  const current = mark?.tier ?? null
  return (
    <div className="space-y-1.5" aria-label="Lead quality">
      <div className="flex items-center gap-2 flex-wrap">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Lead quality</span>
        <div role="radiogroup" aria-label="Lead quality tier" className="inline-flex rounded-lg border border-gray-300 overflow-hidden">
          {LEAD_TIERS.map((t, i) => (
            <button key={t} type="button" role="radio" aria-checked={current === t} disabled={busy}
              onClick={() => save(current === t ? null : t)}
              title={`${LEAD_TIER_HINT[t]}${current === t ? ' — click again to clear' : ''}`}
              className={`px-2.5 py-1 text-xs font-semibold disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${i ? 'border-l border-gray-300' : ''} ${current === t ? ON[t] : 'bg-white text-gray-700 hover:bg-gray-100'}`}>
              {LEAD_TIER_LABEL[t]}
            </button>
          ))}
        </div>
        {!noteOpen && (
          <button type="button" onClick={() => setNoteOpen(true)}
            className="text-[11px] text-gray-500 hover:text-gray-800 underline decoration-dotted underline-offset-2">
            add why
          </button>
        )}
      </div>
      {noteOpen && (
        <input value={note} onChange={(e) => setNote(e.target.value.slice(0, MAX_TIER_NOTE))}
          placeholder="Optional: why this tier (saved with the next click)"
          aria-label="Why this tier"
          className="w-full rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 placeholder:text-gray-400" />
      )}
      <p className="text-[11px] text-gray-500">
        {busy ? 'Saving…'
          : mark?.tier ? <>{LEAD_TIER_HINT[mark.tier]} · marked {timeAgo(mark.at)} by {mark.by.split('@')[0]}{mark.note ? ` — ${mark.note}` : ''}</>
          : 'Not marked yet'}
      </p>
      {mark?.tier === 3 && (
        <p className="text-[11px] font-medium text-amber-700">This is a Tier 3 lead.</p>
      )}
      {err && <p role="alert" className="text-[11px] font-medium text-red-700">{err}</p>}
    </div>
  )
}
