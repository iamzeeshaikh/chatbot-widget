// lib/sharedcache.ts: one read per instance for `ttl`, concurrent callers share
// the read in flight, failures are not cached, mapLimit keeps order and limit.
import assert from 'node:assert/strict'
import { shared, forgetShared, mapLimit } from '../lib/sharedcache.ts'

let clock = 1000
const now = () => clock

// 1. Concurrent callers share one load.
{
  forgetShared()
  let calls = 0
  let release!: (v: number) => void
  const load = () => { calls++; return new Promise<number>((r) => { release = r }) }
  const a = shared('k', 5000, load, now)
  const b = shared('k', 5000, load, now)
  release(42)
  assert.deepEqual(await Promise.all([a, b]), [42, 42])
  assert.equal(calls, 1, 'two callers in flight -> one load')
}

// 2. Within ttl: cached. After ttl: loaded again.
{
  forgetShared()
  let calls = 0
  const load = async () => ++calls
  assert.equal(await shared('t', 5000, load, now), 1)
  clock += 4999
  assert.equal(await shared('t', 5000, load, now), 1, 'still fresh at ttl-1')
  clock += 1
  assert.equal(await shared('t', 5000, load, now), 2, 'reloaded at ttl')
}

// 3. A failed load is not cached and reaches every waiting caller.
{
  forgetShared()
  let calls = 0
  const bad = async () => { calls++; throw new Error('db down') }
  await assert.rejects(shared('f', 5000, bad, now), /db down/)
  await assert.rejects(shared('f', 5000, bad, now), /db down/)
  assert.equal(calls, 2, 'failure is retried by the next caller')
  assert.equal(await shared('f', 5000, async () => 7, now), 7)
}

// 4. Keys are independent; forgetShared(key) drops one.
{
  forgetShared()
  assert.equal(await shared('a', 5000, async () => 'A', now), 'A')
  assert.equal(await shared('b', 5000, async () => 'B', now), 'B')
  forgetShared('a')
  assert.equal(await shared('a', 5000, async () => 'A2', now), 'A2')
  assert.equal(await shared('b', 5000, async () => 'B2', now), 'B', 'b untouched')
}

// 5. The store stays bounded.
{
  forgetShared()
  for (let i = 0; i < 260; i++) await shared(`k${i}`, 60_000, async () => i, now)
  let reloads = 0
  await shared('k0', 60_000, async () => { reloads++; return -1 }, now)
  assert.equal(reloads, 1, 'oldest keys are evicted past the bound')
  assert.equal(await shared('k259', 60_000, async () => -1, now), 259, 'newest kept')
}

// 6. mapLimit: order kept, never more than `limit` at once.
{
  let running = 0, peak = 0
  const res = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (x) => {
    running++; peak = Math.max(peak, running)
    await new Promise((r) => setTimeout(r, 5 * (8 - x)))
    running--
    return x * 10
  })
  assert.deepEqual(res, [10, 20, 30, 40, 50, 60, 70])
  assert.ok(peak <= 3, `peak ${peak} <= 3`)
  assert.deepEqual(await mapLimit([], 4, async (x: number) => x), [])
}

console.log('sharedcache: all passed')
