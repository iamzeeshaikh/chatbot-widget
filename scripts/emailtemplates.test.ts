// Email templates (lib/emailtemplates.ts): placeholders, who sees which
// template, what may be saved, and that no built-in states a price.
// Run: npm run test:emailtemplates
import assert from 'node:assert/strict'
import {
  BUILTIN_TEMPLATES, TEMPLATE_VARS, cleanTemplate, fillTemplate, firstNameOf, parseTemplateRow, templateProblem,
  templatesFor, unfilledVars, MAX_TEMPLATE_BODY, MAX_TEMPLATE_NAME, type TemplateRow,
} from '../lib/emailtemplates'
import { priceIn } from '../lib/botprice'
import { CRM_ROLES } from '../lib/crm'
import { ownLeadsMayCall } from '../lib/ownleads'

let n = 0
const eq = (a: unknown, b: unknown, what: string) => { assert.deepEqual(a, b, what); n++ }
const ok = (v: unknown, what: string) => { assert.ok(v, what); n++ }

// ── first name ──────────────────────────────────────────────────────────────
eq(firstNameOf('Madeline Albert'), 'Madeline', 'first word')
eq(firstNameOf('  madeline  '), 'madeline', 'trimmed')
eq(firstNameOf('Albert, Madeline'), 'Albert', 'trailing comma dropped')
eq(firstNameOf('lriwt03@gmail.com'), '', 'an email address is not a name')
eq(firstNameOf('12345'), '', 'a number is not a name')
eq(firstNameOf(''), '', 'empty')
eq(firstNameOf(null), '', 'null')

// ── filling ─────────────────────────────────────────────────────────────────
const vars = { first_name: 'Madeline', product: 'custom vinyl record sleeves', site: 'Packaging Bee', agent: 'Zack Brown' }
eq(fillTemplate('Hello {first_name}, your {product} from {site}. {agent}', vars), 'Hello Madeline, your custom vinyl record sleeves from Packaging Bee. Zack Brown', 'all four')
eq(fillTemplate('Hello {First_Name}, { product }', vars), 'Hello Madeline, custom vinyl record sleeves', 'case and inner spaces')
eq(fillTemplate('{product} and {product}', vars), 'custom vinyl record sleeves and custom vinyl record sleeves', 'every occurrence')
eq(fillTemplate('Hello {first_name},', { ...vars, first_name: '' }), 'Hello there,', 'no name: "Hello there,"')
eq(fillTemplate('Your {product} from {agent}', { site: 'Packaging Bee' }), 'Your {product} from {agent}', 'no value: the placeholder stays, to be replaced by hand')
eq(fillTemplate('Size {length} x {width}', vars), 'Size {length} x {width}', 'braces that are not placeholders are left alone')
eq(fillTemplate('{product}', { product: '  ' }), '{product}', 'white space is not a value')
eq(fillTemplate('{product}', { product: '{agent}' }), '{agent}', 'a value is not filled again')
eq(unfilledVars('Your {product} from {agent} and {Product}'), ['{product}', '{agent}'], 'left-over placeholders, each once')
eq(unfilledVars('Hello Madeline, size {length}'), [], 'nothing left over')
eq(unfilledVars(fillTemplate('Hello {first_name}, {site}', { site: 'Packaging Bee' })), [], 'a filled text has none')

// ── the built-in set ────────────────────────────────────────────────────────
ok(BUILTIN_TEMPLATES.length >= 5 && BUILTIN_TEMPLATES.length <= 6, 'five or six built-ins')
eq(new Set(BUILTIN_TEMPLATES.map((t) => t.id)).size, BUILTIN_TEMPLATES.length, 'unique ids')
for (const t of BUILTIN_TEMPLATES) {
  eq(priceIn(`${t.subject}\n${t.body}`), null, `"${t.name}" states no price`)
  eq(templateProblem(t), null, `"${t.name}" could be saved`)
  const filled = fillTemplate(`${t.subject}\n${t.body}`, vars)
  eq(unfilledVars(filled), [], `"${t.name}" fills completely`)
  ok(!/[{}]/.test(filled), `"${t.name}" leaves no stray brace`)
  ok(t.body.startsWith('Hello {first_name},') && t.body.endsWith('Warm regards,'), `"${t.name}" greets and signs off (the signature is added on send)`)
  ok(!/\b(free shipping|discount|% off|business days|guarantee)/i.test(t.body), `"${t.name}" promises nothing a site has not promised`)
  ok(!/written quote/i.test(t.body) && !/[—–]/.test(t.body), `"${t.name}" wording`)
  ok(t.name.length <= MAX_TEMPLATE_NAME && t.body.length <= MAX_TEMPLATE_BODY, `"${t.name}" fits the limits`)
}
for (const want of ['follow-up', 'details', 'sample', 'payment', 'thank-you']) ok(BUILTIN_TEMPLATES.some((t) => t.id === `builtin-${want}`), `has ${want}`)
eq([...TEMPLATE_VARS], ['first_name', 'product', 'site', 'agent'], 'the four placeholders')

// ── what may be saved ───────────────────────────────────────────────────────
eq(templateProblem({ name: '', subject: '', body: 'Hi' }) !== null, true, 'needs a name')
eq(templateProblem({ name: 'A', subject: '', body: '' }) !== null, true, 'needs a message')
eq(templateProblem({ name: 'A', subject: '', body: 'Hello {first_name}, any questions?' }), null, 'a plain message is fine')
for (const priced of ['Our boxes start at $0.45 per unit.', 'It is £120 for 500.', 'We can offer 10% off this week.']) {
  ok(/price/.test(templateProblem({ name: 'A', subject: '', body: priced }) ?? ''), `refused: ${priced}`)
}
ok(/price/.test(templateProblem({ name: 'A', subject: 'Yours for $99', body: 'Hello' }) ?? ''), 'a price in the subject is refused too')
eq(templateProblem({ name: 'A', subject: '', body: 'The size is 4 x 4 x 2 inches and we need 500 of them.' }), null, 'sizes and quantities are not prices')
eq(cleanTemplate({ name: '  Second   follow-up ', subject: 7, body: 'a\r\nb  ' }), { name: 'Second follow-up', subject: '', body: 'a\nb' }, 'cleaned')
eq(cleanTemplate({ name: 'x'.repeat(200), subject: '', body: 'y'.repeat(9000) }).name.length, MAX_TEMPLATE_NAME, 'name cut')
eq(cleanTemplate({ name: 'x', subject: '', body: 'y'.repeat(9000) }).body.length, MAX_TEMPLATE_BODY, 'body cut')

// ── who sees what ───────────────────────────────────────────────────────────
const row = (p: Partial<TemplateRow> & { id: string }): TemplateRow => ({ workspace: 'packaging', scope: 'shared', name: p.id, subject: '', body: 'Hello', by: 'admin@x.com', at: '2026-12-17T00:00:00Z', ...p })
const zack = { workspace: 'packaging', email: 'Zack@KraftBoxPack.com' }
const names = (rows: TemplateRow[], who = zack) => templatesFor(rows, who).map((t) => `${t.scope}:${t.name}`)
const builtins = BUILTIN_TEMPLATES.map((t) => `shared:${t.name}`)
eq(names([]), builtins, 'nothing stored: the built-in set')
eq(names([row({ id: 'a', name: 'Rush order' }), row({ id: 'b', scope: 'mine', owner: 'zack@kraftboxpack.com', name: 'My nudge' })]), [...builtins, 'shared:Rush order', 'mine:My nudge'], 'built-ins, shared, then mine')
eq(names([row({ id: 'b', scope: 'mine', owner: 'steve@kraftboxpack.com', name: 'Steve only' })]), builtins, "a colleague's own template is not mine")
eq(names([row({ id: 'a', workspace: 'sports', name: 'Sports one' })]), builtins, "another dashboard's shared template is not shown")
eq(names([row({ id: 'a', name: 'Old name' }), row({ id: 'a', name: 'New name' })]), [...builtins, 'shared:New name'], 'the newest save wins')
eq(names([row({ id: 'a', name: 'Gone' }), row({ id: 'a', name: 'Gone', deleted: true })]), builtins, 'a deleted template is gone')
eq(names([row({ id: 'b', scope: 'mine', owner: 'zack@kraftboxpack.com', name: 'Mine' }), row({ id: 'b', scope: 'mine', owner: 'zack@kraftboxpack.com', name: 'Mine', deleted: true })]), builtins, 'my own, deleted')
// An admin edits a built-in, then another admin hides one.
const edited = templatesFor([row({ id: 'builtin-follow-up', name: 'Follow-up', body: 'Hello {first_name}, edited.' })], zack)
eq(edited.length, BUILTIN_TEMPLATES.length, 'an edited built-in replaces it, it does not add one')
eq(edited.find((t) => t.id === 'builtin-follow-up')?.body, 'Hello {first_name}, edited.', 'the edit is what shows')
eq(names([row({ id: 'builtin-thank-you', name: 'Thank you', deleted: true })]), builtins.filter((x) => x !== 'shared:Thank you'), 'a hidden built-in is hidden')
eq(names([row({ id: 'builtin-thank-you', name: 'Thank you', deleted: true })], { workspace: 'sports', email: 'a@b.com' }), builtins, 'but only on that dashboard')
// An agent's own row can never replace a shared template by using its id.
eq(templatesFor([row({ id: 'a', name: 'Shared' }), row({ id: 'a', scope: 'mine', owner: 'zack@kraftboxpack.com', name: 'Hijack', body: 'x' })], zack).filter((t) => t.id === 'a').map((t) => t.name), ['Shared'], 'id borrowed by an own row: ignored')
eq(names([row({ id: 'builtin-follow-up', scope: 'mine', owner: 'zack@kraftboxpack.com', name: 'Mine with a built-in id' })]).filter((x) => x === 'shared:Follow-up').length, 1, 'an own row cannot hide a built-in')

// ── stored rows ─────────────────────────────────────────────────────────────
eq(parseTemplateRow('not json'), null, 'junk')
eq(parseTemplateRow(JSON.stringify({ id: 'a', name: 'A', body: 'B' })), null, 'no workspace: refused')
eq(parseTemplateRow(JSON.stringify({ id: 'a', workspace: 'packaging', scope: 'mine', name: 'A', body: 'B' })), null, 'an own template with no owner: refused')
eq(parseTemplateRow(JSON.stringify({ id: 'a', workspace: 'packaging', scope: 'mine', owner: ' Zack@X.com ', name: 'A', body: 'B' }))?.owner, 'zack@x.com', 'owner lower-cased')

// ── plumbing that must not be forgotten ─────────────────────────────────────
ok((CRM_ROLES as readonly string[]).includes('crm_email_template'), 'the role is registered, so it can never reach a transcript')
ok(ownLeadsMayCall('/api/email-templates'), 'own-leads members can use templates')

console.log(`emailtemplates: ${n} checks passed`)
