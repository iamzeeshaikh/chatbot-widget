// Who an email on a lead may go to (lib/recipients.ts): To, Cc and Bcc for an
// admin, an agent, and an agent who may not see contacts.
// Run: npm run test:recipients
import assert from 'node:assert/strict'
import { parseRecipients, resolveBcc, resolveRecipients, isCompanyAddress, MAX_PER_FIELD, type RecipientRules } from '../lib/recipients'

let n = 0
const eq = (a: unknown, b: unknown, what: string) => { assert.deepEqual(a, b, what); n++ }
const refused = (r: ReturnType<typeof resolveRecipients>, part: string, what: string) => {
  assert.equal(r.ok, false, what); if (!r.ok) assert.ok(r.error.includes(part), `${what}: "${r.error}" should mention "${part}"`); n++
}

// ── parsing what was typed ──────────────────────────────────────────────────
eq(parseRecipients('a@shop.com, b@shop.com'), { ok: true, list: ['a@shop.com', 'b@shop.com'] }, 'commas')
eq(parseRecipients('a@shop.com; b@shop.com\nc@shop.com'), { ok: true, list: ['a@shop.com', 'b@shop.com', 'c@shop.com'] }, 'semicolons and new lines')
eq(parseRecipients('Jane Doe <Jane@Shop.com>'), { ok: true, list: ['Jane@Shop.com'] }, 'name and angle brackets')
eq(parseRecipients('a@shop.com, A@SHOP.com'), { ok: true, list: ['a@shop.com'] }, 'the same address twice is once')
eq(parseRecipients(''), { ok: true, list: [] }, 'empty')
eq(parseRecipients(null), { ok: true, list: [] }, 'null')
eq(parseRecipients('a@shop.com, not-an-address'), { ok: false, bad: 'not-an-address' }, 'a typo is named')
eq(parseRecipients('a@shop').ok, false, 'no top-level domain')
eq(parseRecipients('a b@shop.com').ok, false, 'a space inside')
eq(parseRecipients('a@shop.com\r\nBcc: evil@x.com').ok, false, 'a header smuggled on a new line is not an address')
eq(parseRecipients('"a@shop.com"').ok, false, 'quotes are refused, not sent')

// ── company addresses ───────────────────────────────────────────────────────
eq(isCompanyAddress('zack@theburgerboxes.com', 'zack@kraftboxpack.com'), true, 'a site domain')
eq(isCompanyAddress('lead@shopcardboardboxes.com', 'zack@kraftboxpack.com'), true, 'the team domain')
eq(isCompanyAddress('Zack@KraftBoxPack.com', 'zack@kraftboxpack.com'), true, 'own login, any case')
eq(isCompanyAddress('zack.private@gmail.com', 'zack@kraftboxpack.com'), false, 'a private address is not')
eq(isCompanyAddress('me@gmail.com', 'me@gmail.com'), true, 'own login even when it is a Gmail one')
eq(isCompanyAddress('other@gmail.com', 'me@gmail.com'), false, 'but not the rest of Gmail')

const agent: RecipientRules = { isAdmin: false, canSee: true, lead: 'buyer@shop.com', member: 'zack@kraftboxpack.com' }
const admin: RecipientRules = { ...agent, isAdmin: true }
const masked: RecipientRules = { ...agent, canSee: false }

// ── an agent ────────────────────────────────────────────────────────────────
eq(resolveRecipients({ to: 'buyer@shop.com' }, agent), { ok: true, to: ['buyer@shop.com'], cc: [], bcc: [] }, 'the lead alone')
eq(resolveRecipients({ to: '' }, agent), { ok: true, to: ['buyer@shop.com'], cc: [], bcc: [] }, 'an empty To still goes to the lead')
eq(resolveRecipients({ to: 'someone@else.com' }, { ...agent, known: ['someone@else.com'] }), { ok: true, to: ['buyer@shop.com', 'someone@else.com'], cc: [], bcc: [] }, 'replying to a person on the thread: the lead is added, first')
eq(resolveRecipients({ to: 'buyer@shop.com', cc: 'purchasing@shop.com' }, agent), { ok: true, to: ['buyer@shop.com'], cc: ['purchasing@shop.com'], bcc: [] }, 'Cc the customer\'s colleague')
eq(resolveRecipients({ to: 'buyer@shop.com', cc: 'zack@kraftboxpack.com' }, agent), { ok: true, to: ['buyer@shop.com'], cc: ['zack@kraftboxpack.com'], bcc: [] }, 'Cc your own email (the CSR request)')
eq(resolveRecipients({ to: 'buyer@shop.com', bcc: 'zack@theburgerboxes.com, teamlead@kraftboxpack.com' }, agent), { ok: true, to: ['buyer@shop.com'], cc: [], bcc: ['zack@theburgerboxes.com', 'teamlead@kraftboxpack.com'] }, 'Bcc yourself and a team lead')
eq(resolveRecipients({ to: 'buyer@shop.com, Purchasing <purchasing@shop.com>' }, agent), { ok: true, to: ['buyer@shop.com', 'purchasing@shop.com'], cc: [], bcc: [] }, 'an extra To at the customer\'s company')
eq(resolveRecipients({ to: 'buyer@shop.com', cc: 'designer@agency.com' }, { ...agent, known: ['Designer@Agency.com'] }), { ok: true, to: ['buyer@shop.com'], cc: ['designer@agency.com'], bcc: [] }, 'Cc someone the customer copied')
refused(resolveRecipients({ to: 'buyer@shop.com', cc: 'zack.private@gmail.com' }, agent), 'zack.private@gmail.com', 'Cc a private address: refused by name')
refused(resolveRecipients({ to: 'buyer@shop.com, zack.private@gmail.com' }, agent), 'zack.private@gmail.com', 'extra To to a private address: refused')
refused(resolveRecipients({ to: 'buyer@shop.com', bcc: 'zack.private@gmail.com' }, agent), 'Bcc', 'Bcc a private address: refused')
refused(resolveRecipients({ to: 'buyer@shop.com', bcc: 'purchasing@shop.com' }, agent), 'Bcc', 'Bcc is company only, not even the customer\'s colleague')
refused(resolveRecipients({ to: 'buyer@shop.com', bcc: 'designer@agency.com' }, { ...agent, known: ['designer@agency.com'] }), 'Bcc', 'Bcc is company only, not even someone on the thread')
refused(resolveRecipients({ to: 'buyer@shop.com', cc: 'oops' }, agent), 'oops', 'a typo in Cc is named')
refused(resolveRecipients({ to: 'buyer@shop.com' }, { ...agent, lead: '' }), 'no email address', 'a lead with no address')
// An old lead with two addresses in the one field: both are the lead.
eq(resolveRecipients({ to: 'buyer@shop.com, owner@shop.org' }, { ...agent, lead: 'buyer@shop.com, owner@shop.org' }), { ok: true, to: ['buyer@shop.com', 'owner@shop.org'], cc: [], bcc: [] }, 'two addresses on file')
refused(resolveRecipients({ to: 'x' }, { ...agent, lead: 'not an address' }), 'not a valid', 'a broken address on file is said, not sent')
// The agent cannot take the lead OFF the email.
eq(resolveRecipients({ to: 'zack@kraftboxpack.com' }, agent), { ok: true, to: ['buyer@shop.com', 'zack@kraftboxpack.com'], cc: [], bcc: [] }, 'typing only yourself in To still writes to the lead')
// One copy each.
eq(resolveRecipients({ to: 'buyer@shop.com', cc: 'BUYER@shop.com, zack@kraftboxpack.com', bcc: 'zack@kraftboxpack.com' }, agent), { ok: true, to: ['buyer@shop.com'], cc: ['zack@kraftboxpack.com'], bcc: [] }, 'no address twice across the fields')
refused(resolveRecipients({ to: 'buyer@shop.com', cc: Array.from({ length: MAX_PER_FIELD + 1 }, (_, i) => `p${i}@shop.com`).join(',') }, agent), 'up to', 'too many in one field')

// ── an agent who may not see contacts ───────────────────────────────────────
eq(resolveRecipients({ to: '••••••', cc: 'zack@kraftboxpack.com', bcc: 'zack@kraftboxpack.com' }, masked), { ok: true, to: ['buyer@shop.com'], cc: [], bcc: [] }, 'the lead only: no copy that would reveal the address')
refused(resolveRecipients({ to: '••••••' }, { ...masked, lead: '' }), 'no email address', 'masked and no address')

// ── an admin ────────────────────────────────────────────────────────────────
eq(resolveRecipients({ to: 'supplier@factory.cn', cc: 'anyone@gmail.com', bcc: 'me@gmail.com' }, admin), { ok: true, to: ['supplier@factory.cn'], cc: ['anyone@gmail.com'], bcc: ['me@gmail.com'] }, 'an admin writes to anyone')
refused(resolveRecipients({ to: '' }, admin), 'recipient is required', 'an admin still needs a recipient')
refused(resolveRecipients({ to: 'nope' }, admin), 'nope', 'an admin\'s typo is named')

// ── Bcc alone (bot draft, price quote) ──────────────────────────────────────
const who = { isAdmin: false, canSee: true, member: 'zack@kraftboxpack.com' }
eq(resolveBcc('zack@kraftboxpack.com; lead@theburgerboxes.com', who), { ok: true, bcc: ['zack@kraftboxpack.com', 'lead@theburgerboxes.com'] }, 'agent: company addresses')
eq(resolveBcc('', who), { ok: true, bcc: [] }, 'empty')
eq(resolveBcc('buyer@shop.com, zack@kraftboxpack.com', { ...who, taken: ['Buyer@shop.com'] }), { ok: true, bcc: ['zack@kraftboxpack.com'] }, 'already a To or Cc: not twice')
eq(resolveBcc('private@gmail.com', who).ok, false, 'agent: outside address refused')
eq(resolveBcc('nope', who).ok, false, 'typo refused')
eq(resolveBcc('private@gmail.com', { ...who, isAdmin: true }), { ok: true, bcc: ['private@gmail.com'] }, 'admin: anyone')
eq(resolveBcc('zack@kraftboxpack.com', { ...who, canSee: false }), { ok: true, bcc: [] }, 'contacts hidden: none')

// ── the message handed to Gmail ─────────────────────────────────────────────
{
  const { buildMime } = await import('../lib/gmail')
  const base = { from: 'zack@theburgerboxes.com', to: 'buyer@shop.com', subject: 'Hello', body: 'Hi' }
  const head = (raw: string) => raw.split('\r\n\r\n')[0].split('\r\n')
  const plain = head(buildMime(base, '<1@x>'))
  eq(plain.some((l) => /^(Cc|Bcc):/i.test(l)), false, 'no Cc or Bcc header unless asked')
  const full = head(buildMime({ ...base, to: 'buyer@shop.com, purchasing@shop.com', cc: 'zack@kraftboxpack.com', bcc: 'lead@kraftboxpack.com' }, '<1@x>'))
  eq(full.includes('To: buyer@shop.com, purchasing@shop.com'), true, 'two To addresses in one header')
  eq(full.includes('Cc: zack@kraftboxpack.com'), true, 'Cc header')
  eq(full.includes('Bcc: lead@kraftboxpack.com'), true, 'Bcc header (Gmail delivers to it and strips it)')
  eq(full.filter((l) => /^Bcc:/i.test(l)).length, 1, 'one Bcc header')
  const inj = head(buildMime({ ...base, bcc: 'a@x.com\r\nX-Evil: 1' }, '<1@x>'))
  eq(inj.some((l) => l.startsWith('X-Evil')), false, 'a new line in Bcc cannot add a header')
}

console.log(`recipients: ${n} checks passed`)
