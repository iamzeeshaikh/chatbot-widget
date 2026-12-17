'use client'

// "Log a call" on the packaging record (ported from WizPack): a call made or
// taken on the agent's own phone, saved as a real call record through
// /api/leads/<id>/call/log. It counts as contact, marks the lead's missed call
// as called back and closes its callback task. Also shows the open missed
// call, if any (record.missedCall). Packaging + ZeeDesk leads only — the page
// renders this for non-sports leads and the route refuses sports itself.

import { useState } from 'react'
import { PhoneMissed } from 'lucide-react'
import { MANUAL_CALL_OUTCOMES, type ManualCallOutcome } from '@/lib/call'
import { formatDateTime, timeAgo } from '@/lib/datetime'

const OUTCOMES = Object.entries(MANUAL_CALL_OUTCOMES) as [ManualCallOutcome, string][]
const FIELD = 'rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-800'

export default function LogCall({ leadId, missedCall, onLogged }: {
  leadId: string
  missedCall: { at: string; kind: 'missed' | 'voicemail' } | null | undefined
  onLogged: () => void
}) {
  const [open, setOpen] = useState(false)
  const [outcome, setOutcome] = useState<ManualCallOutcome>('talked')
  const [direction, setDirection] = useState<'outbound' | 'inbound'>('outbound')
  const [minutes, setMinutes] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function save() {
    setBusy(true); setErr('')
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}/call/log`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome, direction, minutes: Number(minutes) || 0, note }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(d.error || 'The call did not save. Try again.'); return }
      setOpen(false); setMinutes(''); setNote(''); setOutcome('talked'); setDirection('outbound')
      onLogged()
    } catch {
      setErr('The call did not save. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="px-3 pb-2 space-y-1.5">
      {missedCall && (
        <p className="flex items-center gap-1.5 rounded-md bg-red-50 border border-red-200 px-2 py-1 text-[11px] text-red-800" title={formatDateTime(missedCall.at)}>
          <PhoneMissed className="w-3.5 h-3.5 shrink-0" aria-hidden />
          {missedCall.kind === 'voicemail' ? 'Voicemail' : 'Missed call'} {timeAgo(missedCall.at)}: not called back yet
        </p>
      )}
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="text-[11px] font-semibold text-blue-700 hover:underline">
          Log a call from your own phone
        </button>
      ) : (
        <div className="rounded-md border border-gray-200 bg-gray-50 p-2 space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            <select aria-label="Who called" className={FIELD} value={direction} onChange={(e) => setDirection(e.target.value === 'inbound' ? 'inbound' : 'outbound')}>
              <option value="outbound">I called them</option>
              <option value="inbound">They called me</option>
            </select>
            <select aria-label="What happened" className={FIELD} value={outcome} onChange={(e) => setOutcome(e.target.value as ManualCallOutcome)}>
              {OUTCOMES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            {outcome === 'talked' && (
              <input aria-label="Minutes" type="number" min={0} max={600} step={1} placeholder="Minutes" value={minutes}
                onChange={(e) => setMinutes(e.target.value)} className={`${FIELD} w-20`} />
            )}
          </div>
          <textarea aria-label="Notes" rows={2} maxLength={4000} placeholder="Notes (optional)" value={note} onChange={(e) => setNote(e.target.value)}
            className={`${FIELD} w-full`} />
          <div className="flex items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void save()}
              className="rounded-md bg-gray-900 px-2.5 py-1 text-xs font-semibold text-white hover:bg-gray-800 disabled:opacity-40">{busy ? 'Saving…' : 'Save call'}</button>
            <button type="button" disabled={busy} onClick={() => { setOpen(false); setErr('') }} className="text-xs text-gray-600 hover:underline">Cancel</button>
          </div>
          <p className="text-[10px] text-gray-500">Counts as contact and clears a missed call. Nothing is dialled.</p>
          {err && <p role="alert" className="text-[11px] text-red-700">{err}</p>}
        </div>
      )}
    </div>
  )
}
