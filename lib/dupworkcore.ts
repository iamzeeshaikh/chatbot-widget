// Two people working one customer (packaging + ZeeDesk, ported from WizPack
// 19 Dec 2026).
//
// A lead belongs to one agent. When a colleague answers that customer from
// their own Gmail instead (a lead that was moved to someone else, while the
// previous agent keeps writing from the old thread), the customer gets two
// people and two quotes, and nobody is TOLD.
//
// ZeeOps finds this without reading any more of anybody's mailbox: the mail
// sweep (lib/emailsweep.ts) already records a SENT message it finds in a thread
// it polls (a thread a member started from ZeeOps, or one the customer started
// that the exact-address search found) as an `imported` outbound row, in the
// mailbox owner's name. When that mailbox owner is not the lead's owner:
//   • the owner is alerted at once (push + the bell, and a note in their inbox),
//   • the colleague is told whose lead it is and to hand over,
//   • a note goes on the lead (once per colleague).
// Once per sender, per lead, per day: a second thread the same day says
// nothing new. Nothing goes to the customer, and who owns the lead is not
// touched here.
//
// Pure, no I/O: `npm run test:dupwork`.

export const DUP_ROLE = 'crm_dup_work'
/** One reserved session holds the ledger: read in one small query. */
export const DUP_SESSION = 'zeeops-dup-work'
/** Who wrote the note on the lead. */
export const DUP_NOTE_AUTHOR = 'zeeops-bot'

export interface DupWorkRow {
  lead: string
  siteId: string
  /** Who emailed the customer from Gmail. */
  sender: string
  /** Whose lead it is. */
  owner: string
  at: string
  /** The working day it was raised on (Asia/Karachi, yyyy-mm-dd): the gate. */
  day: string
}

const low = (v: unknown) => String(v ?? '').trim().toLowerCase()

/** The team's working day, yyyy-mm-dd in Asia/Karachi. */
export function dupDay(nowMs: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(nowMs))
}

export function parseDupRow(message: string | null | undefined): DupWorkRow | null {
  try {
    const o = JSON.parse(message ?? '')
    if (!o || typeof o.lead !== 'string' || !o.lead || !low(o.sender) || !low(o.owner)) return null
    return { lead: o.lead, siteId: String(o.siteId ?? ''), sender: low(o.sender), owner: low(o.owner), at: String(o.at ?? ''), day: String(o.day ?? '') }
  } catch { return null }
}

/** Has this sender already been raised on this lead today? */
export function alreadyRaised(rows: DupWorkRow[], lead: string, sender: string, day: string): boolean {
  const s = low(sender)
  return rows.some((r) => r.lead === lead && r.sender === s && r.day === day)
}

/** Should an alert go out at all? `null` = yes; otherwise why not. */
export function dupSkip(p: { owner: string | null | undefined; sender: string | null | undefined; rows: DupWorkRow[]; lead: string; day: string }): string | null {
  const owner = low(p.owner), sender = low(p.sender)
  if (!owner || !owner.includes('@')) return 'the lead has no owner'
  if (!sender || !sender.includes('@')) return 'no sender'
  if (owner === sender) return 'the sender owns the lead'
  if (alreadyRaised(p.rows, p.lead, sender, p.day)) return 'already raised for this sender on this lead today'
  return null
}

export interface DupNotice { to: string; title: string; body: string; url: string; tag: string }

/** The two notices: the lead's owner, and the colleague who wrote from Gmail. `desk` = "ZeeOps" / "ZeeDesk". */
export function dupNotices(p: { lead: string; owner: string; sender: string; ownerName: string; senderName: string; customer: string; desk: string }): { owner: DupNotice; sender: DupNotice } {
  const url = `/leads/${encodeURIComponent(p.lead)}`
  const named = p.customer.trim()
  const customer = named || 'This customer'
  return {
    owner: {
      to: low(p.owner), url, tag: `dup-work-${p.lead}`,
      title: `${p.senderName} emailed your customer${named ? ` ${named}` : ''} from Gmail`,
      body: `${customer} is your lead in ${p.desk}, and ${p.senderName} has written to them from Gmail as well. Open the lead to see what was sent, and agree with ${p.senderName} who answers from here.`,
    },
    sender: {
      to: low(p.sender), url, tag: `dup-work-${p.lead}`,
      title: `${customer} is ${p.ownerName}'s lead in ${p.desk}`,
      body: `${customer} is ${p.ownerName}'s lead in ${p.desk}. Please hand over what you sent and continue through ${p.ownerName}.`,
    },
  }
}

/** The note on the lead (written once per colleague). */
export function dupNote(owner: string, sender: string): string {
  return `${low(sender)} has also emailed this customer from Gmail; the lead stays with ${low(owner)}. Both have been told.`
}

/** Who a note written by dupNote names as the colleague, or null. */
export function dupSenderInNote(body: string | null | undefined): string | null {
  const m = /^(\S+@\S+) has also emailed this customer from Gmail; the lead stays with /.exec(String(body ?? '').trim())
  return m ? m[1].toLowerCase() : null
}
