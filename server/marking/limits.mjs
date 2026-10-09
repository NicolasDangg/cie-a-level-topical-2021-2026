// Server-side spending limits for marking, kept in the shared store so every
// instance counts the same calls. Browser counters are not enforcement.
//
//   MARKING_DAILY_USD      provider cost per UTC day, from reported usage (default 1.00)
//   MARKING_HOURLY_CALLS   provider requests per hour, retries included (default 150)
//   20 marking/feedback requests a minute; the same run/question/answer
//   revision at most 3 times in 10 minutes (double clicks, retries).
//
// Cost is only known when OpenRouter reports it; calls without a reported
// cost count toward the hourly call limit but not the daily dollar limit.
// Set a credit limit on the OpenRouter key as well: it is the only hard cap.
import { hit } from '../owner/ratelimit.mjs'

export function limitConfig(env = process.env) {
  const num = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : d)
  return { dailyMicroUsd: Math.round(num(env.MARKING_DAILY_USD, 1) * 1e6), hourlyCalls: Math.floor(num(env.MARKING_HOURLY_CALLS, 150)) }
}

const day = (now) => new Date(now).toISOString().slice(0, 10)
const hour = (now) => new Date(now).toISOString().slice(0, 13)

/** null when the request may spend, else { code, retryAfter }. Throws StoreUnavailable. */
export async function checkBudget(store, env, { duplicateKey = null, now = Date.now() } = {}) {
  const limited = await hit(store, [{ name: 'mark-requests', key: 'owner', limit: 20, windowSec: 60 }], now)
  if (limited) return { code: 'rate_limited', retryAfter: limited.retryAfter }
  if (duplicateKey && (await store.incr(`mark-dup:${duplicateKey}`, 600)) > 3) return { code: 'duplicate', retryAfter: 600 }
  const cfg = limitConfig(env)
  const calls = Number((await store.get(`mark-calls:${hour(now)}`)) ?? 0)
  if (calls >= cfg.hourlyCalls) return { code: 'limit_reached', retryAfter: 3600 - (Math.floor(now / 1000) % 3600) }
  const spent = Number((await store.get(`mark-spend:${day(now)}`)) ?? 0)
  if (spent >= cfg.dailyMicroUsd) return { code: 'limit_reached', retryAfter: 86400 - (Math.floor(now / 1000) % 86400) }
  return null
}

export async function recordUsage(store, calls, now = Date.now()) {
  if (!calls.length) return
  await store.incr(`mark-calls:${hour(now)}`, 3700, calls.length)
  const micro = Math.round(calls.reduce((s, c) => s + (typeof c.usage?.cost === 'number' ? c.usage.cost : 0), 0) * 1e6)
  if (micro > 0) await store.incr(`mark-spend:${day(now)}`, 90000, micro)
}

export async function usageToday(store, now = Date.now()) {
  return {
    day: day(now),
    spentUsd: Number((await store.get(`mark-spend:${day(now)}`)) ?? 0) / 1e6,
    callsThisHour: Number((await store.get(`mark-calls:${hour(now)}`)) ?? 0),
  }
}
