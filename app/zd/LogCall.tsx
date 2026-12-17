'use client'

// ZeeDesk: "Log a call" on the record and the open missed-call line. Same
// route as the other dashboard (/api/leads/<id>/call/log): a call made or
// taken on the agent's own phone becomes a real call record, counts as
// contact, marks the missed call as called back and closes its callback task.

import { useState } from 'react'
import { PhoneMissed } from 'lucide-react'
import { MANUAL_CALL_OUTCOMES, type ManualCallOutcome } from '@/lib/call'
import { formatDateTime, timeAgo } from '@/lib/datetime'
import { BTN_PLAIN, BTN_PRIMARY, Notice, SELECT, TEXTAREA, INPUT, postJson } from './ui'

const OUTCOMES = Object.entries(MANUAL_CALL_OUTCOMES) as [ManualCallOutcome, string][]
const clean = (t: unknown) => (typeof t === 'string' ? t.replace(/\bzeeops\b/gi, 'this app').trim() : '')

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
      const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}/call/log`, postJson({ outcome, direction, minutes: Number(minutes) || 0, note }))
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setErr(clean(d.error) || 'The call did not save. Try again.'); return }
      setOpen(false); setMinutes(''); setNote(''); setOutcome('talked'); setDirection('outbound')
      onLogged()
    } catch {
      setErr('Could not reach the server. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-2 space-y-1.5">
      {missedCall && (
        <p className="flex items-center gap-1.5 rounded-md border border-[#cc3340]/30 bg-[#fff0f1] px-2 py-1 text-[12px] text-[#cc3340]" title={formatDateTime(missedCall.at)}>
          <PhoneMissed size={14} className="shrink-0" aria-hidden />
          {missedCall.kind === 'voicemail' ? 'Voicemail' : 'Missed call'} {timeAgo(missedCall.at)}: not called back yet
        </p>
      )}
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className={`${BTN_PLAIN} w-full justify-center`}>Log a call from your own phone</button>
      ) : (
        <div className="rounded-md border border-[#d8dcde] bg-[#f8f9f9] p-2 space-y-1.5">
          <div className="flex flex-wrap gap-1.5">
            <select aria-label="Who called" className={`${SELECT} !h-8`} value={direction} onChange={(e) => setDirection(e.target.value === 'inbound' ? 'inbound' : 'outbound')}>
              <option value="outbound">I called them</option>
              <option value="inbound">They called me</option>
            </select>
            <select aria-label="What happened" className={`${SELECT} !h-8`} value={outcome} onChange={(e) => setOutcome(e.target.value as ManualCallOutcome)}>
              {OUTCOMES.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            {outcome === 'talked' && (
              <input aria-label="Minutes" type="number" min={0} max={600} step={1} placeholder="Minutes" value={minutes}
                onChange={(e) => setMinutes(e.target.value)} className={`${INPUT} !w-24 !h-8`} />
            )}
          </div>
          <textarea aria-label="Notes" rows={2} maxLength={4000} placeholder="Notes (optional)" value={note} onChange={(e) => setNote(e.target.value)} className={TEXTAREA} />
          <div className="flex items-center gap-2">
            <button type="button" disabled={busy} onClick={() => void save()} className={BTN_PRIMARY}>{busy ? 'Saving…' : 'Save call'}</button>
            <button type="button" disabled={busy} onClick={() => { setOpen(false); setErr('') }} className={BTN_PLAIN}>Cancel</button>
          </div>
          <p className="text-[11px] text-[#68737d]">Counts as contact and clears a missed call. Nothing is dialled.</p>
          <Notice text={err} bad />
        </div>
      )}
    </div>
  )
}
