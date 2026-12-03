// A message the server wrote, made safe to print in ZeeDesk.
//
// The API routes are shared with another desk, and a few of their error
// sentences name that desk or its address. Nothing on a ZeeDesk screen may
// show either, so server text goes through here before it is displayed: the
// name and the address are swapped for neutral words, and a message that
// still carries the name in any form (an internal id, another address) is
// dropped for the plain sentence the screen supplies.

const OTHER_ADDRESS = /(?:https?:\/\/)?chat\.zeeops\.dev(?:\/[^\s"')]*)?/gi
// The name standing on its own, not as part of an id, an address or an email.
const OTHER_NAME = /(^|[^\w.@/-])(?:the\s+)?zee\s?ops(?![\w@/-]|\.\w)/gi
const ANY_TRACE = /zee[\s._-]?ops/i

export function serverText(text: unknown, fallback: string): string {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (!raw) return fallback
  const clean = raw
    .replace(OTHER_ADDRESS, 'this app')
    .replace(OTHER_NAME, (_m, before: string, at: number) => `${before}${at === 0 && !before ? 'This app' : 'this app'}`)
  return ANY_TRACE.test(clean) ? fallback : clean
}
