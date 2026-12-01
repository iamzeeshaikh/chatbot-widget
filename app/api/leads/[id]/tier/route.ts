import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { guardLeadAccess } from '@/lib/leadrecord'
import { isLeadTier, readLeadTier, writeLeadTier } from '@/lib/leadtier'

export const dynamic = 'force-dynamic'

// The sales person's quality verdict on a lead (lib/leadtier.ts). Packaging
// only. Any member who can open the lead may set, change or clear it; the
// mark is attributed and the timeline gets a note.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const access = await guardLeadAccess(await getMember(req), id, 'leadtier')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  return NextResponse.json({ ok: true, mark: await readLeadTier(id) })
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const access = await guardLeadAccess(await getMember(req), id, 'leadtier')
  if (!access.ok) return NextResponse.json({ error: 'Not allowed' }, { status: access.status })
  const body = await req.json().catch(() => ({}))
  const tier = body?.tier === null || body?.tier === 0 ? null : body?.tier
  if (tier !== null && !isLeadTier(tier)) return NextResponse.json({ error: 'Pick Tier 1, 2 or 3.' }, { status: 400 })
  const { error, mark } = await writeLeadTier({
    leadId: id, siteId: access.siteId, tier, by: access.member.email,
    note: typeof body?.note === 'string' ? body.note : '',
  })
  if (error) return NextResponse.json({ error }, { status: 500 })
  return NextResponse.json({ ok: true, mark: mark.tier ? mark : null })
}
