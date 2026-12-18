// A small per-instance cache for reads that every open dashboard repeats.
//
// Ported from WizPack (18 Dec 2026) for ZeeOps + ZeeDesk; sports never uses it.
// WizPack's live database (Supabase Micro) froze on 16 Dec 2026 under polling load:
// every open dashboard asked the same workspace-wide questions (the week's
// chat summaries every 13 s, the live visitors every 5 s, the leads list's
// chat scans on every Home load) and each ask went to Postgres on its own.
// `shared(key, ttl, load)` answers everyone on this server instance from one
// read for `ttl` ms, and callers that arrive while that read is still running
// wait for it instead of starting their own (in-flight dedupe).
//
// Rules:
// - Only for data that is the SAME for every member asking with that key.
//   Narrow by member (scope, masking, ownership) AFTER the shared read, on a
//   copy: a cached value must never be mutated by a caller.
// - A failed load is not cached; the next caller tries again.
// - Keep ttl short (seconds): this trades a few seconds of freshness for
//   one database read per instance instead of one per open tab.

interface Entry { at: number; value?: unknown; pending?: Promise<unknown> }

const store = new Map<string, Entry>()
const MAX_KEYS = 200

export async function shared<T>(key: string, ttlMs: number, load: () => Promise<T>, now: () => number = Date.now): Promise<T> {
  const hit = store.get(key)
  if (hit) {
    if (hit.pending) return hit.pending as Promise<T>
    if (now() - hit.at < ttlMs) return hit.value as T
  }
  const pending = load()
  store.set(key, { at: now(), pending })
  try {
    const value = await pending
    // Stamped when the read FINISHED, so a slow read is not already stale.
    store.set(key, { at: now(), value })
    if (store.size > MAX_KEYS) {
      // Oldest first (Map keeps insertion order); never the key just written.
      for (const k of store.keys()) { if (store.size <= MAX_KEYS) break; if (k !== key) store.delete(k) }
    }
    return value
  } catch (e) {
    store.delete(key)
    throw e
  }
}

/** Forget one key (or everything): after a write that must show at once. */
export function forgetShared(key?: string) {
  if (key === undefined) store.clear(); else store.delete(key)
}

/** Runs `fn` over `items` with at most `limit` running at once, results in order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, i: number) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return out
}
