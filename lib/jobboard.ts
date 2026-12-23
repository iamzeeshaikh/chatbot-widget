// The Jobs board's counting and filtering rules (Dec 2026). Pure and
// client-safe, shared by /jobs and the ZeeDesk Jobs screen
// (npm run test:jobboard). Nothing here decides who may do what: that stays in
// lib/designaccess.ts and lib/designflow.ts.

import { pktDayKey } from './datetime'
import { siteDomain } from './sitedomains'
import type { Job, JobTrack } from './jobs'

export const WEEK_MS = 7 * 86_400_000
/** Cards the last column (Approved / Shipped) shows before "Show older". */
export const DONE_CAP = 10
type J = Pick<Job, 'status' | 'createdBy' | 'designLog' | 'dueAt' | 'statusAt' | 'updatedAt'>

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const norm = (s: string | null | undefined) => String(s ?? '').trim().toLowerCase()

/** The last step of a board: Approved, or Shipped on Production. */
export const jobIsDone = (j: Pick<Job, 'status'>) => j.status === 'approved' || j.status === 'shipped'
export const jobStamp = (ts: string | null | undefined) => { const t = Date.parse(ts ?? ''); return Number.isFinite(t) ? t : 0 }
/** When the job reached the step it is on. */
export const jobMovedAt = (j: Pick<Job, 'statusAt' | 'updatedAt'>) => jobStamp(j.statusAt || j.updatedAt)

/** YYYY-MM in Karachi time for a timestamp; '' when there is none. */
export function monthKeyOf(ts: string | null | undefined): string {
  if (!ts) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(ts)) return ts.slice(0, 7)
  if (!Number.isFinite(Date.parse(ts))) return ''
  const day = pktDayKey(ts)
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day.slice(0, 7) : ''
}
/** "2026-11" → "Nov 2026". */
export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number)
  return MONTHS[m - 1] && y ? `${MONTHS[m - 1]} ${y}` : key || 'No date'
}
/** "2026-11-30" → "30 Nov". */
export function shortDayLabel(ymd: string | null | undefined): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}/.test(ymd)) return '—'
  const [, m, d] = ymd.slice(0, 10).split('-').map(Number)
  return `${d} ${MONTHS[m - 1]}`
}
/** "35 min", "7 hours", "3 days". */
export function waitWords(hours: number | null | undefined): string {
  const h = hours ?? 0
  if (h < 1) return `${Math.max(1, Math.round(h * 60))} min`
  if (h < 48) { const n = Math.round(h); return `${n} hour${n === 1 ? '' : 's'}` }
  const d = Math.floor(h / 24)
  return `${d} day${d === 1 ? '' : 's'}`
}

/** The website a job's lead came from, by its address when we know it. */
export function siteLabel(siteId: string): string {
  return siteDomain(siteId) ?? siteId
}

/**
 * Who a job in review waits for: whoever asked for it; '' = the lead's owner
 * (nobody is recorded as asking, or the person who asked sent the link
 * themselves and nobody reviews their own link). '' too when it is not in review.
 */
export function jobReviewer(j: Pick<J, 'status' | 'createdBy' | 'designLog'>): string {
  if (j.status !== 'verification' || !j.createdBy) return ''
  const links = (j.designLog ?? []).filter((e) => e.kind === 'link')
  const last = links[links.length - 1]
  return last && norm(last.by) === norm(j.createdBy) ? '' : norm(j.createdBy)
}
/** Hours the job has sat on its step. */
export const jobWaitHours = (j: Pick<J, 'statusAt' | 'updatedAt'>, now: number) => Math.max(0, (now - jobMovedAt(j)) / 3_600_000)
/** Past its needed-by day (a YYYY-MM-DD, Karachi) and not finished. */
export const jobOverdue = (j: Pick<J, 'status' | 'dueAt'>, today: string) => !!j.dueAt && !jobIsDone(j) && j.dueAt < today
/** Reached its step within the last 7 days. */
export const jobRecent = (j: Pick<J, 'statusAt' | 'updatedAt'>, now: number) => now - jobMovedAt(j) <= WEEK_MS

/** Whose turn a job is: the designer (or whoever has it), the reviewer, or nobody (done). */
export function jobTurn(j: Pick<Job, 'status' | 'assignee' | 'createdBy' | 'designLog' | 'track'>): { who: string; role: 'designer' | 'reviewer' | 'done' } {
  if (jobIsDone(j)) return { who: '', role: 'done' }
  if (j.status === 'verification') return { who: jobReviewer(j) || '-', role: 'reviewer' }
  return { who: norm(j.assignee) || '-', role: 'designer' }
}

/** Who the reviews wait on: most jobs first, then the longest wait. key '-' = the lead's owner. */
export function reviewQueue(jobs: readonly J[], now: number): { key: string; n: number; hours: number }[] {
  const m = new Map<string, { n: number; hours: number }>()
  for (const j of jobs) {
    if (j.status !== 'verification') continue
    const k = jobReviewer(j) || '-'
    const c = m.get(k) ?? { n: 0, hours: 0 }
    m.set(k, { n: c.n + 1, hours: Math.max(c.hours, jobWaitHours(j, now)) })
  }
  return [...m].map(([key, v]) => ({ key, ...v })).sort((a, b) => b.n - a.n || b.hours - a.hours)
}

// ── The filters ────────────────────────────────────────────────────────────
export interface BoardFilter {
  track: JobTrack
  /** Only jobs the member asked for or has. */
  mine?: string
  /** Assigned to ('-' = nobody). */
  designer?: string
  /** Asked by ('-' = not recorded). */
  requester?: string
  /** Website ('-' = not from a lead). */
  site?: string
  /** YYYY-MM the job was asked for. */
  month?: string
  /** Free text: number, title, customer, people's names. */
  term?: string
  /** Only jobs in review waiting on this person ('-' = the lead's owner). */
  waitFor?: string
}
type FJ = Pick<Job, 'track' | 'status' | 'assignee' | 'createdBy' | 'siteId' | 'createdAt' | 'number' | 'title' | 'leadName' | 'designLog'>

/** The board's jobs for Everyone / Mine (what the filter lists are made from). */
export function onBoardOf<T extends FJ>(jobs: readonly T[], track: JobTrack, mine?: string): T[] {
  const me = norm(mine)
  return jobs.filter((j) => j.track === track && (!me || norm(j.assignee) === me || norm(j.createdBy) === me))
}

/** Every filter in force, in one place, so /jobs and ZeeDesk count the same jobs. */
export function filterJobs<T extends FJ>(jobs: readonly T[], f: BoardFilter, nameOf: (email: string) => string = (e) => e): T[] {
  const term = norm(f.term)
  return onBoardOf(jobs, f.track, f.mine).filter((j) => (!f.designer || (norm(j.assignee) || '-') === f.designer)
    && (!f.requester || (norm(j.createdBy) || '-') === f.requester)
    && (!f.site || (j.siteId || '-') === f.site)
    && (!f.month || monthKeyOf(j.createdAt) === f.month)
    && (!f.waitFor || (j.status === 'verification' && (jobReviewer(j) || '-') === f.waitFor))
    && (!term || `${j.number} ${j.title} ${j.leadName ?? ''} ${nameOf(j.assignee)} ${nameOf(j.createdBy)}`.toLowerCase().includes(term)))
}

/** The choices of one filter: each value once, with how many jobs carry it, by label. */
export function optionsOf<T>(rows: readonly T[], key: (r: T) => string, label: (r: T) => string): { value: string; label: string }[] {
  const m = new Map<string, { label: string; n: number }>()
  for (const r of rows) {
    const k = key(r)
    const c = m.get(k)
    if (c) c.n++
    else m.set(k, { label: label(r), n: 1 })
  }
  return [...m].map(([value, v]) => ({ value, label: `${v.label} (${v.n})` })).sort((a, b) => a.label.localeCompare(b.label))
}
export function monthOptionsOf(rows: readonly Pick<Job, 'createdAt'>[]): { value: string; label: string }[] {
  const m = new Map<string, number>()
  for (const j of rows) { const k = monthKeyOf(j.createdAt); if (k) m.set(k, (m.get(k) ?? 0) + 1) }
  return [...m].sort((a, b) => b[0].localeCompare(a[0])).map(([value, n]) => ({ value, label: `${monthLabel(value)} (${n})` }))
}

/** The totals line for the filters in force. */
export function boardTotals(jobs: readonly Job[], now: number, today: string) {
  return {
    open: jobs.filter((j) => !jobIsDone(j)).length,
    inProcess: jobs.filter((j) => j.status === 'in_process').length,
    changes: jobs.filter((j) => j.status === 'changes').length,
    inReview: jobs.filter((j) => j.status === 'verification').length,
    doneThisWeek: jobs.filter((j) => jobIsDone(j) && jobRecent(j, now)).length,
    overdue: jobs.filter((j) => jobOverdue(j, today)).length,
  }
}

/** One column's cards: the last step keeps its newest week (at most DONE_CAP) unless "Show older" is on; review oldest first. */
export function columnCards<T extends Job>(all: readonly T[], status: string, now: number, older: boolean): { cards: T[]; hidden: number } {
  const last = status === 'approved' || status === 'shipped'
  const sorted = last ? [...all].sort((a, b) => jobMovedAt(b) - jobMovedAt(a))
    : status === 'verification' ? [...all].sort((a, b) => jobMovedAt(a) - jobMovedAt(b)) : [...all]
  const cards = last && !older ? sorted.filter((j) => jobRecent(j, now)).slice(0, DONE_CAP) : sorted
  return { cards, hidden: all.length - cards.length }
}

/**
 * "Assign to" on a job: the designers first (on Design and Estimation jobs,
 * where they do the work), then everyone else, each part by name. Whoever has
 * the job now stays in the list even if they left the team.
 */
export function assignOptions<M extends { email: string; name: string }>(members: readonly M[], designers: readonly string[], track: JobTrack): { designers: M[]; others: M[] } {
  const d = new Set(designers.map(norm))
  const byName = (a: M, b: M) => a.name.localeCompare(b.name)
  if (track === 'production') return { designers: [], others: [...members].sort(byName) }
  return {
    designers: members.filter((m) => d.has(norm(m.email))).sort(byName),
    others: members.filter((m) => !d.has(norm(m.email))).sort(byName),
  }
}
