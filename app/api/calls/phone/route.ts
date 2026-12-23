import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { hasFeature, workspaceKind } from '@/lib/workspaces'
import { savePhoneReport } from '@/lib/phonepresence'

export const dynamic = 'force-dynamic'

// What this tab's softphone can do (lib/callready.ts), packaging + ZeeDesk:
// POST { phone: { s: 'ok'|'off', why, mic, notif } }, sent by the softphone when
// its state changes and once a minute while it has a phone. The ring list of an
// incoming call skips a computer whose phone says it is off, and /calls/ready
// lists who cannot receive a call. Only the signed-in member's own row is
// written; nothing else is read from the request.
export async function POST(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  if (!hasFeature(member.workspace, 'calls') || workspaceKind(member.workspace) !== 'packaging') {
    return NextResponse.json({ error: 'Not available for this workspace' }, { status: 403 })
  }
  const body = await req.json().catch(() => null) as { phone?: unknown } | null
  const err = await savePhoneReport(member.email, member.workspace, body?.phone).catch((e) => (e instanceof Error ? e.message : 'failed'))
  if (err === 'not a phone report') return NextResponse.json({ error: err }, { status: 400 })
  if (err) {
    console.error('[call-ready] phone report not kept:', err)
    return NextResponse.json({ error: 'Not saved' }, { status: 500 })
  }
  return NextResponse.json({ ok: true })
}
