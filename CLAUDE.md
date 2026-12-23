# CLAUDE.md — operating rules for this repo

ZeeOps live-chat + CRM dashboard. Next.js 16 (App Router) · React 19 · Tailwind v4 ·
Supabase Postgres · Groq. Deployed on Vercel, aliased to **https://chat.zeeops.dev**.

These rules are the standing brief. Follow them without being reminded.

---

## 1. Autonomy

- **Never ask for permission or confirmation.** Decide and proceed. If a choice is
  ambiguous, pick the option most consistent with the rest of the codebase, state the
  assumption in your final report, and keep going.
- **Every session ends with a commit and a production deploy** — `vercel --prod --yes`.
- **Never end a session with uncommitted work.** If you touched it and it builds, it
  ships. Half-finished work left in the working tree is the failure mode this rule
  exists to prevent.
- Verify before deploying: `npm run build` **and** `npx tsc --noEmit`. After deploying,
  actually fetch the affected production URL and confirm it returns 200 and renders.

## 2. Git hygiene

- **Never `git add -A`** (nor `git add .`). Stage every path explicitly, by name. The
  working tree routinely contains build output, probes and scratch files.
- **All throwaway scripts, probes and one-off tests go in `scratch/`**, which is
  gitignored. Never leave an ad-hoc `*.mjs` at the repo root — six of them once had to
  be cleaned up by hand.
- **Never commit `.env.local`** or anything carrying a credential. `.gitignore` covers
  `.env*`; confirm with `git check-ignore -v .env.local` before staging when in doubt.
- **The GitHub repo `iamzeeshaikh/chatbot-widget` is PUBLIC.** A shared secret sat in a
  committed script for nine days once. Secrets belong in Vercel env vars or Apps Script
  Script Properties — never in a file git can see.
- Commit messages: one line, plain English, describing the behaviour change from the
  user's point of view — not the mechanics. Match the existing log style.

## 3. Architecture — the rules that break things when ignored

### No DDL. Ever.
There is **no DDL access to the database**. Do not write migrations, do not add
columns, do not add tables. **All new per-session state is stored as `chat_logs`
control rows** — a reserved `role` value with a JSON body, where the newest row for a
session wins on read. Older rows are never deleted; they are the audit trail.
See `lib/mode.ts`, `lib/assignment.ts`, `lib/crm.ts` for the pattern.

### Every new control role MUST be registered in `lib/controlroles.ts`
That file is the single source of truth for "is this row a real message or internal
state". A role missing from it leaks raw JSON into the chat transcript and the
conversation list, looking like the bot replied to the agent.

### The `session_message_summaries()` denylist — this bug has shipped TWICE
The conversations list gets its per-session preview from the Postgres function
`session_message_summaries()`, which carries **its own hardcoded denylist of roles
inside the database**. We cannot alter it (no DDL). It therefore **cannot see any role
added after it was written** — an unknown role comes back as that session's
`preview` / `last_role` / `last_at`, i.e. raw control JSON rendered as the last message.

**Consequence: registering a role in `lib/controlroles.ts` is not sufficient on its
own.** `app/api/admin/conversations/route.ts` re-checks every summary against
`isControlRole()` in Node and repairs any session the DB got wrong (`withoutControlRows`).
**Do not remove that guard.** After adding any control role, re-check the conversations
list preview and confirm no JSON appears.

Also: the DB summary **counts** control rows as messages. New roles must be subtracted
from `message_count` in the same file, or (say) three CRM notes read as three extra
chat messages.

### Registered control roles today
`mode`, `contact`, `tags`, `lead_capture`, `reply_author`, `lead_status`, `assignment`,
`blocked_visitor`, `push_sub`, and the CRM ones — `crm_stage`, `crm_note`, `crm_field`,
`crm_value`, `crm_task`, `crm_prefs`, `crm_reminder`, `crm_lost` (why a lead was lost), `crm_missed` (the "Missed — reply now" pin). The `crm_*` set lives in
`CRM_ROLES` (`lib/crm.ts`), which `controlroles.ts` spreads and the conversations route
subtracts from the message count, so adding a new `crm_*` role to that one array wires
up both protections at once.

### One lead or four hundred: stage changes go through `lib/stagechange.ts`
`applyStageChange()` is the ONLY place a stage is written. `/api/leads/[id]/stage`
and `/api/pipeline/bulk` both call it, which is what guarantees the two-row write —
`crm_stage` plus the legacy `lead_status` mirror sharing one `created_at` — cannot
drift between the single and bulk paths. Do not inline that write anywhere else.

Bulk edits (`lib/bulk.ts`, `/api/pipeline/bulk`) follow three rules:
- **Access is decided per lead, never per batch.** `resolveSitesForIds` batches the
  *lookup* (two queries for the whole selection) but still runs `canAccessSite` for
  every id. Out-of-scope leads are skipped and reported, never applied, and never
  fatal to the batch.
- **Writes run in waves of `BULK_CONCURRENCY`** — not all at once (800 sockets at a
  Micro Postgres that has already fallen over once) and not sequentially (400 round
  trips would time out).
- **Partial failure is normal and reported.** Control rows are append-only, so there
  is no transaction to roll back and the response says exactly which ids landed.
  Undo is a *compensating write* (a further row restoring the previous value), not a
  rollback — history keeps both events on purpose.

Anything reading a lead's current stage for a "before" value must mirror
`loadPipeline`'s fold, including the legacy `lead_status` fallback and its
`stagePairAt` guard. Reading only the newest `crm_stage` row calls a pre-CRM lead
"new" and writes a false `previous` into the timeline — see `currentStateFor` in the
bulk route.

### Identity — "is this the same person?" — lives in `lib/identity.ts`
`samePhone` / `phoneKey` / `groupSameParty`. Phones are compared on their **last 9
digits**, never on the full digit string: the same line arrives as `+92 300 4567890`,
`0300 4567890`, `00923004567890` and `3004567890`, and no two of those are equal.
`findRelatedLeads` and search grouping both go through it, so the record page and the
search palette can never disagree about who is who. Search also builds its SQL phone
pattern from that same key — built from the typed digits instead, the wildcards demand
a digit that a differently-prefixed stored number does not have, and the row is never
fetched for Node to verify.

### Inbound email (Phase 6): poll threads we started, never the mailbox
`lib/emailsweep.ts`, cron `*/10` in `vercel.json`. Reading replies needs
**`gmail.readonly`** — the Gmail API has no per-thread read scope, and
`gmail.metadata` returns headers without bodies. The restriction is therefore
ours to enforce: the sweep only ever calls `fetchThread(threadId)` for a
`threadId` off a `crm_email` row WE wrote. There is deliberately **no list or
search helper in `lib/gmail.ts`**, so the wider inbox is unreachable by
construction rather than by policy. Do not add one.

**The one exception (owner decision 2026-12-23, "Gmail-started leads").** The owner
approved, knowing it lists each agent's recent mail and not only exact lead addresses,
ONE morning job: `lib/convolead.ts` (cron `/api/crm/convo-leads`). It alone may call
`convoLeadMailIds` / `convoLeadHeaders` in `lib/gmail.ts`, and their limits live there,
not in the caller: two fixed queries (own sends / received mail, never caller text),
1-7 days (the job uses 3), ids only and at most 300 a side per mailbox per run, then a
fixed header list (no body) for at most 120 received messages in threads the agent also
wrote in, then `fetchThread` for at most 15 candidates. Packaging + ZeeDesk agents with
a connected, readable Gmail only; never sports, admins, the designer, or a shared /
watched / mirrored / service-account mailbox. Nothing else may list or search an agent
mailbox: every other read keeps the thread-only / exact-address rule above. Widening
this job (more days, more mail, bodies before the filters, other mailboxes, another
caller) needs a new owner decision, recorded here.

`GMAIL_SCOPES` (send + settings.basic) stays the *required* set; `GMAIL_READ_SCOPE`
is requested alongside but optional, so a connection made before Phase 6 keeps
sending and only reply capture reports "reconnect". Deduped on Gmail's immutable
message id, so the sweep is safe run late, twice or after a missed window.

Failures are never swallowed: every per-agent error lands in a `crm_email_sweep`
row on the reserved `zeeops-crm` site and is surfaced by the sweep endpoint.

**Inbound attachment limits are NOT the outbound ones.** Outbound is capped
because Gmail refuses a message over 25MB *after* base64; inbound is already
through Gmail, so the only question is what we will store. Copying the 10MB
outbound cap to inbound refused an ordinary 11.3MB phone photo — the common
case for artwork approval, not an edge case. `MAX_INBOUND_ATTACHMENT_BYTES`
(25MB) is separate on purpose; the Supabase bucket's own file-size limit must be
raised to match or the upload fails after the download has already been paid for.
A refusal is recorded on the row with its reason, shown inline on the timeline,
and `isRetryableSkip()` decides whether `/api/leads/[id]/email/attachment` offers
a retry — a size refusal is retryable because the limit that caused it may since
have been raised. Never leave a dead chip pointing at a file nobody can get.

**Quote stripping fails safe, in both directions.** `splitQuoted` cuts at the
first quote marker, signature or attribution, but a `--` signature and an
`-----Original Message-----` banner are explicit delimiters while "On … wrote:"
and a bare `From:/Sent:` block are inferences. Where the boundary was *inferred*
and real prose still sits below it, the boundary is abandoned and the whole
message is shown — bottom-posted and inline replies are common and hiding a
sentence a customer wrote is the one unacceptable outcome. A reply that is
entirely quote (an attachment on its own) is flagged `textless` rather than
having its quote promoted into the body, which used to render as though the
customer had sent our own words back at us. `parseCrmEmailIn` re-applies that
test on **read** via `isAllQuote()`, because rows written before the fix already
have the quote in `body` and control rows are append-only — there is nothing to
migrate, so the repair belongs at the read edge.

A customer reply deliberately does **not** move `lastContactedAt` — that measures
OUR outreach and feeds the follow-up cadence, so folding inbound into it would
make an ignored lead look freshly worked. It sets `lastReplyAt` and increments
`unreadReplies` instead, which is what drives the "waiting on you" badge on the
record, the board card and the list.

### Push subscriptions dedupe on the DEVICE, not the endpoint
`push_sub` rows fold by endpoint, which catches a repeat save of the same
subscription but not a *new* endpoint from a browser that already had one — and a
browser can mint several. Three live endpoints once appeared for one member inside
one second, and two sat on another account for three weeks, each getting its own
copy of every notification. Nothing retired them: an orphan is only cleaned up when
a send returns 404/410, and a **live** orphan never does.

So `savePushSubscription` takes a `did` — a stable per-browser-profile id minted in
localStorage (`zee-push-did`, `pushDeviceId()` in `app/page.tsx`) — and retires any
other active row with the same email + `did` before inserting. One member on one
profile therefore holds at most one subscription, and re-subscribing replaces.
Rows predating `did` are deliberately left alone: they are unattributable, and a
member genuinely running a laptop and a phone would lose one. They retire when they
die. `scratch/test-push-dedupe.mjs` asserts all four cases against the real module.

### Member-scoped rows go on a reserved site, not a lead
`crm_prefs` and `crm_reminder` belong to a *member*, not a conversation, so they live on
the reserved `zeeops-crm` site (`lib/reminders.ts`) — the same trick `push_sub` uses with
`zeeops-push`. A reserved site is in nobody's site scope, so those rows cannot reach a
conversation list, a task list or a preview at all. They are registered in `CRM_ROLES`
anyway as a second line of defence.

### Scheduled work: a secret-protected endpoint driven by an external clock
`/api/tasks/reminders/sweep` (declared in `vercel.json` as a `*/5` Vercel Cron; the team
plan is Pro, so sub-daily schedules are allowed). It accepts
`Authorization: Bearer $CRON_SECRET` (what Vercel Cron sends) or `x-cron-secret`, mirroring
the `x-quote-secret` style `/api/quote-intake` already uses; a signed-in admin can also run
it by hand, and `?dryRun=1` reports without sending or writing.
**`CRON_SECRET` must exist in the Vercel environment or every scheduled run 401s and
reminders silently never fire** — the endpoint says so explicitly in its 401 body.
The job derives everything from current task state and is idempotent, so running late,
twice, or after missing a window is safe.

### Pakistan-time calendar math lives in `lib/datetime.ts`
`pktDayKey` / `pktOffsetMs` / `pktDateTimeToUtc` / `pktPartsOf` / `pktDayKeyOffset` /
`formatDueLabel`. Anything that means "today", "overdue" or "tomorrow 10am" must go
through these — they use the timezone database via `Intl`, never a hardcoded `+5`.
Task due dates are entered as Karachi wall-clock and converted **server-side**; the
browser's own zone never enters into it. `scratch/pkt-real-impl.test.mjs` asserts the
buckets against the real modules and passes under `TZ=America/Los_Angeles`,
`TZ=Pacific/Kiritimati` and `TZ=UTC` — re-run it after touching any of this.

### Deployment skew: agents' tabs stay open for DAYS across deploys
A tab loaded before a deploy holds a bundle whose lazily-loaded route chunks no
longer exist on the server. Clicking Pipeline/Tasks then fails: the URL changes
but the route chunk 404s. This was misdiagnosed once as a pointer-target bug —
`scratch/nav-click.mjs` passes (cold load = fresh bundle) while a stale tab
reproduces it. Four nets now cover it, all needed:
- **Vercel Skew Protection is ON** (12h, set via the project API — not in any
  file here; check with `vercel project inspect` / the dashboard if in doubt).
  Old tabs get their own deployment's assets via the `?dpl=` param for 12 hours.
- **`app/error.tsx` auto-reloads on chunk-load errors.** Next 16 renders the
  error boundary when a route chunk 404s (it does NOT keep the old page — the
  old `pathname === '/'` fallback guard could never fire for this). A
  sessionStorage stamp limits it to one attempt/minute so a truly broken server
  shows the card, not a reload loop.
- **`navigateTo` (app/page.tsx) hard-navigates if the dashboard is still
  mounted 1.5s after `router.push`** — the net for a push that dies without
  reaching an error boundary.
- **`DeployRefresh` (root layout) polls `/api/version` every 5 min** and on a
  new deployment id reloads hidden tabs immediately, shows a reload pill on
  visible ones, and reloads when the tab next goes hidden — but NEVER while any
  textarea holds text (composer/note/task draft). `/api/version` is env-var
  only, no DB, no auth — the deployment id is already public in every asset URL.
`scratch/deploy-skew.test.mjs` verifies all of it end to end: it loads the
dashboard, runs a real `vercel --prod --yes --force` deploy UNDER the open tab,
then asserts one click still lands a rendered /pipeline, the pill appears, a
draft blocks the hidden reload, and a chunk-404 tab self-heals. It costs a real
production deploy per run — run it when touching any of the four nets, not
routinely.

### The dashboard header must not move after first paint
Every count in the nav (Conversations, Visitors live, the Tasks badge, unread
replies) arrives from its own fetch a second or two after paint. When those
badges were rendered conditionally, each one that appeared widened the tab strip
and pushed Pipeline and Tasks sideways — and once the strip was wide enough the
whole header wrapped to a second row and moved them 45px down as well. A click
already aimed at Pipeline then landed on the logo button, which quietly switches
to Overview, so the first click looked like it did nothing and the second
worked. **This was reported as a router bug and was not one.** Badges are now
rendered from first paint and merely `invisible` until they have a value, with
`tabular-nums` and a `min-w-` so a count going 9 → 10 → 100 does not move
anything either. Keep any new header chrome to that pattern.

**Redesigned 2026-10-21 at the owner's request** (supersedes the wrapped
grid / segmented pill described in earlier history): the nav is an underline
tab bar — no container, active tab = dark text + a 2px accent underline drawn
by `::after` (absolutely positioned, so the footprint never changes), muted
inactive tabs, counts as small rounded counters in the flow and always
rendered (grey at zero). Keyboard focus is a thin offset ring via
`:focus-visible` only. Below `2xl` the nav takes its own row under the brand
and controls and **scrolls horizontally** (hidden scrollbar) instead of
wrapping; from `2xl` it sits inline. **Every entry is a real `<a href>`**:
the dashboard tabs are `/?tab=overview|conversations|visitors|billing|performance`
(loading that URL opens the tab — the restore effect reads `?tab=`), the rest
are their routes. A plain left click is intercepted (`setTab`, no reload);
Cmd/Ctrl/Shift/Alt-click, middle-click and the context menu fall through to
the browser, so "open in new tab" works everywhere.

Account-level things (identity, Members, Sign out) belong in the avatar menu,
not loose in the bar. That is also what bought the space to fit one row.

`scratch/nav-click.mjs` is the regression test: it aims at an entry, waits, then
clicks the *recorded* coordinates — a person cannot re-aim mid-movement either,
and a test that re-reads the position right before clicking can never catch this
class of bug. Run it against **production** (`BASE=…`), with `CLICK_AT` sweeping
1500–4500ms, since the shift is driven by real API latency and does not
reproduce against a fast local server.

### Do not restructure `app/page.tsx`
It is one ~3,400-line client component and it works. Edit it **surgically** — add to it,
never reorganise, re-split or "clean it up". Keep list sorts stable (sort by
`created_at`, not `last_seen`) and key message/detail effects on `session_id` rather
than the object, or the polling UI churns and flashes.

### A standard member may not see customer contacts — and that is a READ EDGE, not a UI state
`lib/pii.ts` decides. **Admins always see contacts; everyone else does too unless their
workspace carries `contactprivacy` in `WORKSPACE_FEATURES` — which today is SPORTS ONLY.**
Packaging's agents must keep seeing every email and phone: they are the ones who ring the
customer back, and the rule was deliberately moved off "any standard member" onto the
workspace list the day packaging's own agents were switched to standard. Added 2026-08-29
for the sports workspace, whose owner wants an agent to work every lead and email it
**without ever learning the address or number**. Masking the `email` and `phone` columns is the easy
half and by itself it leaks: a quote lead carries the whole original form email in
`message` ("Email: … Phone: …"), a chat transcript carries whatever the visitor typed,
an inbound reply carries the customer's own signature in `quoted`, and the Billing row
carries `quote_message`. **That last one shipped as a real leak and was caught by the
probe, not by review** — 20 addresses readable in a response whose `email` field said
"hidden". So free text is scrubbed by pattern wherever it is served, at every one of
these edges: `lib/pipeline.ts` (card name falls back to the email), `lib/leadrecord.ts`
(contact, captured, quoteMessage, notes, timeline, sent + inbound email), leads-list,
leads-billing, conversations, messages, visitor, chat-download.

Two consequences that are easy to miss and both were bugs before they were fixed:
- **The send resolves the recipient server-side** (`leadRecipient`), because the browser
  was handed a masked address and posts it straight back. CC is dropped for such a
  member — a CC to themselves delivers a message whose `To:` header is the address they
  may not read — and the SEND RESPONSE is masked too, or the whole thing unravels in one
  line.
- **A value you cannot read, you cannot overwrite**: `/api/leads/[id]/field` refuses
  email/phone from a non-admin, or an agent could point the lead at their own address.

**Per member too (2026-11-10):** a packaging standard member can carry the same rule on
their own — `hide_contacts: true` in their Supabase auth `user_metadata` (Members page:
"Hide customer contacts"), read into `Member.hideContacts` by `getMember`/`memberByEmail`.
`canSeeContacts` returns false for them, so every edge above masks for them with nothing
else to wire. On for `marktaylor@shopcardboardboxes.com`. Two edges that only packaging has
were fixed with it: the record's task titles and pending bot draft (`hideContacts` in
`lib/leadrecord.ts`; the bot-draft send uses the stored draft's To/Cc), and **pushes** —
`lib/push.ts` scrubs title/body for such a member (fails closed), because the quote bot's
pushes say `name || email`. `scratch/pii-leak-probe-pk.mjs` (`WHO=mark|samir|admin`,
`IDS_FROM=mark`) is the packaging probe.

`scratch/pii-leak-probe.mjs` is the regression test and the only honest way to make an
absence claim: it reads every real address and number for the workspace out of the
database, then hunts for them in every agent-visible response — and runs the same hunt
as an admin, who must still find them. A pass where nobody sees anything means the probe
is broken, and it says so.

### A standard member with no sites picked covers the whole workspace
`memberSites` (lib/auth.ts): admin → every site in the workspace; standard → their
`assigned_sites`, **or the whole workspace when that list is empty**. Empty used to mean
"nothing", which read as a broken account, and listing every site on every member is the
kind of thing that stays correct only until the next site is added and one member is
missed. Narrowing still works: pick sites and only those apply. Empty never reaches
outside the member's own workspace.

### Sales ledger: three streams, admins only, one master view for the owners
`/sales` (added 2026-09-16). Each business keeps its own ledger — packaging has
**Model Town Direct** (`pk_direct`) and **Old Lead Partner Orders** (`pk_partner`),
sports has **Sports Jerseys** (`sp_direct`). The partner stream is kept apart on
purpose: the same Model Town team sold under a different arrangement (leads sold to a
partner, fee waived, the partner's closed orders handed to us to produce), so the
partner owes that money, not the end customer. Never fold it into direct sales.
- **Pure arithmetic lives in `lib/salescore.ts`** and is used by the page, the API and
  the CSV export alike, so the three cannot disagree. Storage and the rate lookup are in
  `lib/sales.ts` (server only). `scratch/sales-core.test.ts` (run with
  `node --import ./scripts/ts-resolve.mjs`) and `scratch/sales-probe.mjs` cover it.
- **Storage:** one `crm_sale` snapshot per save on the reserved `zeeops-crm` site,
  session `zeeops-sales-<workspace>`, newest per sale id wins; delete = a snapshot with
  `deleted: true`. The workspace is checked on write AND on read.
- **Access:** admins of the workspace only (`canUseSales`), refused in every route.
  `?scope=master` spans both businesses and is for `SALES_OWNERS` only; it is
  **read-only** — a sale is edited on its own business's dashboard, and an edit by id
  must find the sale in the caller's own ledger first.
- **Money rules:** received / fees / net / outstanding / status are derived from the
  payment list, never typed. Each payment carries the PKR rate it was actually
  converted at; until one is entered, today's mid-market rate (open.er-api.com, cached
  6h) stands in and the figure says *est.* An unpaid order's outstanding is always an
  estimate and is not counted as "needs a rate". Refunded/cancelled sales stay listed
  but are excluded from money totals.
- The 11 sales that lived in spreadsheets were imported by `scratch/import-sales.mjs`
  (idempotent). No rate was recorded for any of them — that is why they show *est.*
- **Payouts and expenses (2026-10-09)** sit beside the ledger on `/sales`
  (`app/sales/money.tsx`), stored the same way: `crm_payout` on
  `zeeops-payouts-<ws>` and `crm_expense` on `zeeops-expenses-<ws>`
  (`lib/payouts.ts`, `lib/expenses.ts`). Money reaches the Pakistan bank by two
  routes — PayPal → GBP (PayPal's margin) → Wise → PKR, or Wise USD → PKR — so an
  unwithdrawn payment is estimated under mid-market by its route (`ROUTE_HAIRCUT`,
  4% / 0.6%). **Recording a payout locks its real rate (PKR in ÷ USD out) onto the
  oldest unsettled payments of that route, whole payments only, FIFO**
  (`allocatePayout`); it writes the payout snapshot first, then one sale snapshot per
  locked payment, and deleting the payout is the compensating unlock. A payout cannot
  be edited — delete and re-enter. Expenses carry the month they belong to (a salary
  paid on the 3rd is last month's) and the card shows net-after-expenses for the month
  the table is filtered to. `scratch/payouts.test.ts` covers the arithmetic.

### Opportunities (packaging only, 2026-10-21)
`/opportunities` + `/api/opportunities` (`WORKSPACE_FEATURES` 'opportunities').
Four derived lists — customer waiting on us, invoice sent / payment due, can
close this month (hot), older opportunities — plus a month strip and a
leaderboard. **Everyone in the workspace sees every lead and every amount**
(owner's rule), so there is no owner narrowing. The scoring is pure
(`lib/opportunities.ts`) and the loader (`lib/opportunityload.ts`) only folds
rows through it, so `scratch/opps-backtest.ts` (winds the clock back over real
history, reports precision/recall against Sales-ledger wins) tests exactly what
ships. Two data traps it handles: an agent's own Gmail reply arrives as a
`crm_email_in` from an @site-domain address (that is OURS), and imported mail
carries the import time in `created_at` — events are timed by the JSON `at`.
Alcohol / religious orders are flagged "decline", never counted as chances.
The result is cached 3 minutes per site scope (it reads ~20MB of mail bodies).

### Lost inquiries (packaging only, 2026-11-10)
`/lost` + `/api/lost` (`WORKSPACE_FEATURES` 'lost'), `lib/lost.ts`. Every lead whose
CURRENT stage is Lost, newest lost first, with product/size/qty read off the enquiry
(`orderDetails` in `lib/lostreasons.ts`), reason, owner, last outreach. **It does not use
loadPipeline**: the board's 30k control-row cap is reached over a year and drops the newest
rows (all-time board: 164 Lost cards vs 291 Lost leads in the DB). It folds the stage rows
alone first (same fold + stagePairAt guard), then reads the rest for just those leads, and
applies the board's access rules itself (site scope, not-a-lead, pool / team lead /
own-leads-only, site+email merge, masking). `scratch/lost-dbcount.mjs` checks it against an
independent DB count. Reason = a `crm_lost` row `{reason, note, by, at}` (+ a CRM note),
**required** (2026-11-11) whenever a person moves a packaging lead to Lost: `/api/leads/[id]/stage`
and `/api/pipeline/bulk` refuse `stage: 'lost'` without `lostReason` (400 "Pick why this lead was
lost.") and write the reason in the same request via `lib/lostwrite.ts` (shared with
`/api/lost/reason`, which still sets it later on /lost for old leads). Every UI that can move to
Lost asks FIRST (`app/components/LostReasonPicker.tsx`: record select, board drag, list select,
dashboard leads list, bulk bar). `applyStageChange` is unchanged — bots never move to Lost. Bulk
undo back INTO Lost copies the previous reason forward (`carryLostReasonForward`). Only a row
at/after the newest move to Lost counts.
**Weekly report**: `/api/crm/lost-weekly` (cron Mon 05:00 UTC = 10:00 PKT, `?dryRun=1`),
`lib/lostweekly.ts` (pure, `npm run test:lostweekly`) + `lib/lostweeklysweep.ts`: per agent, leads
they moved to Lost in 7 days by reason + Lost leads they own with no reason, from `loadLost`; push
(no device → own-Gmail email, `emailFallback`) + a "Review your Lost leads" task on their newest
reason-less lead; admins get a combined summary. Ledger `crm_opp_alert` rows on session
`zeeops-lost-weekly`, written before the send. Recover =
`/api/lost/recover` (`dryRun: true` reports without writing): applyStageChange to a live
stage + setAssignment + a "Recovered from Lost by X" note, only for ids currently Lost; an
own-leads-only member can only assign it to themselves.

### Opportunities alerts (packaging only, 2026-10-21)
`/api/crm/opp-alerts` (cron `*/5`, `?dry=1`, `?dry=1&at=<iso>` to preview a
window) → `lib/oppalertsweep.ts` → the pure decisions in `lib/oppalerts.ts`
(`npm run test:oppalerts`). Numbers come from `loadOpportunities()` — the same
loader the page uses — so a push says what the page says. Three alerts, each to
an agent BY NAME with a link into `/opportunities?agent=<key>&list=…`: the
20:00 PKT daily summary (kind `morning` in the ledger keys; the team works
evenings, so the owner moved it from 10:00 on 2026-10-22 — "Good evening
Samir…"; one per agent with anything; unassigned waiting customers as a line
to every agent; admins get the totals), the 2 h "customer waiting" nudge to
the owner and the 24 h escalation to admins, and the month-end leaderboard
(last day, 18:00). Quiet hours 04:00–12:00 PKT hold (US working hours are
our night; nothing is queued — the state is recomputed and sent at the first
run after 12:00). **An agent with no push device gets the alert as an email
in their own inbox instead**, sent from their own connected Gmail
(`emailFallback` in the sweep); neither → `unreachable` on the `sent` row.
At-most-once is a `crm_opp_alert` ledger row per key on `zeeops-opp-alerts`,
written BEFORE the push. A wait older than 72 h is backlog (digest only, no
nudge) and nudges are capped at 5 per recipient per run — both exist so the
first live run cannot push 139 notifications at once, which the dry run showed.

### Parity batch with WizPack (packaging + ZeeDesk, 18 Dec 2026)
- **Opportunity alerts cover ZeeDesk too**: `runOppAlerts({ws})` runs per desk
  (`OPP_WORKSPACES`); ZeeDesk's ledger session is `zeedesk-opp-alerts`. The cron runs
  both; an admin's manual run covers only their own desk (`?ws=`).
- **Owner's evening email** (`lib/ownerdigest.ts`, pure `lib/ownerdigestcore.ts`,
  `npm run test:ownerdigest`): from 20:00 PKT, once per desk per day, ALWAYS an email
  (`lib/ownermail.ts`; packaging → shanimazhar82, ZeeDesk → shanzeeshan571,
  `OWNER_MAIL_TO` overrides): unassigned, waiting, bot-only, unsent drafts, can close,
  invoices unpaid 48h+ per agent. Run from the opp-alerts route
  (`?dry=1&digest=preview`). Ledger key claimed before the send; a failure writes an
  `ownerdigest-failed` row that health watch reports.
- **Speed ladder** (`lib/speedladder.ts`, pure `lib/speedladdercore.ts`,
  `/api/crm/speed-ladder`, cron every minute, `?dry=1`): a new chat/lead with no person
  reply → push to online agents at 0 min (packaging quote leads only; chats already
  push), admins + team leads at 5 min, owner email at 15 min (batched per desk). One
  ledger row per lead per step on `zeeops-speed-ladder`, quiet hours skip, items older
  than 60 min ignored. Health watch flags a missing hourly beat.
- **Unsent bot drafts** (`lib/draftwait.ts`, pure `lib/draftwaitcore.ts`,
  `npm run test:draftwait`): 24h / 48h push to the lead's owner from the opp-alerts
  cron (ledger on the reminders ledger, max 5 per person per run), the draft's task is
  red in Overdue, and `/api/tasks/pending-drafts` feeds the "Pending bot drafts" list on
  both Tasks screens.
- **PayPal invoice dates** (`lib/invoicestate.ts`, `npm run test:invoicestate`):
  dated with PayPal's own day (Los Angeles), and a SCHEDULED status is shown.
- **Wrong addresses and bounces** (`lib/emailcheckcore.ts` pure, `lib/emailcheck.ts` DNS,
  `npm run test:emailcheck`): before the quote bot drafts or sends a first email it checks
  the address — an obvious typo of a big provider (gmail.con, gmial.com, hotmial.com …) or a
  domain that does not exist / has a null MX (cached 6 h; a DNS timeout means "unknown" and
  never holds a send). A bad one gets a `skipped` ledger row ("address looks wrong: …"), the
  agent gets the lead + a task "Get the correct email from <name> — <address> looks wrong" +
  a note + push. Follow-ups (`sendFollowUp`, `sendQuoteFollowUp`) stop at a bounced or wrong
  address (before this, dead addresses were chased every few days: 140 failure notices in 60
  days, sales@theelmhote.com 15 times). A delivery failure the sweep reads on a thread we
  started (`isBounce`: mailer-daemon/postmaster, "(Delay)" excluded) is filed by
  `lib/bouncefile.ts`: a note on the lead AND its chat twin (`siblingSession` — the 18 Dec
  bounces for Tatsu Tea and Bibu sat only on the quote-<id> twin, invisible on the chat
  record the agents work), a task "Email to <address> bounced (<reason>) — get the correct
  email" for the owner, and a push. Packaging + ZeeDesk only. The sweep result counts `bounces`.
- **Bot drafts withdrawn** (`withdrawPendingDrafts` in `lib/draftretire.ts`, pure
  `lib/draftwithdrawcore.ts`, `npm run test:draftwithdraw`): a pending draft becomes
  `discarded` with a reason, its "Review and send" task closes and a note says so, when the
  lead (or its chat twin) is marked not-a-lead (`/api/leads/[id]/not-a-lead`) or moved to
  Duplicate (`applyStageChange`, so single and bulk alike), and when the sweep captures a
  customer email that arrived after the draft was written (never the draft answering that
  email). Packaging + ZeeDesk only.
- **Tasks follow the owner** (`lib/taskfollow.ts`, pure `lib/taskfollowcore.ts`,
  `npm run test:taskfollow`, ported from WizPack): `setAssignment` (and the agent-off move)
  give the lead's open tasks that were the owner's job — every bot task, and any task held by
  a past owner — to the new owner. Role tasks stay put (`isRoleTask`: production cost,
  late-lead check-Gmail). Never sports.
- **Composer** (`lib/emailtemplates.ts` + `/api/email-templates`, `lib/recipients.ts`,
  `npm run test:emailtemplates`, `npm run test:recipients`): six built-in templates plus an
  admin's shared ones and an agent's own (`crm_email_template` rows on the reserved
  `zeeops-crm` site, session `zeeops-crm-email-templates`; a template can never state a
  price), Bcc, and extra people in To/Cc. A non-admin's mail always goes to the lead; extras
  must be the customer's colleagues (same domain), people already on the conversation, or
  company addresses; Bcc only company addresses; a contact-hidden member gets the lead only.
  `app/leads/[id]/EmailComposer.tsx` turns this on with `extended` (packaging leads only) and
  ZeeDesk's `EmailBox` always; the send route applies `resolveRecipients` only for a
  packaging-kind workspace — the sports rule is untouched.
- **Missed calls** (`lib/missedcall*.ts`, `/calls`, `#calls`): a crm_call row with
  status `inbound_missed` and no `by`. It is NOT a person's contact: quotebot
  (`isPersonCallRow`), firstresponse and wabot skip it. Keep that in any new reader.

### Parity batch 3 with WizPack (packaging + ZeeDesk, 23 Dec 2026)
Sports is untouched by every item here: server paths check `workspaceKind(ws) === 'packaging'`,
client pieces check `browserIsPackagingKind()` (`lib/clientworkspace.ts`, the `zee-auth` cookie)
and render nothing / the old markup otherwise.
- **Dial pad country codes** (`lib/dialcountry.ts`, pure, `npm run test:dialcountry`): the pad
  has +1 US/Canada (default), +44 UK, +61 Australia; the pick is remembered per browser
  (`zee-dial-country`). A number typed with `+`, `00` (or `011` on +1) is dialled as typed; one
  without a code is read the way that country writes it or refused with a plain reason, never
  guessed. `/api/calls/target` takes `{phone, country}` (an old tab sends none = +1) and
  normalises again. A NEW record for a UK number is filed on the workspace's first .co.uk site
  as a labelled placeholder (`dialPlaceholderSite`), so `callerIdForSite` rings out from the UK
  line; US numbers and countries with no site of their own keep the old rule. Sports: the old pad.
- **Notifications bell** (`lib/notifycore.ts` pure, `lib/notify.ts`, `/api/notifications`,
  `app/components/NotifyBell.tsx`, `npm run test:notify`): every `sendPushToMember` alert is also
  kept as a `crm_notify` row (in `CRM_ROLES`) on the reserved `zeeops-crm` site, ONE session per
  member (`zeeops-notify-<ws>-<email>`); `crm_notify_read` holds what they read (newest wins). The
  bell (dashboard header, Pipeline, Tasks, lead record, Inbox, Reports, Jobs; an "Alerts" button
  on the ZeeDesk rail) lists the last 7 days, 50 max, unread count, "Mark all as read"; it polls
  once a minute while visible. A lead given by hand (`/api/leads/[id]/owner`, bulk owner) pushes
  its new owner "A lead was assigned to you" (no customer detail). The team-wide broadcast
  (`sendPushToWorkspace`) skips the jobs-only designer account. Jobs-only and own-leads-only
  accounts may call `/api/notifications`. Sports: no rows written, the route 403s, no bell.
- **Two people emailing one customer** (`lib/dupworkcore.ts` pure, `lib/dupwork.ts`,
  `npm run test:dupwork`): no new Gmail read. When the sweep records a SENT message it found in a
  thread it already polls (an `imported` outbound row) and that mailbox's member is not the lead's
  owner, `raiseDupWork` tells both (push + bell + a note in their own inbox via `emailFallback`)
  and writes a note on the lead once per colleague. Once per sender, per lead, per Karachi day:
  `crm_dup_work` ledger (in `CRM_ROLES`) on `zeeops-crm`, session `zeeops-dup-work`, written FIRST
  as the gate. Shared mailboxes (watched / mirrored) and non-members are never senders. A dry-run
  sweep counts `dupWork` and writes nothing. Reply-all / forward from the same WizPack commit were
  not ported. Sports: never reached (the imported-send branch is packaging-kind only).
- **Calls never off in silence** (`lib/callready.ts` pure, `npm run test:callready`): the
  softphone (packaging-kind only, `browserIsPackagingKind`) retries the token on network/5xx,
  runs ONE single-flight recovery loop (not one per 31005/31009), a 20 s watchdog (also on
  visibilitychange/online), never turns a ringing/live call idle on re-register, and shows a
  bottom banner (`data-testid=call-device-banner`) with the one step: phone off (red, Reload),
  microphone blocked (red), alerts off (amber, "Turn on alerts", "Not now" hides 7 days in
  `zee-call-hint-hide`). A call ringing while the tab is behind raises a system notification
  (no caller details). Each tab POSTs its phone state to `/api/calls/phone` on change and every
  minute → `active_visitors` row on reserved site `zeeops-agent-phone` (`lib/phonepresence.ts`;
  attendance rows untouched). Incoming calls (`ringableAgents`, packaging-kind): phone-off
  computers skipped, working phones first, designer skipped, cap 8; with no reports it is the
  old first eight; a failed read falls back to the old query. `/calls/ready` "Who can receive
  calls" (admins + team leads: everyone; others: own row), linked from Missed calls on both
  desks. `window.zeeCallHealth()` for headless checks. Sports: none of it runs.
- **Gmail-started leads** (`lib/convoleadcore.ts` pure, `lib/convolead.ts`, cron
  `/api/crm/convo-leads` `*/10 23,0 * * *` = 04:00-05:50 PKT; refuses outside 04:00-07:00 PKT
  unless `force=1`; `?dryRun=1` any time, writes nothing; `?model=0` skips the spam model in a dry
  run; `CONVO_LEADS=off` stops writing runs). The one owner-approved mailbox listing (see "Inbound
  email" above for its limits). A customer who STARTED a thread with an agent, was answered from
  Gmail, and has no lead or chat capture anywhere gets ONE lead: `[Custom Quote] Started in Gmail:
  <subject>` (`CONVO_LEAD_LIKE`), owned by that agent (assignment row), its thread's mail written
  as `crm_email` (imported) / `crm_email_in` rows BEFORE the lead row, so the sweep follows it
  from then on and the quote bot / speed ladder see it as already answered. Dropped before any body
  is read: colleagues and every member address, our sites' and company domains (and every
  non-freemail member domain), system / notification / calendar senders, couriers and print
  vendors, supplier domains, the intake's known spam senders, List-Unsubscribe / List-ID /
  Precedence bulk / Auto-Submitted / auto-replies, pitch subjects; threads we started; threads the
  agent never answered. The spam check's model reads the customer's first email: a sure pitch is
  skipped, an unsure one becomes a lead labelled Possible spam (ledger row + "[Possible spam]").
  NEVER billable: `.not('message','ilike', CONVO_LEAD_LIKE)` on every quote-lead read in
  `/api/admin/leads-billing` and `lib/report.ts` (`npm run test:convolead` runs the real billing
  route against a stub and fails if a convo lead changes a total). At most 20 leads a run; a
  cursor on `crm_convo_lead_run` (in `CRM_ROLES`). Undo = delete the leads whose message has
  `Run: convo-leads-<day>` and the rows on their `quote-<id>` sessions (rows carry `convoRun`).

### Enforce access server-side
Workspace isolation and per-member site access are decided **on the server**, in the
API route — never only by hiding UI. A member without access to a lead's site gets
403 whether they clicked a link or typed the id. Use `getMember` / `canAccessSite` /
`siteScope` / `memberSites` from `lib/auth.ts`; see `guardLeadAccess` in
`lib/leadrecord.ts` for the reference implementation.

### A domain belongs to ONE dashboard
`HOST_WORKSPACES` (`lib/workspaces.ts`) maps hostname → workspace:
`sports.zeeops.dev` → sports, `chat.zeeops.dev` / `crm.zeeops.dev` → packaging.
A bound host accepts **only** its own workspace's accounts — refused at
`/api/auth/login` with the other dashboard's address, and again in `getMember`
so a session minted before the rule (or on the other domain) is nothing here.

It exists because workspace has always come from the *account*, never the URL, so
`packaging@zeeops.dev` signed in at sports.zeeops.dev and got the packaging
dashboard on the sports domain. No data crossed — every query is scoped to the
member's workspace — but that is not what "separate dashboards" means to the people
using them.

**Add any new dashboard domain to that map.** An unlisted host binds nothing and
accepts both sides; that is deliberate, so localhost and `*.vercel.app` previews
still reach either dashboard. `scratch/host-binding.test.mjs` and
`scratch/builtin-host.test.mjs` assert all of it (built-in accounts included)
against the real module.

### A password change must end the sessions it replaces
`zee-session` is our own week-long signed cookie, so changing a member's Supabase
password used to leave every already-signed-in browser working. `signSession` now
stamps `iat` on every token and `revokeSessions(uid)` (`lib/auth.ts`) writes a
`sessions_valid_from` cutoff into the **Supabase auth user's `user_metadata`** —
no DDL, so `members` cannot grow a column for it — which `getMember` checks. Tokens
older than the cutoff, and every pre-`iat` token, are dead.

`/api/admin/members` PATCH calls it after a password update. **Anything else that
changes a password must call it too**, or the new password is only a second way in.
The lookup is cached per process for 60s, so a revocation can take that long to
bite on a warm instance. `scratch/revoke.test.mjs` covers it.

### A feature belongs to a workspace on purpose, or not at all
`WORKSPACE_FEATURES` in `lib/workspaces.ts` — `hasFeature(ws, feature)` — is the single
list that decides which workspace carries Pipeline, Tasks, Reports, Gmail and reminders.

It exists because this dashboard has **no workspace branching in the UI** beyond a title,
a favicon and an accent colour. Everything built for the packaging CRM therefore reached
the sports dashboard the day it shipped: five surfaces it never asked for, all empty, none
designed or tested against it, plus a month-end report whose numbers came from a widget
that has not run since 2026-08-05. Nobody decided that; it was the default.

So when you add a feature, **decide where it belongs** — the default is now packaging only.

- Gate it in the **API route**, not just the nav. Hiding a link is a courtesy; the route
  refusing is the rule (see the section above).
- For a lead sub-route, pass the feature as the third argument to
  `guardLeadAccess(member, id, 'tasks')`. A route with POST/PATCH/DELETE is exactly where
  a hand-written check gets applied to three verbs out of four.
- **Do not gate the `CRON_SECRET` path** of a sweep. Cron is not a member and has no
  workspace; only the manual-admin path is narrowed.
- A client page should show its own "not available for this workspace" state on a 403
  rather than its generic error — `app/pipeline/page.tsx` and `app/tasks/page.tsx` carry
  a `'unavailable'` status for this.

Isolation itself was audited end-to-end on 2026-08-13 and holds. The way to re-verify is
to mint a `sports@zeeops.dev` session locally (the recipe is in §"Verifying an
auth-protected production page") and diff every endpoint against `packaging@zeeops.dev` —
reading the code is what missed the three gaps that audit found.

### Quote intake is PULLED by ZeeOps too (2026-10-15)
`lib/gmailintake.ts` + `/api/intake/pull` (cron `*/5`) read the intake mailbox
`dev@zeecustomboxes.com` (every packaging form mail is delivered there too) and
file leads through the same `/api/quote-intake` handler. It exists because the
Apps Script stopped overnight on 14–15 Oct and six hours of leads never arrived;
that script lives in an account we cannot see, has no logs we can read, and only
changes when the owner pastes it by hand. The pull **loads the Apps Script file
itself in a `vm` context** and calls its `codeFromMessageText_` /
`leadFromMessage_`, so the two intakes cannot parse a form differently — fix the
parser in the .gs and both pick it up (`outputFileTracingIncludes` ships the
file). Both run side by side; the handler's dedupe makes the second one a no-op.
Processed message ids are `crm_intake_pull` rows; a failed post is not recorded,
so the next run retries it. `searchIntakeMessageIds` in `lib/gmail.ts` is the ONE
mailbox search in this codebase and is for the intake mailbox only — the
thread-only rule above still holds for every agent mailbox.
**Second, narrower exception (2026-10-21):** `searchPaypalPaidMail` reads the
SPORTS shared mailbox `info@thebaseballjerseys.com` with a FIXED query
(`subject:("paid for your invoice") newer_than:30d`) — the owner's Gmail filter
forwards PayPal's payment notices there. `lib/paypalpaid.ts` + `/api/crm/paypal-paid`
(cron `*/10`, `?dryRun=1`) match each to a sports lead (PayPal INV2 code vs the
lead's `crm_pay_link` / a sent link; fallback payer name + amount, unique hits
only), write a note, stage Won, an `sp_direct` payment and a sports push.
Handled mails are `crm_paypal_paid` rows on `zeeops-paypal-paid`; unmatched ones
are recorded and pushed, never guessed.
Late leads (a `crm_intake_lag` row, 45+ min) are never emailed first by the quote
bot: Samir may already have answered from dev@ Gmail, so the bot assigns him and
opens a "check Gmail first" task instead.

**Spam is read, and gated (2026-12-04).** Mail to a site's info@ address reaches the
intake mailbox through the shared info@ mailbox's Gmail filters, and a filter never
forwards what Gmail files under Spam: 22 customers' quote requests sat in that
mailbox's Spam for a week and reached nobody. So the pull also searches the Spam of
`SPAM_ONLY_MAILBOXES` (the shared info@ mailbox), reached with the Workspace service
account (`lib/gmaildwd.ts`, env `GOOGLE_DWD_SA_JSON`; only the mailboxes named in
`DWD_MAILBOXES`, read only). Anything in Spam, in either mailbox, that is not one of
our own sites' form notices is filed only when `customerVerdict` (`lib/spamgate.ts`)
says the sender is a customer, or the address already has a packaging lead
(16 Dec 2026: `assessQuote` asked "is this a quote request?" and turned away a buyer
of an out-of-range product, a stock question and customers' replies; `?reask=1` on an
admin run re-asks those old verdicts); the lead's text then ends "(Gmail had filed this email under
Spam.)". The rest stays in Spam with a `spam-folder` ledger row (sender, subject, the
model's reason), and `?dryRun=1` prints the same verdicts ("would-leave in spam: …").
No answer from the model records nothing, so the next run asks again. A missing key or
a refused read is an entry in the run's `errors`, every run. Mail older than
`SPAM_PASS_START` was read by hand that day. Do NOT make the intake mailbox a member of
the info@ Google Groups to get the same effect: group mail carries list headers, is not
`direct`, and for nine minutes that day it would have been filed without the question.
**Group relays are not bulk (16 Dec 2026).** Most site addresses are aliases of the
info@ Google Group, which stamps List-ID/List-Unsubscribe on every stranger's email it
relays. `isOwnGroupRelay` (`lib/grouprelay.ts`, `m.listId`) lets those through the
direct-email checks; one that names the site only in its delivery headers (a Bcc) must
also pass the customer question, Spam or not. Before this, every Bcc'd enquiry to a
group alias was dropped as not-a-form (Stephen Plume, Tom Mundy, Heck Tick). Intake
searches are paged now (`searchIntakeMessageIds`); a single 500-id page cut backfills.
The sports inbox's Spam is read by its mirror (`lib/emailsweep.ts`) through
`lib/spamgate.ts`, the same question in general words.

### "Off for new leads" (packaging + ZeeDesk, 18 Dec 2026)
Replaces the hard-coded `AGENTS_AWAY` map in `lib/quotebot.ts` with the same meaning:
an agent who is off gets no NEW lead dealt by the quote bot until the end time an
admin set (or until switched back); their existing leads stay theirs and everyone else
keeps the usual even daily split. Rules in `lib/agentoffcore.ts` (pure,
`npm run test:agentoff`, which pins the pick to the old code on fixtures), storage in
`lib/agentoff.ts`: `crm_agent_off` rows (in `CRM_ROLES`) on the reserved `zeeops-crm`
site, session `zeeops-crm-agent-off`, newest per agent wins. A failed read = nobody off
(the old default), logged. `/api/admin/agent-off` — admins only, only their own
workspace's bot agents (`botAgentsFor`), 403 for sports. UI: the packaging Members page
(`app/members/NewLeadsSwitch.tsx`) and ZeeDesk Team → People (`app/zd/NewLeadsSwitch.tsx`).
"Move their open leads" (`lib/agentoffmove.ts`) is admin-triggered only: a dry preview
(count + per-receiver split), then a confirm that writes ordinary `assignment` rows
(+ a CRM note) in `BULK_CONCURRENCY` waves to the other bot agents taking new leads.
Open owner-tasks follow the lead (`lib/taskfollow.ts`, see below). No teams, presence or online-first logic.

### "Missed — reply now" pin (16 Dec 2026)
A lead ZeeOps filed late (a Bcc'd enquiry, a Spam-folder email found days on) keeps
its real `created_at` — billing months hang on it — so a date sort buries it. An admin
pins it: `POST /api/leads/<id>/missed` (`lib/missedlead.ts`) writes a `crm_missed` row,
gives the lead an owner if it has none (the quote bot's late-lead owner, skipping
anyone switched off for new leads), opens an `urgent` task (sorts above every other task in its group) and
pushes the owner. The Overview leads table (and ZeeDesk's list) puts pinned leads first
whatever the date filter, red row + badge. The pin **clears itself on read** once any
`crm_email` goes out after it (`pinStillOpen`); "Answered elsewhere — clear" on the
record (`DELETE`) clears it by hand. Never emails anyone. `npm run test:missedpin`.
The same day showed `/tasks` (and the reminder sweep) had hidden **every task written
after 27 Oct 2026**: 15,300 task rows, an 8,000 cap, oldest-first. Both loaders now read
newest-first under a 30,000 cap and reverse for the fold, with `warnIfCapped`.

## 4. Conventions

- **Timestamps: Asia/Karachi, 12-hour format, always via `lib/datetime.ts`.** Never
  hand-roll a date format and never call `toLocaleString` directly — the DB stores some
  timestamps naive-UTC, and `toDate()` is what stops them being read as local time and
  landing hours off. `formatDateTime`, `timeAgo` and the day-key helpers live there.
- **Relative paths only** (`/leads/${id}`, never `https://chat.zeeops.dev/leads/...`).
  The app may later also serve from **crm.zeeops.dev** on the same Vercel project, and
  every link has to keep working under that origin.
- **Dark theme with readable contrast.** The dashboard is authored in *light* Tailwind
  utilities; `app/globals.css` remaps them under `html.dark` (opt-in via the header 🌙
  toggle, persisted in localStorage). So **use the standard `-100` / `-300` / `-700`
  Tailwind shades** the rest of the UI uses. A hand-picked hex is the one thing that
  will go dark-on-dark when the theme flips. Where a solid accent is unavoidable, pick a
  saturated mid-tone that reads on both themes (see `CRM_STAGE_DOT` in `lib/crm.ts`).
- **Both themes have a contrast floor in `globals.css`, not per component.** Light mode
  is remapped under `html:not(.dark)` the same way dark is under `html.dark`, because
  Tailwind's grey ramp was drawn for dark surfaces and `gray-400`/`gray-500` fall under
  AA on this app's white cards. Raise a colour **there**, once; do not hand-pick a hex in
  a component to work around it. What the tiers mean now:
  `gray-400` = tertiary, `gray-500` = secondary, `gray-600/700` = body/strong,
  `gray-300` = **decoration only** (aria-hidden separators, em-dash placeholders) — if a
  span carries information it must be `gray-400` or darker. For borders,
  `border-gray-300` is the **interactive** tier (≥3:1: dropdowns, buttons, drop targets)
  and `border-gray-200` is structure (card outlines, row rules). Put a control on the
  interactive tier rather than darkening the structural one.
  `scratch/contrast-audit.mjs` measures it — run with `THEME=light|dark` against a
  **production build**, never `next dev`, whose CSS cache serves a stale stylesheet and
  will quietly report the wrong numbers.
- **Icons come from the App Router file convention**, not `metadata.icons` and not loose
  files in `public/`: `app/favicon.ico` (16/32/48), `app/icon.svg`, `app/apple-icon.png`.
  Regenerate the whole set — including the PWA `icon-192/512/maskable-512` that
  `app/manifest.ts` and `public/sw.js` (push notifications) point at — with
  `node scratch/gen-icons.mjs`, which draws them all from one mark so they cannot drift.
  Note `app/page.tsx` swaps the *tab* icon per workspace at runtime; it deliberately
  leaves `rel='apple-touch-icon'` in place, because "Add to Home Screen" reads the live
  DOM and removing it blanked the installed icon.
- New links should be real `<a href>` so they can be middle-clicked into a new tab, with
  `router.push` on plain click (check `metaKey`/`ctrlKey`/`shiftKey` before
  `preventDefault`).
- Prefer additive changes to existing UI: keep the behaviour that was already there
  available somewhere (a button, a cell click) rather than replacing it outright.

## 5. Build baseline

- `npm run build` and `npx tsc --noEmit` must both stay green.
- **Known-acceptable pre-existing lint state — introduce zero new problems.**
  Measured on this commit: **`npx eslint .` → 54 problems (23 errors, 31 warnings)**.
  `scratch/**` is in `eslint.config.mjs`'s ignore list — throwaway probes were being
  linted, so the "baseline" drifted by a dozen warnings depending on which scripts
  happened to be lying around, which made the number useless for comparison.
  (An earlier note put the error count at 38; the difference was ad-hoc root-level test
  scripts that have since been deleted. **23 errors is the real baseline** — re-measure
  rather than trusting either number, and compare before/after using `git stash`.)
- **One known `tsc` error is pre-existing and acceptable:**
  `scripts/botschedule.test.ts(6,61): TS5097` (import path ending in `.ts`). That file
  is run via `npm run test:schedule` with a custom loader. Anything beyond it is yours.
- The fast way to prove you added nothing: `git stash push -u`, run the checks, note the
  counts, `git stash pop`, run them again. The numbers must match.

## 6. Performance notes (the DB has crashed once)

Supabase Postgres, AWS ap-northeast-1, project `xrvaxzkbszpbqgfixkce`, Micro compute.
On 2026-07-24 it pinned CPU at 95% because the conversations endpoint scanned the whole
`chat_logs` table on every poll with no indexes.

- Two indexes must exist: `idx_chat_logs_created_at`, `idx_chat_logs_session_created`.
  Check with `select indexname from pg_indexes where tablename='chat_logs'`.
- **Recommended, not yet applied** — the one index lead search wants:
  `create index concurrently idx_chat_logs_role_site on chat_logs (role, site_id);`
  Search finds chat leads with `role = 'lead_capture'`, which is 88 rows inside a
  40k-row table and has no index, so every search seq-scans the lot. Harmless today
  (~10ms of a ~180ms round trip) and linear in a table that grows ~1k rows/month.
  `CONCURRENTLY` so it does not lock writes. This is the only DDL worth asking for
  right now; `leads` is 1.1k rows and needs nothing. Revisit `pg_trgm` GIN indexes on
  `leads.name`/`leads.email` only past roughly 20k leads — below that a seq scan of
  1.1k rows beats maintaining a trigram index.
- Queries are windowed (7–30 days) and row-capped on purpose. **Do not widen a window or
  remove a cap** without accounting for the load.
- **A row cap plus `order('created_at', ascending: true)` silently deletes your NEWEST
  data.** This shipped: the Overview chart read Picked 0 / Chats 0 for the four most
  recent days while Visits stayed correct. It fetched every `chat_logs` row in the window
  and used two kinds — `admin`, and `user`/`visitor` — throwing away 39,000 of 61,700 rows
  (63%: assignment, reply_author, mode, tags, crm_*). That waste alone pushed it past
  50,000, and oldest-first ordering meant the cap ate the last four days. Visits survived
  because they come from a separate, smaller query.
  Three rules follow: **filter roles in the query**, never in Node, when the query has a
  cap; **call `warnIfCapped()`** (`lib/supabase.ts`) on every `fetchAllPages` result, so a
  cap that is reached says so in the logs instead of quietly changing the answer; and
  **size a cap against the widest range the endpoint serves** (monthly = 12 months here,
  not 30 days) with real measured numbers, not a round guess.
  `lib/report.ts` already had this right — it sets `truncated` when the cap is hit. Copy
  that, not the pattern that failed.
- Poll intervals: visitors 5s, conversations 10s, messages 3s, detail 20s. Don't tighten
  them.
- Any new per-poll query must select only the columns it needs and be bounded.

## 7. Things that live outside this repo

- **Since 2026-10-23 the Apps Script is a LOADER** (`scripts/quote-intake-loader.gs`,
  pasted once): every run fetches the engine from `/api/intake/script` (secret header,
  or an admin session to inspect it) and keeps the last good copy in Script Properties.
  So an engine change ships with a normal deploy — never ask the owner to paste again
  (owner: "rozana update karwate ho"). Until the loader is pasted, the old rule holds:
  `scripts/quote-intake-apps-script.gs` must be pasted into the user's Apps Script
  editor by hand** — deploying this repo does not update it. Refresh
  `~/Desktop/zeeops-quote-intake-NEW.txt` from the repo copy after any change, and
  re-run `pbcopy` rather than assuming the clipboard survived.
- After changing how mail is found, `rewindWatermark()` must be run, or the fix only
  applies to mail that hasn't arrived yet.
- **The SPORTS sites have their own separate script, in a separate Gmail account.**
  Packaging quote mail arrives at one account, sports quote mail at another, and an
  Apps Script can only read the mailbox of the account it runs in — so there are two
  projects. `scripts/sports-quote-intake-apps-script.gs` is GENERATED, never hand-edited:
  run `node scripts/make-sports-intake.mjs` after any change to the packaging script and
  it re-swaps the roster onto the same engine, then fails the build if a single packaging
  site, code, domain or store name survives anywhere in the output, comments included.
  Two hand-forked copies would drift, and a parser fix landing in only one of them is
  exactly this project's recurring bug. (It happened anyway: the generator broke on a
  roster comment, the sports file was patched by hand on 17 Nov and stayed on the
  September engine until 30 Nov, without the direct-mail pass. The generator now slices
  the roster blocks by their ends and writes every sports table from ONE `SPORTS` list
  at its top: add a sports site there, never in the output.) The sports engine differs
  from packaging's on purpose, each difference explained in the generator: **its
  direct-mail pass is OFF** (`DIRECT_MAIL_PASS = false`), because a person's own email
  to info@<sports site> is already filed by the server's mirror of that mailbox
  (`MIRRORED_MAILBOXES` in `lib/emailsweep.ts`, leads that read "Emailed <address>
  directly — …") and running both filed one enquiry twice on 30 Nov; the recipient
  address never places a form; and a form's contact is read from its body only
  (`leadFromMessage_(msg, byHand)`), because sports form notices come from unlisted
  Gmail accounts and a quarter of sports leads are phone-only, so a header would hand
  them the site's own sending address. To look for sports direct-mail leads, search for
  "Emailed", not "Direct email to" (that phrase is packaging's pull). Sports mail needs a resolver packaging does not:
  all five sites send **through Gmail accounts**, so the sending domain identifies
  nothing — hence `SENDER_NAME_CODES`, the only rule here that also demands the body be
  a filled-in form, because a display name is the one piece of evidence a stranger can
  fake. Nothing about this changes the packaging dashboard: `/api/quote-intake` routes
  by `site_id`, and a sports `site_id` belongs to the sports workspace.
- **The Apps Script runs against a ~20,000-calls-a-day Gmail allowance, and exceeding it
  stops ingest completely and silently** — the only signal is Apps Script's own failure
  email. On 2026-08-27 every run opened every thread in a two-day search window (~2,470
  Gmail calls a run, ~119,000 a day: measured, not estimated) and 19 consecutive runs
  died with "Service invoked too many times for one day: gmail". **A thread with no new
  mail must not be opened at all** — labels, messages and bodies all cost calls, so the
  date gate comes first, one read per thread per run is cached (`labelNamesOf_` /
  `messagesOf_`), and messages are fetched for a whole batch with
  `GmailApp.getMessagesForThreads`. Late labelling is covered by the periodic deep pass
  instead of by re-reading everything every 30 minutes.
  `scratch/quota-sim.mjs` counts the calls of a run against a synthetic mailbox and
  `scratch/quota-behaviour.mjs` diffs what old and new versions ingest — run both before
  pasting any change to the search or sweep.
- **A site whose form mail this script cannot place is lost in silence, and that is the
  single bug that keeps recurring here.** It has come back as: a label leaf that is a
  name not a code (`ZP`, `CPB`, `TCSL`), a thread labelled hours late so its message
  sits behind the watermark (26 Aug), and a mail template whose footer is not the
  literal `Page URL:` line (`peptidesboxes`, `thecoffeesleeves` — reaching ZeeOps only
  as manual forwards for a month). Three guards now exist and all three matter:
  `codeFromMessageText_` reads every footer these forms actually write, an unhandled
  thread ignores the watermark, and anything that reads like a lead but names no site
  gets the Gmail label `ZeeOps/Needs a site label`. **When adding a lead site, check its
  real form email against `codeFromMessageText_` before assuming it will be ingested** —
  a Gmail label is no longer required, but a recognisable footer is.
  It came back a fourth time on 10 Sep 2026 in its quietest form yet: a footer that is
  just the **bare domain**, no `Page URL:` and no link. That resolved to null, so every
  one of that site's leads rode on its Gmail label alone — and a label applied late puts
  the thread behind the routine run's date gate until the next deep pass, so a 12:24am
  enquiry was still not on the portal at 2:15am. `ownHostMentions_` now reads a bare host
  as a claim, under the last-resort guards (built from `SITE_DOMAINS`, form shape still
  required, an address *at* our domain is not a claim, ambiguity files nothing).
  `scratch/bare-host-resolver.test.mjs` asserts all of those.
- **A lead's `created_at` is the date on the CUSTOMER'S EMAIL, not when we stored it.**
  So a lead ingested three hours late is, afterwards, indistinguishable from one ingested
  instantly, and "it is not on the portal yet" could only be answered by guessing. A gap
  over 45 minutes (the trigger runs every 30) is now recorded by `lib/intakelag.ts` and
  returned by `/api/admin/intake-drops` next to the drops. Check it FIRST the next time
  somebody says a lead is missing.
- The widget is blocked by a host site's CSP unless `chat.zeeops.dev` is in `script-src`,
  `connect-src` and `img-src` — check both the HTTP header and any
  `<meta http-equiv="content-security-policy">`.
- **Groq retires model ids, and this app fails SILENTLY when it happens.** On
  2026-08-20 `llama-3.1-8b-instant` — pinned in `lib/gemini.ts` since day one —
  returned 404 `model_not_found` for every call, so every bot reply on every site
  was the caught-error string "I'm having trouble responding right now", and
  translation and lead extraction were dead too. Nothing in the product reports
  this. `GET /api/admin/groq-models` (admin only) lists what the key can actually
  call, and `?try=<id>&effort=low&q=…` runs one real answer through the live
  prompt so a replacement can be judged before it is pinned. Check it first if
  the bot ever apologises to everyone. Current pin: `openai/gpt-oss-120b`.
  It is a **reasoning** model — its thinking tokens are billed against
  `max_tokens` and never reach the visitor, so any cap must leave room for them
  (a 25-word answer hit `finish_reason=length` at 220) and `reasoning_effort`
  stays `'low'`.
- Any new widget sound must be gated in `playChime` — that is the single mute/dismiss
  chokepoint, and an ungated ding once cost a real sale.
- **The DASHBOARD's sound switch has two halves, and a new sound must respect both.**
  `playDashSound` (`app/page.tsx`) covers everything the page plays; `silent` on
  `showNotification` (`public/sw.js`) covers everything a push plays. The second half
  exists because a push notification is drawn by the worker and sounded by the OS —
  outside the tab, where neither the page's AudioContext nor **Chrome's own tab mute**
  can reach it. That was a real bug: a muted tab kept dinging. A worker cannot read
  localStorage, so the page posts `{type:'zee-sound'}` to it on every change and on
  load, and the worker persists it in the Cache API to survive being killed between
  pushes. Anything that sends a push (`sendPushToWorkspace` on new chats,
  `sendPushToMember` for Phase 6 reply alerts and task reminders) inherits this by
  going through that one push handler — do not add a second one.
  Note `renotify` must track `silent`: it is what makes a repeat push on the same tag
  alert again instead of quietly updating the banner, and Chrome rejects the two
  together.
- **When the widget asks for contact details is tuned in ONE object: `LEAD_PROMPT` in
  `public/widget.js`.** Every threshold (idle delay, minimum messages, active-conversation
  grace, retry/defer, exit intent on/off) lives there — do not scatter new constants.
  Everything that wants to show the form must go through `showLeadPrompt()`, whose
  `leadPromptAllowed()` gate holds the never-nag rules (captured, dismissed, email already
  given, minimum messages). A new trigger that calls it inherits those rules; one that
  sets `display` directly bypasses them.
  History worth not repeating: the form used to need a bot/agent reply or a file upload
  *and* >= 3 visitor messages. With the bot globally off, 46.4% of real conversations were
  never asked at all — measured over 412 conversations, of which 48.8% are a single
  message. `scratch/trigger-coverage.mjs` recomputes this from `chat_logs` +
  `active_visitors.last_seen` (use that for presence — a session's last chat_logs row can
  be an agent reply days later and will tell you a bounced visitor stayed 16 days).

## 8. Domain facts worth knowing

- **Lead sources are encoded as a message prefix**, not a column: `[Custom Quote] ` and
  `[Checkout] ` (`lib/quoteintake.ts`). `cleanQuoteSubject()` tidies a subject for
  DISPLAY (Gmail writes inline images into it as `[image: 📋]`). Keep it out of
  `stripQuoteTag`, which feeds `normalizeQuoteBody` — the dedupe key. Changing what
  the dedupe sees would shift every existing key and let previously-deduped forwards
  back in as new leads.
- **Checkout leads count in TOTAL but never in BILLABLE.** The UI's "N overlaps removed"
  line compares against `billableBase`, not `total`.
- Email-only leads have no chat session and use the synthetic id `quote-<leadId>` —
  the same id the Billing tab already uses. `/leads/<id>` accepts both forms.
- Lead dedupe has three rules in `app/api/quote-intake`, each added after a real
  duplicate got through. The same person contacting two **different sites** is two
  leads, not a duplicate — the site is part of every dedupe key.

### The UK WhatsApp line is Meta Cloud API, not Twilio (2026-10-22)
`lib/metawa.ts` + `app/api/meta/whatsapp/route.ts`. +44 7578 382054 could not be
registered through Twilio (Meta's 2-numbers-per-unverified-business cap on both
WABAs Twilio can reach), so it lives on its own WABA under the "Zee Custom Boxes"
portfolio and ZeeOps talks to Meta directly: env `META_UK_*` on Vercel. Rows are
the SAME `CRM_WA_IN_ROLE` / `CRM_WA_OUT_ROLE` shape as Twilio's, so the timeline,
media route and status helpers need no branch; the one new decision is
`lineForLead()` — the newest inbound WhatsApp row's `to` decides the line, else a
`.co.uk` site goes UK. Inbound media is downloaded at webhook time into Storage
(Meta links expire in minutes); statuses carry no lead id, so the send row is found
by the message id. Meta error codes (131047 = 24h window) are mapped beside Twilio's
63xxx in `waErrorHint`. **An unpublished Meta app receives no production webhooks** —
publishing is a dashboard click the owner makes. `scratch/metawa-sig.test.mjs` checks
the signature verifier against the real module.

### WhatsApp templates + the WhatsApp assistant (packaging only, 2026-11-10)
**Templates** (`lib/watemplates.ts`, `/api/leads/[id]/whatsapp/template`, feature
`watemplates`): three texts — `zeeops_followup` (MARKETING), `zeeops_quote_ready`,
`zeeops_order_update` (UTILITY) — exist on BOTH lines: Twilio Content SIDs for the US
line, the same names on the UK WABA via Meta Graph. Only templates whose approval the
provider reports live (cached 10 min) are offered; the composer shows "Send template"
whenever the 24-hour window is shut. Sent rows are ordinary `crm_wa_out` rows with
`template: <name>` — an agent sent them, so they count as human contact.

**Assistant** (`lib/wabot.ts` pure, `lib/wabotsweep.ts` I/O, `/api/crm/wa-bot` cron every
minute, `?dryRun=1&sample=<days>&replay=1` to judge it on real threads): answers a
packaging customer on WhatsApp when no person has within `delayMin` (3) minutes, on
Claude only (`WA_BOT_MODEL`, default `claude-sonnet-5-5`; `llmComplete({ noFallback })` —
never Groq). Silent for 24 h after any agent WhatsApp/email/call, past stage
new/contacted, on not-a-lead, on pitches and "ok/thanks", over `maxPerDay` (6), and on
anything older than 90 min (so a first run never answers a backlog). Per-lead switch:
`crm_wa_bot_off` (`/api/leads/[id]/wa-bot`, the "Bot on/off" chip); workspace switch:
`crm_wa_bot_cfg` on reserved site `zeeops-wabot` (POST `/api/crm/wa-bot`), env
`WA_BOT=off` is the hard kill. Ledger `crm_wa_bot` per answered inbound sid is written
BEFORE the send (at-most-once). Figures (MOQ, "Starting from", turnaround) must appear
in the site's own text (`lib/sitefacts.ts`: live llms.txt + homepage FAQ JSON-LD +
`sites.system_prompt`) or `replyProblem` refuses the reply. **Its rows carry
`bot: true` and every "has a person answered?" check must skip them** —
`isBotWaRow()` (quotebot, inbound pitch re-read, wawaiting, leadrecord, opportunities,
firstresponse already do). Add the same guard to any new reader of `crm_wa_out`.

## ZeeDesk (workspace `zeedesk`) has its own front end

A second packaging team signs in at app.zeedesk.dev and must never see the
ZeeOps interface. `middleware.ts` rewrites `/` to `/zd` for that workspace and
redirects `/leads/<id>`, `/pipeline`, `/tasks`, `/inbox`, `/reports` and
`/members` to `/#lead/<id>`, `/#pipeline` and so on.

- `app/zd/ZdApp.tsx` is the shell (icon rail, chats, visitors, leads). The open
  screen lives in the URL hash. `app/zd/screens/*.tsx` holds one file per screen:
  LeadRecord, Pipeline, Tasks, Inbox, Reports, Team.
- `app/zd/ui.tsx` is its palette and building blocks. ZeeDesk screens import
  from `lib/` and `app/zd/` only, never from `app/page.tsx`, `app/leads`,
  `app/components` or the other ZeeOps pages, and never print the word ZeeOps.
- Screens call the SAME API routes as ZeeOps. A change to a route's shape must
  be made in both front ends.
- To see it with data: add a real site id to `ZEEDESK_SITES` in a LOCAL build
  only (set `NEXT_PUBLIC_SUPABASE_URL` at build time), run `next start -p 3999`,
  sign in as admin@zeedesk.dev. Restore `lib/workspaces.ts` before committing.

### ZeeDesk sales and PayPal (2026-11-20)

ZeeDesk carries `'sales'` with its OWN ledger: stream `zd_direct`
(`lib/salescore.ts`), stored on `zeeops-sales-zeedesk` like the others. It is
never part of the owners' master view: `STREAM_ORDER` is the master's stream
list and leaves `zd_direct` out on purpose; `ALL_STREAMS` is every stream, and
`directStream(ws)` names a workspace's own direct stream. Growth, costing, the
sales sheet and shipping stay packaging-only.

ZeeDesk invoices go out through the SAME PayPal account as packaging
(`PAYPAL_PACKAGING_*`); the invoice routes allow any site whose `workspaceKind`
is `packaging`. `lib/paypalsync.ts` routes a paid invoice by the workspace of
the lead it was sent from (its `crm_pay_link`): a ZeeDesk lead means the
ZeeDesk ledger, `zd_direct` and a push to the ZeeDesk team; a packaging lead,
or an invoice with no lead, is packaging's. Nothing crosses between the two.

### ZeeDesk home, calls and install (2026-11-25)

`#` (no hash) is the Dashboard (`app/zd/screens/Dashboard.tsx`); Chats is
`#chats`. Calls are the `'calls'` feature, which every `'telephony'` workspace
also carries: the four call routes gate on `'calls'`, because `'telephony'`
also means Twilio WhatsApp and ZeeDesk's WhatsApp is Meta's. ZeeDesk's line is
`TWILIO_ZEEDESK_PHONE_NUMBER`. `/install` on a ZeeDesk host is `app/zd-install`
(rewritten in `next.config.ts`), with its own icons in `public/zd-icons`. The
formatted email box is `app/zd/RichEditor.tsx`, shared by Inbox and the record.

### ZeeDesk's assistants, mail and alerts (2026-11-26)

- **Email assistant**: `lib/quotebot.ts` works by TEAM (`botTeamFor(siteId)`):
  packaging (Samir/Steve, `chat.zeeops.dev`) or ZeeDesk (`ZEEDESK_BOT_AGENTS`,
  `chat.zeedesk.dev`, `plain: true`). `plain` wording promises no free shipping,
  lamination, discount or delivery time and uses a minimum of 100
  (`lib/quotebotcore.ts`, `PLAIN_SITE_RULES` + `plainProblem` in
  `lib/quotebotdraft.ts`). ZeeDesk does NOT carry the `'quotebot'` feature (that
  flag opens admin run/test-send routes); `ZEEDESK_QUOTE_BOT=off` stops it.
  Promo emails are packaging-only. The draft shows in ZeeDesk as `DraftCard`
  in `app/zd/screens/LeadRecord.tsx`. A new template line must honour `plain`.
- **WhatsApp assistant**: `lib/wabotsweep.ts` covers `ZEEDESK_SITES` on the
  ZeeDesk Meta line (`metaWaConfigForSite`), brand "Custom Packaging Desk",
  `plain` rules in `lib/wabot.ts`; `ZEEDESK_WA_BOT=off` stops it alone.
- **Gmail**: ZeeDesk mailboxes are another Google organisation, so they
  connect through their own OAuth app (`GOOGLE_ZEEDESK_OAUTH_CLIENT_ID/_SECRET`);
  a token row carries `client: 'zeedesk'` and refreshes with that app.
- **Alerts**: `app/zd/push.ts` + the rail's Alerts button subscribe a device;
  `public/sw.js` uses ZeeDesk's name and icon on `*.zeedesk.dev`.
- The assistant's actor id `zeeops-bot` must never be printed in ZeeDesk:
  `short()` in `app/zd/ui.tsx` shows it as "Assistant".
- **The draft can be formatted and carry files (2026-12-01).** Both draft cards
  (`app/leads/[id]/BotDraftCard.tsx`, `DraftCard` in `app/zd/screens/LeadRecord.tsx`)
  use their front end's own formatted box and the composer's upload route.
  `lib/draftrich.ts` turns the stored text into editor HTML and back (lists keep
  "- " / "1. " in the text half, so `lib/botlearn.ts` still sees only real
  rewording as an edit). The card posts `html` ONLY once the agent has touched the
  message: an untouched draft still leaves as `emailHtml(text)`, byte for byte.
  `/api/leads/[id]/bot-draft` sanitises posted HTML with `sanitizeHtml`, derives
  the text from what survived, accepts attachments only under this lead's own
  storage prefix, and for a member who cannot see contacts ignores formatted text
  that still carries the mask. The sent draft revision records `edited`,
  `formatted` and attachment names, and a note says so on the timeline.

### ZeeDesk parity pass (2026-11-30)

The owner asked that nothing an agent or admin can do in ZeeOps be missing in
ZeeDesk. Added that day, all under `app/zd/`:

- **Delete a lead** (admins): `DELETE /api/leads/[id]` removes the `leads` row
  and every `chat_logs` row of the record; a lead with an invoice is refused.
  The older `/api/admin/delete-lead` and `edit-lead` now check the lead's site
  against the admin's own workspace.
- **Record**: price quote drawer (`screens/LeadQuote.tsx`; `plain` defaults in
  `lib/pricequote.ts` promise no free shipping or days), reorder, "Add to
  sales" on a Won lead, voice notes (`WaVoice.tsx`, OGG/opus for Meta), the
  per-lead assistant switch (`WaAssistant.tsx`; the wa-bot route gates ZeeDesk
  on `'whatsapp'`), play-voicemail shortcut.
- **Shell**: `ChatTools.tsx` (translate, quick replies, transcript, edit
  contact, tags, mark as lead, block an IP), `LeadsList.tsx` (filters, the
  not-a-lead view, paging, CSV export), `VisitorHistory.tsx`, `Search.tsx`
  (Ctrl/Cmd-K), rail badges from `/api/tasks/count`.
- **`'lost'`** is on for ZeeDesk: reason on a move to Lost and
  `screens/Lost.tsx` (`#lost`). The weekly Lost digest stays packaging-only.
- **Team**: a member's own call phone. **Sweep**: replies sent from Gmail are
  imported for both packaging-kind teams. **Health watch** tells ZeeDesk admins
  about their own paused mailbox.
- `middleware.ts` now turns a ZeeDesk member away from EVERY ZeeOps page
  (`ZD_ONLY_GUARD` + the matcher); a new ZeeOps page must be added to the
  matcher or a ZeeDesk member who types its address sees it.

A second, element-by-element pass the same day (owner: "pages viewed are not
clickable; every function must be there") added, among much else: `PageLink`
and `LeadLink` in `app/zd/ui.tsx` (viewed pages, referrers and lead names are
real links), the once-a-minute duty heartbeat and the reply chime in
`ZdApp.tsx` (ZeeDesk agents were never marked on duty and replies were
silent), `#chats/<session id>`, `TrafficChart.tsx`, the Inbox's
`?channel=whatsapp`, payment link by WhatsApp on the Meta line. When a ZeeOps
screen gains a control, add it to the ZeeDesk screen in the same change.

**Parity with the packaging dashboard (owner, 2026-12-03: "everything ZeeOps
has, ZeeDesk has too, visibly").** ZeeDesk now has its own Opportunities
(`#opportunities`, rail text "Deals"), Jobs (`#jobs`, `#job/<id>`, a Jobs card
on the record), Lead count (`#leadcount`, the billing tab under a plain name),
Daily follow-ups (`#followups`) and Assistant lessons (`#lessons`), plus lead
tiers and the first-response column. Each reads only the caller's own team:
`lib/oppteam.ts` (ledger, stream, roster, names), `lib/followupstats.ts` scope,
the per-team lesson list in `/api/crm/bot-learn`, the workspace-scoped job
store. The flags `'followups'`, `'botlessons'` and `'firstreply'` were split out
of `'quotebot'` so ZeeDesk can have those screens; `'quotebot'` and
`'telephony'` stay off for it (admin run/test-send routes; Twilio WhatsApp).
A new packaging screen or control needs its ZeeDesk counterpart in the same
change, and a new server route must take its sites, ledger and roster from the
caller's workspace, never from `'packaging'`.

**Costing and the Ask box joined on 2026-12-03 (owner).** Costing is
`app/zd/screens/Costing.tsx` (`#costing`): `lib/costing.ts` keeps one entry per
team in `COSTING_TEAMS` (its direct stream and its costing people), and both
costing routes read the caller's own ledger. ZeeDesk's `people` list is empty on
purpose, so only its admins get in: the owner names who enters costs once
ZeeDesk's orders start, and that address goes in that list. The daily costing
ask (`lib/costingsweep.ts`) stays packaging-only until then. The Ask box is
`app/zd/AskBox.tsx` (Dashboard and the top of a lead's history) and
`app/zd/AiHelp.tsx` ("Help me write" above the composer and the drafted
reply); ZeeDesk carries `'askops'`, the prompts take the desk's name from
`productName(ws)` (`askSystem`, `leadAskSystem`) and `deskSafe` keeps the other
desk's name out of an answer. Its sales come from `directStream(ws)` and its
compose lessons from its own lesson list.

Still packaging-only, each waiting on something from the owner: growth (needs
ZeeDesk's own monthly target), the daily costing ask (needs a named costing
person), the opportunity alerts sweep, the sales sheet, JSON backups and the
WhatsApp number check (Twilio Lookup).

**Detail pass on the record (same day).** The payment link now goes by
WhatsApp for ZeeDesk too: `/api/leads/[id]/payment-link` and `.../send` offer
the channel on `'telephony'` OR `'whatsapp'`, and a workspace without
`'telephony'` sends on its site's Meta line (`metaWaConfigForSite`); packaging
and sports still send through Twilio, unchanged. In `screens/LeadRecord.tsx`:
the "WhatsApp waiting" chip opens the WhatsApp box, the stage has a progress
rail and a one-press "Price sent", the history has its own WhatsApp and Stage
views and shows the original request under "lead arrived", the reachability
line (`record.whatsapp`, from the lead's own history) sits under the phone,
related leads are real `#lead/<id>` links, and the email box carries the
reply-capture warning, a Reload on a busy Gmail and a link to the signature.

## Daily follow-ups (`/followups`, packaging admins)

`lib/followups.ts` builds one Karachi day of outgoing follow-ups, customer
replies, who is still waiting and completed tasks; `app/api/admin/followups`
caches it for 3 minutes; `app/followups/page.tsx` shows it. Every count on the
page opens the rows behind it, so a new count needs its list in the payload.

## Ask ZeeOps — the AI box (packaging, 2026-12-01)

A card at the top of the Overview tab (`app/components/AskOps.tsx`) where a
packaging member asks about their work in English or Roman Urdu: a greeting,
the state of their day and ten ready questions built IN CODE from their data
(`GET /api/ask`, no model call), then answers from Claude (`POST /api/ask`,
`ASK_OPS_MODEL`, default `claude-opus-5-5`, `noFallback`, server-side refusal
fallback opt-in). Feature `askops`, packaging only, refused in the route.
`lib/askops.ts` is pure (scope, snapshot, prompts, system prompt, answer
clean-up); `lib/askopsload.ts` loads through the existing Opportunities,
board, Tasks and Sales loaders. Three rules:

1. **Scope:** admins and `ASK_SEES_ALL` (Samir) see the whole team; every other
   member only leads they own, tasks assigned to them and sales that are
   theirs (sales person, else the lead's owner). This is NOT the board's rule
   and lives only in `lib/askops.ts`.
2. **Forbidden data by construction:** `AskSale` is the complete list of sale
   fields the model receives. No cost, profit, fee, rate, PKR figure,
   expense, salary, payout or bank detail is ever put in the snapshot; the
   prompt refusing them is the second line. Contact-restricted members get
   names/lines scrubbed and the answer scrubbed again. Links in answers are
   kept only for lead ids that were in the snapshot.
3. **Read-only:** it never sends, assigns or changes a stage.

Attachments (images + PDF, 3 files, 2.5 MB each, 3 MB total, under Vercel's
body limit) go to Claude as content blocks and are never stored; voice is the
browser's Web Speech API (English / ur-PK), fills the box only, never
auto-sends, hidden where unsupported. Every question is a `crm_ask` row
(in `CRM_ROLES`) on the reserved `zeeops-crm` site, session
`zeeops-ask-<memberId>`, files logged as name/type/size only; 150 questions
per member per Karachi day. `scratch/ask-scope.ts` builds real snapshots for
admin/Samir/Steve/Mark and checks scope, forbidden keys and ledger cost
figures, and contacts.

### Ask ZeeOps on a lead, and AI help in the composer (2026-12-02)

The same box on the lead record (`<AskOps leadId>` in app/leads/[id]/page.tsx;
`GET/POST /api/ask` with `leadId`) and an "AI help" control above the email
composer and the bot-draft card (`app/leads/[id]/AiCompose.tsx`,
`POST /api/ask/compose`). `lib/askleadops.ts` is pure: `LeadAskContext` is the
whole list of what the model sees about the lead (enquiry, thread, notes,
open tasks, tier, payment-link state, value; never a cost or payout), built
from `loadLeadRecord`, so contacts arrive already masked. Every lead call runs
`guardLeadAccess(member, id, 'askops')`, and an "own"-scope member is also
refused a lead a colleague owns (`loadLeadAsk`). Composer suggestions must pass
`composeProblem` (every price / minimum / turnaround number must be in
`lib/sitefacts.ts` text or the customer's own words; no promised sample or
date, no "estimate", no foreign links, spelling by .co.uk); a failing one is
returned with `problem` and cannot be used until regenerated or the agent's
edit passes `action: 'check'`. It never sends: "Use this" only fills the
editor. Each use is a `crm_ask` row with `mode: lead | compose` and counts in
the same daily cap.

## Lead quality tiers (packaging, 2026-12-01)

Feature `'leadtier'`. A sales person marks a lead Tier 1 (top quality), Tier 2
or Tier 3 on the record's Deal card (`app/leads/[id]/LeadTier.tsx`); the
judgement is theirs, nothing defines or auto-assigns a tier. Stored as a
`crm_tier` control row `{tier: 1|2|3|null, by, at, note?}` (in `CRM_ROLES`),
newest wins, null clears; the ONE writer is `writeLeadTier` in
`lib/leadtier.ts`, which also writes the mark on a chat lead's other record
(chat session <-> `quote-<leadId>`, matched by site + email) and a CRM note for
the timeline. Read by the leads list (`tier`), pipeline cards (`tier`, newer
mark wins on a merged card) and `/api/admin/tier-report` (admins; the
"Lead quality" card on /reports: the month's leads per tier, per agent and per
site, with quoted / won / lost / open). Pure parts live in `lib/leadtiercore.ts`
so client components never import server code. No behaviour hangs on a tier
yet: the owner plans Tier 2 -> a junior agent and Tier 3 -> the bot later.

### PayPal invoices never leave the team stuck (2026-12-02)

`app/api/leads/[id]/invoices/[inv]/paypal` (ZeeOps and ZeeDesk) sends the normal
layout first; if PayPal refuses it as malformed it retries ONCE in the safe
layout from `lib/paypalinvoiceshape.ts` (every line one unit of its exact total,
texts clipped to PayPal's limits, ship-to/due-date/bad deposit left out) and
checks PayPal's total equals ours before sending; if both fail the agent sees
the reason in plain English plus PayPal's debug id and a "Send a one-line invoice
for <total>" button (`oneLine: true`). Every refusal, saved or not, is a
`crm_paypal_fail` row on `zeeops-crm` and a push (`lib/paypalalert.ts`: the
health-watch people for packaging, the ZeeDesk admins for ZeeDesk leads).
`/api/crm/paypal-selftest` (cron 13:00 UTC) builds four edge-case DRAFTS in both
shapes, checks totals and deletes them; never sends; `SELFTEST-…` numbers are
ignored by `nextInvoiceNumber()`. Tests: `npm run test:paypalsafe`. Body changes
go in `buildDraftBody`, never inline in `createDraft`.

## Costing sheet and Sales by month (packaging + ZeeDesk, 2026-12-23)

**Costing is a sheet** (`app/costing/CostingSheet.tsx`, shown by `/costing` and by ZeeDesk's
`app/zd/screens/Costing.tsx` with `desk`). Pure rules in `lib/costingsheet.ts`
(`npm run test:costingsheet`). Month tabs first ("Dec 2026 · 2 of 14 costed", newest first, "All
months"), opening on the newest month that still has an order without a cost. Chips: Needs a cost (no
cost yet, paid or not; an unpaid one says "not paid yet") / Costed / All orders / Shipping (not
delivered yet, the old Shipping tab's rule). Filters: search (customer, company, order ref, product,
specs, tracking) and Website. One compact row per order with the cost typed in the row: Enter saves and
moves to the next row's amount, leaving a changed row saves it, Esc restores. `quickCostLines` keeps the
stored shape (ONE PKR cost line, "Production" or the existing line's id and label) and posts to the same
`POST /api/costing`, so profit on /sales is computed exactly as before. An unclear amount ("45k") is
refused; a cleared amount removes the cost. A saved row is `pinned` until a filter changes. "Add
breakdown" opens the itemised lines under the row; Shipping opens the old status + tracking controls
(same `POST /api/costing/shipping`, tracking still goes to PayPal). `/api/costing` items now carry
`siteId` (read off the lead by `leadSitesFor`, one `leads` query per 150 form leads) and costed orders
stay listed 400 days (`keepOnPage`, was 45). Still no sale money in the payload (the test walks an item).
Made in (China / Local) is not stored on ZeeOps sales, so that filter is not here.

**Sales by month** (`app/sales/MonthDashboard.tsx`, rules in `lib/salesmonths.ts`,
`npm run test:salesmonths`) sits above the totals on `/sales` (packaging tabs and master; NOT on the
sports workspace or the sports stream, whose page is unchanged) and on ZeeDesk's Sales screen. One row
per ORDER month, newest first: the last 6 months with an order, then "Older", then "No order date";
orders, order value and received per currency (never added across currencies), cost entered n of N,
profit in rupees over the orders whose profit is known (`fig.profitPkr`). It follows every other filter;
a click sets the Month filter (`'YYYY-MM'`, `'<YYYY-MM'` for Older, `NO_DATE`). Expenses and net profit
follow a single calendar month only (`plainMonth`). There is no "awaiting check" review in this ledger
(every sale counts as soon as it is saved), so that column and the bulk check are not here.

## Design jobs: files in, a server link out, reviewed by whoever asked (2026-12)

Packaging and ZeeDesk only (every route is gated on `'jobs'`; sports has no Jobs). Pure rules in
`lib/designflow.ts` (the loop) and `lib/jobboard.ts` (board counts and filters), who-may-do-what in
`lib/designaccess.ts`, `npm run test:jobsdesign`. Estimation and Production jobs are unchanged.
- **Statuses.** Stored values are unchanged, so older jobs read as before; the Design board adds
  `changes` ("Changes requested", design track only; `parseJob` turns it into `in_process` anywhere
  else). `statusLabel(status, track)` gives the Design board plain names: Not started, Designer
  working, Changes requested, Ready for review (`verification`), Approved. The job page shows the
  Changes requested step only while a job is there.
- **Request.** "New job" from a lead (ZeeOps `/jobs?new=1&lead=`, ZeeDesk `NewJobDrawer`) may attach up
  to 10 customer files (email attachment types, 10 MB each): `POST /api/jobs/upload` (guardLeadAccess
  'jobs'; designer accounts refused) hands a signed upload URL into the private `crm-email-attachments`
  bucket under `jobs/<site>/<lead>/req-…`; `DELETE` removes a file taken off the form. `POST /api/jobs`
  keeps only paths in that lead's folder that exist (`job.attachments`), plus an optional server folder
  (`job.folder`) and the first `designLog` line. Removing a job keeps its files.
- **Designer** = the job's assignee (an unassigned job is taken by a designer account, which then has it);
  admins too. The designer never uploads: the box takes a link only and `POST /api/jobs/[id]/design` is
  JSON only (multipart or a file-ish key → 415). Pending shows one button, Start work; Designer working /
  Changes requested show "Paste the server link" + "Send to customer team".
- **Reviewer** = admin, the person who asked (`createdBy`), a team lead, or the lead's owner; never the
  person who sent the newest link, never a jobs-only account. Approve, or Ask for changes with a reason.
- **PATCH** may move a design job only back to Not started / Designer working, and out of review or
  approval only for a reviewer (`patchMoveAllowed`); the review steps go through `/design` so
  `job.designLog` (requested, started, moved, link, approved, rejected) stays whole.
- **Alerts** use the existing push (`sendPushToMember`, link `jobUrl(ws, id)` so ZeeDesk opens `/#job/<id>`):
  link sent → the person who asked and the lead's owner; approve / ask for changes → the designer.
  A reassignment alerts only the new assignee. Choosing a name in Assigned to saves at once.
- **Page order** (`app/jobs/[id]` and `app/zd/screens/JobDetail.tsx`, shared pieces in
  `app/components/jobs/` drawn with a skin): the request, then Files and design link, then Server folder,
  then the customer brief. A designer who opens a colleague's job is told whose it is; a member refused a
  job is told whose job it is by name (`jobRefusal`).
- **Board** (`/jobs`, ZeeDesk `#jobs`): designer / asked by / website / month filters, a totals line with
  "Waiting on" buttons (who each review waits on, longest wait), needed-by with overdue, the Approved /
  Shipped column shows the newest 7 days (at most 10) with "Show older". Designers open on Mine only
  (`?who=all` on `/jobs` shows everyone's). "Assign to" lists the designers first.
- Not ported from the sister app: the "Review design link" task on the lead (alerts only here), the
  estimator role split, the RFQ form and client-name fields.
