// The spam check's I/O (rules in lib/spamcheckcore.ts), ported from WizPack
// 18 Dec 2026. Run by the cron /api/crm/spam-check every 10 minutes over the
// last 7 days, so a lead is read within minutes of arriving. Packaging and
// ZeeDesk sites only; sports is never read.
//
// What it reads: every quote-form or chat lead in the window that
//   - is not marked not-a-lead now,
//   - was never marked or un-marked by a PERSON (that decision is final),
//   - has no reply from us yet (an email, a call, a non-bot WhatsApp, an agent
//     line in its chat: once a person works a lead, the check keeps out of it),
//   - and has not been checked since its newest inbound message.
// Plus leads THIS check marked that have since written again: re-read, and
// un-marked unless the check is still sure.
//
// What it writes: one crm_spam_check ledger row per lead read (reserved site,
// session zeeops-spam-check), and for a sure junk verdict a crm_not_a_lead row
// by `zeeops-spam-check` with the reason, on the lead and on its chat. Unsure
// ones stay leads and the leads list shows them "Possible spam" (from the
// ledger). Nothing is deleted, dropped or blocked (owner: never drop a lead).

import { supabase, fetchAllPages, warnIfCapped } from './supabase'
import { llmComplete, CLAUDE_WORK_MODEL } from './llm'
import { CRM_NOT_A_LEAD_ROLE, CRM_CALL_ROLE, CRM_WA_OUT_ROLE } from './crm'
import { CRM_EMAIL_ROLE } from './crmemail'
import { CRM_EMAIL_IN_ROLE } from './emailreply'
import { isBotWaRow } from './whatsapp'
import { parseNotALead } from './notalead'
import { isLikelySpamQuote, leadSource, quoteSessionId } from './quoteintake'
import { REMINDER_SITE } from './reminders'
import { chatSessionFor } from './quotebot'
import { MISSED_CALL_STATUS } from './missedcallcore'
import {
  SPAM_CHECK_SYSTEM, SPAM_CHECK_BY, SPAM_CHECK_ROLE, SPAM_CHECK_SESSION, parseSpamVerdict, decideSpam,
  isMachineMark, SPAM_CHECK_SITES, type SpamDecision, type SpamKind,
} from './spamcheckcore'

export interface SpamLedger { lead: string; site: string; kind: SpamKind | 'error' | 'worked'; sure: boolean; decision: SpamDecision; why: string; at: string; unmarked?: boolean }

export interface SpamRunItem { lead: string; site: string; name: string; email: string; decision: SpamDecision | 'unmark'; kind: string; why: string; text: string }
export interface SpamRunResult { ok: boolean; dryRun: boolean; window: number; candidates: number; checked: number; marked: number; possible: number; kept: number; unmarked: number; errors: number; items: SpamRunItem[] }

type Lead = { id: string; site_id: string; name: string | null; email: string | null; phone: string | null; message: string | null; created_at: string }
type Row = { session_id: string; role: string; message: string; created_at: string }

export { SPAM_CHECK_SITES }

const inboundText = (m: string): string => {
  try { const o = JSON.parse(m); return String(o?.body ?? o?.text ?? '') } catch { return '' }
}

/** The newest ledger decision per lead id (the leads list reads it for the "Possible spam" label). */
export async function spamLedger(sinceIso: string): Promise<Map<string, SpamLedger>> {
  const rows = await fetchAllPages<{ message: string }>(() => supabase.from('chat_logs').select('message')
    .eq('site_id', REMINDER_SITE).eq('session_id', SPAM_CHECK_SESSION).eq('role', SPAM_CHECK_ROLE).gte('created_at', sinceIso)
    .order('created_at', { ascending: true }).order('id', { ascending: true }), 50000)
  warnIfCapped('spam-check ledger', rows.length, 50000)
  const out = new Map<string, SpamLedger>()
  for (const r of rows) { try { const o = JSON.parse(r.message) as SpamLedger; if (o?.lead) out.set(o.lead, o) } catch { /* not ours */ } }
  return out
}

/** One message read by the spam check's model. Also used by the Gmail-started-lead job (lib/convolead.ts). */
export async function classify(text: string): Promise<ReturnType<typeof parseSpamVerdict>> {
  const r = await llmComplete({
    feature: 'spamcheck',
    system: SPAM_CHECK_SYSTEM,
    messages: [{ role: 'user', content: `MESSAGE:\n${text.slice(0, 5000)}` }],
    maxTokens: 400, anthropicMaxTokens: 400, temperature: 0,
    model: CLAUDE_WORK_MODEL, timeoutMs: 30000, noFallback: true,
  })
  if (r.error) return null
  return parseSpamVerdict(r.text)
}

export async function runSpamCheck(opts: { days?: number; cap?: number; dryRun?: boolean; leadIds?: string[]; now?: Date } = {}): Promise<SpamRunResult> {
  const now = opts.now ?? new Date()
  const days = Math.min(30, Math.max(1, opts.days ?? 7))
  const cap = Math.min(400, Math.max(1, opts.cap ?? 25))
  const dryRun = !!opts.dryRun
  const res: SpamRunResult = { ok: true, dryRun, window: days, candidates: 0, checked: 0, marked: 0, possible: 0, kept: 0, unmarked: 0, errors: 0, items: [] }
  const since = new Date(now.getTime() - days * 864e5).toISOString()

  const ids = opts.leadIds?.map((x) => x.replace(/^quote-/, '')) ?? []
  const base = () => {
    const q = supabase.from('leads').select('id, site_id, name, email, phone, message, created_at').in('site_id', SPAM_CHECK_SITES)
    return (ids.length ? q.in('id', ids) : q.gte('created_at', since)).order('created_at', { ascending: false }).order('id', { ascending: true })
  }
  const leads = (await fetchAllPages<Lead>(base, 20000))
    .filter((l) => { const k = leadSource(l.message); return k === 'quote' || k === 'chat' })
  warnIfCapped('spam-check leads', leads.length, 20000)
  if (!leads.length) return res

  const sessions = leads.map((l) => quoteSessionId(l.id))
  const rows: Row[] = []
  for (let i = 0; i < sessions.length; i += 150) {
    const part = sessions.slice(i, i + 150)
    rows.push(...await fetchAllPages<Row>(() => supabase.from('chat_logs').select('session_id, role, message, created_at')
      .in('session_id', part).in('role', [CRM_NOT_A_LEAD_ROLE, CRM_EMAIL_ROLE, CRM_EMAIL_IN_ROLE, CRM_CALL_ROLE, CRM_WA_OUT_ROLE])
      .order('created_at', { ascending: true }).order('id', { ascending: true }), 60000))
  }
  const bySession = new Map<string, Row[]>()
  for (const r of rows) { const l = bySession.get(r.session_id) ?? []; l.push(r); bySession.set(r.session_id, l) }
  const ledger = await spamLedger(new Date(now.getTime() - (days + 2) * 864e5).toISOString())

  type Todo = { lead: Lead; text: string; ourMark: boolean; chat: boolean }
  const todo: Todo[] = []
  for (const lead of leads) {
    const sid = quoteSessionId(lead.id)
    const list = bySession.get(sid) ?? []
    let mark: ReturnType<typeof parseNotALead> = null
    let personDecided = false
    for (const r of list) {
      if (r.role !== CRM_NOT_A_LEAD_ROLE) continue
      const m = parseNotALead(r.message)
      if (!m) continue
      mark = m
      if (!isMachineMark(m.by)) personDecided = true
    }
    if (personDecided) continue
    // A missed inbound ring is the customer trying to reach us, not a person answering (same rule as the quote bot).
    const personCall = (r: Row) => { try { return JSON.parse(r.message)?.status !== MISSED_CALL_STATUS } catch { return true } }
    const worked = list.some((r) => r.role === CRM_EMAIL_ROLE || (r.role === CRM_CALL_ROLE && personCall(r)) || (r.role === CRM_WA_OUT_ROLE && !isBotWaRow(r.message)))
    if (worked) continue
    const inbound = list.filter((r) => r.role === CRM_EMAIL_IN_ROLE)
    const newestIn = inbound.length ? inbound[inbound.length - 1].created_at : lead.created_at
    const ourMark = !!mark?.spam && mark.by === SPAM_CHECK_BY
    if (mark?.spam && !ourMark) continue // the intake or the quote bot has it out already
    const seen = ledger.get(lead.id)
    if (!opts.leadIds?.length && seen && seen.kind !== 'error' && seen.at >= newestIn) continue
    if (ourMark && !inbound.length) continue
    const later = inbound.slice(-2).map((r) => inboundText(r.message)).filter((t) => t.trim())
    const text = [String(lead.message ?? ''), ...later.map((t, i) => `--- later message ${i + 1} from the same sender ---\n${t}`)].join('\n\n')
    todo.push({ lead, text, ourMark, chat: leadSource(lead.message) === 'chat' })
  }
  res.candidates = todo.length

  const batch = todo.slice(0, cap)
  let i = 0
  const worker = async () => {
    while (i < batch.length) {
      const t = batch[i++]
      const sid = quoteSessionId(t.lead.id)
      const at = new Date().toISOString()
      // A chat lead's own chat: an agent who has answered there is working it.
      let chatSid: string | null = null
      if (t.chat) {
        const c = await chatSessionFor(t.lead).catch(() => null)
        chatSid = c?.sessionId ?? null
        if (chatSid) {
          const { count } = await supabase.from('chat_logs').select('id', { count: 'exact', head: true }).eq('session_id', chatSid).eq('role', 'admin')
          if ((count ?? 0) > 0 && !t.ourMark) {
            res.kept++
            if (!dryRun) await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: SPAM_CHECK_SESSION, role: SPAM_CHECK_ROLE,
              message: JSON.stringify({ lead: t.lead.id, site: t.lead.site_id, kind: 'worked', sure: false, decision: 'keep', why: 'an agent answered in the chat', at } satisfies SpamLedger) })
            continue
          }
        }
      }
      const wordingFlag = isLikelySpamQuote(t.text, t.lead.phone || null)
      const verdict = await classify(t.text).catch(() => null)
      const d = decideSpam({ verdict, text: t.text, wordingFlag })
      const item: SpamRunItem = { lead: t.lead.id, site: t.lead.site_id, name: t.lead.name ?? '', email: t.lead.email ?? '', decision: d.decision, kind: verdict ? `${verdict.kind}${verdict.sure ? '' : ' (not sure)'}` : 'error', why: d.why, text: t.text.replace(/\s+/g, ' ').slice(0, 300) }
      if (!verdict) res.errors++
      res.checked++
      const targets = [sid, ...(chatSid ? [chatSid] : [])]
      const writeMark = async (spam: boolean, reason: string) => {
        if (dryRun) return
        await supabase.from('chat_logs').insert(targets.map((session_id) => ({ site_id: t.lead.site_id, session_id, role: CRM_NOT_A_LEAD_ROLE,
          message: JSON.stringify({ spam, by: SPAM_CHECK_BY, at, reason: reason.slice(0, 240) }) })))
      }
      if (t.ourMark) {
        // Marked by this check, and the sender wrote again: kept out only while still sure.
        if (d.decision !== 'mark') { item.decision = 'unmark'; res.unmarked++; await writeMark(false, 'A later message reads like a customer: back among the leads') }
        else res.marked++
      } else if (d.decision === 'mark') { res.marked++; await writeMark(true, `Spam check: ${d.why}`) }
      else if (d.decision === 'possible') res.possible++
      else res.kept++
      // No ledger row when the model did not answer: it is read again next run.
      if (!dryRun && verdict) {
        const row: SpamLedger = { lead: t.lead.id, site: t.lead.site_id, kind: verdict.kind, sure: verdict.sure, decision: d.decision, why: d.why.slice(0, 240), at, ...(item.decision === 'unmark' ? { unmarked: true } : {}) }
        await supabase.from('chat_logs').insert({ site_id: REMINDER_SITE, session_id: SPAM_CHECK_SESSION, role: SPAM_CHECK_ROLE, message: JSON.stringify(row) })
      }
      res.items.push(item)
    }
  }
  await Promise.all([worker(), worker(), worker(), worker()])
  return res
}
