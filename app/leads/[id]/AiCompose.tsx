'use client'
// The AI control above an email being written on the lead record — the
// composer drawer and the bot-draft card (lib/askleadops.ts). It drafts or
// rewrites the email for THIS customer under the same rules the bot is held
// to, shows the result, and only puts it into the editor when the agent
// clicks "Use this". It never sends. A suggestion that breaks a rule (a price,
// minimum or turnaround the site does not state, a promised sample or date)
// is shown with the reason and cannot be used until it is regenerated or the
// agent's own edit passes the same check.
import { useState } from 'react'
import { Sparkles, Loader2, X, RotateCcw, Check, TriangleAlert } from 'lucide-react'
import { hasFeature, siteWorkspace } from '@/lib/workspaces'
import { sanitizeHtml } from '@/lib/richtext'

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

export default function AiCompose({ leadId, siteId, draftText, onUse, tone = 'gray' }: {
  leadId: string
  siteId: string
  /** The editor's current plain text, sent so "Improve" etc. work on it. */
  draftText: string
  onUse: (html: string, text: string) => void
  tone?: 'gray' | 'amber'
}) {
  const ws = siteWorkspace(siteId)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState<Action | 'check' | null>(null)
  const [instruction, setInstruction] = useState('')
  const [last, setLast] = useState<{ action: Action; instruction: string } | null>(null)
  const [sug, setSug] = useState<Suggestion | null>(null)
  const [edit, setEdit] = useState<string | null>(null)
  const [err, setErr] = useState('')
  if (!ws || !hasFeature(ws, 'askops')) return null

  const hasDraft = draftText.trim().length > 0
  const border = tone === 'amber' ? 'border-amber-300' : 'border-gray-200'

  async function call(body: Record<string, unknown>, kind: Action | 'check') {
    setBusy(kind); setErr('')
    try {
      const r = await fetch('/api/ask/compose', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leadId, ...body }) })
      const j = await r.json().catch(() => null)
      if (!r.ok || !j?.html) { setErr(j?.error ?? 'The assistant is not available right now.'); return }
      setSug({ html: sanitizeHtml(j.html), text: String(j.text ?? ''), problem: j.problem ?? null }); setEdit(null)
    } catch { setErr('Could not reach the assistant. Check your connection and try again.') } finally { setBusy(null) }
  }
  const run = (action: Action, instr = '') => { setLast({ action, instruction: instr }); void call({ action, instruction: instr, draftText }, action) }

  return (
    <div className={`border-b ${border} bg-white`}>
      <div className="flex items-center gap-2 px-3 py-1.5">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className="inline-flex items-center gap-1.5 rounded-md border border-blue-200 bg-blue-50 px-2 py-1 text-[12px] font-semibold text-blue-700 hover:bg-blue-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-400">
          <Sparkles size={13} aria-hidden /> AI help
        </button>
        {!open && <span className="truncate text-[11px] text-gray-500">Write or rewrite this email for the customer. Nothing is sent until you send it.</span>}
      </div>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          <div className="flex flex-wrap gap-1.5">
            {ACTIONS.map((a) => (
              <button key={a.id} type="button" disabled={!!busy || (a.needsDraft && !hasDraft)} onClick={() => run(a.id)}
                title={a.needsDraft && !hasDraft ? 'Write something first, or use "Write a reply"' : undefined}
                className="rounded-full border border-gray-300 bg-gray-50 px-2.5 py-1 text-[12px] text-gray-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800 disabled:opacity-40">
                {busy === a.id ? <Loader2 size={12} className="inline animate-spin" aria-label="Working" /> : a.label}
              </button>
            ))}
          </div>
          <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); if (instruction.trim()) run('custom', instruction.trim()) }}>
            <input value={instruction} onChange={(e) => setInstruction(e.target.value.slice(0, 500))} aria-label="Instruction for the assistant"
              placeholder='Or tell it what to do, e.g. "ask for their artwork" or "say samples are possible"'
              className="min-w-0 flex-1 rounded-md border border-gray-300 bg-white px-2.5 py-1.5 text-[12px] text-gray-900 placeholder:text-gray-400 focus:border-blue-400 focus:outline-none" />
            <button type="submit" disabled={!!busy || !instruction.trim()}
              className="shrink-0 rounded-md bg-blue-600 px-2.5 py-1.5 text-[12px] font-semibold text-white hover:bg-blue-700 disabled:opacity-40">
              {busy === 'custom' ? <Loader2 size={12} className="animate-spin" aria-label="Working" /> : 'Go'}
            </button>
          </form>
          {busy && busy !== 'check' && <p className="flex items-center gap-1.5 text-[11px] text-gray-500"><Loader2 size={12} className="animate-spin" aria-hidden />Reading the thread and writing…</p>}
          {err && <p role="alert" className="text-[12px] text-red-700">{err}</p>}
          {sug && (
            <div className={`rounded-lg border ${sug.problem ? 'border-amber-300 bg-amber-50' : 'border-gray-200 bg-gray-50'} p-2.5`}>
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-gray-500">Suggestion</p>
              {edit === null
                ? <div className="max-h-64 overflow-y-auto text-[13px] leading-relaxed text-gray-800 [&_li]:ml-4 [&_ol]:list-decimal [&_ul]:list-disc" dangerouslySetInnerHTML={{ __html: sug.html }} />
                : <textarea value={edit} onChange={(e) => setEdit(e.target.value)} rows={8} aria-label="Edit the suggestion"
                    className="w-full rounded-md border border-gray-300 bg-white p-2 text-[13px] text-gray-900 focus:border-blue-400 focus:outline-none" />}
              {sug.problem && (
                <p className="mt-2 flex items-start gap-1.5 text-[12px] text-amber-900">
                  <TriangleAlert size={13} className="mt-0.5 shrink-0" aria-hidden />
                  <span>Not usable as written: {sug.problem}. Try again, or edit it and check your edit.</span>
                </p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <button type="button" disabled={!!sug.problem || !!busy || edit !== null} onClick={() => { onUse(sug.html, sug.text); setSug(null); setOpen(false) }}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[12px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-40">
                  <Check size={13} aria-hidden /> Use this
                </button>
                {last && (
                  <button type="button" disabled={!!busy} onClick={() => run(last.action, last.instruction)}
                    className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-white px-2.5 py-1 text-[12px] text-gray-700 hover:bg-gray-100 disabled:opacity-40">
                    <RotateCcw size={12} aria-hidden /> Try again
                  </button>
                )}
                {sug.problem && edit === null && (
                  <button type="button" onClick={() => setEdit(sug.text)} className="rounded-md border border-gray-300 bg-white px-2.5 py-1 text-[12px] text-gray-700 hover:bg-gray-100">Edit it</button>
                )}
                {edit !== null && (
                  <button type="button" disabled={!!busy || !edit.trim()} onClick={() => void call({ action: 'check', text: edit }, 'check')}
                    className="rounded-md border border-blue-300 bg-white px-2.5 py-1 text-[12px] font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-40">
                    {busy === 'check' ? 'Checking…' : 'Check my edit'}
                  </button>
                )}
                <button type="button" onClick={() => { setSug(null); setEdit(null) }} aria-label="Dismiss the suggestion" className="ml-auto rounded p-1 text-gray-500 hover:bg-gray-100"><X size={13} aria-hidden /></button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
