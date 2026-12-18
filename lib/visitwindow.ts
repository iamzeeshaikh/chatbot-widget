// The Visitors history date filter (packaging + ZeeDesk, 18 Dec 2026).
//
// The history has always been "the last 7 days". The filter lets an agent pick
// any Karachi day range instead, but never a LONGER one: the span is clamped to
// HISTORY_MAX_DAYS so a pick costs no more rows than the old fixed window did.
// Pure, so the route and the test agree.
import { pktCustomRange, pktDayKey, type ReportRange } from './datetime'

export const HISTORY_MAX_DAYS = 7
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** Whole days from a to b inclusive ("2026-12-01".."2026-12-07" = 7). */
function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000) + 1
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
}

/**
 * The window to read for ?from=&to= (Karachi YYYY-MM-DD, inclusive), or null
 * when neither is given (the caller keeps its rolling 7 days). A bad or
 * reversed pair is null too; `to` past today is today; a span over the
 * maximum keeps the LAST HISTORY_MAX_DAYS days of it (`clamped`).
 */
export function historyWindow(fromDay: string | null, toDay: string | null, now: Date = new Date()):
  (ReportRange & { fromDay: string; toDay: string; clamped: boolean }) | null {
  if (!fromDay && !toDay) return null
  const today = pktDayKey(now)
  let to = toDay && DAY.test(toDay) ? toDay : today
  if (to > today) to = today
  let from = fromDay && DAY.test(fromDay) ? fromDay : to
  if (from > to) return null
  let clamped = false
  if (daysBetween(from, to) > HISTORY_MAX_DAYS) { from = addDays(to, -(HISTORY_MAX_DAYS - 1)); clamped = true }
  const r = pktCustomRange(from, to)
  return r ? { ...r, fromDay: from, toDay: to, clamped } : null
}
