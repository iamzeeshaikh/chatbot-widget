import { NextRequest, NextResponse } from 'next/server'
import { supabase } from '@/lib/supabase'
import { getMode } from '@/lib/mode'
import { typingActive, AGENT_TYPING_KEY } from '@/lib/typing'
import { REPLY_AUTHOR_ROLE, parseReplyAuthor } from '@/lib/replyauthor'
import { agentDisplayName } from '@/lib/agentname'
import { storedMemberNames } from '@/lib/membername'
import { isVisitorSessionId } from '@/lib/visitorgate'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders })
}

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl
  const sessionId = searchParams.get('sessionId')
  const siteId = searchParams.get('siteId')
  const since = searchParams.get('since') // ISO timestamp of last seen message
  // history=1: the WHOLE conversation for this session — what the visitor
  // typed, what the bot answered, what an agent wrote — so a returning visitor
  // gets their transcript back. Without it, `pollSince` started at page load
  // and anything an agent sent while the visitor was away was simply never
  // fetched: the dashboard showed a reply, the customer showed nothing, and it
  // was reported as the chat "being slow". Capped, ascending, and admin-only
  // stays the shape for the incremental poll.
  const wantHistory = searchParams.get('history') === '1'

  if (!sessionId || !siteId) {
    return NextResponse.json({ error: 'Missing params' }, { status: 400, headers: corsHeaders })
  }
  // A visitor polls their own chat, never a lead RECORD (`quote-<lead id>`,
  // whose rows carry the customer's uploaded files) or a reserved session
  // (14 Dec 2026, lib/visitorgate.ts).
  if (!isVisitorSessionId(sessionId)) {
    return NextResponse.json({ error: 'Invalid session' }, { status: 400, headers: corsHeaders })
  }

  const [mode, visRes, logsRes] = await Promise.all([
    getMode(sessionId),
    supabase.from('active_visitors').select('page_url').eq('session_id', sessionId).maybeSingle(),
    wantHistory
      ? supabase
          .from('chat_logs')
          .select('id, role, message, created_at, site_id')
          .eq('session_id', sessionId)
          .in('role', ['user', 'assistant', 'admin'])
          .order('created_at', { ascending: true })
          .limit(200)
      : since
      ? supabase
          .from('chat_logs')
          .select('id, role, message, created_at, site_id')
          .eq('session_id', sessionId)
          .eq('role', 'admin')
          .gt('created_at', since)
          .order('created_at', { ascending: true })
      : supabase
          .from('chat_logs')
          .select('id, role, message, created_at, site_id')
          .eq('session_id', sessionId)
          .eq('role', 'admin')
          .order('created_at', { ascending: true })
          .limit(0), // no since = return nothing (widget sets since on open)
  ])

  // Only this site's rows: naming another team's site (or someone else's chat
  // id with your own site) returns nothing (14 Dec 2026). No extra query: no
  // session in 120 days has spanned two sites.
  const rawMessages = (logsRes.data ?? []).filter((m) => m.site_id === siteId)

  // WHO the visitor is talking to. An `admin` row is written by a person, and
  // the `reply_author` row written alongside it carries their email at the SAME
  // created_at — that pairing is how the dashboard attributes replies, and it is
  // reused here rather than invented. Bot answers are not `admin` rows at all,
  // so they never pick up a name.
  const authorByAt = new Map<string, string>()
  const adminRows = rawMessages.filter((m) => m.role === 'admin')
  if (adminRows.length > 0) {
    // A name an admin chose on the Members page wins over the one derived from
    // the address — that is the whole reason the field exists.
    const chosen = await storedMemberNames()
    const { data: authors } = await supabase
      .from('chat_logs')
      .select('message, created_at')
      .eq('session_id', sessionId)
      .eq('role', REPLY_AUTHOR_ROLE)
      .gte('created_at', adminRows[0].created_at)
    for (const row of authors ?? []) {
      const a = parseReplyAuthor(row.message)
      if (a?.email) {
        authorByAt.set(row.created_at, chosen.get(a.email.toLowerCase()) || agentDisplayName(a.email))
      }
    }
  }

  const messages = rawMessages.map((m) => ({ ...m, author: authorByAt.get(m.created_at) ?? null }))
  // The name to put on the header while a person is handling this chat — the
  // most recent one to answer.
  const agentName = messages.length > 0
    ? [...messages].reverse().find((m) => m.author)?.author ?? null
    : null
  // Typing indicator: an agent stamped 'aty' within the freshness window.
  const agentTyping = typingActive(visRes.data?.page_url ?? null, AGENT_TYPING_KEY)

  return NextResponse.json({ messages, mode, agentTyping, agentName }, { headers: corsHeaders })
}
