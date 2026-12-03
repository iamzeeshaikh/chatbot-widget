// PayPal's "paid for your invoice" mail → the right sports lead. The shapes
// below are the real ones that went unmatched on 2 Dec 2026 (invoice 0669):
// the code sits only inside a link, the lead holds the short payer link, and
// the lead has no name. Run: npm run test:paypalpaid
import { invoiceCodes, invoiceNumbersIn, matchPayment, parsePaypalPaid, sameName } from '../lib/paypalpaid.ts'

let failed = 0
const ok = (cond: boolean, what: string) => { if (!cond) { failed++; console.error('FAIL', what) } }

const CODE = 'INV2-ABCD-12EF-GH34-JK56'
const subject = 'Test Payer paid for your invoice number 0669'
const text = "Example Jerseys, you received a $1,495.00 USD payment.\nHi Example Jerseys,\nYou've received a $1,495.00 USD payment for your invoice\nTransaction ID 1AB23456CD789012E Invoice No 0669\nView Your Invoice\nCustomer Test Payer"
const html = `<a href="https://www.paypal.com/invoice/details/${CODE}?v=1&amp;link_ref=details_${CODE.toLowerCase()}">View Your Invoice</a>`

// The code is read from the link, not only from the visible text.
ok(invoiceCodes(text).length === 0, 'the visible text has no code')
const p = parsePaypalPaid(subject, text, html)
ok(!!p && p.payer === 'Test Payer' && p.invoiceNumber === '0669' && p.amount === 1495 && p.currency === 'USD', 'payer, number and amount are read')
ok(!!p && p.codes.length === 1 && p.codes[0] === CODE, 'the code inside the link is read once')
ok(parsePaypalPaid('Fwd: ' + subject, text, html)?.invoiceNumber === '0669', 'a forward reads the same')
ok(parsePaypalPaid('Your weekly summary', 'nothing here') === null, 'another mail is not a payment')

// The payer link a lead keeps is the same code in short form.
ok(invoiceCodes('https://www.paypal.com/invoice/p/#ABCD12EFGH34JK56')[0] === CODE, 'short payer link → the long code')
ok(invoiceCodes('paypal.com/invoice/p#abcd12efgh34jk56')[0] === CODE, 'short link, lower case, no slash')
ok(invoiceCodes(`${CODE} and https://www.paypal.com/invoice/p/#ABCD12EFGH34JK56`).length === 1, 'both forms are one code')
ok(invoiceCodes('https://www.paypal.com/invoice/p/#SHORT').length === 0, 'a broken link is not a code')

const lead = { leadId: 'lead-1', siteId: 'californiasoccer' }
const byCode = new Map(invoiceCodes('{"kind":"link","url":"https://www.paypal.com/invoice/p/#ABCD12EFGH34JK56"}').map((c) => [c, lead]))
ok(matchPayment(p!, byCode, [])?.how === 'invoice link', 'mail link meets the saved payer link')
ok(matchPayment(p!, byCode, [])?.leadId === 'lead-1', 'and it is that lead')

// No link saved: the invoice number in one lead's notes is enough …
ok(invoiceNumbersIn('PayPal invoice 0669 for USD 1,495.00 created (50% advance).')[0] === '0669', 'number read from a note')
ok(invoiceNumbersIn('PayPal invoice number 0670 and PayPal invoice #0671').join() === '0670,0671', 'other wordings')
ok(invoiceNumbersIn('Payment received $1,495.00 · Invoice 0669').length === 0, 'the job\'s own note is not evidence')
const one = new Map([['0669', [lead]]])
ok(matchPayment(p!, new Map(), [], one)?.how === 'invoice number', 'unique number matches')
// … but the same number on two leads matches nothing.
const two = new Map([['0669', [lead, { leadId: 'lead-2', siteId: 'baseballjerseys' }]]])
ok(matchPayment(p!, new Map(), [], two) === null, 'a number on two leads matches nothing')
ok(matchPayment(p!, new Map(), [], new Map([['0669', [lead, lead]]]))?.leadId === 'lead-1', 'the same lead twice is still one lead')

// Name + amount stays the last resort, unique only.
const refs = [{ ...lead, name: 'Test Payer', amounts: [1495] }]
ok(matchPayment(p!, new Map(), refs)?.how === 'name + amount', 'name + amount still works')
ok(matchPayment(p!, new Map(), [...refs, { leadId: 'lead-3', siteId: 'x', name: 'Test Payer', amounts: [1495] }]) === null, 'two candidates match nothing')
ok(matchPayment(p!, new Map(), [{ ...lead, name: '', amounts: [1495] }]) === null, 'a lead with no name is not guessed')
ok(sameName('Test Payer', 'payer test') && !sameName('Test Payer', 'Test Other'), 'names compare by words')

if (failed) { console.error(`${failed} failed`); process.exit(1) }
console.log('paypalpaid: all passed')
