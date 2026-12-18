'use client'

// Compose and send an email to the lead, as the agent, through their own Gmail.
//
// Plain text on purpose: the customer sees a normal business email from a real
// person, and a plain body cannot carry the formatting inconsistencies a rich
// editor introduces across mail clients. Blank lines are preserved.
//
// A half-written email survives a reload — the draft is kept in localStorage per
// lead, cleared only once the send actually succeeds.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import RichText from './RichText'
import AiCompose from './AiCompose'
import EmailTemplates from './EmailTemplates'
import { fillTemplate, fillTemplateHtml, firstNameOf, unfilledVars, type EmailTemplate } from '@/lib/emailtemplates'
import { draftTextToHtml } from '@/lib/draftrich'
import { plainToHtml } from '@/lib/richtext'
import { matchSiteAlias } from '@/lib/sitealias'
import {
  X, Send, TriangleAlert, Link2, Loader2, Plus, CornerUpLeft, Paperclip, FileText, Image as ImageIcon,
} from 'lucide-react'
import {
  MAX_EMAIL_ATTACHMENT_BYTES, MAX_EMAIL_ATTACHMENTS, MAX_EMAIL_ATTACHMENTS_TOTAL, humanSize,
} from '@/lib/emailattach'

interface Attached { key: string; name: string; size: number; mime: string; path: string | null; progress: boolean }

export interface Alias { email: string; displayName: string; isPrimary: boolean; isDefault: boolean }

export interface GmailStatus {
  connected: boolean
  configured: boolean
  aliases: Alias[]
  reason?: string | null
  needsReconnect?: boolean
  connectedAt?: string
  /** False when the consent predates reply capture — sending still works. */
  canReadReplies?: boolean
  replyCaptureReason?: string | null
  /** Gmail was throttling us when we asked. Connected, just busy. */
  rateLimited?: boolean
}

interface Draft { from: string; to: string; cc: string; bcc?: string; subject: string; body: string; html: string; aiUsed?: boolean }

/** Set when the composer was opened by Reply on an inbound message. */
export interface ReplyTo { replyToGmailId: string; to: string; subject: string }

const draftKey = (leadId: string) => `zee-email-draft-${leadId}`

export default function EmailComposer({ leadId, leadEmail, leadName, siteId, siteName, contactsHidden, recipientLocked, onClose, onSent, replyTo, extended, product }: {
  leadId: string
  leadEmail: string
  leadName: string
  siteId: string
  siteName: string
  /** This viewer may not read the customer's address (lib/pii.ts). The To box
   *  shows the masked value and cannot be typed in; the SERVER addresses the
   *  message from its own rows, so the send still goes to the right person.
   *  Cc is withheld entirely — a Cc to themselves would deliver a message whose
   *  To: header is the address they are not allowed to read. */
  contactsHidden?: boolean
  /** This viewer's mail can only go to the lead (every non-admin). The To box
   *  is shown, filled and locked: the server would replace anything typed
   *  there anyway, and a box that silently ignores you is worse than one that
   *  says it is fixed. Cc still accepts the customer's own colleagues. */
  recipientLocked?: boolean
  onClose: () => void
  onSent: () => void
  replyTo?: ReplyTo | null
  /** Packaging (WizPack parity, 18 Dec 2026): templates, Bcc, and extra people
   *  in To and Cc within lib/recipients.ts. Off on the sports dashboard, which
   *  keeps the composer exactly as it was. */
  extended?: boolean
  /** The product on the enquiry, for a template's {product}. */
  product?: string
}) {
  const [status, setStatus] = useState<GmailStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [needsReconnect, setNeedsReconnect] = useState(false)
  // Gmail throttled the send. Separate from needsReconnect on purpose: the
  // remedy is another press of Send, not a trip through the consent screen.
  const [retryable, setRetryable] = useState(false)
  // A reply seeds the recipient and the subject up front, so neither has to be
  // retyped. "Re:" is added once — a subject that already carries it is left
  // alone rather than becoming "Re: Re: Re: …" down a long thread.
  const [draft, setDraft] = useState<Draft>({
    from: '', to: replyTo?.to || leadEmail, cc: '',
    subject: replyTo?.subject ?? '', body: '', html: '',
  })
  const seeded = useRef(false)
  // CC is optional and usually unused, so it costs a permanent row for nothing.
  // It opens automatically when a restored draft already has one.
  const [showCc, setShowCc] = useState(false)
  const [showBcc, setShowBcc] = useState(false)
  // Whether this is a reply is fixed for the life of the composer — it is set
  // before mount and cleared on close — so the restore effect below reads it
  // from a ref rather than taking it as a dependency and re-running.
  const isReply = useRef(!!replyTo)
  const [files, setFiles] = useState<Attached[]>([])
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)

  // ── restore any half-written draft, then load the connection ──────────────
  useEffect(() => {
    let alive = true
    // Deferred so the restore never runs synchronously inside the effect body.
    queueMicrotask(() => {
      if (!alive) return
      try {
        const raw = localStorage.getItem(draftKey(leadId))
        if (raw) {
          const d = JSON.parse(raw)
          setDraft((cur) => ({
            from: typeof d.from === 'string' ? d.from : cur.from,
            // On a reply the recipient and subject are decided by the message
            // being answered, so a leftover draft only restores the body.
            to: isReply.current ? cur.to : (typeof d.to === 'string' && d.to ? d.to : cur.to),
            cc: typeof d.cc === 'string' ? d.cc : '',
            bcc: typeof d.bcc === 'string' ? d.bcc : '',
            subject: isReply.current ? cur.subject : (typeof d.subject === 'string' ? d.subject : ''),
            body: typeof d.body === 'string' ? d.body : '',
            html: typeof d.html === 'string' ? d.html : (typeof d.body === 'string' ? plainToHtml(d.body) : ''),
          }))
          if (typeof d.cc === 'string' && d.cc.trim()) setShowCc(true)
          if (typeof d.bcc === 'string' && d.bcc.trim()) setShowBcc(true)
        }
      } catch { /* malformed draft — start fresh */ }
    })
    return () => { alive = false }
  }, [leadId])

  // ── the signature ─────────────────────────────────────────────────────────
  // NOT inserted into the body any more. It is appended by the send route, from
  // stored fields, so it can be a designed block rather than four lines of text
  // — the sanitiser that (correctly) guards agent-typed HTML would strip a
  // table and every inline style out of it. What is fetched here is only a
  // description of what will be added, for the line under the composer.
  const [sigWho, setSigWho] = useState('')
  const [sigHtml, setSigHtml] = useState('')
  useEffect(() => {
    if (loading || !draft.from) return
    let alive = true
    fetch(`/api/signature?siteId=${encodeURIComponent(siteId)}&from=${encodeURIComponent(draft.from)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!alive) return
        const a = d?.agent
        setSigWho([a?.name, a?.title].filter(Boolean).join(' · '))
        setSigHtml(d?.signatureHtml ?? '')
      })
      .catch(() => {})
    return () => { alive = false }
  }, [siteId, loading, draft.from])

  useEffect(() => {
    let alive = true
    fetch('/api/google/gmail/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: GmailStatus | null) => {
        if (!alive) return
        setStatus(d)
        setLoading(false)
        if (d?.needsReconnect) setNeedsReconnect(true)
      })
      .catch(() => { if (alive) { setLoading(false); setError('Could not check your Gmail connection.') } })
    return () => { alive = false }
  }, [])

  // The address that belongs to THIS lead's site. One matcher, used twice: to
  // pick the default, and to say so in the list. Those two used to be able to
  // disagree — the right address was chosen silently and the dropdown then
  // showed five identical-looking options with nothing marking which one the
  // lead came from, so the only way to know was to already know.
  const siteAlias = useMemo(() => {
    if (!status?.aliases.length) return null
    return matchSiteAlias(status.aliases, siteId, siteName)
  }, [status, siteId, siteName])

  // That address first, the rest after. Every address stays available on
  // purpose: the same customer asks about another sport, or a note goes out
  // from the company's own address, and a From locked to one site would need a
  // code change to escape. Ordering and labelling make the right one obvious
  // without taking the others away.
  const orderedAliases = useMemo(() => {
    const all = status?.aliases ?? []
    if (!siteAlias) return all
    return [siteAlias, ...all.filter((a) => a.email !== siteAlias.email)]
  }, [status, siteAlias])

  // Default the From to the alias that matches this lead's site, so a reply to a
  // Tube Packaging customer goes out from the Tube Packaging address rather than
  // whatever happens to be first.
  useEffect(() => {
    if (seeded.current || !status?.aliases.length) return
    seeded.current = true
    setDraft((cur) => {
      if (cur.from) return cur
      const fallback = status.aliases.find((a) => a.isDefault) ?? status.aliases.find((a) => a.isPrimary) ?? status.aliases[0]
      return { ...cur, from: (siteAlias ?? fallback).email }
    })
  }, [status, siteAlias])

  // Persist the draft as it is typed.
  const save = useCallback((next: Draft) => {
    setDraft(next)
    try { localStorage.setItem(draftKey(leadId), JSON.stringify(next)) } catch { /* quota */ }
  }, [leadId])

  const set = (patch: Partial<Draft>) => save({ ...draft, ...patch })

  // A template was picked (lib/emailtemplates.ts): the lead's details go in
  // place of the placeholders. It fills the message; the subject only on a new
  // email with no subject yet, never on a reply, which keeps its thread's.
  // Anything already written is only replaced after asking.
  function applyTemplate(t: EmailTemplate) {
    if (draft.body.trim() && !window.confirm('Replace what you have written with this template?')) return
    const vars = { first_name: firstNameOf(leadName), product: (product ?? '').trim(), site: siteName, agent: sigWho.split(' · ')[0] ?? '' }
    const body = fillTemplate(t.body, vars)
    const subject = !replyTo && !draft.subject.trim() && t.subject ? fillTemplate(t.subject, vars) : draft.subject
    // A template saved with formatting (a table, colours) comes back with it.
    set({ body, html: t.html ? fillTemplateHtml(t.html, vars) : draftTextToHtml(body), subject })
  }
  // A non-admin can add people beside the lead on packaging; the server
  // (lib/recipients.ts) always keeps the lead and refuses anyone not allowed.
  const toOpen = extended ? !contactsHidden : !(contactsHidden || recipientLocked)
  const alsoLead = draft.to.toLowerCase().split(/[,;\s<>]+/).includes(leadEmail.trim().toLowerCase())

  const totalBytes = files.reduce((n, f) => n + f.size, 0)

  // Uploads go straight from the browser to storage on a one-shot signed URL —
  // Vercel would refuse a 10MB body through our own route.
  const addFiles = useCallback(async (picked: File[]) => {
    setError('')
    for (const file of picked) {
      if (files.length >= MAX_EMAIL_ATTACHMENTS) { setError(`You can attach up to ${MAX_EMAIL_ATTACHMENTS} files.`); break }
      if (file.size > MAX_EMAIL_ATTACHMENT_BYTES) {
        setError(`"${file.name}" is ${humanSize(file.size)}. The limit is ${humanSize(MAX_EMAIL_ATTACHMENT_BYTES)} per file — send a download link instead.`)
        continue
      }
      const key = `${file.name}:${file.size}:${Math.random().toString(36).slice(2, 7)}`
      setFiles((cur) => [...cur, { key, name: file.name, size: file.size, mime: file.type || 'application/octet-stream', path: null, progress: true }])
      try {
        const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}/email/upload`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: file.name, mime: file.type, size: file.size }),
        })
        const j = await res.json().catch(() => ({}))
        if (!res.ok) throw new Error(j.error || 'Upload was refused.')
        const put = await fetch(j.uploadUrl, { method: 'PUT', body: file, headers: { 'content-type': file.type || 'application/octet-stream' } })
        if (!put.ok) throw new Error('Upload failed.')
        setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, path: j.path, progress: false } : f)))
      } catch (e) {
        setFiles((cur) => cur.filter((f) => f.key !== key))
        setError(e instanceof Error ? e.message : 'That file could not be attached.')
      }
    }
  }, [files.length, leadId])

  async function send() {
    if (sending) return
    setError('')
    setRetryable(false)
    setSending(true)
    try {
      const res = await fetch(`/api/leads/${encodeURIComponent(leadId)}/email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...draft,
          // Bcc is a packaging control; the sports send never carries one.
          bcc: extended ? (draft.bcc ?? '') : undefined,
          replyToGmailId: replyTo?.replyToGmailId,
          attachments: files.filter((f) => f.path).map((f) => ({ path: f.path, name: f.name, mime: f.mime, size: f.size })),
        }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (j.needsReconnect) setNeedsReconnect(true)
        if (j.retryable) setRetryable(true)
        throw new Error(j.error || 'Could not send the email.')
      }
      // Only now is the draft safe to discard.
      try { localStorage.removeItem(draftKey(leadId)) } catch { /* ignore */ }
      onSent()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not send the email.')
    } finally {
      setSending(false)
    }
  }

  // The body used to be a textarea resized here on every keystroke. RichText
  // grows on its own (min-height with a max-height and a scroll), so there is
  // nothing left to measure.

  const connectHref = `/api/google/gmail/connect?back=${encodeURIComponent(`/leads/${leadId}`)}`
  // A subject stays REQUIRED rather than optional-with-a-warning: this is
  // customer-facing sales mail, and a blank subject is both unprofessional and
  // a well-known spam signal, so the right moment to stop it is before it goes.
  //
  // What was wrong was not the rule but the silence — Send simply sat there
  // greyed out with nothing saying why. `missing` names whatever is still
  // needed, right next to the button.
  const missing: string[] = []
  if (!draft.from) missing.push('a From address')
  if (!draft.to.trim()) missing.push('a recipient')
  if (!draft.subject.trim()) missing.push('a subject')
  if (!draft.body.trim()) missing.push('a message')
  if (files.some((f) => f.progress)) missing.push('the uploads to finish')
  // A placeholder the lead had no value for is still in the text: it must be
  // replaced by hand before the email can go, so no customer reads "{product}".
  const leftOver = extended ? unfilledVars(`${draft.subject}\n${draft.body}`) : []
  if (leftOver.length) missing.push(`${leftOver.join(', ')} replaced with the real details`)
  const canSend = missing.length === 0 && !sending

  return (
    <div className="fixed inset-0 z-40 flex items-start justify-center px-4 py-8 bg-gray-900/40 backdrop-blur-sm"
      role="dialog" aria-modal="true" aria-label="Compose email"
      onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      {/* max-h caps it; the content decides the actual height, so a three-line
          reply is a small dialog rather than a full screen of empty textarea. */}
      <div className="bg-white border border-gray-300 rounded-2xl shadow-2xl ring-1 ring-black/5 w-full max-w-3xl animate-in flex flex-col max-h-[88vh]"
        onKeyDown={(e) => {
          // Cmd/Ctrl+Enter sends from anywhere in the form; Esc closes and the
          // draft is already in localStorage, so nothing typed is lost.
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); if (canSend) send() }
          if (e.key === 'Escape') { e.preventDefault(); onClose() }
        }}>
        {/* A title, not a label: this is the dialog's identity, so it reads at
            body size in the strongest weight rather than as grey small caps. */}
        <header className="flex items-center gap-2.5 px-4 py-3 border-b border-gray-200 shrink-0">
          <span className={`shrink-0 w-7 h-7 rounded-lg flex items-center justify-center ${
            replyTo ? 'bg-violet-100 text-violet-700' : 'bg-blue-100 text-blue-700'
          }`}>
            {replyTo
              ? <CornerUpLeft size={14} strokeWidth={2.25} aria-hidden />
              : <Send size={14} strokeWidth={2.25} aria-hidden />}
          </span>
          <span className="min-w-0">
            <h2 className="text-sm font-bold text-gray-900 leading-tight truncate">
              {replyTo ? 'Reply' : 'New email'}
            </h2>
            <p className="text-[11px] text-gray-500 leading-tight truncate">to {leadName || leadEmail}</p>
          </span>
          <button onClick={onClose} aria-label="Close"
            className="ml-auto p-1 rounded-md text-gray-400 hover:text-gray-800 hover:bg-gray-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
            <X size={13} strokeWidth={2} aria-hidden />
          </button>
        </header>

        {loading ? (
          <div className="p-4 space-y-2">
            {[0, 1, 2, 3].map((i) => <div key={i} className="h-8 bg-gray-200 rounded-lg animate-pulse" />)}
            <span className="sr-only" role="status">Checking your Gmail connection…</span>
          </div>
        ) : !status?.configured ? (
          <Notice tone="warn" title="Gmail is not set up on the server">
            {status?.reason ?? 'An admin needs to add the Google credentials before email can be sent.'}
          </Notice>
        ) : !status.connected ? (
          <div className="p-4">
            <Notice tone={needsReconnect ? 'warn' : 'info'}
              title={needsReconnect ? 'Your Gmail connection needs renewing' : 'Connect Gmail to send email'}>
              {status.reason ?? 'Email goes out from your own Google account, so the customer sees a normal business email and the reply lands in your inbox.'}
            </Notice>
            <a href={connectHref}
              className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
              <Link2 size={12} strokeWidth={2} aria-hidden />
              {needsReconnect ? 'Reconnect Gmail' : 'Connect Gmail'}
            </a>
          </div>
        ) : (
          <>
            {/* Connected, but Gmail was throttling us when we asked for the
                send-as list, so the From dropdown came back empty. Say that
                rather than showing a composer that quietly cannot send. */}
            {status.rateLimited && (
              <div className="mx-3 mt-3 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2">
                <p className="flex items-start gap-1.5 text-[11px] text-amber-900">
                  <TriangleAlert size={12} strokeWidth={2} className="shrink-0 mt-px" aria-hidden />
                  <span>
                    <b>Gmail is busy right now.</b>{' '}
                    {status.reason ?? 'Your connection is fine — this passes in a few seconds.'}{' '}
                    <button type="button" onClick={() => window.location.reload()} className="underline font-semibold">
                      Reload
                    </button>.
                  </span>
                </p>
              </div>
            )}
            {/* Connected, but the consent cannot read replies. Sending is fine,
                so this warns rather than blocking — the old behaviour showed a
                wholly healthy composer while replies silently never arrived. */}
            {status.canReadReplies === false && (
              <div className="mx-3 mt-3 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2">
                <p className="flex items-start gap-1.5 text-[11px] text-amber-900">
                  <TriangleAlert size={12} strokeWidth={2} className="shrink-0 mt-px" aria-hidden />
                  <span>
                    <b>Replies will not appear on this record.</b>{' '}
                    {status.replyCaptureReason ?? 'This Gmail connection predates reply capture.'}
                  </span>
                </p>
                <a href={connectHref}
                  className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-amber-600 text-white hover:bg-amber-700 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                  <Link2 size={11} strokeWidth={2} aria-hidden /> Reconnect Gmail
                </a>
              </div>
            )}
            <div className="px-4 py-3 overflow-y-auto">
              {/* One bordered block so the fields and the body read as a single
                  composer rather than a stack of separate inputs. Individual
                  fields carry hairline dividers, not their own boxes. */}
              <div className="rounded-xl border border-gray-300 overflow-hidden focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500 transition-colors">
              {/* FROM is a real decision — which of your addresses the customer
                  sees — so it reads as a control. */}
              <Row label="From">
                <select value={draft.from} onChange={(e) => set({ from: e.target.value })}
                  aria-label="Send from"
                  className="w-full bg-transparent border-0 px-0 py-0 text-xs font-medium text-gray-900 cursor-pointer focus:outline-none">
                  {orderedAliases.map((a) => (
                    <option key={a.email} value={a.email} className="bg-white text-gray-800">
                      {(a.displayName ? `${a.displayName} <${a.email}>` : a.email)
                        + (a.email === siteAlias?.email ? '  —  this lead\u2019s site' : '')}
                    </option>
                  ))}
                </select>
              </Row>

              {/* TO is prefilled from the lead and rarely touched, so it is
                  quiet — borderless until focused — rather than shouting for
                  attention it does not need. */}
              <Row label="To">
                <div className="flex items-center gap-1.5 w-full">
                  <input value={draft.to} onChange={(e) => set({ to: e.target.value })} aria-label="To"
                    readOnly={!toOpen}
                    title={contactsHidden
                      ? 'This lead\u2019s address is hidden. The message still goes to them.'
                      : recipientLocked && extended
                        ? 'This always goes to the lead. You can add the customer\u2019s colleagues, people already on this conversation, or company addresses, separated by commas.'
                        : recipientLocked
                          ? 'Replies go to this lead. To email anyone else, ask an admin.'
                          : undefined}
                    className="flex-1 min-w-0 bg-transparent border-0 px-0 py-0 text-xs text-gray-700 focus:outline-none focus:text-gray-900" />
                  {!showCc && !contactsHidden && (
                    <button type="button" onClick={() => setShowCc(true)}
                      className="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium text-gray-500 hover:text-gray-900 px-1.5 py-0.5 rounded-md hover:bg-gray-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                      <Plus size={9} strokeWidth={2.5} aria-hidden /> Cc
                    </button>
                  )}
                  {extended && !showBcc && !contactsHidden && (
                    <button type="button" onClick={() => setShowBcc(true)}
                      className="shrink-0 inline-flex items-center gap-0.5 text-[10px] font-medium text-gray-500 hover:text-gray-900 px-1.5 py-0.5 rounded-md hover:bg-gray-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                      <Plus size={9} strokeWidth={2.5} aria-hidden /> Bcc
                    </button>
                  )}
                </div>
                {/* The lead cannot be taken off the email by a non-admin: said
                    here, so an edited To never sends to someone unexpected. */}
                {extended && recipientLocked && !contactsHidden && leadEmail && !alsoLead && (
                  <span className="block text-[10px] text-gray-500 mt-0.5">Also goes to {leadEmail}, this lead&rsquo;s address.</span>
                )}
              </Row>

              {showCc && !contactsHidden && (
                <Row label="Cc">
                  <input value={draft.cc} onChange={(e) => set({ cc: e.target.value })} autoFocus
                    placeholder={extended && recipientLocked ? 'The customer\u2019s colleagues or a company address' : 'name@example.com'} aria-label="Cc"
                    className="w-full bg-transparent border-0 px-0 py-0 text-xs text-gray-700 placeholder-gray-400 focus:outline-none" />
                </Row>
              )}

              {extended && showBcc && !contactsHidden && (
                <Row label="Bcc">
                  <input value={draft.bcc ?? ''} onChange={(e) => set({ bcc: e.target.value })} autoFocus
                    placeholder={recipientLocked ? 'A company address, such as your own. The customer does not see it' : 'name@example.com. The customer does not see it'} aria-label="Bcc"
                    className="w-full bg-transparent border-0 px-0 py-0 text-xs text-gray-700 placeholder-gray-400 focus:outline-none" />
                </Row>
              )}

              {/* Subject: the TYPED value carries the weight; the placeholder is
                  quiet. "Required" is signalled by the footer hint, not by an
                  amber border — strong colour is reserved for a real error. */}
              <Row label="Subject">
                <input value={draft.subject} onChange={(e) => set({ subject: e.target.value })} aria-label="Subject"
                  required aria-required="true" placeholder="What is this about?"
                  className="w-full bg-transparent border-0 px-0 py-0 text-sm font-semibold text-gray-900 placeholder:font-normal placeholder:text-gray-400 focus:outline-none" />
              </Row>

              {extended && <EmailTemplates subject={draft.subject} body={draft.body} html={draft.html} onUse={applyTemplate} />}

              <AiCompose leadId={leadId} siteId={siteId} draftText={draft.body} onUse={(html, text) => set({ html, body: text, aiUsed: true })} />

              <RichText
                html={draft.html}
                onChange={(html, text) => set({ html, body: text })}
                placeholder="Write your message…"
                rich={extended}
                dragging={dragging}
                onDragStateChange={setDragging}
                onDropFiles={(f) => addFiles(f)}
              />

              {/* The signature, shown but NOT editable. It is added by the send
                  route from stored fields — that is what lets it keep a table
                  and inline styles, which the sanitiser applied to the body
                  above would strip. Showing it here means you can see exactly
                  what goes out without being able to half-delete it. */}
              {sigHtml && (
                <div className="border-t border-gray-200 px-3 py-3 bg-gray-50/60">
                  <p className="text-[10px] uppercase tracking-wide text-gray-400 mb-2">Signature</p>
                  <div className="pointer-events-none select-none opacity-95 overflow-x-auto"
                    aria-label="Your signature, added when this is sent"
                    dangerouslySetInnerHTML={{ __html: sigHtml }} />
                </div>
              )}

              {/* Attachments live inside the same block, below the body. */}
              {files.length > 0 && (
                <div className="border-t border-gray-200 px-3 py-2 space-y-1">
                  {files.map((f) => (
                    <div key={f.key} className="flex items-center gap-2 text-[11px]">
                      <span className="shrink-0 text-gray-500">
                        {f.progress
                          ? <Loader2 size={12} strokeWidth={2} className="animate-spin" aria-hidden />
                          : f.mime.startsWith('image/')
                            ? <ImageIcon size={12} strokeWidth={2} aria-hidden />
                            : <FileText size={12} strokeWidth={2} aria-hidden />}
                      </span>
                      <span className="truncate text-gray-800 font-medium">{f.name}</span>
                      <span className="shrink-0 text-gray-500 tabular-nums">{humanSize(f.size)}</span>
                      <button onClick={() => setFiles((cur) => cur.filter((x) => x.key !== f.key))}
                        aria-label={`Remove ${f.name}`}
                        className="ml-auto shrink-0 p-0.5 rounded text-gray-500 hover:text-red-600 hover:bg-gray-100 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                        <X size={11} strokeWidth={2} aria-hidden />
                      </button>
                    </div>
                  ))}
                  <p className="text-[10px] text-gray-500 tabular-nums pt-0.5">
                    {humanSize(totalBytes)} of {humanSize(MAX_EMAIL_ATTACHMENTS_TOTAL)}
                  </p>
                </div>
              )}
              </div>

              {error && (
                /* Amber, not red, when it is only a throttle: the draft is
                   intact and the next press usually goes through. */
                <p role="alert" className={`flex items-start gap-1.5 text-[11px] rounded-md px-2 py-1.5 border ${
                  retryable
                    ? 'text-amber-800 bg-amber-50 border-amber-200'
                    : 'text-red-700 bg-red-50 border-red-200'
                }`}>
                  <TriangleAlert size={12} strokeWidth={2} className="shrink-0 mt-px" aria-hidden />
                  <span>
                    {error}
                    {retryable && (
                      <> <button type="button" onClick={send} disabled={sending}
                        className="underline font-semibold disabled:no-underline disabled:opacity-60">
                        Try again
                      </button>.</>
                    )}
                    {needsReconnect && !retryable && (
                      <> <a href={connectHref} className="underline font-semibold">Reconnect Gmail</a>.</>
                    )}
                  </span>
                </p>
              )}
            </div>

            <footer className="flex items-center gap-2 px-3.5 py-2.5 border-t border-gray-200 shrink-0 flex-wrap">
              {/* Three visibly different states. Disabled is a flat grey button,
                  not a dimmed blue one — the old 40%-opacity blue read as
                  "enabled but broken", which is exactly how it was reported. */}
              <button onClick={send} disabled={!canSend}
                title={canSend ? 'Send (⌘↵)' : `Still needs ${missing.join(', ')}`}
                className={`inline-flex items-center gap-1.5 text-[11px] font-semibold px-3.5 py-1.5 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 ${
                  sending
                    ? 'bg-blue-500 text-white cursor-wait'
                    : canSend
                      ? 'bg-blue-600 text-white hover:bg-blue-700 shadow-sm ring-1 ring-blue-700/20'
                      : 'bg-gray-100 text-gray-400 border border-gray-200 cursor-not-allowed'
                }`}>
                {sending ? <Loader2 size={12} strokeWidth={2.5} className="animate-spin" aria-hidden /> : <Send size={12} strokeWidth={2} aria-hidden />}
                {sending ? 'Sending…' : 'Send'}
              </button>
              <button onClick={onClose} disabled={sending}
                className="text-[11px] font-medium text-gray-500 hover:text-gray-800 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded px-1.5 py-1">
                Cancel
              </button>

              <input ref={fileInput} type="file" multiple className="hidden"
                onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = '' }} />
              <button onClick={() => fileInput.current?.click()} disabled={sending}
                title={`Attach a file (up to ${humanSize(MAX_EMAIL_ATTACHMENT_BYTES)} each) — or drop one on the message`}
                className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-1 rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-100 transition-colors disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
                <Paperclip size={11} strokeWidth={2} aria-hidden />
                Attach
              </button>

              {/* Says what is still missing instead of leaving a dead button. */}
              {missing.length > 0 && !sending && (
                <span className="text-[10px] text-amber-700">
                  Needs {missing.join(', ')}
                </span>
              )}

              {/* The signature is added on send, so it is not visible in the
                  box above — this line is how you know it is coming, and the
                  link is how you fix it if the name is wrong. */}
              <span className="ml-auto flex items-center gap-2 text-[10px] text-gray-400">
                <a href="/members" target="_blank" rel="noopener noreferrer"
                  title="Your signature is added when this sends. Edit it on the Members page."
                  className="hidden sm:inline text-gray-500 hover:text-blue-700 transition-colors">
                  {sigWho ? `Signed ${sigWho}` : 'Add your signature'}
                </a>
                <span className="hidden sm:inline">⌘↵ to send · draft saved</span>
              </span>
            </footer>
          </>
        )}
      </div>
    </div>
  )
}

// One rhythm for every field: same label column width, same padding, hairline
// divider between rows. Previously From/To/Subject each had their own box and
// indent, so nothing lined up.
function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex items-baseline gap-2 px-3 py-2 border-b border-gray-200 last:border-b-0">
      <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500 w-[52px] shrink-0">{label}</span>
      <span className="flex-1 min-w-0">{children}</span>
    </label>
  )
}

function Notice({ tone, title, children }: { tone: 'info' | 'warn'; title: string; children: React.ReactNode }) {
  const cls = tone === 'warn'
    ? 'bg-amber-50 border-amber-200 text-amber-700'
    : 'bg-blue-50 border-blue-200 text-blue-700'
  return (
    <div className={`m-4 rounded-lg border px-3 py-2 ${cls}`}>
      <p className="text-xs font-semibold">{title}</p>
      <p className="text-[11px] mt-0.5 leading-relaxed">{children}</p>
    </div>
  )
}
