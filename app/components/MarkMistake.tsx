'use client'

// "Mark as mistake" under a website-chat assistant reply (lib/botmistake.ts,
// /api/admin/bot-mistakes). The member writes what the assistant should have
// said; it becomes a pinned chat lesson within a minute. Packaging dashboard
// only (the parent renders it for the packaging workspace); ZeeDesk has its own
// copy in app/zd/MarkMistake.tsx.

import { useEffect, useState } from 'react'

export interface MistakeView {
  id: string; messageId: string; correction: string; byName: string; at: string
  lesson: string | null; lessonAdded: boolean; lessonRejected: string | null; canRemove: boolean
}

// One read per chat, shared by every reply in it (and re-read after a change).
const byChat = new Map<string, { at: number; p: Promise<MistakeView[]> }>()
function loadMarks(sessionId: string, fresh = false): Promise<MistakeView[]> {
  const hit = byChat.get(sessionId)
  if (!fresh && hit && Date.now() - hit.at < 60_000) return hit.p
  const p = fetch(`/api/admin/bot-mistakes?sessionId=${encodeURIComponent(sessionId)}`)
    .then((r) => (r.ok ? r.json() : { marks: [] })).then((d) => (d.marks ?? []) as MistakeView[]).catch(() => [])
  byChat.set(sessionId, { at: Date.now(), p })
  return p
}

export default function MarkMistake({ sessionId, messageId }: { sessionId: string; messageId: string | number }) {
  const id = String(messageId)
  const [mark, setMark] = useState<MistakeView | null>(null)
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  useEffect(() => {
    let dead = false
    loadMarks(sessionId).then((list) => { if (!dead) setMark(list.find((m) => m.messageId === id) ?? null) })
    return () => { dead = true }
  }, [sessionId, id])

  const save = async () => {
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/admin/bot-mistakes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'mark', sessionId, messageId: id, correction: text }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setErr(d.error || 'Could not save the mark.'); return }
      setMark(d.mark); setOpen(false); setText(''); void loadMarks(sessionId, true)
    } finally { setBusy(false) }
  }
  const remove = async () => {
    if (!mark) return
    setBusy(true); setErr('')
    try {
      const r = await fetch('/api/admin/bot-mistakes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'unmark', id: mark.id }) })
      const d = await r.json().catch(() => ({}))
      if (!r.ok) { setErr(d.error || 'Could not remove the mark.'); return }
      setMark(null); void loadMarks(sessionId, true)
    } finally { setBusy(false) }
  }

  if (mark) {
    return (
      <div className="mt-1 max-w-sm lg:max-w-md xl:max-w-lg text-[11px] rounded-lg border border-red-200 bg-red-50 text-red-800 px-2.5 py-1.5">
        <span className="font-semibold">Marked as a mistake</span> by {mark.byName}. Should have said: “{mark.correction}”
        <span className="block text-red-700 mt-0.5">{mark.lessonAdded ? 'The assistant now follows this as a lesson.' : mark.lessonRejected ? `Not made into a lesson: ${mark.lessonRejected}.` : ''}</span>
        {mark.canRemove && <button type="button" onClick={remove} disabled={busy} className="mt-1 underline disabled:opacity-50">Remove mark</button>}
        {err && <span className="block text-red-700">{err}</span>}
      </div>
    )
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="mt-0.5 px-1 text-[10px] text-gray-500 hover:text-red-700 hover:underline">
        Mark as mistake
      </button>
    )
  }
  return (
    <div className="mt-1 w-full max-w-sm lg:max-w-md xl:max-w-lg rounded-lg border border-gray-300 bg-white p-2">
      <label className="block text-[11px] font-medium text-gray-700 mb-1" htmlFor={`mm-${id}`}>What should the assistant have said or done?</label>
      <textarea id={`mm-${id}`} value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={600}
        className="w-full text-sm border border-gray-300 rounded-md px-2 py-1" placeholder="e.g. Answer the size question first, then ask for the email." />
      {err && <p className="text-[11px] text-red-700 mt-1">{err}</p>}
      <div className="flex gap-2 mt-1.5">
        <button type="button" onClick={save} disabled={busy || text.trim().length < 8} className="text-xs px-2.5 py-1 rounded-md bg-red-600 text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save mark'}</button>
        <button type="button" onClick={() => { setOpen(false); setErr('') }} className="text-xs px-2.5 py-1 rounded-md border border-gray-300 text-gray-700">Cancel</button>
      </div>
      <p className="text-[10px] text-gray-500 mt-1">The sent message is not changed. Never write a price here: the assistant never states one.</p>
    </div>
  )
}
