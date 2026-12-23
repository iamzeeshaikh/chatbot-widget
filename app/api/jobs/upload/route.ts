import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { guardLeadAccess } from '@/lib/leadrecord'
import { isDesignerAccount } from '@/lib/designaccess'
import { supabase } from '@/lib/supabase'
import { EMAIL_ATTACHMENT_BUCKET, MAX_EMAIL_ATTACHMENT_BYTES, isAllowedEmailAttachment, extOf, humanSize } from '@/lib/emailattach'
import { designFileFolder } from '@/lib/designflow'

export const dynamic = 'force-dynamic'

// Files the person asking for a design attaches to the request (lib/designflow.ts):
// the customer's logo, artwork, reference pictures, PDFs. Same mechanism and
// limits as email attachments: the browser asks here for a one-shot signed URL
// and PUTs the file straight to the private bucket (Vercel caps a request body
// at 4.5MB), under jobs/<site>/<lead>/. POST /api/jobs then checks every path
// is under that lead's folder and really exists before the job keeps it.
//
// A designer never uploads (designs are shared as a link to the company
// server), so designer accounts are refused here outright. Gated on 'jobs'
// through guardLeadAccess, so sports never reaches it.
async function guard(req: NextRequest, leadId: string) {
  const m = await getMember(req)
  if (!m) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (isDesignerAccount(m)) {
    return { error: NextResponse.json({ error: 'Designers paste a server link. Files are not uploaded here.' }, { status: 403 }) }
  }
  const access = await guardLeadAccess(m, leadId, 'jobs')
  if (!access.ok) return { error: NextResponse.json({ error: 'That lead is not one you can open.' }, { status: access.status }) }
  return { m, folder: designFileFolder(access.siteId, leadId) }
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const leadId = String(body.leadId ?? '').slice(0, 120)
  const g = await guard(req, leadId)
  if ('error' in g) return g.error
  const name = String(body.name ?? '').slice(0, 200)
  const mime = String(body.mime ?? '').toLowerCase()
  const size = Number(body.size ?? 0)
  if (!name) return NextResponse.json({ error: 'A file name is required.' }, { status: 400 })
  if (!Number.isFinite(size) || size <= 0) return NextResponse.json({ error: 'That file appears to be empty.' }, { status: 400 })
  if (size > MAX_EMAIL_ATTACHMENT_BYTES) {
    return NextResponse.json({ error: `"${name}" is ${humanSize(size)}. The limit is ${humanSize(MAX_EMAIL_ATTACHMENT_BYTES)} per file. Put a link in the requirements instead.` }, { status: 413 })
  }
  if (!isAllowedEmailAttachment(mime, name)) {
    return NextResponse.json({ error: `"${name}" is not a file type we accept. PDFs, images, Office documents, AI/EPS and zips are fine.` }, { status: 415 })
  }
  const path = `${g.folder}/req-${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${extOf(name) || 'bin'}`
  const { data, error } = await supabase.storage.from(EMAIL_ATTACHMENT_BUCKET).createSignedUploadUrl(path)
  if (error || !data) return NextResponse.json({ error: 'Could not prepare the upload.' }, { status: 500 })
  return NextResponse.json({ ok: true, path, uploadUrl: data.signedUrl, token: data.token })
}

// A file taken off the form before the request was sent (or the form was
// closed). Only a not-yet-used file in this lead's folder can go: a file a job
// already holds stays with the job.
export async function DELETE(req: NextRequest) {
  const body = await req.json().catch(() => ({})) as Record<string, unknown>
  const leadId = String(body.leadId ?? '').slice(0, 120)
  const g = await guard(req, leadId)
  if ('error' in g) return g.error
  const paths = (Array.isArray(body.paths) ? body.paths : [body.path]).map((p) => String(p ?? ''))
    .filter((p) => p.startsWith(`${g.folder}/req-`) && !p.includes('..')).slice(0, 20)
  if (!paths.length) return NextResponse.json({ error: 'Nothing to remove.' }, { status: 400 })
  const { listJobs } = await import('@/lib/jobstore')
  const held = new Set((await listJobs(g.m.workspace)).flatMap((j) => (j.attachments ?? []).map((a) => a.path)))
  const free = paths.filter((p) => !held.has(p))
  if (free.length) await supabase.storage.from(EMAIL_ATTACHMENT_BUCKET).remove(free)
  return NextResponse.json({ ok: true, removed: free.length })
}
