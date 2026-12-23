'use client'

// ZeeDesk: the Jobs section of a lead's record. What has been asked of the
// estimator, the designer or production for this customer, where each job
// stands, and a button to ask for more.
//
//   GET  /api/jobs?lead=<record id>   this lead's jobs, and who a job can go to
//   POST /api/jobs                    a new job tied to this lead (the "New job" form)
//
// Self-contained: give it the record id and the signed-in member. It shows
// nothing at all when the workspace does not carry Jobs.

import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { JOB_TRACK_LABEL, JOB_TYPE_LABEL, statusLabel, type Job } from '@/lib/jobs'
import { latestLink, openRejection } from '@/lib/designflow'
import { timeAgo } from '@/lib/datetime'
import { jobHref } from '../jobhash'
import { NewJobDrawer, STATUS_RULE, memberName, type JobMember } from './Jobs'
import { BTN_PLAIN, CARD, Notice, type Me } from '../ui'

const SECTION = 'text-[11px] font-semibold uppercase tracking-wide text-[#68737d]'

export default function LeadJobs({ leadId, me, leadName }: {
  /** The lead's record id: its session id, or `quote-<lead id>`. */
  leadId: string
  me: Me
  /** Shown on the "New job" form, so the person sees who the job is for. */
  leadName?: string
}) {
  const [jobs, setJobs] = useState<Job[] | null>(null)
  const [members, setMembers] = useState<JobMember[]>([])
  const [state, setState] = useState<'ok' | 'off' | 'failed'>('ok')
  const [adding, setAdding] = useState(false)
  const [made, setMade] = useState<Job | null>(null)
  const [turn, setTurn] = useState(0)

  useEffect(() => {
    let alive = true
    fetch(`/api/jobs?lead=${encodeURIComponent(leadId)}`).then(async (r) => {
      if (!alive) return
      if (r.status === 403) { setState('off'); return }
      const j = r.ok ? await r.json().catch(() => null) : null
      if (!alive) return
      if (!j) { setJobs([]); setState('failed'); return }
      setJobs(Array.isArray(j.jobs) ? j.jobs as Job[] : [])
      setMembers(Array.isArray(j.members) ? j.members as JobMember[] : [])
      setState('ok')
    }).catch(() => { if (alive) { setJobs([]); setState('failed') } })
    return () => { alive = false }
  }, [leadId, turn])

  if (state === 'off') return null

  return (
    <section aria-label="Jobs">
      <div className="flex items-center gap-2">
        <h2 className={SECTION}>Jobs{jobs && state === 'ok' ? <span className="tabular-nums font-normal"> ({jobs.length})</span> : null}</h2>
        <button type="button" onClick={() => { setMade(null); setAdding(true) }} disabled={jobs === null || state !== 'ok'} className={`${BTN_PLAIN} ml-auto`}><Plus size={14} aria-hidden />New job</button>
      </div>

      {jobs === null ? (
        <div className="mt-2 h-9 rounded-md bg-[#e9ebed] animate-pulse"><span className="sr-only" role="status">Loading jobs</span></div>
      ) : state === 'failed' ? (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Notice text="The jobs could not be loaded." bad />
          <button type="button" className={BTN_PLAIN} onClick={() => { setJobs(null); setTurn((n) => n + 1) }}>Try again</button>
        </div>
      ) : jobs.length === 0 ? (
        <p className="mt-2 text-[12px] text-[#68737d]">No estimate, design or production job has been asked for yet.</p>
      ) : (
        <ul className={`${CARD} mt-2 divide-y divide-[#e9ebed]`}>
          {jobs.map((j) => (
            <li key={j.id}>
              <a href={jobHref(j.id)} title="Open this job"
                className="block px-3 py-2 hover:bg-[#f8f9f9] outline-none focus-visible:ring-2 focus-visible:ring-[#1f73b7]/40">
                <span className="flex items-baseline gap-2">
                  <span className="min-w-0 truncate font-medium text-[#1f73b7]">{j.number} · {j.title}</span>
                  <span className="ml-auto shrink-0 inline-flex items-center gap-1.5 text-[12px] text-[#49545c]">
                    <span className="h-2 w-2 rounded-full" style={{ backgroundColor: STATUS_RULE[j.status] }} aria-hidden />{statusLabel(j.status, j.track)}
                  </span>
                </span>
                {openRejection(j) && <span className="block truncate text-[12px] text-[#cc3340]">Changes asked: {openRejection(j)?.note}</span>}
                {!openRejection(j) && latestLink(j) && <span className="block truncate text-[12px] text-[#49545c]">Design link: {latestLink(j)?.link}</span>}
                <span className="block truncate text-[11px] text-[#87929d]">
                  {[j.track === 'production' ? JOB_TRACK_LABEL.production : JOB_TYPE_LABEL[j.type], j.assignee ? memberName(members, j.assignee) : 'Unassigned', `in this step since ${timeAgo(j.statusAt || j.updatedAt)}`].join(' · ')}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}

      {made && (
        <p className="mt-2 text-[12px] text-[#038153]" role="status">
          Job {made.number} was created. <a href={jobHref(made.id)} className="font-medium underline">Open it</a>
        </p>
      )}

      {adding && (
        <NewJobDrawer workspace={me.workspace} members={members} lead={{ id: leadId, name: leadName }}
          onClose={() => setAdding(false)}
          onCreated={(j) => { setAdding(false); setMade(j); setTurn((n) => n + 1) }} />
      )}
    </section>
  )
}
