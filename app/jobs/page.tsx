'use client'

// /jobs — every estimate, design and production job, by status.
//
// A board on wide screens (one column per status, left to right in the order
// work moves) and one list per status on a phone. "New job" opens the form in
// place; /jobs?new=1&lead=<id> opens it already tied to a lead, which is how
// the record page's "New job" button arrives here.
//
// Dec 2026 (lib/jobboard.ts): whose turn each design is and for how long,
// needed-by with overdue, designer / asked by / website / month filters, a
// totals line ("Waiting on" filters to one reviewer) and an Approved / Shipped
// column that shows its newest week, the rest one press away. A designer's
// account opens on its own jobs (?who=all shows everyone's).

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ArrowLeft, Plus, X } from 'lucide-react'
import GlobalSearch from '@/app/components/GlobalSearch'
import NotifyBell from '@/app/components/NotifyBell'
import PushButton from './PushButton'
import { timeAgo } from '@/lib/datetime'
import { pktDayKey } from '@/lib/datetime'
import {
  JOB_STATUS_DOT, JOB_TYPES, JOB_TYPE_LABEL, JOB_TYPE_STYLE, JOB_DESIGNERS,
  JOB_TRACKS, JOB_TRACK_LABEL, statusesOf, statusLabel, trackForType, type JobTrack,
  type Job, type JobType,
} from '@/lib/jobs'
import {
  assignOptions, boardTotals, columnCards, filterJobs, jobOverdue, jobReviewer, jobWaitHours, monthOptionsOf, onBoardOf,
  optionsOf, reviewQueue, shortDayLabel, siteLabel, waitWords, DONE_CAP,
} from '@/lib/jobboard'
import { cleanFolder, MAX_FOLDER_CHARS } from '@/lib/designflow'
import RequestFiles, { useRequestFiles } from '@/app/components/jobs/RequestFiles'
import { ZEEOPS_SKIN } from '@/app/components/jobs/skin'

type Member = { email: string; name: string }
const input = 'w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500'
const label = 'block text-[11px] font-semibold uppercase tracking-wide text-gray-500 mb-1'

// useSearchParams needs a Suspense boundary for the static build.
export default function JobsPageRoute() {
  return <Suspense fallback={<main className="min-h-screen bg-gray-50 p-6 text-sm text-gray-500">Loading…</main>}><JobsPage /></Suspense>
}

function JobsPage() {
  const search = useSearchParams()
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [members, setMembers] = useState<Member[]>([])
  const [error, setError] = useState('')
  const [open, setOpen] = useState(search.get('new') === '1')
  // ?who=mine|all. A designer's account opens on its own jobs unless the address says otherwise.
  const [mine, setMine] = useState(search.get('who') === 'mine')
  const [designer, setDesigner] = useState('')
  const [requester, setRequester] = useState('')
  const [site, setSite] = useState('')
  const [month, setMonth] = useState('')
  const [q, setQ] = useState('')
  // Set from the totals line: only the jobs waiting on this person's review ('-' = the lead's owner).
  const [waitFor, setWaitFor] = useState('')
  const [older, setOlder] = useState(false)
  const [now] = useState(() => Date.now())
  const [me, setMe] = useState('')
  // The designer/estimator's account only has Jobs (lib/jobsonly.ts): no way
  // back to a dashboard it cannot open, and no lead search it cannot use.
  const [jobsOnly, setJobsOnly] = useState(false)

  const load = useCallback(() => {
    fetch('/api/jobs').then(async (r) => {
      const j = await r.json()
      if (!r.ok) { setError(r.status === 403 ? 'Jobs are not available for this workspace.' : (j.error ?? 'Could not load jobs.')); setJobs([]); return }
      setJobs(j.jobs); setMembers(j.members); setMe(j.me); setJobsOnly(!!j.jobsOnly)
      const who = new URLSearchParams(window.location.search).get('who')
      if (!who && (j.jobsOnly || Object.values(JOB_DESIGNERS).flat().includes(String(j.me).toLowerCase()))) setMine(true)
    }).catch(() => { setError('Could not load jobs.'); setJobs([]) })
  }, [])
  useEffect(() => { load() }, [load])

  const nameOf = useCallback((email: string) => members.find((m) => m.email === email)?.name ?? (email ? email.split('@')[0] : 'Unassigned'), [members])
  // Two boards — design work and production work move through different steps.
  const [track, setTrack] = useState<JobTrack>(((JOB_TRACKS as readonly string[]).includes(search.get('track') ?? '') ? search.get('track') : 'design') as JobTrack)
  const pickMine = (v: boolean) => { setMine(v); const u = new URL(window.location.href); u.searchParams.set('who', v ? 'mine' : 'all'); window.history.replaceState(null, '', u) }
  // The board's jobs for Everyone / Mine: what the filter lists are made from.
  const onBoard = useMemo(() => onBoardOf(jobs ?? [], track, mine ? me : ''), [jobs, mine, me, track])
  const filtered = useMemo(() => filterJobs(jobs ?? [], { track, mine: mine ? me : '', designer, requester, site, month, term: q }, nameOf), [jobs, track, mine, me, designer, requester, site, month, q, nameOf])
  const shown = useMemo(() => filterJobs(filtered, { track, waitFor }), [filtered, track, waitFor])
  const countOf = (t: JobTrack) => (jobs ?? []).filter((j) => j.track === t && j.status !== 'shipped' && j.status !== 'approved').length
  const columns = statusesOf(track)
  const designerOpts = useMemo(() => optionsOf(onBoard, (j) => j.assignee || '-', (j) => (j.assignee ? nameOf(j.assignee) : 'Nobody assigned')), [onBoard, nameOf])
  const requesterOpts = useMemo(() => optionsOf(onBoard, (j) => (j.createdBy || '-').toLowerCase(), (j) => (j.createdBy ? nameOf(j.createdBy) : 'Not recorded')), [onBoard, nameOf])
  const siteOpts = useMemo(() => optionsOf(onBoard, (j) => j.siteId || '-', (j) => (j.siteId ? siteLabel(j.siteId) : 'Not from a lead')), [onBoard])
  const monthOpts = useMemo(() => monthOptionsOf(onBoard), [onBoard])
  const anyFilter = !!(q.trim() || mine || designer || requester || site || month || waitFor)
  const today = pktDayKey(new Date(now))
  const totals = boardTotals(filtered, now, today)
  const reviewers = useMemo(() => reviewQueue(filtered, now), [filtered, now])
  const doneWord = track === 'production' ? 'Shipped' : 'Approved'
  const clearFilters = () => { setDesigner(''); setRequester(''); setSite(''); setMonth(''); setWaitFor(''); setQ('') }

  return (
    <main className="min-h-screen bg-gray-50">
      <header className="sticky top-0 z-20 bg-white/95 backdrop-blur border-b border-gray-200">
        <div className="max-w-[1500px] mx-auto px-3 sm:px-5 py-2.5 flex items-center gap-3 flex-wrap">
          {!jobsOnly && (
            <Link href="/" title="Back to the dashboard" aria-label="Back to the dashboard"
              className="shrink-0 p-1.5 rounded-lg text-gray-500 hover:text-gray-900 hover:bg-gray-100"><ArrowLeft size={16} aria-hidden /></Link>
          )}
          <div className="min-w-0">
            <h1 className="text-lg font-bold text-gray-900 leading-tight">Jobs</h1>
            <p className="text-[11px] text-gray-500 leading-tight">Estimates, designs and production — from request to shipped</p>
          </div>
          <span className="ml-auto flex items-center gap-2">
            <NotifyBell />
            {!jobsOnly && <GlobalSearch />}
            <PushButton />
            {jobsOnly && (
              <button type="button" className="text-xs text-gray-500 hover:text-gray-800"
                onClick={async () => { await fetch('/api/auth/logout', { method: 'POST' }).catch(() => {}); window.location.href = '/login' }}>
                Sign out
              </button>
            )}
            <label className="inline-flex items-center gap-1.5 text-xs text-gray-600">
              <input type="checkbox" checked={mine} onChange={(e) => pickMine(e.target.checked)} /> Mine only
            </label>
            <button type="button" onClick={() => setOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700">
              <Plus size={14} aria-hidden /> New job
            </button>
          </span>
        </div>
      </header>

      {error && <p className="max-w-[1500px] mx-auto px-5 pt-4 text-sm text-red-700">{error}</p>}

      <div className="max-w-[1500px] mx-auto px-3 sm:px-5 pt-3 flex items-center gap-1.5" role="tablist" aria-label="Board">
        {JOB_TRACKS.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={track === t}
            onClick={() => { setTrack(t); clearFilters(); setOlder(false); const u = new URL(window.location.href); u.searchParams.set('track', t); window.history.replaceState(null, '', u) }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-semibold ${track === t ? 'bg-gray-900 text-white' : 'bg-white text-gray-700 border border-gray-200 hover:bg-gray-100'}`}>
            {JOB_TRACK_LABEL[t]}
            {jobs && <span className={`rounded-full px-1.5 text-[11px] tabular-nums ${track === t ? 'bg-white/20' : 'bg-gray-200 text-gray-600'}`}>{countOf(t)}</span>}
          </button>
        ))}
      </div>

      {/* Filters: who has it, who asked, which website, which month. */}
      <div className="max-w-[1500px] mx-auto px-3 sm:px-5 pt-3 flex flex-wrap items-center gap-2" aria-label="Filters">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search job, customer, person" aria-label="Search jobs"
          className="w-56 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-sm text-gray-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500" />
        <FilterSelect label={track === 'estimate' ? 'Estimator' : track === 'production' ? 'Assigned to' : 'Designer'} value={designer} onChange={setDesigner}
          all={track === 'estimate' ? 'All estimators' : track === 'production' ? 'Anyone' : 'All designers'} options={designerOpts} />
        <FilterSelect label="Asked by" value={requester} onChange={setRequester} all="Asked by anyone" options={requesterOpts} />
        <FilterSelect label="Website" value={site} onChange={setSite} all="All websites" options={siteOpts} />
        <FilterSelect label="Month asked" value={month} onChange={setMonth} all="All months" options={monthOpts} />
        {anyFilter && <button type="button" onClick={() => { clearFilters(); if (mine) pickMine(false) }} className="text-xs font-semibold text-blue-700 hover:underline">Clear filters</button>}
      </div>

      {/* The totals for the filters in force, and who the reviews wait on. */}
      {jobs !== null && onBoard.length > 0 && (
        <div className="max-w-[1500px] mx-auto px-3 sm:px-5 pt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-600 tabular-nums" aria-label="Totals for the filters in force">
          <span>Open <b className="text-gray-900">{totals.open}</b></span>
          {track !== 'production' && <span>{statusLabel('in_process', track)} <b className="text-gray-900">{totals.inProcess}</b></span>}
          {track === 'design' && totals.changes > 0 && <span className="text-red-700">Changes requested <b>{totals.changes}</b></span>}
          {track !== 'production' && <span className={totals.inReview ? 'text-amber-700' : ''}>{statusLabel('verification', track)} <b>{totals.inReview}</b></span>}
          <span className="text-emerald-700">{doneWord} this week <b>{totals.doneThisWeek}</b></span>
          {totals.overdue > 0 && <span className="text-red-700">Overdue <b>{totals.overdue}</b></span>}
          {reviewers.length > 0 && (
            <span className="inline-flex flex-wrap items-center gap-1.5">Waiting on:
              {reviewers.map((r) => (
                <button key={r.key} type="button" aria-pressed={waitFor === r.key}
                  title={`Show only the jobs waiting on ${r.key === '-' ? 'the lead’s owner' : nameOf(r.key)}; longest wait ${waitWords(r.hours)}`}
                  onClick={() => setWaitFor(waitFor === r.key ? '' : r.key)}
                  className={`rounded border px-1.5 py-0.5 ${waitFor === r.key ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-100'}`}>
                  {r.key === '-' ? 'Lead’s owner' : nameOf(r.key)} <b>{r.n}</b>
                </button>
              ))}
            </span>
          )}
        </div>
      )}

      {jobs !== null && onBoard.length > 0 && shown.length === 0 && (
        <p className="max-w-[1500px] mx-auto px-3 sm:px-5 pt-3 text-sm text-gray-500">No jobs match. Clear the filters{mine ? ' or untick Mine only' : ''}.</p>
      )}

      <div className={`max-w-[1500px] mx-auto px-3 sm:px-5 py-4 grid gap-3 ${columns.length > 5 ? 'lg:grid-cols-6' : columns.length > 4 ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
        {columns.map((st) => {
          const all = shown.filter((j) => j.status === st)
          // The last step grows for ever: its newest week on the board (at most DONE_CAP), the rest one press away.
          const last = st === 'approved' || st === 'shipped'
          const { cards: col, hidden } = columnCards(all, st, now, older)
          return (
            <section key={st} className="rounded-xl border border-gray-200 bg-gray-100/60 min-w-0">
              <header className="flex items-center gap-2 px-3 py-2">
                <span className="h-2 w-2 rounded-full" style={{ background: JOB_STATUS_DOT[st] }} aria-hidden />
                <h2 className="text-xs font-bold text-gray-700">{statusLabel(st, track)}</h2>
                {last && <span className="text-[10px] text-gray-500">{older ? 'all' : hidden && col.length === DONE_CAP ? `newest ${DONE_CAP}` : 'last 7 days'}</span>}
                <span className="ml-auto text-[11px] font-semibold tabular-nums text-gray-500">{jobs ? (hidden ? `${col.length} of ${all.length}` : all.length) : ''}</span>
              </header>
              <div className="space-y-2 px-2 pb-2">
                {jobs === null && st === columns[0] && <p className="px-1 text-xs text-gray-400">Loading…</p>}
                {col.map((j) => (
                  <a key={j.id} href={`/jobs/${encodeURIComponent(j.id)}`}
                    className="block rounded-lg border border-gray-200 bg-white p-2.5 hover:border-gray-300 hover:shadow-sm">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-bold tabular-nums text-gray-500">{j.number}</span>
                      <span className={`rounded-full border px-1.5 text-[10px] font-semibold ${JOB_TYPE_STYLE[j.type]}`}>{JOB_TYPE_LABEL[j.type]}</span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-gray-900 line-clamp-2">{j.title}</p>
                    {j.leadName && <p className="mt-0.5 truncate text-[11px] text-gray-500">{j.leadName}</p>}
                    {j.siteId && <p className="truncate text-[11px] text-gray-400">{siteLabel(j.siteId)}</p>}
                    {/* Whose turn it is and for how long. */}
                    {j.status === 'verification' && (
                      <p className={`mt-1 truncate text-[11px] font-semibold ${jobWaitHours(j, now) >= 72 ? 'text-red-700' : 'text-amber-700'}`}>
                        Waiting for {jobReviewer(j) ? nameOf(jobReviewer(j)) : 'the lead’s owner'}, {waitWords(jobWaitHours(j, now))}
                      </p>
                    )}
                    {j.status === 'changes' && <p className="mt-1 truncate text-[11px] font-semibold text-red-700">Back with {nameOf(j.assignee)}, {waitWords(jobWaitHours(j, now))}</p>}
                    {j.dueAt && (
                      <p className={`mt-1 text-[11px] tabular-nums ${jobOverdue(j, today) ? 'font-semibold text-red-700' : 'text-gray-600'}`}>
                        Needed by {shortDayLabel(j.dueAt)}{jobOverdue(j, today) && ' · overdue'}
                      </p>
                    )}
                    {/* Whose job it is: the designer works from files on the
                        server and could not tell Samir's mockup from Steve's
                        (owner's video, 27 Oct 2026). */}
                    {j.createdBy && j.createdBy !== j.assignee && (
                      <p className="mt-1 inline-flex max-w-full items-center rounded-full border border-blue-300 bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-700">
                        <span className="truncate">From {nameOf(j.createdBy)}</span>
                      </p>
                    )}
                    <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-gray-500">
                      <span className="truncate" title="Assigned to">→ {nameOf(j.assignee)}</span>
                      <span className="ml-auto shrink-0">{timeAgo(j.statusAt || j.updatedAt)}</span>
                    </div>
                  </a>
                ))}
                {jobs !== null && col.length === 0 && <p className="px-1 py-2 text-[11px] text-gray-400">{hidden ? `Nothing ${st === 'shipped' ? 'shipped' : 'approved'} in the last 7 days` : 'Nothing here'}</p>}
                {last && (hidden > 0 || older) && all.length > 0 && (
                  <button type="button" aria-expanded={older} onClick={() => setOlder(!older)}
                    className="w-full rounded-lg border border-dashed border-gray-300 px-2 py-1.5 text-xs text-gray-600 hover:bg-white">{older ? 'Show the newest only' : `Show older (${hidden})`}</button>
                )}
              </div>
            </section>
          )
        })}
      </div>

      {/* Mounted once the member list is in, so the designer default lands. */}
      {open && jobs !== null && <NewJob members={members} track={track} leadId={search.get('lead') ?? ''} onClose={() => setOpen(false)}
        onCreated={(j) => { window.location.href = `/jobs/${encodeURIComponent(j.id)}` }} />}
    </main>
  )
}

function FilterSelect({ label, value, onChange, all, options }: { label: string; value: string; onChange: (v: string) => void; all: string; options: { value: string; label: string }[] }) {
  if (!options.length && !value) return null
  return (
    <label className="inline-flex items-center gap-1 text-xs text-gray-600">
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} title={label}
        className={`rounded-lg border px-2 py-1.5 text-xs ${value ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 bg-white text-gray-700'}`}>
        <option value="">{all}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  )
}

function NewJob({ members, track, leadId, onClose, onCreated }: { members: Member[]; track: JobTrack; leadId: string; onClose: () => void; onCreated: (j: Job) => void }) {
  const [title, setTitle] = useState('')
  // A production order goes straight onto the Production board (a reorder of
  // an approved design); everything else starts as design work.
  const [type, setType] = useState<JobType>(track === 'production' ? 'production' : track === 'estimate' ? 'estimate' : 'design_2d3d')
  // The designer/estimator by default — that is who almost every job is for.
  const designers = Object.values(JOB_DESIGNERS).flat()
  const [assignee, setAssignee] = useState(() => members.find((m) => designers.includes(m.email))?.email ?? '')
  const [dueAt, setDueAt] = useState('')
  const [requirements, setRequirements] = useState('')
  const [folder, setFolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // A design request from a lead carries the customer's files and the server folder (lib/designflow.ts).
  const design = trackForType(type) === 'design'
  const files = useRequestFiles(leadId)
  const opts = assignOptions(members, designers, trackForType(type))

  async function create(e: React.FormEvent) {
    e.preventDefault()
    if (files.uploading) { setErr('Wait for the files to finish uploading.'); return }
    setBusy(true); setErr('')
    const r = await fetch('/api/jobs', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title, type, track: trackForType(type), assignee, dueAt, requirements, leadId,
        ...(design ? { folder: cleanFolder(folder), ...(leadId ? { attachments: files.ready } : {}) } : {}) }) })
    const j = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok) { setErr(j.error ?? 'Could not create the job.'); return }
    files.markSent()
    onCreated(j.job)
  }

  return (
    <div className="fixed inset-0 z-30 flex items-start justify-center bg-gray-900/40 p-3 sm:p-8" role="dialog" aria-modal="true" aria-label="New job">
      <form onSubmit={create} className="w-full max-w-lg rounded-xl border border-gray-200 bg-white p-5 shadow-xl space-y-3">
        <div className="flex items-center">
          <h2 className="text-base font-bold text-gray-900">New job</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="ml-auto rounded-lg p-1 text-gray-500 hover:bg-gray-100"><X size={16} aria-hidden /></button>
        </div>
        {leadId && <p className="rounded-lg bg-blue-100 px-2.5 py-1.5 text-xs text-blue-700">Tied to lead <a className="underline" href={`/leads/${encodeURIComponent(leadId)}`}>{leadId}</a></p>}
        <div>
          <label className={label} htmlFor="job-title">What is needed</label>
          <input id="job-title" required autoFocus className={input} value={title} onChange={(e) => setTitle(e.target.value)}
            placeholder="e.g. Estimate for 500 lipstick boxes, tuck end" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className={label} htmlFor="job-type">Type</label>
            <select id="job-type" className={input} value={type} onChange={(e) => setType(e.target.value as JobType)}>
              {JOB_TYPES.map((t) => <option key={t} value={t}>{JOB_TYPE_LABEL[t]}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="job-assignee">Assign to</label>
            <select id="job-assignee" className={input} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
              <option value="">Unassigned</option>
              {opts.designers.length > 0 ? (
                <>
                  <optgroup label="Designers">{opts.designers.map((m) => <option key={m.email} value={m.email}>{m.name}</option>)}</optgroup>
                  <optgroup label="Everyone else">{opts.others.map((m) => <option key={m.email} value={m.email}>{m.name}</option>)}</optgroup>
                </>
              ) : opts.others.map((m) => <option key={m.email} value={m.email}>{m.name}</option>)}
            </select>
          </div>
          <div>
            <label className={label} htmlFor="job-due">Needed by</label>
            <input id="job-due" type="date" className={input} value={dueAt} onChange={(e) => setDueAt(e.target.value)} />
          </div>
        </div>
        <div>
          <label className={label} htmlFor="job-req">Requirements</label>
          <textarea id="job-req" className={input} rows={6} value={requirements} onChange={(e) => setRequirements(e.target.value)}
            placeholder={'Size, style, material, printing, quantity, links to artwork…'} />
        </div>
        {design && leadId && <RequestFiles state={files} skin={ZEEOPS_SKIN} disabled={busy} />}
        {design && (
          <div>
            <label className={label} htmlFor="job-folder">Server folder (optional)</label>
            <input id="job-folder" className={input} value={folder} maxLength={MAX_FOLDER_CHARS} autoComplete="off" spellCheck={false}
              onChange={(e) => setFolder(e.target.value)} placeholder="\\server\folder\…  or  Z:\Designs\…" />
            <p className="mt-1 text-[11px] text-gray-500">Where the customer&apos;s files are, or where the designer should save. Leave it empty and the designer makes one.</p>
          </div>
        )}
        {err && <p className="text-xs text-red-700">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-700 hover:bg-gray-100">Cancel</button>
          <button type="submit" disabled={busy || files.uploading} className="rounded-lg bg-blue-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">Create job</button>
        </div>
      </form>
    </div>
  )
}
