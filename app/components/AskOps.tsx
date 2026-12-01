'use client'

// Ask ZeeOps — the AI box at the top of the packaging Overview (lib/askops.ts
// holds the rules: scope, the data the model never sees, read-only).
//
// Nothing here calls the model on its own: the ten ready questions come from
// GET /api/ask (built in code), and a question is only sent when the agent
// clicks one or presses Ask. Voice uses the browser's own speech recognition
// and only fills the box; the agent still presses Ask. Files go to the server
// with the question and are never stored there.

import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Sparkles, ChevronDown, ChevronUp, Mic, MicOff, Paperclip, X, Send, RotateCcw, FileText, Loader2 } from 'lucide-react'

interface Prompt { id: string; text: string }
interface Limits { files: number; fileBytes: number; totalBytes: number; types: string[] }
interface Intro { greeting: string; headline: string; prompts: Prompt[]; scope: 'all' | 'own'; limits: Limits }
interface Turn { role: 'user' | 'assistant'; text: string; files?: string[]; error?: boolean }
interface PickedFile { name: string; type: string; size: number; data: string }

const COLLAPSE_KEY = 'zee-ask-collapsed'
const LEAD_COLLAPSE_KEY = 'zee-ask-lead-collapsed'
const LANG_KEY = 'zee-ask-voice-lang'

// ── A small, safe markdown subset: paragraphs, bullets, **bold**, and links
// that are relative /leads/ paths only. Everything else renders as text. ──
function Inline({ text, onLead }: { text: string; onLead: (href: string, e: React.MouseEvent) => void }) {
  const out: ReactNode[] = []
  const re = /\[([^\]\n]{1,160})\]\((\/leads\/[A-Za-z0-9._:-]{6,120})\)|\*\*([^*\n]{1,200})\*\*/g
  let last = 0, m: RegExpExecArray | null, k = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[1]) {
      const href = m[2]
      out.push(<a key={k++} href={href} onClick={(e) => onLead(href, e)} className="font-medium text-blue-700 underline decoration-blue-300 underline-offset-2 hover:text-blue-800">{m[1]}</a>)
    } else {
      out.push(<strong key={k++} className="font-semibold text-gray-900">{m[3]}</strong>)
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return <>{out}</>
}

function Answer({ text, onLead }: { text: string; onLead: (href: string, e: React.MouseEvent) => void }) {
  const blocks: ReactNode[] = []
  let list: string[] = [], para: string[] = [], k = 0
  const flushList = () => { if (list.length) { blocks.push(<ul key={k++} className="my-1.5 list-disc space-y-1 pl-5">{list.map((l, i) => <li key={i}><Inline text={l} onLead={onLead} /></li>)}</ul>); list = [] } }
  const flushPara = () => { if (para.length) { blocks.push(<p key={k++} className="my-1.5"><Inline text={para.join(' ')} onLead={onLead} /></p>); para = [] } }
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    const b = /^(?:[-*•]|\d{1,2}[.)])\s+(.*)$/.exec(line)
    if (b) { flushPara(); list.push(b[1]) }
    else if (!line) { flushList(); flushPara() }
    else { flushList(); para.push(line.replace(/^#{1,6}\s+/, '')) }
  }
  flushList(); flushPara()
  return <div className="text-[13px] leading-relaxed text-gray-700">{blocks}</div>
}

// The Web Speech API is not in TypeScript's DOM types; this is the part we use.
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

// Browser-only facts read without a setState in an effect and without a
// server/client mismatch: the server snapshot is the default.
const noSubscribe = () => () => {}
const readStore = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }

// `leadId` turns the same box into "Ask about this lead" on the lead record
// (lib/askleadops.ts): ready questions and answers about that one lead only.
export default function AskOps({ leadId }: { leadId?: string } = {}) {
  const router = useRouter()
  const collapseKey = leadId ? LEAD_COLLAPSE_KEY : COLLAPSE_KEY
  const storedCollapsed = useSyncExternalStore(noSubscribe, () => readStore(collapseKey) === '1', () => false)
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
    fetch(leadId ? `/api/ask?leadId=${encodeURIComponent(leadId)}` : '/api/ask').then(async (r) => {
      const j = await r.json().catch(() => null)
      if (!live) return
      if (r.ok && j) setIntro(j)
      else setIntroError(j?.error ?? (leadId ? 'Could not read this lead just now.' : 'Could not load your day just now.'))
    }).catch(() => { if (live) setIntroError(leadId ? 'Could not read this lead just now.' : 'Could not load your day just now.') })
    return () => { live = false; recRef.current?.stop() }
  }, [leadId])

  useEffect(() => { if (turns.length) endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [turns.length, busy])

  const toggle = () => { const n = !collapsed; setCollapsed(n); try { localStorage.setItem(collapseKey, n ? '1' : '0') } catch { /* ignore */ } }

  const onLead = useCallback((href: string, e: React.MouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault(); router.push(href)
  }, [router])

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
      else setTurns((t) => [...t, { role: 'assistant', text: j?.error ?? 'The assistant is not available right now. Please try again in a minute.', error: true }])
    } catch {
      setTurns((t) => [...t, { role: 'assistant', text: 'Could not reach the assistant. Check your connection and try again.', error: true }])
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
      setInput(`${base}${base ? ' ' : ''}${said}`.slice(0, 600))
    }
    rec.onerror = (e) => {
      setVoiceNote(e.error === 'not-allowed' || e.error === 'service-not-allowed'
        ? 'Microphone access was blocked. Allow it in the browser to ask by voice.'
        : e.error === 'no-speech' ? 'Did not hear anything. Try again.' : 'Voice input stopped.')
    }
    rec.onend = () => { setListening(false); recRef.current = null }
    recRef.current = rec; setVoiceNote(''); setListening(true)
    try { rec.start() } catch { setListening(false); recRef.current = null }
  }

  const setLang = (l: 'en-US' | 'ur-PK') => { setVoiceLang(l); try { localStorage.setItem(LANG_KEY, l) } catch { /* ignore */ } }

  return (
    <section aria-label={leadId ? 'Ask about this lead' : 'Ask ZeeOps'} className={`${leadId ? '' : 'mb-5 '}rounded-2xl border border-gray-200 bg-white shadow-sm`}>
      <header className="flex items-center gap-3 px-4 py-3 sm:px-5">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-100 text-blue-700"><Sparkles className="h-4 w-4" aria-hidden /></span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-gray-900">{leadId ? 'Ask about this lead' : 'Ask ZeeOps'}</p>
          <p className="truncate text-[12px] text-gray-500">{intro ? (leadId ? intro.headline : `${intro.greeting} ${intro.headline}`) : introError || (leadId ? 'Reading this lead…' : 'Reading your leads…')}</p>
        </div>
        {turns.length > 0 && !collapsed && (
          <button type="button" onClick={() => { setTurns([]); setFileError('') }} className="hidden items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1 text-[12px] text-gray-600 hover:bg-gray-100 sm:inline-flex">
            <RotateCcw className="h-3.5 w-3.5" aria-hidden />New question
          </button>
        )}
        <button type="button" onClick={toggle} aria-expanded={!collapsed} aria-label={`${collapsed ? 'Open' : 'Collapse'} ${leadId ? 'Ask about this lead' : 'Ask ZeeOps'}`} className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700">
          {collapsed ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronUp className="h-4 w-4" aria-hidden />}
        </button>
      </header>

      {!collapsed && (
        <div className="border-t border-gray-200 px-4 pb-4 pt-3 sm:px-5">
          {turns.length === 0 && intro && intro.prompts.length > 0 && (
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {intro.prompts.map((p) => (
                <button key={p.id} type="button" disabled={busy} onClick={() => ask(p.text)}
                  className="rounded-xl border border-gray-300 bg-gray-50 px-3 py-2 text-left text-[13px] text-gray-700 transition-colors hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800 disabled:opacity-50">
                  {p.text}
                </button>
              ))}
            </div>
          )}
          {!intro && !introError && <p className="text-[12px] text-gray-500">Loading your questions…</p>}

          {turns.length > 0 && (
            <div className="max-h-[28rem] space-y-3 overflow-y-auto pr-1">
              {turns.map((t, i) => t.role === 'user' ? (
                <div key={i} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-blue-600 px-3.5 py-2 text-[13px] text-white">
                    <p className="whitespace-pre-wrap break-words">{t.text}</p>
                    {!!t.files?.length && <p className="mt-1 text-[11px] text-white/80">{t.files.join(', ')}</p>}
                  </div>
                </div>
              ) : (
                <div key={i} className={`max-w-[92%] rounded-2xl rounded-bl-md border px-3.5 py-2 ${t.error ? 'border-red-200 bg-red-50 text-red-700' : 'border-gray-200 bg-gray-50'}`}>
                  {t.error ? <p className="text-[13px]">{t.text}</p> : <Answer text={t.text} onLead={onLead} />}
                </div>
              ))}
              {busy && <p className="flex items-center gap-2 text-[12px] text-gray-500"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />{leadId ? 'Reading this lead…' : 'Looking through your leads…'}</p>}
              <div ref={endRef} />
            </div>
          )}

          <form className="mt-3" onSubmit={(e) => { e.preventDefault(); ask(input) }}>
            {files.length > 0 && (
              <ul className="mb-2 flex flex-wrap gap-1.5">
                {files.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="inline-flex max-w-full items-center gap-1 rounded-lg border border-gray-300 bg-gray-50 px-2 py-1 text-[12px] text-gray-700">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden />
                    <span className="truncate">{f.name}</span><span className="shrink-0 text-gray-500">{mb(f.size)}</span>
                    <button type="button" onClick={() => setFiles((x) => x.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`} className="rounded p-0.5 text-gray-500 hover:bg-gray-200"><X className="h-3 w-3" aria-hidden /></button>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-end gap-2 rounded-xl border border-gray-300 bg-white px-2 py-1.5 focus-within:border-blue-400">
              <textarea value={input} onChange={(e) => setInput(e.target.value.slice(0, 600))} rows={1}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); ask(input) } }}
                placeholder={listening ? 'Listening…' : leadId ? 'Ask about this customer, in English or Roman Urdu' : 'Ask about your leads, invoices or tasks, in English or Roman Urdu'}
                aria-label="Your question" className="max-h-32 min-h-[2.25rem] flex-1 resize-none bg-transparent px-1.5 py-1.5 text-[13px] text-gray-900 placeholder:text-gray-400 focus:outline-none" />
              <input ref={fileRef} type="file" multiple hidden accept={(intro?.limits.types ?? []).join(',')} onChange={(e) => pick(e.target.files)} />
              <button type="button" onClick={() => fileRef.current?.click()} disabled={!intro || busy} aria-label="Attach a file" title="Attach an image or PDF"
                className="rounded-lg p-2 text-gray-500 hover:bg-gray-100 hover:text-gray-700 disabled:opacity-40"><Paperclip className="h-4 w-4" aria-hidden /></button>
              {canVoice && (
                <button type="button" onClick={toggleVoice} disabled={busy} aria-pressed={listening} aria-label={listening ? 'Stop voice input' : 'Ask by voice'} title={listening ? 'Stop' : 'Ask by voice'}
                  className={`rounded-lg p-2 disabled:opacity-40 ${listening ? 'bg-red-100 text-red-700' : 'text-gray-500 hover:bg-gray-100 hover:text-gray-700'}`}>
                  {listening ? <MicOff className="h-4 w-4" aria-hidden /> : <Mic className="h-4 w-4" aria-hidden />}
                </button>
              )}
              <button type="submit" disabled={busy || !input.trim()} aria-label="Ask"
                className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-2 text-[13px] font-medium text-white hover:bg-blue-700 disabled:opacity-40">
                <Send className="h-3.5 w-3.5" aria-hidden /><span className="hidden sm:inline">Ask</span>
              </button>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-gray-500">
              {canVoice && (
                <span className="inline-flex items-center gap-1">Voice:
                  {(['en-US', 'ur-PK'] as const).map((l) => (
                    <button key={l} type="button" onClick={() => setLang(l)} aria-pressed={voiceLang === l}
                      className={`rounded px-1.5 py-0.5 ${voiceLang === l ? 'bg-gray-200 font-medium text-gray-800' : 'hover:bg-gray-100'}`}>{l === 'en-US' ? 'English' : 'Urdu'}</button>
                  ))}
                </span>
              )}
              {intro && <span>Images or PDF, up to {intro.limits.files} files, {mb(intro.limits.fileBytes)} each.</span>}
              {turns.length > 0 && <button type="button" onClick={() => { setTurns([]); setFileError('') }} className="text-gray-600 underline sm:hidden">New question</button>}
            </div>
            {(fileError || voiceNote) && <p role="alert" className="mt-1 text-[12px] text-red-700">{fileError || voiceNote}</p>}
          </form>
        </div>
      )}
    </section>
  )
}
