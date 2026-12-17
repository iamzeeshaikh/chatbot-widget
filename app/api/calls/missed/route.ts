import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { hasFeature } from '@/lib/workspaces'
import { loadMissedCalls } from '@/lib/missedcalls'
import { missedCallsApply } from '@/lib/missedcallcore'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// The Missed calls list (lib/missedcalls.ts): packaging /calls and ZeeDesk
// #calls. Read-only. Sports is refused: it has 'calls' too, so the workspace's
// kind is checked as well (missedCallsApply). Who sees which call is decided
// inside the loader, from the member's own sites and the lead access rule.
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!hasFeature(member.workspace, 'calls') || !missedCallsApply(member.workspace)) {
    return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  }
  try {
    const result = await loadMissedCalls(member)
    return NextResponse.json({ ...result, isAdmin: member.role === 'admin' })
  } catch (err) {
    console.error('[missed-calls] load failed:', err)
    return NextResponse.json({ error: 'Missed calls could not load.' }, { status: 500 })
  }
}
