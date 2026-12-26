// A short Gmail notice to the agent each time the bot emails a customer in
// their name (team ask, 2026-12-24: "jese hi bot email karta hai khud se
// hamain notification aani chahiye gmail pe"). The bot sends from the agent's
// own Gmail, so the mail sits only in their Sent folder and nothing tells
// them. The notice comes from the system mailbox (the one ownermail.ts uses),
// never from the agent's own account, so Gmail shows it as new mail.
//
// Follow-ups are left out (agent ask, 2026-12-26: "follow-up bhi bhej raha
// hai to notification aa raha hai, isko stop kar de"): they repeat every few
// days on every open lead and say nothing new. First emails, replies and
// review requests still send a notice.
//
// Never throws and never blocks the send it reports on.
import { connectionFor, googleConfig, sendEmail } from './gmail'
import { OWNER_MAIL_FROM, deskBaseUrl, deskLabel, esc } from './ownermail'
import { siteWorkspace } from './workspaces'

export type BotMailKind = 'first' | 'followup' | 'reply' | 'quote_fu' | 'review_ask'

/** Kinds that send no notice to the agent. */
export const QUIET_KINDS: ReadonlySet<BotMailKind> = new Set<BotMailKind>(['followup', 'quote_fu'])

const KIND_WORDS: Record<BotMailKind, string> = {
  first: 'first email',
  followup: 'follow-up',
  reply: 'reply',
  quote_fu: 'quote follow-up',
  review_ask: 'Trustpilot review request',
}

export function botNoticeText(p: { kind: BotMailKind; customer: string; subject: string; siteId: string; url: string }) {
  const what = KIND_WORDS[p.kind]
  const subject = `Bot sent a ${what} to ${p.customer}`
  const text = [
    `The bot sent a ${what} in your name to ${p.customer} (${p.siteId}).`,
    `Subject: ${p.subject}`,
    '',
    `Open the lead: ${p.url}`,
    '',
    'You can see the full email in your Gmail Sent folder and on the lead.',
  ].join('\n')
  const html = `<p>The bot sent a <b>${esc(what)}</b> in your name to <b>${esc(p.customer)}</b> (${esc(p.siteId)}).</p>`
    + `<p>Subject: ${esc(p.subject)}</p><p><a href="${esc(p.url)}">Open the lead</a></p>`
    + '<p style="color:#6b7280">You can see the full email in your Gmail Sent folder and on the lead.</p>'
  return { subject, text, html }
}

export async function noticeAgentOfBotEmail(p: { agent: string; kind: BotMailKind; customer: string; subject: string; siteId: string; sessionId: string }): Promise<void> {
  try {
    if (QUIET_KINDS.has(p.kind)) return
    const ws = siteWorkspace(p.siteId)
    if (ws !== 'packaging' && ws !== 'zeedesk') return
    const cfg = googleConfig('https://chat.zeeops.dev')
    if (!cfg) return
    const conn = await connectionFor(OWNER_MAIL_FROM)
    if (!conn || conn.revoked) return
    const url = `${deskBaseUrl(ws)}/leads/${encodeURIComponent(p.sessionId)}`
    const m = botNoticeText({ kind: p.kind, customer: p.customer, subject: p.subject, siteId: p.siteId, url })
    await sendEmail(OWNER_MAIL_FROM, cfg, { from: OWNER_MAIL_FROM, fromName: deskLabel(ws), to: p.agent, subject: m.subject, body: m.text, html: m.html })
  } catch (e) {
    console.error('[botmailnotice] failed:', e instanceof Error ? e.message : e)
  }
}
