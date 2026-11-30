'use client'

// The tools around a live chat that are not the conversation itself:
// translation, canned openers, the transcript download, and the customer
// panel's editable parts (contact, tags, mark as a lead, block the visitor).
// Each one calls the same endpoint the other desk's dashboard calls; every
// endpoint checks the signed-in member's access to the chat's site itself.

import { useEffect, useMemo, useRef, useState } from 'react'
import { Ban, Download, Languages, Pencil, Plus, X } from 'lucide-react'
import { parseAttachment } from '@/lib/attachment'
import { BTN_DANGER, BTN_PLAIN, BTN_PRIMARY, Chip, INPUT, LABEL, Notice, TEXTAREA, postJson, saveFromApi } from './ui'

// ── Translation ──────────────────────────────────────────────────────────────

export interface MsgAnalysis { langName: string; isEnglish: boolean; english: string }

/** Detects the language of the visitor's messages and fetches an English
 *  version, in batches, once per message. Returns what is known so far and the
 *  language the visitor last wrote in (empty when that is English). */
export function useChatTranslation(sessionId: string | null, messages: { id: string; role: string; message: string }[]) {
  const [analysis, setAnalysis] = useState<Record<string, MsgAnalysis>>({})
  const inFlight = useRef(false)

  useEffect(() => {
    if (!sessionId || inFlight.current) return
    const pending = messages.filter((m) => m.role === 'user' && m.message !== '(session started)' && !parseAttachment(m.message) && !(m.id in analysis))
    if (pending.length === 0) return
    inFlight.current = true
    const items = pending.slice(0, 25).map((m) => ({ id: m.id, text: m.message }))
    fetch('/api/admin/translate', postJson({ mode: 'incoming', sessionId, items }))
      .then((r) => (r.ok ? r.json() : null)).catch(() => null)
      .then((data) => {
        const results: { id: string; langName: string; isEnglish: boolean; english: string }[] | undefined = data?.results
        if (!Array.isArray(results)) return
        setAnalysis((prev) => {
          const next = { ...prev }
          for (const r of results) next[r.id] = { langName: r.langName, isEnglish: r.isEnglish, english: r.english }
          return next
        })
      })
      .finally(() => { inFlight.current = false })
  }, [messages, sessionId, analysis])

  const visitorLang = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const a = analysis[messages[i].id]
      if (messages[i].role === 'user' && a && !a.isEnglish && a.langName) return a.langName
    }
    return ''
  }, [messages, analysis])

  return { analysis, visitorLang }
}

/** Under a visitor's message written in another language: what language it
 *  is, and its English on request. */
export function MessageTranslation({ a }: { a: MsgAnalysis | undefined }) {
  const [shown, setShown] = useState(false)
  if (!a || a.isEnglish || !a.langName) return null
  return (
    <div className="mt-1 text-left">
      <button type="button" onClick={() => setShown((v) => !v)} aria-expanded={shown}
        className="inline-flex items-center gap-1 text-[11px] text-[#1f73b7] hover:text-[#144a75]">
        <Languages size={12} aria-hidden />{a.langName} · {shown ? 'Hide the English' : 'Show in English'}
      </button>
      {shown && <p className="mt-1 px-3 py-2 rounded-lg border border-dashed border-[#d8dcde] bg-white text-[13px] text-[#49545c] whitespace-pre-wrap break-words">{a.english}</p>}
    </div>
  )
}

/** Turn the agent's English reply into the visitor's language. Returns the
 *  translation, or null when it could not be made. */
export async function translateReply(sessionId: string, text: string, targetLang: string): Promise<string | null> {
  const res = await fetch('/api/admin/translate', postJson({ mode: 'outgoing', sessionId, text, targetLang })).catch(() => null)
  if (!res || !res.ok) return null
  const data = await res.json().catch(() => null)
  return typeof data?.translation === 'string' && data.translation.trim() ? data.translation : null
}

// ── Quick replies ────────────────────────────────────────────────────────────
// Openers an agent can drop into the box and send. They promise nothing this
// desk's sites do not promise: no shipping offer, no number of days, no
// finishing and no discount. The first one names the product from the page the
// visitor is on, when there is one.
export function QuickReplies({ pageTitle, onPick }: { pageTitle?: string | null; onPick: (text: string) => void }) {
  const product = (pageTitle || '').split(/ [|\-–—] |·/)[0].trim()
  const hasProduct = product.length >= 3 && product.length <= 70
  const lines = [
    hasProduct ? `Hi! Are you looking for ${product}?` : 'Hi! How can I help you today?',
    'Could you share the size and quantity you need?',
    'Do you have your artwork ready? You can attach it here in the chat.',
    'We will send you a custom quote by email. Which email address should we use?',
    'Our minimum order is 100 units.',
  ]
  return (
    <div className="mb-2 flex flex-wrap gap-1.5" aria-label="Quick replies">
      {lines.map((line) => (
        <button key={line} type="button" onClick={() => onPick(line)} title="Put this in the reply box"
          className="max-w-full text-left text-[12px] leading-snug px-2.5 py-1 rounded-md border border-[#d8dcde] bg-white text-[#1f73b7] hover:bg-[#edf7ff]">{line}</button>
      ))}
    </div>
  )
}

// ── Transcript ───────────────────────────────────────────────────────────────

/** Save the chat as one HTML file, images included. Admins only (the server
 *  refuses everyone else, so it is only shown to them). */
export function TranscriptButton({ sessionId }: { sessionId: string }) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function run() {
    if (busy) return
    setBusy(true); setErr('')
    setErr(await saveFromApi(`/api/admin/chat-download?sessionId=${encodeURIComponent(sessionId)}`, `chat-${sessionId.slice(0, 8)}.html`))
    setBusy(false)
  }
  return (
    <span className="relative">
      <button type="button" onClick={run} disabled={busy} title="Download this chat as a file, images included" aria-label="Download this chat"
        className="w-8 h-8 rounded-md flex items-center justify-center border border-[#d8dcde] hover:bg-[#f8f9f9] disabled:opacity-40"><Download size={16} /></button>
      {err && <span role="alert" className="absolute right-0 top-9 z-10 w-56 rounded-md border border-[#d8dcde] bg-white px-2.5 py-1.5 text-[12px] text-[#cc3340] shadow">{err}</span>}
    </span>
  )
}

// ── Contact ──────────────────────────────────────────────────────────────────

export interface ChatContact { name: string; email: string; phone: string; notes: string }

/** The visitor's saved details. Anyone on the chat can correct them, except a
 *  member who is served hidden contacts: saving would write the mask over the
 *  real address. `contact` is null until the visitor's details have loaded. */
export function ContactCard({ sessionId, title, contact, fallbackEmail, site, readOnly, onSaved }: {
  sessionId: string; title: string; contact: ChatContact | null; fallbackEmail?: string | null; site: string; readOnly?: boolean
  onSaved: (c: ChatContact) => void
}) {
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState<ChatContact>({ name: '', email: '', phone: '', notes: '' })
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; bad: boolean }>({ text: '', bad: false })

  function start() {
    if (!contact) return
    setForm({ ...contact }); setNote({ text: '', bad: false }); setEditing(true)
  }
  async function save() {
    if (busy) return
    setBusy(true); setNote({ text: '', bad: false })
    const res = await fetch('/api/admin/visitor', postJson({ sessionId, ...form }, 'PATCH')).catch(() => null)
    const data = res ? await res.json().catch(() => null) : null
    setBusy(false)
    if (!res || !res.ok) { setNote({ text: data?.error === 'forbidden' ? 'You do not have access to this chat.' : 'That did not save. Try again.', bad: true }); return }
    onSaved(data?.contact ?? { name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim(), notes: form.notes.trim() })
    setEditing(false)
    setNote({ text: 'Saved.', bad: false })
  }

  if (editing) {
    const field = (key: keyof ChatContact, label: string, type = 'text') => (
      <label className="block">
        <span className={LABEL}>{label}</span>
        <input type={type} value={form[key]} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} className={INPUT} disabled={busy} />
      </label>
    )
    return (
      <form className="space-y-2.5" onSubmit={(e) => { e.preventDefault(); void save() }}>
        {field('name', 'Name')}
        {field('email', 'Email', 'email')}
        {field('phone', 'Phone', 'tel')}
        <label className="block">
          <span className={LABEL}>Notes</span>
          <textarea value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} rows={3} className={TEXTAREA} disabled={busy} />
        </label>
        <div className="flex items-center gap-2">
          <button type="submit" className={BTN_PRIMARY} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className={BTN_PLAIN} disabled={busy} onClick={() => { setEditing(false); setNote({ text: '', bad: false }) }}>Cancel</button>
        </div>
        <Notice text={note.text} bad={note.bad} />
      </form>
    )
  }

  const row = (label: string, value: string) => <div className="flex gap-2"><dt className="w-12 shrink-0 text-[#68737d]">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div>
  return (
    <div>
      <div className="flex items-start gap-2">
        <p className="text-[15px] font-semibold min-w-0 break-words">{contact?.name || title}</p>
        {contact && !readOnly && (
          <button type="button" onClick={start} className="ml-auto shrink-0 inline-flex items-center gap-1 text-[12px] font-medium text-[#1f73b7] hover:text-[#144a75]"><Pencil size={12} aria-hidden />Edit</button>
        )}
      </div>
      <dl className="mt-2 space-y-1.5 text-[13px]">
        {row('Email', contact?.email || fallbackEmail || 'Not given yet')}
        {row('Phone', contact?.phone || 'Not given yet')}
        {row('Site', site)}
        {contact?.notes ? row('Notes', contact.notes) : null}
      </dl>
      {note.text && <div className="mt-2"><Notice text={note.text} bad={note.bad} /></div>}
    </div>
  )
}

// ── Tags ─────────────────────────────────────────────────────────────────────

const QUICK_TAGS = ['hot lead', 'got email', 'follow up', 'spam']

/** Labels on the chat. The whole set is saved each time; the server trims and
 *  de-duplicates it and what it stored is what is shown. */
export function ChatTags({ sessionId, tags, onChange }: { sessionId: string; tags: string[]; onChange: (tags: string[]) => void }) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')

  async function persist(next: string[]) {
    if (busy) return
    setBusy(true); setErr('')
    const res = await fetch('/api/admin/visitor', postJson({ sessionId, tags: next })).catch(() => null)
    const data = res ? await res.json().catch(() => null) : null
    setBusy(false)
    if (!res || !res.ok) { setErr('That tag did not save. Try again.'); return }
    onChange(Array.isArray(data?.tags) ? data.tags : next)
    setDraft('')
  }
  function add() {
    const tag = draft.replace(/\s+/g, ' ').trim().slice(0, 40)
    if (!tag) return
    if (tags.some((t) => t.toLowerCase() === tag.toLowerCase())) { setDraft(''); return }
    void persist([...tags, tag])
  }

  return (
    <div>
      {tags.length > 0 && (
        <ul className="mb-2 flex flex-wrap gap-1.5">
          {tags.map((t) => (
            <li key={t} className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 rounded bg-[#e9ebed] text-[12px] text-[#2f3941]">
              {t}
              <button type="button" disabled={busy} onClick={() => void persist(tags.filter((x) => x !== t))} aria-label={`Remove the tag ${t}`}
                className="w-4 h-4 rounded flex items-center justify-center text-[#68737d] hover:bg-[#d8dcde] disabled:opacity-40"><X size={11} /></button>
            </li>
          ))}
        </ul>
      )}
      <form className="flex gap-1.5" onSubmit={(e) => { e.preventDefault(); add() }}>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={40} placeholder="Add a tag" aria-label="Add a tag" className={INPUT} disabled={busy}
          onKeyDown={(e) => { if (e.key === 'Backspace' && !draft && tags.length && !busy) void persist(tags.slice(0, -1)) }} />
        <button type="submit" className={BTN_PLAIN} disabled={busy || !draft.trim()} aria-label="Add the tag"><Plus size={14} aria-hidden /></button>
      </form>
      {/* The labels the team reaches for most, one click each. */}
      {QUICK_TAGS.some((q) => !tags.some((t) => t.toLowerCase() === q)) && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {QUICK_TAGS.filter((q) => !tags.some((t) => t.toLowerCase() === q)).map((q) => (
            <button key={q} type="button" disabled={busy} onClick={() => void persist([...tags, q])}
              className="px-2 py-0.5 rounded border border-[#d8dcde] bg-white text-[11px] text-[#49545c] hover:bg-[#f8f9f9] disabled:opacity-40">+ {q}</button>
          ))}
        </div>
      )}
      {err && <div className="mt-1.5"><Notice text={err} bad /></div>}
    </div>
  )
}

// ── Mark as a lead ───────────────────────────────────────────────────────────

/** Count this chat as a lead when the visitor never typed an email into the
 *  chat box. Admins only; the server answers "already counted" on a repeat. */
export function MarkLead({ sessionId, counted, onMarked }: { sessionId: string; counted: boolean; onMarked: () => void }) {
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; bad: boolean }>({ text: '', bad: false })
  async function run() {
    if (busy) return
    setBusy(true); setNote({ text: '', bad: false })
    const res = await fetch('/api/admin/mark-lead', postJson({ sessionId })).catch(() => null)
    const data = res ? await res.json().catch(() => null) : null
    setBusy(false)
    if (!res || !res.ok) {
      setNote({ text: res?.status === 403 ? 'Only an admin can mark a chat as a lead.' : res?.status === 400 ? 'Leads are not counted for this site.' : 'That did not work. Try again.', bad: true })
      return
    }
    setNote({ text: data?.alreadyMarked ? 'This chat was already counted as a lead.' : 'Counted as a lead.', bad: false })
    onMarked()
  }
  return (
    <div>
      {counted
        ? <Chip tone="green">Counted as a lead</Chip>
        : <button type="button" className={BTN_PLAIN} disabled={busy || counted} onClick={run}>{busy ? 'Marking…' : 'Mark as a lead'}</button>}
      {!counted && <p className="mt-1.5 text-[12px] text-[#68737d]">For a customer who clearly became a lead (for example &ldquo;I emailed you&rdquo;) without typing an email address into the chat.</p>}
      {note.text && <div className="mt-1.5"><Notice text={note.text} bad={note.bad} /></div>}
    </div>
  )
}

// ── Block a visitor ──────────────────────────────────────────────────────────

/** Block or unblock the visitor's IP address. A block hides the chat from that
 *  address on every site of this desk and nowhere else. Asks before blocking. */
export function BlockVisitor({ ip, blocked, onSet }: { ip: string | null; blocked: boolean; onSet: (ip: string, block: boolean) => Promise<string> }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  if (!ip) return <p className="text-[12px] text-[#68737d]">This visitor&rsquo;s address was not recorded, so it cannot be blocked.</p>
  async function run(block: boolean) {
    if (busy) return
    setBusy(true); setErr('')
    const problem = await onSet(ip as string, block)
    setBusy(false); setAsking(false); setErr(problem)
  }
  return (
    <div>
      {blocked ? (
        <div className="space-y-2">
          <p className="text-[13px]"><Chip tone="red">Blocked</Chip> <span className="ml-1 tabular-nums text-[#49545c]">{ip}</span></p>
          <button type="button" className={BTN_PLAIN} disabled={busy} onClick={() => void run(false)}>{busy ? 'Unblocking…' : 'Unblock this visitor'}</button>
        </div>
      ) : asking ? (
        <div className="space-y-2">
          <p className="text-[13px] text-[#2f3941]">Block <span className="tabular-nums">{ip}</span>? They will not see the chat or be able to write on any of your sites until someone unblocks them.</p>
          <div className="flex gap-2">
            <button type="button" className={BTN_DANGER} disabled={busy} onClick={() => void run(true)}>{busy ? 'Blocking…' : 'Block'}</button>
            <button type="button" className={BTN_PLAIN} disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button type="button" className={BTN_PLAIN} onClick={() => { setErr(''); setAsking(true) }}><Ban size={14} aria-hidden />Block this visitor</button>
      )}
      {err && <div className="mt-1.5"><Notice text={err} bad /></div>}
    </div>
  )
}
