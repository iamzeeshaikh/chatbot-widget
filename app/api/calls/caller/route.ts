import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { workspaceForBusinessNumber } from '@/lib/twilio'
import { missedCallsApply } from '@/lib/missedcallcore'
import { callerCardFor, openCallCard } from '@/lib/callerid'

export const dynamic = 'force-dynamic'

// The incoming-call popup's card (lib/callerid.ts). `t` is the encrypted
// callCard token the ring put on this browser's leg; the card is built for the
// SIGNED-IN member, so masking and "may open the lead" are theirs.
// Packaging and ZeeDesk only: sports' ring carries no token and is refused here.
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!missedCallsApply(member.workspace)) return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  const call = openCallCard(req.nextUrl.searchParams.get('t') ?? '')
  if (!call) return NextResponse.json({ error: 'This call has expired.' }, { status: 404 })
  // A token for the other business's line is nothing here.
  if (workspaceForBusinessNumber(call.to) !== member.workspace) return NextResponse.json({ error: 'Not your line' }, { status: 403 })
  try {
    return NextResponse.json(await callerCardFor(member, call.from, call.to), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    console.error('[caller-card]', err)
    return NextResponse.json({ error: 'Caller details could not load.' }, { status: 500 })
  }
}
