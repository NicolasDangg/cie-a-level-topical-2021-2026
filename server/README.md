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

## Rubrics (one per question)

Stored in `server/rubrics/{subject}/{questionId}.json`, bundled into the
owner function only. Format and rules: `server/rubrics/rubric.mjs`.

1. **Prepare drafts** with Luna from the trusted question and the official
   scheme text plus scheme images (spends OpenRouter credit):

   ```sh
   node server/tools/prepare-rubrics.mjs --subject 9702 \
     --topic 9702-topic-13-gravitational-fields --limit 20
   ```

   `--dry-run` prints the requests without sending anything. An approved
   rubric whose question, scheme and prompt version are unchanged is kept;
   otherwise a new draft (version + 1) replaces it and any approval is
   dropped.
2. **Review each draft** against the official scheme image, at a terminal:

   ```sh
   node server/tools/review-rubric.mjs --subject 9702 --list
   node server/tools/review-rubric.mjs --subject 9702 --id 9702-2021-on-41-q02
   ```

   Fix anything wrong by editing the JSON, then review again. Approval needs
   an interactive terminal and the question id typed in full; it stores
   hashes of the rubric and its sources. Any later edit to the rubric, the
   extracted question or the scheme text makes it unusable until reviewed
   again. `--revoke` withdraws an approval.
3. Only approved, current rubrics are used for live marking; a missing,
   draft, invalid or stale rubric makes the part `needs_review` with a
   structured error code, never a mark.

What reviewers should look at: the scheme text comes from PDF extraction
(powers and minus signs are often lost: `1024` for 10²⁴), so every numeric
value and tolerance needs checking against the image; `requires` and
`impliedBy` encode M/A dependencies and compensatory C marks; groups encode
"max N" lists; flags list everything Luna was unsure about.

Graph sketches and every other drawn answer are `manual` (self-marked
against the official scheme) whatever the draft says; level-marked parts keep
their levels and stay unmarked by AI until evaluated against owner labels.

## Marking

`POST /owner/api/mark` marks one question (`server/marking/mark.mjs`):

- Graph and drawing parts are `manual`: no provider call, ever.
- Parts without an approved, current rubric are `needs_review` with the
  rubric's error code. Level-marked parts stay `manual` until evaluated.
- A blank answer scores 0 without a provider call; an answer field that was
  never sent is `missing_answer`, not zero.
- Numeric points are compared in code (`numbers.mjs`).
- Each semantic mark point is one Jev noul question; all of a part's points
  go in one request, with the question context, earlier answers and the
  learner's answer as data. P(yes) ≥ award threshold is yes, ≤ deny threshold
  is no, anything between is unsure.
- Unsure points get one bounded Luna call per question; Luna must quote the
  learner's own words to award, or the point stays unsure.
- Code applies `impliedBy`, `requires`, groups and the part maximum
  (`rules.mjs`). If the unsure points could change the score, the part is
  `needs_review` with `score: null` and `confirmedScore` set.
- Provider failures, malformed output and spending limits make a part
  `error` with a code, never a zero. Results are validated before they are
  returned; an invalid result is a 502, not a quietly corrected grade.

`POST /owner/api/feedback` asks Luna for comments from the original answers
and the effective decisions after corrections; it echoes `markingRevision`.

Environment: `OPENROUTER_API_KEY` (server only), optional
`MARKING_JUDGE_MODEL` / `MARKING_REASONER_MODEL` (allowlisted),
`MARKING_AWARD_THRESHOLD` / `MARKING_DENY_THRESHOLD` (defaults 0.9 / 0.1, not
yet evaluated), `MARKING_DAILY_USD` (default 1.00) and `MARKING_HOURLY_CALLS`
(default 150). Spending limits use reported cost and are only as good as
OpenRouter's usage reports: also put a credit limit on the key itself.

### Before trusting it

1. `node server/tools/smoke-providers.mjs --spend` confirms both endpoints,
   their response shapes and the model versions that respond.
2. Write labels (`server/eval/labels/README.md`), then
   `node server/tools/evaluate-marking.mjs --labels <file> --out report.json`.
   It compares Jev-only, Luna-only and the hybrid, and picks thresholds on
   the tune split only.
3. Set the thresholds and `MARKING_THRESHOLDS_EVALUATED=1` from that report.

## Checks

```sh
npm --prefix web run check:owner-logic   # node:test, no network
npm --prefix web run build               # ends with the public audit
npm --prefix web run check:owner         # browser, against the built site
```
