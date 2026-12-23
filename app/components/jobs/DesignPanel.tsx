'use client'

// The design loop on a Design-board job (lib/designflow.ts), in plain words:
// the customer's files from the person who asked, the designer's "Paste the
// server link" box (a LINK only: there is no file control here on purpose,
// designs stay on the company server), the reviewer's Approve / Ask for
// changes, and the history. One clear next step per state:
//
//   Not started        designer: Start work
//   Designer working   designer: paste the server link → Send to customer team
//   Changes requested  designer: read what to change, paste the new link → Send to customer team
//   Ready for review   reviewer: Approve, or Ask for changes (with what to change)
//   Approved           nothing to do
//
// What each person may press comes from the server (`design` on GET
// /api/jobs/[id]); the server checks it again. Shared by the ZeeOps job page
// and the ZeeDesk one (skin.ts).

import { useState } from 'react'
import { Check, Copy, ExternalLink, FileText, Link2, RotateCcw, Send } from 'lucide-react'
import { formatDateTime, timeAgo } from '@/lib/datetime'
import { fileSize, latestLink, linkHref, openRejection, type DesignAction } from '@/lib/designflow'
import { jobReviewer } from '@/lib/jobboard'
import type { DesignEvent, Job } from '@/lib/jobs'
import type { JobSkin } from './skin'

export interface RequestFile { url: string | null; name: string; mime: string; size: number }
export interface DesignPerms { submit: boolean; review: boolean; designer: boolean }

const EVENT_TEXT: Record<DesignEvent['kind'], string> = {
  requested: 'asked for the design',
  started: 'started work',
  moved: 'moved the job',
  link: 'sent the design link',
  approved: 'approved the design',
  rejected: 'asked for changes',
}

export function LinkLine({ link, skin }: { link: string; skin: JobSkin }) {
  const [copied, setCopied] = useState(false)
  const href = linkHref(link)
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-2">
      <Link2 size={14} className="shrink-0 text-gray-500" aria-hidden />
      {href
        ? <a className={skin.link} href={href} target="_blank" rel="noopener noreferrer" title="Open the design">{link}</a>
        : <code className="min-w-0 break-all rounded bg-gray-100 px-1.5 py-0.5 text-[13px] text-gray-800">{link}</code>}
      {href && <a className={skin.btnPlain} href={href} target="_blank" rel="noopener noreferrer"><ExternalLink size={13} aria-hidden />Open</a>}
      <button type="button" className={skin.btnPlain}
        onClick={() => { void navigator.clipboard?.writeText(link).then(() => { setCopied(true); window.setTimeout(() => setCopied(false), 1500) }).catch(() => null) }}>
        {copied ? <><Check size={13} aria-hidden />Copied</> : <><Copy size={13} aria-hidden />Copy</>}
      </button>
    </span>
  )
}

export function FilesGrid({ files, skin }: { files: RequestFile[]; skin: JobSkin }) {
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {files.map((f, i) => (
        <li key={i}>
          {f.url ? (
            <a href={f.url} target="_blank" rel="noopener noreferrer" title={`${f.name}${f.size ? ` · ${fileSize(f.size)}` : ''}`}
              className="block rounded-lg border border-gray-200 bg-white p-1.5 hover:border-gray-400">
              {/^image\/(png|jpe?g|gif|webp)$/.test(f.mime)
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={f.url} alt="" className="h-24 w-full rounded object-contain" />
                : <span className="flex h-24 flex-col items-center justify-center gap-1 rounded bg-gray-50 text-[11px] font-semibold text-gray-600"><FileText size={20} aria-hidden />{(f.name.split('.').pop() || 'file').toUpperCase()}</span>}
              <span className="mt-1 block truncate text-[12px] text-gray-700">{f.name}</span>
            </a>
          ) : <span className={`block truncate rounded-lg border border-dashed border-gray-300 p-2 ${skin.muted}`} title="This file could not be opened">{f.name}</span>}
        </li>
      ))}
    </ul>
  )
}

export default function DesignPanel({ job, perms, files, briefFiles = 0, nameOf, me, skin, onChanged, postJson }: {
  job: Job
  perms: DesignPerms | null
  files: RequestFile[]
  /** How many files the customer sent on the lead itself (shown under Customer brief). */
  briefFiles?: number
  nameOf: (email: string) => string
  me: string
  skin: JobSkin
  onChanged: (job: Job, perms: DesignPerms | null) => void
  /** How the page posts JSON (both pages send cookies the same way). */
  postJson?: (url: string, body: unknown) => Promise<Response>
}) {
  const [link, setLink] = useState('')
  const [note, setNote] = useState('')
  const [reason, setReason] = useState('')
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const last = latestLink(job)
  const rejected = openRejection(job)
  const log = [...(job.designLog ?? [])].reverse()
  const reviewer = jobReviewer(job)
  const reviewerName = reviewer ? nameOf(reviewer) : 'the lead’s owner'
  const designerTurn = job.status === 'pending' || job.status === 'in_process' || job.status === 'changes'
  const approvedBy = job.status === 'approved' ? log.find((e) => e.kind === 'approved') : undefined
  const mine = (e: string) => !!e && e.toLowerCase() === me.toLowerCase()

  async function act(action: DesignAction, extra: Record<string, string> = {}) {
    if (busy) return
    setBusy(true); setErr('')
    try {
      const url = `/api/jobs/${encodeURIComponent(job.id)}/design`
      const body = { action, ...extra }
      const r = postJson ? await postJson(url, body)
        : await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || !j.job) { setErr(j.error ?? 'That did not save. Try again.'); return }
      setLink(''); setNote(''); setReason(''); setAsking(false)
      onChanged(j.job as Job, (j.design ?? null) as DesignPerms | null)
    } catch {
      setErr('That did not save. Try again.')
    } finally { setBusy(false) }
  }

  const state = job.status === 'verification' ? { text: `Waiting for ${mine(reviewer) ? 'you' : reviewerName} to check it`, tone: 'warn' as const }
    : job.status === 'approved' ? { text: 'Approved', tone: 'ok' as const }
    : job.status === 'changes' ? { text: 'Changes requested', tone: 'bad' as const }
    : { text: job.assignee ? `With ${mine(job.assignee) ? 'you' : nameOf(job.assignee)}` : 'Nobody has it yet', tone: 'info' as const }

  return (
    <section className={`${skin.card} space-y-4`} aria-label="Design" id="design">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={skin.head}>Files and design link</h2>
        <span className={`ml-auto rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${state.tone === 'ok' ? 'bg-emerald-100 text-emerald-700' : state.tone === 'warn' ? 'bg-amber-100 text-amber-700' : state.tone === 'bad' ? 'bg-red-100 text-red-700' : 'bg-blue-100 text-blue-700'}`}>{state.text}</span>
      </div>

      {/* 1. What the person who asked attached. */}
      <div>
        <p className={skin.label}>Files from {job.createdBy ? nameOf(job.createdBy) : 'the request'}{files.length ? ` (${files.length})` : ''}</p>
        {files.length > 0 ? <FilesGrid files={files} skin={skin} />
          : <p className={skin.muted}>{briefFiles ? 'No extra files were attached. The customer’s own files are under Customer brief below.' : 'No files were attached to this request.'}</p>}
      </div>

      {/* 2. Sent back: what to change, in the reviewer's words. */}
      {rejected && (
        <div className={skin.note.bad} role="status">
          <p className="font-semibold">{nameOf(rejected.by)} asked for changes · {timeAgo(rejected.at)}</p>
          <p className="mt-1 whitespace-pre-wrap break-words">{rejected.note}</p>
        </div>
      )}

      {/* 3. The newest link. */}
      <div>
        <p className={skin.label}>{job.status === 'approved' ? 'Approved design' : 'Design link'}</p>
        {last ? (
          <div className="space-y-1">
            <LinkLine link={last.link ?? ''} skin={skin} />
            <p className={skin.muted}>Sent by {nameOf(last.by)}, {formatDateTime(last.at)}</p>
            {last.note && <p className="whitespace-pre-wrap break-words text-sm text-gray-700">{last.note}</p>}
          </div>
        ) : (
          <p className={skin.muted}>{job.status === 'verification' || job.status === 'approved' ? 'No link was sent on this job (it was made before links). Check the messages.' : 'No link yet.'}</p>
        )}
      </div>

      {/* 4. The designer's one next step. */}
      {perms?.submit && job.status === 'pending' && (
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className={skin.btnPrimary} disabled={busy} onClick={() => void act('start')}>Start work</button>
          <span className={skin.muted}>Press this when you begin. You paste the link when the design is ready.</span>
        </div>
      )}
      {perms?.submit && (job.status === 'in_process' || job.status === 'changes') && (
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act('submit', { link: link.trim(), note }) }}>
          <label className="block">
            <span className={skin.label}>{rejected || last ? 'Paste the server link to the new version' : 'Paste the server link'}</span>
            <input className={skin.input} inputMode="url" autoComplete="off" spellCheck={false} value={link} onChange={(e) => setLink(e.target.value)}
              placeholder="\\server\designs\customer\file.pdf  or  https://…" maxLength={2000} required />
          </label>
          <label className="block">
            <span className={skin.label}>Note (optional)</span>
            <textarea className={skin.textarea} rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="What changed, or what to check" />
          </label>
          <button type="submit" className={skin.btnPrimary} disabled={busy || !link.trim()}><Send size={14} aria-hidden />Send to customer team</button>
          <p className={skin.muted}>Do not upload the file here. Save it on the server and paste its link.</p>
        </form>
      )}
      {!perms?.submit && designerTurn && (
        <p className={skin.muted}>{job.assignee ? `Waiting for ${nameOf(job.assignee)} to send the design.` : 'Nobody has this job yet. Pick a designer under Assigned to.'}</p>
      )}

      {/* 5. The reviewer's step: approve, or say what to change. */}
      {job.status === 'verification' && perms?.review && (
        asking ? (
          <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); void act('reject', { reason }) }}>
            <label className="block">
              <span className={skin.label}>What should the designer change?</span>
              <textarea className={skin.textarea} rows={3} autoFocus required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={2000}
                placeholder="For example: logo bigger on the front, use the customer's blue" />
            </label>
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={skin.btnDanger} disabled={busy || !reason.trim()}><RotateCcw size={14} aria-hidden />Send back to designer</button>
              <button type="button" className={skin.btnPlain} disabled={busy} onClick={() => setAsking(false)}>Cancel</button>
            </div>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button type="button" className={skin.btnPrimary} disabled={busy} onClick={() => void act('approve')}><Check size={14} aria-hidden />Approve</button>
            <button type="button" className={skin.btnPlain} disabled={busy} onClick={() => setAsking(true)}><RotateCcw size={14} aria-hidden />Ask for changes</button>
          </div>
        )
      )}
      {job.status === 'verification' && !perms?.review && (
        <p className={skin.muted}>Sent. Waiting for {reviewerName} to approve it or ask for changes.</p>
      )}
      {approvedBy && <p className={skin.note.ok}>Approved by {nameOf(approvedBy.by)}, {formatDateTime(approvedBy.at)}.</p>}
      {err && <p role="alert" className={skin.note.bad}>{err}</p>}

      {log.length > 0 && (
        <details className="border-t border-gray-100 pt-3">
          <summary className={`cursor-pointer ${skin.muted} font-semibold`}>History ({log.length})</summary>
          <ol className="mt-2 space-y-2">
            {log.map((e) => (
              <li key={e.id} className="text-sm">
                <p className="text-gray-800"><b>{nameOf(e.by)}</b> {EVENT_TEXT[e.kind]} <time className={skin.muted} title={formatDateTime(e.at)}>· {timeAgo(e.at)}</time></p>
                {e.link && <p className="mt-0.5 break-all text-[13px] text-gray-600">{e.link}</p>}
                {e.note && <p className="mt-0.5 whitespace-pre-wrap break-words text-[13px] text-gray-600">{e.note}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  )
}
