'use client'

// "Customer's files" on a new design request made from a lead: the person
// asking attaches the customer's logo, artwork, pictures or PDFs. Each file
// goes straight from the browser to private storage through a one-shot signed
// URL (POST /api/jobs/upload), like an email attachment. A file taken off the
// form, or left behind when the form is closed, is removed again.
// Designers never see this: they answer with a server link.

import { useEffect, useRef, useState } from 'react'
import { Loader2, Paperclip, X } from 'lucide-react'
import { MAX_DESIGN_FILES, MAX_DESIGN_FILE_BYTES, fileSize } from '@/lib/designflow'
import type { JobFile } from '@/lib/jobs'
import type { JobSkin } from './skin'

interface Pending { key: string; name: string; size: number; mime: string; path: string | null }

export const ACCEPT = '.pdf,.png,.jpg,.jpeg,.gif,.webp,.tif,.tiff,.heic,.ai,.eps,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv'

/** Call `release()` from the form's close: files uploaded but never sent are removed. */
export function useRequestFiles(leadId: string) {
  const [files, setFiles] = useState<Pending[]>([])
  const [error, setError] = useState('')
  const sent = useRef(false)
  const ready: JobFile[] = files.filter((f) => f.path).map((f) => ({ path: f.path as string, name: f.name, mime: f.mime, size: f.size }))
  const uploading = files.some((f) => !f.path)

  async function add(list: FileList | null) {
    if (!list) return
    setError('')
    let count = files.length
    for (const file of Array.from(list)) {
      if (count >= MAX_DESIGN_FILES) { setError(`Up to ${MAX_DESIGN_FILES} files on one request.`); break }
      if (file.size > MAX_DESIGN_FILE_BYTES) { setError(`"${file.name}" is ${fileSize(file.size)}. The limit is ${fileSize(MAX_DESIGN_FILE_BYTES)} per file. Put a link in the requirements instead.`); continue }
      count++
      const key = `${file.name}:${file.size}:${Math.random().toString(36).slice(2, 7)}`
      const mime = file.type || 'application/octet-stream'
      setFiles((cur) => [...cur, { key, name: file.name, size: file.size, mime, path: null }])
      try {
        const r = await fetch('/api/jobs/upload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadId, name: file.name, mime: file.type, size: file.size }) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok) throw new Error(j.error || 'The upload was refused.')
        const put = await fetch(j.uploadUrl, { method: 'PUT', body: file, headers: { 'content-type': mime } })
        if (!put.ok) throw new Error(`"${file.name}" did not upload. Try again.`)
        setFiles((cur) => cur.map((f) => (f.key === key ? { ...f, path: j.path } : f)))
      } catch (e) {
        count--
        setFiles((cur) => cur.filter((f) => f.key !== key))
        setError(e instanceof Error ? e.message : `"${file.name}" could not be attached.`)
      }
    }
  }

  function remove(key: string) {
    const f = files.find((x) => x.key === key)
    setFiles((cur) => cur.filter((x) => x.key !== key))
    if (f?.path) void fetch('/api/jobs/upload', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadId, path: f.path }) }).catch(() => null)
  }

  /** The request was created: its files now belong to the job. */
  const markSent = () => { sent.current = true }
  /** The form closed without sending: take the uploaded files away again. */
  function release() {
    if (sent.current) return
    const paths = files.map((f) => f.path).filter(Boolean)
    if (paths.length) void fetch('/api/jobs/upload', { method: 'DELETE', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ leadId, paths }), keepalive: true }).catch(() => null)
  }

  return { files, ready, uploading, error, add, remove, markSent, release }
}

export default function RequestFiles({ state, skin, disabled }: { state: ReturnType<typeof useRequestFiles>; skin: JobSkin; disabled?: boolean }) {
  const input = useRef<HTMLInputElement | null>(null)
  // Leaving the page with files uploaded and not sent: remove them.
  const releaseRef = useRef(state.release)
  useEffect(() => { releaseRef.current = state.release })
  useEffect(() => () => releaseRef.current(), [])
  return (
    <div>
      <span className={skin.label}>Customer&apos;s files (optional)</span>
      {state.files.length > 0 && (
        <ul className="mb-2 space-y-1">
          {state.files.map((f) => (
            <li key={f.key} className="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-2 py-1 text-[13px] text-gray-800">
              {f.path ? <Paperclip size={13} aria-hidden /> : <Loader2 size={13} className="animate-spin" aria-hidden />}
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <span className="shrink-0 text-[11px] text-gray-500">{fileSize(f.size)}</span>
              <button type="button" aria-label={`Remove ${f.name}`} className="shrink-0 rounded p-0.5 text-gray-500 hover:text-red-700" onClick={() => state.remove(f.key)} disabled={disabled}><X size={13} aria-hidden /></button>
            </li>
          ))}
        </ul>
      )}
      <input ref={input} type="file" multiple accept={ACCEPT} className="sr-only" tabIndex={-1} aria-hidden
        onChange={(e) => { void state.add(e.target.files); e.target.value = '' }} />
      <button type="button" className={skin.btnPlain} disabled={disabled || state.files.length >= MAX_DESIGN_FILES} onClick={() => input.current?.click()}>
        <Paperclip size={13} aria-hidden />Attach files
      </button>
      <span className={`ml-2 ${skin.muted}`}>Logo, artwork, pictures or PDFs. Up to {MAX_DESIGN_FILES}, {fileSize(MAX_DESIGN_FILE_BYTES)} each.</span>
      {state.error && <p role="alert" className={`mt-1 ${skin.note.bad}`}>{state.error}</p>}
    </div>
  )
}
