'use client'

// ZeeDesk: the Ask box. An agent asks about their own work (who to answer
// first, which invoices are unpaid, what came in) and is answered from one
// snapshot the server builds for them; with `leadId` the same box answers
// about that one lead only.
//
//   GET  /api/ask[?leadId=]   the greeting, the state of the day and ten ready questions (no model call)
//   POST /api/ask             { question, history, files, leadId? } → one answer
//
// Nothing here calls the model on its own: a question is sent only when the
// agent selects a ready one or presses Ask. Voice uses the browser's own
// speech recognition and only fills the box. Files travel with the question
// and are never stored. The box only reads: it cannot send, move or assign.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, FileText, Loader2, Mic, MicOff, Paperclip, RotateCcw, Send, Sparkles, X } from 'lucide-react'
import { leadHref, isModifiedClick, BTN_PLAIN, BTN_PRIMARY } from './ui'

interface Prompt { id: string; text: string }
interface Limits { files: number; fileBytes: number; totalBytes: number; types: string[] }
interface Intro { greeting: string; headline: string; prompts: Prompt[]; scope: 'all' | 'own'; limits: Limits }
interface Turn { role: 'user' | 'assistant'; text: string; files?: string[]; error?: boolean }
interface PickedFile { name: string; type: string; size: number; data: string }

const COLLAPSE_KEY = 'zd-ask-collapsed'
const LEAD_COLLAPSE_KEY = 'zd-ask-lead-collapsed'
const LANG_KEY = 'zd-ask-voice-lang'
const MAX_QUESTION = 600

// A small, safe markdown subset: paragraphs, bullets, **bold**, and links to a
// lead's record only. Everything else is shown as text.
function Inline({ text, openLead }: { text: string; openLead: (id: string) => void }) {
  const out: ReactNode[] = []
  const re = /\[([^\]\n]{1,160})\]\(\/leads\/([A-Za-z0-9._:-]{6,120})\)|\*\*([^*\n]{1,200})\*\*/g
  let last = 0, m: RegExpExecArray | null, k = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[1]) {
      const id = m[2]
      out.push(
        <a key={k++} href={leadHref(id)} onClick={(e) => { if (isModifiedClick(e)) return; e.preventDefault(); openLead(id) }}
          className="font-medium text-[#1f73b7] underline decoration-[#9cc7ea] underline-offset-2 hover:text-[#144a75]">{m[1]}</a>,
      )
    } else {
      out.push(<strong key={k++} className="font-semibold text-[#2f3941]">{m[3]}</strong>)
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return <>{out}</>
}

function Answer({ text, openLead }: { text: string; openLead: (id: string) => void }) {
  const blocks: ReactNode[] = []
  let list: string[] = [], para: string[] = [], k = 0
  const flushList = () => { if (list.length) { const items = list; blocks.push(<ul key={k++} className="my-1.5 list-disc space-y-1 pl-5">{items.map((l, i) => <li key={i}><Inline text={l} openLead={openLead} /></li>)}</ul>); list = [] } }
  const flushPara = () => { if (para.length) { blocks.push(<p key={k++} className="my-1.5"><Inline text={para.join(' ')} openLead={openLead} /></p>); para = [] } }
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const b = /^(?:[-*•]|\d{1,2}[.)])\s+(.*)$/.exec(line)
    if (b) { flushPara(); list.push(b[1]) }
    else if (!line) { flushList(); flushPara() }
    else { flushList(); para.push(line.replace(/^#{1,6}\s+/, '')) }
  }
  flushList(); flushPara()
  return <div className="text-[13px] leading-relaxed text-[#49545c]">{blocks}</div>
}

// The Web Speech API is not in TypeScript's DOM types; this is the part used.
interface SpeechRec { lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null }
type SpeechCtor = new () => SpeechRec
function speechCtor(): SpeechCtor | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor }
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null
}

const readAsBase64 = (f: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader()
  r.onload = () => resolve(String(r.result ?? '').replace(/^data:[^,]*,/, ''))
  r.onerror = () => reject(r.error)
  r.readAsDataURL(f)
})
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`

// Browser-only facts, read without a setState in an effect and without a
// server/client mismatch: the server snapshot is the default.
const noSubscribe = () => () => {}
const readStore = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const ICON = 'h-8 w-8 rounded-md inline-flex items-center justify-center text-[#68737d] hover:bg-[#e9ebed] hover:text-[#2f3941] disabled:opacity-40 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40'

export default function AskBox({ openLead, leadId }: { openLead: (recordId: string) => void; leadId?: string }) {
  const title = leadId ? 'Ask about this lead' : 'Ask ZeeDesk'
  const collapseKey = leadId ? LEAD_COLLAPSE_KEY : COLLAPSE_KEY
  // On the dashboard the box starts open; on a lead it starts closed, so the
  // conversation keeps its room until the agent wants the box.
  const storedCollapsed = useSyncExternalStore(noSubscribe, () => { const v = readStore(collapseKey); return v === null ? !!leadId : v === '1' }, () => !!leadId)
  const storedLang = useSyncExternalStore(noSubscribe, () => (readStore(LANG_KEY) === 'ur-PK' ? 'ur-PK' : 'en-US'), () => 'en-US' as const)
  const canVoice = useSyncExternalStore(noSubscribe, () => !!speechCtor(), () => false)
  const [collapsedSet, setCollapsed] = useState<boolean | null>(null)
  const collapsed = collapsedSet ?? storedCollapsed
  const [intro, setIntro] = useState<Intro | null>(null)
  const [introError, setIntroError] = useState('')
  const [turns, setTurns] = useState<Turn[]>([])
  const [input, setInput] = useState('')
  const [files, setFiles] = useState<PickedFile[]>([])
  const [fileError, setFileError] = useState('')
  const [busy, setBusy] = useState(false)
  const [listening, setListening] = useState(false)
  const [langSet, setVoiceLang] = useState<'en-US' | 'ur-PK' | null>(null)
  const voiceLang = langSet ?? storedLang
  const [voiceNote, setVoiceNote] = useState('')
  const recRef = useRef<SpeechRec | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const endRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let live = true
    const failed = leadId ? 'This lead could not be read just now.' : 'Your day could not be loaded just now.'
    fetch(leadId ? `/api/ask?leadId=${encodeURIComponent(leadId)}` : '/api/ask').then(async (r) => {
      const j = await r.json().catch(() => null)
      if (!live) return
      if (r.ok && j) setIntro(j)
      else setIntroError((j && typeof j.error === 'string' && j.error) || failed)
    }).catch(() => { if (live) setIntroError(failed) })
    return () => { live = false; recRef.current?.stop() }
  }, [leadId])

  useEffect(() => { if (turns.length) endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [turns.length, busy])

  const toggle = () => { const n = !collapsed; setCollapsed(n); try { localStorage.setItem(collapseKey, n ? '1' : '0') } catch { /* private window */ } }

  const ask = useCallback(async (question: string) => {
    const q = question.trim()
    if (!q || busy) return
    recRef.current?.stop()
    const history = turns.filter((t) => !t.error).slice(-6).map((t) => ({ role: t.role, text: t.text }))
    const sent = files
    setTurns((t) => [...t, { role: 'user', text: q, files: sent.map((f) => f.name) }])
    setInput(''); setFiles([]); setFileError(''); setBusy(true)
    try {
      const r = await fetch('/api/ask', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: q, history, files: sent.map(({ name, type, data }) => ({ name, type, data })), ...(leadId ? { leadId } : {}) }),
      })
      const j = await r.json().catch(() => null)
      if (r.ok && j?.answer) setTurns((t) => [...t, { role: 'assistant', text: j.answer }])
      else setTurns((t) => [...t, { role: 'assistant', text: (j && typeof j.error === 'string' && j.error) || 'The assistant is not available right now. Try again in a minute.', error: true }])
    } catch {
      setTurns((t) => [...t, { role: 'assistant', text: 'The assistant could not be reached. Check your connection and try again.', error: true }])
    } finally { setBusy(false) }
  }, [busy, files, turns, leadId])

  const pick = async (list: FileList | null) => {
    if (!list?.length || !intro) return
    const lim = intro.limits
    setFileError('')
    const next = [...files]
    for (const f of Array.from(list)) {
      if (next.length >= lim.files) { setFileError(`Attach at most ${lim.files} files to one question.`); break }
      if (!lim.types.includes(f.type)) { setFileError(`"${f.name}" cannot be attached. Images (PNG, JPG, WebP, GIF) and PDF only.`); continue }
      if (f.size > lim.fileBytes) { setFileError(`"${f.name}" is ${mb(f.size)}. Each file can be up to ${mb(lim.fileBytes)}.`); continue }
      if (next.reduce((n, x) => n + x.size, 0) + f.size > lim.totalBytes) { setFileError(`The files together must stay under ${mb(lim.totalBytes)}.`); continue }
      try { next.push({ name: f.name, type: f.type, size: f.size, data: await readAsBase64(f) }) } catch { setFileError(`"${f.name}" could not be read.`) }
    }
    setFiles(next)
    if (fileRef.current) fileRef.current.value = ''
  }

  const toggleVoice = () => {
    if (listening) { recRef.current?.stop(); return }
    const Ctor = speechCtor()
    if (!Ctor) return
    const rec = new Ctor()
    rec.lang = voiceLang; rec.interimResults = true; rec.continuous = false
    const base = input.trim()
    rec.onresult = (e) => {
      let said = ''
      for (let i = 0; i < e.results.length; i++) said += e.results[i][0]?.transcript ?? ''
      setInput(`${base}${base ? ' ' : ''}${said}`.slice(0, MAX_QUESTION))
    }
    rec.onerror = (e) => {
      setVoiceNote(e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'Microphone access was blocked. Allow it in the browser to ask by voice.'
        : e.error === 'no-speech' ? 'Nothing was heard. Try again.' : 'Voice input stopped.')
    }
    rec.onend = () => { setListening(false); recRef.current = null }
    recRef.current = rec; setVoiceNote(''); setListening(true)
    try { rec.start() } catch { setListening(false); recRef.current = null }
  }

  const setLang = (l: 'en-US' | 'ur-PK') => { setVoiceLang(l); try { localStorage.setItem(LANG_KEY, l) } catch { /* private window */ } }
  const reset = () => { setTurns([]); setFileError('') }

  return (
    <section aria-label={title} className={leadId ? 'shrink-0 border-b border-[#d8dcde] bg-white' : 'rounded-xl border border-[#d8dcde] bg-white'}>
      <header className={`flex items-center gap-3 ${leadId ? 'px-5 py-2' : 'px-4 py-3'}`}>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[#edf7ff] text-[#1f73b7]"><Sparkles size={16} aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-[#2f3941]">{title}</p>
          <p className="truncate text-[12px] text-[#68737d]">{intro ? (leadId ? intro.headline : `${intro.greeting} ${intro.headline}`) : introError || (leadId ? 'Reading this lead…' : 'Reading your leads…')}</p>
        </div>
        {turns.length > 0 && !collapsed && (
          <button type="button" onClick={reset} className={`${BTN_PLAIN} !h-7 !px-2 !text-[12px] hidden sm:inline-flex`}><RotateCcw size={13} aria-hidden />New question</button>
        )}
        <button type="button" onClick={toggle} aria-expanded={!collapsed} aria-label={`${collapsed ? 'Open' : 'Close'} ${title}`} className={ICON}>
          {collapsed ? <ChevronDown size={16} aria-hidden /> : <ChevronUp size={16} aria-hidden />}
        </button>
      </header>

      {!collapsed && (
        <div className={`border-t border-[#e9ebed] pb-4 pt-3 ${leadId ? 'px-5 max-h-[55vh] overflow-y-auto [scrollbar-width:thin]' : 'px-4'}`}>
          {turns.length === 0 && intro && intro.prompts.length > 0 && (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {intro.prompts.map((p) => (
                <button key={p.id} type="button" disabled={busy} onClick={() => void ask(p.text)}
                  className="rounded-md border border-[#d8dcde] bg-[#f8f9f9] px-3 py-2 text-left text-[13px] text-[#2f3941] hover:border-[#1f73b7] hover:bg-[#edf7ff] disabled:opacity-50 outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40">
                  {p.text}
                </button>
              ))}
            </div>
          )}
          {!intro && !introError && <p className="text-[12px] text-[#68737d]">Loading your questions…</p>}
          {!intro && introError && <p role="alert" className="text-[12px] text-[#cc3340]">{introError}</p>}

          {turns.length > 0 && (
            <div className="max-h-[28rem] space-y-3 overflow-y-auto pr-1 [scrollbar-width:thin]" aria-live="polite">
              {turns.map((t, i) => t.role === 'user' ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] rounded-lg rounded-br-sm bg-[#1f73b7] px-3.5 py-2 text-[13px] text-white">
                    <p className="whitespace-pre-wrap break-words">{t.text}</p>
                    {!!t.files?.length && <p className="mt-1 text-[11px] text-white/80">{t.files.join(', ')}</p>}
                  </div>
                </div>
              ) : (
                <div key={i} className={`max-w-[92%] rounded-lg rounded-bl-sm border px-3.5 py-2 ${t.error ? 'border-[#f5c2c7] bg-[#fff0f1] text-[#cc3340]' : 'border-[#e9ebed] bg-[#f8f9f9]'}`}>
                  {t.error ? <p className="text-[13px]">{t.text}</p> : <Answer text={t.text} openLead={openLead} />}
                </div>
              ))}
              {busy && <p className="flex items-center gap-2 text-[12px] text-[#68737d]"><Loader2 size={14} className="animate-spin" aria-hidden />{leadId ? 'Reading this lead…' : 'Looking through your leads…'}</p>}
              <div ref={endRef} />
            </div>
          )}

          <form className="mt-3" onSubmit={(e) => { e.preventDefault(); void ask(input) }}>
            {files.length > 0 && (
              <ul className="mb-2 flex flex-wrap gap-1.5" aria-label="Attached files">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="inline-flex max-w-full items-center gap-1 rounded-md border border-[#d8dcde] bg-[#f8f9f9] px-2 py-1 text-[12px] text-[#2f3941]">
                    <FileText size={13} className="shrink-0 text-[#68737d]" aria-hidden />
                    <span className="truncate">{f.name}</span><span className="shrink-0 text-[#87929d] tabular-nums">{mb(f.size)}</span>
                    <button type="button" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="rounded p-0.5 text-[#68737d] hover:bg-[#e9ebed]"><X size={12} aria-hidden /></button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-end gap-1.5 rounded-md border border-[#d8dcde] bg-white px-2 py-1.5 focus-within:border-[#1f73b7]">
              <textarea value={input} onChange={(e) => setInput(e.target.value.slice(0, MAX_QUESTION))} rows={1}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(input) } }}
                placeholder={listening ? 'Listening…' : leadId ? 'Ask about this customer, in English or Roman Urdu' : 'Ask about your leads, invoices or tasks, in English or Roman Urdu'}
                aria-label="Your question" className="max-h-32 min-h-[2.25rem] flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[13px] text-[#2f3941] placeholder:text-[#87929d] outline-none" />
              <input ref={fileRef} type="file" multiple hidden accept={(intro?.limits.types ?? []).join(',')} onChange={(e) => void pick(e.target.files)} />
              <button type="button" onClick={() => fileRef.current?.click()} disabled={!intro || busy} aria-label="Attach a file" title="Attach an image or a PDF" className={ICON}><Paperclip size={16} aria-hidden /></button>
              {canVoice && (
                <button type="button" onClick={toggleVoice} disabled={busy} aria-pressed={listening} aria-label={listening ? 'Stop voice input' : 'Ask by voice'} title={listening ? 'Stop' : 'Ask by voice'}
                  className={listening ? 'h-8 w-8 rounded-md inline-flex items-center justify-center bg-[#fff0f1] text-[#cc3340] outline-none focus-visible:ring-2 focus-visible:ring-[#cc3340]/40' : ICON}>
                  {listening ? <MicOff size={16} aria-hidden /> : <Mic size={16} aria-hidden />}
                </button>
              )}
              <button type="submit" disabled={busy || !input.trim()} className={BTN_PRIMARY}><Send size={14} aria-hidden />Ask</button>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#68737d]">
              {canVoice && (
                <span className="inline-flex items-center gap-1">Voice:
                  {(['en-US', 'ur-PK'] as const).map((l) => (
                    <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={voiceLang === l}
                      className={`rounded px-1.5 py-0.5 ${voiceLang === l ? 'bg-[#e9ebed] font-medium text-[#2f3941]' : 'hover:bg-[#f8f9f9]'}`}>{l === 'en-US' ? 'English' : 'Urdu'}</button>
                  ))}
                </span>
              )}
              {intro && <span>Images or PDF, up to {intro.limits.files} files, {mb(intro.limits.fileBytes)} each.</span>}
              {turns.length > 0 && <button type="button" onClick={reset} className="text-[#1f73b7] underline sm:hidden">New question</button>}
            </div>
            {(fileError || voiceNote) && <p role="alert" className="mt-1 text-[12px] text-[#cc3340]">{fileError || voiceNote}</p>}
          </form>
        </div>
      )}
    </section>
  )
}
