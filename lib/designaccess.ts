// Who may do which step of the design loop (lib/designflow.ts), and who each
// step alerts. Server only.
//
//   • Start / send the link: the job's assignee (the designer), or an admin. A
//     job with nobody on it may be taken by a designer account (JOB_DESIGNERS
//     or the jobs-only list); it then becomes theirs.
//   • Approve / ask for changes: whoever asked for the design (createdBy), the
//     lead's owner, a team lead, or an admin. Nobody but an admin reviews a
//     link they sent themselves, and a jobs-only account never reviews.
//
// Everyone here must first be allowed to open the job at all (mayOpenJob,
// checked by the route before this).

import type { Member } from './auth'
import { getAssignment } from './assignment'
import { canSeeAllLeads } from './teamlead'
import { defaultOwnerForSite, type Workspace } from './workspaces'
import { isJobsOnly } from './jobsonly'
import { sendPushToMember } from './push'
import { jobDesigners, jobUrl, type Job } from './jobs'
import { latestLink } from './designflow'

const norm = (s: string | null | undefined) => String(s ?? '').trim().toLowerCase()

/** A member who designs: the jobs-only accounts and the workspace's listed designers. */
export function isDesignerAccount(m: Pick<Member, 'email' | 'workspace'>): boolean {
  return isJobsOnly(m.email) || jobDesigners(m.workspace).map(norm).includes(norm(m.email))
}

/** The lead's current owner (or the site's default owner), lowercased, '' when nobody. */
export async function leadOwnerOf(job: Pick<Job, 'leadId' | 'siteId'>): Promise<string> {
  if (!job.leadId) return ''
  return norm((await getAssignment(job.leadId).catch(() => null)) ?? defaultOwnerForSite(job.siteId ?? '') ?? '')
}

export interface DesignPerms { submit: boolean; review: boolean; designer: boolean }

export async function designPermsFor(m: Member, job: Job): Promise<DesignPerms> {
  const me = norm(m.email)
  const admin = m.role === 'admin'
  const designer = isDesignerAccount(m)
  const submit = admin || (!!job.assignee && norm(job.assignee) === me) || (!job.assignee && designer)
  let review = false
  if (admin) review = true
  else if (!isJobsOnly(m.email)) {
    if (norm(job.createdBy) === me) review = true
    else if (await canSeeAllLeads(m)) review = true
    else review = !!job.leadId && (await leadOwnerOf(job)) === me
    // Nobody marks their own work.
    const last = latestLink(job)
    if (review && last && norm(last.by) === me) review = false
  }
  return { submit, review, designer }
}

/** Fire-and-forget alerts to these people (minus whoever acted), through the usual push. Never throws. */
export async function pushTo(ws: Workspace, emails: string[], actor: Member, job: Job, title: string, body: string): Promise<void> {
  const to = new Set(emails.map(norm).filter(Boolean))
  to.delete(norm(actor.email))
  await Promise.all([...to].map((email) => sendPushToMember(email, ws, {
    title, body, url: jobUrl(ws, job.id), tag: `job-${job.id}`,
  }).catch(() => 0)))
}

/** The people who review: the person who asked and the lead's owner. */
export async function reviewersOf(job: Job): Promise<string[]> {
  const owner = await leadOwnerOf(job)
  return [...new Set([norm(job.createdBy), owner].filter(Boolean))]
}
