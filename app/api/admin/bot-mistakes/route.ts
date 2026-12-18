import { NextRequest, NextResponse } from 'next/server'
import { getMember, canAccessSession } from '@/lib/auth'
import { memberDisplayName } from '@/lib/membername'
import { workspaceKind } from '@/lib/workspaces'
import { listMarks, markMistake, unmarkMistake, type ChatMistakeMark } from '@/lib/botmistake'
import { CHAT_LESSONS_CACHE_MS } from '@/lib/chatlearn'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

// Mark a website-chat assistant reply as a mistake (lib/botmistake.ts).
// Packaging and ZeeDesk (ported from WizPack, 18 Dec 2026); sports gets 403.
//   GET  ?sessionId=<chat>                       the chat's marks (anyone who may see the chat)
//   POST {action:'mark', sessionId, messageId, correction, note?}
//   POST {action:'unmark', id}                  the marker or an admin
// Access is the conversation's own (canAccessSession), decided here, not in the UI.

const view = (m: ChatMistakeMark, email: string, admin: boolean) => ({
  id: m.id, messageId: m.messageId, correction: m.correction, note: m.note ?? null,
  byName: m.byName, at: m.at, lesson: m.lesson ?? null, lessonAdded: !!m.lessonId, lessonRejected: m.lessonRejected ?? null,
  canRemove: admin || m.by.toLowerCase() === email.toLowerCase(),
})

export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 })
  if (workspaceKind(member.workspace) !== 'packaging') return NextResponse.json({ error: 'Not available here.' }, { status: 403 })
  const sessionId = req.nextUrl.searchParams.get('sessionId') ?? ''
  if (!sessionId) return NextResponse.json({ error: 'sessionId required' }, { status: 400 })
  if (!(await canAccessSession(member, sessionId))) return NextResponse.json({ marks: [] }, { status: 403 })
  const admin = member.role === 'admin'
  const marks = await listMarks({ chat: sessionId })
  return NextResponse.json({ marks: marks.map((m) => view(m, member.email, admin)) })
}

export async function POST(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'Sign in again.' }, { status: 401 })
  if (workspaceKind(member.workspace) !== 'packaging') return NextResponse.json({ error: 'Not available here.' }, { status: 403 })
  const body = await req.json().catch(() => ({}))
  const admin = member.role === 'admin'
  if (body.action === 'mark') {
    const sessionId = String(body.sessionId ?? '')
    const messageId = String(body.messageId ?? '')
    if (!sessionId || !/^\d{1,20}$|^[0-9a-f-]{36}$/i.test(messageId)) return NextResponse.json({ error: 'Pick a reply to mark.' }, { status: 400 })
    if (!(await canAccessSession(member, sessionId))) return NextResponse.json({ error: 'You cannot see this chat.' }, { status: 403 })
    const byName = await memberDisplayName(member.email).catch(() => member.email.split('@')[0])
    const r = await markMistake({ chat: sessionId, messageId, correction: String(body.correction ?? ''), note: String(body.note ?? ''), by: member.email, byName })
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
    console.log(`[bot-mistake] marked ${r.mark.id} chat=${sessionId} by=${member.email} lesson=${r.mark.lessonId ? 'added' : `rejected (${r.mark.lessonRejected})`}`)
    return NextResponse.json({ mark: view(r.mark, member.email, admin), lessonReachesBotWithinSeconds: Math.round(CHAT_LESSONS_CACHE_MS / 1000) })
  }
  if (body.action === 'unmark') {
    const id = String(body.id ?? '')
    const mine = (await listMarks()).find((m) => m.id === id)
    if (!mine) return NextResponse.json({ error: 'That mark is not there any more.' }, { status: 404 })
    if (!(await canAccessSession(member, mine.chat))) return NextResponse.json({ error: 'You cannot see this chat.' }, { status: 403 })
    const r = await unmarkMistake(id, member.email, admin)
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
    return NextResponse.json({ removed: id, lessonRemoved: r.lessonRemoved })
  }
  return NextResponse.json({ error: 'Unknown action' }, { status: 400 })
}
