import { NextRequest, NextResponse } from 'next/server'
import { getMember, canAccessSite } from '@/lib/auth'
import { hasFeature } from '@/lib/workspaces'
import { mayOpenJob } from '@/lib/jobaccess'
import { isJobsOnly } from '@/lib/jobsonly'
import { listJobs, writeJob, refusalFor, workspaceMembers } from '@/lib/jobstore'
import { withoutContacts } from '@/lib/productionform'
import { jobContactsHidden, jobWithoutContacts } from '@/lib/jobprivacy'
import { type Job } from '@/lib/jobs'
import {
  DESIGN_ACTIONS, actionAllowedFrom, carriesFile, cleanDesignLink, cleanNote, designEvent, statusAfter, usesDesignFlow, withEvent,
  type DesignAction,
} from '@/lib/designflow'
import { designPermsFor, pushTo, reviewersOf } from '@/lib/designaccess'

export const dynamic = 'force-dynamic'

// The design loop on one Design-board job (lib/designflow.ts):
//   { action: 'start' }                 designer: Not started / Changes requested → Designer working
//   { action: 'submit', link, note? }   designer: → Ready for review; the person who asked gets an alert
//   { action: 'approve', note? }        reviewer: Ready for review → Approved; the designer gets an alert
//   { action: 'reject', reason }        reviewer: Ready for review → Changes requested; the designer gets an alert
// JSON only. A designer shares a LINK to the file on the company server and
// never uploads here, so a multipart body, or a JSON body carrying a file
// field, is refused before anything else is read. Gated on the 'jobs' feature
// like every Jobs route (packaging and ZeeDesk; never sports).
const NO_FILES = 'Paste the server link to the design. Files are not uploaded here.'

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const m = await getMember(req)
  if (!m) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!hasFeature(m.workspace, 'jobs')) return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  const type = (req.headers.get('content-type') ?? '').toLowerCase()
  if (!type.startsWith('application/json')) return NextResponse.json({ error: NO_FILES }, { status: 415 })
  const raw = await req.text()
  if (raw.length > 20000) return NextResponse.json({ error: 'That is too long. Paste a link, not a file.' }, { status: 413 })
  let body: Record<string, unknown>
  try { body = JSON.parse(raw) ?? {} } catch { return NextResponse.json({ error: 'Bad request' }, { status: 400 }) }
  if (typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Bad request' }, { status: 400 })
  if (carriesFile(body)) return NextResponse.json({ error: NO_FILES }, { status: 415 })
  const action = String(body.action ?? '') as DesignAction
  if (!DESIGN_ACTIONS.includes(action)) return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })

  const job = (await listJobs(m.workspace)).find((j) => j.id === id)
  if (!job || (job.siteId && !canAccessSite(m, job.siteId))) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  if (!(await mayOpenJob(m, job))) return NextResponse.json({ error: await refusalFor(m.workspace, job) }, { status: 403 })
  if (!usesDesignFlow(job)) return NextResponse.json({ error: 'Only a Design board job is reviewed by link.' }, { status: 400 })
  if (!actionAllowedFrom(action, job.status)) {
    const why = action === 'approve' || action === 'reject' ? 'There is no design waiting for review on this job.' : 'This job is not waiting on the designer.'
    return NextResponse.json({ error: why }, { status: 409 })
  }

  const perms = await designPermsFor(m, job)
  if ((action === 'start' || action === 'submit') && !perms.submit) {
    // Whose job it is, by name, so a designer who opened a colleague's job knows who to ask.
    const members = await workspaceMembers(m.workspace).catch(() => [])
    const name = members.find((x) => x.email === job.assignee)?.name || job.assignee.split('@')[0]
    return NextResponse.json({ error: `This job is ${name}'s. Ask them, or the person who asked for it, to give it to you.` }, { status: 403 })
  }
  if ((action === 'approve' || action === 'reject') && !perms.review) {
    return NextResponse.json({ error: 'Only the person who asked for this design, the lead’s owner, a team lead or an admin can review it.' }, { status: 403 })
  }

  const now = new Date().toISOString()
  const note = cleanNote(action === 'reject' ? body.reason ?? body.note : body.note)
  let ev
  if (action === 'submit') {
    const link = cleanDesignLink(body.link)
    if (!link.ok) return NextResponse.json({ error: link.error }, { status: 400 })
    ev = designEvent('link', m.email, { link: link.link, note }, now)
  } else if (action === 'reject') {
    if (!note) return NextResponse.json({ error: 'Say what the designer should change.' }, { status: 400 })
    ev = designEvent('rejected', m.email, { note }, now)
  } else {
    ev = designEvent(action === 'start' ? 'started' : 'approved', m.email, { note }, now)
  }

  const next: Job = {
    ...job,
    status: statusAfter(action),
    statusAt: now, updatedBy: m.email, updatedAt: now,
    designLog: withEvent(job, ev),
    // A job taken by a designer while nobody was on it becomes theirs.
    assignee: (action === 'start' || action === 'submit') && !job.assignee ? m.email.toLowerCase() : job.assignee,
  }
  const err = await writeJob(m.workspace, next)
  if (err) return NextResponse.json({ error: 'That did not save. Try again.' }, { status: 500 })

  // Alerts through the usual push: never fatal to the step that already saved.
  try {
    if (action === 'submit') {
      await pushTo(m.workspace, await reviewersOf(next), m, next, `Design ready for review: ${next.number}`, next.title)
    } else if (action === 'approve' || action === 'reject') {
      await pushTo(m.workspace, [next.assignee], m, next,
        action === 'approve' ? `Design approved: ${next.number}` : `Changes requested: ${next.number}`,
        action === 'approve' ? next.title : note.slice(0, 140))
    }
  } catch (e) {
    console.error('[design] alert failed:', e instanceof Error ? e.message : e)
  }
  // Sent like every other job payload: no customer contacts for the designer's account
  // or for a member who may not see them (lib/jobprivacy.ts).
  let sent: Job = next
  if (isJobsOnly(m.email)) sent = { ...sent, production: withoutContacts(sent.production) }
  if (jobContactsHidden(m)) sent = jobWithoutContacts(sent)
  return NextResponse.json({ ok: true, job: sent, design: await designPermsFor(m, next) })
}
