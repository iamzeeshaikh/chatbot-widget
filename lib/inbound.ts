// "Somebody we may not know just contacted us on a phone number."
//
// WhatsApp messages, voicemails and answered inbound calls all have to answer
// the same question — whose lead is this? — and all three had their own copy of
// the answer. Three copies is where the next parser fix lands in two of them,
// which is this project's oldest recurring bug, so it lives here once.
//
// The rule:
//   • match on the LAST NINE DIGITS (lib/identity.ts), never the full string —
//     the same line arrives as "+1 213 449 3746", "213-449-3746" and
//     "2134493746" depending on who typed it;
//   • only within this workspace's sites, because a phone number belongs to one
//     business;
//   • no match means a NEW LEAD, not a dropped message. A stranger phoning
//     about uniforms is a lead, and losing them because there was no row to
//     attach the call to is exactly the silent loss the rest of this codebase
//     keeps having to fix.

import { supabase } from './supabase'
import { SITE_DOMAINS } from './sitedomains'
import { siteFromRecentTap } from './callintent'
import { phoneKey } from './identity'
import { quoteSessionId, QUOTE_TAG, isLikelySpamQuote } from './quoteintake'
import { recordIntakeDrop, INTAKE_DROP_ROLE, INTAKE_DROP_SESSION } from './intakedrop'
import { CRM_WA_IN_ROLE, CRM_WA_OUT_ROLE, CRM_NOT_A_LEAD_ROLE } from './crm'
import { CRM_EMAIL_ROLE } from './crmemail'
import { BOT_ACTOR } from './quotebotcore'
import { workspaceSites, type Workspace } from './workspaces'
import { isBotWaRow } from './whatsapp'

// ── Which SITE did they contact? ────────────────────────────────────────────
// A phone call carries no site. Five websites print the same number, so the
// only thing that could tell them apart is WHICH NUMBER WAS DIALLED — and today
// there is one number, so the honest answer is "we do not know".
//
// This was worse before it was written down: a new caller was filed under the
// first site in the list and the record displayed "Texas Football Uniforms" as
// though it were a fact. A guess presented as data is worse than a blank,
// because nobody goes back and checks it.
//
// TWILIO_SITE_NUMBERS is how that gets fixed for real, without a deploy: buy a
// number per site, point each at the same webhook, and set
//
//   TWILIO_SITE_NUMBERS="texasfootball=+1213…,baseballjerseys=+1424…"
//
// The number Twilio reports in `To` then names the site exactly. Until that
// variable lists a number, an inbound contact is filed on the workspace's first
// site and SAYS SO on the record, so an agent knows the site still has to be
// settled.

/** The sites an inbound contact may be matched against. Scoped to ONE business:
 *  the two workspaces share a Twilio account but not a customer list, and a
 *  packaging caller must never be matched onto a sports lead. */
function sitesOf(workspace: Workspace): string[] {
  return workspaceSites(workspace)
}

/** The site that owns a given business number, or null if we cannot tell. */
export function siteForCalledNumber(to: string | null | undefined, workspace: Workspace): string | null {
  const dialled = String(to || '').replace(/^whatsapp:/, '').replace(/[^\d+]/g, '')
  if (!dialled) return null
  for (const pair of String(process.env.TWILIO_SITE_NUMBERS || '').split(',')) {
    const [site, number] = pair.split('=').map((v) => v.trim())
    if (!site || !number) continue
    if (!sitesOf(workspace).includes(site)) continue
    // Compared on the last nine digits, like every other phone in this codebase
    // — the same line is written +1 213 449 3746 and 2134493746 by different
    // people, and an env var is typed by a person.
    if (phoneKey(number) && phoneKey(number) === phoneKey(dialled)) return site
  }
  return null
}

export interface InboundLead { sessionId: string; siteId: string; created: boolean }

/**
 * Whose lead is this number — WITHOUT creating one.
 *
 * A ringing phone is not yet a lead: a spam call that rings out and is never
 * answered would otherwise leave a record behind every time. So the ring path
 * only looks, and the paths that mean something actually happened (a voicemail,
 * an answered call, a WhatsApp message) are the ones that create.
 */
export async function findLeadByPhone(phone: string, workspace: Workspace): Promise<{ leadId: string; sessionId: string; siteId: string; name: string } | null> {
  const key = phoneKey(String(phone || '').trim())
  if (!key) return null
  // The database finds the candidates; phoneKey below still decides. This used
  // to read "the newest 2000" leads with a number and compare them here — but
  // 1,000 rows is all a response ever holds, so with 2,247 packaging leads
  // carrying a phone (Nov 2026) a customer whose last lead was older than about
  // two months was a stranger: no name on the ringing call, and a second lead
  // opened for their WhatsApp. The pattern is the key's nine digits in order
  // with anything between them, so every spelling of the number matches it.
  const { data: leads } = await supabase.from('leads')
    .select('id, site_id, phone, name')
    .in('site_id', sitesOf(workspace)).ilike('phone', `%${key.split('').join('%')}%`)
    .order('created_at', { ascending: false }).limit(1000)
  const match = (leads ?? []).find((l) => phoneKey(l.phone) === key)
  if (!match) return null
  return { leadId: match.id, sessionId: quoteSessionId(match.id), siteId: match.site_id, name: match.name ?? '' }
}


// Which of this workspace's sites a free-text message claims, by DOMAIN.
export function siteFromMessageText(text: string, workspace: Workspace): string | null {
  const hay = String(text || '').toLowerCase()
  if (!hay) return null
  for (const siteId of sitesOf(workspace)) {
    const domain = SITE_DOMAINS[siteId]
    if (domain && hay.includes(domain.toLowerCase())) return siteId
  }
  return null
}

export async function leadForCaller(
  phone: string,
  workspace: Workspace,
  newLeadMessage: string,
  extra?: {
    name?: string; calledNumber?: string
    /** A number typed on the dial pad (packaging + ZeeDesk): the site of its country, as a labelled placeholder. */
    outbound?: { placeholderSite: string; countryName: string }
  },
): Promise<InboundLead | null> {
  const from = String(phone || '').trim()
  if (!from) return null
  // No number, no lead. A blocked caller arrives as "Anonymous"/"Restricted"
  // or Twilio's +266696687 placeholder ("ANONYMOUS" on a keypad) — a record
  // with a phone of "Anonymous" and a 3-second voicemail is noise, not a lead
  // (2026-09-07). Nothing here can ever be called back.
  const digits = from.replace(/\D/g, '')
  if (digits.length < 7 || digits === '266696687' || /anonymous|restricted|unknown|private/i.test(from)) return null

  const match = await findLeadByPhone(from, workspace)
  if (match) return { sessionId: match.sessionId, siteId: match.siteId, created: false }

  // A factory, freight broker or guest-post seller messaging the shared line
  // is not a lead (owner, 2026-10-22: ZeeOps must stay clean). Same filter as
  // the quote forms; the message is kept as an intake drop, never lost, and
  // their next message from the same number is dropped too instead of
  // opening a record because "ok?" alone looks innocent.
  const pitch = isLikelySpamQuote(newLeadMessage, null)
  if (pitch || await droppedRecently(from)) {
    await recordIntakeDrop({
      siteId: siteForCalledNumber(extra?.calledNumber, workspace) ?? siteFromMessageText(newLeadMessage, workspace) ?? sitesOf(workspace)[0] ?? '',
      reason: 'spam', detail: pitch ? 'whatsapp/call: vendor or spam pitch' : 'whatsapp/call: number dropped before',
      name: extra?.name, phone: from, excerpt: newLeadMessage,
    })
    return null
  }

  const known = siteForCalledNumber(extra?.calledNumber, workspace)
    // Every site's WhatsApp button prefills "Hi <site>! … https://<domain>/",
    // so the FIRST message usually names its own site — a lead about vial
    // boxes was filed on Shop Cardboard Boxes before this read it (owner,
    // 2026-09-05). The domain is matched, never the site's display name:
    // names appear in ordinary sentences, domains do not.
    ?? siteFromMessageText(newLeadMessage, workspace)
  // Still unknown (a CALL carries no text): did somebody tap a tel: link on one
  // of our sites in the last few minutes? A single tap is a good guess and is
  // LABELLED as one; competing taps assert nothing and name the candidates.
  // A dial-pad number with a placeholder site of its own country: nobody tapped
  // anything for an outbound call, so no tap guess is made for it.
  const outbound = !known && extra?.outbound && sitesOf(workspace).includes(extra.outbound.placeholderSite) ? extra.outbound : null
  const tap = known || outbound ? null : await siteFromRecentTap(workspace)
  const guessed = tap?.sure ? tap.siteId : null
  const siteId = known ?? guessed ?? outbound?.placeholderSite ?? sitesOf(workspace)[0]
  if (!siteId) return null
  // Said on the record rather than left to be discovered. Without this line the
  // lead asserts a site nobody chose.
  const caveat = known ? ''
    : outbound ? `\n\nSite not identified — dialled from the dial pad as ${outbound.countryName} number, so it was filed on a site of that country as a placeholder. Please set the right one.`
    : guessed ? `\n\nSite is a BEST GUESS: the ${guessed} site's phone number was tapped moments before this arrived. Please confirm.`
    : tap && tap.candidates.length > 1 ? `\n\nSite not identified — the number was tapped on more than one site around this time (${tap.candidates.join(', ')}), so nothing was assumed and this is a placeholder. Please set the right one.`
    : '\n\nSite not identified — this phone line is shared by every site in this workspace, so it was filed here as a placeholder. Please set the right one.'
  const { data: created } = await supabase.from('leads').insert([{
    site_id: siteId,
    name: extra?.name || null,
    phone: from,
    message: `${QUOTE_TAG}${newLeadMessage}${caveat}`.slice(0, 4000),
  }]).select('id').maybeSingle()
  if (!created?.id) return null
  return { sessionId: quoteSessionId(created.id), siteId, created: true }
}

// Was this number's opening message dropped as a pitch in the last 30 days?
async function droppedRecently(phone: string): Promise<boolean> {
  const key = phoneKey(phone)
  if (!key) return false
  const since = new Date(Date.now() - 30 * 86400_000).toISOString()
  const { data } = await supabase.from('chat_logs').select('id')
    .eq('session_id', INTAKE_DROP_SESSION).eq('role', INTAKE_DROP_ROLE)
    .gte('created_at', since).like('message', `%"phone":"%${key}%`).limit(1)
  return !!data?.length
}

// A pitch that arrives in instalments. The opening WhatsApp is often just
// "Hi" — the guest-posting / factory / SEO pitch comes in the second message,
// after a record already exists (Dream, texasfootball, 5 Nov 2026). So every
// inbound message re-reads the WHOLE conversation while nobody has replied:
// once it reads as somebody selling to us, the lead is marked "not a lead"
// (owner, 2026-11-05: WhatsApp pitches must not count either). Marked, never
// deleted — the same reversible row an agent sets by hand — and only while
// unanswered: a conversation an agent has joined is theirs to judge.
export async function markPitchIfUnanswered(sessionId: string, siteId: string): Promise<boolean> {
  const { data } = await supabase.from('chat_logs').select('role, message')
    .eq('session_id', sessionId)
    .in('role', [CRM_WA_IN_ROLE, CRM_WA_OUT_ROLE, CRM_EMAIL_ROLE, CRM_NOT_A_LEAD_ROLE])
    .order('created_at', { ascending: true }).limit(200)
  const rows = data ?? []
  if (rows.some((r) => (r.role === CRM_WA_OUT_ROLE && !isBotWaRow(r.message)) || r.role === CRM_EMAIL_ROLE || r.role === CRM_NOT_A_LEAD_ROLE)) return false
  const text = rows.filter((r) => r.role === CRM_WA_IN_ROLE).map((r) => {
    try { return String(JSON.parse(r.message ?? '{}').body ?? '') } catch { return '' }
  }).join('\n')
  if (!text.trim() || !isLikelySpamQuote(text, null)) return false
  await supabase.from('chat_logs').insert({
    site_id: siteId, session_id: sessionId, role: CRM_NOT_A_LEAD_ROLE,
    message: JSON.stringify({ spam: true, by: BOT_ACTOR, at: new Date().toISOString(), reason: 'selling to us: vendor, SEO or guest-posting pitch on WhatsApp' }),
  })
  return true
}
