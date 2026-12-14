import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { hasFeature, type Workspace } from '@/lib/workspaces'
import { learnFromTeam, readLessons, writeLessons, type BotLesson, type LessonTeam } from '@/lib/botlearn'
import { safeEqual } from '@/lib/safeequal'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// The quote bot's daily lesson from the team (lib/botlearn.ts).
//   GET            cron (Bearer CRON_SECRET) or an admin: learn from the last day
//   GET ?dry=1     what it would learn, nothing stored
//   GET ?list=1    the lessons as they stand
//   GET ?hours=168&end=<iso>   learn from one past week (history replay)
//   POST {action:'remove', id} | {action:'add', text}   admin edits
//
// Each team has its own list, and a signed-in admin only ever reads, edits and
// learns their OWN workspace's (2026-12-03): the route used to hand every admin
// the Model Town list and run both teams on "Learn now". `team` is null for
// cron alone, which is no member of any workspace and still runs both.
// A workspace with no entry here has no list, whatever its feature flags say.
const LESSON_TEAM: Partial<Record<Workspace, LessonTeam>> = { packaging: 'packaging', zeedesk: 'zeedesk' }

async function who(req: NextRequest): Promise<{ ok: boolean; by: string; admin: boolean; team: LessonTeam | null }> {
  const secret = process.env.CRON_SECRET
  if (secret && (safeEqual(req.headers.get('authorization'), `Bearer ${secret}`) || safeEqual(req.headers.get('x-cron-secret'), secret))) return { ok: true, by: 'cron', admin: false, team: null }
  const m = await getMember(req)
  const team = m ? LESSON_TEAM[m.workspace] : undefined
  if (m?.role === 'admin' && team && hasFeature(m.workspace, 'botlessons')) return { ok: true, by: m.email, admin: true, team }
  return { ok: false, by: '', admin: false, team: null }
}

export async function GET(req: NextRequest) {
  const w = await who(req)
  if (!w.ok) return NextResponse.json({ error: 'Not allowed' }, { status: 401 })
  if (req.nextUrl.searchParams.get('list') === '1') return NextResponse.json(await readLessons(w.team ?? 'packaging'))
  const dry = req.nextUrl.searchParams.get('dry') === '1'
  const hours = Math.min(24 * 30, Math.max(1, Number(req.nextUrl.searchParams.get('hours')) || 26))
  // ?end=<iso>: learn from a past window (history replay, admins only).
  const endRaw = req.nextUrl.searchParams.get('end')
  const endMs = endRaw && w.admin ? Date.parse(endRaw) : NaN
  const opts = { dryRun: dry, hours, ...(Number.isFinite(endMs) ? { endMs } : {}) }
  // An admin's "Learn now": their own team's pass and nothing else.
  if (w.team) return NextResponse.json(await learnFromTeam({ ...opts, team: w.team }))
  // Cron, unchanged: both teams, the first team's result at the top level.
  // ZeeDesk first: it is small, and returns at once when its agent sent nothing.
  // Its list is its own (lib/botlearn.ts); a failure there never stops the other.
  const zeedesk = await learnFromTeam({ ...opts, team: 'zeedesk' }).catch((e: unknown) => ({ ok: false, why: e instanceof Error ? e.message : 'failed' }))
  return NextResponse.json({ ...(await learnFromTeam(opts)), zeedesk })
}

export async function POST(req: NextRequest) {
  const w = await who(req)
  if (!w.ok || !w.admin || !w.team) return NextResponse.json({ error: 'Not allowed' }, { status: 401 })
  const team = w.team
  const body = await req.json().catch(() => ({}))
  const cur = await readLessons(team)
  let lessons: BotLesson[] = cur.lessons
  if (body.action === 'remove') lessons = lessons.filter((l) => l.id !== body.id)
  else if (body.action === 'add') {
    const text = String(body.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 260)
    if (text.length < 8) return NextResponse.json({ error: 'Write the lesson in a sentence.' }, { status: 400 })
    lessons = [{ id: `bl_${Date.now().toString(36)}_o`, text, from: 'owner', at: new Date().toISOString() }, ...lessons]
  } else return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  const next = { ...cur, lessons, at: new Date().toISOString(), by: w.by }
  await writeLessons(next, team)
  return NextResponse.json(next)
}
