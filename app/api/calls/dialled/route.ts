import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { hasFeature } from '@/lib/workspaces'
import { loadDialledCalls } from '@/lib/dialledcalls'
import { missedCallsApply } from '@/lib/missedcallcore'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// The Dialled calls list (lib/dialledcalls.ts): the "Dialled" tab of packaging
// /calls. Read-only. Gated exactly like /api/calls/missed — sports has 'calls'
// too, so the workspace's kind is checked as well (missedCallsApply). Who sees
// which call (own calls for a member, everyone's for an admin, `?agent=` for an
// admin only) is decided inside the loader, never trusted from the query.
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!hasFeature(member.workspace, 'calls') || !missedCallsApply(member.workspace)) {
    return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  }
  try {
    const result = await loadDialledCalls(member, { agent: req.nextUrl.searchParams.get('agent') })
    return NextResponse.json({ ...result, isAdmin: member.role === 'admin' }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[dialled-calls] load failed:', err)
    return NextResponse.json({ error: 'Dialled calls could not load.' }, { status: 500 })
  }
}
