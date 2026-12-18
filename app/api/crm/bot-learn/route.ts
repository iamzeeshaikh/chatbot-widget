import { NextRequest, NextResponse } from 'next/server'
import { getMember } from '@/lib/auth'
import { hasFeature, type Workspace } from '@/lib/workspaces'
import { learnFromTeam, readLessons, writeLessons, type BotLesson, type LessonTeam } from '@/lib/botlearn'
import { safeEqual } from '@/lib/safeequal'
import { learnFromChats, readChatLessons, writeChatLessons, lastChatLearnRuns } from '@/lib/chatlearn'
import { listMarks } from '@/lib/botmistake'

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
//
// The website CHAT assistant's own lists (lib/chatlearn.ts), 18 Dec 2026:
//   GET ?part=chat           cron (nightly 21:30 UTC = 02:30 PKT, both teams) or an admin (own team)
//   GET ?part=chat&dry=1     what it would find, nothing stored
//   GET ?list=1&kind=chat    the team's chat lessons + the last runs + the marked mistakes
//   POST {kind:'chat', action:…}   admin edits of the team's chat list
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
  const chat = req.nextUrl.searchParams.get('kind') === 'chat' || req.nextUrl.searchParams.get('part') === 'chat'
  if (req.nextUrl.searchParams.get('list') === '1') {
    if (chat) {
      const team = w.team ?? 'packaging'
      const [l, runs, marks] = await Promise.all([readChatLessons(team), lastChatLearnRuns(team, 7), listMarks({ team }).catch(() => [])])
      return NextResponse.json({ ...l, runs, marks: marks.slice(0, 200) })
    }
    return NextResponse.json(await readLessons(w.team ?? 'packaging'))
  }
  const dry = req.nextUrl.searchParams.get('dry') === '1'
  if (chat) {
    const h = Math.min(24 * 14, Math.max(1, Number(req.nextUrl.searchParams.get('hours')) || 26))
    // An admin's run: their own team. Cron: both side by side (each model call
    // can take minutes; one after the other could pass the 300 s limit), and a
    // failure in one never stops the other.
    const teams: LessonTeam[] = w.team ? [w.team] : ['zeedesk', 'packaging']
    const results = await Promise.all(teams.map(async (team) => {
      const r = await learnFromChats(team, { hours: h, dryRun: dry }).catch((e: unknown) => ({ ok: false, why: e instanceof Error ? e.message : 'failed', team, chats: 0, mistakes: [], before: 0, after: 0 }))
      console.log(`[bot-learn] chat ${team}: ok=${r.ok} chats=${r.chats} mistakes=${r.mistakes.length} lessons ${r.before}->${r.after}${r.why ? ` (${r.why})` : ''}`)
      return [team, r] as const
    }))
    const out = Object.fromEntries(results)
    return NextResponse.json(w.team ? out[w.team] : out)
  }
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
  const chat = body.kind === 'chat'
  const cur = chat ? await readChatLessons(team) : await readLessons(team)
  let lessons: BotLesson[] = cur.lessons
  if (body.action === 'remove') lessons = lessons.filter((l) => l.id !== body.id)
  else if (body.action === 'add') {
    const text = String(body.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 260)
    if (text.length < 8) return NextResponse.json({ error: 'Write the lesson in a sentence.' }, { status: 400 })
    lessons = [{ id: `bl_${Date.now().toString(36)}_o`, text, from: 'owner', at: new Date().toISOString() }, ...lessons]
  } else return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
  const next = { ...cur, lessons, at: new Date().toISOString(), by: w.by }
  if (chat) {
    await writeChatLessons(next, team)
    return NextResponse.json({ ...next, runs: await lastChatLearnRuns(team, 7), marks: (await listMarks({ team }).catch(() => [])).slice(0, 200) })
  }
  await writeLessons(next, team)
  return NextResponse.json(next)
}
