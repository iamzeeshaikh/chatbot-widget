import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { botAgentsFor } from '@/lib/quotebot'
import { loadAgentOff, setAgentOff, isOffAt, offLabel, offUntilError } from '@/lib/agentoff'
import { moveOpenLeads } from '@/lib/agentoffmove'
import { formatDateTime, pktDateTimeToUtc } from '@/lib/datetime'
import { workspaceKind } from '@/lib/workspaces'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// "Off for new leads" (lib/agentoff.ts) and "Move their open leads"
// (lib/agentoffmove.ts). ADMINS of the workspace only, and only for that
// workspace's own bot agents (packaging: BOT_AGENTS, ZeeDesk:
// ZEEDESK_BOT_AGENTS). Sports has no bot agents and is refused outright.
//
// GET  → { agents: [{ email, off, offNow, label }], now }
// POST { email, action: 'off', untilDate?, untilTime?, note? }   (no date = until switched back;
//                                                                  date+time are Karachi wall-clock)
//      | { email, action: 'on' }
//      | { email, action: 'move', dry: boolean }                  (dry = the preview; nothing written)
async function adminOf(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }
  if (workspaceKind(member.workspace) !== 'packaging' || botAgentsFor(member.workspace).length === 0) {
    return { error: NextResponse.json({ error: 'Not available here.' }, { status: 403 }) }
  }
  if (member.role !== 'admin') return { error: NextResponse.json({ error: 'Only an admin can change who takes new leads.' }, { status: 403 }) }
  return { member }
}

async function agentsView(ws: Parameters<typeof botAgentsFor>[0], fresh: boolean) {
  const off = await loadAgentOff(fresh)
  const now = new Date()
  return botAgentsFor(ws).map((a) => {
    const e = off.get(a.toLowerCase()) ?? null
    const offNow = isOffAt(off, a, now)
    return { email: a, off: offNow ? e : null, offNow, label: offLabel(offNow ? e : null, now, formatDateTime) }
  })
}

export async function GET(req: NextRequest) {
  const r = await adminOf(req)
  if (r.error) return r.error
  return NextResponse.json({ agents: await agentsView(r.member.workspace, false), now: new Date().toISOString() })
}

export async function POST(req: NextRequest) {
  const r = await adminOf(req)
  if (r.error) return r.error
  const body = await req.json().catch(() => null) as Record<string, unknown> | null
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!email) return NextResponse.json({ error: 'email is required' }, { status: 400 })
  // Only this workspace's own bot agents: another workspace's member (or anybody
  // else) is refused, whatever address is typed.
  if (!botAgentsFor(r.member.workspace).some((a) => a.toLowerCase() === email)) {
    return NextResponse.json({ error: `${email} is not an agent the assistant deals new leads to on this team.` }, { status: 403 })
  }
  const by = r.member.email
  try {
    switch (body?.action) {
      case 'off': {
        const date = typeof body.untilDate === 'string' ? body.untilDate.trim() : ''
        let until: string | null = null
        if (date) {
          const time = typeof body.untilTime === 'string' && body.untilTime.trim() ? body.untilTime.trim() : '06:00'
          until = pktDateTimeToUtc(date, time)
          if (!until) return NextResponse.json({ error: 'Pick a valid end date and time.' }, { status: 400 })
        }
        const why = offUntilError(until)
        if (why) return NextResponse.json({ error: why }, { status: 400 })
        // Never switch off the last agent still taking new leads: the
        // assistant would have nobody to hand a new enquiry to (ZeeDesk has
        // one agent today).
        {
          const offMap = await loadAgentOff(true)
          const nowD = new Date()
          const stillOn = botAgentsFor(r.member.workspace).filter((a) => a.toLowerCase() !== email && !isOffAt(offMap, a, nowD))
          if (stillOn.length === 0) {
            return NextResponse.json({ error: 'This is the last agent taking new leads on this team, so they cannot be switched off. Add or switch on another agent first.' }, { status: 409 })
          }
        }
        await setAgentOff(email, true, by, { until, note: typeof body.note === 'string' ? body.note : undefined })
        break
      }
      case 'on': await setAgentOff(email, false, by); break
      case 'move': {
        const out = await moveOpenLeads({ email, ws: r.member.workspace, by, dry: body.dry !== false })
        return NextResponse.json({ ok: true, move: out })
      }
      default: return NextResponse.json({ error: 'Unknown action.' }, { status: 400 })
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Could not save that.' }, { status: 500 })
  }
  return NextResponse.json({ ok: true, agents: await agentsView(r.member.workspace, true) })
}
