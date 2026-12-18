// npm run test:spamcheck — the spam check's decision rules (lib/spamcheckcore.ts).
export {}
const { decideSpam, parseSpamVerdict, isMachineMark } = await import('../lib/spamcheckcore.ts')
let fail = 0
const eq = (name: string, got: unknown, want: unknown) => { if (got !== want) { fail++; console.log(`FAIL ${name}: got ${String(got)}, want ${String(want)}`) } }
const v = (kind: string, sure: boolean, reason = 'x') => parseSpamVerdict(JSON.stringify({ kind, sure, reason }))

eq('bad json', parseSpamVerdict('nope'), null)
eq('unknown kind', parseSpamVerdict('{"kind":"robot","sure":true}'), null)
eq('sure is strict', parseSpamVerdict('{"kind":"scam","sure":"yes"}')?.sure, false)

// Sure junk with nothing buyer-like is marked.
eq('sure seo pitch', decideSpam({ verdict: v('marketing_pitch', true, 'Link building pitch.'), text: 'I handle guest posting and link building for brands.', wordingFlag: true }).decision, 'mark')
eq('sure scam', decideSpam({ verdict: v('scam', true, 'Advance-fee fraud.'), text: 'I would like to invest into a charity project, kindly reply fast', wordingFlag: false }).decision, 'mark')
eq('sure job seeker', decideSpam({ verdict: v('job_seeker', true, 'Asks for warehouse work.'), text: 'Looking for warehouse work in Sydney', wordingFlag: false }).decision, 'mark')
// Never marked: customer, not sure, no answer.
eq('customer', decideSpam({ verdict: v('customer', true), text: 'Quote for 500 mailer boxes 10x8x4', wordingFlag: false }).decision, 'keep')
eq('customer but wording flags', decideSpam({ verdict: v('customer', true), text: 'free seo audit? also 500 boxes', wordingFlag: true }).decision, 'possible')
eq('junk not sure', decideSpam({ verdict: v('supplier_pitch', false), text: 'We are a factory', wordingFlag: false }).decision, 'possible')
eq('no answer, wording flag', decideSpam({ verdict: null, text: 'link building', wordingFlag: true }).decision, 'possible')
eq('no answer', decideSpam({ verdict: null, text: 'hello', wordingFlag: false }).decision, 'keep')
eq('unsure', decideSpam({ verdict: v('unsure', true), text: 'hello', wordingFlag: false }).decision, 'keep')
// A sure junk verdict whose reason says they ask us for a price stays a lead (Wessex, 3 Dec).
eq('reason asks price', decideSpam({ verdict: v('supplier_pitch', true, 'A packaging supplier requesting a quote for 10,000 mailers.'), text: 'We are a packaging company, please quote 10,000 mailers', wordingFlag: false }).decision, 'possible')
// Buyer words without the pitch's own words: only a guess.
eq('buyer words', decideSpam({ verdict: v('not_for_us', true, 'Misdirected.'), text: 'We need 2,000 boxes 12 x 10 x 4 for our shop', wordingFlag: false }).decision, 'possible')
// A factory quoting its own MOQ is still a pitch.
eq('factory moq', decideSpam({ verdict: v('supplier_pitch', true, 'Cap factory offering its products.'), text: 'We are a professional manufacturer of caps, MOQ 50 pcs, factory-direct prices', wordingFlag: true }).decision, 'mark')

eq('tag is not a buyer', decideSpam({ verdict: v('scam', true, 'Advance-fee fraud.'), text: '[Custom Quote] Direct email to info@x.com (not a website form). Subject: KINDLY REPLY FAST I would like to invest into a charity project', wordingFlag: false }).decision, 'mark')
eq('form quote word still counts', decideSpam({ verdict: v('not_for_us', true, 'Wrong business.'), text: '[Custom Quote] Customer Name A Message Please quote 300 pallets', wordingFlag: false }).decision, 'possible')
// A real customer paying an invoice, read by the model as a scam (Prime Supplies, 10 Dec 2026).
eq('customer paying', decideSpam({ verdict: v('scam', true, 'Invoice fraud asking for bank details.'), text: '[Custom Quote] Direct email to info@x.com.au (not a website form). Subject: PRIME: Bank Details Required - Purchase Order 320120805 Could you please send us your bank details, and I will process payment for Invoice # 1615.', wordingFlag: true }).decision, 'possible')
// Our own agent writing to a customer about their order (Packaging Bee, Dec 2026).
eq('own agent to customer', decideSpam({ verdict: v('not_for_us', true, 'Another company to its customer.'), text: 'Hi Caroline, I sincerely apologize for the delay in delivering your order', wordingFlag: false }).decision, 'possible')
eq('machine marks', isMachineMark('zeeops-spam-check'), true)
eq('filter mark', isMachineMark('zeeops-bot'), true)
eq('person mark', isMachineMark('ron@theproductboxes.com'), false)

if (fail) process.exit(1)

// ZeeOps: a person's mark (an agent's email) is final; sports is never read.
eq('agent mark is a person', isMachineMark('samir@zeecustomboxes.com'), false)
const { asksUsForPrice } = await import('../lib/spamcheckcore.ts')
eq('reason asks price', asksUsForPrice('The sender asks for a price on mailer boxes.'), true)
eq('reason pitch', asksUsForPrice('An SEO agency offering backlinks.'), false)
const { SPAM_CHECK_SITES } = await import('../lib/spamcheckcore.ts')
const { SPORTS_SITES, ZEEDESK_SITES } = await import('../lib/workspaces.ts')
eq('ZeeDesk sites are read', ZEEDESK_SITES.every((s: string) => SPAM_CHECK_SITES.includes(s)), true)
eq('no sports site is read', SPAM_CHECK_SITES.some((s: string) => (SPORTS_SITES as readonly string[]).includes(s)), false)
eq('sure scam marks', decideSpam({ verdict: v('scam', true, 'Fake domain expiry notice.'), text: 'Your domain zeecustomboxes.com expires today, renew at this link', wordingFlag: false }).decision, 'mark')
eq('unsure stays a lead', decideSpam({ verdict: v('marketing_pitch', false, 'Maybe SEO.'), text: 'Hello, quick question about your site', wordingFlag: false }).decision, 'possible')
if (fail) process.exit(1)
console.log('spamcheck: all checks passed')
