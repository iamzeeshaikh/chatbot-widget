// Pure part of lib/callerid.ts (no I/O), so the test runs without a database.

/** Which match the popup leads with. A named lead the member may open, then any
 *  named lead, then the newest they may open, then the newest. A nameless lead
 *  opened by an earlier call never hides the customer's real one. */
export function pickPrimary<T extends { name: string; canOpen: boolean }>(matches: T[]): T | null {
  return matches.find((m) => m.name && m.canOpen) ?? matches.find((m) => m.name)
    ?? matches.find((m) => m.canOpen) ?? matches[0] ?? null
}
