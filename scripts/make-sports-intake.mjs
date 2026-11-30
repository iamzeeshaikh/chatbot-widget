// Generates scripts/sports-quote-intake-apps-script.gs from the packaging one.
//
// WHY A GENERATOR AND NOT A SECOND HAND-EDITED FILE: the two mailboxes are
// separate Google accounts, so each needs its own Apps Script project, and the
// sports one must contain NOTHING about packaging — no site codes, no domains,
// no store names, not even in a comment. But the ENGINE (the search, the
// watermark, the quota budget, the body parser) is the same battle-tested code,
// and this project's recurring bug is a fix that lands in one copy and not the
// other. So: one engine, one roster swap, regenerated with
//   node scripts/make-sports-intake.mjs
// after any change to the packaging script. Every replacement below asserts it
// matched exactly once, so an edit that moves the ground under this generator
// fails loudly instead of silently producing a stale sports file.
import fs from 'node:fs';

const SRC = 'scripts/quote-intake-apps-script.gs';
const OUT = 'scripts/sports-quote-intake-apps-script.gs';
let s = fs.readFileSync(SRC, 'utf8');

// ── THE SPORTS ROSTER: the one place a sports site is listed ─────────────
// code, own domain, the Gmail label names a person might type for it, and the
// display names its form mail is sent with. Add a site HERE and regenerate;
// every table in the output is written from this list. It must also be in
// QUOTE_SITE_CODES on the server (lib/quoteintake.ts).
const SPORTS = [
  { code: 'TFU', domain: 'texasfootballuniforms.com', labels: ['texas football', 'texas football uniforms'], senders: ['texas football uniforms', 'the texas football uniforms'] },
  { code: 'TVU', domain: 'thevolleyballuniforms.com', labels: ['volleyball', 'volleyball uniforms', 'the volleyball uniforms'], senders: ['the volleyball uniforms', 'volleyball uniforms'] },
  { code: 'CSJ', domain: 'californiasoccerjerseys.com', labels: ['california soccer', 'california soccer jerseys'], senders: ['california soccer jerseys'] },
  { code: 'FBJ', domain: 'floridabasketballjerseys.com', labels: ['florida basketball', 'florida basketball jerseys'], senders: ['florida basketball jerseys'] },
  { code: 'TBJ', domain: 'thebaseballjerseys.com', labels: ['baseball jerseys', 'the baseball jerseys'], senders: ['the baseball jerseys', 'baseball jerseys'] },
  // The eight sites launched after the first five (added by hand on 2026-11-17
  // while this generator was broken; sender names read from each repo's mail helper).
  { code: 'ZSW', domain: 'zeesportswear.com', labels: ['zee sports wear', 'zeesportswear'], senders: ['zee sports wear'] },
  { code: 'CABJ', domain: 'californiabaseballjerseys.com', labels: ['california baseball jerseys'], senders: ['california baseball jerseys'] },
  { code: 'CABK', domain: 'californiabasketballjerseys.com', labels: ['california basketball jerseys'], senders: ['california basketball jerseys'] },
  { code: 'TFBU', domain: 'thefootballuniforms.com', labels: ['the football uniforms'], senders: ['the football uniforms'] },
  { code: 'THU', domain: 'thehockeyuniforms.com', labels: ['the hockey uniforms'], senders: ['the hockey uniforms'] },
  { code: 'TBKU', domain: 'thebasketballuniforms.com', labels: ['the basketball uniforms'], senders: ['the basketball uniforms'] },
  { code: 'CAHJ', domain: 'californiahockeyjerseys.com', labels: ['california hockey jerseys'], senders: ['california hockey jerseys'] },
  { code: 'TRU', domain: 'therugbyuniforms.com', labels: ['the rugby uniforms'], senders: ['the rugby uniforms'] },
];

// Bump when the sports file is regenerated with a change worth telling apart
// in a run log.
const SPORTS_REV = 'sports-2026-11-30b';

const subs = [];
const sub = (from, to) => subs.push([from, to]);

// ── The header ───────────────────────────────────────────────────────────
sub(s.slice(0, s.indexOf(' */\n\n// ── Config') + 3), `/**
 * ZeeOps SPORTS Quote Lead Intake — Google Apps Script
 *
 * Runs inside the Gmail account that receives the sports sites' quote-form
 * mail (script.google.com), free, no third-party service.
 *
 * SPORTS ONLY. This script knows these sites and nothing else:
${SPORTS.map((x) => ` *   ${x.code.padEnd(5)}${x.domain}`).join('\n')}
 * The other ZeeOps dashboard has its own script, its own Gmail account and its
 * own sites; the two never share a mailbox, a label or a line of config. Mail
 * this script cannot place is left alone: no label, no ingest, one line in the
 * run log at most.
 *
 * HOW IT DECIDES WHICH SITE AN EMAIL BELONGS TO, strongest evidence first:
 *   1. a Gmail LABEL on the thread whose leaf name is one of the codes
 *      above (or the site's written-out name — see LABEL_ALIASES). Nesting
 *      does not matter: "Sports/TVU" works.
 *   2. the form's own machine-written footer, if it has one ("Page URL:
 *      https://…", "Submitted from: https://…").
 *   3. the SENDER'S DISPLAY NAME ("The Volleyball Uniforms <…@gmail.com>") —
 *      needed because these five all mail through a Gmail account, so the
 *      sending domain identifies nothing. This one is the weakest evidence and
 *      is the only rule that also requires the body to be a filled-in form.
 * An email that matches none of the three is never ingested and never touched.
 *
 * HOW IT FINDS MAIL: the automatic run (processQuoteLeads, on a 30-minute
 * trigger) searches the mailbox for mail that has arrived since the last run,
 * and opens ONLY the threads carrying new messages — see the "Gmail call
 * budget" section for why that matters and what it costs. Threads it has dealt
 * with get "ZeeOps/Processed"; a thread it can place but cannot read a contact
 * out of gets "ZeeOps/Unmatched"; "ZeeOps/Ignore" put on by hand silences a
 * thread for good.
 *
 * FIRST-TIME SETUP
 *   1. Label the existing mail: one label per site (leaf name TFU/TVU/CSJ/
 *      FBJ/TBJ, or the site's name), applied to every past thread. A Gmail
 *      filter keeps future mail labelled automatically.
 *   2. Project Settings → Script Properties → ZEEOPS_WEBHOOK_SECRET.
 *   3. Run testConnection — expect "OK: webhook reachable, auth accepted."
 *   4. Run listSiteLabels — confirms the labels are seen and how big they are.
 *   5. Run previewLeads — a DRY RUN that sends nothing and prints what would
 *      be sent. Read it before step 6.
 *   6. Run processQuoteLeadsBackfill once — ingests every labelled thread,
 *      however old. Re-posting is harmless; the server dedupes.
 *   7. Triggers → processQuoteLeads every 30 minutes, dailyCatchUp daily.
 *
 * A thread labelled by hand LONG after its mail arrived is the failure this
 * design keeps guarding against: the message's own date is behind the
 * watermark, so an ordinary run would never look at it again. Two things stop
 * that — a thread that has never been handled is read in full regardless of the
 * watermark, and a deeper pass re-covers a wider window several times a day.
 */`);

// ── Roster: the only place a site is named ───────────────────────────────
// Sliced by its two ends, not quoted whole: the packaging comment above
// SITE_CODES grows every time a site is added, and a quoted copy of it went
// stale twice (the generator then refused to run and the sports file was
// patched by hand, which is how it fell two months behind the engine).
{
  const a = s.indexOf('// Your Gmail label names that mean "this is a real lead for this site"');
  const v = s.indexOf('var SITE_CODES = [', a);
  sub(s.slice(a, s.indexOf('\n', v)),
`// The Gmail label leaf names that mean "this is a real lead for this site" —
// matched by LEAF name (the part after the last "/"), so the parent folder is
// free to be anything. Every one must also exist in QUOTE_SITE_CODES on the
// server; a code the server does not know comes back as a 400 in the run log.
// 2026-11-17: the eight sites launched after the first five were never added
// here, so their form mail was left alone and none of them had a single lead on
// the dashboard (found when a ZEE Sports Wear quote did not arrive).
var SITE_CODES = [${SPORTS.map((x) => `'${x.code}'`).join(', ')}];`);
}

sub(`// SITE_CODES so that turning one back on is deleting one string from this line
// — nothing to remember, nothing to re-derive.
//
// NOTE: this switch is only HALF of it. The server has its own
// RETIRED_LEAD_SITES in lib/workspaces.ts holding 'thetubepackaging' and
// 'zeecustomboxes'. Bringing a site back needs BOTH: remove it here AND remove
// it there, then redeploy. Flipping only this one means the script forwards
// happily and the server silently drops every lead.
var IGNORED_LEAF_CODES = ['TTP', 'ZCB'];`,
`// SITE_CODES so that turning one back on is deleting one string from this line.
//
// NOTE: this switch is only HALF of it. The server keeps its own list of sites
// it no longer accepts leads for (RETIRED_LEAD_SITES in lib/workspaces.ts).
// Retiring a site needs BOTH; switching one back on likewise. Empty today —
// all five sports sites are live.
var IGNORED_LEAF_CODES = [];`);

sub(`// Labels whose leaf is a HUMAN-READABLE NAME rather than a short code. This
// mailbox turned out to use both conventions — "Extra Outsource Projects/tcs"
// is a code, "Extra Outsource Projects/ZEE Pack" is a name — and the matcher
// only ever compared the leaf against SITE_CODES, so every name-style label was
// dropped in silence however it was nested. (ZP was in SITE_DOMAINS and in the
// server's QUOTE_SITE_CODES the whole time; nothing but this lookup was missing.)
//
// Keys are lower-cased leaf names. Add one ONLY when the label has been
// confirmed to carry that site's form notifications — a wrong entry files real
// leads under the wrong site, which is worse than not ingesting them.
var LABEL_ALIASES = {`,
`// Labels whose leaf is a HUMAN-READABLE NAME rather than a short code, because
// a label gets typed by a person and "Volleyball Uniforms" is what a person
// types. Without this the matcher only ever compares the leaf against
// SITE_CODES, and a name-style label is dropped in silence however it is
// nested — a bug that cost weeks of unread leads on the other dashboard before
// this lookup existed.
//
// Keys are lower-cased leaf names. Add one ONLY when the label has been
// confirmed to carry that site's form notifications — a wrong entry files real
// leads under the wrong site, which is worse than not ingesting them.
var LABEL_ALIASES = {`);

{
  const a = s.indexOf("  'zee pack': 'ZP',");
  sub(s.slice(a, s.indexOf('};', a) + 2),
`${SPORTS.flatMap((x) => x.labels.map((l) => `  '${l}': '${x.code}',`)).join('\n')}
};`);
}

// ── Checkout: kept generic and inert ─────────────────────────────────────
sub(`// ── Checkout (cart order) emails ────────────────────────────────────────────
// WooCommerce "New order #6449" notifications live under ONE flat label rather
// than a per-site one, so the site has to come from somewhere else. These mails
// carry the store name in the subject — "[Shop Cardboard Boxes]: New order
// #6449" — which WooCommerce fills in from the store's own settings, so it is
// the store identifying itself rather than us guessing from sender text.
//
// Only consulted for threads under CHECKOUT_LABEL that carry no site-code
// label; a site-code label always wins. Unrecognised store names go to
// ZeeOps/Unmatched instead of being attributed to the wrong site.
var CHECKOUT_LABEL = 'checkout';`,
`// ── Checkout (cart order) emails ────────────────────────────────────────────
// INERT HERE, ON PURPOSE. None of the five sports sites sells online — every
// lead is a quote request — so there is no order mail, no "checkout" label in
// this mailbox, and this whole path no-ops (findCheckoutLabel_ returns null and
// the sweep returns immediately). It is left in place rather than deleted so
// the engine stays identical to the one it is generated from; if a sports site
// ever does take orders, fill in STORE_NAME_CODES with the store name its order
// mail puts in the subject and the path wakes up.
var CHECKOUT_LABEL = 'checkout';`);

sub(s.slice(s.indexOf('var STORE_NAME_CODES = {'), s.indexOf('};', s.indexOf('var STORE_NAME_CODES = {')) + 3),
`var STORE_NAME_CODES = {};
`);

sub(s.slice(s.indexOf('var SITE_DOMAINS = {'), s.indexOf('};', s.indexOf('var SITE_DOMAINS = {')) + 3),
`var SITE_DOMAINS = {
${SPORTS.map((x) => `  ${x.code}: '${x.domain}',`).join('\n')}
};
`);


// ── Comments that name the other dashboard's sites ───────────────────────
// The RULE each one teaches is kept; the packaging history that taught it is
// not. That history stays in the file it belongs to.
sub(`// processQuoteLeads only looks at mail from the last N days — a site label
// with a big historical backlog (ZCB, TCP) has MORE threads than any single
// run could safely re-scan, and Gmail's per-label thread order isn't
// reliably newest-first, so a fixed "first 150" cap silently missed brand
// new leads once a label passed that count (found via a real report: 3
// same-day ZCB leads never arrived, all already correctly labeled). Genuine`,
`// processQuoteLeads only looks at mail from the last N days — a site label
// with a big historical backlog has MORE threads than any single run could
// safely re-scan, and Gmail's per-label thread order isn't reliably
// newest-first, so a fixed "first N" cap silently misses brand new leads once
// a label passes that count. Genuine`);

sub(`// the search below. (Found live: Levi Lyons' 28 Jul enquiry landed in the ZCB
// thread that already carried Processed and was never ingested — the thread
// showed "19 deleted messages", i.e. every earlier submission had been in it
// too.) The unit of work is therefore a MESSAGE DATE, kept here: everything`,
`// the search below. (Seen for real on the other dashboard: an enquiry landed in
// a thread that already carried Processed and was never ingested, and every
// earlier submission had been in that same thread too.) The unit of work is
// therefore a MESSAGE DATE, kept here: everything`);

sub(`  // has that is NOT a recognised site code. 14 of the 23 packaging sites have
  // no code yet, so any thread filed under one of their labels is silently
  // ignored — this is how you find their real names instead of guessing them.`,
`  // has that is NOT a recognised site code. A thread filed under a label this
  // script does not know is silently ignored — this is how you find such a
  // label's real name instead of guessing it.`);

sub(`        // was simply the wrong instrument: 45,000+ threads, most of them other
        // packaging companies' form mail and cold sales pitches whose signature
        // block ("Name: … Phone: … Email: …") reads exactly like a submitted
        // form. Two rounds of narrowing still left it landing on a machinery
        // sales pitch and on mail belonging to another dashboard entirely. A`,
`        // was simply the wrong instrument: a busy mailbox is full of other
        // companies' form mail and cold sales pitches whose signature block
        // ("Name: … Phone: … Email: …") reads exactly like a submitted form.
        // Two rounds of narrowing still left the label landing on mail that was
        // nothing of the kind. A`);

sub(`  // notification that carries NO site label at all — nobody filed it, or Gmail
  // threaded it somewhere unexpected. Found live: a zeecustomboxes enquiry
  // (Levi Lyons, 28 Jul) that never reached the dashboard.`,
`  // notification that carries NO site label at all — nobody filed it, or Gmail
  // threaded it somewhere unexpected. This has cost real leads before: an
  // enquiry that simply never reached the dashboard because no label was on it.`);

sub(`// Three real leads were lost that way on 26 Aug 2026 (SFB 24 Aug, and SCB's
// 12:29am/4:01am/7:19am enquiries), all recovered only by a manual rewind.`,
`// Real leads have been lost exactly that way, recovered only by a manual
// rewind after somebody noticed they were missing.`);

sub(`// first version of the rule put it on other companies' mail (packagingbee,
// theproductboxes), and a warning label nobody trusts is worse than no label.`,
`// first version of the rule put it on other companies' mail, and a warning
// label nobody trusts is worse than no label at all.`);

sub(` * watermark, so no ordinary run will ever look at it again. Three real leads
 * were lost that way on 26 Aug 2026, and peptidesboxes/thecoffeesleeves mail
 * had been reaching the dashboard ONLY as manual forwards for a month for the
 * same reason: the forward was a new message, so it cleared the watermark that
 * the original no longer could.`,
` * watermark, so no ordinary run will ever look at it again. Real leads have
 * been lost that way, and other sites' mail reached the dashboard ONLY as
 * manual forwards for weeks for the same reason: the forward was a new
 * message, so it cleared the watermark that the original no longer could.`);

sub(`// The off switch has to be honoured HERE too. Turning TTP/ZCB off in
// codeFromLeaf_ only closed the label path: an unlabelled thread then fell
// through to this fallback, which resolved the same site from its "Page URL:"
// host and posted it anyway. The first run after the switch went in proved it
// — 24 no-label-fallback ingests, every one of them TTP or ZCB.`,
`// The off switch has to be honoured HERE too. Switching a site off in
// codeFromLeaf_ only closes the label path: an unlabelled thread then falls
// through to this fallback, which resolves the same site from its "Page URL:"
// host and posts it anyway. That happened for real — the first run after a
// switch went in ingested two dozen leads for the site that had just been
// turned off.`);

sub(`// "Page URL:" alone was the whole list until 27 Aug 2026, and that is the hole
// this recurring bug kept falling through: the check is only as wide as the
// templates it knows, and every site added since has mailed a different line.
// Measured against 600 stored leads at the time: peptidesboxes writes "New
// quote request from peptidesboxes.com" and never a Page URL at all, and
// thecoffeesleeves writes "Submitted from: https://...". Both were invisible
// here, so an unlabelled thread from either site could only ever be rescued by
// hand — which is exactly what was happening, one manual forward at a time.
// The colon is optional throughout: several of these forms mail the label
// bare ("Submitted from https://theburgersleeves.com/"), which is the same
// line without its punctuation.`,
`// "Page URL:" alone was the whole list once, and that is the hole this
// recurring bug kept falling through: the check is only as wide as the
// templates it knows, and every site added since mailed a different line. Sites
// whose footer was not in this list could only ever be rescued by hand, one
// manual forward at a time. The colon is optional throughout: several forms
// mail the label bare ("Submitted from https://example.com/"), which is the
// same line without its punctuation.
//
// NOTE FOR THE SPORTS SITES: several of them write no such footer at all, which
// is why SENDER_NAME_CODES below exists. A Gmail label remains the strongest
// evidence and the one thing that always works.`);

sub(`// "New quote request from peptidesboxes.com", "New enquiry from ..." — a bare
// domain rather than a URL, so it needs its own pattern.`,
`// "New quote request from example.com", "New enquiry from ..." — a bare domain
// rather than a URL, so it needs its own pattern.`);

sub(` *   3. the sending address's domain (noreply@thecoffeesleeves.com), then OUR
 *      OWN address in To/Cc, then the sender's display name ("Shop Bubble
 *      Mailers") for the templates that name the site nowhere else
 *   4. LAST RESORT: any URL in the body pointing at one of our domains — and`,
` *   3. the sending address's domain (noreply@<one of our sites>) — note this
 *      resolves nothing for a site that mails through Gmail, which is all of
 *      these
 *   4. the sender's display name, but only when the body is a filled-in form
 *      (see SENDER_NAME_CODES) — this is the one that carries these sites
 *   5. (not in this function) OUR OWN address in To/Cc places a person's
 *      hand-written email — see the direct-mail pass in processQuoteLeads.
 *   6. LAST RESORT: any URL in the body pointing at one of our domains — and`);

sub(` * Other packaging businesses' form notifications land in this mailbox too
 * (packagingbee.com.au, theproductboxes.co.uk). They read exactly like a lead,`,
` * Other businesses' form notifications land in this mailbox too. They read
 * exactly like a lead,`);

sub(`// site gets a new Gmail label the day its first lead lands, and until that
// code is added here the lead is dropped in silence — exactly how The Coffee
// Sleeves' "tcs" was missed. Collected here (the labels are already fetched,`,
`// site gets a new Gmail label the day its first lead lands, and until that
// code is added here the lead is dropped in silence — that is how a site's
// very first leads have been missed before. Collected here (the labels are
// already fetched,`);

sub(`// "[Shop Cardboard Boxes]: New order #6449" → "SCB". Returns null when the
// subject has no bracketed store name, or the name isn't one we know — the
// caller then sends the thread to ZeeOps/Unmatched rather than guessing.`,
`// "[Store Name]: New order #6449" → the store's code. Inert here (see
// STORE_NAME_CODES, which is empty — these sites take no online orders).
// Returns null when the subject has no bracketed store name, or the name isn't
// one we know — the caller then sends the thread to ZeeOps/Unmatched rather
// than guessing.`);

sub(`  // The Astro storefronts (COD cart) don't put the store name anywhere in the
  // subject — theirs reads "New COD order — SCB-1787700487431", where the site
  // code is the order id's own prefix. Read it from there.
  // Found live: SCB-1787700487431 (26 Aug) sat in ZeeOps/Unmatched because the
  // bracketed-store-name match above was the only way in, and a COD order has
  // no brackets. Validated through codeFromLeaf_, so it can only ever resolve
  // to a code we already own and the off switch still applies.`,
`  // Some storefronts don't put the store name anywhere in the subject — theirs
  // reads "New COD order — XXX-1787700487431", where the site code is the order
  // id's own prefix. Read it from there. Validated through codeFromLeaf_, so it
  // can only ever resolve to a code we already own and the off switch still
  // applies.`);

sub(`// Lead-form emails list field VALUES one per line with no labels (e.g.
// "Rigid Boxes / suzanne@gmail.com / 8525144962"). We don't try to guess`,
`// Lead-form emails list field VALUES one per line with no labels (e.g.
// "Custom Jerseys / suzanne@gmail.com / 8525144962"). We don't try to guess`);

sub(`// form content. Those headers carry a notification address — USUALLY the
// site's own domain, but not always: The Paper Cups' form notifications
// actually send from an @zeecustomboxes.com address (same underlying
// WordPress setup), so checking only the CURRENT site's own domain missed
// it and grabbed zeecustomboxes.com's address as if it were the customer's.
// Check against EVERY one of our own site domains, not just the current
// one, since a forward's header can reference any of them.`,
`// form content. Those headers carry a notification address — USUALLY the
// site's own domain, but not always: sites sharing one mail setup send from
// each other's addresses, so checking only the CURRENT site's own domain once
// grabbed another site's address as if it were the customer's. Check against
// EVERY one of our own site domains, not just the current one, since a
// forward's header can reference any of them.`);

sub(`// Some forms LABEL their fields instead of listing bare values — Peptides
// Boxes sends "Full name: Joey Pannell / Business email: … / Phone: 12562210417".
// The bare-value logic below can't read those: "Phone: 12562210417" fails the
// digits-only test (it has letters), so the number was silently dropped, and
// the first junk line ("New enquiry from peptidesboxes.com") became the name.`,
`// Some forms LABEL their fields instead of listing bare values — "Full name:
// Joey Pannell / Business email: … / Phone: 12562210417". The bare-value logic
// below can't read those: "Phone: 12562210417" fails the digits-only test (it
// has letters), so the number was silently dropped, and the first junk line
// ("New enquiry from …") became the name.`);

sub(`  // the thread was parked in ZeeOps/Unmatched. (Five real leads sat there:
  // "Box and foam insert interest", "Shipping boxes", "Plain Corrugated
  // Catering Boxes Inquiry", etc.) Used only when the body yields no address.`,
`  // the thread was parked in ZeeOps/Unmatched — five real leads sat there
  // before this fallback existed. Used only when the body yields no address.`);

sub(`    // field — the first Candle Sleeves lead landed with the literal string
    // "*Name* Amanda Mead" as its name AND its product, and no phone, even
    // though every field was right there.`,
`    // field — one site's first lead landed with the literal string
    // "*Name* Amanda Mead" as its name AND its product, and no phone, even
    // though every field was right there.`);

sub(`      // ("*Name*\\nEric"). Zee Custom Boxes' and The Candle Packaging's "Get A
      // Free Quote" forms are all like this, which is why every one of their
      // leads was named "New submission from Get A Free Quote" — the real name
      // was one line further down and nothing ever looked there.`,
`      // ("*Name*\\nEric"). Whole families of "Get A Free Quote" forms are like
      // this, which is why every one of their leads was named "New submission
      // from Get A Free Quote" — the real name was one line further down and
      // nothing ever looked there.`);

// ── Sports-only functional differences ───────────────────────────────────
{
  // Carries the packaging engine's own version too, so a log line says which
  // engine the sports file was generated from.
  const m = s.match(/var SCRIPT_VERSION = '([^']+)';/);
  if (!m) throw new Error('SCRIPT_VERSION not found in the packaging engine');
  sub(m[0], `var SCRIPT_VERSION = '${SPORTS_REV} (engine ${m[1]})';`);
}
sub("payload: JSON.stringify({ siteCode: 'SCB', email: '' })", "payload: JSON.stringify({ siteCode: 'TVU', email: '' })");
sub("var DIAGNOSE_QUERY = 'peptidesboxes.com';", "var DIAGNOSE_QUERY = 'thevolleyballuniforms.com';");


// ── Sports-only additions: how a Gmail-sent form names its site ──────────
// The packaging engine has since grown its own sender-name table. The sports
// one replaces it whole: same job, but guarded (see the comment it writes).
{
  const a = s.indexOf("/**\n * The SENDER'S DISPLAY NAME as a last way to place a site.");
  const f = s.indexOf('function codeFromSenderName_(fromHeader) {', a);
  if (a < 0 || f < 0) throw new Error('sender-name block not found in the packaging engine');
  sub(s.slice(a, s.indexOf('\n}\n', f) + 3),
`// The sender's DISPLAY NAME -> our site code. THE RESOLVER THIS MAILBOX LEANS
// ON MOST: all of these sites mail through a Gmail account — "The Volleyball
// Uniforms <something@gmail.com>" — so the sending domain is gmail.com and
// identifies nothing, and several of their forms write no "Page URL:" footer
// either. Without this, the ONLY thing that can place their mail is a Gmail
// label somebody remembered to apply.
//
// A display name is WEAKER EVIDENCE than everything else in this file: a label
// and a form's own footer cannot be faked by a stranger, a From header can. So
// this is the one resolver that is not trusted on its own — the body must also
// have the shape of a submitted form (looksLikeFormSubmission_: two or more
// field lines) before a display name is allowed to name a site. Spam would have
// to impersonate the site's own mailer AND arrive as a filled-in quote form, at
// which point the server's own spam rules are what stands in the way, as they
// do for every other path here.
var SENDER_NAME_CODES = {
${SPORTS.flatMap((x) => x.senders.map((n) => `  '${n}': '${x.code}',`)).join('\n')}
};

// The display-name half of a From header: \`Name <addr@host>\` -> \`name\`.
function senderDisplayName_(fromHeader) {
  return String(fromHeader || '').replace(/<[^>]*>/g, '').replace(/["']/g, '').trim().toLowerCase();
}

function codeFromSenderName_(fromHeader) {
  var code = SENDER_NAME_CODES[senderDisplayName_(fromHeader)];
  return code && !isIgnoredLeaf_(code) ? code : null;
}
`);
}

// DIFFERS FROM THE PACKAGING ENGINE, ON PURPOSE. There a form notice is
// addressed to the site's own info@ address, so "who it was sent to" is strong
// evidence inside this function. Here every site's form notice is sent by a
// Gmail account to ONE collecting mailbox: if that mailbox is itself a site
// address, "sent to" would file every site's form — and every newsletter and
// receipt with a phone number in it — under that one site. So this function
// keeps placing FORMS only, exactly as it did before, and the recipient is
// read in one place: the direct-mail pass of the sweep, which also demands
// that a person wrote the mail (isPersonalMail_) and that it is not form-shaped.
sub(`  // Who it was sent TO, before any guessing from names or stray links.
  code = codeFromOwnRecipient_(toHeader);
  if (code) return code;

  code = codeFromSenderName_(fromHeader);
  if (code) return code;
`,
`  // The display name — only for a body that is actually a filled-in form.
  // See SENDER_NAME_CODES for why this one alone needs that guard.
  code = codeFromSenderName_(fromHeader);
  if (code && looksLikeFormSubmission_(text)) return code;

  // toHeader is deliberately NOT read here (see codeFromOwnRecipient_): a
  // person's own email to info@<site> is placed by the sweep's direct-mail
  // pass, never by this function.
`);

// ── The dry run, which this mailbox needs more than the other one ────────
sub(`// MANUAL USE ONLY — not on the trigger. processQuoteLeads only looks at
// mail from the last RECENT_DAYS days`,
`// ── Dry run: what WOULD be ingested, without ingesting anything ──────────
// RUN THIS BEFORE processQuoteLeadsBackfill. A backfill of a freshly-labelled
// account posts months of mail in one go, and a label applied from the wrong
// search, or a form this parser reads badly, becomes hundreds of wrong leads
// that then have to be found and cleaned out of the dashboard by hand.
// This sends NOTHING and changes NOTHING: it walks each site label, parses the
// newest messages exactly as the real run would, and prints what the webhook
// would have received — including the ones it could not read, which are the
// ones worth looking at.
var PREVIEW_THREADS_PER_LABEL = 5;

function previewLeads() {
  var start = Date.now();
  var siteLabels = findSiteLabels_();
  var codes = Object.keys(siteLabels);
  if (!codes.length) {
    Logger.log('No site labels found in this mailbox. Create one per site (leaf name ' +
      'TFU, TVU, CSJ, FBJ or TBJ, or the site name), then run listSiteLabels.');
    return;
  }
  Logger.log('DRY RUN [' + SCRIPT_VERSION + '] — nothing is sent and nothing is labelled.');
  var readable = 0, unreadable = 0;
  for (var c = 0; c < codes.length; c++) {
    if (Date.now() - start > TIME_BUDGET_MS) { Logger.log('...stopped early (time budget).'); break; }
    var code = codes[c];
    var threads = siteLabels[code].getThreads(0, PREVIEW_THREADS_PER_LABEL);
    Logger.log('');
    Logger.log('=== ' + code + '  (' + siteLabels[code].getName() + ')  — newest ' + threads.length + ' thread(s)');
    prefetchMessages_(threads);
    for (var t = 0; t < threads.length; t++) {
      var msgs = messagesOf_(threads[t]);
      var msg = msgs[msgs.length - 1];               // newest message on the thread
      if (!msg) continue;
      var parsed = parseLeadBody_(msg.getPlainBody());
      var when = Utilities.formatDate(msg.getDate(), 'UTC', 'yyyy-MM-dd');
      if (parsed.email || parsed.phone) {
        readable++;
        Logger.log('  WOULD SEND  ' + when + '  name=' + (parsed.name || '(none)') +
          '  email=' + (parsed.email || '(none)') + '  phone=' + (parsed.phone || '(none)') +
          '  product=' + (parsed.product || '(none)'));
        // The sending address is printed on purpose: these sites mail through
        // Gmail, and their own notification addresses have to go into
        // OWN_EMAILS before the backfill runs, or a form that carries no
        // customer email hands the site's own address to the dashboard as the
        // lead's. The dry run is where you learn what those addresses are.
        Logger.log('              from=' + msg.getFrom());
      } else {
        unreadable++;
        Logger.log('  NO CONTACT  ' + when + '  from=' + msg.getFrom() +
          '  subject=' + String(threads[t].getFirstMessageSubject() || '').slice(0, 60));
        Logger.log('              first lines: ' +
          String(msg.getPlainBody() || '').split('\\n').slice(0, 4).join(' | ').slice(0, 200));
      }
    }
  }
  Logger.log('');
  Logger.log('DRY RUN total: ' + readable + ' would be sent, ' + unreadable +
    ' carry no readable email/phone. If the readable ones look right, run processQuoteLeadsBackfill.');
}

// MANUAL USE ONLY — not on the trigger. processQuoteLeads only looks at
// mail from the last RECENT_DAYS days`);


// ── Last five: site names still sitting inside engine comments ───────────
sub(` * "ZeeOps/Needs a site label" was wrong: it put a ZeeOps sticker on mail that`,
` * "ZeeOps/Needs a site label" was wrong: it put a ZeeOps label on mail that`);

sub(`    // assumption that an unmapped label would look like a code — so "Mylar" (5)
    // and "CS" (2) were reported while "ZEE Pack" (8) was not. The alarm built
    // to catch a missing label was itself blind to the label that went missing.`,
`    // assumption that an unmapped label would look like a code — so a 5-letter
    // label was reported while an 8-letter site NAME was not. The alarm built to
    // catch a missing label was itself blind to the label that went missing.`);

sub(`// the body ("New Quote Request — The Wax Papers") becomes the lead's name.`,
`// the body ("New Quote Request — Custom Jerseys") becomes the lead's name.`);

sub(`    // labelled matcher nor the colon-less Wax Papers one below could see a`,
`    // labelled matcher nor the colon-less one below could see a`);

sub(`    // The Wax Papers form emits colon-LESS labeled fields ("Name Jose
    // Rodriguez", "Email x@y.com", "Product custom-deli-papers"). Only exact`,
`    // Some forms emit colon-LESS labeled fields ("Name Jose Rodriguez",
    // "Email x@y.com", "Product team-jerseys"). Only exact`);


sub(`var OWN_EMAILS = []; // add any other address you forward from, e.g. 'you@work.com'`,
`// FILL THIS IN AFTER THE FIRST previewLeads RUN. All five sites mail through
// Gmail accounts, so their notification addresses look exactly like a customer's
// (both are @gmail.com) and SITE_DOMAINS cannot rule them out the way it does
// for a site that mails from its own domain. If a form ever arrives without a
// customer email in the body, the From-header fallback would then record the
// SITE'S OWN address as the lead's. previewLeads prints "from=" on every thread
// it reads — put each site's sending address here.
var OWN_EMAILS = []; // e.g. 'tvu.forms@gmail.com', plus any address you forward from`);

// ── The direct-mail pass is OFF in this mailbox ──────────────────────────
// A person's own email to info@<sports site> is ALREADY filed, by the server:
// lib/emailsweep.ts mirrors this very mailbox (MIRRORED_MAILBOXES) and turns
// every stranger's thread into a lead ("Emailed <address> directly — …"), with
// its own pitch filter and a look-up of the lead that customer is already on.
// Running the engine's direct-mail pass as well filed the same email twice:
// on its first run (30 Nov 2026) it made a second lead for an enquiry the
// mirror had filed the day before, and attached a customer's reply to a lead
// the mirror was already tracking. One reader per mailbox. The pass stays in
// the file, switched off, so the engine remains the one it is generated from;
// if the mirror is ever removed, flip this and nothing else.
sub(`      if (!fbAny) {
        for (var dm = 0; dm < umsgs.length; dm++) {`,
`      if (DIRECT_MAIL_PASS && !fbAny) {
        for (var dm = 0; dm < umsgs.length; dm++) {`);
sub(`var IGNORE_LABEL = 'ZeeOps/Ignore';
`,
`var IGNORE_LABEL = 'ZeeOps/Ignore';

// Hand-written mail to info@<site> is filed by the server's mirror of this
// mailbox, not by this script — see the note above the direct-mail pass in
// processQuoteLeads. false = that pass never runs and costs no Gmail calls.
var DIRECT_MAIL_PASS = false;
`);

// A form notice must never be taken for a person's own email. The packaging
// engine does not need this guard (its form notices are addressed to the site
// they came from, so "sent to" names the right site either way). Here, if the
// post of a form notice failed, the direct-mail pass below it would file the
// SAME notice under whichever site address the collecting mailbox happens to
// be — the wrong site. Form-shaped mail is left to the form path alone.
sub(`          if (!dcode || !isPersonalMail_(dmsg)) continue;`,
`          if (!dcode || !isPersonalMail_(dmsg) || looksLikeFormSubmission_(dmsg.getPlainBody())) continue;`);

// codeFromMessageText_ does not read the recipient here (see above), so asking
// Gmail for To and Cc on every unlabelled message would be two wasted calls a
// message on every run — and the daily allowance is what stopped the other
// dashboard's intake twice.
sub(`codeFromMessageText_(ubody, umsgs[um].getFrom(), recipientsOf_(umsgs[um]), umsgs[um].getSubject())`,
`codeFromMessageText_(ubody, umsgs[um].getFrom(), '', umsgs[um].getSubject())`);

// ── Whose address is a header? Not the customer's, in this mailbox ───────
// The packaging engine, when a form carries no email, takes the customer's
// address from Reply-To or From. That is safe there: its form notices are sent
// from the sites' own domains, which isOwnAddress_ recognises. Here they are
// sent from Gmail accounts nobody has listed (OWN_EMAILS is empty), and more
// than a quarter of the sports form leads on record are phone-only (56 of 202,
// 30 Nov 2026). Reading a header for those would give every one of them the
// site's own sending address as "their" email — and the server merges leads
// that share an email. Worse, a notice sent by the mailbox itself would be
// taken for our own reply and skipped. So a FORM is read exactly as it always
// was — body only — and headers are believed for one kind of mail alone: a
// message a person wrote by hand to one of our addresses (byHand, passed by the
// sweep's direct-mail pass).
sub(`function leadFromMessage_(msg) {
  var plain = msg.getPlainBody();
  var parsed = parseLeadBody_(plain);
`,
`function leadFromMessage_(msg, byHand) {
  var plain = msg.getPlainBody();
  var parsed = parseLeadBody_(plain);
  // Not written by hand = a form notice: the body is the only source of the
  // customer's contact, as it has always been in this file. See the generator.
  if (!byHand && (parsed.email || parsed.phone)) return parsed;
`);
sub(`  var heads = [String(msg.getReplyTo() || ''), from];
`,
`  var heads = byHand ? [String(msg.getReplyTo() || ''), from] : [];
`);
sub(`          var dparsed = leadFromMessage_(dmsg);`,
`          var dparsed = leadFromMessage_(dmsg, true);`);

// ── Engine comments added since the sports file was last generated ───────
sub(` * A site's own form notice, sent through a shared mailbox (info@zeecustomboxes.com)
 * with the SITE's name as the display name and the site's domain in the
 * subject — "Hot Dog Trays" / "Quote request — Hot Dog Serving Tray —
 * hotdogtrays.com". No footer URL, no sending domain of its own, no Gmail label
 * the script reads: a Polish pitch through it on 9 Nov 2026 was "not a form".
 * Both signals must agree — the display name, squashed, is the domain's stem,
 * AND the subject names that exact domain — so a pitch whose subject merely
 * mentions our site ("Quick question about hotdogtrays.com") is not enough,
 * and the .com/.co.uk twins sharing a stem are told apart by the subject.`,
` * A site's own form notice, sent through a shared mailbox with the SITE's name
 * as the display name and the site's domain in the subject — "Example Jerseys"
 * / "Quote request — Team Jersey — examplejerseys.com". No footer URL, no
 * sending domain of its own, no Gmail label the script reads. Both signals
 * must agree — the display name, squashed, is the domain's stem, AND the
 * subject names that exact domain — so a pitch whose subject merely mentions
 * our site ("Quick question about examplejerseys.com") is not enough, and
 * twins sharing a stem are told apart by the subject.`);

sub(`      // so it used to be skipped — two real RFQs on 22-23 Oct 2026 (a 2-vial
      // peptide kit, 1,000 scrunchie gift boxes) never reached ZeeOps (owner:
      // "ye dono zeeops men kiun nahi gae"). Addressed to one of OUR site`,
`      // so it used to be skipped — real RFQs written by hand never reached
      // ZeeOps on the other dashboard before this existed. Addressed to one of
      // OUR site`);

sub(`// (Microsoft, Yahoo, Google — "Report Domain: thewaxpapers.co.uk Submitter:`,
`// (Microsoft, Yahoo, Google — "Report Domain: example.com Submitter:`);

sub(` * "To: info@thecustomstickers.co" is that site and no other.
 *
 * (A 19,000-sticker RFQ sat unmatched on 3 Oct 2026 for exactly this reason:
 * the sender's domain was theirs, the body never named us, and the only
 * mention of us was the To line.)`,
` * "To: info@<one of our sites>" is that site and no other.
 *
 * (A large RFQ once sat unmatched for exactly this reason: the sender's domain
 * was theirs, the body never named us, and the only mention of us was the To
 * line.)`);

sub(`    // The WHOLE domain: "@thewaxpapers.co" must not match info@thewaxpapers.co.uk
    // (a UK site that is not in ZeeOps — Abigail Murrell, 24 Oct 2026).`,
`    // The WHOLE domain: "@example.co" must not match info@example.co.uk, which
    // would be a different site (or not ours at all).`);

sub(`// real leads sat there on 14 Oct 2026 (an RFQ with two product photos, a Retail
// Packaging quote with two images, a Coffee Sleeves quote with a PDF, a Paper
// Cups quote with a PDF). Files now share a ~3MB raw budget; anything over it`,
`// real leads sat there on one day in Oct 2026, each a quote with photos or a
// print PDF attached. Files now share a ~3MB raw budget; anything over it`);

sub(`    // thecustomfolders.com (15 Oct 2026) mails a two-column table with
    // lower-case labels and no colon at all: "name Monica Baalmann", "phone`,
`    // One site mails a two-column table with
    // lower-case labels and no colon at all: "name Monica Baalmann", "phone`);

sub(`      // Hand-written mail relayed by the info@ group ("Norty Cohen via Info All
      // Brands <info-all@…>", customer in Reply-To): the sender is the
      // Reply-To, never an address that happens to sit in the body. Norty
      // Cohen's enquiry (6 Nov 2026) was filed under a colleague's address
      // lifted from a tracking link in his signature.`,
`      // Hand-written mail relayed by a Google Group ("Norty Cohen via Some
      // Group <group@…>", customer in Reply-To): the sender is the Reply-To,
      // never an address that happens to sit in the body. One enquiry was
      // once filed under a colleague's address lifted from a tracking link in
      // the sender's signature.`);

sub(`  // Mail to info@<site> reaches us through a Google Group, which rewrites
  // From to the group's own address ("heshyginzberg via Info All Brands
  // <info-all@…>") and keeps the customer in Reply-To. A customer's "RE:"
  // follow-up then looked exactly like our own reply and was skipped (sample +
  // delivered pricing request, Packmio, 16 Nov 2026). Relayed mail is theirs.`,
`  // Mail to info@<site> may reach us through a Google Group, which rewrites
  // From to the group's own address ("someone via Some Group <group@…>") and
  // keeps the customer in Reply-To. A customer's "RE:" follow-up then looks
  // exactly like our own reply and would be skipped. Relayed mail is theirs.`);

fs.writeFileSync('/tmp/.sports-subs-count', String(subs.length));
for (const [from, to] of subs) {
  const n = s.split(from).length - 1;
  if (n !== 1) throw new Error(`replacement matched ${n} times (expected 1):\n${from.slice(0, 160)}…`);
  s = s.replace(from, to);
}
fs.writeFileSync(OUT, s);
console.log(`wrote ${OUT} (${subs.length} roster replacements)`);

// ── The audit that makes the promise real ────────────────────────────────
// "The sports script contains nothing about packaging" is a claim, and a claim
// about ABSENCE is only worth what the check behind it is worth. So: every
// packaging site's id, domain, short code and store name, plus the words that
// only belong to that dashboard — if any of them survives anywhere in the
// generated file, including inside a comment, this throws and no file is used.
const FORBIDDEN = [
  'shopcardboardboxes', 'thetubepackaging', 'smallfoodboxes', 'kraftboxpack', 'theburgerboxes',
  'zeecustomboxes', 'thecandlepackaging', 'thepapercups', 'peptidesboxes', 'thecoffeesleeves',
  'thewaxpapers', 'thecustomstickers', 'zeepack', 'thecerealboxes', 'hotdogtrays',
  'theburgersleeves', 'thecandlesleeves', 'cardboardcups', 'shopbubblemailers', 'insertshub',
  'thediecutstickers', 'customperfumeboxes', 'shopdisplayboxes', 'lipboxes', 'thepolymailers',
  'theretailpackaging', 'packagingbee', 'theproductboxes', 'woocommerce', 'packaging',
  'zee pack', 'zee custom', 'candle', 'burger', 'sleeves', 'paper cups', 'perfume', 'cardboard',
  'wax paper', 'cereal', 'hotdog', 'bubble mailer', 'sticker', 'peptide', 'tube packaging',
];
const CODES = ['SCB', 'TTP', 'SFB', 'KBP', 'TBB', 'ZCB', 'TCP', 'TPC', 'TCS', 'TWP', 'CPB',
  'TCSL', 'TCST', 'TCRB', 'HDT', 'TBSL', 'CBC', 'SBM', 'IH', 'TDCS', 'SDB', 'PB'];

// The lists above were typed in August and missed every site added since. So
// the packaging roster is also read straight out of the engine this file was
// generated from: every domain, every domain stem and every short code in its
// SITE_DOMAINS, SITE_CODES and STORE_NAME_CODES, minus anything sports owns.
{
  const src = fs.readFileSync(SRC, 'utf8');
  const block = (name) => { const a = src.indexOf(`var ${name} = {`); return src.slice(a, src.indexOf('};', a)); };
  const sportsCodes = new Set(SPORTS.map((x) => x.code));
  for (const m of block('SITE_DOMAINS').matchAll(/^\s*([A-Z]{2,6}):\s*'([^']+)'/gm)) {
    if (!sportsCodes.has(m[1]) && !CODES.includes(m[1])) CODES.push(m[1]);
    const stem = m[2].split('.')[0];
    if (!FORBIDDEN.includes(stem)) FORBIDDEN.push(stem);
  }
  for (const m of block('STORE_NAME_CODES').matchAll(/^\s*'([^']+)':/gm)) if (!FORBIDDEN.includes(m[1])) FORBIDDEN.push(m[1]);
  for (const w of ['info-all', 'dev@', 'mylar', 'folders', 'hang tag']) FORBIDDEN.push(w);
}

const hits = [];
s.split('\n').forEach((line, i) => {
  const low = line.toLowerCase();
  for (const w of FORBIDDEN) if (low.includes(w)) hits.push(`${i + 1}: ${w} — ${line.trim().slice(0, 90)}`);
  for (const c of CODES) if (new RegExp(`\\b${c}\\b`).test(line)) hits.push(`${i + 1}: ${c} — ${line.trim().slice(0, 90)}`);
});
if (hits.length) {
  console.error(`\nAUDIT FAILED — ${hits.length} packaging reference(s) left in ${OUT}:`);
  hits.slice(0, 40).forEach((h) => console.error('  ' + h));
  process.exit(1);
}
console.log('audit clean — no packaging site, code, domain or store name anywhere in the sports file');
