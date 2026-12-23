import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { hasFeature, workspaceKind } from '@/lib/workspaces'
import { loadCallReady } from '@/lib/callreadyload'

export const dynamic = 'force-dynamic'
export const maxDuration = 30

// Who can receive a call right now (lib/callready.ts), packaging + ZeeDesk.
// Read-only. Admins and team leads see everyone; anyone else their own row
// (lib/callreadyload.ts decides).
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!hasFeature(member.workspace, 'calls') || workspaceKind(member.workspace) !== 'packaging') {
    return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  }
  try {
    return NextResponse.json(await loadCallReady(member), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[call-ready] load failed:', err)
    return NextResponse.json({ error: 'The list could not load.' }, { status: 500 })
  }
}
