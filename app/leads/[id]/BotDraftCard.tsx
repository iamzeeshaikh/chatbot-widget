'use client'
// The quote bot's email, waiting for a person (lib/botdraft.ts). Sits above
// the timeline so it is the first thing the agent sees on the record.
//
// The message is the composer's own formatted box (RichText) and takes the
// composer's attachments, uploaded the same way (owner, 1 Dec 2026). `html`
// is posted only once the agent has touched the message: an untouched draft
// leaves exactly as the bot wrote it.
import { useCallback, useRef, useState } from 'react'
import { Bot, FileText, Image as ImageIcon, Loader2, Paperclip, Send, Trash2, X } from 'lucide-react'
import type { BotDraft } from '@/lib/botdraft'
import { formatShortDateTime } from '@/lib/datetime'
import { draftHtmlToText, draftTextToHtml } from '@/lib/draftrich'
import { MAX_EMAIL_ATTACHMENT_BYTES, MAX_EMAIL_ATTACHMENTS, MAX_EMAIL_ATTACHMENTS_TOTAL, humanSize } from '@/lib/emailattach'
import RichText from './RichText'
import AiCompose from './AiCompose'

interface Attached { key: string; name: string; size: number; mime: string; path: string | null; progress: boolean }

export default function BotDraftCard({ leadId, siteId, draft, onDone }: { leadId: string; siteId: string; draft: BotDraft; onDone: () => void }) {
  const [html, setHtml] = useState(() => draftTextToHtml(draft.text))
  // Whether the agent has changed the message at all. Until then nothing but
  // the stored text is sent, so pressing Send on an untouched draft is what
  // it always was.
  const [touched, setTouched] = useState(false)
  // An AI suggestion was put in: the bot must not learn from this send.
  const [aiUsed, setAiUsed] = useState(false)
  const [subject, setSubject] = useState(draft.subject)
  const [cc, setCc] = useState(draft.cc ?? '')
  const [files, setFiles] = useState<Attached[]>([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState<'send' | 'discard' | null>(null)
  const [err, setErr] = useState('')
  // The page mounts this card with key={draft.id}, so a newer draft starts
  // from its own text rather than the previous one's edits.
  const fileInput = useRef<HTMLInputElement | null>(null)
  // Files attached or still uploading, counted synchronously: two quick drops
  // both read a stale files.length and got past the 10-file limit (2 Dec 2026).
  const slots = useRef(0)

  const text = touched ? draftHtmlToText(html) : draft.text
  const totalBytes = files.reduce((n, f) => n + f.size, 0)
  const uploading = files.some((f) => f.progress)

  // Straight from the browser to storage on a one-shot signed URL, exactly as
  // the composer does it: Vercel would refuse a 10MB body through our route.
  const addFiles = useCallback(async (picked: File[]) => {
    setErr('')
    for (const file of picked) {
      if (slots.current >= MAX_EMAIL_ATTACHMENTS) { setErr(`You can attach up to ${MAX_EMAIL_ATTACHMENTS} files.`); break }
      if (file.size > MAX_EMAIL_ATTACHMENT_BYTES) {
        setErr(`"${file.name}" is ${humanSize(file.size)}. The limit is ${humanSize(MAX_EMAIL_ATTACHMENT_BYTES)} per file — send a download link instead.`)
        continue
      }
      slots.current++
      const key = `${file.name}:${file.size}:${Math.random().toString(36).slice(2, 7)}`
      const mime = file.type || 'application/octet-stream'
      setFiles((cur) => [...cur, { key, name: file.name, size: file.size, mime, path: null, progress: true }])
      try {
        const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}/email/upload`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: file.name, mime: file.type, size: file.size }),
        })
        const j = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(j.error || 'Upload was refused.')
        const put = await fetch(j.uploadUrl, { method: 'PUT', body: file, headers: { 'content-type': mime } })
        if (!put.ok) throw new Error('Upload failed.')
        setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, path: j.path, progress: false } : f)))
      } catch (e) {
        slots.current = Math.max(0, slots.current - 1)
        setFiles((cur) => cur.filter((f) => f.key !== key))
        setErr(e instanceof Error ? e.message : 'That file could not be attached.')
      }
    }
  }, [leadId])

  async function decide(action: 'send' | 'discard') {
    if (action === 'discard' && !window.confirm('Discard the bot\'s draft? The bot will not write to this customer again; you can still email them yourself.')) return
    setBusy(action); setErr('')
    const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}/bot-draft`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        draftId: draft.id, action, text, subject, cc,
        ...(action === 'send' && touched ? { html } : {}),
        ...(action === 'send' && aiUsed ? { aiUsed: true } : {}),
        ...(action === 'send' ? { attachments: files.filter((f) => f.path).map((f) => ({ path: f.path, name: f.name, mime: f.mime, size: f.size })) } : {}),
      }),
    })
    const j = await res.json().catch(() => ({}))
    setBusy(null)
    if (!res.ok) { setErr(j.error || 'That did not work'); return }
    onDone()
  }

  return (
    <section className="mb-3 rounded-xl border border-amber-300 bg-amber-50 shadow-sm">
      <header className="px-4 py-2.5 border-b border-amber-200 flex items-center gap-2">
        <Bot size={16} strokeWidth={2} className="text-amber-700" aria-hidden />
        <h2 className="text-[13px] font-bold text-amber-900">
          {draft.step === 'first' ? 'Draft first reply' : 'Draft answer to the customer\'s reply'} — not sent yet
        </h2>
        <span className="ml-auto text-[11px] text-amber-800">drafted {formatShortDateTime(draft.at)} · from {draft.from}</span>
      </header>
      <div className="px-4 py-3 space-y-2">
        <p className="text-[12px] text-amber-900">
          The bot read the enquiry and wrote this for you. Check it, change or format anything you like, attach a file if it needs one, then send — it goes from {draft.agent.split('@')[0]}&apos;s mailbox as {draft.from}, with the usual signature.
          {draft.complete ? ' The customer gave every detail; your price quote comes next.' : draft.missing.length ? ` It asks for: ${draft.missing.join(', ')}.` : ''}
        </p>
        <label className="block text-[11px] font-semibold text-amber-900">Cc <span className="font-normal">(people the customer copied — remove anyone who should not get it)</span>
          <input value={cc} onChange={(e) => setCc(e.target.value)} placeholder="nobody"
            className="mt-0.5 w-full rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-[13px] text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" />
        </label>
        <label className="block text-[11px] font-semibold text-amber-900">Subject
          <input value={subject} onChange={(e) => setSubject(e.target.value)} className="mt-0.5 w-full rounded-md border border-amber-300 bg-white px-2.5 py-1.5 text-[13px] text-gray-900 focus:outline-none focus:ring-2 focus:ring-amber-400" />
        </label>
        <div>
          <p className="text-[11px] font-semibold text-amber-900">Message</p>
          <div className="mt-0.5 overflow-hidden rounded-md border border-amber-300">
            <AiCompose leadId={leadId} siteId={siteId} draftText={text} tone="amber" onUse={(next) => { setHtml(next); setTouched(true); setAiUsed(true) }} />
          </div>
          <div className="bot-draft-editor mt-0.5 overflow-hidden rounded-md border border-amber-300 bg-white focus-within:ring-2 focus-within:ring-amber-400">
            <RichText html={html} placeholder="Write the reply…" rich
              onChange={(next) => { setHtml(next); setTouched(true) }}
              onDropFiles={(f) => void addFiles(f)} dragging={dragging} onDragStateChange={setDragging} />
            {files.length > 0 && (
              <ul className="border-t border-gray-200 px-3 py-2 space-y-1" aria-label="Attachments">
                {files.map((f) => (
                  <li key={f.key} className="flex items-center gap-2 text-[12px]">
                    <span className="shrink-0 text-gray-500">
                      {f.progress
                        ? <Loader2 size={13} strokeWidth={2} className="animate-spin" aria-label="Uploading" />
                        : f.mime.startsWith('image/')
                          ? <ImageIcon size={13} strokeWidth={2} aria-hidden />
                          : <FileText size={13} strokeWidth={2} aria-hidden />}
                    </span>
                    <span className="truncate font-medium text-gray-800">{f.name}</span>
                    <span className="shrink-0 tabular-nums text-gray-500">{humanSize(f.size)}</span>
                    <button type="button" onClick={() => { slots.current = Math.max(0, slots.current - 1); setFiles((cur) => cur.filter((x) => x.key !== f.key)) }}
                      aria-label={`Remove ${f.name}`}
                      className="ml-auto shrink-0 rounded p-0.5 text-gray-500 hover:bg-gray-100 hover:text-red-600 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400">
                      <X size={12} strokeWidth={2} aria-hidden />
                    </button>
                  </li>
                ))}
                <li className={`text-[11px] tabular-nums ${totalBytes > MAX_EMAIL_ATTACHMENTS_TOTAL ? 'text-red-700' : 'text-gray-500'}`}>
                  {humanSize(totalBytes)} of {humanSize(MAX_EMAIL_ATTACHMENTS_TOTAL)}
                </li>
              </ul>
            )}
          </div>
          {/* The composer's box is sized for a full-height drawer; here it sits in a card above the timeline. */}
          <style>{`.bot-draft-editor > div:first-child { border-top: 0; } .bot-draft-editor .rt-body { min-height: 150px; max-height: 40vh; font-size: 13px; }`}</style>
        </div>
        {err && <p className="text-[12px] text-red-700" role="alert">{err}</p>}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button type="button" disabled={!!busy || uploading || !text.trim() || totalBytes > MAX_EMAIL_ATTACHMENTS_TOTAL} onClick={() => void decide('send')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-[13px] font-semibold text-white hover:bg-emerald-700 disabled:opacity-50">
            <Send size={14} aria-hidden /> {busy === 'send' ? 'Sending…' : 'Send to customer'}
          </button>
          <input ref={fileInput} type="file" multiple className="hidden" aria-hidden tabIndex={-1}
            onChange={(e) => { void addFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
          <button type="button" disabled={!!busy} onClick={() => fileInput.current?.click()}
            title={`Attach a file (up to ${humanSize(MAX_EMAIL_ATTACHMENT_BYTES)} each) — or drop one on the message`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50">
            <Paperclip size={14} aria-hidden /> Attach
          </button>
          <button type="button" disabled={!!busy} onClick={() => void decide('discard')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-[13px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50">
            <Trash2 size={14} aria-hidden /> Discard
          </button>
          <span className="text-[11px] text-amber-800">To: {draft.to}</span>
        </div>
      </div>
    </section>
  )
}
