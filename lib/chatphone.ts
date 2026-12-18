// The phone number (and hours) the website chat gives a visitor who asks
// "what number can I call you on" (lib/chatnumber.ts). Server only.
//
// The LIVE site comes first: the number its own pages link as tel:. Several
// hand-written site prompts still carry a number the site no longer shows
// (thefoodtrays' CONTACT line says 503-358-0443, its homepage 503-461-4788),
// and the visitor must be given the number they can see on the page. The
// prompt's CONTACT line is the fallback, and its hours are used either way
// (no site states hours in a machine-readable place). No number found = null,
// and the reply then says there is no number to give here and offers email.
//
// Cached per site for 6 hours in-process; a failed fetch is retried after 10
// minutes. Only a number question ever reads it, so it costs nothing per chat.

import { SITE_DOMAINS } from './sitedomains'
import { contactFacts, telFromHtml, type ContactFacts } from './chatnumber'

const TTL_MS = 6 * 60 * 60 * 1000
const cache = new Map<string, { at: number; facts: ContactFacts }>()

export async function chatContactFacts(siteId: string, sitePrompt: string): Promise<ContactFacts> {
  const hit = cache.get(siteId)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.facts
  const fromPrompt = contactFacts(sitePrompt)
  const domain = SITE_DOMAINS[siteId] ?? null
  let tel: string | null = null
  let fetched = false
  if (domain) {
    try {
      const res = await fetch(`https://${domain}/`, {
        headers: { 'User-Agent': 'ZeeOpsAssistant/1.0 (+https://chat.zeeops.dev)' },
        signal: AbortSignal.timeout(4000), redirect: 'follow',
      })
      if (res.ok) { tel = telFromHtml(await res.text()); fetched = true }
    } catch { /* the prompt's line stands in */ }
  }
  const facts: ContactFacts = { phone: tel ?? fromPrompt.phone, hours: fromPrompt.hours }
  cache.set(siteId, { at: fetched ? Date.now() : Date.now() - TTL_MS + 10 * 60 * 1000, facts })
  return facts
}
