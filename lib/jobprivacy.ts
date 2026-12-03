// A job as it is served to a member who may not see customer contacts.
//
// A job carries two things that come off the lead: the customer's name (which
// is their email address when they gave no name) and, on a production job, the
// client block of the production form: phone, company and ship-to address,
// filled from the lead's invoice. lib/pii.ts says who may read those.
import 'server-only'
import type { Member } from './auth'
import { canSeeContacts, scrubText } from './pii'
import { withoutContacts } from './productionform'
import type { Job } from './jobs'

/**
 * Is this member served jobs without the customer's contacts? (The designer's
 * jobs-only account, lib/jobsonly.ts, always is, and is handled where it was.)
 *
 * True for a member who may not see contacts in every workspace EXCEPT the
 * Model Town one. That exception is not a decision about that team: its Jobs
 * routes have served the production form unmasked to such a member since the
 * per-member rule was added (2026-11-10), and the change that added this file
 * was made on the condition that nothing that team is served changes. Removing
 * the workspace test below is the whole fix for it, once the owner says so.
 */
export function jobContactsHidden(m: Pick<Member, 'role' | 'workspace'> & { hideContacts?: boolean }): boolean {
  return m.workspace !== 'packaging' && !canSeeContacts(m)
}

/** The job with the contacts taken out. What a person typed into the job
 *  (title, requirements, messages) is theirs and is left as written. */
export function jobWithoutContacts<T extends Job>(job: T): T {
  return {
    ...job,
    leadName: scrubText(job.leadName) || '',
    ...(job.production ? { production: withoutContacts(job.production) } : {}),
  }
}
