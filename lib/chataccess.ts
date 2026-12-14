// May this member write into this chat as an agent (reply, claim/release,
// send a file)?
//
// Until 14 Dec 2026 /api/admin/reply, /api/admin/assign and the agent half of
// /api/upload checked the member against the `siteId` IN THE REQUEST BODY and
// never against the chat itself. Every other reader keys chat_logs by session
// id alone, so a member of one team could name one of their own sites beside
// another team's session id and post an agent message to that team's visitor,
// claim the chat, or plant a row that then let /api/admin/delete-session wipe
// it. The chat's own site now decides:
//   • the session must exist (a chat_logs row, or the live-visitor row of a
//     browsing visitor an agent messages first) and be on the site named;
//   • a lead RECORD id (`quote-<lead id>`) is not a chat — its owner and its
//     messages are changed on the lead page, under guardLeadAccess;
//   • the member must work that site, and an own-leads-only member only a chat
//     assigned to them (lib/ownleads.ts), as before.
// Whose chat it is (the HARD LOCK, "take over") is unchanged and stays in each
// route: in ZeeOps chats are shared by design.

import { canAccessSite, type Member } from './auth'
import { ownsSession } from './ownleads'
import { existingSessionSite } from './visitorgate'

export async function agentMayWriteChat(member: Member, sessionId: unknown, siteId: unknown): Promise<boolean> {
  if (typeof sessionId !== 'string' || typeof siteId !== 'string' || !sessionId || !siteId) return false
  if (sessionId.startsWith('quote-')) return false
  const real = await existingSessionSite(sessionId)
  if (!real || real !== siteId) return false
  if (!canAccessSite(member, real)) return false
  return ownsSession(member, sessionId)
}
