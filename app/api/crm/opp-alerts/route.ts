import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { runOppAlerts, OPP_WORKSPACES, type OppWorkspace } from '@/lib/oppalertsweep'
import { safeEqual } from '@/lib/safeequal'
import { runOwnerDigest } from '@/lib/ownerdigest'
import { runDraftWaitAlerts } from '@/lib/draftwait'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// Opportunities alerts for the packaging and ZeeDesk sales teams
// (lib/oppalertsweep.ts): the 20:00 daily summary, the 2 h / 24 h "customer
// waiting" nudges and the month-end leaderboard. Vercel Cron every 5 minutes
// with CRON_SECRET runs both desks, one after the other; an admin of either
// desk may run their own by hand. ?dry=1 returns what would be sent without
// writing or pushing anything. Sports is never run. The response keeps the
// packaging run's fields at the top level (as before) and adds `zeedesk`.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET
  const cron = !!secret && (safeEqual(req.headers.get('authorization'), `Bearer ${secret}`) || safeEqual(req.headers.get('x-cron-secret'), secret))
  let only: OppWorkspace | null = null
  if (!cron) {
    const member = await getMember(req)
    if (member?.role !== 'admin' || !(OPP_WORKSPACES as readonly string[]).includes(member.workspace)) {
      return NextResponse.json({ error: secret ? 'Unauthorized' : 'CRON_SECRET is not set' }, { status: 401 })
    }
    only = member.workspace as OppWorkspace
  }
  try {
    const sp = req.nextUrl.searchParams
    const dry = sp.get('dry') === '1' || sp.get('dryRun') === '1'
    // A pretend clock is allowed on dry runs only, so a time window can be
    // previewed ("what goes out at 10:00?") without waiting for it.
    const at = dry && sp.get('at') ? new Date(String(sp.get('at'))) : undefined
    const now = at && !isNaN(at.getTime()) ? at : undefined
    const wsParam = sp.get('ws')
    const runs: OppWorkspace[] = only ? [only] : (OPP_WORKSPACES as readonly string[]).includes(String(wsParam)) ? [wsParam as OppWorkspace] : [...OPP_WORKSPACES]
    const out: Record<string, unknown> = {}
    for (const ws of runs) {
      // One desk failing must not stop the other's alerts.
      try {
        const r = await runOppAlerts({ dry, now, ws })
        if (r.errors.length) console.error(`[opp-alerts:${ws}]`, r.errors.slice(0, 5))
        if (ws === runs[0]) Object.assign(out, r)
        else out[ws] = r
      } catch (e) {
        console.error(`[opp-alerts:${ws}] failed:`, e)
        const err = { ok: false, workspace: ws, error: e instanceof Error ? e.message : String(e) }
        if (ws === runs[0]) Object.assign(out, err)
        else out[ws] = err
      }
    }
    // Bot drafts unsent 24 h / 48 h: a push to the lead's owner (lib/draftwait.ts).
    // Covers both desks in one pass, so only the cron (or a dry run) does it.
    if (cron || dry) {
      try { out.draftWait = await runDraftWaitAlerts(now ?? new Date(), { dryRun: dry }) }
      catch (e) { console.error('[opp-alerts] draft wait failed:', e); out.draftWait = { error: e instanceof Error ? e.message : String(e) } }
    }
    // The owner's evening email (lib/ownerdigest.ts): from 20:00 PKT, once per
    // desk per day. `?digest=preview` on a dry run builds it whatever the hour.
    try {
      out.ownerDigest = await runOwnerDigest({ dry, now, force: dry && sp.get('digest') === 'preview', ...(only ? { only } : {}) })
    } catch (e) {
      console.error('[opp-alerts] owner digest failed:', e)
      out.ownerDigest = { error: e instanceof Error ? e.message : String(e) }
    }
    return NextResponse.json(out)
  } catch (e) {
    console.error('[opp-alerts] failed:', e)
    return NextResponse.json({ error: e instanceof Error ? e.message : 'opp-alerts failed' }, { status: 500 })
  }
}
