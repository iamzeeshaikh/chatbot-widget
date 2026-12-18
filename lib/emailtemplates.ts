// Email templates for the composer (CSR request, 17 Dec 2026).
//
// Two kinds: SHARED ones every agent on a dashboard sees (the built-in set
// below plus any an admin adds, edits or hides) and an agent's OWN ("save this
// as my template"). Inserting one fills the message, and the subject when the
// template has one, with the lead's details put in place of the placeholders.
//
// NO DDL: like signatures and site contacts (lib/signature.ts) they are
// chat_logs control rows on the reserved `zeeops-crm` site, one row per save,
// newest row per id winning; a delete is a row too, so nothing is ever lost.
//
// NO PRICES: a template is a canned message that goes to many customers, so
// it may never state a price (owner's rule; lib/botprice.ts is the one
// detector). A price belongs in the price quote, typed for that customer.
//
// Pure: no database here (lib/emailtemplatesload.ts reads and writes).
import { priceIn } from './botprice'
import { htmlToPlain, sanitizeHtml } from './richtext'

export const CRM_EMAIL_TEMPLATE_ROLE = 'crm_email_template'
export const EMAIL_TEMPLATE_SESSION = 'zeeops-crm-email-templates'

export const MAX_TEMPLATE_NAME = 60
export const MAX_TEMPLATE_SUBJECT = 200
export const MAX_TEMPLATE_BODY = 5000
/** The formatted copy of a template (tables, colours): markup is far longer than its words. */
export const MAX_TEMPLATE_HTML = 60_000
/** How many of their own an agent can keep, and how many shared a dashboard. */
export const MAX_TEMPLATES_EACH = 40

export interface EmailTemplate {
  id: string
  name: string
  /** '' = leave the subject as it is. */
  subject: string
  body: string
  /** The same message with its formatting (a table, colours, a list), when it
   *  was saved with any: sanitised on save and again on read. */
  html?: string
  scope: 'shared' | 'mine'
  /** One of the set below, as shipped (an admin's edit of one is not). */
  builtin?: boolean
}

/** A stored revision. `owner` is set on an agent's own; `workspace` on every row. */
export interface TemplateRow extends EmailTemplate {
  workspace: string
  owner?: string
  by: string
  at: string
  deleted?: boolean
}

// ── placeholders ────────────────────────────────────────────────────────────
export const TEMPLATE_VARS = ['first_name', 'product', 'site', 'agent'] as const
export type TemplateVar = (typeof TEMPLATE_VARS)[number]
export const TEMPLATE_VAR_HELP: Record<TemplateVar, string> = {
  first_name: "the customer's first name",
  product: 'the product they asked about',
  site: "the website's name",
  agent: 'your name',
}
const VAR = new RegExp(`\\{\\s*(${TEMPLATE_VARS.join('|')})\\s*\\}`, 'gi')

/** "Madeline Albert" -> "Madeline"; an email address or nothing -> ''. */
export function firstNameOf(name: string | null | undefined): string {
  const first = String(name ?? '').trim().split(/\s+/)[0] ?? ''
  if (!first || first.includes('@') || !/\p{L}/u.test(first)) return ''
  return first.replace(/[,;:]+$/, '')
}

/**
 * The text with every placeholder we have a value for filled in. A customer
 * with no name is greeted "Hello there,". A placeholder with no value (no
 * product on the lead, no name on the agent's signature) is LEFT as it is:
 * the composer will not send while one is still in the message, so a customer
 * never receives "{product}".
 */
export function fillTemplate(text: string, vars: Partial<Record<TemplateVar, string>>): string {
  return String(text ?? '').replace(VAR, (whole, key: string) => {
    const k = key.toLowerCase() as TemplateVar
    const v = (vars[k] ?? '').trim()
    if (v) return v
    return k === 'first_name' ? 'there' : `{${k}}`
  })
}

/** The placeholders still in a text, each once, as written for the agent: ["{product}"]. */
export function unfilledVars(text: string): string[] {
  const out = new Set<string>()
  for (const m of String(text ?? '').matchAll(VAR)) out.add(`{${m[1].toLowerCase()}}`)
  return [...out]
}

// ── saving ──────────────────────────────────────────────────────────────────
const clean = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '')

export function cleanTemplate(raw: { name?: unknown; subject?: unknown; body?: unknown; html?: unknown }): { name: string; subject: string; body: string; html?: string } {
  // Formatting is kept only when there is some: a plain template stays the
  // text it always was. Too long a copy is left out rather than cut in half.
  const html = typeof raw.html === 'string' && raw.html.length <= MAX_TEMPLATE_HTML ? sanitizeHtml(raw.html).trim() : ''
  const formatted = /<(table|b|strong|i|em|u|s|a|ul|ol)\b|<(span|div|p|li|td|th)\s+style=/i.test(html)
  return {
    name: clean(raw.name, MAX_TEMPLATE_NAME).replace(/\s+/g, ' '),
    subject: clean(raw.subject, MAX_TEMPLATE_SUBJECT).replace(/\s+/g, ' '),
    body: clean(raw.body, MAX_TEMPLATE_BODY),
    ...(formatted ? { html } : {}),
  }
}

const escHtml = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** `fillTemplate` for the formatted copy: a value goes in as words, never as markup. */
export function fillTemplateHtml(html: string, vars: Partial<Record<TemplateVar, string>>): string {
  const safe: Partial<Record<TemplateVar, string>> = {}
  for (const k of TEMPLATE_VARS) if (vars[k]) safe[k] = escHtml(String(vars[k]).trim())
  return fillTemplate(html, safe)
}

/** Why this cannot be saved as a template, or null. */
export function templateProblem(t: { name: string; subject: string; body: string; html?: string }): string | null {
  if (!t.name) return 'Give the template a name.'
  if (!t.body) return 'Write the message first: an empty template cannot be saved.'
  // The formatted copy is read too: a price in a table cell is still a price.
  const price = priceIn(`${t.subject}\n${t.body}`) || (t.html ? priceIn(htmlToPlain(t.html)) : null)
  if (price) return `A template cannot state a price ("${price}"). Take it out; prices go in the price quote for each customer.`
  return null
}

export function newTemplateId(): string {
  return `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

export function parseTemplateRow(message: string | null | undefined): TemplateRow | null {
  try {
    const o = JSON.parse(String(message ?? ''))
    if (!o || typeof o.id !== 'string' || !o.id || typeof o.workspace !== 'string') return null
    const scope = o.scope === 'mine' ? 'mine' : 'shared'
    const owner = typeof o.owner === 'string' ? o.owner.trim().toLowerCase() : ''
    if (scope === 'mine' && !owner) return null
    return {
      id: o.id, workspace: o.workspace, scope, owner: owner || undefined,
      ...cleanTemplate(o), by: typeof o.by === 'string' ? o.by : '', at: typeof o.at === 'string' ? o.at : '',
      deleted: o.deleted === true || undefined,
    }
  } catch { return null }
}

/**
 * What one member sees: the built-in set (unless an admin on their dashboard
 * edited or hid one), their dashboard's shared templates, and their own.
 * `rows` oldest first; the newest row per id wins. Another dashboard's rows
 * and another agent's own templates never appear.
 */
export function templatesFor(rows: TemplateRow[], who: { workspace: string; email: string }): EmailTemplate[] {
  const me = who.email.trim().toLowerCase()
  const latest = new Map<string, TemplateRow>()
  for (const r of rows) {
    if (r.workspace !== who.workspace) continue
    if (r.scope === 'mine' && r.owner !== me) continue
    // An id belongs to whoever first used it: an agent's own row can never
    // replace a shared template (or a colleague's) by borrowing its id.
    const prev = latest.get(r.id)
    if (prev && (prev.scope !== r.scope || prev.owner !== r.owner)) continue
    latest.set(r.id, r)
  }
  const shared: EmailTemplate[] = []
  for (const b of BUILTIN_TEMPLATES) {
    const over = latest.get(b.id)
    if (over && over.scope === 'shared') { latest.delete(b.id); if (!over.deleted) shared.push(view(over)) } else shared.push(b)
  }
  const stored = [...latest.values()].filter((r) => !r.deleted).map(view)
  const byName = (a: EmailTemplate, b: EmailTemplate) => a.name.localeCompare(b.name)
  return [...shared, ...stored.filter((t) => t.scope === 'shared').sort(byName), ...stored.filter((t) => t.scope === 'mine').sort(byName)]
}

const view = (r: TemplateRow): EmailTemplate => ({ id: r.id, name: r.name, subject: r.subject, body: r.body, ...(r.html ? { html: r.html } : {}), scope: r.scope })

export const isBuiltinId = (id: string) => BUILTIN_TEMPLATES.some((b) => b.id === id)

// ── the built-in set ────────────────────────────────────────────────────────
// Plain, short, and nothing a site has not promised: no price, no discount, no
// delivery time, no free shipping. They end on "Warm regards," because the
// agent's signature is added under the message when it is sent.
const builtin = (id: string, name: string, subject: string, body: string): EmailTemplate =>
  ({ id: `builtin-${id}`, name, subject, body, scope: 'shared', builtin: true })

export const BUILTIN_TEMPLATES: EmailTemplate[] = [
  builtin('follow-up', 'Follow-up', 'Following up on your {product}', [
    'Hello {first_name},',
    '',
    'I wanted to check in on the {product} you asked us about. Do you have any questions I can answer, or is there anything you would like changed before we go ahead?',
    '',
    'If the timing is not right just now, tell me and I will come back to you when it suits you better.',
    '',
    'Warm regards,',
  ].join('\n')),
  builtin('details', 'Ask for size, quantity and artwork', 'A few details for your {product} quote', [
    'Hello {first_name},',
    '',
    'Thank you for getting in touch with {site}. To work out your custom quote for {product}, could you send me:',
    '',
    '- The size you need (length, width and height)',
    '- The quantity you have in mind',
    '- Your artwork or logo, if you have it ready',
    '',
    'If you are not sure about any of these, tell me what will go inside and I will suggest what fits.',
    '',
    'Warm regards,',
  ].join('\n')),
  builtin('artwork', 'Waiting for artwork', 'Your artwork for {product}', [
    'Hello {first_name},',
    '',
    'We are ready to start on your {product} as soon as we have your artwork. Could you send it over when you get a chance? A PDF or AI file is ideal, but send what you have and our designers will tell you if anything else is needed.',
    '',
    'If you would like help with the design, let me know and we will take care of it.',
    '',
    'Warm regards,',
  ].join('\n')),
  builtin('sample', 'Sample request reply', 'Your sample request', [
    'Hello {first_name},',
    '',
    'Thank you for asking about a sample of {product}. I am checking with our production team what we can send you and will confirm the details shortly.',
    '',
    'So I can arrange the right one, could you tell me the size and material you are considering, and the address the sample should go to?',
    '',
    'Warm regards,',
  ].join('\n')),
  builtin('payment', 'Payment received', 'We have received your payment', [
    'Hello {first_name},',
    '',
    'Thank you, your payment has reached us and your order for {product} is confirmed.',
    '',
    'Next, our design team will send you a proof to check. Nothing is printed until you have approved it.',
    '',
    'If you have any questions in the meantime, just reply to this email.',
    '',
    'Warm regards,',
  ].join('\n')),
  builtin('thank-you', 'Thank you', 'Thank you from {site}', [
    'Hello {first_name},',
    '',
    'Thank you for choosing {site} for your {product}. It was a pleasure working with you on this order.',
    '',
    'If anything is not as you expected when it arrives, reply to this email and I will sort it out. And whenever you are ready to reorder, I have your details on file, so it only takes a message.',
    '',
    'Warm regards,',
  ].join('\n')),
]
