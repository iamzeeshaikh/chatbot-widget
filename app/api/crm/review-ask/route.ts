import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { runReviewAsk } from '@/lib/reviewask'
import { safeEqual } from '@/lib/safeequal'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// The Trustpilot email a few days after a packaging / ZeeDesk order is
// delivered (lib/reviewask.ts). Vercel Cron daily 14:00 UTC (09:00 US Eastern,
// 19:00 PKT) with CRON_SECRET, or a packaging / ZeeDesk admin by hand.
// Sends only when TRUSTPILOT_ASK=on. ?dryRun=1 writes and sends nothing and
// returns who would get it. The cron path is not gated by workspace.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const cron = !!secret && (safeEqual(req.headers.get('authorization'), `Bearer ${secret}`) || safeEqual(req.headers.get('x-cron-secret'), secret))
  if (!cron) {
    const member = await getMember(req)
    if (member?.role !== 'admin' || (member.workspace !== 'packaging' && member.workspace !== 'zeedesk')) {
      return NextResponse.json({ error: secret ? 'Unauthorized' : 'CRON_SECRET is not set' }, { status: 401 })
    }
  }
  try {
    const sp = req.nextUrl.searchParams
    const dryRun = sp.get('dryRun') === '1' || sp.get('dry') === '1'
    const result = await runReviewAsk({ dryRun })
    if (result.errors.length) console.error('[review-ask]', result.errors.slice(0, 5))
    return NextResponse.json(result)
  } catch (e) {
    console.error('[review-ask] failed:', e)
    return NextResponse.json({ error: e instanceof Error ? e.message : 'review-ask failed' }, { status: 500 })
  }
}
