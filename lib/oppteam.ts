// What differs between the teams that carry the Opportunities screen: which
// Sales ledger the booked and won figures come from, which mail domains are the
// team's own, and who is listed on the leaderboard before they have a deal.
//
// The loader (lib/opportunityload.ts) used to carry the Model Town team's
// answers as constants, so a second team would have been shown no sales of its
// own, an empty roster, and names taken from the other team. Pure and free of
// database imports on purpose: scripts/zdscope.test.ts asserts it.

import { directStream, type SalesStream } from './salescore'
import type { Workspace } from './workspaces'

// The Model Town team's own domains beyond the site domains: agent logins and
// the intake mailbox. A reply from any of these is OURS.
const TEAM_DOMAINS = ['shopcardboardboxes.com', 'zeecustomboxes.com', 'zeeops.dev', 'thecosmeticboxes.com']

// ZeeDesk's agents write from their sites' own domains, which every team's
// context already includes; this adds the sign-in domain.
const ZEEDESK_TEAM_DOMAINS = ['zeedesk.dev']

export interface OppTeam {
  /** The workspace whose Sales ledger the booked / won figures are read from, or null for none. */
  ledger: Workspace | null
  /** That ledger's direct-sales stream. No other stream is ever counted. */
  stream: SalesStream
  /** The team's own mail domains beyond its site domains. */
  domains: readonly string[]
  /** Is this member of the workspace listed on the leaderboard with nothing on their name yet? */
  onRoster: (email: string) => boolean
  /** Take display names from this workspace's own members only. */
  ownNames: boolean
}

export function oppTeam(ws: Workspace): OppTeam {
  if (ws === 'zeedesk') {
    return { ledger: 'zeedesk', stream: directStream('zeedesk'), domains: ZEEDESK_TEAM_DOMAINS, onRoster: (email) => !!email, ownNames: true }
  }
  // Everything below is what the loader did before it knew about teams, kept
  // value for value: the Model Town ledger for packaging and no ledger for
  // anyone else, the direct stream only (the partner stream is Hamdan's), the
  // four domains above, and every @shopcardboardboxes.com mailbox on the roster.
  return {
    ledger: ws === 'packaging' ? 'packaging' : null,
    stream: 'pk_direct',
    domains: TEAM_DOMAINS,
    onRoster: (email) => email.endsWith('@shopcardboardboxes.com'),
    ownNames: false,
  }
}
