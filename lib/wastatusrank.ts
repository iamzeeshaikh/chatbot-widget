// Should a WhatsApp delivery report (Meta Cloud API line) be written?
//
// Every report is a new crm_wa_out row that repeats the message (newest row per
// message id wins on read). Meta sends the same "delivered" twice and sends
// reports out of order ("read" before "delivered"), so writing every report
// left 2–4 rows per message (one message read as sent three times in the raw
// rows; the customer got it once — one Meta id) and a late "delivered" pulled a
// "Read" message back to "Delivered". A report is written only when it moves
// the message forward. A failure is always written: it is the one that matters.

const RANK: Record<string, number> = { queued: 0, accepted: 0, sending: 0, sent: 1, delivered: 2, read: 3 }

export function shouldRecordWaStatus(current: string | undefined | null, next: string): boolean {
  if (next === 'failed' || next === 'undelivered') return current !== next
  if (current === 'failed' || current === 'undelivered') return false
  const n = RANK[next]
  if (n === undefined) return false
  return n > (RANK[current ?? ''] ?? -1)
}
