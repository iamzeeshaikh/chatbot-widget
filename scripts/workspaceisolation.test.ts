// A site belongs to exactly one workspace, and every workspace gets only its
// own sites. Run: npx tsx scripts/workspaceisolation.test.ts
import assert from 'node:assert/strict'
import { WORKSPACES, workspaceSites, siteWorkspace, workspaceKind, workspaceForHost, hasFeature } from '../lib/workspaces'
import { SITE_DOMAINS } from '../lib/sitedomains'
import { withCustomerEmails } from '../lib/quotebotcore'

const seen = new Map<string, string>()
for (const ws of WORKSPACES) {
  for (const site of workspaceSites(ws)) {
    assert.equal(seen.get(site), undefined, `${site} is listed in both ${seen.get(site)} and ${ws}`)
    seen.set(site, ws)
    assert.equal(siteWorkspace(site), ws, `${site} resolves to ${siteWorkspace(site)}, not ${ws}`)
  }
}
// The bug this guards: a workspace that is not sports used to receive the
// Model Town team's sites.
const packaging = new Set(workspaceSites('packaging'))
for (const site of workspaceSites('zeedesk')) assert.ok(!packaging.has(site), `${site} leaked into zeedesk from packaging`)
assert.notEqual(workspaceSites('zeedesk'), workspaceSites('packaging'))
assert.equal(workspaceKind('zeedesk'), 'packaging')
assert.equal(workspaceForHost('app.zeedesk.dev'), 'zeedesk')
assert.equal(workspaceForHost('chat.zeeops.dev'), 'packaging')
// Automated packaging jobs still belong to the Model Town team alone.
// 'sales' left this list on 2026-11-20: ZeeDesk keeps its own ledger (zd_direct).
for (const f of ['quotebot', 'wabot'] as const) assert.equal(hasFeature('zeedesk', f), false, `zeedesk must not carry ${f} yet`)
// Every site has its domain on file. Without it the bot finds no sending
// address for the site and hands the lead over unanswered (the tin boxes pair,
// registered 27 Nov 2026 with no domain: its first enquiry waited 7 hours).
for (const site of seen.keys()) assert.ok((SITE_DOMAINS as Record<string, string>)[site], `${site} has no domain in lib/sitedomains.ts`)
// The first email reads what the customer already emailed, and only the customer.
const both = withCustomerEmails('user: rectangle. 100', [
  { from: 'Sami@Example.org', body: 'Attached is the front and back image.\n2.5"x5" hang tag' },
  { from: 'agent@example.com', body: 'our own note' }, null, { from: 'sami@example.org', body: '  ' },
], 'sami@example.org')
assert.ok(both.startsWith('user: rectangle. 100') && both.includes('2.5"x5" hang tag') && !both.includes('our own note'))
assert.equal(withCustomerEmails('x', [{ from: 'other@example.org', body: 'hello' }], 'sami@example.org'), 'x')
assert.ok(withCustomerEmails('y'.repeat(9000), [{ from: 'a@example.org', body: 'size 4x4' }], 'a@example.org').slice(0, 6000).includes('size 4x4'))
console.log(`workspace isolation: ${seen.size} sites, each in exactly one of ${WORKSPACES.length} workspaces`)
