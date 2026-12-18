// "What number can I call you on?" — answered with the site's own phone and
// hours (ported from WizPack lib/handoff.ts, 17 Dec 2026, owner). A visitor who
// asked for OUR number used to get a generic reply or a promise that the team
// would be in touch. A request that WE call THEM, or to speak to a person, is
// not a number question (wantsPerson wins) and is left to the normal reply.
//
// Pure: no database, no network. `npm run test:chatnumber`.

const PERSON = String.raw`(?:agents?|persons?|people|humans?|human being|representatives?|reps?|operators?|advisors?|advisers?|consultants?|specialists?|sales\s?(?:person|people|man|woman|rep|reps|team|staff|agent|manager)|managers?|staff|someone|somebody|some one|anyone|a member of (?:your|the) team|your team|the team|team member|customer (?:service|support|care)|support team|owner)`
const WANTS: RegExp[] = [
  // "live agent", "real person", "human agent", "an actual human"
  /\b(?:live|real|human|actual)\s+(?:agents?|persons?|people|humans?(?!\s+hair)|representatives?|reps?|operators?|support|chat|being|sales\s?(?:person|rep|team)|someone|somebody|staff|advisors?)\b/i,
  // "talk to someone", "speak with an agent", "connect me to your team"
  new RegExp(String.raw`\b(?:talk|talking|speak|speaking|chat|chatting|connect|connected|transfer|transferred|put me through|pass me|hand me|forward me)\b[^.?!\n]{0,30}?\b(?:to|with|over to|through to)\b[^.?!\n]{0,20}?\b${PERSON}\b`, 'i'),
  // "can I get a human", "I need an agent", "is there a person I can ..."
  new RegExp(String.raw`\b(?:need|want|get|have|prefer|is there|are there|any)\b\s+(?:me\s+)?(?:an?|the|some|any)?\s*(?:live|real|human|actual)?\s*(?:agents?|humans?|human being|representatives?|operators?|sales\s?(?:person|rep|agent))\b`, 'i'),
  // Calls
  /\b(?:call|phone|ring)\s+me\b|\bcall\s?-?\s?back\b|\bgive (?:me|us) a (?:call|ring)\b|\b(?:can|could|will|would|have|get|let)\s+(?:you|someone|somebody|some one|an agent|a person|your team|the team)\s+(?:please\s+)?(?:to\s+)?(?:call|phone|ring)\b|\b(?:like|want|need|prefer|request|arrange|schedule|book)\s+(?:a|an|to have a)\s+(?:phone |quick |video |zoom )?call\b/i,
  // "not a bot", "no robots", "don't want to talk to AI", "stop the bot"
  /\b(?:not|no|don'?t want|do not want|stop|without|instead of|rather than|tired of|hate)\b[^.?!\n]{0,25}?\b(?:bots?|robots?|chat\s?bots?|a\.?i\.?(?!\s*(?:files?|format|artwork|vector|logo|design|version))|virtual assistant)\b/i,
  // "agent please", "human pls", "representative!"
  /\b(?:agent|human|person|representative|operator)\s*(?:please|pls|plz)\b|\bplease\b[^.?!\n]{0,12}\b(?:an? )?(?:agent|human|representative|operator)\b/i,
  // Spanish, French, German, Italian, Portuguese
  /\bhablar\s+con\s+(?:una?\s+)?(?:persona|agente|alguien|humano|representante|asesor|vendedor)\b|\b(?:agente|persona|asesor)\s+(?:en vivo|humano|humana|real)\b/i,
  /\bparler\s+(?:à|a|avec)\s+(?:une?\s+|quelqu'?\s?)?(?:personne|agent|un|humain|conseiller|conseillère|vendeur|responsable)\b|\b(?:agent|conseiller)\s+(?:humain|réel|en direct)\b|\bune?\s+(?:vraie\s+personne|vrai\s+humain)\b/i,
  /\bmit\s+(?:einem|einer|jemandem?)\s*(?:echten\s+)?(?:menschen|mitarbeiter(?:in)?|person|berater(?:in)?)?\s*(?:sprechen|reden|telefonieren)\b|\bechten?\s+(?:menschen|mitarbeiter|person)\b|\brückruf\b|\brueckruf\b/i,
  /\bparlare\s+con\s+(?:una?\s+)?(?:persona|operatore|operatrice|agente|qualcuno|umano)\b|\boperatore\s+(?:umano|reale)\b/i,
  /\bfalar\s+com\s+(?:uma?\s+)?(?:pessoa|atendente|agente|alguém|alguem|humano)\b|\batendente\s+(?:humano|real)\b/i,
  // Roman Urdu / Hindi
  /\b(?:insaan|insan|banday|bande|banda|agent|kisi|numainde|numainda|admi|aadmi|sales\s?wale?)\s+se\s+baa?t\b|\bbaa?t\s+kar(?:ni|na|wa|a)\b[^.?!\n]{0,20}\b(?:insaan|insan|agent|banday|bande|kisi|team)\b|\bcall\s+kar(?:o|ein|en|do|dein|den|lo|wa)\b|\bmujhe?\s+call\b/i,
]
// A bare one- or two-word message: "agent", "live chat", "real person".
const BARE = /^(?:an? )?(?:live |real |human |sales )?(?:agent|human|person|representative|rep|operator|live chat|live support|support agent|customer service|customer support)[.!?]*$/i


// ── 1b. "What number can I call you on?" ────────────────────────────────────
// 17 Dec 2026 (owner): a visitor who asked "what number can I call you on" was
// told "I have passed your request to our team", because any "can I call you"
// counted as asking for a person. They asked for OUR number: they get it, with
// the hours, from the site's CONTACT line. Only a request that WE call THEM,
// or to speak to a person, is a hand-off.
const US = String.raw`(?:you|u|ya|you guys|you all|y'?all|your (?:team|office|company|store|shop|sales team|customer service)|the (?:team|office|company|store|shop)|someone|somebody|some one|anyone|them|your people|uu?s\b)`
const CALL = String.raw`(?:call|cal|calll|phone|fone|ring|telephone|dial)`
const NUMBER = String.raw`(?:(?:phone|fone|telephone|tel|contact|mobile|cell|landline|office|whatsapp|whats app|helpline|customer (?:service|care|support))\s*(?:number|numbr|nmber|numer|nubmer|no\.?|num|#|line)|number|numbr|nmber|numer|nubmer|helpline|hotline|phone line|tel\.? no\.?|ph\.? no\.?|digits)`
const ASKS_NUMBER: RegExp[] = [
  // "can I call you", "could we ring your office", "how do I phone you", "am I able to call someone"
  new RegExp(String.raw`\b(?:can|could|may|might|should|shall|do|how do|how can|how could|where do|where can|am i able to|are we able to|is it possible to|possible to|ok(?:ay)? (?:if i|to)|alright (?:if i|to)|able to|want to|wanna|like to|love to|prefer to|rather|need to|going to|gonna|let me|best way to|way to|easier to|quicker to)\b[^.?!\n]{0,24}?\b(?:just\s+|simply\s+|directly\s+|quickly\s+)?(?:give\s+${US}\s+a\s+(?:call|ring|bell|buzz)|${CALL}\s+(?:up\s+)?${US})(?![a-z])`, 'i'),
  // "what number can I call", "which number do I ring you on", "a number I can call"
  new RegExp(String.raw`\b${NUMBER}\b[^.?!\n]{0,30}?\b(?:i|we|one|to)\s+(?:can\s+|could\s+|should\s+|do\s+|would\s+|may\s+|need to\s+)?(?:${CALL}|reach|contact|use|get you|get hold|speak)\b`, 'i'),
  new RegExp(String.raw`\b(?:can|could|do|should|may)\s+(?:i|we)\s+(?:${CALL}|reach you|contact you)\b[^.?!\n]{0,30}?\b${NUMBER}\b`, 'i'),
  // "what's your number", "your phone number?", "do you have a phone number", "contact number please", "any number to call"
  new RegExp(String.raw`\b(?:what(?:'?s| is| was| are)?|wats|whats|which|where(?:'?s| is)?|give me|send me|share|tell me|need|want|get|have|got|any|is there|there a)\b[^.?!\n]{0,30}?\b(?:your|ur|yr|the|a|an|company'?s?|office|store'?s?|shop'?s?|business|sales|support)\s+(?:best\s+|direct\s+|main\s+|uk\s+|us\s+|local\s+|free\s?phone\s+|toll[- ]?free\s+)?${NUMBER}(?![a-z])`, 'i'),
  new RegExp(String.raw`^(?:and\s+|ok\s+|okay\s+|so\s+|hi[,.!]?\s+|hello[,.!]?\s+|hey[,.!]?\s+|please\s+|pls\s+)?(?:your|ur|yr)?\s*(?:(?:phone|fone|telephone|tel|contact|mobile|cell|landline|office|whatsapp|helpline|customer (?:service|care|support))\s*(?:number|numbr|nmber|numer|nubmer|no\.?|num|#|line))\s*(?:please|pls|plz)?[?.!]*$`, 'i'),
  new RegExp(String.raw`\b(?:your|ur|yr)\s+(?:best\s+|direct\s+|main\s+)?${NUMBER}(?![a-z])\s*(?:please|pls|plz)?\s*\??$`, 'i'),
  // "do you have a phone / a phone line / a helpline", "are you on the phone", "is there a helpline"
  /\b(?:do you|have you|you got|is there|are there|any)\b[^.?!\n]{0,20}?\b(?:a |an |any )?(?:phone|telephone|helpline|hotline|landline|phone line|freephone|toll[- ]?free)\b(?!\s*(?:case|cases|box|boxes|cover|covers|holder|holders|packaging|sleeve|sleeves|stand|stands|accessor|charger))/i,
  // "what time can I call", "when can I ring you", "are you open for calls", "phone hours"
  new RegExp(String.raw`\b(?:when|what time|what times|what hours|which hours|until when|till when)\b[^.?!\n]{0,24}?\b(?:i|we)\b[^.?!\n]{0,12}?\b${CALL}\b`, 'i'),
  /\b(?:phone|calling|call|telephone)\s+(?:hours|times|lines? open)\b|\b(?:lines?|phones?)\s+(?:are\s+)?open\b/i,
  // Roman Urdu: "aap ka number kya hai", "number de do", "kis number pe call karun"
  /\b(?:aap|ap|tum|tumhara|apka|aapka)\s?(?:ka|ke|ki)?\s+(?:phone |contact |whatsapp )?(?:number|no)\b|\b(?:number|no)\s+(?:kya|kia|bata|bta|de|dy|do|send|bhej)\b|\bkis\s+(?:number|no)\s+(?:pe|par|per)\s+call\b/i,
]
// The visitor's OWN number, or asking us to do the calling: never a number question.
const CALL_THEM = /\b(?:call|phone|ring|text|whats\s?app|reach|contact)\s+me\b|\bcall\s?-?\s?back\b|\bgive (?:me|us) a (?:call|ring|bell|buzz)\b|\b(?:my|our)\s+(?:phone\s+|mobile\s+|cell\s+|contact\s+|whatsapp\s+)?(?:number|no\.?|mobile|cell|phone)\s+(?:is|:|=)|\b(?:reach|get|contact|call|ring|phone) (?:me|us) (?:on|at)\b|\b(?:mujhe?|hamein|humein)\s+call\b|\bcall\s+kar(?:o|ein|en|do|dein|den|lo|wa)\b/i

/**
 * True when the visitor asks for OUR phone number, how or when to call us, or
 * whether they may call us: answered with the site's own phone and hours, not
 * with a hand-off. False as soon as the message also asks us to call them or
 * to speak to a person (wantsPerson wins: on 8 Dec a buyer who asked for a
 * live agent three times was only ever given a phone number).
 */
export function asksOurNumber(text: string | null | undefined): boolean {
  const t = String(text ?? '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()
  if (!t || t.length > 2000) return false
  if (CALL_THEM.test(t)) return false
  if (!ASKS_NUMBER.some((re) => re.test(t))) return false
  return !wantsPerson(t)
}

/** True when the visitor's message asks for a person, a live agent or a call. */
export function wantsPerson(text: string | null | undefined): boolean {
  const t = String(text ?? '').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim()
  if (!t || t.length > 2000) return false
  if (BARE.test(t)) return true
  if (WANTS.some((re) => re.test(t))) return true
  // Their own number left with a word about calling ("ring 07700 900123 after
  // 5", "you can phone on +1 718 395 8979"): a call back, unless the message
  // is a question about OUR number that merely quotes one.
  if (callbackPhone(t) && /\b(?:call|calls|ring|callback)\b/i.test(t) && !ASKS_NUMBER.some((re) => re.test(t))) return true
  return false
}

// ── The site's own phone and hours ──────────────────────────────────────────
export interface ContactFacts { phone: string | null; hours: string | null }
/**
 * The phone number and hours written on the site's CONTACT line (the site's
 * prompt; "CONTACT (…): phone +1 …; email …; address …; hours …."). Nothing is
 * invented: a site with no phone or no hours there gives null.
 */
export function contactFacts(sitePrompt: string | null | undefined): ContactFacts {
  const line = String(sitePrompt ?? '').split('\n').find((l) => /^\s*CONTACT\b/.test(l)) ?? ''
  const body = line.replace(/^\s*CONTACT\s*(?:\([^)]*\))?\s*:?\s*/, '')
  let phone: string | null = null, hours: string | null = null
  // ZeeOps prompts separate the parts with commas ("CONTACT: email info@…, phone (503) 461-4788, WhatsApp …"),
  // WizPack's with semicolons: both are read.
  for (const part of body.split(/;|,\s+(?=(?:email|e-mail|phone|tel|telephone|call|whatsapp|hours|opening hours|open|mailing|address)\b)/i).map((x) => x.trim())) {
    const p = part.match(/^(?:phone|tel|telephone|call)\s*:?\s*(.+)$/i)
    if (p && !phone) { const v = p[1].replace(/[.\s]+$/, '').trim(); if (v.replace(/\D/g, '').length >= 7 && !/^\s*(?:none|not shown|n\/a|no )/i.test(v)) phone = v }
    const h = part.match(/^(?:hours|opening hours|open)\s*:?\s*(.+)$/i)
    if (h && !hours) { const v = h[1].replace(/\s*\((?:no office hours shown|contact page)\)/gi, '').replace(/[.\s]+$/, '').trim(); if (v && v.length <= 80) hours = v }
  }
  return { phone, hours }
}
const digitsOf = (s: string) => s.replace(/\D/g, '')
/** Does the reply carry the site's phone number (however it is spaced)? */
export function saysOurNumber(reply: string, phone: string): boolean {
  const want = digitsOf(phone)
  return want.length >= 7 && digitsOf(String(reply ?? '').replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, ' ')).includes(want)
}
const saysHours = (reply: string, hours: string) => {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]+/g, '')
  return norm(reply).includes(norm(hours)) || (/24\s*\/\s*7/.test(hours) && /24\s*\/\s*7|24 hours|around the clock/i.test(reply))
}
/** The fixed sentence that gives the number (and hours when the site states them). */
export function ourNumberLine(f: ContactFacts): string {
  if (!f.phone) return ''
  return `You can call us on ${f.phone}.${f.hours ? ` Our hours: ${f.hours}.` : ''}`
}
/** Added for the one reply that answers "what number can I call you on". */
export function numberTurnNote(f: ContactFacts): string {
  if (!f.phone) return `

— RIGHT NOW —
The customer is asking for our phone number or how to call us. No phone number is written above for this site: say you do not have a phone number to give here, give the email address written above if there is one, and offer to take their name and email so the team can contact them. Never invent a number. No price.`
  return `

— RIGHT NOW —
The customer is asking for OUR phone number, or how or when they can call us. They are not asking for a call back. Answer directly: give the phone number exactly as written above (${f.phone})${f.hours ? ` and our hours exactly as written above (${f.hours})` : '; no opening hours are written above, so do not state any'}. Then you may offer, in a few words, to keep helping here. Do NOT say you have passed their request to the team, and do not ask them for a phone number. No price.`
}
const SAYS_PASSED = /[^.?!]*\b(?:passed|forwarded|shared|sent)\s+(?:your|this|the)\s+(?:request|details|message|chat|enquiry|inquiry)\b[^.?!]*[.?!]?\s*/gi
/**
 * The reply to a question about our number, made to do its job: the sentence
 * that claims the request was passed to the team is dropped (it was not), and
 * the number (with the hours) is put first when the model left it out.
 */
export function withOurNumber(reply: string, f: ContactFacts): string {
  let t = String(reply ?? '').replace(SAYS_PASSED, ' ').replace(/\s{2,}/g, ' ').trim()
  if (!f.phone) return t
  const missPhone = !saysOurNumber(t, f.phone)
  const missHours = !!f.hours && !saysHours(t, f.hours)
  if (missPhone) t = `${ourNumberLine(f)} ${t}`.trim()
  else if (missHours) t = `${t.replace(/\s+$/, '')} Our hours: ${f.hours}.`
  return t
}

// turns a chat into a lead, and "5000 10000" (two quantities) must not.
export function callbackPhone(text: string | null | undefined): string | null {
  const t = String(text ?? '')
  for (const m of t.matchAll(/(?:\+|\(|\b)\d[\d\s().-]{7,}\d/g)) {
    const raw = m[0].trim()
    const digits = raw.replace(/\D/g, '')
    if (digits.length < 10 || digits.length > 15) continue
    const after = t.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 14)
    if (/^\s*(?:boxes|box|pcs|pieces|units|unit|qty|bags|sleeves|cups|labels|stickers|mm|cm|inch|inches|in\b|x\b|gsm)/i.test(after)) continue
    const groups = raw.split(/[\s().-]+/).filter(Boolean)
    const plus = raw.startsWith('+')
    const single = groups.length === 1 && digits.length >= 10 && digits.length <= 12
    const leadingZero = /^0\d/.test(digits) && groups.length <= 4
    const nanp = /^\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}$/.test(raw) || /^1[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}$/.test(raw)
    if (plus || single || leadingZero || nanp) return raw
  }
  return null
}

/** "+15034614788" → "+1 (503) 461-4788"; "+447458651107" → "+44 7458 651107"; anything else as given. */
export function formatTel(tel: string): string {
  const d = String(tel ?? '').replace(/[^\d+]/g, '')
  let m = d.match(/^\+?1(\d{3})(\d{3})(\d{4})$/)
  if (m) return `+1 (${m[1]}) ${m[2]}-${m[3]}`
  m = d.match(/^\+44(\d{4})(\d{6})$/)
  if (m) return `+44 ${m[1]} ${m[2]}`
  return d
}

/** The number a site's own page links as tel: most often (a footer number beats a one-off), or null. */
export function telFromHtml(html: string): string | null {
  const count = new Map<string, number>()
  for (const m of String(html ?? '').matchAll(/href=["']tel:([^"']+)["']/gi)) {
    const d = decodeURIComponent(m[1]).replace(/[^\d+]/g, '')
    if (d.replace(/\D/g, '').length < 10 || d.replace(/\D/g, '').length > 15) continue
    count.set(d, (count.get(d) ?? 0) + 1)
  }
  let best: string | null = null, n = 0
  for (const [k, v] of count) if (v > n) { best = k; n = v }
  return best ? formatTel(best) : null
}
