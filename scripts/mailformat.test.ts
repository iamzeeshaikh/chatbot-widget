// Font, size, colour and highlight in an email body (lib/richformat.ts, lib/richtext.ts). Run: npm run test:mailformat
import assert from 'node:assert/strict'
import { sanitizeHtml, htmlToPlain } from '../lib/richtext.ts'
import { cleanColor, cleanFontFamily, cleanFontSize, cleanTextStyle, fontTagSize, FONT_FAMILIES, FONT_SIZES, TEXT_COLORS, HIGHLIGHT_COLORS } from '../lib/richformat.ts'
import { draftHtmlToText, hasFormatting } from '../lib/draftrich.ts'
import { parseCrmEmail } from '../lib/crmemail.ts'

// ── values ──────────────────────────────────────────────────────────────────
assert.equal(cleanColor('#F00'), '#ff0000')
assert.equal(cleanColor(' #B91C1C '), '#b91c1c')
assert.equal(cleanColor('rgb(185, 28, 28)'), '#b91c1c')
for (const bad of ['red', 'rgb(256,0,0)', 'rgba(0,0,0,0.5)', '#12', '#1234567', 'url(x)', 'expression(alert(1))', 'var(--x)', 'transparent', 'inherit', '#fff;position:fixed', ''])
  assert.equal(cleanColor(bad), null, bad)
assert.equal(cleanFontFamily('Georgia'), 'Georgia, serif')
assert.equal(cleanFontFamily('"Times New Roman", Times, serif'), "'Times New Roman', Times, serif")
assert.equal(cleanFontFamily("'courier new'"), "'Courier New', Courier, monospace")
assert.equal(cleanFontFamily('Arial, Helvetica, sans-serif'), 'Arial, Helvetica, sans-serif')
for (const bad of ['Comic Sans MS', 'url(http://x/f.woff)', 'Georgia;position:fixed', 'x) ; } body{', '']) assert.equal(cleanFontFamily(bad), null, bad)
assert.deepEqual(FONT_SIZES.map((z) => cleanFontSize(`${z.px}px`)), ['11px', '14px', '18px', '26px'])
assert.equal(cleanFontSize('x-small'), '11px')
assert.equal(cleanFontSize('xx-large'), '26px')
// Any whole px size from 8 to 48 (a pasted template keeps its own); nothing else.
assert.equal(cleanFontSize('12px'), '12px'); assert.equal(cleanFontSize('8px'), '8px'); assert.equal(cleanFontSize('48px'), '48px')
for (const bad of ['7px', '49px', '200px', '1e9px', '18pt', '2em', '100%', 'calc(1px)', 'medium', '-1px', '12.5px', '0px']) assert.equal(cleanFontSize(bad), null, bad)
assert.deepEqual(['1', '2', '3', '4', '5', '6', '7', '9', 'x'].map(fontTagSize), ['11px', '11px', null, '18px', '18px', '26px', '26px', null, null])
// Every choice the menus offer is a value the sanitiser keeps.
for (const f of FONT_FAMILIES) assert.equal(cleanFontFamily(f.stack), f.stack)
for (const c of [...TEXT_COLORS, ...HIGHLIGHT_COLORS]) assert.equal(cleanColor(c.hex), c.hex)

// ── a style attribute: our four properties, nothing else ────────────────────
assert.equal(cleanTextStyle('color: rgb(185, 28, 28); background-color: #FFF59D; font-family: Georgia; font-size: 18px'),
  'font-family:Georgia, serif;font-size:18px;color:#b91c1c;background-color:#fff59d')
assert.equal(cleanTextStyle('font-family: &quot;Times New Roman&quot;;'), "font-family:'Times New Roman', Times, serif")
assert.equal(cleanTextStyle('position:fixed;top:0;left:0;width:100%;height:100%;z-index:9999;color:#ff0000'), 'color:#ff0000')
for (const bad of [
  'background-image:url(https://evil.example/x.png)', 'background:url(javascript:alert(1))', 'background-color:url(x)',
  'width:expression(alert(1))', 'color:expression(alert(1))', 'behavior:url(x.htc)', '-moz-binding:url(x)',
  'position:absolute', 'display:none', 'font-size:0', 'font-size:900px', 'font-family:url(x)', 'color:red', 'font:18px Georgia',
  'background-color:rgba(0,0,0,.5)', 'content:"x"', 'color:/**/#fff',
]) assert.equal(cleanTextStyle(bad), '', bad)

// A backslash, a comment or a second declaration cannot smuggle anything along.
assert.equal(cleanTextStyle('color:#fff\\;position:fixed'), '')
assert.equal(cleanTextStyle('color:#fff;position:fixed'), 'color:#ffffff')

// ── the sanitiser ───────────────────────────────────────────────────────────
// What Chrome writes becomes the one form that is sent.
assert.equal(
  sanitizeHtml('<div><span style="color: rgb(185, 28, 28);">red</span> and <span style="background-color: rgb(255, 245, 157); font-size: 18px;">big</span></div>'),
  '<div><span style="color:#b91c1c">red</span> and <span style="font-size:18px;background-color:#fff59d">big</span></div>')
assert.equal(sanitizeHtml('<span style="font-family: &quot;Courier New&quot;, Courier, monospace">x</span>'), `<span style="font-family:'Courier New', Courier, monospace">x</span>`)
// <font> is never sent: it becomes the same span.
assert.equal(sanitizeHtml('<font color="#1d4ed8" face="Verdana" size="5">x</font>'), '<span style="font-family:Verdana, Geneva, sans-serif;font-size:18px;color:#1d4ed8">x</span>')
assert.equal(sanitizeHtml('<font size="3" onclick="x()">x</font>'), '<span>x</span>')
// Idempotent: the stored form survives the read-time re-sanitise unchanged.
const sent = sanitizeHtml('<div><b>Hi</b> <span style="color:#b91c1c;background-color:#fff59d;font-family:Georgia;font-size:26px">there</span></div>')
assert.equal(sent, '<div><b>Hi</b> <span style="font-family:Georgia, serif;font-size:26px;color:#b91c1c;background-color:#fff59d">there</span></div>')
assert.equal(sanitizeHtml(sent), sent)
assert.ok(!/class=|<font/i.test(sent))
// Nothing dangerous rides in on a style, a class, or another attribute.
for (const [bad, want] of [
  ['<span style="background-image:url(https://evil.example/a.png);color:#b91c1c" class="x" onmouseover="a()" id="i">t</span>', '<span style="color:#b91c1c">t</span>'],
  ['<span style="width:expression(alert(1))">t</span>', '<span>t</span>'],
  ['<span style="position:fixed;top:0;left:0;right:0;bottom:0;background-color:#ffffff">t</span>', '<span style="background-color:#ffffff">t</span>'],
  ['<span style=color:#b91c1c>t</span>', '<span style="color:#b91c1c">t</span>'],
  ['<span style=\'color:#b91c1c" onclick="x\'>t</span>', '<span>t</span>'],
  ['<span style="color:#b91c1c"><script>alert(1)</script>t</span>', '<span style="color:#b91c1c">t</span>'],
  ['<span data-style="color:#b91c1c">t</span>', '<span>t</span>'],
  ['<span xstyle="color:#b91c1c">t</span>', '<span>t</span>'],
] as const) assert.equal(sanitizeHtml(bad), want, bad)
assert.ok(!sanitizeHtml('<span style="color:#fff"><img src=x onerror=alert(1)></span>').includes('<img'))
assert.ok(!/<[a-z]+ [^>]*on[a-z]+=/i.test(sanitizeHtml('<span style="color:#b91c1c" onload="x">a</span><font color="#fff" onerror="y">b</font>')))
// The four text properties are kept on a span only; a line keeps its alignment and nothing else.
assert.equal(sanitizeHtml('<div style="color:#b91c1c"><p style="font-size:26px">a</p><b style="color:#b91c1c">b</b></div>'), '<div><p>a</p><b>b</b></div>')
assert.equal(sanitizeHtml('<div style="text-align:center;color:#b91c1c;position:fixed">a</div>'), '<div style="text-align:center">a</div>')
// A table is kept since 19 Dec 2026 (scripts/pastehtml.test.ts), and a span inside one keeps its style like any other.
assert.equal(sanitizeHtml('<span style="color:#b91c1c">mine</span><table><tr><td><span style="color:#374151;">1 Main St</span></td></tr></table><span style="color:#b91c1c">after</span>'),
  '<span style="color:#b91c1c">mine</span><table style="border-collapse:collapse"><tr><td><span style="color:#374151">1 Main St</span></td></tr></table><span style="color:#b91c1c">after</span>')
// The plain-text half carries the words and none of the markup.
assert.equal(htmlToPlain(sent), 'Hi there')
assert.equal(draftHtmlToText('<div><span style="color:#b91c1c">One</span></div><ul><li><span style="font-size:18px">a</span></li></ul>'), 'One\n- a')
assert.ok(hasFormatting('<span style="color:#b91c1c">x</span>') && !hasFormatting('<div><span>x</span></div>'))

// ── the timeline: a stored email shows the same formatting on read ──────────
const row = parseCrmEmail(JSON.stringify({ id: 'e_1', sentBy: 'a@x.com', from: 'a@x.com', to: 'c@y.com', subject: 's', body: 'Hi there', snippet: 'Hi there', at: '2026-12-18T10:00:00Z', gmailId: 'g', threadId: 't', messageId: 'm', html: sent }))
assert.equal(row?.html, sent)

console.log('mailformat: ok')
