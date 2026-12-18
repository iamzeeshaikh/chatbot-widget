// Same customer + same site within 30 days = one lead: the intake's I/O. The
// rules are pure in lib/samecustomercore.ts (`npm run test:samecustomer`).

import { supabase } from './supabase'
import { CRM_NOT_A_LEAD_ROLE, CRM_STAGE_ROLE, CRM_NOTE_ROLE, parseCrmStage, stageFromLeadStatus, type CrmNoteEntry } from './crm'
import { LEAD_STATUS_ROLE, parseLeadStatus } from './leadstatus'
import { parseNotALead } from './notalead'
import { leadSource, quoteSessionId } from './quoteintake'
import { SAME_CUSTOMER_DAYS, customerKey, sameCustomerTarget, type PriorLead } from './samecustomercore'

export * from './samecustomercore'
export const SAME_CUSTOMER_ACTOR = 'zeeops-same-customer'

const esc = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`)

/** The open quote-form lead this customer already has on this site in the last 30 days, or null. */
export async function findSameCustomerLead(siteId: string, email: string, arrivalAt: string): Promise<PriorLead | null> {
  const key = customerKey(email)
  if (!siteId || !key) return null
  const t = Date.parse(arrivalAt)
  const from = new Date((Number.isFinite(t) ? t : Date.now()) - (SAME_CUSTOMER_DAYS + 1) * 86_400_000).toISOString()
  const { data: leads, error } = await supabase.from('leads').select('id, site_id, email, message, created_at')
    .eq('site_id', siteId).ilike('email', esc(key)).gte('created_at', from)
    .order('created_at', { ascending: true }).limit(50)
  if (error) throw new Error(`same-customer lookup: ${error.message}`)
  if (!leads?.length) return null
  const sessions = leads.map((l) => quoteSessionId(String(l.id)))
  const { data: rows, error: e2 } = await supabase.from('chat_logs').select('session_id, role, message, created_at')
    .in('session_id', sessions).in('role', [CRM_NOT_A_LEAD_ROLE, CRM_STAGE_ROLE, LEAD_STATUS_ROLE])
    .order('created_at', { ascending: true }).order('id', { ascending: true }).limit(1000)
  if (e2) throw new Error(`same-customer lookup (stages): ${e2.message}`)
  // The pipeline's fold: newest crm_stage wins; a legacy lead_status counts only when it is not a crm_stage mirror.
  const stage = new Map<string, string>()
  const spam = new Map<string, boolean>()
  const stageAt = new Set((rows ?? []).filter((r) => r.role === CRM_STAGE_ROLE).map((r) => `${r.session_id}|${r.created_at}`))
  for (const r of rows ?? []) {
    if (r.role === CRM_NOT_A_LEAD_ROLE) { const m = parseNotALead(r.message); if (m) spam.set(r.session_id, m.spam) }
    else if (r.role === CRM_STAGE_ROLE) { const s = parseCrmStage(r.message); if (s) stage.set(r.session_id, s.stage) }
    else if (r.role === LEAD_STATUS_ROLE && !stageAt.has(`${r.session_id}|${r.created_at}`)) {
      const m = stageFromLeadStatus(parseLeadStatus(r.message)?.status); if (m) stage.set(r.session_id, m)
    }
  }
  const prior: PriorLead[] = leads.map((l) => {
    const sid = quoteSessionId(String(l.id))
    return { id: String(l.id), siteId: l.site_id, email: l.email, at: String(l.created_at), source: leadSource(l.message), notALead: spam.get(sid) === true, stage: stage.get(sid) ?? 'new' }
  })
  return sameCustomerTarget(siteId, key, arrivalAt, prior)
}

/** A note on the lead's timeline, written by the merge. */
export async function writeSameCustomerNote(sessionId: string, siteId: string, body: string): Promise<void> {
  const n: CrmNoteEntry = { id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`, body, author: SAME_CUSTOMER_ACTOR, at: new Date().toISOString() }
  await supabase.from('chat_logs').insert({ session_id: sessionId, site_id: siteId, role: CRM_NOTE_ROLE, message: JSON.stringify(n) })
}
