// Fixed-window limits kept in the shared store, so they hold across every
// Vercel instance. Each rule is checked before the work it protects.

/**
 * Counts one hit against every rule; returns the first exceeded rule (with
 * seconds until its window resets) or null. Throws StoreUnavailable.
 */
export async function hit(store, rules, now = Date.now()) {
  for (const rule of rules) {
    const window = Math.floor(now / 1000 / rule.windowSec)
    const count = await store.incr(`rl:${rule.name}:${rule.key}:${window}`, rule.windowSec + 5, rule.cost ?? 1)
    if (count > rule.limit) return { rule: rule.name, retryAfter: Math.max(1, (window + 1) * rule.windowSec - Math.floor(now / 1000)) }
  }
  return null
}

// Login: a few tries per address, and a global ceiling so spreading attempts
// over many addresses doesn't help. A locked-out owner waits out the window.
export const loginRules = (ip) => [
  { name: 'login-ip', key: ip, limit: 8, windowSec: 15 * 60 },
  { name: 'login-all', key: 'all', limit: 40, windowSec: 60 * 60 },
]
