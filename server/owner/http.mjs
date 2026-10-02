// Response and request helpers for the owner function. Every response from it
// is private: nothing it returns may be cached by a browser, CDN or proxy.

export const PRIVATE_HEADERS = {
  'Cache-Control': 'private, no-store, max-age=0',
  Vary: 'Cookie',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'Cross-Origin-Resource-Policy': 'same-origin',
}

// Owner HTML has no inline scripts. Styles stay inline-capable for KaTeX and
// React style props.
export const HTML_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ')

export function respond(body, { status = 200, headers = {} } = {}) {
  return new Response(body, { status, headers: { ...PRIVATE_HEADERS, ...headers } })
}

export function json(data, { status = 200, headers = {} } = {}) {
  return respond(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers } })
}

/** A structured error: a stable code for code, a generic message for people. */
export const errorJson = (status, code, message, headers = {}) => json({ error: { code, message } }, { status, headers })

export const notFound = () => respond('Not found', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })

export const methodNotAllowed = (allow) =>
  respond('Method not allowed', { status: 405, headers: { Allow: allow.join(', '), 'Content-Type': 'text/plain; charset=utf-8' } })

export class BodyError extends Error {
  constructor(status, code) {
    super(code)
    this.status = status
    this.code = code
  }
}

/** Reads a JSON body of at most `maxBytes`, refusing anything that isn't JSON. */
export async function readJson(request, maxBytes) {
  const type = (request.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') throw new BodyError(415, 'unsupported_media_type')
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyError(413, 'payload_too_large')
  if (!request.body) throw new BodyError(400, 'invalid_json')
  const reader = request.body.getReader()
  const chunks = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new BodyError(413, 'payload_too_large')
    }
    chunks.push(value)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new BodyError(400, 'invalid_json')
  }
}

/** The origin the browser used to reach us (Vercel forwards host and protocol). */
export function requestOrigin(request) {
  const url = new URL(request.url)
  const host = request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? url.host
  const proto = (request.headers.get('x-forwarded-proto') ?? url.protocol.replace(':', '')).split(',')[0].trim()
  return `${proto}://${host.split(',')[0].trim()}`
}

/**
 * Cookie-authenticated mutations must come from our own pages: a matching
 * Origin header, and no cross-site Fetch Metadata. A missing Origin fails.
 */
export function sameOrigin(request) {
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin') return false
  const origin = request.headers.get('origin')
  return !!origin && origin === requestOrigin(request)
}

export function clientIp(request) {
  return (
    request.headers.get('x-real-ip') ??
    request.headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() ??
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ??
    'unknown'
  )
}

export function readCookie(request, name) {
  for (const part of (request.headers.get('cookie') ?? '').split(';')) {
    const eq = part.indexOf('=')
    if (eq > 0 && part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim()
  }
  return null
}
