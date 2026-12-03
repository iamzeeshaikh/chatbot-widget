'use client'

// ZeeDesk: Jobs. The work handed to whoever estimates, designs and gets an
// order produced, on three boards: Design, Estimation and Production. Each
// board is one column per step, left to right in the order the work moves.
//
//   GET  /api/jobs     every job this member may see, and who a job can go to
//   POST /api/jobs     a new job (from here, or from a lead's record)
//
// A card is a link to the job (#job/<id>, app/zd/jobhash.ts). The server keeps
// one job list per workspace and checks the lead of a new job against this
// member's own sites; nothing here filters by workspace.
//
// Also exported for JobDetail and LeadJobs: the "New job" form and the few
// pieces the three share, so a job reads the same wherever it is shown.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Plus, RefreshCw } from 'lucide-react'
import { formatShortDate, pktDayKey, timeAgo } from '@/lib/datetime'
import {
  JOB_STATUS_LABEL, JOB_TRACKS, JOB_TRACK_LABEL, JOB_TYPES, JOB_TYPE_LABEL,
  jobDesigners, statusesOf, trackForType,
  type Job, type JobStatus, type JobTrack, type JobType,
} from '@/lib/jobs'
import { jobHref } from '../jobhash'
import {
  Chip, Drawer, Empty, Notice, PageHead, postJson, short,
  BTN_PLAIN, BTN_PRIMARY, INPUT, LABEL, TEXTAREA,
  type ZdScreenProps,
} from '../ui'

export interface JobMember { email: string; name: string }
type Status = 'loading' | 'ok' | 'error' | 'unavailable'

// The rule along the top of each column and the dot beside a status, from the
// ZeeDesk palette.
export const STATUS_RULE: Record<JobStatus, string> = {
  pending: '#87929d', in_process: '#1f73b7', verification: '#ad5918', approved: '#038153',
  stock: '#68737d', printing: '#1f73b7', lamination: '#337fbd', die_cutting: '#6a27b8', packing: '#ad5918', shipped: '#038153',
}
const TYPE_TONE: Record<JobType, 'grey' | 'blue' | 'green' | 'amber'> = {
  estimate: 'amber', design_2d3d: 'blue', print_ready: 'blue', dieline: 'grey', china_template: 'grey', production: 'green', other: 'grey',
}
export function TypeChip({ type }: { type: JobType }) {
  return <Chip tone={TYPE_TONE[type] ?? 'grey'}>{JOB_TYPE_LABEL[type] ?? 'Other'}</Chip>
}

/** The name people know a member by; an address that is no longer on the team
 *  is shown by its mailbox name. */
export function memberName(members: JobMember[], email: string | null | undefined): string {
  const e = String(email ?? '').toLowerCase()
  if (!e) return 'Unassigned'
  return members.find((m) => m.email === e)?.name || short(e) || 'Unassigned'
}

/** A sentence from the server, unless it names the other desk. */
export function serverSaid(text: unknown, fallback: string): string {
  const t = typeof text === 'string' ? text.trim() : ''
  return t && !/zee[\s._-]?ops/i.test(t) ? t : fallback
}

// The board a person was on, kept for this tab, so Back from a job returns to it.
const BOARD_KEY = 'zd-jobs-board'
const isTrack = (v: unknown): v is JobTrack => typeof v === 'string' && (JOB_TRACKS as readonly string[]).includes(v)
function readBoard(): JobTrack {
  try { const v = window.sessionStorage.getItem(BOARD_KEY); return isTrack(v) ? v : 'design' } catch { return 'design' }
}
export function rememberBoard(track: JobTrack) {
  try { window.sessionStorage.setItem(BOARD_KEY, track) } catch { /* storage unavailable */ }
}

const done = (j: Job) => j.status === 'shipped' || j.status === 'approved'

export default function Jobs({ me }: ZdScreenProps) {
  const [jobs, setJobs] = useState<Job[]>([])
  const [members, setMembers] = useState<JobMember[]>([])
  const [mine, setMine] = useState(false)
  const [status, setStatus] = useState<Status>('loading')
  const [error, setError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [adding, setAdding] = useState(false)
  const [board, setBoardState] = useState<JobTrack>(readBoard)
  const [today] = useState(() => pktDayKey(new Date()))
  const seq = useRef(0)
  const myEmail = me.email.toLowerCase()

  const load = useCallback(async () => {
    const turn = ++seq.current
    const res = await fetch('/api/jobs').catch(() => null)
    if (turn !== seq.current) return
    if (!res) { setError('Could not reach the server. Check your connection and try again.'); setStatus('error'); return }
    if (res.status === 401) { window.location.href = '/login'; return }
    if (res.status === 403) { setStatus('unavailable'); return }
    const body = await res.json().catch(() => null)
    if (turn !== seq.current) return
    if (!res.ok || !body) { setError('The jobs could not be loaded. Try again in a moment.'); setStatus('error'); return }
    setJobs(Array.isArray(body.jobs) ? body.jobs as Job[] : [])
    setMembers(Array.isArray(body.members) ? body.members as JobMember[] : [])
    setStatus('ok'); setError('')
  }, [])

  useEffect(() => {
    const t = window.setTimeout(() => { void load() }, 0)
    return () => window.clearTimeout(t)
  }, [load])

  const refresh = async () => { setRefreshing(true); await load(); setRefreshing(false) }
  const setBoard = (t: JobTrack) => { setBoardState(t); rememberBoard(t) }

  const shown = useMemo(
    () => jobs.filter((j) => j.track === board && (!mine || j.assignee === myEmail || (j.createdBy || '').toLowerCase() === myEmail)),
    [jobs, board, mine, myEmail],
  )
  const openCount = (t: JobTrack) => jobs.filter((j) => j.track === t && !done(j)).length
  const columns = statusesOf(board)
  const loading = status === 'loading'
  const off = status === 'unavailable'

  return (
    <main className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-white text-[13px] text-[#2f3941]">
      <PageHead title="Jobs" sub="Estimates, designs and production, from the request to shipped" actions={!off && (
        <>
          <label className="inline-flex items-center gap-1.5 text-[13px] text-[#49545c] cursor-pointer">
            <input type="checkbox" className="accent-[#1f73b7]" checked={mine} onChange={(e) => setMine(e.target.checked)} />Mine only
          </label>
          <button type="button" className={BTN_PLAIN} onClick={() => void refresh()} disabled={refreshing || loading}>
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />{refreshing ? 'Refreshing…' : 'Refresh'}
          </button>
          <button type="button" className={BTN_PRIMARY} onClick={() => setAdding(true)} disabled={status !== 'ok'}><Plus size={14} aria-hidden />New job</button>
        </>
      )} />

      {off ? (
        <div className="px-6 pb-10"><Empty text="Jobs are not available for this workspace." /></div>
      ) : status === 'error' ? (
        <div className="px-6 pb-10">
          <div className="rounded-lg border border-[#d8dcde] bg-[#f8f9f9] px-5 py-8 text-center" role="alert">
            <p className="text-[13px] text-[#68737d] mb-3">{error || 'The jobs could not be loaded.'}</p>
            <button type="button" className={BTN_PLAIN} onClick={() => { setStatus('loading'); void load() }}><RefreshCw size={14} aria-hidden />Try again</button>
          </div>
        </div>
      ) : (
        <>
          <div className="shrink-0 px-6">
            <div role="tablist" aria-label="Board" className="flex flex-wrap gap-x-1 border-b border-[#d8dcde]">
              {JOB_TRACKS.map((t) => {
                const on = t === board
                return (
                  <button key={t} type="button" role="tab" aria-selected={on} onClick={() => setBoard(t)}
                    className={`-mb-px h-9 px-3 border-b-2 text-[13px] font-medium inline-flex items-center gap-1.5 rounded-t outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40 ${on ? 'border-[#1f73b7] text-[#144a75]' : 'border-transparent text-[#49545c] hover:text-[#2f3941] hover:border-[#c2c8cc]'}`}>
                    {JOB_TRACK_LABEL[t]}
                    {!loading && <span className="tabular-nums text-[12px] text-[#68737d]" title="Jobs still open on this board">{openCount(t)}</span>}
                  </button>
                )
              })}
            </div>
            {status === 'ok' && jobs.length === 0 && (
              <p className="mt-3 text-[13px] text-[#68737d]">No jobs yet. Use New job to ask for an estimate, a design or a production run. A job can also be started from a lead&apos;s record.</p>
            )}
            {status === 'ok' && jobs.length > 0 && mine && shown.length === 0 && (
              <p className="mt-3 text-[13px] text-[#68737d]">None of the jobs on this board are yours. Untick Mine only to see them all.</p>
            )}
          </div>

          <div className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden px-6 pt-3 pb-4">
            <div className="h-full flex gap-3">
              {columns.map((st) => {
                const col = shown.filter((j) => j.status === st)
                const label = JOB_STATUS_LABEL[st]
                return (
                  <section key={st} aria-label={`${label}, ${col.length} ${col.length === 1 ? 'job' : 'jobs'}`}
                    className="w-[272px] shrink-0 flex flex-col min-h-0 rounded-md border border-[#d8dcde] bg-white">
                    <div className="h-[3px] rounded-t-md" style={{ backgroundColor: STATUS_RULE[st] }} aria-hidden />
                    <header className="shrink-0 px-3 py-2 border-b border-[#e9ebed] flex items-center gap-2 min-w-0">
                      <h2 className="text-[13px] font-semibold truncate">{label}</h2>
                      {!loading && <span className="rounded-full bg-[#e9ebed] px-1.5 text-[11px] font-semibold tabular-nums text-[#49545c]">{col.length}</span>}
                    </header>
                    <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-2 space-y-2 [scrollbar-width:thin]">
                      {loading ? (
                        <div aria-busy="true" aria-label={`Loading ${label}`} className="space-y-2">
                          {[0, 1].map((i) => <div key={i} className="h-[76px] rounded-md bg-[#e9ebed] animate-pulse" />)}
                        </div>
                      ) : col.length === 0 ? (
                        <div className="min-h-[96px] rounded-md border border-dashed border-[#d8dcde] flex items-center justify-center px-3 text-center text-[12px] text-[#87929d]">Nothing here</div>
                      ) : col.map((j) => <JobCard key={j.id} job={j} members={members} today={today} />)}
                    </div>
                  </section>
                )
              })}
            </div>
          </div>
        </>
      )}

      {adding && (
        <NewJobDrawer workspace={me.workspace} members={members} board={board} onClose={() => setAdding(false)}
          onCreated={(j) => { setAdding(false); rememberBoard(j.track); window.location.hash = jobHref(j.id) }} />
      )}
    </main>
  )
}

function JobCard({ job: j, members, today }: { job: Job; members: JobMember[]; today: string }) {
  const late = !!j.dueAt && j.dueAt < today && !done(j)
  return (
    <a href={jobHref(j.id)} title="Open this job"
      className="block rounded-md border border-[#d8dcde] bg-white px-2.5 py-2 hover:border-[#87929d] hover:shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40">
      <span className="flex items-center gap-1.5">
        <span className="text-[12px] font-semibold tabular-nums text-[#68737d]">{j.number}</span>
        <TypeChip type={j.type} />
      </span>
      <span className="mt-1 block text-[13px] font-semibold leading-snug text-[#1f73b7] break-words line-clamp-2">{j.title}</span>
      {j.leadName && <span className="mt-0.5 block truncate text-[12px] text-[#49545c]">{j.leadName}</span>}
      {/* Whose request it is, when it is not the person doing the work. */}
      {j.createdBy && j.createdBy !== j.assignee && <span className="mt-1 block truncate text-[12px] text-[#49545c]">From {memberName(members, j.createdBy)}</span>}
      {j.dueAt && <span className={`mt-1 block text-[12px] ${late ? 'font-medium text-[#cc3340]' : 'text-[#49545c]'}`}>Needed by {formatShortDate(j.dueAt)}{late ? ', overdue' : ''}</span>}
      <span className="mt-2 flex items-center gap-1.5 min-w-0 text-[12px]">
        <span className={`truncate ${j.assignee ? 'text-[#49545c]' : 'text-[#87929d]'}`} title="Assigned to">{j.assignee ? memberName(members, j.assignee) : 'Unassigned'}</span>
        <span className="ml-auto shrink-0 text-[11px] tabular-nums text-[#87929d]" title="In this step since">{timeAgo(j.statusAt || j.updatedAt)}</span>
      </span>
    </a>
  )
}

/** The "New job" form. With `lead`, the job is tied to that lead: the server
 *  checks the lead is one this member may open before it saves anything. */
export function NewJobDrawer({ workspace, members, board, lead, onClose, onCreated }: {
  workspace: string
  members: JobMember[]
  board?: JobTrack
  lead?: { id: string; name?: string }
  onClose: () => void
  onCreated: (job: Job) => void
}) {
  // A workspace with a designer listed starts on them; one without starts
  // unassigned and the person picks anybody on their own team.
  const designers = jobDesigners(workspace)
  const [title, setTitle] = useState('')
  const [type, setType] = useState<JobType>(board === 'production' ? 'production' : board === 'estimate' ? 'estimate' : 'design_2d3d')
  const [assignee, setAssignee] = useState(() => members.find((m) => designers.includes(m.email))?.email ?? '')
  const [dueAt, setDueAt] = useState('')
  const [requirements, setRequirements] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function create(e: React.FormEvent) {
    e.preventDefault()
    if (busy) return
    if (!title.trim()) { setError('Say what is needed first.'); return }
    setBusy(true); setError('')
    const res = await fetch('/api/jobs', postJson({ title: title.trim(), type, track: trackForType(type), assignee, dueAt, requirements, leadId: lead?.id ?? '' })).catch(() => null)
    const body = res ? await res.json().catch(() => null) : null
    setBusy(false)
    if (!res) { setError('Could not reach the server. Check your connection and try again.'); return }
    if (res.status === 401) { setError('Your session has ended. Sign in again to continue.'); return }
    if (!res.ok || !body?.job) { setError(serverSaid(body?.error, 'The job could not be created. Try again.')); return }
    onCreated(body.job as Job)
  }

  return (
    <Drawer title="New job" onClose={onClose} width={480} footer={
      <>
        <button type="button" className={BTN_PLAIN} onClick={onClose} disabled={busy}>Cancel</button>
        <button type="submit" form="zd-job-new" className={BTN_PRIMARY} disabled={busy || !title.trim()}>
          {busy && <Loader2 size={14} className="animate-spin" aria-hidden />}{busy ? 'Creating…' : 'Create job'}
        </button>
      </>
    }>
      <form id="zd-job-new" onSubmit={create} className="space-y-4" noValidate>
        {lead && (
          <p className="rounded-md border border-[#e9ebed] bg-[#f8f9f9] px-3 py-2 text-[13px] text-[#49545c]">
            For the lead <span className="font-medium text-[#2f3941]">{lead.name || 'on this record'}</span>. The job shows on the lead&apos;s record and carries what the customer sent.
          </p>
        )}
        <div>
          <label htmlFor="zd-job-title" className={LABEL}>What is needed</label>
          <input id="zd-job-title" className={INPUT} value={title} maxLength={160} autoFocus disabled={busy}
            placeholder="For example: estimate for 500 tuck end boxes" onChange={(e) => { setTitle(e.target.value); setError('') }} />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="zd-job-type" className={LABEL}>Type</label>
            <select id="zd-job-type" className={INPUT} value={type} disabled={busy} onChange={(e) => setType(e.target.value as JobType)}>
              {JOB_TYPES.map((t) => <option key={t} value={t}>{JOB_TYPE_LABEL[t]}</option>)}
            </select>
            <p className="mt-1 text-[12px] text-[#68737d]">Goes on the {JOB_TRACK_LABEL[trackForType(type)]} board.</p>
          </div>
          <div>
            <label htmlFor="zd-job-assignee" className={LABEL}>Assign to</label>
            <select id="zd-job-assignee" className={INPUT} value={assignee} disabled={busy} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Unassigned</option>
              {members.map((m) => <option key={m.email} value={m.email}>{m.name}{designers.includes(m.email) ? ' (designer / estimator)' : ''}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="zd-job-due" className={LABEL}>Needed by</label>
            <input id="zd-job-due" type="date" className={INPUT} value={dueAt} disabled={busy} onChange={(e) => setDueAt(e.target.value)} />
          </div>
        </div>
        <div>
          <label htmlFor="zd-job-req" className={LABEL}>Requirements</label>
          <textarea id="zd-job-req" className={TEXTAREA} rows={7} value={requirements} maxLength={4000} disabled={busy}
            placeholder="Size, style, material, printing, quantity, links to artwork" onChange={(e) => setRequirements(e.target.value)} />
        </div>
        <Notice text={error} bad />
      </form>
    </Drawer>
  )
}
