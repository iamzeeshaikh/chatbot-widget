import { NextRequest, NextResponse, after } from 'next/server'
import { supabase } from '@/lib/supabase'
import { generateReply, extractLeadFields } from '@/lib/gemini'
import { getMode } from '@/lib/mode'
import { maybeCaptureLead, extractEmail, extractPhone, isValidEmail } from '@/lib/leadtracking'
import { ensureChatLeadRow, capturedEmail } from '@/lib/chatleads'
import { isBotOffBySchedule } from '@/lib/botschedule'
import { isWidgetBlocked } from '@/lib/workspaces'
import { SPORTS_SALES_RULES } from '@/lib/sportsbot'
import { NO_PRICE_RULES, PRICE_RETRY_NOTE, priceSafe } from '@/lib/botprice'
import { resolveCountryCode } from '@/lib/geo'
import { siteIdentityPrompt } from '@/lib/sitedomains'
import { NO_REVIEW_ASK_RULE } from '@/lib/trustpilot'
import { isTestSubmission } from '@/lib/quoteintake'
import { isBotEnabled, BOT_OFF_ACK_MESSAGE } from '@/lib/botflag'
import { getBlockedIps, requestIp } from '@/lib/blocklist'
import { sendPushToWorkspace } from '@/lib/push'
import { siteWorkspace, workspaceKind, isRetiredLeadSite } from '@/lib/workspaces'
import { isVisitorSessionId, existingSessionSite } from '@/lib/visitorgate'
import { shapeReply, modelPrompt } from '@/lib/replyshape'
import { loneMeasurement, measureTurnNote, withMeasureAsk } from '@/lib/onemeasure'
import { asksOurNumber, numberTurnNote, withOurNumber } from '@/lib/chatnumber'
import { chatContactFacts } from '@/lib/chatphone'
import { chatLessonsBlock } from '@/lib/chatlearn'

export const maxDuration = 30
export const dynamic = 'force-dynamic'



const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: corsHeaders })
}

export async function POST(req: NextRequest) {
  try {
    const { siteId, messages, sessionId } = await req.json()

    if (!siteId || !Array.isArray(messages) || !messages.length || !sessionId) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400, headers: corsHeaders })
    }

    // This endpoint is public — every site id is in the embed code — and the
    // dashboard keeps its internal state as chat_logs rows told apart only by
    // `role` (lib/controlroles.ts). So the role we store is NEVER the client's
    // word: the widget only ever ends its list with the visitor's own message,
    // and anything else (admin, push_sub, blocked_visitor, crm_*) is a forgery.
    const lastRole = String(messages[messages.length - 1]?.role ?? '').toLowerCase()
    if (lastRole !== 'user' && lastRole !== 'visitor') {
      return NextResponse.json({ error: 'Invalid message' }, { status: 400, headers: corsHeaders })
    }

    // A visitor's own session, on one of our sites, and never another site's
    // chat (lib/visitorgate.ts, 14 Dec 2026). Before this a post naming any
    // site could write "customer" lines into a lead RECORD (`quote-<lead id>`)
    // or into another team's chat by its session id.
    // (The site itself must be in `sites`; that is checked below, as before.)
    if (typeof siteId !== 'string' || !isVisitorSessionId(sessionId)) {
      return NextResponse.json({ error: 'Invalid session' }, { status: 400, headers: corsHeaders })
    }
    const sessionSite = await existingSessionSite(sessionId)
    if (sessionSite && sessionSite !== siteId) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: corsHeaders })
    }

    // Geo-block, enforced HERE as well as at the widget and the visitor ping.
    // The other two decide what a visitor SEES; this one decides what gets
    // stored. A cached widget from before the block, or anyone posting straight
    // at the endpoint, would otherwise still put a conversation in the database
    // — which is the thing the block exists to stop. Silent, like the IP
    // blocklist below: nothing is written and nothing is answered.
    const geoCode = await resolveCountryCode(req.headers)
    if (isWidgetBlocked(siteId, geoCode)) {
      return new Response(null, {
        status: 200,
        headers: { ...corsHeaders, 'X-Bot-Silent': '1', 'Access-Control-Expose-Headers': 'X-Bot-Silent' },
      })
    }

    // Admin IP blocklist: drop silently (same shape as the bot-silent response,
    // so the widget renders nothing and the message is never stored).
    const reqIp = requestIp(req.headers)
    // Scoped to this site's workspace; an unregistered site falls back to the
    // union, so a block can never lapse just because the site is unknown.
    if (reqIp && (await getBlockedIps(siteWorkspace(siteId) ?? undefined)).has(reqIp)) {
      return new Response(null, {
        status: 200,
        headers: { ...corsHeaders, 'X-Bot-Silent': '1', 'Access-Control-Expose-Headers': 'X-Bot-Silent' },
      })
    }

    // Parallel DB fetches. The conversation mode (bot vs human takeover) is the
    // authoritative gate for whether the bot may reply at all.
    const [siteRes, mode] = await Promise.all([
      supabase.from('sites').select('system_prompt, name').eq('site_id', siteId).single(),
      getMode(sessionId),
    ])

    if (siteRes.error || !siteRes.data) {
      return NextResponse.json({ error: 'Site not found' }, { status: 404, headers: corsHeaders })
    }

    // Who the bot is comes from code, not from the site's own prose: the row's
    // system_prompt is edited by hand per site and several older ones never
    // stated the company's website at all, so the model was free to invent one.
    // lib/sitedomains.ts is the single verified mapping.
    // Packaging and ZeeDesk chats are shaped like WizPack's (18 Dec 2026): short
    // replies, one question, the site's phone on "what number can I call", the
    // size question first on a lone measurement. Sports is untouched.
    const chatWsKind = siteWorkspace(siteId)
    const shaped = !!chatWsKind && workspaceKind(chatWsKind) === 'packaging'
    // What the nightly review and the team's mistake marks taught this team's
    // chat assistant (lib/chatlearn.ts); placed before the no-price rules, which win.
    const lessons = shaped ? await chatLessonsBlock(chatWsKind === 'zeedesk' ? 'zeedesk' : 'packaging') : ''
    const systemPrompt: string =
      siteIdentityPrompt(siteId, siteRes.data.name ?? '') + (shaped ? modelPrompt(siteRes.data.system_prompt ?? '') + lessons : siteRes.data.system_prompt)
      // No bot states a price (lib/botprice.ts). Sports has its own wording
      // of the same rule; every other site gets the general one.
      + (siteWorkspace(siteId) === 'sports' ? SPORTS_SALES_RULES : NO_PRICE_RULES)
      // Never asks for a review itself (packaging + ZeeDesk; sports untouched):
      // the widget's own end-of-chat line is the one ask, the same for everyone.
      + (shaped ? NO_REVIEW_ASK_RULE : '')

    // ── The opening line ──────────────────────────────────────────────────────
    // The widget shows a greeting the moment the panel opens — "Hi! Are you
    // looking for <product>?", built from the page title — and it never
    // reached the database, because only the LAST message of each request was
    // stored. So every transcript in the dashboard began mid-conversation with
    // the visitor answering a question nobody could see.
    //
    // Written on the FIRST exchange of a session rather than when it is shown:
    // most visitors open the widget and never type, and storing it at display
    // time would put a row against every one of them. The text comes from the
    // client's own message list, so it is the greeting that was actually on
    // screen rather than one reconstructed here and possibly different.
    // THREE, not two: the widget's array on the first send is the
    // '(session started)' sentinel, the greeting, and what the visitor typed.
    // A tighter bound skipped this branch every single time.
    // Packaging + ZeeDesk widgets show an opening SEQUENCE (lib/greetings.ts):
    // every line the visitor saw sits before their first message, and all of
    // them are stored, in order, so the transcript starts where their screen did.
    const list = messages as { role: string; content: string }[]
    const firstUserAt = list.findIndex((m) => m && m.role === 'user' && m.content !== '(session started)')
    const seqFirstTurn = shaped && firstUserAt >= 0 && firstUserAt === list.length - 1
    if (seqFirstTurn) {
      const openers = list.slice(0, firstUserAt).filter((m) => m && m.role === 'assistant' && String(m.content ?? '').trim())
        .slice(0, 5).map((m) => String(m.content).slice(0, 300))
      if (openers.length) {
        const { count } = await supabase.from('chat_logs')
          .select('id', { count: 'exact', head: true }).eq('session_id', sessionId)
        if (!count) {
          // Seconds earlier, one apart: above the reply they prompted, in the order shown.
          const now = Date.now()
          await supabase.from('chat_logs').insert(openers.map((message, i) => ({
            site_id: siteId, session_id: sessionId, role: 'assistant', message,
            created_at: new Date(now - (openers.length - i) * 1000).toISOString(),
          })))
        }
      }
    }
    const firstTurn = !shaped && messages.length <= 3
    if (firstTurn) {
      const opener = messages.find((m: { role: string; content: string }) => m.role === 'assistant')
      const { count } = await supabase.from('chat_logs')
        .select('id', { count: 'exact', head: true }).eq('session_id', sessionId)
      if (!count && opener?.content) {
        await supabase.from('chat_logs').insert({
          // The widget's greeting is one short line; the cap stops a forged
          // "opener" from planting a long fake agent message in a transcript.
          site_id: siteId, session_id: sessionId, role: 'assistant', message: String(opener.content).slice(0, 300),
          // A second earlier, so it sorts above the reply it prompted rather
          // than tying with it and landing in whichever order the rows come back.
          created_at: new Date(Date.now() - 1000).toISOString(),
        })
      }
    }

    // Save user message
    const lastUserMessage = messages[messages.length - 1]
    await supabase.from('chat_logs').insert({
      site_id: siteId,
      session_id: sessionId,
      role: lastRole,
      // Capped like every other public field: nobody types 10,000 characters
      // into a chat bubble, and an unbounded row is a way to bloat the table.
      message: String(lastUserMessage.content ?? '').slice(0, 10000),
    })

    // Auto lead-capture (billing): if the visitor typed an email on a
    // lead-tracked site, record it once per conversation. Runs in both bot and
    // human modes; non-blocking and never fatal to the chat response.
    after(() => maybeCaptureLead({ sessionId, siteId, text: lastUserMessage.content }))

    // Push a notification to the workspace's agents' devices (works with the
    // dashboard/app closed). Tagged by session so a burst of messages from the
    // same customer collapses into one notification on the phone.
    const pushWs = siteWorkspace(siteId)
    const pushRole = String(lastUserMessage.role || '').toLowerCase()
    if (pushWs && (pushRole === 'user' || pushRole === 'visitor')) {
      const siteName = siteRes.data.name || siteId
      const text = String(lastUserMessage.content || '').slice(0, 120)
      after(() => sendPushToWorkspace(pushWs, {
        title: `💬 ${siteName}`,
        body: text,
        url: `/?tab=conversations&session=${encodeURIComponent(sessionId)}&site=${encodeURIComponent(siteId)}`,
        tag: `chat-${sessionId}`,
      }))
    }

    const responseHeaders = {
      ...corsHeaders,
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-cache',
    }

    // The bot is suppressed when it is globally disabled (lib/botflag.ts — both
    // workspaces, every site), OR the conversation is in manual human takeover,
    // OR the packaging schedule says bot-off (see lib/botschedule.ts). Manual
    // human always wins; a schedule-off window never persists the mode, so the
    // bot resumes automatically once the window reopens (unless an agent took
    // over manually). Sports sites are never affected by the schedule.
    //
    // In all cases the bot sends NO LLM-generated reply: the visitor's message
    // is already saved above, and a human agent replies from the dashboard. The
    // X-Bot-Silent header tells the widget to render nothing (no bubble, no
    // sound). To the visitor it just looks like a normal live chat where
    // they're waiting. The one exception: when the bot is GLOBALLY disabled,
    // the very first visitor message of a conversation gets a one-time static
    // ack (X-Bot-Ack + body) so the visitor knows a human will follow up. The
    // ack is widget-rendered only, never stored in chat_logs.
    // The bot must ONLY ever answer a genuine visitor message. An agent/admin
    // message must never trigger a bot reply (an agent reply is sent via
    // /api/admin/reply, which also flips the conversation to human mode). This is
    // a hard guard independent of mode: any non-visitor role stays silent.
    const role = String(lastUserMessage.role || '').toLowerCase()
    const isVisitorMessage = role === 'user' || role === 'visitor'

    const botDisabled = !isBotEnabled(siteId)
    const scheduleOff = isBotOffBySchedule(siteId)
    if (!isVisitorMessage || botDisabled || mode === 'human' || scheduleOff) {
      const silentHeaders = {
        ...corsHeaders,
        'X-Bot-Silent': '1',
        'Access-Control-Expose-Headers': 'X-Bot-Silent, X-Bot-Ack',
      }
      // One-time ack whenever the bot is not going to answer at all — the flag
      // being off, or the scheduled window being closed — and only on the
      // conversation's FIRST genuine visitor message (the one saved above
      // counts as 1). Human takeover is deliberately excluded: by then the
      // visitor has already been answered, so "our team will respond" would be
      // a second, redundant promise.
      if ((botDisabled || scheduleOff) && mode !== 'human' && isVisitorMessage) {
        const { count } = await supabase
          .from('chat_logs')
          .select('id', { count: 'exact', head: true })
          .eq('session_id', sessionId)
          .eq('role', 'user')
          .neq('message', '(session started)')
        if ((count ?? 0) <= 1) {
          return new Response(BOT_OFF_ACK_MESSAGE, {
            status: 200,
            headers: { ...silentHeaders, 'X-Bot-Ack': '1', 'Content-Type': 'text/plain; charset=utf-8' },
          })
        }
      }
      return new Response(null, { status: 200, headers: silentHeaders })
    }

    // Bot mode: Groq response
    // The history is the client's to send, so it is also the client's to
    // inflate: bound it before it reaches a paid model.
    const history = (messages as { role: string; content: string }[])
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant'))
      .slice(-20)
      .map((m) => ({ role: m.role, content: String(m.content ?? '').slice(0, 2000) }))
    // ── This turn's one job (packaging + ZeeDesk only) ──────────────────────
    const visitorSaid = String(lastUserMessage.content ?? '')
    const earlier = history.filter((m) => m.role === 'assistant').map((m) => m.content)
    const numberTurn = shaped && asksOurNumber(visitorSaid)
    const contactFacts = numberTurn ? await chatContactFacts(siteId, String(siteRes.data.system_prompt ?? '')) : null
    const oneMeasure = shaped && !numberTurn ? loneMeasurement(visitorSaid, earlier[earlier.length - 1] ?? '') : null
    const turnNote = contactFacts ? numberTurnNote(contactFacts) : oneMeasure ? measureTurnNote(oneMeasure) : ''
    const typedSoFar = history.filter((m) => m.role === 'user').map((m) => m.content).join('\n')
    // Shaping (lib/replyshape.ts): the rule, not the prompt's wish, that a reply
    // is one or two short sentences and at most one question.
    const shape = (text: string): string => {
      if (!shaped) return text
      const r = shapeReply(text, { notFirst: earlier.length > 0, earlier, ...(contactFacts ? { maxStatements: 3, maxWords: 55 } : {}) })
      let t = r.text
      if (contactFacts) t = withOurNumber(t, contactFacts)
      else if (oneMeasure) t = withMeasureAsk(t, oneMeasure, typedSoFar)
      if (r.changes.length) console.log(`[Chat] reply shaped site=${siteId} (${r.changes.join(', ')})${contactFacts ? ' number-turn' : ''}${oneMeasure ? ' one-measure' : ''}`)
      return t
    }
    const first = await generateReply(systemPrompt + turnNote, history)
    const replyError = first.error
    let reply = first.error ? first.text : shape(first.text)
    // The prompt forbids a price; this is what makes it a rule. A reply that
    // states one is written again once, and failing that has the priced
    // sentences cut, before the visitor or the transcript sees it.
    if (!replyError) {
      const visitorText = history.filter((m) => m.role === 'user').map((m) => m.content).join('\n')
      const safe = await priceSafe(reply, {
        visitorText,
        hasEmail: !!extractEmail(visitorText),
        rewrite: async () => {
          const again = await generateReply(systemPrompt + turnNote + PRICE_RETRY_NOTE, history)
          return again.error ? null : shape(again.text)
        },
      })
      if (safe.found) console.warn(`[Chat] price kept out of a bot reply (${safe.how}) site=${siteId} session=${sessionId} figure="${safe.found}"`)
      reply = safe.text
    }

    after(async () => {
      await supabase.from('chat_logs').insert({
        site_id: siteId, session_id: sessionId, role: 'assistant', message: reply,
      })
      // Skip lead capture on API errors — don't extract from error messages
      const userMsgCount = (messages as { role: string }[]).filter((m) => m.role === 'user').length
      if (!replyError && userMsgCount >= 3 && !isRetiredLeadSite(siteId)) {
        try {
          const allMessages = [...history, { role: 'assistant', content: reply }]
          const fields = await extractLeadFields(allMessages)
          const score = Object.values(fields).filter((v) => v !== null).length
          // Packaging and ZeeDesk: a chat that gives an email IS a lead for
          // the quote bot, which reads only the `leads` table (lib/chatleads.ts
          // has the story). ZeeDesk joined 2026-12-18 (owner OK): its chats
          // fell to the seven-field rule, so 0 of 10 December chat leads ever
          // reached its email assistant. The seven-field rule below stays for
          // sports alone, so sports is untouched.
          const chatWs = siteWorkspace(siteId)
          if (chatWs && workspaceKind(chatWs) === 'packaging') {
            const typed = history.filter((m) => m.role === 'user').map((m) => m.content).join('\n')
            const email = (fields.email && isValidEmail(fields.email) ? fields.email.trim().toLowerCase() : null)
              ?? extractEmail(typed)
              // A long chat: the address may sit beyond the 20 messages sent.
              ?? (userMsgCount > 18 ? await capturedEmail(sessionId) : null)
            if (email) {
              const name = fields.name ?? null
              const phone = fields.phone ?? extractPhone(typed)
              await ensureChatLeadRow({ siteId, sessionId, email, name, phone })
              // The billing row gets the same name/phone (merge-only, never a re-count).
              await maybeCaptureLead({ sessionId, siteId, email, name, phone })
            }
          } else if (score >= 7 && fields.email && !isTestSubmission(fields.name, fields.email, fields.phone, '')) {
            const { data: existing } = await supabase
              .from('leads').select('id').eq('site_id', siteId).eq('email', fields.email).limit(1)
            if (!existing || existing.length === 0) {
              const msgText = [
                fields.product && `Product: ${fields.product}`,
                fields.quantity && `Quantity: ${fields.quantity}`,
                fields.budget && `Budget: ${fields.budget}`,
                fields.timeline && `Timeline: ${fields.timeline}`,
              ].filter(Boolean).join('\n')
              const { error: fullErr } = await supabase.from('leads').insert({
                site_id: siteId, name: fields.name ?? '', email: fields.email,
                phone: fields.phone ?? '', message: msgText,
                product: fields.product, quantity: fields.quantity,
                budget: fields.budget, timeline: fields.timeline,
                qualification_score: score,
              })
              if (fullErr) {
                await supabase.from('leads').insert({
                  site_id: siteId, name: fields.name ?? '', email: fields.email,
                  phone: fields.phone ?? '', message: msgText,
                })
              }
            }
          }
        } catch (err) {
          console.error('[Chat] lead extraction error (non-fatal):', err)
        }
      }
    })

    return new Response(reply, { headers: responseHeaders })
  } catch (err) {
    console.error('[Chat] unhandled error:', err)
    console.error('[Chat] error details:', JSON.stringify(err, Object.getOwnPropertyNames(err as object)))
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: corsHeaders })
  }
}
