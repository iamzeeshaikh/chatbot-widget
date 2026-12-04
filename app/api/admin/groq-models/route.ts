import { NextRequest, NextResponse } from 'next/server'
import { siteWorkspace } from '@/lib/workspaces'
import { SPORTS_SALES_RULES } from '@/lib/sportsbot'
import { NO_PRICE_RULES, PRICE_RETRY_NOTE, priceIn, priceSafe } from '@/lib/botprice'
import { getMember } from '@/lib/auth'
import { supabase } from '@/lib/supabase'
import { siteIdentityPrompt } from '@/lib/sitedomains'
import { sampleReply, generateReply } from '@/lib/gemini'

export const dynamic = 'force-dynamic'

// Which chat models this Groq key can actually call today.
//
// Groq retires model ids on its own schedule, and when it retired the one this
// app was pinned to (`llama-3.1-8b-instant`, gone by 2026-08-20) EVERY bot reply
// silently became "I'm having trouble responding right now" — a 404 the bot
// swallows by design so a visitor never sees a stack trace. Nothing else in the
// product reports that, so this endpoint exists to answer "is our model still
// there, and what can we move to?" without a deploy-and-guess loop.
//
// Admin only, read-only, and it never returns the key itself.
export async function GET(req: NextRequest) {
  const member = await getMember(req)
  if (!member) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (member.role !== 'admin') return NextResponse.json({ error: 'forbidden' }, { status: 403 })

  // ?try=live answers exactly as /api/chat does: the live model, then the
  // price check with its one rewrite. `raw` is what the model wrote first and
  // `text` is what a visitor would be shown, so a price the check had to keep
  // out is visible here rather than only in the logs. It comes before the
  // Groq key check because the live bot may not be on Groq at all.
  if (req.nextUrl.searchParams.get('try') === 'live') {
    const question = req.nextUrl.searchParams.get('q') || 'how much are your boxes?'
    const site = req.nextUrl.searchParams.get('siteId') || ''
    const { data: row } = await supabase.from('sites').select('system_prompt, name').eq('site_id', site).single()
    if (!row) return NextResponse.json({ error: `no sites row for ${site}` }, { status: 404 })
    const prompt = siteIdentityPrompt(site, row.name ?? '') + row.system_prompt
      + (siteWorkspace(site) === 'sports' ? SPORTS_SALES_RULES : NO_PRICE_RULES)
    const started = Date.now()
    const history = [{ role: 'user', content: question }]
    const first = await generateReply(prompt, history)
    const safe = first.error ? { text: first.text, found: null, how: 'error' } : await priceSafe(first.text, {
      visitorText: question, hasEmail: false,
      rewrite: async () => { const again = await generateReply(prompt + PRICE_RETRY_NOTE, history); return again.error ? null : again.text },
    })
    return NextResponse.json({
      model: 'live', siteId: site, question, ms: Date.now() - started,
      raw: first.text, text: safe.text, priceFound: safe.found, how: safe.how, price: priceIn(safe.text, question),
    })
  }

  const key = process.env.GROQ_API_KEY
  if (!key) return NextResponse.json({ error: 'GROQ_API_KEY is not set in this environment' }, { status: 500 })

  const r = await fetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${key}` },
  })
  if (!r.ok) {
    return NextResponse.json({ error: `Groq returned ${r.status}`, body: (await r.text()).slice(0, 500) }, { status: 502 })
  }
  const data = (await r.json()) as { data?: { id: string; owned_by?: string; context_window?: number; active?: boolean }[] }
  const models = (data.data ?? [])
    .map((m) => ({ id: m.id, owned_by: m.owned_by, context_window: m.context_window, active: m.active }))
    .sort((a, b) => a.id.localeCompare(b.id))
  // ?try=<model id> also runs one sample completion through the SAME prompt the
  // live bot uses, so a replacement model can be judged on its real answer
  // (length, tone, whether it leaks reasoning) before anything is pinned to it.
  const tryModel = req.nextUrl.searchParams.get('try')
  if (!tryModel) return NextResponse.json({ count: models.length, models })

  const question = req.nextUrl.searchParams.get('q') || 'what website is this and what do you sell?'
  const site = req.nextUrl.searchParams.get('siteId') || 'theretailpackaging'
  const { data: row } = await supabase.from('sites').select('system_prompt, name').eq('site_id', site).single()
  if (!row) return NextResponse.json({ error: `no sites row for ${site}` }, { status: 404 })

  const started = Date.now()
  const maxTokens = Number(req.nextUrl.searchParams.get('max')) || undefined
  const effort = req.nextUrl.searchParams.get('effort') || undefined
  const prompt = siteIdentityPrompt(site, row.name ?? '') + row.system_prompt
    + (siteWorkspace(site) === 'sports' ? SPORTS_SALES_RULES : NO_PRICE_RULES)
  const sample = await sampleReply(tryModel, prompt, question, { maxTokens, effort })
  return NextResponse.json({
    model: tryModel,
    siteId: site,
    question,
    ms: Date.now() - started,
    ...sample,
    // A money figure in the answer, or null. The live chat would not show it.
    price: sample.text ? priceIn(sample.text, question) : null,
    words: sample.text ? sample.text.trim().split(/\s+/).length : 0,
  })
}
