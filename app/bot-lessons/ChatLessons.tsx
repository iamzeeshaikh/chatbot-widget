'use client'
// The WEBSITE CHAT assistant's lessons (lib/chatlearn.ts): learned every night
// at 2:30 AM from the day's chats, plus one pinned lesson per reply a member
// marked as a mistake (lib/botmistake.ts). Admins add or remove lessons here.
import { useEffect, useState } from 'react'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { formatDateTime } from '@/lib/datetime'

interface Lesson { id: string; text: string; from: string; at: string; evidence?: string; markId?: string; markedByName?: string }
interface Run { at: string; ok: boolean; why?: string; chats: number; mistakes: { quote: string; problem: string; type?: string }[]; before: number; after: number; checks?: Record<string, number>; replies?: number }
interface Mark { id: string; chat: string; site: string; botText: string; correction: string; byName: string; at: string; lesson?: string; lessonId?: string; lessonRejected?: string }
interface Data { lessons: Lesson[]; runs: Run[]; marks: Mark[] }

export default function ChatLessons() {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => fetch('/api/crm/bot-learn?list=1&kind=chat').then(async (r) => {
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { setErr(j.error || 'Admins only'); return }
    setData({ lessons: j.lessons ?? [], runs: j.runs ?? [], marks: j.marks ?? [] })
  })
  useEffect(() => { void load() }, [])
  async function post(body: Record<string, unknown>) {
    const r = await fetch('/api/crm/bot-learn', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'chat', ...body }) })
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { setErr(j.error || 'Could not save'); return false }
    setData({ lessons: j.lessons ?? [], runs: j.runs ?? [], marks: j.marks ?? [] }); setErr(''); return true
  }
  async function reviewNow() {
    setBusy(true); setErr('')
    const r = await fetch('/api/crm/bot-learn?part=chat')
    const j = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok || j.ok === false) setErr(j.why || j.error || 'The review failed')
    await load()
  }
  const last = data?.runs?.[0]
  return (
    <section className="space-y-3 pt-4 border-t border-gray-200">
      <div className="flex items-start gap-3">
        <div>
          <h2 className="text-sm font-bold text-gray-900">Website chat assistant</h2>
          <p className="text-xs text-gray-500">Every night at 2:30 AM it reviews the day&apos;s chats and learns from its mistakes. A reply anyone marks as a mistake in a chat becomes a pinned lesson at once. The no-price rule always wins.</p>
        </div>
        <button type="button" onClick={() => void reviewNow()} disabled={busy}
          className="ml-auto shrink-0 inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-800 hover:bg-gray-50 disabled:opacity-50">
          <RefreshCw size={14} aria-hidden className={busy ? 'animate-spin' : ''} /> {busy ? 'Reviewing…' : 'Review chats now'}
        </button>
      </div>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      {last && (
        <p className="text-xs text-gray-600">
          Last review {formatDateTime(last.at)}: {last.ok ? `${last.chats} chats, ${last.mistakes.length} mistakes found${last.replies ? `, ${last.replies} replies checked` : ''}${last.checks && Object.keys(last.checks).length ? ` (${Object.entries(last.checks).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}` : `failed: ${last.why ?? 'unknown'}`}{last.ok && last.why ? ` · ${last.why}` : ''}
        </p>
      )}
      <form className="rounded-xl border border-gray-200 bg-white p-3 flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await post({ action: 'add', text })) setText('') }}>
        <input value={text} onChange={(e) => setText(e.target.value)} className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
          placeholder="Teach the chat assistant, e.g. When a visitor gives only a quantity, ask for the size next." />
        <button type="submit" className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700"><Plus size={14} aria-hidden /> Add</button>
      </form>
      <ul className="space-y-2">
        {(data?.lessons ?? []).map((l) => (
          <li key={l.id} className="rounded-xl border border-gray-200 bg-white p-3 flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm text-gray-900">{l.text}</p>
              <p className="mt-1 text-[11px] text-gray-500">
                <span className={`inline-block rounded-full border px-2 py-0.5 font-semibold ${l.markId ? 'bg-red-100 text-red-700 border-red-300' : l.from === 'owner' ? 'bg-green-100 text-green-700 border-green-300' : 'bg-blue-100 text-blue-700 border-blue-300'}`}>
                  {l.markId ? `pinned · marked by ${l.markedByName ?? 'a member'}` : l.from === 'owner' ? 'pinned · added by hand' : 'from the nightly review'}
                </span>
                {l.evidence ? <span className="ml-2">{l.evidence}</span> : null}
              </p>
            </div>
            <button type="button" aria-label="Remove this lesson" onClick={() => void post({ action: 'remove', id: l.id })}
              className="p-1.5 rounded-lg text-gray-400 hover:bg-red-50 hover:text-red-700"><Trash2 size={15} aria-hidden /></button>
          </li>
        ))}
      </ul>
      {data && data.lessons.length === 0 && <p className="text-sm text-gray-500">No chat lessons yet.</p>}
      {data && data.marks.length > 0 && (
        <div>
          <h3 className="text-xs font-semibold text-gray-700 mb-1">Replies marked as mistakes ({data.marks.length})</h3>
          <ul className="space-y-2">
            {data.marks.map((m) => (
              <li key={m.id} className="rounded-xl border border-gray-200 bg-white p-3 text-sm">
                <p className="text-gray-500 text-xs">{m.byName} · {formatDateTime(m.at)} · {m.site} · <a className="underline" href={`/?tab=conversations&session=${encodeURIComponent(m.chat)}&site=${encodeURIComponent(m.site)}`}>open chat</a></p>
                <p className="mt-1 text-gray-700"><span className="font-semibold">Assistant said:</span> {m.botText.slice(0, 300)}</p>
                <p className="mt-1 text-gray-900"><span className="font-semibold">Should have:</span> {m.correction}</p>
                <p className="mt-1 text-xs text-gray-500">{m.lessonId ? `Lesson: ${m.lesson}` : `Not made into a lesson: ${m.lessonRejected ?? 'unknown'}`}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
