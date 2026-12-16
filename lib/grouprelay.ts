// A stranger's email relayed to us by our own info@ Google Group.
//
// Most site addresses (info@ordercardboardboxes.co.uk, info@thegiftboxes.co.uk,
// ...) are aliases of the "Info All Brands" group, which passes each email on
// to info@zeecustomboxes.com and from there to the intake mailbox. The group
// stamps every relayed email with List-ID / List-Unsubscribe headers, so it
// reads as a mailing-list send, and the intake used to pass every one over as
// bulk. When the customer had also put the site address on the To line the
// form reader still placed it; when they had used Bcc (Stephen Plume, 15 Dec
// 2026, to ordercardboardboxes.co.uk; Tom Mundy, 7 Dec, and Heck Tick, 11 Dec)
// the enquiry was dropped as "not a form" and reached nobody.
//
// Pure functions only, so they can be tested without Gmail.

import { isOurAddress } from './customercc'

/** True when the List-ID names a group on one of our own domains,
 *  e.g. "<info-all.zeecustomboxes.com>". A real newsletter's List-ID names its
 *  sender's domain and stays bulk. */
export function isOwnGroupRelay(listId: string | null | undefined): boolean {
  const id = String(listId ?? '').replace(/^.*</, '').replace(/>.*$/, '').trim().toLowerCase()
  const dot = id.indexOf('.')
  if (dot <= 0) return false
  return isOurAddress(`x@${id.slice(dot + 1)}`)
}

/** The person's own name for an email: the Reply-To display name when the
 *  group put itself in From ("'Stephen Plume' via Info All Brands"), the From
 *  display name otherwise, never the group's name. '' when there is none. */
export function senderDisplayName(from: string, replyTo: string): string {
  const clean = (v: string) => String(v ?? '').replace(/<[^>]*>/, '').replace(/\s+via\s+.*$/i, '').replace(/["']/g, '').trim()
  const fromName = clean(from)
  const replyName = clean(replyTo)
  const name = replyName && !replyName.includes('@') ? replyName : fromName
  return name.includes('@') ? '' : name
}
