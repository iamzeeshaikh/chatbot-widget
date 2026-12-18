'use client'

// ZeeDesk: the WEBSITE CHAT assistant's lessons (lib/chatlearn.ts, its own
// ZeeDesk list): learned every night at 2:30 AM from the day's chats on this
// team's sites, plus one pinned lesson per reply a member marked as a mistake
// in Chats (lib/botmistake.ts). Same routes as the packaging page, `kind: chat`;
// the route picks the list from the signed-in admin's own workspace.

import { useEffect, useState } from 'react'
import { Plus, RefreshCw, Trash2 } from 'lucide-react'
import { formatDateTime } from '@/lib/datetime'
import { Chip, postJson, BTN_PLAIN, BTN_PRIMARY, CARD, INPUT } from '../ui'

interface Lesson { id: string; text: string; from: string; at: string; evidence?: string; markId?: string; markedByName?: string }
interface Run { at: string; ok: boolean; why?: string; chats: number; mistakes: { quote: string }[]; checks?: Record<string, number>; replies?: number }
interface Mark { id: string; chat: string; site: string; botText: string; correction: string; byName: string; at: string; lesson?: string; lessonId?: string; lessonRejected?: string }
interface Data { lessons: Lesson[]; runs: Run[]; marks: Mark[] }

export default function ChatLessons() {
  const [data, setData] = useState<Data | null>(null)
  const [err, setErr] = useState('')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const take = (j: { lessons?: Lesson[]; runs?: Run[]; marks?: Mark[] }) => setData({ lessons: j.lessons ?? [], runs: j.runs ?? [], marks: j.marks ?? [] })
  const load = () => fetch('/api/crm/bot-learn?list=1&kind=chat').then(async (r) => {
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { setErr(j.error || 'For admins only.'); return }
    take(j)
  }).catch(() => setErr('Could not load the chat lessons.'))
  useEffect(() => { void load() }, [])
  async function post(body: Record<string, unknown>) {
    const r = await fetch('/api/crm/bot-learn', postJson({ kind: 'chat', ...body }))
    const j = await r.json().catch(() => ({}))
    if (!r.ok) { setErr(j.error || 'Could not save.'); return false }
    take(j); setErr(''); return true
  }
  async function reviewNow() {
    setBusy(true); setErr('')
    const r = await fetch('/api/crm/bot-learn?part=chat').catch(() => null)
    const j = r ? await r.json().catch(() => ({})) : {}
    setBusy(false)
    if (!r || !r.ok || j.ok === false) setErr(j.why || j.error || 'The review failed.')
    await load()
  }
  const last = data?.runs?.[0]
  return (
    <section className={`${CARD} p-4 space-y-3`} aria-labelledby="zd-chat-lessons">
      <div className="flex items-start gap-3">
        <div>
          <h2 id="zd-chat-lessons" className="text-[15px] font-semibold text-[#2f3941]">Website chat assistant</h2>
          <p className="text-[12px] text-[#68737d]">Every night at 2:30 AM it reviews the day’s chats and learns from its mistakes. A reply anyone marks as a mistake in Chats becomes a pinned lesson at once. The no-price rule always wins.</p>
        </div>
        <button type="button" className={`${BTN_PLAIN} ml-auto shrink-0`} onClick={() => void reviewNow()} disabled={busy}>
          <RefreshCw size={14} aria-hidden className={busy ? 'animate-spin' : ''} />{busy ? 'Reviewing…' : 'Review chats now'}
        </button>
      </div>
      {err && <p role="alert" className="text-[12px] text-[#cc3340]">{err}</p>}
      {last && (
        <p className="text-[12px] text-[#49545c]">
          Last review {formatDateTime(last.at)}: {last.ok ? `${last.chats} chats, ${last.mistakes.length} mistakes found${last.replies ? `, ${last.replies} replies checked` : ''}${last.checks && Object.keys(last.checks).length ? ` (${Object.entries(last.checks).map(([k, v]) => `${k} ${v}`).join(', ')})` : ''}` : `failed: ${last.why ?? 'unknown'}`}{last.ok && last.why ? ` · ${last.why}` : ''}
        </p>
      )}
      <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); if (await post({ action: 'add', text })) setText('') }}>
        <input value={text} onChange={(e) => setText(e.target.value)} className={`${INPUT} flex-1`} aria-label="A new chat lesson"
          placeholder="Teach the chat assistant, e.g. When a visitor gives only a quantity, ask for the size next." />
        <button type="submit" className={BTN_PRIMARY} disabled={text.trim().length < 8}><Plus size={14} aria-hidden />Add</button>
      </form>
      <ul className="space-y-2">
        {(data?.lessons ?? []).map((l) => (
          <li key={l.id} className="flex items-start gap-3 rounded-md border border-[#e9ebed] p-3">
            <div className="flex-1 min-w-0">
              <p className="text-[13px] text-[#2f3941]">{l.text}</p>
              <p className="mt-1 text-[12px] text-[#68737d]">
                <Chip tone={l.markId ? 'red' : l.from === 'owner' ? 'green' : 'blue'}>{l.markId ? `Pinned · marked by ${l.markedByName ?? 'a member'}` : l.from === 'owner' ? 'Pinned · added by an admin' : 'Nightly review'}</Chip>
                {l.evidence ? <span className="ml-2">{l.evidence}</span> : null}
              </p>
            </div>
            <button type="button" className={BTN_PLAIN} aria-label={`Remove the lesson: ${l.text.slice(0, 80)}`} onClick={() => void post({ action: 'remove', id: l.id })}><Trash2 size={13} aria-hidden />Remove</button>
          </li>
        ))}
      </ul>
      {data && data.lessons.length === 0 && <p className="text-[13px] text-[#68737d]">No chat lessons yet.</p>}
      {data && data.marks.length > 0 && (
        <div>
          <h3 className="text-[13px] font-semibold text-[#2f3941] mb-1">Replies marked as mistakes ({data.marks.length})</h3>
          <ul className="space-y-2">
            {data.marks.map((m) => (
              <li key={m.id} className="rounded-md border border-[#e9ebed] p-3 text-[13px]">
                <p className="text-[12px] text-[#68737d]">{m.byName} · {formatDateTime(m.at)} · {m.site} · <a className="underline" href={`#chats/${encodeURIComponent(m.chat)}`}>Open chat</a></p>
                <p className="mt-1 text-[#49545c]"><span className="font-semibold">Assistant said:</span> {m.botText.slice(0, 300)}</p>
                <p className="mt-1 text-[#2f3941]"><span className="font-semibold">Should have:</span> {m.correction}</p>
                <p className="mt-1 text-[12px] text-[#68737d]">{m.lessonId ? `Lesson: ${m.lesson}` : `Not made into a lesson: ${m.lessonRejected ?? 'unknown'}`}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}
