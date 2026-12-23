// The design request → link → review loop on the Design board (Dec 2026).
//
// The flow, in the words the designers see:
//   1. The person who asks for a design (a CSR) may attach the customer's
//      logo, artwork, reference pictures or PDFs when they make the job from a
//      lead (stored in the private crm-email-attachments bucket under
//      jobs/<site>/<lead>/, signed on read). The job lands on the Design board
//      at "Not started", given to the designer.
//   2. The designer never uploads anything here (designs live on the company
//      file server). When the design is ready they paste the LINK to it and
//      press "Send to customer team": the job goes to "Ready for review"
//      (`verification`) and the person who asked gets an alert.
//   3. The person who asked (or the lead's owner, a team lead, an admin)
//      presses Approve (done) or "Ask for changes" with what to change
//      (`changes`, "Changes requested"); the designer gets an alert and sends
//      a new link. Every step is kept in `job.designLog`.
//
// Estimation and Production jobs do not use this loop: they keep their own
// buttons. Client-safe and pure: the routes and both job pages share it.

import type { DesignEvent, DesignEventKind, Job, JobFile } from './jobs'

/** Files the person asking may attach to one design request (same per-file limit and type list as email attachments). */
export const MAX_DESIGN_FILES = 10
export const MAX_DESIGN_FILE_BYTES = 10 * 1024 * 1024
export const DESIGN_FILE_PREFIX = 'jobs'
export const MAX_LINK_CHARS = 2000
export const MAX_NOTE_CHARS = 2000
export const MAX_FOLDER_CHARS = 500
const MAX_LOG = 200

/** Design-board jobs use this loop; estimate and production jobs do not. */
export function usesDesignFlow(job: Pick<Job, 'track'>): boolean {
  return job.track === 'design'
}

/** Storage folder of a lead's design-request files. */
export function designFileFolder(siteId: string, leadId: string): string {
  const safe = (v: string) => (v || 'x').replace(/[^a-zA-Z0-9_-]/g, '')
  return `${DESIGN_FILE_PREFIX}/${safe(siteId)}/${safe(leadId)}`
}

/** May this path be kept on a job of this lead? Only request files inside the lead's own folder. */
export function isRequestFilePath(path: string, siteId: string, leadId: string): boolean {
  return typeof path === 'string' && path.startsWith(`${designFileFolder(siteId, leadId)}/req-`) && !path.includes('..') && path.length < 300
}

/** The files a browser sent with a new request, cleaned; the server still checks each one exists. */
export function cleanRequestFiles(raw: unknown, siteId: string, leadId: string): JobFile[] {
  const seen = new Set<string>()
  return (Array.isArray(raw) ? raw : []).flatMap((x) => {
    const o = (x ?? {}) as Record<string, unknown>
    const path = String(o.path ?? '')
    if (!isRequestFilePath(path, siteId, leadId) || seen.has(path)) return []
    seen.add(path)
    const size = Number(o.size ?? 0)
    return [{ path, name: String(o.name ?? 'file').replace(/[\u0000-\u001f\u007f/\\]+/g, ' ').trim().slice(0, 200) || 'file', mime: String(o.mime ?? '').toLowerCase().slice(0, 100), size: Number.isFinite(size) && size > 0 ? Math.round(size) : 0 }]
  }).slice(0, MAX_DESIGN_FILES)
}

/**
 * The designer's link, or what is wrong with it in plain words. A web address
 * (http/https), a network share (smb://, afp://, ftp://, sftp://, nfs://,
 * file://), a Windows share (\\server\folder\file) or a mapped drive
 * (Z:\Designs\file). Anything else, including javascript: and data:, is refused.
 */
export function cleanDesignLink(raw: unknown): { ok: true; link: string } | { ok: false; error: string } {
  const link = String(raw ?? '').trim()
  if (!link) return { ok: false, error: 'Paste the server link to the design first.' }
  if (link.length > MAX_LINK_CHARS) return { ok: false, error: 'That link is too long.' }
  if (/[\u0000-\u001f\u007f]/.test(link)) return { ok: false, error: 'That link has hidden characters in it. Paste it again.' }
  if (/^(https?|smb|afp|ftps?|sftp|nfs|file):\/\/\S/i.test(link)) return { ok: true, link }
  if (/^\\\\[^\\\s]+\\./.test(link)) return { ok: true, link }
  if (/^[A-Za-z]:\\./.test(link)) return { ok: true, link }
  return { ok: false, error: 'That is not a link. Paste a web address (https://…) or a server path (\\\\server\\folder\\file).' }
}

/** The server folder as typed, made one plain line. Never refused: a CSR may write it their own way. */
export function cleanFolder(raw: unknown): string {
  return String(raw ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, MAX_FOLDER_CHARS)
}

/** Only web addresses open in the browser; a share or drive path is shown to copy. */
export function linkHref(link: string): string | null {
  return /^https?:\/\//i.test(link) ? link : null
}

export function cleanNote(raw: unknown): string {
  return String(raw ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX_NOTE_CHARS)
}

export function designEvent(kind: DesignEventKind, by: string, extra: { link?: string; note?: string } = {}, at = new Date().toISOString()): DesignEvent {
  return {
    id: `de_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    kind, by, at,
    ...(extra.link ? { link: extra.link } : {}),
    ...(extra.note ? { note: extra.note } : {}),
  }
}

export function withEvent(job: Pick<Job, 'designLog'>, ev: DesignEvent): DesignEvent[] {
  return [...(job.designLog ?? []), ev].slice(-MAX_LOG)
}

/** The newest link the designer sent, if any. */
export function latestLink(job: Pick<Job, 'designLog'>): DesignEvent | null {
  const log = job.designLog ?? []
  for (let i = log.length - 1; i >= 0; i--) if (log[i].kind === 'link') return log[i]
  return null
}

/** The newest "ask for changes", while the job is waiting on the designer because of it. */
export function openRejection(job: Pick<Job, 'designLog' | 'status'>): DesignEvent | null {
  if (job.status !== 'changes') return null
  const log = job.designLog ?? []
  for (let i = log.length - 1; i >= 0; i--) if (log[i].kind === 'rejected') return log[i]
  return null
}

export type DesignAction = 'start' | 'submit' | 'approve' | 'reject'
export const DESIGN_ACTIONS: readonly DesignAction[] = ['start', 'submit', 'approve', 'reject']

/** Which step may run from which status (who may press it is decided server-side). */
export function actionAllowedFrom(action: DesignAction, status: string): boolean {
  switch (action) {
    case 'start': return status === 'pending' || status === 'changes'
    case 'submit': return status === 'pending' || status === 'in_process' || status === 'changes'
    case 'approve': case 'reject': return status === 'verification'
  }
}

/** The status a step leaves the job in. */
export function statusAfter(action: DesignAction): 'in_process' | 'verification' | 'approved' | 'changes' {
  return action === 'start' ? 'in_process' : action === 'submit' ? 'verification' : action === 'approve' ? 'approved' : 'changes'
}

/** Whose turn it is on a Design-board job, in the words the page shows. */
export function designTurn(status: string): 'designer' | 'reviewer' | 'done' {
  return status === 'verification' ? 'reviewer' : status === 'approved' ? 'done' : 'designer'
}

/**
 * May a plain save (PATCH) move a Design-board job from one status to another?
 * Review steps go through the loop above so the history stays whole; a plain
 * save may only put a job back to Not started / Designer working, and only a
 * reviewer (or an admin) may take a job back out of review or approval.
 */
export const DESIGN_PATCH_STATUSES = ['pending', 'in_process'] as const
export function patchMoveAllowed(from: string, to: string, mayReview: boolean): boolean {
  if (from === to) return true
  if (!(DESIGN_PATCH_STATUSES as readonly string[]).includes(to)) return false
  if (from === 'verification' || from === 'approved' || from === 'changes') return mayReview
  return true
}

/** Keys a designer's submission must not carry: they share a link, never a file. */
export const FILE_KEYS = ['file', 'files', 'attachment', 'attachments', 'upload', 'uploads', 'data', 'blob', 'base64']

export function carriesFile(body: Record<string, unknown>): boolean {
  return FILE_KEYS.some((k) => k in body && body[k] !== undefined && body[k] !== null && body[k] !== '')
}

export function fileSize(bytes: number): string {
  if (!bytes) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
