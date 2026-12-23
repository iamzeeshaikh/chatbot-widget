// The customer's files on a design request (lib/designflow.ts), in storage.
// Server only. They sit in the private email-attachments bucket under
// jobs/<site>/<lead>/req-… and are read through short-lived signed URLs.
// Removing a job keeps its files (a job is only ever marked removed).

import { supabase } from './supabase'
import { EMAIL_ATTACHMENT_BUCKET } from './emailattach'
import type { JobFile } from './jobs'

/** Keep only the files that really are in storage (a browser can claim any path). */
export async function existingFiles(files: JobFile[]): Promise<JobFile[]> {
  if (!files.length) return []
  const byFolder = new Map<string, JobFile[]>()
  for (const f of files) {
    const at = f.path.lastIndexOf('/')
    const folder = f.path.slice(0, at)
    byFolder.set(folder, [...(byFolder.get(folder) ?? []), f])
  }
  const out: JobFile[] = []
  for (const [folder, list] of byFolder) {
    const { data, error } = await supabase.storage.from(EMAIL_ATTACHMENT_BUCKET).list(folder, { limit: 1000, search: 'req-' })
    if (error || !data) continue
    const names = new Set(data.map((o) => o.name))
    for (const f of list) if (names.has(f.path.slice(folder.length + 1))) out.push(f)
  }
  return out
}

export interface SignedJobFile { url: string | null; name: string; mime: string; size: number }

/** The files with a read link good for an hour; a file that cannot be signed comes back with url null. */
export async function signedFiles(files: JobFile[] | undefined, seconds = 3600): Promise<SignedJobFile[]> {
  const list = files ?? []
  if (!list.length) return []
  const { data } = await supabase.storage.from(EMAIL_ATTACHMENT_BUCKET).createSignedUrls(list.map((f) => f.path), seconds)
  const byPath = new Map((data ?? []).map((d) => [d.path ?? '', d.signedUrl ?? null]))
  return list.map((f) => ({ url: byPath.get(f.path) ?? null, name: f.name, mime: f.mime, size: f.size }))
}
