// Which jobs (lib/jobs.ts) a member may see, open and change.
//
// Until 14 Dec 2026 the only rule was site access (plus the own-leads-only
// narrowing), so any standard agent could read every job in the workspace —
// a colleague's lead brief, its invoice-filled production form, the job's
// vendor estimate — and edit or delete it. Now:
//   • admins, team leads and the jobs-only designer account: every job on
//     their sites (the designer does the work for everybody);
//   • an own-leads-only member: as before (jobVisibleTo in lib/ownleads.ts);
//   • any other member: a job they opened or that is assigned to them, and a
//     job on a lead they may see (their own, or the unowned pool) — the same
//     owner rule guardLeadAccess applies to the lead itself.

import type { Member } from './auth'
import { supabase, fetchAllPagesSerial } from './supabase'
import { ASSIGNMENT_ROLE, deriveAssignments } from './assignment'
import { isJobsOnly } from './jobsonly'
import { canSeeAllLeads, visibleToMember } from './teamlead'
import { jobVisibleTo, ownedSessionsIfLimited, isOwnLeadsOnly } from './ownleads'
import { defaultOwnerForSite } from './workspaces'

type JobLike = { leadId?: string; siteId?: string; createdBy?: string; assignee?: string }

const norm = (s: string | null | undefined) => String(s ?? '').trim().toLowerCase()

/** A predicate for this member over a set of jobs (owners read in one go). */
export async function jobFilterFor<J extends JobLike>(m: Member, jobs: J[]): Promise<(job: J) => boolean> {
  // The designer's jobs-only account first: if it also carries the own-leads
  // flag, the own-leads branch would hide every job from it.
  if (isJobsOnly(m.email)) return () => true
  if (isOwnLeadsOnly(m)) {
    const mine = await ownedSessionsIfLimited(m)
    const me = norm(m.email)
    // …and a job given to an own-leads member is theirs to see.
    return (j) => norm(j.assignee) === me || jobVisibleTo(m, j, mine)
  }
  if (await canSeeAllLeads(m)) return () => true
  const me = norm(m.email)
  const leadIds = [...new Set(jobs.map((j) => j.leadId).filter((x): x is string => !!x))]
  const rows: { session_id: string; role: string; message: string }[] = []
  for (let i = 0; i < leadIds.length; i += 150) {
    rows.push(...await fetchAllPagesSerial<{ session_id: string; role: string; message: string }>(() => supabase.from('chat_logs')
      .select('session_id, role, message').in('session_id', leadIds.slice(i, i + 150)).eq('role', ASSIGNMENT_ROLE)
      .order('created_at', { ascending: true }).order('id', { ascending: true }), 100000))
  }
  const owners = deriveAssignments(rows)
  return (j) => {
    if (norm(j.createdBy) === me || norm(j.assignee) === me) return true
    if (!j.leadId) return false
    return visibleToMember(owners[j.leadId] ?? defaultOwnerForSite(j.siteId ?? ''), m.email, false)
  }
}

/** One job: may this member open it? */
export async function mayOpenJob(m: Member, job: JobLike): Promise<boolean> {
  return (await jobFilterFor(m, [job]))(job)
}

/**
 * What a member who may not open a job is told: whose job it is, by name
 * (the person who has it and the person who asked), so they know who to ask.
 * Names of colleagues only: never anything about the customer.
 */
export function jobRefusal(job: JobLike, nameOf: (email: string) => string): string {
  const has = norm(job.assignee), asked = norm(job.createdBy)
  if (has && asked && has !== asked) return `This job is with ${nameOf(has)}, asked for by ${nameOf(asked)}. Ask them if you need it.`
  if (has || asked) return `This job belongs to ${nameOf(has || asked)}. Ask them if you need it.`
  return 'This job is on a lead that is not yours.'
}
