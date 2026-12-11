import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { guardLeadAccess } from '@/lib/leadrecord'
import { isLeadPriority, readLeadPriority, writeLeadPriority } from '@/lib/leadpriority'

export const dynamic = 'force-dynamic'

// Set or clear a lead's priority (lib/leadpriority.ts). Any member who can
// open the lead may change it; the mark is attributed and the timeline gets
// a note.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const access = await guardLeadAccess(await getMember(req), id, 'priority')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  return NextResponse.json({ ok: true, mark: await readLeadPriority(id) })
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const access = await guardLeadAccess(await getMember(req), id, 'priority')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  const body = await req.json().catch(() => ({}))
  const priority = body?.priority === null || body?.priority === '' ? null : body?.priority
  if (priority !== null && !isLeadPriority(priority)) return NextResponse.json({ error: 'Pick Low, Med or High.' }, { status: 400 })
  const { error, mark } = await writeLeadPriority({ leadId: id, siteId: access.siteId, priority, by: access.member.email })
  if (error) return NextResponse.json({ error }, { status: 500 })
  return NextResponse.json({ ok: true, mark: mark.priority ? mark : null })
}
