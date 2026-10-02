// Owner boundary: login, sessions, private assets, CSRF, limits, headers.
//   node --test server/test/
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { before, beforeEach, describe, it } from 'node:test'
import { COOKIE, issueSession, makeVerifier, ownerConfig } from '../owner/auth.mjs'
import { handleOwner } from '../owner/handler.mjs'
import { resetMemoryStore } from '../owner/store.mjs'

const ORIGIN = 'http://localhost:4174'
const KEY = 'test-owner-key-0123456789abcdefghijklmnopqrstuvwxyz'
let env
let privateDir
let providerCalls = 0
const api = {
  'POST mark': async () => {
    providerCalls++
    return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } })
  },
}

before(async () => {
  env = {
    OWNER_KEY_VERIFIER: await makeVerifier(KEY, { N: 2 ** 14 }),
    OWNER_SESSION_SECRET: 'x'.repeat(48),
    OWNER_SESSION_VERSION: '3',
  }
  privateDir = mkdtempSync(path.join(tmpdir(), 'owner-private-'))
  for (const [file, body] of [
    ['login/index.html', '<!doctype html><title>Sign in</title>LOGIN_PAGE'],
    ['login/login-assets/login-abc.js', 'console.log("login")'],
    ['app/index.html', '<!doctype html><title>x</title>OWNER_APP'],
    ['app/assets/app-abc.js', 'OWNER_SECRET_CODE'],
    ['app/assets/app-abc.js.map', '{"map":1}'],
  ]) {
    mkdirSync(path.dirname(path.join(privateDir, file)), { recursive: true })
    writeFileSync(path.join(privateDir, file), body)
  }
})
beforeEach(() => {
  resetMemoryStore()
  providerCalls = 0
})

const call = (url, { method = 'GET', headers = {}, body, environment = env } = {}) =>
  handleOwner(new Request(`${ORIGIN}${url}`, { method, headers, body }), { env: environment, api, privateDir })

const post = (url, body, headers = {}, environment = env) =>
  call(url, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers }, environment })

async function login(key = KEY, headers = {}) {
  const res = await post('/owner/api/login', { key }, headers)
  const cookie = res.headers.getSetCookie()[0]?.split(';')[0] ?? null
  return { res, cookie }
}

describe('login', () => {
  it('accepts the right key and sets a strict, HttpOnly, /owner cookie', async () => {
    const { res, cookie } = await login()
    assert.equal(res.status, 200)
    const set = res.headers.getSetCookie()[0]
    assert.match(set, /HttpOnly/)
    assert.match(set, /SameSite=Strict/)
    assert.match(set, /Path=\/owner(;|$)/)
    assert.match(set, /Max-Age=28800/)
    assert.doesNotMatch(set, /Secure/, 'plain http locally')
    assert.ok(cookie.startsWith(`${COOKIE}=`))
  })

  it('sets Secure on https and on Vercel', async () => {
    const res = await handleOwner(
      new Request('https://topicalpaper.me/owner/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: 'https://topicalpaper.me' },
        body: JSON.stringify({ key: KEY }),
      }),
      { env, privateDir },
    )
    assert.match(res.headers.getSetCookie()[0], /Secure/)
  })

  it('refuses a wrong, empty, missing or oversized key with one generic message', async () => {
    for (const body of [{ key: 'wrong' }, { key: '' }, {}, { key: 'x'.repeat(600) }, { key: 42 }, null]) {
      const res = await post('/owner/api/login', body)
      assert.equal(res.status, 401, JSON.stringify(body))
      assert.equal(res.headers.getSetCookie().length, 0)
      assert.equal((await res.json()).error.code, 'invalid_key')
    }
  })

  it('fails closed without configuration', async () => {
    for (const environment of [{}, { ...env, OWNER_SESSION_SECRET: 'short' }, { ...env, OWNER_KEY_VERIFIER: 'plain-text-key' }]) {
      const res = await post('/owner/api/login', { key: KEY }, {}, environment)
      assert.equal(res.status, 503)
      assert.equal(res.headers.getSetCookie().length, 0)
    }
  })

  it('fails closed on Vercel without a shared store', async () => {
    const res = await post('/owner/api/login', { key: KEY }, {}, { ...env, VERCEL: '1' })
    assert.equal(res.status, 503)
  })

  it('rejects cross-site and origin-less posts', async () => {
    assert.equal((await post('/owner/api/login', { key: KEY }, { Origin: 'https://evil.example' })).status, 403)
    assert.equal((await post('/owner/api/login', { key: KEY }, { 'Sec-Fetch-Site': 'cross-site' })).status, 403)
    const noOrigin = await call('/owner/api/login', { method: 'POST', body: JSON.stringify({ key: KEY }), headers: { 'Content-Type': 'application/json' } })
    assert.equal(noOrigin.status, 403)
  })

  it('accepts only JSON POSTs of bounded size', async () => {
    assert.equal((await call('/owner/api/login')).status, 405)
    const form = await call('/owner/api/login', { method: 'POST', body: `key=${KEY}`, headers: { 'Content-Type': 'application/x-www-form-urlencoded', Origin: ORIGIN } })
    assert.equal(form.status, 415)
    assert.equal((await post('/owner/api/login', { key: KEY, pad: 'x'.repeat(5000) })).status, 413)
  })

  it('rate-limits attempts per address before checking the key', async () => {
    const headers = { 'X-Real-IP': '203.0.113.9' }
    for (let i = 0; i < 8; i++) assert.equal((await login('wrong', headers)).res.status, 401)
    const { res } = await login(KEY, headers)
    assert.equal(res.status, 429, 'even the right key waits out the window')
    assert.ok(Number(res.headers.get('retry-after')) > 0)
    assert.equal((await login(KEY, { 'X-Real-IP': '203.0.113.10' })).res.status, 200, 'other addresses unaffected')
  })
})

describe('sessions', () => {
  it('a valid session gets the app; nothing else does', async () => {
    const { cookie } = await login()
    assert.match(await (await call('/owner/', { headers: { Cookie: cookie } })).text(), /OWNER_APP/)
    assert.match(await (await call('/owner/practice/set', { headers: { Cookie: cookie } })).text(), /OWNER_APP/)
    for (const headers of [{}, { Cookie: `${COOKIE}=forged.value` }, { Cookie: 'tp_owner_flag=1; owner=true' }]) {
      const text = await (await call('/owner/', { headers })).text()
      assert.match(text, /LOGIN_PAGE/)
      assert.doesNotMatch(text, /OWNER_APP/)
    }
  })

  it('rejects tampered, expired, wrong-version and wrong-secret tokens', async () => {
    const config = ownerConfig(env)
    const { token } = issueSession(config)
    const [payload, sig] = token.split('.')
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString())
    const forge = (c) => `${Buffer.from(JSON.stringify(c)).toString('base64url')}.${sig}`
    const expired = issueSession(config, Date.now() - 9 * 3600_000).token
    const otherVersion = issueSession(ownerConfig({ ...env, OWNER_SESSION_VERSION: '2' })).token
    const otherSecret = issueSession(ownerConfig({ ...env, OWNER_SESSION_SECRET: 'y'.repeat(48) })).token
    for (const bad of [forge({ ...claims, exp: claims.exp + 3600_000 }), expired, otherVersion, otherSecret, `${payload}.`, 'garbage']) {
      const res = await call('/owner/api/session', { headers: { Cookie: `${COOKIE}=${bad}` } })
      assert.equal(res.status, 401, bad)
    }
    assert.equal((await call('/owner/api/session', { headers: { Cookie: `${COOKIE}=${token}` } })).status, 200)
  })

  it('changing OWNER_SESSION_VERSION ends every session', async () => {
    const { cookie } = await login()
    const res = await handleOwner(new Request(`${ORIGIN}/owner/api/session`, { headers: { Cookie: cookie } }), {
      env: { ...env, OWNER_SESSION_VERSION: '4' },
      privateDir,
    })
    assert.equal(res.status, 401)
  })

  it('logout clears the cookie and revokes copies of it', async () => {
    const { cookie } = await login()
    const out = await post('/owner/api/logout', {}, { Cookie: cookie })
    assert.equal(out.status, 200)
    assert.equal((await out.json()).revoked, true)
    assert.match(out.headers.getSetCookie()[0], /Max-Age=0/)
    assert.equal((await call('/owner/api/session', { headers: { Cookie: cookie } })).status, 401, 'copied cookie no longer works')
    assert.match(await (await call('/owner/', { headers: { Cookie: cookie } })).text(), /LOGIN_PAGE/)
  })
})

describe('private assets and APIs', () => {
  it('serves app assets only to the owner, never source maps', async () => {
    const { cookie } = await login()
    assert.equal((await call('/owner/assets/app-abc.js')).status, 404)
    assert.equal((await call('/owner/assets/app-abc.js', { headers: { Cookie: `${COOKIE}=forged` } })).status, 404)
    const ok = await call('/owner/assets/app-abc.js', { headers: { Cookie: cookie } })
    assert.equal(ok.status, 200)
    assert.equal(await ok.text(), 'OWNER_SECRET_CODE')
    assert.equal((await call('/owner/assets/app-abc.js.map', { headers: { Cookie: cookie } })).status, 404)
    assert.equal((await call('/owner/assets/..%2Fapp%2Findex.html', { headers: { Cookie: cookie } })).status, 404)
    assert.equal((await call('/owner/rubrics/9702.json', { headers: { Cookie: cookie } })).status, 404)
  })

  it('serves the key box assets to anyone', async () => {
    assert.equal((await call('/owner/login-assets/login-abc.js')).status, 200)
  })

  it('also guards the raw function URL', async () => {
    assert.equal((await call('/api/owner?route=assets/app-abc.js')).status, 404)
    assert.match(await (await call('/api/owner?route=')).text(), /LOGIN_PAGE/)
  })

  it('refuses marking without a session and never reaches the provider', async () => {
    const res = await post('/owner/api/mark', { questionId: 'x' })
    assert.equal(res.status, 401)
    assert.equal((await post('/owner/api/mark', {}, { Cookie: `${COOKIE}=forged` })).status, 401)
    assert.equal(providerCalls, 0)
  })

  it('requires same-origin for signed-in mutations', async () => {
    const { cookie } = await login()
    assert.equal((await post('/owner/api/mark', {}, { Cookie: cookie, Origin: 'https://evil.example' })).status, 403)
    assert.equal(providerCalls, 0)
    assert.equal((await post('/owner/api/mark', {}, { Cookie: cookie })).status, 200)
    assert.equal(providerCalls, 1)
    assert.equal((await call('/owner/api/mark', { headers: { Cookie: cookie } })).status, 405)
  })

  it('marks every response private and uncacheable', async () => {
    const { cookie } = await login()
    for (const res of [
      await call('/owner/'),
      await call('/owner/', { headers: { Cookie: cookie } }),
      await call('/owner/assets/app-abc.js', { headers: { Cookie: cookie } }),
      await call('/owner/login-assets/login-abc.js'),
      await call('/owner/api/session'),
      await call('/owner/api/session', { headers: { Cookie: cookie } }),
      await post('/owner/api/login', { key: 'wrong' }),
    ]) {
      assert.match(res.headers.get('cache-control'), /private, no-store/)
      assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow')
    }
    assert.match((await call('/owner/')).headers.get('content-security-policy'), /script-src 'self'/)
  })
})
