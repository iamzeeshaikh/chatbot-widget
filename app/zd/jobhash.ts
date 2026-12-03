// ZeeDesk keeps the open screen in the address hash. Jobs use two of them:
//
//   #jobs        the three boards (Design, Estimation, Production)
//   #job/<id>    one job
//
// A job's notification links to `/#job/<id>` (lib/jobs.ts jobUrl), so the shell
// has to open a job from the hash alone, on a cold load as well as on a click.
// The Jobs screens link with plain `<a href>` to these addresses and the
// shell's own hash listener does the switching.

import { jobUrl } from '@/lib/jobs'

export const JOBS_HREF = '#jobs'

/** `#job/<id>`: the address of one job, the same one the server puts in a push. */
export const jobHref = (jobId: string) => jobUrl('zeedesk', jobId).slice(1)

export type JobHash = { screen: 'jobs' } | { screen: 'job'; jobId: string }

/**
 * Which Jobs screen a hash names, or null when it is not a Jobs address.
 * Takes `location.hash` as it is, with or without the leading `#`.
 * `#job` or `#job/` with no id, or an id that cannot be decoded, opens the
 * boards: a shell that goes "back to the section called job" lands somewhere
 * sensible instead of on the home screen.
 */
export function parseJobHash(hash: string | null | undefined): JobHash | null {
  const h = String(hash ?? '').replace(/^#/, '')
  if (h === 'jobs' || h === 'job') return { screen: 'jobs' }
  if (!h.startsWith('job/')) return null
  let jobId = ''
  try { jobId = decodeURIComponent(h.slice(4)) } catch { jobId = '' }
  return jobId ? { screen: 'job', jobId } : { screen: 'jobs' }
}
