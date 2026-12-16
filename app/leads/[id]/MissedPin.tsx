'use client'

// "Missed — reply now" on the lead record (lib/missedlead.ts): the enquiry
// reached ZeeOps late and nobody has emailed the customer since. Clears itself
// on the first email; "Answered elsewhere" clears it by hand (a reply from
// Gmail, a call). Renders nothing when the lead is not pinned.

import { useEffect, useState } from 'react'
import { timeAgo } from '@/lib/datetime'
import { MISSED_LABEL, type MissedPin } from '@/lib/missedleadcore'

export default function MissedPinBanner({ leadId }: { leadId: string }) {
  const [pin, setPin] = useState<MissedPin | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    let live = true
    fetch(`/api/leads/${encodeURIComponent(leadId)}/missed`)
      .then(async (r) => { if (!live || !r.ok) return; const j = await r.json().catch(() => null); setPin(j?.pin ?? null) })
      .catch(() => {})
    return () => { live = false }
  }, [leadId])

  if (!pin) return null

  async function clear() {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const r = await fetch(`/api/leads/${encodeURIComponent(leadId)}/missed`, { method: 'DELETE' })
      if (!r.ok) { setErr('That did not save.'); return }
      setPin(null)
    } catch { setErr('That did not save.') } finally { setBusy(false) }
  }

  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-red-300 bg-red-100 px-3 py-2 text-xs text-red-700">
      <span className="font-bold uppercase tracking-wide">{MISSED_LABEL}</span>
      <span className="flex-1 min-w-[12rem]">
        ZeeOps filed this enquiry late{pin.reason ? ` (${pin.reason})` : ''}. It stays at the top of the leads list until somebody emails the customer.
        <span> Pinned {timeAgo(pin.at)}.</span>
      </span>
      <button onClick={clear} disabled={busy}
        className="shrink-0 rounded-md border border-red-300 bg-white px-2 py-1 font-semibold text-red-700 hover:bg-red-100 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
        {busy ? '…' : 'Answered elsewhere — clear'}
      </button>
      {err && <span className="w-full text-red-700">{err}</span>}
    </div>
  )
}
