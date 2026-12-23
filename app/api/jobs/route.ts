import { NextRequest, NextResponse } from 'next/server'
import { getMember, canAccessSite } from '@/lib/auth'
import { hasFeature } from '@/lib/workspaces'
import { isJobsOnly } from '@/lib/jobsonly'
import { jobFilterFor } from '@/lib/jobaccess'
import { resolveLeadSite, guardLeadAccess } from '@/lib/leadrecord'
import { listJobs, jobCount, writeJob, workspaceMembers, notifyJob } from '@/lib/jobstore'
import { withoutContacts } from '@/lib/productionform'
import { jobContactsHidden, jobWithoutContacts } from '@/lib/jobprivacy'
import { cleanJobInput, newJobId, statusesOf, trackForType, JOB_TYPE_LABEL, type Job } from '@/lib/jobs'
import { cleanFolder, cleanRequestFiles, designEvent } from '@/lib/designflow'
import { existingFiles } from '@/lib/jobfiles'

export const dynamic = 'force-dynamic'

// Jobs for the member's workspace (lib/jobs.ts). Gated on the 'jobs' feature
// in the route itself, not just the nav (CLAUDE.md §3).
async function member(req: NextRequest) {
  const m = await getMember(req)
  if (!m) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!hasFeature(m.workspace, 'jobs')) return { error: NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 }) }
  return { m }
}

export async function GET(req: NextRequest) {
  const c = await member(req)
  if ('error' in c) return c.error
  const lead = req.nextUrl.searchParams.get('lead')
  const [jobs, members] = await Promise.all([listJobs(c.m.workspace), workspaceMembers(c.m.workspace)])
  // A job tied to a lead on a site this member cannot see stays out of view.
  // …and so does a colleague's job (lib/jobaccess.ts).
  const inScope = jobs.filter((j) => !j.siteId || canAccessSite(c.m, j.siteId))
  const mayOpen = await jobFilterFor(c.m, inScope)
  const visible = inScope.filter(mayOpen)
  const jobsOnly = isJobsOnly(c.m.email)
  // A member who may not see customer contacts (lib/jobprivacy.ts; never true
  // for the Model Town workspace, whose answer is untouched).
  const hidden = jobContactsHidden(c.m)
  const list = (lead ? visible.filter((j) => j.leadId === lead) : visible)
    .map((j) => (jobsOnly && j.production ? { ...j, production: withoutContacts(j.production) } : j))
    .map((j) => (hidden ? jobWithoutContacts(j) : j))
  return NextResponse.json({ ok: true, me: c.m.email, jobsOnly, jobs: list, members, ...(hidden ? { contactsHidden: true } : {}) })
}

export async function POST(req: NextRequest) {
  const c = await member(req)
  if ('error' in c) return c.error
  const raw = await req.json().catch(() => ({})) as Record<string, unknown>
  const input = cleanJobInput(raw)
  if (!input.title) return NextResponse.json({ error: 'Give the job a title.' }, { status: 400 })

  let leadName = ''
  let siteId = ''
  if (input.leadId) {
    // The lead page's own rule (guardLeadAccess: site, own-leads-only, whose
    // lead it is), so a job cannot be opened on a colleague's lead to read its
    // name and files (14 Dec 2026). The jobs-only designer opens jobs for
    // whoever asks, so a lead on her sites stays open to her.
    const r = await resolveLeadSite(input.leadId)
    const ok = !!r && (isJobsOnly(c.m.email) ? canAccessSite(c.m, r.siteId) : (await guardLeadAccess(c.m, input.leadId)).ok)
    if (!r || !ok) return NextResponse.json({ error: 'That lead is not one you can open.' }, { status: 403 })
    siteId = r.siteId
    leadName = r.lead?.name || r.lead?.email || ''
  }
  const now = new Date().toISOString()
  const track = input.track ?? trackForType(input.type)
  // Design board (lib/designflow.ts): the customer's files the person asking
  // attached (only paths in this lead's own folder that really exist), the
  // server folder, and the first line of the job's history.
  const attachments = track === 'design' && input.leadId && siteId
    ? await existingFiles(cleanRequestFiles(raw.attachments, siteId, input.leadId)).catch(() => [])
    : []
  const folder = track === 'design' ? cleanFolder(raw.folder) : ''
  const job: Job = {
    id: newJobId(),
    number: `J-${String((await jobCount(c.m.workspace)) + 1).padStart(4, '0')}`,
    title: input.title,
    track: input.track ?? trackForType(input.type),
    type: input.type ?? (input.track === 'production' ? 'production' : 'other'),
    status: statusesOf(input.track ?? trackForType(input.type))[0],
    requirements: input.requirements ?? '', assignee: input.assignee ?? '',
    leadId: input.leadId ?? '', leadName, siteId, dueAt: input.dueAt ?? '',
    estimate: input.estimate ?? null,
    createdBy: c.m.email, createdAt: now, updatedBy: c.m.email, updatedAt: now, statusAt: now,
    ...(track === 'design' ? { designLog: [designEvent('requested', c.m.email, {}, now)] } : {}),
    ...(attachments.length ? { attachments } : {}),
    ...(folder ? { folder } : {}),
  }
  const err = await writeJob(c.m.workspace, job)
  if (err) return NextResponse.json({ error: 'The job did not save.' }, { status: 500 })
  await notifyJob(c.m.workspace, job, c.m, `New job ${job.number}: ${JOB_TYPE_LABEL[job.type]}`, job.title)
  return NextResponse.json({ ok: true, job: jobContactsHidden(c.m) ? jobWithoutContacts(job) : job })
}
