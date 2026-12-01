// Lead quality tiers: the client-safe half (types, labels, parsing, the
// per-lead resolution). Server I/O lives in lib/leadtier.ts.

export type LeadTier = 1 | 2 | 3
export const LEAD_TIERS: readonly LeadTier[] = [1, 2, 3]
export const LEAD_TIER_LABEL: Record<LeadTier, string> = { 1: 'Tier 1', 2: 'Tier 2', 3: 'Tier 3' }
export const LEAD_TIER_HINT: Record<LeadTier, string> = { 1: 'Top quality', 2: 'Second tier', 3: 'Third tier' }
export const MAX_TIER_NOTE = 200

export interface LeadTierMark { tier: LeadTier | null; by: string; at: string; note?: string }

export function isLeadTier(v: unknown): v is LeadTier {
  return v === 1 || v === 2 || v === 3
}

export function parseLeadTier(message: string | null | undefined): LeadTierMark | null {
  if (!message) return null
  try {
    const o = JSON.parse(message)
    if (!o || !(o.tier === null || isLeadTier(o.tier))) return null
    return {
      tier: o.tier, by: typeof o.by === 'string' ? o.by : '', at: typeof o.at === 'string' ? o.at : '',
      note: typeof o.note === 'string' && o.note ? o.note : undefined,
    }
  } catch { return null }
}

/** A lead row's tier from a session map: its own record, or for a chat lead
 *  also its quote-<id> card; the newer mark wins. */
export function tierForLead(
  lead: { id: string; session_id?: string | null },
  marks: Map<string, LeadTierMark & { tier: LeadTier }>,
): (LeadTierMark & { tier: LeadTier }) | null {
  const own = lead.session_id ? marks.get(lead.session_id) : undefined
  const viaQuote = lead.id && !lead.id.startsWith('cap-') ? marks.get(`quote-${lead.id}`) : undefined
  if (own && viaQuote) return viaQuote.at > own.at ? viaQuote : own
  return own ?? viaQuote ?? null
}
