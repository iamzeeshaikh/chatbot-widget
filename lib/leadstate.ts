// The authoritative current stage + owner for a set of leads.
//
// Lives here rather than in a route because three callers need the same answer:
// the bulk endpoint's "before" (for the timeline's `previous` and for Undo) and
// search's result enrichment. A second copy would be a second chance to get the
// legacy fallback below wrong.
//
// Deliberately mirrors loadPipeline's fold rather than just reading the newest
// crm_stage row: a lead moved before the CRM existed has only a legacy
// lead_status row, and the pipeline shows it as (say) Contacted. Reading
// crm_stage alone would call that lead "new", which would write a false
// `previous` into the timeline and make Undo restore a stage it was never in.
// The stagePairAt guard is the same one loadPipeline uses to ignore the mirror
// row written alongside a real stage change.

import { supabase, fetchAllPagesSerial } from './supabase'
import { chunks } from './bulk'
import { CRM_STAGE_ROLE, isCrmStage, parseCrmStage, stageFromLeadStatus, type CrmStage } from './crm'
import { LEAD_STATUS_ROLE, parseLeadStatus } from './leadstatus'
import { ASSIGNMENT_ROLE } from './assignment'

export interface LeadState { stage: CrmStage; owner: string | null }

export async function currentStateForIds(ids: string[]): Promise<Map<string, LeadState>> {
  const out = new Map<string, { stage: CrmStage; owner: string | null }>()
  for (const id of ids) out.set(id, { stage: 'new', owner: null })

  for (const chunk of chunks(ids, 200)) {
    // Paged: a busy lead carries 150+ assignment rows, so 200 leads can hold
    // well over the 1,000 rows one response returns — and oldest-first, the
    // rows left out are the newest, i.e. the current stage and owner.
    const rows = await fetchAllPagesSerial<{ session_id: string; role: string; message: string; created_at: string }>(() => supabase
      .from('chat_logs')
      .select('session_id, role, message, created_at')
      .in('session_id', chunk)
      .in('role', [CRM_STAGE_ROLE, LEAD_STATUS_ROLE, ASSIGNMENT_ROLE])
      .order('created_at', { ascending: true }).order('id', { ascending: true }), 100000)
    const stagePairAt = new Set<string>()
    for (const r of rows) if (r.role === CRM_STAGE_ROLE) stagePairAt.add(`${r.session_id}|${r.created_at}`)

    // Ascending, so the last row per session wins — the same fold the pipeline
    // and the conversations list use.
    for (const r of rows) {
      const cur = out.get(r.session_id)
      if (!cur) continue
      if (r.role === CRM_STAGE_ROLE) {
        const s = parseCrmStage(r.message)
        if (s && isCrmStage(s.stage)) cur.stage = s.stage
      } else if (r.role === LEAD_STATUS_ROLE) {
        if (stagePairAt.has(`${r.session_id}|${r.created_at}`)) continue
        const mapped = stageFromLeadStatus(parseLeadStatus(r.message)?.status)
        if (mapped) cur.stage = mapped
      } else {
        const email = (r.message ?? '').trim()
        cur.owner = email || null
      }
    }
  }
  return out
}

/**
 * The current stage per session from ascending crm_stage + lead_status rows,
 * with the moment it was set: the same fold as currentStateForIds and the
 * pipeline (legacy lead_status fallback; the lead_status mirror written in
 * the same instant as a crm_stage row is ignored). For callers that already
 * hold the rows, such as the tier report and billing, so the rule exists once.
 */
export function foldStageRows(rows: { session_id: string; role: string; message: string; created_at: string }[]): Map<string, { stage: CrmStage; at: string }> {
  const stagePairAt = new Set<string>()
  for (const r of rows) if (r.role === CRM_STAGE_ROLE) stagePairAt.add(`${r.session_id}|${r.created_at}`)
  const out = new Map<string, { stage: CrmStage; at: string }>()
  for (const r of rows) {
    if (r.role === CRM_STAGE_ROLE) {
      const s = parseCrmStage(r.message)
      if (s && isCrmStage(s.stage)) out.set(r.session_id, { stage: s.stage, at: String(r.created_at) })
    } else if (r.role === LEAD_STATUS_ROLE) {
      if (stagePairAt.has(`${r.session_id}|${r.created_at}`)) continue
      const mapped = stageFromLeadStatus(parseLeadStatus(r.message)?.status)
      if (mapped) out.set(r.session_id, { stage: mapped, at: String(r.created_at) })
    }
  }
  return out
}
