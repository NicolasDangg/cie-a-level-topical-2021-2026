// Owner authentication: one owner, one long random login key.
//
// The server never stores the key, only a scrypt verifier of it
// (OWNER_KEY_VERIFIER, made by server/tools/owner-secrets.mjs). A correct key
// gets a signed session cookie (HMAC-SHA256 with OWNER_SESSION_SECRET) that is
// HttpOnly, SameSite=Strict, scoped to /owner and expires after SESSION_HOURS.
//
// Revocation: logout clears the cookie and records the session id as revoked
// in the shared store until it would have expired, so a copied cookie stops
// working too. For an emergency, change OWNER_SESSION_VERSION (or rotate
// OWNER_SESSION_SECRET): every existing session fails at once.
//
// Missing or malformed configuration fails closed: nobody can log in.
import { createHmac, randomBytes, randomUUID, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { readCookie } from './http.mjs'

const scrypt = promisify(scryptCb)

export const COOKIE = 'tp_owner'
export const COOKIE_PATH = '/owner'
export const SESSION_HOURS = 8
const SIGNING_CONTEXT = 'topicalpaper-owner-session/v1'
const MAX_KEY_LENGTH = 512

/** `scrypt$N$r$p$salt$hash` (salt and hash base64url). */
export function parseVerifier(text) {
  const parts = (text ?? '').trim().split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return null
  const [N, r, p] = parts.slice(1, 4).map(Number)
  const salt = Buffer.from(parts[4], 'base64url')
  const hash = Buffer.from(parts[5], 'base64url')
  if (![N, r, p].every(Number.isInteger) || N < 2 ** 14 || (N & (N - 1)) !== 0 || r < 8 || p < 1) return null
  if (salt.length < 16 || hash.length < 32) return null
  return { N, r, p, salt, hash }
}

export async function makeVerifier(key, { N = 2 ** 15, r = 8, p = 1 } = {}) {
  const salt = randomBytes(16)
  const hash = await scrypt(key, salt, 32, { N, r, p, maxmem: 256 * N * r })
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

/** The owner configuration, or null when any part is missing or invalid. */
export function ownerConfig(env = process.env) {
  const verifier = parseVerifier(env.OWNER_KEY_VERIFIER)
  const secret = env.OWNER_SESSION_SECRET ?? ''
  if (!verifier || Buffer.byteLength(secret) < 32) return null
  const version = (env.OWNER_SESSION_VERSION ?? '1').trim() || '1'
  return { verifier, secret, version }
}

export async function verifyKey(config, key) {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) return false
  const { N, r, p, salt, hash } = config.verifier
  const candidate = await scrypt(key, salt, hash.length, { N, r, p, maxmem: 256 * N * r })
  return timingSafeEqual(candidate, hash)
}

const sign = (secret, payload) => createHmac('sha256', secret).update(`${SIGNING_CONTEXT}.${payload}`).digest()

export function issueSession(config, now = Date.now()) {
  const session = { sub: 'owner', sid: randomUUID(), ver: config.version, iat: now, exp: now + SESSION_HOURS * 3600_000 }
  const payload = Buffer.from(JSON.stringify(session)).toString('base64url')
  return { session, token: `${payload}.${sign(config.secret, payload).toString('base64url')}` }
}

/** The session a token carries, or null: bad signature, wrong version, expired or malformed. */
export function readSession(config, token, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 2048) return null
  const dot = token.indexOf('.')
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return null
  const payload = token.slice(0, dot)
  const given = Buffer.from(token.slice(dot + 1), 'base64url')
  const expected = sign(config.secret, payload)
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
  let session
  try {
    session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!session || session.sub !== 'owner' || session.ver !== config.version) return null
  if (typeof session.sid !== 'string' || !Number.isFinite(session.exp) || !Number.isFinite(session.iat)) return null
  if (session.exp <= now || session.iat > now + 60_000) return null
  return session
}

const revokedKey = (sid) => `owner:revoked:${sid}`

/** The request's valid, unrevoked owner session, or null. Throws StoreUnavailable. */
export async function authenticate(request, config, store, now = Date.now()) {
  if (!config || !store) return null
  const session = readSession(config, readCookie(request, COOKIE), now)
  if (!session) return null
  if (await store.get(revokedKey(session.sid))) return null
  return session
}

export async function revoke(store, session, now = Date.now()) {
  await store.set(revokedKey(session.sid), '1', Math.max(1, (session.exp - now) / 1000))
}

export function sessionCookie(token, session, secure, now = Date.now()) {
  const maxAge = Math.max(0, Math.floor((session.exp - now) / 1000))
  return [
    `${COOKIE}=${token}`,
    `Path=${COOKIE_PATH}`,
    `Max-Age=${maxAge}`,
    `Expires=${new Date(session.exp).toUTCString()}`,
    'HttpOnly',
    'SameSite=Strict',
    ...(secure ? ['Secure'] : []),
  ].join('; ')
}

export const clearedCookie = (secure) =>
  [`${COOKIE}=`, `Path=${COOKIE_PATH}`, 'Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT', 'HttpOnly', 'SameSite=Strict', ...(secure ? ['Secure'] : [])].join('; ')
