// "All time / Monthly / Daily" on the site cards (owner, 16 Dec 2026 in
// WizPack; ZeeOps + ZeeDesk 18 Dec 2026). Pure and client-safe: day keys are
// Karachi calendar days ('YYYY-MM-DD'), months 'YYYY-MM', as everywhere else.
// Test: npm run test:periodview

export type PeriodView = 'all' | 'month' | 'day'

/** The day before/after a day key. */
export function shiftDay(day: string, by: number): string {
  const t = Date.parse(day + 'T00:00:00Z') + by * 864e5
  return new Date(t).toISOString().slice(0, 10)
}

/** The month before/after a month key. */
export function shiftMonth(ym: string, by: number): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7)
}

/** Last day of a month, as a day key. */
export function monthEnd(ym: string): string {
  const [y, m] = ym.split('-').map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}

/** Inclusive day-key range a view covers; null = all time. */
export function periodRange(view: PeriodView, key: string): { from: string; to: string } | null {
  if (view === 'day' && key) return { from: key, to: key }
  if (view === 'month' && key) return { from: key + '-01', to: monthEnd(key) }
  return null
}

/** Whether a Karachi day key falls in the view. */
export function inPeriod(dayKey: string, view: PeriodView, key: string): boolean {
  const r = periodRange(view, key)
  if (!r) return true
  return !!dayKey && dayKey >= r.from && dayKey <= r.to
}

/** "Thu 18 Dec", "December 2026", "all time". */
export function periodLabel(view: PeriodView, key: string): string {
  if (view === 'day' && key) return new Date(key + 'T12:00:00Z').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  if (view === 'month' && key) return new Date(key + '-15T12:00:00Z').toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return 'all time'
}
