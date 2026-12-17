import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { runNothingHidden, runHistory, heldBackItems, NH_WORKSPACES, isNhWorkspace, type NhRun } from '@/lib/nothinghidden'
import { safeEqual } from '@/lib/safeequal'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// The "nothing hidden" watchman (lib/nothinghidden.ts). Vercel Cron every 15
// minutes with CRON_SECRET checks packaging and ZeeDesk (never sports), stores
// each run and emails the owner when a check is red (once a day per check,
// sooner only for a newly hidden record). With the secret, ?dry=1 computes both
// and sends and stores nothing.
//
// A packaging or ZeeDesk admin: GET reads the newest runs of their OWN
// workspace and what the intake held back; ?run=1 runs it now (stored, alerts
// like the cron); ?dry=1 runs it without storing or alerting.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const cron = !!secret && (safeEqual(req.headers.get('authorization'), `Bearer ${secret}`) || safeEqual(req.headers.get('x-cron-secret'), secret))
  const q = req.nextUrl.searchParams
  const dry = q.get('dry') === '1'
  try {
    if (cron) {
      // One after the other: the second workspace's list reads wait for the first's.
      const runs: Record<string, Pick<NhRun, 'ok' | 'errors' | 'timings' | 'alert'> & { red: string[]; full?: NhRun }> = {}
      for (const ws of NH_WORKSPACES) {
        try {
          const r = await runNothingHidden(ws, { dry, trigger: 'cron' })
          runs[ws] = { ok: r.ok, red: r.checks.filter((c) => !c.ok).map((c) => c.key), errors: r.errors, timings: r.timings, alert: r.alert, ...(dry ? { full: r } : {}) }
          if (!r.ok) console.error(`[nothing-hidden] ${ws} red:`, runs[ws].red.join(', '), r.errors.join('; '))
        } catch (e) {
          console.error(`[nothing-hidden] ${ws} failed:`, e)
          runs[ws] = { ok: false, red: [], errors: [e instanceof Error ? e.message : String(e)], timings: {} }
        }
      }
      return NextResponse.json({ dry, runs })
    }
    const member = await getMember(req)
    if (!member) return NextResponse.json({ error: secret ? 'Unauthorized' : 'CRON_SECRET is not set' }, { status: 401 })
    const ws = member.workspace
    if (member.role !== 'admin' || !isNhWorkspace(ws)) return NextResponse.json({ error: 'Admins only' }, { status: 403 })
    if (dry) return NextResponse.json(await runNothingHidden(ws, { dry: true }))
    const latest = q.get('run') === '1' ? await runNothingHidden(ws, { trigger: 'admin' }) : null
    const [history, held] = await Promise.all([runHistory(ws, 96), heldBackItems(ws)])
    return NextResponse.json({
      latest: latest ?? history[0] ?? null,
      history: history.map((r) => ({ at: r.at, ok: r.ok, trigger: r.trigger, red: r.checks.filter((c) => !c.ok).map((c) => c.key), alert: r.alert ?? null })),
      held,
    })
  } catch (e) {
    console.error('[nothing-hidden] failed:', e)
    return NextResponse.json({ error: e instanceof Error ? e.message : 'check failed' }, { status: 500 })
  }
}
