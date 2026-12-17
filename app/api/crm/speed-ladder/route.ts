import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { runSpeedLadder } from '@/lib/speedladder'
import { safeEqual } from '@/lib/safeequal'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Speed-to-lead ladder (lib/speedladder.ts): a new chat or enquiry with no
// reply from a person → online agents at 0 min (packaging enquiries), team
// leads and admins at 5 min, the owner by email at 15 min. Packaging and
// ZeeDesk only. Vercel Cron every minute with CRON_SECRET, or an admin of
// either desk by hand; ?dry=1 (with optional &at=<iso>) computes and sends nothing.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const cron = !!secret && (safeEqual(req.headers.get('authorization'), `Bearer ${secret}`) || safeEqual(req.headers.get('x-cron-secret'), secret))
  const sp = req.nextUrl.searchParams
  const dry = sp.get('dry') === '1' || sp.get('dryRun') === '1'
  if (!cron) {
    const member = await getMember(req)
    if (member?.role !== 'admin' || (member.workspace !== 'packaging' && member.workspace !== 'zeedesk')) {
      return NextResponse.json({ error: secret ? 'Unauthorized' : 'CRON_SECRET is not set' }, { status: 401 })
    }
    // By hand it only ever previews: the live run belongs to the cron.
    if (!dry) return NextResponse.json({ error: 'Add ?dry=1 — the live ladder runs from the cron only.' }, { status: 400 })
  }
  try {
    const at = dry && sp.get('at') ? new Date(String(sp.get('at'))) : undefined
    const r = await runSpeedLadder({ dry, now: at && !isNaN(at.getTime()) ? at : undefined })
    if (r.errors.length) console.error('[speed-ladder]', r.errors.slice(0, 5))
    return NextResponse.json(r)
  } catch (e) {
    console.error('[speed-ladder] failed:', e)
    return NextResponse.json({ error: e instanceof Error ? e.message : 'speed ladder failed' }, { status: 500 })
  }
}
