// Shared counters and flags for rate limits, spending limits and revoked
// sessions. On Vercel every instance must see the same counts, so a Redis
// REST store (Upstash, or Vercel KV which is Upstash) is required there; an
// in-memory map is only allowed off Vercel (local runs and tests).
//
// Env: KV_REST_API_URL + KV_REST_API_TOKEN, or UPSTASH_REDIS_REST_URL +
// UPSTASH_REDIS_REST_TOKEN.

export class StoreUnavailable extends Error {}

const TIMEOUT_MS = 3000

function restStore(url, token) {
  const base = url.replace(/\/+$/, '')
  async function pipeline(commands) {
    let res
    try {
      res = await fetch(`${base}/pipeline`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(commands),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch {
      throw new StoreUnavailable('store unreachable')
    }
    if (!res.ok) throw new StoreUnavailable(`store returned ${res.status}`)
    const body = await res.json().catch(() => null)
    if (!Array.isArray(body) || body.some((r) => !r || 'error' in r)) throw new StoreUnavailable('store error')
    return body.map((r) => r.result)
  }
  return {
    kind: 'redis',
    /** Adds `by` to a counter that expires `ttlSec` after its first increment. */
    async incr(key, ttlSec, by = 1) {
      const [count] = await pipeline([
        ['INCRBY', key, String(by)],
        ['EXPIRE', key, String(ttlSec), 'NX'],
      ])
      return Number(count)
    },
    async get(key) {
      const [value] = await pipeline([['GET', key]])
      return value ?? null
    },
    async set(key, value, ttlSec) {
      await pipeline([['SET', key, String(value), 'EX', String(Math.max(1, Math.ceil(ttlSec)))]])
    },
  }
}

function memoryStore() {
  const data = new Map()
  const live = (key) => {
    const entry = data.get(key)
    if (entry && entry.expires <= Date.now()) data.delete(key)
    return data.get(key)
  }
  return {
    kind: 'memory',
    async incr(key, ttlSec, by = 1) {
      const entry = live(key) ?? { value: 0, expires: Date.now() + ttlSec * 1000 }
      entry.value += by
      data.set(key, entry)
      return entry.value
    },
    async get(key) {
      return live(key)?.value ?? null
    },
    async set(key, value, ttlSec) {
      data.set(key, { value: String(value), expires: Date.now() + ttlSec * 1000 })
    },
  }
}

let memory = null
let cached = null

/** The configured store, or null when none may be used (fail closed). */
export function getStore(env = process.env) {
  const url = env.KV_REST_API_URL ?? env.UPSTASH_REDIS_REST_URL
  const token = env.KV_REST_API_TOKEN ?? env.UPSTASH_REDIS_REST_TOKEN
  if (url && token) {
    if (!cached || cached.url !== url || cached.token !== token) cached = { url, token, store: restStore(url, token) }
    return cached.store
  }
  if (env.VERCEL) return null
  memory ??= memoryStore()
  return memory
}

/** Tests only: a fresh in-memory store. */
export function resetMemoryStore() {
  memory = null
}
