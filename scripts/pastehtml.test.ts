// Pasting keeps formatting: tables, colours, highlights, lists (lib/pastehtml.ts, lib/richtext.ts,
// lib/richformat.ts, lib/emailtemplates.ts). Run: npm run test:pastehtml
//
// The fixtures in scripts/fixtures are clipboard HTML as the programs write it:
//   paste-gmail-chrome.html  a quote template in Gmail's own markup, copied in Chrome (Chrome's
//                            clipboard copy: every computed style inlined on every element)
//   paste-gmail-source.html  the same template as Gmail stores it (what Firefox puts on the clipboard)
//   paste-sheets.html        a range of cells copied from Google Sheets
//   paste-word.html          Word's clipboard copy (mso styles, conditional comments, <o:p>)
//   paste-docs.html          Google Docs (its bold wrapper that is not bold)
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { cleanPaste, hasContent, hasLook, nearestFont, pastedSize, MAX_PASTE_HTML } from '../lib/pastehtml.ts'
import { sanitizeHtml, sanitizeHtmlBasic, htmlToPlain, tablesToText } from '../lib/richtext.ts'
import { cleanBlockStyle, cleanCellStyle, cleanCount, cleanLen, cleanTableStyle, cleanWidth, looseColor } from '../lib/richformat.ts'
import { cleanTemplate, fillTemplateHtml, templateProblem } from '../lib/emailtemplates.ts'
import { draftHtmlToText, hasFormatting } from '../lib/draftrich.ts'
import { parseCrmEmail } from '../lib/crmemail.ts'

const fixture = (name: string) => fs.readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
const count = (html: string, re: RegExp) => (html.match(re) ?? []).length
/** Nothing of the other program's markup may survive, whatever was pasted. */
function assertOwnMarkup(html: string, name: string) {
  assert.ok(!/\s(class|id|dir|lang|on\w+|data-[\w-]+|xmlns)\s*=/i.test(html), `${name}: a foreign attribute survived`)
  assert.ok(!/<(script|style|img|iframe|meta|link|o:p|font|col|colgroup|google-sheets-html-origin|svg|object|form|input)\b/i.test(html), `${name}: a foreign tag survived`)
  assert.ok(!/url\(|expression|position|float|mso-|javascript:|behavior|@import|<!--/i.test(html), `${name}: a foreign style survived`)
  // What is pasted is what is sent: the send sanitiser changes nothing in it.
  assert.equal(sanitizeHtml(html), html, `${name}: the send sanitiser changed the paste`)
}

// ── the CSR's case: a quote template copied from Gmail ───────────────────────
for (const name of ['paste-gmail-chrome.html', 'paste-gmail-source.html']) {
  const out = cleanPaste(fixture(name))
  assertOwnMarkup(out, name)
  assert.equal(count(out, /<table\b/g), 2, `${name}: two price tables`)
  assert.equal(count(out, /<tr>/g), 7, `${name}: 4 + 3 rows`)
  assert.equal(count(out, /<td\b/g), 21, `${name}: 21 cells`)
  // Header cells: coloured background, white bold words, a border, all inline on the cell.
  assert.equal(count(out, /<td style="[^"]*border:1px solid #000000[^"]*background-color:#0b5394;color:#ffffff[^"]*"><b>(Quantity|Price|Unit Price)<\/b><\/td>/g), 3, `${name}: blue header`)
  assert.equal(count(out, /<td style="[^"]*background-color:#38761d;color:#ffffff[^"]*"><b>/g), 3, `${name}: green header`)
  assert.equal(count(out, /<td style="[^"]*border:1px solid #000000[^"]*"/g), 21, `${name}: every cell carries its own border`)
  assert.ok(out.includes('border-collapse:collapse'), name)
  assert.ok(/<td style="[^"]*">£3\.50<\/td>/.test(out), name)
  // The heading line: white on dark, bold.
  assert.ok(/color:#ffffff;background-color:#20124d[^>]*>(<[^>]+>)*&nbsp;Custom Mailer Boxes: Price Quote/.test(out), `${name}: heading`)
  // The three highlights and the coloured text.
  for (const hl of ['#ffff00', '#00ff00', '#00ffff']) assert.ok(out.includes(`background-color:${hl}`), `${name}: highlight ${hl}`)
  assert.ok(/color:#ff0000[^>]*>No die or plate charges/.test(out), `${name}: red text`)
  assert.ok(/font-family:Verdana, Geneva, sans-serif[^>]*color:#0000ff|color:#0000ff[^>]*font-family:Verdana/.test(out), `${name}: another font, blue`)
  assert.ok(out.includes('font-family:Georgia, serif'), `${name}: Georgia`)
  // The bulleted list is a list.
  assert.equal(count(out, /<ul>/g), 1, name); assert.equal(count(out, /<li>/g), 4, name)
  assert.ok(out.includes('<b><u>Option 1: 10 x 8 x 4 in</u></b>'), name)
  // The plain-text half of the email: a table is rows, not one cell per line.
  const text = htmlToPlain(out)
  assert.ok(text.includes('Quantity | Price | Unit Price\n100      | £350  | £3.50\n250      | £500  | £2.00\n500      | £750  | £1.50'), `${name}: text rows\n${text}`)
  assert.ok(text.includes('• Free design support\n• Free shipping to your door'), name)
  // Stored, then read back for the timeline: the same markup.
  const stored = parseCrmEmail(JSON.stringify({ id: 'e_1', sentBy: 'a@x.com', from: 'a@x.com', to: 'c@y.com', subject: 's', body: text, snippet: 's', at: '2026-12-19T10:00:00Z', gmailId: 'g', threadId: 't', messageId: 'm', html: out }))
  assert.equal(stored?.html, out, `${name}: the timeline shows what was sent`)
}

// ── a range of cells from a spreadsheet becomes a table ──────────────────────
{
  const out = cleanPaste(fixture('paste-sheets.html'))
  assertOwnMarkup(out, 'sheets')
  assert.equal(count(out, /<table\b/g), 1); assert.equal(count(out, /<tr>/g), 3); assert.equal(count(out, /<td\b/g), 7)
  assert.ok(out.startsWith('<table border="1" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:none"><tbody><tr><td style="width:120px;border:1px solid #cccccc;'), out.slice(0, 200))
  assert.equal(count(out, /background-color:#0b5394;color:#ffffff;text-align:center[^"]*"><b>/g), 3, 'header cells')
  assert.ok(/<td style="[^"]*background-color:#ffff00;text-align:right[^"]*">£350<\/td>/.test(out), 'a highlighted cell')
  // A cell's font, size and slant go on its words; its colours stay on the cell.
  assert.ok(/<td style="[^"]*color:#ff0000[^"]*"><span style="font-family:Georgia, serif;font-size:16px"><i>£3\.50<\/i><\/span><\/td>/.test(out), out)
  assert.ok(out.includes('<td colspan="3" style="border:1px solid #cccccc;'), 'a merged cell')
  assert.ok(!out.includes('width:0'), 'the sheet\'s width:0px is not a width')
  assert.ok(out.endsWith('</table><div><br></div>'), 'a line after a table at the end, for the caret')
  assert.equal(htmlToPlain(out).trim(), 'Quantity | Price | Unit Price\n100      | £350  | £3.50\nPrices exclude VAT')
}

// ── Word ─────────────────────────────────────────────────────────────────────
{
  const out = cleanPaste(fixture('paste-word.html'))
  assertOwnMarkup(out, 'word')
  assert.ok(out.startsWith('<div><span style="font-size:22px"><b><span style="color:#1f3864">Price Quote</span></b></span></div>'), 'a heading is a bold line with a size')
  assert.ok(out.includes('<div><b><span style="font-size:19px;color:#ffffff;background-color:#002060">Custom Mailer Boxes</span></b></div>'), 'pt sizes become px; white on dark')
  assert.ok(out.includes('<div style="text-align:center"><span style="background-color:#ffff00">Free shipping</span> on every order</div>'))
  assert.ok(out.includes('<div>• Free design support</div>'), 'Word\'s list paragraph keeps a bullet, not its symbol-font junk')
  assert.equal(count(out, /<td\b/g), 4)
  assert.ok(out.includes('<td style="width:123px;border:1px solid #000000;padding:0 7px 0 7px;background-color:#4472c4;vertical-align:top">'), 'windowtext border, inch padding, background shorthand')
  assert.ok(out.includes('border-top:none;border-right:1px solid #000000;border-bottom:1px solid #000000;border-left:none'), 'per-side borders')
  assert.ok(out.includes(`<span style="font-family:'Courier New', Courier, monospace">£350</span>`))
  assert.ok(!/Normal|WordSection|Generator/.test(out), 'nothing of the head, the comments or the conditional blocks')
}

// ── Google Docs ──────────────────────────────────────────────────────────────
{
  const out = cleanPaste(fixture('paste-docs.html'))
  assertOwnMarkup(out, 'docs')
  assert.ok(/^<div><span style="[^"]*">Plain line, <\/span>/.test(out), 'its <b style="font-weight:normal"> wrapper is not bold')
  assert.ok(/background-color:#00ffff"><b><u>bold cyan underlined<\/u><\/b><\/span>/.test(out), 'font-weight:700 and text-decoration become <b> and <u>')
  assert.ok(/<ul><li><span style="[^"]*">First point<\/span><\/li><\/ul>/.test(out), 'the <p> inside a list item is the item')
  assert.equal(count(out, /<td style="width:208px;border:1px solid #000000;padding:7px 7px 7px 7px;/g), 4, 'col widths, four equal sides as one border')
  assert.ok(!out.includes('transparent'))
}

// ── hostile and broken input ─────────────────────────────────────────────────
const hostile: [string, string][] = [
  ['<p>hi<script>alert(1)</script> there</p>', '<div>hi there</div>'],
  ['<img src=x onerror=alert(1)><b onclick="x()">bold</b>', '<b>bold</b>'],
  ['<img src="https://evil.example/pixel.gif"><b>x</b>', '<b>x</b>'],
  ['<a href="javascript:alert(1)">click</a> <a href="https://ok.example/a?b=1&c=2" onclick="x">ok</a> <a href="data:text/html,x">d</a>',
    'click <a href="https://ok.example/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">ok</a> d'],
  ['<a href="https://ok.example/&quot; onmouseover=&quot;x">q</a>', 'q'],
  ['<span style="color:red;background:url(javascript:x);position:fixed;float:left">x</span>', '<span style="color:#ff0000">x</span>'],
  ['<span style="background-color:expression(alert(1));color:#00f">x</span>', '<span style="color:#0000ff">x</span>'],
  ['<div class="a" id="b" style="position:absolute;top:0;text-align:center">c</div>', '<div style="text-align:center">c</div>'],
  ['<scr<script>ipt>alert(1)</scr</script>ipt>', 'ipt&gt;alert(1)ipt&gt;'],
  ['<table style="position:fixed;width:100%;background:url(x)" onload="x"><tr><td style="border:1px solid red;width:expression(1);padding:2px;behavior:url(x)" colspan="999" rowspan="-1">a</td></tr></table>',
    '<table cellspacing="0" style="width:100%;border-collapse:collapse"><tr><td style="border:1px solid #ff0000;padding:2px">a</td></tr></table><div><br></div>'],
  ['<style>td{color:red}</style><b>x</b><!-- c --><iframe src="x">y</iframe><svg><script>1</script></svg>', '<b>x</b>'],
  ['<b>&lt;script&gt;alert(1)&lt;/script&gt;</b>', '<b>&lt;script&gt;alert(1)&lt;/script&gt;</b>'],
  ['<div style="color:#f00" title="&quot;><img src=x onerror=1>">t</div>', '<div><span style="color:#ff0000">t</span></div>'],
  ['<span style="font-family:\'Comic Sans MS\';font-size:72pt">big</span><span style="font-size:1px">tiny</span>', '<span style="font-size:48px">big</span><span style="font-size:8px">tiny</span>'],
  ['<span style="display:none">hidden</span><b>seen</b>', '<b>seen</b>'],
  ['<td>loose cell</td><li>loose item</li>', 'loose cell <div>loose item</div>'],
  ['<b>never closed <i>either', '<b>never closed <i>either</i></b>'],
  ['<form action="https://evil.example"><input name="a" value="b"><button>go</button>text</form>', 'text'],
]
for (const [input, want] of hostile) {
  const got = cleanPaste(input)
  assert.equal(got, want, input)
  assert.equal(sanitizeHtml(got), got, `send sanitiser: ${input}`)
}
// A nested table stays two tables; depth and size have a ceiling.
assert.equal(count(cleanPaste('<table><tr><td><table><tr><td>inner</td></tr></table></td><td>b</td></tr></table>'), /<table\b/g), 2)
assert.equal(cleanPaste(`<b>${'x'.repeat(MAX_PASTE_HTML)}</b>`), '', 'a whole web page is pasted as plain text')
assert.doesNotThrow(() => cleanPaste('<div>'.repeat(5000) + 'deep' + '</div>'.repeat(5000)))
assert.ok(cleanPaste('<div>'.repeat(5000) + 'deep').includes('deep'))
assert.equal(cleanPaste(''), ''); assert.equal(cleanPaste('<p>&nbsp;</p><br>'), ''); assert.equal(cleanPaste('<img src="data:image/png;base64,AAAA">'), '')
// Only the copied fragment is read, where the program marks it.
assert.equal(cleanPaste('<html><body><p>before</p><!--StartFragment--><b>copied</b><!--EndFragment--><p>after</p></body></html>'), '<b>copied</b>')
// Plain words are not "formatted": the editor then pastes the plain text, with its own line breaks.
assert.equal(hasLook(cleanPaste('<p>plain only</p>')), false); assert.equal(hasLook(cleanPaste('<p>with <b>bold</b></p>')), true)
assert.equal(hasContent('<div><br></div>'), false); assert.equal(hasContent('<table><tr><td></td></tr></table>'), true)

// ── values ───────────────────────────────────────────────────────────────────
assert.equal(nearestFont('Calibri, sans-serif'), 'Arial, Helvetica, sans-serif'); assert.equal(nearestFont('"Times New Roman", serif'), "'Times New Roman', Times, serif")
assert.equal(nearestFont('Tahoma'), 'Verdana, Geneva, sans-serif'); assert.equal(nearestFont('Consolas'), "'Courier New', Courier, monospace"); assert.equal(nearestFont('Wingdings'), null)
assert.equal(pastedSize('11pt'), '15px'); assert.equal(pastedSize('small'), '13px'); assert.equal(pastedSize('72pt'), '48px'); assert.equal(pastedSize('2em'), null); assert.equal(pastedSize('calc(1px)'), null)
assert.equal(looseColor('windowtext'), '#000000'); assert.equal(looseColor('yellow'), '#ffff00'); assert.equal(looseColor('rgb(11, 83, 148)'), '#0b5394')
for (const bad of ['transparent', 'inherit', 'url(x)', 'expression(1)', 'var(--a)', 'rgba(0,0,0,0)', '#12', '']) assert.equal(looseColor(bad), null, bad)
assert.equal(cleanWidth('120px'), '120px'); assert.equal(cleanWidth('50%'), '50%'); assert.equal(cleanWidth('92.2pt'), '123px')
for (const bad of ['0px', '9999px', '10em', '101%', 'calc(100% - 1px)', 'auto', '-5px', '1e3px']) assert.equal(cleanWidth(bad), null, bad)
assert.equal(cleanLen('1pt', 60), 1); assert.equal(cleanLen('5.4pt', 60), 7); assert.equal(cleanLen('0', 60), 0); assert.equal(cleanLen('.5pt', 60), 1); assert.equal(cleanLen('5', 60), null); assert.equal(cleanLen('999px', 60), null)
assert.equal(cleanCount('3', 1, 50), 3); assert.equal(cleanCount('999', 1, 50), null); assert.equal(cleanCount('-1', 1, 50), null); assert.equal(cleanCount('2;x', 1, 50), null)
assert.equal(cleanCellStyle('border:1px solid red;width:expression(1);padding:2px;position:fixed;background-image:url(x)', {}), 'border:1px solid #ff0000;padding:2px')
assert.equal(cleanCellStyle('BORDER: 2PX DASHED #00F; text-align: RIGHT; vertical-align: middle; color: white; background: #111 url(x)', {}), 'border:2px dashed #0000ff;color:#ffffff;text-align:right;vertical-align:middle')
assert.equal(cleanCellStyle('', { width: '80', align: 'center', valign: 'top', bgcolor: '#eee' }), 'width:80px;background-color:#eeeeee;text-align:center;vertical-align:top')
assert.equal(cleanCellStyle('padding:1px 2px 3px 4px 5px;border:99px solid red;width:5000px', {}), '')
assert.equal(cleanTableStyle('width:50%;border-collapse:collapse;float:left;margin:auto;table-layout:fixed', {}), 'width:50%;border-collapse:collapse')
assert.equal(cleanTableStyle('', {}), 'border-collapse:collapse', 'always stated: the browser drops it on insert'); assert.equal(cleanTableStyle('border-collapse:separate', {}), 'border-collapse:separate')
// What Chrome leaves of a pasted table once it is in the editor: no border-collapse, no border-style. Sent whole again.
assert.equal(sanitizeHtml('<table border="1" cellpadding="0" cellspacing="0" style="border: none;"><tbody><tr><td style="width: 100px; border-width: 1px; border-color: rgb(0, 0, 0); padding: 2px 3px;">a</td></tr></tbody></table>'),
  '<table border="1" cellpadding="0" cellspacing="0" style="border-collapse:collapse;border:none"><tbody><tr><td style="width:100px;border:1px solid #000000;padding:2px 3px">a</td></tr></tbody></table>')
assert.equal(cleanBlockStyle('text-align:right;margin:4px', ''), 'text-align:right'); assert.equal(cleanBlockStyle('', 'center'), 'text-align:center'); assert.equal(cleanBlockStyle('text-align:left', ''), '')
assert.equal(cleanBlockStyle('text-align:center;x:y}</style><script>', ''), 'text-align:center')

// ── the send sanitiser keeps a table and nothing else new ────────────────────
assert.equal(sanitizeHtml('<table border="1" cellpadding="4" width="100%" class="x" onclick="y" style="border-collapse:collapse;position:fixed"><thead><tr><th colspan="2" style="background-color:#0b5394;color:#fff;background-image:url(x)">H</th></tr></thead><tbody><tr><td rowspan="2" style="border:1px solid #000;width:100px">a</td><td>b</td></tr></tbody></table>'),
  '<table border="1" cellpadding="4" style="width:100%;border-collapse:collapse"><thead><tr><th colspan="2" style="background-color:#0b5394;color:#ffffff">H</th></tr></thead><tbody><tr><td rowspan="2" style="width:100px;border:1px solid #000000">a</td><td>b</td></tr></tbody></table>')
assert.equal(sanitizeHtml('<td onclick="x" style="background:url(javascript:1)">a</td>'), '<td>a</td>')
assert.equal(sanitizeHtml('<h2>Title</h2><s>old</s><strike>x</strike>'), '<div><b>Title</b></div><s>old</s><s>x</s>')
assert.equal(sanitizeHtml('<caption>c</caption><col width="5"><tfoot><tr><td>f</td></tr></tfoot>'), 'c<tbody><tr><td>f</td></tr></tbody>')

// ── the plain-text half ──────────────────────────────────────────────────────
assert.equal(htmlToPlain('<div>Top</div><table><tr><td>Quantity</td><td>Price</td></tr><tr><td>100</td><td>£350</td></tr></table><div>End</div>'), 'Top\nQuantity | Price\n100      | £350\nEnd')
assert.ok(!/<table|<td/.test(tablesToText('<table><tr><td>a<table><tr><td>in</td></tr></table></td></tr></table>')))
assert.equal(htmlToPlain('<table><tr><td><div><b>A</b></div></td><td><div>B</div></td></tr></table>'), 'A | B')
assert.ok(draftHtmlToText('<table><tr><td>Qty</td><td>100</td></tr></table>').includes('Qty | 100'))
assert.equal(hasFormatting('<div>plain</div>'), false); assert.equal(hasFormatting('<table><tr><td>a</td></tr></table>'), true); assert.equal(hasFormatting('<div style="text-align:center">a</div>'), true)

// ── a template keeps its table ───────────────────────────────────────────────
{
  const html = cleanPaste(fixture('paste-sheets.html')).replace('Prices exclude VAT', 'For {first_name} at {site}')
  const t = cleanTemplate({ name: ' Options  table ', subject: 'Your {product}', body: 'Quantity | Price', html: `${html}<script>x</script><img src="https://x.example/a.png">` })
  assert.equal(t.name, 'Options table')
  assert.equal(t.html, html, 'saved sanitised, table intact')
  assert.equal(cleanTemplate({ name: 'a', subject: '', body: 'plain words', html: '<div>plain words</div>' }).html, undefined, 'no formatting, no html kept')
  assert.equal(cleanTemplate({ name: 'a', subject: '', body: 'x', html: `<b>${'x'.repeat(70_000)}</b>` }).html, undefined, 'too long a copy is left out')
  const filled = fillTemplateHtml(t.html ?? '', { first_name: '<img src=x onerror=1>Ann & Co', site: 'Example Boxes' })
  assert.ok(filled.includes('For &lt;img src=x onerror=1&gt;Ann &amp; Co at Example Boxes'), 'a value is words, never markup')
  assert.equal(sanitizeHtml(filled), filled)
  assert.equal(count(filled, /<td\b/g), 7)
  // The standing rule is unchanged: a template may not state a price, formatted or not.
  assert.ok(templateProblem({ name: 'Prices', subject: 's', body: 'Quantity | Price\n100 | £350' }), 'a template with a price is still refused')
  assert.ok(templateProblem({ name: 'Prices', subject: 's', body: 'no figure here', html: '<table><tr><td>100</td><td>£350</td></tr></table>' }), 'a price only in the formatted copy is refused too')
  assert.equal(templateProblem({ name: 'Sizes', subject: 's', body: 'Size | Material', html: '<table><tr><td>Size</td><td>Material</td></tr></table>' }), null)
}

// The sports dashboard keeps the sanitiser it always had: no table, no style, no new tag.
assert.equal(sanitizeHtmlBasic('<table border="1" style="border-collapse:collapse"><tr><td style="border:1px solid #000000">a</td></tr></table><span style="color:#b91c1c">b</span><s>c</s><div style="text-align:center">d</div><a href="https://x.com" onclick="y">e</a>'),
  'a<span>b</span>c<div>d</div><a href="https://x.com" target="_blank" rel="noopener noreferrer">e</a>')
assert.ok(!sanitizeHtmlBasic('<<x>img src=x onerror=alert(1)><script>alert(1)</script>').includes('<img'))

console.log('pastehtml: ok')
