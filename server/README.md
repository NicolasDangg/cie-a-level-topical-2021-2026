# Owner-only server

Private code for the owner's AI marking. Nothing in `server/`, `api/` or
`web/private/` is published: `web/scripts/assemble-site.mjs` publishes an
allowlist, and `web/scripts/check-public.mjs` fails the build if private
material reaches `web/site/`.

## How a request is served

- `vercel.json` rewrites `/owner` and `/owner/*` to the function
  `api/owner.mjs`, which calls `server/owner/handler.mjs`.
- Without a valid session, page URLs return the neutral key box
  (`web/private/login`). Owner app assets (`/owner/assets/*`) return 404 and
  owner APIs return 401 before any provider is contacted.
- With a session, page URLs return the owner app (`web/private/app`).
- Every response is `Cache-Control: private, no-store`; HTML carries a CSP
  with no inline scripts.

## Setup

1. `node server/tools/owner-secrets.mjs` on your own machine. It prints the
   login key once, `OWNER_KEY_VERIFIER` and `OWNER_SESSION_SECRET`.
2. Store the key in a password manager. The server only has its verifier.
3. In the Vercel project, add `OWNER_KEY_VERIFIER`, `OWNER_SESSION_SECRET`
   and `OWNER_SESSION_VERSION=1` as environment variables (Production; add
   them to Preview only if previews should accept the key).
4. Add a Redis REST store (Vercel Marketplace: Upstash for Redis). It sets
   `KV_REST_API_URL` and `KV_REST_API_TOKEN`. Without it, owner login and
   marking fail closed on Vercel: rate limits, spending limits and logout
   revocation must be shared by every instance.
5. Open `https://<your domain>/owner` and bookmark it. Nothing links to it.

## Sessions

- A session lasts 8 hours (`SESSION_HOURS` in `server/owner/auth.mjs`). The
  cookie is `HttpOnly`, `SameSite=Strict`, `Path=/owner`, and `Secure` on
  Vercel and https.
- Sign out clears the cookie and records the session as revoked in the store
  until it would have expired, so copies of the cookie stop working too. If
  the store is down at that moment, the response says `revoked: false` and
  only the cookie is cleared.
- Emergency: change `OWNER_SESSION_VERSION` (or rotate
  `OWNER_SESSION_SECRET`) and redeploy. Every existing session fails.
- Changing the key: `node server/tools/owner-secrets.mjs --verifier-only`.

## Limits

- Login: 8 tries per address per 15 minutes, 40 per hour in total, counted in
  the shared store before the key is checked. The key itself is 256 random
  bits, so the limit protects cost and availability more than secrecy.
- Cookie-authenticated POSTs need a same-origin `Origin` header, JSON bodies
  and a size cap.

## Checks

```sh
npm --prefix web run check:owner-logic   # node:test, no network
npm --prefix web run build               # ends with the public audit
npm --prefix web run check:owner         # browser, against the built site
```
