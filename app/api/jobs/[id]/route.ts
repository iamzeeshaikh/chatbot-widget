import { NextRequest, NextResponse } from 'next/server'
import { getMember, canAccessSite } from '@/lib/auth'
import { hasFeature } from '@/lib/workspaces'
import { isJobsOnly } from '@/lib/jobsonly'
import { mayOpenJob } from '@/lib/jobaccess'
import { canSeeAllLeads } from '@/lib/teamlead'
import { listJobs, writeJob, listMessages, workspaceMembers, notifyJob, refusalFor } from '@/lib/jobstore'
import { cleanJobInput, statusesOf, statusLabel, type Job } from '@/lib/jobs'
import { designEvent, patchMoveAllowed, usesDesignFlow, withEvent } from '@/lib/designflow'
import { designPermsFor, isDesignerAccount } from '@/lib/designaccess'
import { signedFiles } from '@/lib/jobfiles'
import { buildJobBrief } from '@/lib/jobbrief'
import { syncJobShippingToSale } from '@/lib/saleshipping'
import { formFromInvoice, newestInvoiceDoc, withoutContacts } from '@/lib/productionform'
import { jobContactsHidden, jobWithoutContacts } from '@/lib/jobprivacy'

export const dynamic = 'force-dynamic'

async function load(req: NextRequest, id: string) {
  const m = await getMember(req)
  if (!m) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (!hasFeature(m.workspace, 'jobs')) return { error: NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 }) }
  const job = (await listJobs(m.workspace)).find((j) => j.id === id)
  if (!job || (job.siteId && !canAccessSite(m, job.siteId))) return { error: NextResponse.json({ error: 'Not found' }, { status: 404 }) }
  if (!(await mayOpenJob(m, job))) return { error: NextResponse.json({ error: await refusalFor(m.workspace, job) }, { status: 403 }) }
  return { m, job }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const c = await load(req, id)
  if ('error' in c) return c.error
  // Admin dry run of the job → sale shipping push (lib/saleshipping.ts): says
  // which sale it would touch and what PayPal already holds, writes nothing.
  if (req.nextUrl.searchParams.get('saleSync') === 'dry') {
    if (c.m.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 })
    return NextResponse.json({ ok: true, job: c.job.number, saleSync: await syncJobShippingToSale(c.job, c.m.email, { dryRun: true, workspace: c.m.workspace }) })
  }
  const needsDraft = c.job.track === 'production' && !c.job.production
  const flow = usesDesignFlow(c.job)
  const [messages, members, brief, invoice, design, requestFiles] = await Promise.all([
    listMessages(c.m.workspace, id), workspaceMembers(c.m.workspace),
    c.job.leadId ? buildJobBrief(c.job.leadId, c.m.workspace).catch(() => null) : Promise.resolve(null),
    needsDraft ? newestInvoiceDoc(c.job.leadId).catch(() => null) : Promise.resolve(null),
    // Design board (lib/designflow.ts): what this member may press, and the request's files signed for an hour.
    flow ? designPermsFor(c.m, c.job) : Promise.resolve(null),
    flow ? signedFiles(c.job.attachments).catch(() => []) : Promise.resolve([]),
  ])
  const jobsOnly = isJobsOnly(c.m.email)
  // A production job with no form yet gets one filled from the lead's invoice.
  const csr = members.find((x) => x.email === c.job.createdBy)?.name ?? ''
  let productionDraft = needsDraft ? formFromInvoice(invoice, c.job, csr) : null
  let job = c.job
  if (jobsOnly) { productionDraft = withoutContacts(productionDraft); job = { ...job, production: withoutContacts(job.production) } }
  // A member who may not see customer contacts (lib/jobprivacy.ts; never true
  // for the Model Town workspace, whose answer is untouched).
  const hidden = jobContactsHidden(c.m)
  if (hidden) { productionDraft = withoutContacts(productionDraft); job = jobWithoutContacts(job) }
  return NextResponse.json({ ok: true, me: c.m.email, jobsOnly, designer: isDesignerAccount(c.m), admin: c.m.role === 'admin', job, productionDraft, messages, members, brief, design, requestFiles, ...(hidden ? { contactsHidden: true } : {}) })
}

// Every change is a new snapshot, so the trail of who moved what stays.
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const c = await load(req, id)
  if ('error' in c) return c.error
  const input = cleanJobInput(await req.json().catch(() => ({})))
  delete input.leadId // a job's lead is set when it is created
  delete input.track  // and its track: production opens as a job of its own
  if (input.status && !statusesOf(c.job.track).includes(input.status)) {
    return NextResponse.json({ error: 'That stage belongs to the other board.' }, { status: 400 })
  }
  // Design board (lib/designflow.ts): review steps go through /design so the
  // history stays whole. A plain save may only put a job back to Not started /
  // Designer working, and only a reviewer may take it back out of review or approval.
  const flow = usesDesignFlow(c.job)
  if (!flow) delete input.folder // the server folder is a Design board field only
  let moved = false
  if (flow && input.status && input.status !== c.job.status) {
    const perms = await designPermsFor(c.m, c.job)
    if (!patchMoveAllowed(c.job.status, input.status, perms.review)) {
      return NextResponse.json({ error: input.status === 'verification' || input.status === 'approved' || input.status === 'changes'
        ? 'Use the buttons in the Design box: Send to customer team, Approve or Ask for changes.'
        : 'Only the person who asked for this design, a team lead or an admin can move it back.' }, { status: 403 })
    }
    moved = true
  }
  // The designer's account is sent the form without the client's contacts, so
  // what it posts back must not blank them. The same holds for a member who is
  // served the form masked (lib/jobprivacy.ts).
  const hidden = jobContactsHidden(c.m)
  if (input.production && (isJobsOnly(c.m.email) || hidden)) {
    const members = await workspaceMembers(c.m.workspace)
    const kept = c.job.production?.client
      ?? formFromInvoice(await newestInvoiceDoc(c.job.leadId).catch(() => null), c.job, members.find((x) => x.email === c.job.createdBy)?.name ?? '').client
    input.production = { ...input.production, client: { ...kept, name: input.production.client.name || kept.name } }
  }
  const now = new Date().toISOString()
  const next: Job = { ...c.job, ...input, updatedBy: c.m.email, updatedAt: now }
  if (input.status && input.status !== c.job.status) next.statusAt = now
  if (moved) next.designLog = withEvent(c.job, designEvent('moved', c.m.email, { note: `Moved to ${statusLabel(next.status, next.track)}` }, now))
  if (!next.title) return NextResponse.json({ error: 'A job needs a title.' }, { status: 400 })
  const err = await writeJob(c.m.workspace, next)
  if (err) return NextResponse.json({ error: 'That did not save.' }, { status: 500 })

  // Tracking typed into a production job goes onto its direct sale and onto
  // PayPal, exactly as the Costing page does it (lib/saleshipping.ts). It never
  // fails the save; a job with no matching sale is logged and left alone. The
  // sale is looked for in the ledger of the workspace this job is stored in.
  const ship = next.production?.shipping
  const saleSync = next.track === 'production' && (ship?.tracking || next.status === 'shipped')
    ? await syncJobShippingToSale(next, c.m.email, { workspace: c.m.workspace })
    : undefined

  if (input.status && input.status !== c.job.status) {
    await notifyJob(c.m.workspace, next, c.m, `${next.number} is now ${statusLabel(next.status, next.track)}`, next.title)
  } else if (input.assignee && input.assignee !== c.job.assignee) {
    // "Assigned to you" goes to the new assignee alone, never to the person who asked for the job.
    await notifyJob(c.m.workspace, { ...next, createdBy: '' }, c.m, `Job ${next.number} assigned to you`, next.title)
  }
  return NextResponse.json({ ok: true, job: isJobsOnly(c.m.email) ? { ...next, production: withoutContacts(next.production) } : hidden ? jobWithoutContacts(next) : next, ...(saleSync ? { saleSync: { action: saleSync.action, paypalNote: saleSync.paypalNote ?? '' } } : {}) })
}

export async function DELETE(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const c = await load(req, id)
  if ('error' in c) return c.error
  // Removing a job (14 Dec 2026): an admin, a team lead, the designer who works
  // the board (jobs-only account) or the person who opened it. Before, anyone
  // who could see a job could remove a colleague's.
  const mine = c.job.createdBy?.trim().toLowerCase() === c.m.email.trim().toLowerCase()
  if (!mine && !isJobsOnly(c.m.email) && !(await canSeeAllLeads(c.m))) {
    return NextResponse.json({ error: 'Only the person who opened this job, a team lead or an admin can remove it.' }, { status: 403 })
  }
  const err = await writeJob(c.m.workspace, { ...c.job, deleted: true, updatedBy: c.m.email, updatedAt: new Date().toISOString() })
  if (err) return NextResponse.json({ error: 'Could not remove it.' }, { status: 500 })
  return NextResponse.json({ ok: true })
}
