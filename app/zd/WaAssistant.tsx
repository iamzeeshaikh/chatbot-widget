'use client'

// ZeeDesk: the WhatsApp assistant's switch for one lead.
//
// The assistant answers a customer on WhatsApp when nobody on the team has
// within a few minutes. This is the control that stops it for one customer
// (an agent is handling them personally) and lets it answer again later. The
// server keeps the setting on the lead; if it refuses this account the switch
// is simply not drawn.

import { useEffect, useId, useState } from 'react'
import { Bot } from 'lucide-react'
import { Notice, postJson } from './ui'

interface BotState { off: boolean; workspaceOn: boolean; delayMin: number }

export default function WaAssistant({ leadId }: { leadId: string }) {
  const [bot, setBot] = useState<BotState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const api = `/api/leads/${encodeURIComponent(leadId)}/wa-bot`
  const uid = useId()

  useEffect(() => {
    let alive = true
    fetch(api).then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive && d && typeof d.off === 'boolean') setBot({ off: d.off, workspaceOn: d.workspaceOn !== false, delayMin: Number(d.delayMin) || 3 }) })
      .catch(() => { /* no switch is drawn */ })
    return () => { alive = false }
  }, [api])

  if (!bot) return null

  async function toggle() {
    if (!bot || busy) return
    const next = !bot.off
    setBusy(true); setError('')
    try {
      const res = await fetch(api, postJson({ off: next }))
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(typeof d.error === 'string' && d.error !== 'Not allowed' ? d.error : 'The assistant setting was not saved. Try again.'); return }
      setBot({ ...bot, off: next })
    } catch {
      setError('The assistant setting was not saved. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }

  const on = !bot.off
  const minutes = `${bot.delayMin} minute${bot.delayMin === 1 ? '' : 's'}`
  const explain = !bot.workspaceOn
    ? 'The assistant is switched off for the whole team right now, so it answers nobody.'
    : on
      ? `If nobody replies within ${minutes}, the assistant answers this customer. It stays quiet for 24 hours after anyone on the team contacts them.`
      : 'The assistant will not answer this customer. Only the team replies.'

  return (
    <div className="mb-2">
      <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#68737d]">
        <Bot size={14} className="shrink-0" aria-hidden />
        <span id={`${uid}-label`} className="font-medium text-[#2f3941]">Assistant replies</span>
        <button type="button" role="switch" aria-checked={on} aria-labelledby={`${uid}-label`} aria-describedby={`${uid}-help`}
          onClick={() => void toggle()} disabled={busy}
          className={`relative h-5 w-9 shrink-0 rounded-full transition-colors outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 disabled:opacity-40 ${on ? 'bg-[#1f73b7]' : 'bg-[#87929d]'}`}>
          <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-[left] ${on ? 'left-[18px]' : 'left-0.5'}`} aria-hidden />
        </button>
        <span className="font-medium text-[#2f3941]">{busy ? 'Saving…' : on ? 'On' : 'Off'}</span>
        <span id={`${uid}-help`} className="min-w-0">{explain}</span>
      </div>
      <Notice text={error} bad />
    </div>
  )
}
