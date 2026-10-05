// The owner function: everything under /owner goes through here.
//
//   GET  /owner, /owner/<page>        owner app when signed in, else the key box
//   GET  /owner/login-assets/<file>   the key box's own JS and CSS (no owner code)
//   GET  /owner/assets/<file>         owner app JS and CSS: signed-in only
//   POST /owner/api/login             { key } -> session cookie
//   POST /owner/api/logout            clears the cookie, revokes the session
//   GET  /owner/api/session           { expiresAt } when signed in
//   *    /owner/api/<other>           marking routes (server/marking), signed-in only
//
// Unauthenticated requests for private assets get the same 404 as a missing
// file, and private API calls get 401 before any provider is touched.
import { PRIVATE_DIR, readAsset, readPage } from './assets.mjs'
import { authenticate, clearedCookie, issueSession, ownerConfig, readSession, revoke, sessionCookie, verifyKey, COOKIE } from './auth.mjs'
import { BodyError, HTML_CSP, errorJson, json, methodNotAllowed, notFound, readCookie, readJson, respond, sameOrigin, clientIp } from './http.mjs'
import { hit, loginRules } from './ratelimit.mjs'
import { StoreUnavailable, getStore } from './store.mjs'

const LOGIN_BODY_MAX = 2 * 1024

const unavailable = () => errorJson(503, 'unavailable', 'This service is unavailable right now.')
const unauthenticated = () => errorJson(401, 'unauthenticated', 'Sign in again to continue.')

/** The /owner path a request is for. Vercel's rewrite also passes it as ?route=. */
function ownerPath(url) {
  if (url.pathname === '/owner' || url.pathname.startsWith('/owner/')) return url.pathname
  const route = url.searchParams.get('route')
  return route === null ? null : `/owner/${route.replace(/^\/+/, '')}`
}

const isSecure = (request, env) => !!env.VERCEL || new URL(request.url).protocol === 'https:'

function page(html) {
  return respond(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': HTML_CSP } })
}

async function asset(build, dir, name, root) {
  const found = await readAsset(build, dir, name, root)
  return found ? respond(found.body, { headers: { 'Content-Type': found.type } }) : notFound()
}

/**
 * @param {Request} request
 * @param {{ env?: NodeJS.ProcessEnv, api?: Record<string, (ctx: object) => Promise<Response>>, privateDir?: string }} [options]
 *   `api` maps "METHOD name" (e.g. "POST mark") to signed-in route handlers;
 *   `privateDir` replaces web/private (tests).
 */
export async function handleOwner(request, { env = process.env, api = {}, privateDir = PRIVATE_DIR } = {}) {
  const url = new URL(request.url)
  const route = ownerPath(url)
  if (route === null) return notFound()
  const config = ownerConfig(env)
  const store = getStore(env)
  const secure = isSecure(request, env)
  const method = request.method.toUpperCase()

  try {
    const loginAsset = /^\/owner\/login-assets\/([^/]+)$/.exec(route)
    if (loginAsset) return method === 'GET' || method === 'HEAD' ? await asset('login', 'login-assets', loginAsset[1], privateDir) : methodNotAllowed(['GET'])

    if (route === '/owner/api/login') {
      if (method !== 'POST') return methodNotAllowed(['POST'])
      if (!sameOrigin(request)) return errorJson(403, 'forbidden', 'This request was refused.')
      if (!config || !store) return unavailable()
      const limited = await hit(store, loginRules(clientIp(request)))
      if (limited) return errorJson(429, 'rate_limited', 'Too many attempts. Try again later.', { 'Retry-After': String(limited.retryAfter) })
      const body = await readJson(request, LOGIN_BODY_MAX)
      if (!(await verifyKey(config, body?.key))) return errorJson(401, 'invalid_key', "That key didn't work.")
      const { session, token } = issueSession(config)
      return json({ expiresAt: session.exp }, { headers: { 'Set-Cookie': sessionCookie(token, session, secure, session.iat) } })
    }

    if (route === '/owner/api/logout') {
      if (method !== 'POST') return methodNotAllowed(['POST'])
      if (!sameOrigin(request)) return errorJson(403, 'forbidden', 'This request was refused.')
      // Revoke even an otherwise-valid copied cookie; an invalid one needs nothing.
      // The cookie is cleared even when the store is down; `revoked` says whether
      // copies of it stopped working too.
      const session = config ? readSession(config, readCookie(request, COOKIE)) : null
      let revoked = !session
      if (session && store) revoked = await revoke(store, session).then(() => true, () => false)
      return json({ ok: true, revoked }, { headers: { 'Set-Cookie': clearedCookie(secure) } })
    }

    const session = await authenticate(request, config, store)

    if (route.startsWith('/owner/api/')) {
      if (!config || !store) return unavailable()
      if (!session) return unauthenticated()
      const name = route.slice('/owner/api/'.length)
      if (name === 'session') return method === 'GET' ? json({ expiresAt: session.exp }) : methodNotAllowed(['GET'])
      const handler = api[`${method} ${name}`]
      if (!handler) {
        const allowed = Object.keys(api).filter((k) => k.endsWith(` ${name}`)).map((k) => k.split(' ')[0])
        return allowed.length ? methodNotAllowed(allowed) : notFound()
      }
      if (method !== 'GET' && !sameOrigin(request)) return errorJson(403, 'forbidden', 'This request was refused.')
      return await handler({ request, session, store, env, url })
    }

    const appAsset = /^\/owner\/assets\/([^/]+)$/.exec(route)
    if (appAsset) {
      if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(['GET'])
      return session ? await asset('app', 'assets', appAsset[1], privateDir) : notFound()
    }

    // Any other GET is a page: the app for the owner, the key box for everyone else.
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(['GET'])
    if (/\.[a-z0-9]+$/i.test(route)) return notFound()
    const html = await readPage(session ? 'app' : 'login', privateDir)
    return html ? page(html) : unavailable()
  } catch (err) {
    if (err instanceof BodyError) return errorJson(err.status, err.code, 'This request was refused.')
    if (err instanceof StoreUnavailable) return unavailable()
    console.error('owner: unexpected error', err instanceof Error ? err.name : typeof err)
    return errorJson(500, 'internal', 'Something went wrong.')
  }
}
