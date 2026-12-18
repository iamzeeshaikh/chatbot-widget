import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { workspaceKind } from '@/lib/workspaces'
import { runSpamCheck } from '@/lib/spamcheck'
import { safeEqual } from '@/lib/safeequal'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// The spam check (lib/spamcheck.ts), packaging + ZeeDesk leads only. Cron every
// 10 minutes (Bearer CRON_SECRET), or a packaging/ZeeDesk admin by hand.
//   GET              read up to 25 unchecked leads of the last 7 days, mark sure junk not-a-lead
//   GET ?dryRun=1    say what it would do, write nothing
//   GET ?days=&cap=  window (max 30 days) and leads per run (max 400)
//   GET ?ids=a,b     these leads only (also re-reads ones already checked)
// Every mark is reversible (Not a lead filter); an unsure lead stays a lead, labelled "Possible spam".
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const cron = !!secret && (safeEqual(req.headers.get('authorization'), `Bearer ${secret}`) || safeEqual(req.headers.get('x-cron-secret'), secret))
  if (!cron) {
    const m = await getMember(req)
    if (m?.role !== 'admin' || workspaceKind(m.workspace) !== 'packaging') return NextResponse.json({ error: 'Not allowed' }, { status: 401 })
  }
  const p = req.nextUrl.searchParams
  // Off stops the writing runs; an admin's dry run still reports, so the
  // verdicts can be read before it is switched on.
  const dry = p.get('dryRun') === '1' || p.get('dry') === '1'
  if (process.env.SPAM_CHECK === 'off' && !(dry && !cron)) return NextResponse.json({ ok: true, off: true, why: 'SPAM_CHECK=off' })
  try {
    const r = await runSpamCheck({
      dryRun: dry,
      days: Number(p.get('days')) || 7,
      cap: Number(p.get('cap')) || 25,
      leadIds: (p.get('ids') || '').split(',').map((x) => x.trim()).filter(Boolean),
    })
    console.log(`[spam-check] candidates=${r.candidates} checked=${r.checked} marked=${r.marked} possible=${r.possible} kept=${r.kept} unmarked=${r.unmarked} errors=${r.errors}${r.dryRun ? ' (dry run)' : ''}`)
    return NextResponse.json(r)
  } catch (e) {
    console.error('[spam-check] failed:', e)
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'failed' }, { status: 500 })
  }
}
