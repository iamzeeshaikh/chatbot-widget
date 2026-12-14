// `type` here for the same reason as Workspace below — it is only ever a type,
// and erasing the import keeps this module loadable under Node's type stripping.
import type { NextRequest } from 'next/server'
import { createHmac, timingSafeEqual } from 'crypto'
import { isJobsOnly, jobsOnlyMayCall } from './jobsonly'
import { OWN_LEADS_KEY, ownLeadsMayCall, ownsSession } from './ownleads'
import { supabase } from './supabase'
// `type` on Workspace so the import erases cleanly — it is a type, and marking
// it lets these modules load under Node's native TypeScript stripping (which is
// how the scratch tests exercise the real code).
import { type Workspace, workspaceSites, workspaceForHost } from './workspaces'

// ── Cookie names ─────────────────────────────────────────────────────────────
// zee-session : httpOnly, HMAC-signed — the source of truth for authz (server)
// zee-auth    : readable by JS — UI hints only (email/role/workspace/sites)
export const SESSION_COOKIE = 'zee-session'
export const UI_COOKIE = 'zee-auth'

export type Role = 'admin' | 'standard'

export interface Member {
  id: string
  email: string
  workspace: Workspace
  role: Role
  assigned_sites: string[]
  /** Sees only the leads assigned to them (lib/ownleads.ts). Read from the
   *  auth user's user_metadata; never set on admins or built-in accounts. */
  ownLeadsOnly?: boolean
  /** May not see customer email addresses or phone numbers (lib/pii.ts) —
   *  the per-member form of the workspace `contactprivacy` rule. Read from
   *  user_metadata `hide_contacts`; never set on admins or built-in accounts. */
  hideContacts?: boolean
}

// Built-in workspace admins. These keep working without any DB row so the
// dashboards never lock out, and they are the bootstrap admins that create
// other members within their own workspace.
// The password is provided via the BUILTIN_ADMIN_PASSWORD env var — never
// hardcode credentials in source.
const BUILTIN_ADMIN_PASSWORD = process.env.BUILTIN_ADMIN_PASSWORD || ''
export const HARDCODED_ACCOUNTS: { email: string; password: string; workspace: Workspace }[] = [
  { email: 'packaging@zeeops.dev', password: BUILTIN_ADMIN_PASSWORD, workspace: 'packaging' },
  { email: 'sports@zeeops.dev', password: BUILTIN_ADMIN_PASSWORD, workspace: 'sports' },
  // ZeeDesk's bootstrap admin, on its own domain so nothing in that team's
  // login names ZeeOps.
  // Its OWN password (ZEEDESK_ADMIN_PASSWORD), never the shared one: whoever
  // is given this login must not thereby hold the packaging and sports ones.
  // Unset means the account cannot sign in at all.
  { email: 'admin@zeedesk.dev', password: process.env.ZEEDESK_ADMIN_PASSWORD || '', workspace: 'zeedesk' },
]

// ── Signed session token: `<payload>.<hmac>` ─────────────────────────────────
// Two shapes: built-in account (by email) or a Supabase-auth member (by uid).
// `iat` (issued-at, unix seconds) is stamped on every token by signSession and
// is what makes a password change able to kill sessions that already exist.
/** A signed session is accepted for this long after it was signed: the
 *  cookie's week plus a day of slack for clocks. */
export const SESSION_MAX_AGE_S = 8 * 24 * 60 * 60
type SessionPayload = ({ t: 'h'; e: string } | { t: 'm'; uid: string }) & { iat?: number }

/**
 * The root key everything in this app signs with.
 *
 * Exported so anything else that has to sign something signs with the same key
 * rather than keeping a second copy of this fallback chain in step —
 * AUTH_SECRET is NOT set in production here, so anything that demands it
 * throws while the session cookie quietly carries on working.
 *
 * Callers must domain-separate their own use by prefixing the signed message,
 * so a token minted for one purpose cannot be replayed as another.
 */
export function appSecret(): string {
  return process.env.AUTH_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || 'dev-secret'
}

function secret(): string {
  return appSecret()
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString('base64url')
}

export function signSession(payload: SessionPayload): string {
  const data = b64url(JSON.stringify({ ...payload, iat: Math.floor(Date.now() / 1000) }))
  const sig = createHmac('sha256', secret()).update(data).digest('base64url')
  return `${data}.${sig}`
}

function verifySession(token: string | undefined): SessionPayload | null {
  if (!token) return null
  const [data, sig] = token.split('.')
  if (!data || !sig) return null
  const expected = createHmac('sha256', secret()).update(data).digest('base64url')
  const a = Buffer.from(sig)
  const b = Buffer.from(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString())
  } catch {
    return null
  }
}

// ── Session revocation ───────────────────────────────────────────────────────
// Changing a member's password must log that member out everywhere: our own
// `zee-session` cookie is signed by us and lives a week, so it keeps working
// long after the Supabase password behind it has changed.
//
// The cutoff is stored per user in the Supabase auth user's `user_metadata` —
// there is no DDL here, so `members` cannot grow a column for it. Any token
// issued before the cutoff (including every token from before this existed,
// which carries no `iat` at all) is dead.
//
// The lookup is an extra admin round trip, so it is cached per process for a
// minute; a revocation therefore takes at most that long to bite on an already
// warm serverless instance.
const REVOKE_KEY = 'sessions_valid_from'
const REVOKE_TTL_MS = 60_000
const revokeCache = new Map<string, { readAt: number; validFrom: number; ownLeadsOnly: boolean; hideContacts: boolean }>()

/** user_metadata key for "hide customer contacts" (lib/pii.ts). */
export const HIDE_CONTACTS_KEY = 'hide_contacts'

// One metadata read serves every per-member flag kept there: the revocation
// cutoff, "own leads only" (lib/ownleads.ts) and "hide contacts" (lib/pii.ts).
async function memberMeta(uid: string): Promise<{ validFrom: number; ownLeadsOnly: boolean; hideContacts: boolean }> {
  const hit = revokeCache.get(uid)
  if (hit && Date.now() - hit.readAt < REVOKE_TTL_MS) return hit
  const { data } = await supabase.auth.admin.getUserById(uid)
  const meta = (data?.user?.user_metadata as Record<string, unknown> | undefined) ?? {}
  const raw = meta[REVOKE_KEY]
  const entry = { readAt: Date.now(), validFrom: typeof raw === 'number' ? raw : 0, ownLeadsOnly: meta[OWN_LEADS_KEY] === true, hideContacts: meta[HIDE_CONTACTS_KEY] === true }
  revokeCache.set(uid, entry)
  return entry
}

/** Turn "own leads only" on or off for a member (lib/ownleads.ts). */
export async function setOwnLeadsOnly(uid: string, on: boolean): Promise<void> {
  const { data } = await supabase.auth.admin.getUserById(uid)
  const existing = (data?.user?.user_metadata as Record<string, unknown> | undefined) ?? {}
  const { error } = await supabase.auth.admin.updateUserById(uid, { user_metadata: { ...existing, [OWN_LEADS_KEY]: on } })
  if (error) throw new Error(error.message)
  revokeCache.delete(uid)
}

/** Turn "hide customer contacts" on or off for a member (lib/pii.ts). */
export async function setHideContacts(uid: string, on: boolean): Promise<void> {
  const { data } = await supabase.auth.admin.getUserById(uid)
  const existing = (data?.user?.user_metadata as Record<string, unknown> | undefined) ?? {}
  const { error } = await supabase.auth.admin.updateUserById(uid, { user_metadata: { ...existing, [HIDE_CONTACTS_KEY]: on } })
  if (error) throw new Error(error.message)
  revokeCache.delete(uid)
}

/** Which of these member ids carry "hide customer contacts" — Members page. */
export async function hideContactsIds(uids: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  await Promise.all(uids.map(async (uid) => { if ((await memberMeta(uid)).hideContacts) out.add(uid) }))
  return out
}

/** Addresses of this workspace's own-leads-only members — the workspace-wide
 *  push broadcasts (new chat, new quote, inbound WhatsApp) skip them, because
 *  those name customers on leads that are not theirs. */
export async function ownLeadsOnlyEmails(ws: Workspace): Promise<Set<string>> {
  const { data } = await supabase.from('members').select('id, email, role').eq('workspace', ws)
  const rows = (data ?? []).filter((m) => m.role !== 'admin')
  const flagged = await ownLeadsOnlyIds(rows.map((m) => String(m.id)))
  return new Set(rows.filter((m) => flagged.has(String(m.id))).map((m) => String(m.email).trim().toLowerCase()))
}

/** Every login that belongs to this workspace: its members plus its built-in
 *  admin. Rows kept on the shared control site (signatures, display names) are
 *  keyed by address, so this is what scopes them to one team: an admin must
 *  never be shown, or be able to edit, another team's people. */
export async function workspaceEmails(ws: Workspace): Promise<Set<string>> {
  const { data, error } = await supabase.from('members').select('email').eq('workspace', ws)
  if (error) throw new Error(error.message)
  const out = new Set((data ?? []).map((m) => String(m.email).trim().toLowerCase()).filter(Boolean))
  for (const a of HARDCODED_ACCOUNTS) if (a.workspace === ws) out.add(a.email.toLowerCase())
  return out
}

/** Addresses of this workspace's "hide customer contacts" members — a push is
 *  drawn by the OS, outside every read edge, so lib/push.ts scrubs theirs. */
export async function hideContactsEmails(ws: Workspace): Promise<Set<string>> {
  const { data, error } = await supabase.from('members').select('id, email, role').eq('workspace', ws)
  if (error) throw new Error(error.message)
  const rows = (data ?? []).filter((m) => m.role !== 'admin')
  const flagged = await hideContactsIds(rows.map((m) => String(m.id)))
  return new Set(rows.filter((m) => flagged.has(String(m.id))).map((m) => String(m.email).trim().toLowerCase()))
}

/** Which of these member ids carry "own leads only" — for the Members page. */
export async function ownLeadsOnlyIds(uids: string[]): Promise<Set<string>> {
  const out = new Set<string>()
  await Promise.all(uids.map(async (uid) => { if ((await memberMeta(uid)).ownLeadsOnly) out.add(uid) }))
  return out
}

/** Kill every session this member currently holds. Call after a password change. */
export async function revokeSessions(uid: string): Promise<void> {
  const { data } = await supabase.auth.admin.getUserById(uid)
  const existing = (data?.user?.user_metadata as Record<string, unknown> | undefined) ?? {}
  const validFrom = Math.floor(Date.now() / 1000)
  await supabase.auth.admin.updateUserById(uid, { user_metadata: { ...existing, [REVOKE_KEY]: validFrom } })
  revokeCache.set(uid, { readAt: Date.now(), validFrom, ownLeadsOnly: existing[OWN_LEADS_KEY] === true, hideContacts: existing[HIDE_CONTACTS_KEY] === true })
}

// The dashboard this request was addressed to, when the hostname binds one
// (HOST_WORKSPACES in lib/workspaces.ts). Vercel puts the real hostname in
// x-forwarded-host; `host` is the fallback for local runs.
export function requestWorkspace(req: NextRequest): Workspace | null {
  return workspaceForHost(req.headers.get('x-forwarded-host') || req.headers.get('host'))
}

// Resolve the authenticated member. Built-in accounts are synthesised; real
// members are read fresh from the DB so role/site changes (and deletion) take
// effect immediately.
export async function getMember(req: NextRequest): Promise<Member | null> {
  const session = verifySession(req.cookies.get(SESSION_COOKIE)?.value)
  if (!session) return null
  // The cookie lives a week (app/api/auth/login), but the token inside it had
  // no end of its own: a copied token, built-in admins' included (they skip the
  // per-member revocation below), worked for ever. A token is now good for
  // SESSION_MAX_AGE_S from when it was signed, whatever carries it (14 Dec
  // 2026). Every browser signs in again within the cookie's own week anyway.
  if (!session.iat || Date.now() / 1000 - session.iat > SESSION_MAX_AGE_S) return null

  // The account must belong to the dashboard whose domain was asked for — a
  // session minted elsewhere (or before this rule) is nothing here.
  const bound = requestWorkspace(req)

  if (session.t === 'h') {
    const acct = HARDCODED_ACCOUNTS.find((a) => a.email === session.e)
    if (!acct) return null
    if (bound && acct.workspace !== bound) return null
    return { id: `builtin:${acct.email}`, email: acct.email, workspace: acct.workspace, role: 'admin', assigned_sites: [] }
  }

  const [{ data }, meta] = await Promise.all([
    supabase
      .from('members')
      .select('id, email, workspace, role, assigned_sites')
      .eq('id', session.uid)
      .maybeSingle(),
    memberMeta(session.uid),
  ])
  if (!data) return null
  if (bound && data.workspace !== bound) return null
  if ((session.iat ?? 0) < meta.validFrom) return null
  // A jobs-only account (lib/jobsonly.ts) is nobody outside the Jobs API —
  // decided here, once, so no route can forget to check it.
  if (isJobsOnly(data.email) && !jobsOnlyMayCall(req.nextUrl.pathname)) return null
  // An own-leads-only member (lib/ownleads.ts) is nobody on an API that has not
  // been decided for that rule — a route added later stays closed to them.
  const ownLeadsOnly = data.role !== 'admin' && meta.ownLeadsOnly
  if (ownLeadsOnly && !ownLeadsMayCall(req.nextUrl.pathname)) return null
  const hideContacts = data.role !== 'admin' && meta.hideContacts
  return {
    id: data.id,
    email: data.email,
    workspace: data.workspace as Workspace,
    role: data.role as Role,
    assigned_sites: data.assigned_sites ?? [],
    ...(ownLeadsOnly ? { ownLeadsOnly: true } : {}),
    ...(hideContacts ? { hideContacts: true } : {}),
  }
}

/**
 * Look a member up by address — for the paths where there is no cookie to read.
 *
 * Twilio's webhooks are the case: the browser softphone identifies itself with
 * a client identity that decodes back to an email, and the webhook still has to
 * decide what that member is allowed to reach. Built-in accounts are
 * synthesised the same way getMember does it, so the owner account works there
 * too.
 */
export async function memberByEmail(email: string): Promise<Member | null> {
  const addr = String(email || '').toLowerCase().trim()
  if (!addr) return null
  const acct = HARDCODED_ACCOUNTS.find((a) => a.email === addr)
  if (acct) {
    return { id: `builtin:${acct.email}`, email: acct.email, workspace: acct.workspace, role: 'admin', assigned_sites: [] }
  }
  const { data } = await supabase
    .from('members')
    .select('id, email, workspace, role, assigned_sites')
    .ilike('email', addr)
    .maybeSingle()
  if (!data) return null
  const meta = data.role !== 'admin' ? await memberMeta(data.id) : null
  const ownLeadsOnly = !!meta?.ownLeadsOnly
  const hideContacts = !!meta?.hideContacts
  return {
    id: data.id,
    email: data.email,
    workspace: data.workspace as Workspace,
    role: data.role as Role,
    assigned_sites: data.assigned_sites ?? [],
    ...(ownLeadsOnly ? { ownLeadsOnly: true } : {}),
    ...(hideContacts ? { hideContacts: true } : {}),
  }
}

// The set of sites a member may access. Admins see every site in their
// workspace; standard members see only their assigned subset.
export function memberSites(member: Member): string[] {
  if (member.role === 'admin') return workspaceSites(member.workspace)
  // A standard member with NO sites picked gets the whole workspace, not
  // nothing. Two reasons, both from how this is actually used:
  //   • it is the sane default — a member added without a site list was
  //     previously blind, which reads as a broken account rather than a policy;
  //   • it stays true on its own. Listing every site on every member means
  //     going back and editing all of them the day a site is added, and the one
  //     nobody remembers to edit is the one that quietly loses leads.
  // Narrowing someone to a few sites still works exactly as before: pick them,
  // and only those apply. Empty means "everything in this workspace" — never
  // anything outside it.
  return member.assigned_sites.length > 0 ? member.assigned_sites : workspaceSites(member.workspace)
}

export function siteScope(member: Member): Set<string> {
  return new Set(memberSites(member))
}

export function canAccessSite(member: Member, siteId: string): boolean {
  return siteScope(member).has(siteId)
}

// The site a chat session belongs to (derived from its logs), or null.
export async function siteOfSession(sessionId: string): Promise<string | null> {
  const { data } = await supabase
    .from('chat_logs')
    .select('site_id')
    .eq('session_id', sessionId)
    .limit(1)
    .maybeSingle()
  return data?.site_id ?? null
}

export async function canAccessSession(member: Member, sessionId: string): Promise<boolean> {
  const siteId = await siteOfSession(sessionId)
  if (!siteId || !canAccessSite(member, siteId)) return false
  // An own-leads-only member reaches a chat only while it is assigned to them.
  return ownsSession(member, sessionId)
}
