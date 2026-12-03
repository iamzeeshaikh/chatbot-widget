'use client'

// Lead quality in ZeeDesk: the sales person's own verdict on a lead, Tier 1
// (top quality), Tier 2 or Tier 3, with an optional line saying why. Nothing
// here decides a tier and nothing is sent to the customer.
//
// TierChip is the mark as shown on the leads list and the pipeline.
// LeadTierControl sets, changes and clears it on the lead record, through
// /api/leads/[id]/tier, which checks that the member may open that lead and
// that the workspace carries lead quality. A screen shows either piece only
// when hasFeature(workspace, 'leadtier') says so.

import { useEffect, useState } from 'react'
import { timeAgo } from '@/lib/datetime'
import {
  LEAD_TIERS, LEAD_TIER_HINT, LEAD_TIER_LABEL, MAX_TIER_NOTE, isLeadTier, type LeadTier, type LeadTierMark,
} from '@/lib/leadtiercore'
import { BTN_PLAIN, BTN_PRIMARY, Chip, INPUT, LABEL, Notice, postJson, short } from './ui'
import { serverText } from './serverText'

const TONE: Record<LeadTier, 'green' | 'blue' | 'amber'> = { 1: 'green', 2: 'blue', 3: 'amber' }

/** The mark on a row or a card. Draws nothing for a lead nobody has marked. */
export function TierChip({ tier }: { tier?: number | null }) {
  if (!isLeadTier(tier)) return null
  return (
    <span title={`Lead quality: ${LEAD_TIER_HINT[tier].toLowerCase()}. Set by the sales person on the lead record.`}>
      <Chip tone={TONE[tier]}>{LEAD_TIER_LABEL[tier]}</Chip>
    </span>
  )
}

export function LeadTierControl({ leadId, onChanged }: {
  leadId: string
  /** Called after a mark is saved or cleared: the history gains a line about it. */
  onChanged?: () => void
}) {
  const [mark, setMark] = useState<LeadTierMark | null>(null)
  const [state, setState] = useState<'loading' | 'ok' | 'hidden'>('loading')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [note, setNote] = useState('')
  const [noteOpen, setNoteOpen] = useState(false)
  const api = `/api/leads/${encodeURIComponent(leadId)}/tier`

  useEffect(() => {
    let alive = true
    fetch(api)
      .then(async (r) => {
        if (!alive) return
        // Refused (not switched on for this team, or not this member's lead): the control is left out.
        if (!r.ok) { setState('hidden'); return }
        const j = await r.json().catch(() => null)
        if (!alive) return
        setMark(j?.mark ?? null)
        setState('ok')
      })
      .catch(() => { if (alive) setState('hidden') })
    return () => { alive = false }
  }, [api])

  if (state !== 'ok') return null

  const current: LeadTier | null = mark?.tier ?? null

  async function save(tier: LeadTier | null) {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const res = await fetch(api, postJson({ tier, note: tier && noteOpen ? note.trim() : '' }))
      const j = await res.json().catch(() => ({}))
      if (res.status === 401) { window.location.href = '/login'; return }
      if (!res.ok) {
        setErr(j?.error === 'Not allowed' ? 'You do not have permission to mark this lead.' : serverText(j?.error, 'That did not save. Try again.'))
        return
      }
      setMark(j?.mark ?? null)
      setNote(''); setNoteOpen(false)
      onChanged?.()
    } catch {
      setErr('Could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div>
      <label htmlFor="zd-tier" className={LABEL}>Lead quality</label>
      <select id="zd-tier" value={current ?? ''} disabled={busy} className={`${INPUT} cursor-pointer disabled:opacity-50`}
        onChange={(e) => { const v = Number(e.target.value); void save(isLeadTier(v) ? v : null) }}>
        <option value="">Not marked</option>
        {LEAD_TIERS.map((t) => <option key={t} value={t}>{LEAD_TIER_LABEL[t]}: {LEAD_TIER_HINT[t].toLowerCase()}</option>)}
      </select>
      <p className="mt-1 text-[11px] text-[#87929d]">
        {busy ? 'Saving…'
          : mark?.tier ? `Marked ${timeAgo(mark.at)}${mark.by ? ` by ${short(mark.by)}` : ''}`
          : 'Your own judgement of this lead. The customer never sees it.'}
      </p>
      {mark?.tier && mark.note && <p className="mt-0.5 text-[12px] text-[#49545c] break-words">Why: {mark.note}</p>}
      {mark?.tier === 3 && <p className="mt-1 text-[12px] font-medium text-[#ad5918]">This is a Tier 3 lead.</p>}

      {noteOpen ? (
        <div className="mt-2">
          <label htmlFor="zd-tier-note" className={LABEL}>Why this tier (optional)</label>
          <input id="zd-tier-note" value={note} maxLength={MAX_TIER_NOTE} autoFocus disabled={busy} placeholder="For example: large order, ready to buy"
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && current && note.trim()) { e.preventDefault(); void save(current) }
              if (e.key === 'Escape') { e.preventDefault(); setNoteOpen(false); setNote('') }
            }}
            className={INPUT} />
          <div className="mt-2 flex items-center gap-2">
            {current && <button type="button" className={BTN_PRIMARY} disabled={busy || !note.trim()} onClick={() => void save(current)}>Save the reason</button>}
            <button type="button" className={BTN_PLAIN} disabled={busy} onClick={() => { setNoteOpen(false); setNote('') }}>Cancel</button>
          </div>
          {!current && <p className="mt-1 text-[11px] text-[#87929d]">It is saved with the tier you choose above.</p>}
        </div>
      ) : (
        <button type="button" disabled={busy} onClick={() => { setNote(mark?.tier ? mark.note ?? '' : ''); setNoteOpen(true) }}
          className="mt-1 text-[12px] font-medium text-[#1f73b7] hover:text-[#144a75] hover:underline outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 rounded disabled:opacity-50">
          {mark?.tier && mark.note ? 'Change the reason' : 'Add why'}
        </button>
      )}
      <div className="mt-1"><Notice text={err} bad /></div>
    </div>
  )
}
