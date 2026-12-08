// Lead priority: the client-safe half (types, labels, parsing). Server I/O
// lives in lib/leadpriority.ts.

export type LeadPriority = 'low' | 'med' | 'high'
export const LEAD_PRIORITIES: readonly LeadPriority[] = ['low', 'med', 'high']
export const LEAD_PRIORITY_LABEL: Record<LeadPriority, string> = { low: 'Low', med: 'Med', high: 'High' }
// Light shades only: globals.css remaps them for the dark theme.
export const LEAD_PRIORITY_STYLE: Record<LeadPriority, string> = {
  low: 'bg-gray-100 border-gray-300 text-gray-700',
  med: 'bg-amber-100 border-amber-300 text-amber-700',
  high: 'bg-red-100 border-red-300 text-red-700',
}

export interface LeadPriorityMark { priority: LeadPriority | null; by: string; at: string }

export function isLeadPriority(v: unknown): v is LeadPriority {
  return v === 'low' || v === 'med' || v === 'high'
}

export function parseLeadPriority(message: string | null | undefined): LeadPriorityMark | null {
  if (!message) return null
  try {
    const o = JSON.parse(message)
    if (!o || !(o.priority === null || isLeadPriority(o.priority))) return null
    return { priority: o.priority, by: typeof o.by === 'string' ? o.by : '', at: typeof o.at === 'string' ? o.at : '' }
  } catch { return null }
}

/** A lead row's priority from a session map: its own record, or for a chat
 *  lead also its quote-<id> card; the newer mark wins. */
export function priorityForLead(
  lead: { id: string; session_id?: string | null },
  marks: Map<string, LeadPriorityMark & { priority: LeadPriority }>,
): (LeadPriorityMark & { priority: LeadPriority }) | null {
  const own = lead.session_id ? marks.get(lead.session_id) : undefined
  const viaQuote = lead.id && !lead.id.startsWith('cap-') ? marks.get(`quote-${lead.id}`) : undefined
  if (own && viaQuote) return viaQuote.at > own.at ? viaQuote : own
  return own ?? viaQuote ?? null
}
