'use client'

// ZeeDesk: the assistant's help above an email being written on a lead, in
// the composer and in the drafted-reply card. It writes or rewrites the email
// for THIS customer under the same rules the email assistant is held to,
// shows the result, and puts it into the editor only when the agent selects
// "Use this". It never sends.
//
//   POST /api/ask/compose   { leadId, action, instruction, draftText } → { html, text, problem }
//   POST /api/ask/compose   { leadId, action: 'check', text }          → the agent's own edit, checked
//
// A suggestion that breaks a rule (a price, a minimum or a turnaround the site
// does not state, a promised sample or date) comes back with the reason and
// cannot be used until it is written again or the agent's edit passes the check.

import { useState } from 'react'
import { Check, Loader2, RotateCcw, Sparkles, TriangleAlert, X } from 'lucide-react'
import { sanitizeHtml } from '@/lib/richtext'
import { BTN_PLAIN, BTN_PRIMARY, INPUT, TEXTAREA } from './ui'

type Action = 'write' | 'improve' | 'shorter' | 'friendly' | 'professional' | 'answer' | 'custom'
const ACTIONS: { id: Exclude<Action, 'custom'>; label: string; needsDraft: boolean }[] = [
  { id: 'write', label: 'Write a reply', needsDraft: false },
  { id: 'improve', label: 'Improve', needsDraft: true },
  { id: 'shorter', label: 'Shorter', needsDraft: true },
  { id: 'friendly', label: 'More friendly', needsDraft: true },
  { id: 'professional', label: 'More professional', needsDraft: true },
  { id: 'answer', label: 'Answer their questions', needsDraft: false },
]

interface Suggestion { html: string; text: string; problem: string | null }
const SMALL = '!h-7 !px-2 !text-[12px]'

export default function AiHelp({ leadId, draftText, onUse }: {
  leadId: string
  /** The editor's current plain text, sent so "Improve" and the rest work on it. */
  draftText: string
  onUse: (html: string, text: string) => void
}) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<Action | 'check' | null>(null)
  const [instruction, setInstruction] = useState('')
  const [last, setLast] = useState<{ action: Action; instruction: string } | null>(null)
  const [sug, setSug] = useState<Suggestion | null>(null)
  const [edit, setEdit] = useState<string | null>(null)
  const [err, setErr] = useState('')
  const hasDraft = draftText.trim().length > 0

  async function call(body: Record<string, unknown>, kind: Action | 'check') {
    setBusy(kind); setErr('')
    try {
      const r = await fetch('/api/ask/compose', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leadId, ...body }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.html) { setErr((j && typeof j.error === 'string' && j.error) || 'The assistant is not available right now.'); return }
      setSug({ html: sanitizeHtml(j.html), text: String(j.text ?? ''), problem: j.problem ?? null }); setEdit(null)
    } catch { setErr('The assistant could not be reached. Check your connection and try again.') } finally { setBusy(null) }
  }
  const run = (action: Action, instr = '') => { setLast({ action, instruction: instr }); void call({ action, instruction: instr, draftText }, action) }

  return (
    <div className="border-b border-[#e9ebed] bg-white">
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="h-7 px-2 rounded-md border border-[#bcdcf5] bg-[#edf7ff] text-[12px] font-semibold text-[#144a75] inline-flex items-center gap-1.5 hover:bg-[#dceefb] outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40">
          <Sparkles size={13} aria-hidden />Help me write
        </button>
        {!open && <span className="truncate text-[11px] text-[#68737d]">Write or rewrite this email for the customer. Nothing is sent until you send it.</span>}
      </div>
      {open && (
        <div className="space-y-2 px-2.5 pb-3">
          <div className="flex flex-wrap gap-1.5">
            {ACTIONS.map((a) => (
              <button key={a.id} type="button" disabled={!!busy || (a.needsDraft && !hasDraft)} onClick={() => run(a.id)}
                title={a.needsDraft && !hasDraft ? 'Write something first, or use "Write a reply"' : undefined}
                className={`${BTN_PLAIN} ${SMALL}`}>
                {busy === a.id ? <Loader2 size={12} className="animate-spin" aria-label="Working" /> : a.label}
              </button>
            ))}
          </div>
          <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (instruction.trim()) run('custom', instruction.trim()) }}>
            <input value={instruction} onChange={(e) => setInstruction(e.target.value.slice(0, 500))} aria-label="Instruction for the assistant"
              placeholder='Or say what it should do, for example "ask for their artwork"' className={`${INPUT} !h-8 min-w-0 flex-1 !text-[12px]`} />
            <button type="submit" disabled={!!busy || !instruction.trim()} className={`${BTN_PRIMARY} shrink-0`}>
              {busy === 'custom' ? <Loader2 size={12} className="animate-spin" aria-label="Working" /> : 'Go'}
            </button>
          </form>
          {busy && busy !== 'check' && <p className="flex items-center gap-1.5 text-[11px] text-[#68737d]"><Loader2 size={12} className="animate-spin" aria-hidden />Reading the conversation and writing…</p>}
          {err && <p role="alert" className="text-[12px] text-[#cc3340]">{err}</p>}
          {sug && (
            <div className={`rounded-md border p-2.5 ${sug.problem ? 'border-[#f1dfb4] bg-[#fff8e6]' : 'border-[#e9ebed] bg-[#f8f9f9]'}`}>
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-[#68737d]">Suggestion</p>
              {edit === null
                ? <div className="max-h-64 overflow-y-auto text-[13px] leading-relaxed text-[#2f3941] [scrollbar-width:thin] [&_li]:ml-4 [&_ol]:list-decimal [&_p]:my-1.5 [&_ul]:list-disc" dangerouslySetInnerHTML={{ __html: sug.html }} />
                : <textarea value={edit} onChange={(e) => setEdit(e.target.value)} rows={8} aria-label="Edit the suggestion" className={`${TEXTAREA} resize-y`} />}
              {sug.problem && (
                <p className="mt-2 flex items-start gap-1.5 text-[12px] text-[#703815]">
                  <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />
                  <span>This cannot be used as written: {sug.problem}. Try again, or edit it and check your edit.</span>
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button type="button" disabled={!!sug.problem || !!busy || edit !== null} onClick={() => { onUse(sug.html, sug.text); setSug(null); setOpen(false) }} className={`${BTN_PRIMARY} ${SMALL}`}>
                  <Check size={13} aria-hidden />Use this
                </button>
                {last && (
                  <button type="button" disabled={!!busy} onClick={() => run(last.action, last.instruction)} className={`${BTN_PLAIN} ${SMALL}`}><RotateCcw size={12} aria-hidden />Try again</button>
                )}
                {sug.problem && edit === null && (
                  <button type="button" onClick={() => setEdit(sug.text)} className={`${BTN_PLAIN} ${SMALL}`}>Edit it</button>
                )}
                {edit !== null && (
                  <button type="button" disabled={!!busy || !edit.trim()} onClick={() => void call({ action: 'check', text: edit }, 'check')} className={`${BTN_PLAIN} ${SMALL}`}>
                    {busy === 'check' ? 'Checking…' : 'Check my edit'}
                  </button>
                )}
                <button type="button" onClick={() => { setSug(null); setEdit(null) }} aria-label="Dismiss the suggestion" className="ml-auto h-7 w-7 rounded inline-flex items-center justify-center text-[#68737d] hover:bg-[#e9ebed]"><X size={13} aria-hidden /></button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
