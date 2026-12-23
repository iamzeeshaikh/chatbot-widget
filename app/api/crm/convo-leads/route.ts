import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { workspaceKind } from '@/lib/workspaces'
import { runConvoLeads } from '@/lib/convolead'
import { safeEqual } from '@/lib/safeequal'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// Gmail-started leads (lib/convolead.ts), packaging + ZeeDesk agents only.
// Cron every 10 minutes 23:00-00:50 UTC = 04:00-05:50 PKT (Bearer CRON_SECRET),
// or a packaging admin by hand.
//   GET                 the quiet-hour run (nothing outside 04:00-07:00 PKT)
//   GET ?dryRun=1       what it would make, writes nothing (any hour; any packaging / ZeeDesk admin)
//   GET ?model=0        without the spam check's model (dry run only)
//   GET ?days=3&max=20&only=a@b,c@d&all=1&force=1
// CONVO_LEADS=off stops the writing runs.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const cron = !!secret && (safeEqual(req.headers.get('authorization'), `Bearer ${secret}`) || safeEqual(req.headers.get('x-cron-secret'), secret))
  const p = req.nextUrl.searchParams
  const dryRun = p.get('dryRun') === '1' || p.get('dry') === '1'
  if (!cron) {
    const m = await getMember(req)
    if (m?.role !== 'admin' || workspaceKind(m.workspace) !== 'packaging') return NextResponse.json({ error: 'Not allowed' }, { status: 401 })
    // A writing run by hand covers both desks, so only the packaging admin starts one.
    if (!dryRun && m.workspace !== 'packaging') return NextResponse.json({ error: 'Only a dry run from this desk' }, { status: 403 })
  }
  if (process.env.CONVO_LEADS === 'off' && !dryRun) return NextResponse.json({ ok: true, off: true, why: 'CONVO_LEADS=off' })
  const origin = (process.env.NEXT_PUBLIC_BASE_URL || req.nextUrl.origin).replace(/\/$/, '')
  try {
    const r = await runConvoLeads(origin, {
      dryRun, days: Number(p.get('days')) || undefined, maxLeads: p.has('max') ? Number(p.get('max')) : undefined,
      force: p.get('force') === '1', allAgents: p.get('all') === '1', model: dryRun && p.get('model') === '0' ? false : true,
      only: p.get('only') ? String(p.get('only')).split(',').map((s) => s.trim()).filter(Boolean) : undefined,
    })
    console.log(`[convo-leads] ${r.skipped ?? r.stopped ?? 'ran'} agents=${r.agents.length} would=${r.wouldCreate} created=${r.created}${r.dryRun ? ' (dry run)' : ''}`)
    return NextResponse.json({ ...r, items: r.items.slice(0, 300) })
  } catch (e) {
    console.error('[convo-leads] failed:', e)
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'failed' }, { status: 500 })
  }
}
