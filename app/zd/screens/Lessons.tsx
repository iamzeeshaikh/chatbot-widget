'use client'

// ZeeDesk: Assistant lessons. What the email assistant has learned from this
// team's own work: drafts an agent edited before sending, drafts an agent
// discarded and what they sent instead, and emails written by hand. An admin
// can add a lesson, remove a wrong one, or ask it to learn now.
//
//   GET  /api/crm/bot-learn?list=1     this workspace's lessons
//   GET  /api/crm/bot-learn?hours=72   learn now from the last three days
//   POST /api/crm/bot-learn            { action: 'add', text } or { action: 'remove', id }
//
// The route picks the list from the signed-in admin's own workspace: nothing
// sent from here can name another team's. It answers 401 both for "signed out"
// and for "not for this account", so that is shown as one plain state.

import { useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { formatDateTime, timeAgo } from '@/lib/datetime'
import {
  Chip, Empty, Notice, PageHead, postJson,
  BTN_PLAIN, BTN_PRIMARY, CARD, INPUT, LABEL,
  type ZdScreenProps,
} from '../ui'
import ChatLessons from './ChatLessons'

type From = 'edited' | 'discarded' | 'human' | 'owner'
interface Lesson { id: string; text: string; from: From; at: string; evidence?: string }
interface Lessons { lessons: Lesson[]; at: string; by: string; learnedFrom?: { edited: number; discarded: number; human: number } }
interface LearnResult { ok?: boolean; signals?: { edited: number; discarded: number; human: number } }
type Status = 'loading' | 'ok' | 'error' | 'unavailable'

const MIN_LENGTH = 8
const MAX_LENGTH = 260
const FROM_LABEL: Record<From, string> = {
  edited: 'An edited draft', discarded: 'A discarded draft', human: 'The team’s own emails', owner: 'Added by an admin',
}
const FROM_TONE: Record<From, 'amber' | 'red' | 'blue' | 'green'> = { edited: 'amber', discarded: 'red', human: 'blue', owner: 'green' }
const SMALL = 'h-7 px-2 rounded-md border border-[#d8dcde] bg-white text-[12px] text-[#2f3941] inline-flex items-center gap-1 hover:bg-[#f8f9f9] disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40'
const cell = 'px-4 py-3 align-top text-[#49545c]'

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/** A lesson is written as an instruction to the assistant and stored as the
 *  model worded it. On this screen it is always "the assistant", and the other
 *  dashboard is never named. Only what is shown changes, not what is stored. */
function tidy(text: unknown): string {
  return typeof text === 'string'
    ? text.replace(/\b(?:quote[- ]reply |quote )?bots?\b/gi, 'assistant').replace(/\bzeeops\b/gi, 'this app').trim()
    : ''
}

export default function Lessons({ me }: ZdScreenProps) {
  const admin = me.role === 'admin'
  const [data, setData] = useState<Lessons | null>(null)
  const [status, setStatus] = useState<Status>('loading')
  const [text, setText] = useState('')
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState('')
  const [note, setNote] = useState<{ text: string; bad: boolean } | null>(null)
  const seq = useRef(0)

  const load = useCallback(async () => {
    if (!admin) return
    const mine = ++seq.current
    const res = await fetch('/api/crm/bot-learn?list=1').catch(() => null)
    if (mine !== seq.current) return
    if (!res) { setStatus('error'); return }
    if (res.status === 401 || res.status === 403) { setStatus('unavailable'); return }
    const body = await res.json().catch(() => null) as Lessons | null
    if (mine !== seq.current) return
    if (!res.ok || !body || !Array.isArray(body.lessons)) { setStatus('error'); return }
    setData(body); setStatus('ok')
  }, [admin])

  useEffect(() => {
    const t = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  /** Add or remove. The server answers with the whole list as it now stands. */
  async function change(body: { action: 'add'; text: string } | { action: 'remove'; id: string }, failed: string): Promise<boolean> {
    try {
      const res = await fetch('/api/crm/bot-learn', postJson(body))
      const json = await res.json().catch(() => null) as Lessons | null
      if (res.status === 401 || res.status === 403) { setNote({ text: 'You are not allowed to change the lessons. Sign in again as an admin.', bad: true }); return false }
      if (!res.ok || !json || !Array.isArray(json.lessons)) { setNote({ text: failed, bad: true }); return false }
      ++seq.current // an older list still on its way must not undo this
      setData(json); setStatus('ok')
      return true
    } catch {
      setNote({ text: 'Could not reach the server. Check your connection and try again.', bad: true })
      return false
    }
  }

  async function add(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    const value = text.replace(/\s+/g, ' ').trim()
    if (value.length < MIN_LENGTH) { setNote({ text: 'Write the lesson as a full sentence.', bad: true }); return }
    setBusy('add'); setNote(null)
    const ok = await change({ action: 'add', text: value }, 'The lesson was not saved. Try again.')
    setBusy('')
    if (ok) { setText(''); setNote({ text: 'Lesson added. The assistant follows it in new drafts within about ten minutes.', bad: false }) }
  }

  async function remove(l: Lesson) {
    if (busy) return
    setBusy(`rm:${l.id}`); setNote(null)
    const ok = await change({ action: 'remove', id: l.id }, 'The lesson was not removed. Try again.')
    setBusy(''); setConfirm('')
    if (ok) setNote({ text: 'Lesson removed.', bad: false })
  }

  async function learnNow() {
    if (busy) return
    setBusy('learn'); setNote({ text: 'Reading the last three days of drafts and emails. This can take a minute or two.', bad: false })
    const res = await fetch('/api/crm/bot-learn?hours=72').catch(() => null)
    const json = res ? await res.json().catch(() => null) as LearnResult | null : null
    setBusy('')
    if (!res) { setNote({ text: 'Could not reach the server. Check your connection and try again.', bad: true }); return }
    if (res.status === 401 || res.status === 403) { setNote({ text: 'You are not allowed to start learning. Sign in again as an admin.', bad: true }); return }
    if (!res.ok || !json || json.ok === false) { setNote({ text: 'Learning did not finish this time. Nothing was changed. Try again in a minute.', bad: true }); return }
    const s = json.signals ?? { edited: 0, discarded: 0, human: 0 }
    if (s.edited + s.discarded + s.human === 0) {
      setNote({ text: 'Nothing new to learn from: in the last three days no draft was edited or discarded and no email was written by hand.', bad: false })
    } else {
      setNote({ text: `Learned from ${plural(s.edited, 'edited draft')}, ${plural(s.discarded, 'discarded draft')} and ${plural(s.human, 'email')} written by hand. The list below is up to date.`, bad: false })
    }
    await load()
  }

  const sub = 'What the email assistant has learned from drafts your team edited or discarded, and from emails written by hand.'

  if (!admin || status === 'unavailable') {
    return (
      <main className="flex-1 min-w-0 overflow-y-auto">
        <PageHead title="Assistant lessons" sub={sub} />
        <div className="px-6 pb-10">
          <Empty text={admin ? 'Assistant lessons are not available on this account.' : 'Assistant lessons are for the admins of this workspace.'} />
        </div>
      </main>
    )
  }

  const lessons = data?.lessons ?? []
  const from = data?.learnedFrom

  return (
    <main className="flex-1 min-w-0 overflow-y-auto text-[13px] text-[#2f3941]">
      <PageHead title="Assistant lessons" sub={sub} actions={
        <button type="button" className={BTN_PLAIN} onClick={() => void learnNow()} disabled={!!busy || status !== 'ok'}>
          <RefreshCw size={14} className={busy === 'learn' ? 'animate-spin' : ''} aria-hidden />{busy === 'learn' ? 'Learning…' : 'Learn now (last 3 days)'}
        </button>
      } />

      <div className="px-6 pb-10 space-y-4 max-w-[1100px]">
        <p className="text-[13px] text-[#49545c] max-w-[820px]">
          Every night the assistant reads what your team changed in its drafts and what your team wrote without it, and turns that into
          short lessons for its next emails. A lesson never overrides its fixed rules: it still quotes no price and makes no promise.
        </p>

        <form onSubmit={add} className={`${CARD} px-4 py-3`} noValidate>
          <label htmlFor="zd-lesson-new" className={LABEL}>Teach it yourself</label>
          <div className="flex flex-wrap items-start gap-2">
            <input id="zd-lesson-new" className={`${INPUT} flex-1 min-w-[240px]`} value={text} maxLength={MAX_LENGTH} disabled={busy === 'add' || status !== 'ok'}
              onChange={(e) => setText(e.target.value)}
              placeholder="For example: For mailer boxes, always ask how many items go in one box." />
            <button type="submit" className={`${BTN_PRIMARY} !h-9`} disabled={!!busy || status !== 'ok' || !text.trim()}>
              {busy === 'add' ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Plus size={14} aria-hidden />}{busy === 'add' ? 'Adding…' : 'Add lesson'}
            </button>
          </div>
          <p className="mt-1.5 text-[12px] text-[#68737d]">One sentence, written as an instruction. Keep it general: no customer names, prices or dates.</p>
        </form>

        {note && <Notice text={note.text} bad={note.bad} />}

        {status === 'error' ? (
          <div className="rounded-lg border border-[#d8dcde] bg-[#f8f9f9] px-5 py-8 text-center" role="alert">
            <p className="text-[13px] text-[#68737d] mb-3">The lessons could not be loaded.</p>
            <button type="button" className={BTN_PLAIN} onClick={() => { setStatus('loading'); void load() }}><RefreshCw size={14} aria-hidden />Try again</button>
          </div>
        ) : status === 'loading' || !data ? (
          <div className="space-y-2" aria-busy="true" aria-label="Loading the lessons">
            {Array.from({ length: 4 }).map((_, i) => <div key={i} className="h-12 rounded-lg bg-[#e9ebed] animate-pulse" />)}
          </div>
        ) : lessons.length === 0 ? (
          <Empty text="The assistant has no lesson yet. It learns from drafts your team edits or discards and from emails written by hand, so the list fills as the team works. You can also add a lesson above, or press Learn now." />
        ) : (
          <>
            <p className="text-[12px] text-[#68737d]">
              {plural(lessons.length, 'lesson')}
              {from ? ` · last learned from ${plural(from.edited, 'edited draft')}, ${plural(from.discarded, 'discarded draft')} and ${plural(from.human, 'email')} written by hand` : ''}
              {data.at ? <span title={formatDateTime(data.at)}>{` · changed ${timeAgo(data.at)}`}</span> : null}
            </p>
            <div className="rounded-lg border border-[#d8dcde] overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead>
                  <tr className="bg-[#f8f9f9] text-left text-[11px] uppercase tracking-wide text-[#68737d]">
                    <th className="px-4 py-2.5 font-semibold">Lesson</th>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Learned from</th>
                    <th className="px-4 py-2.5 font-semibold whitespace-nowrap">Added</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {lessons.map((l) => (
                    <tr key={l.id} className="border-t border-[#e9ebed]">
                      <td className={`${cell} min-w-[280px]`}>
                        <p className="text-[#2f3941] leading-5">{tidy(l.text)}</p>
                        {l.evidence && <p className="mt-0.5 text-[12px] text-[#68737d]">Seen in: {tidy(l.evidence)}</p>}
                      </td>
                      <td className={`${cell} whitespace-nowrap`}><Chip tone={FROM_TONE[l.from] ?? 'grey'}>{FROM_LABEL[l.from] ?? 'The team’s work'}</Chip></td>
                      <td className={`${cell} whitespace-nowrap`} title={l.at ? formatDateTime(l.at) : undefined}>{l.at ? timeAgo(l.at) : <span className="text-[#87929d]">Not recorded</span>}</td>
                      <td className={`${cell} whitespace-nowrap`}>
                        <span className="flex items-center justify-end gap-2">
                          {confirm === l.id ? (
                            <>
                              <span className="text-[12px] text-[#2f3941]">Remove it?</span>
                              <button type="button" className={`${SMALL} !border-[#cc3340] !text-[#cc3340]`} disabled={!!busy} onClick={() => void remove(l)}>{busy === `rm:${l.id}` ? 'Removing…' : 'Remove'}</button>
                              <button type="button" className={SMALL} disabled={!!busy} onClick={() => setConfirm('')}>Keep</button>
                            </>
                          ) : (
                            <button type="button" className={SMALL} disabled={!!busy} onClick={() => setConfirm(l.id)} aria-label={`Remove the lesson: ${tidy(l.text).slice(0, 80)}`}><Trash2 size={13} aria-hidden />Remove</button>
                          )}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        <ChatLessons />
      </div>
    </main>
  )
}
