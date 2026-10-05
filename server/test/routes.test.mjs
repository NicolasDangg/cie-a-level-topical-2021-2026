// Marking routes behind the owner session: limits, duplicates, feedback.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { before, beforeEach, describe, it } from 'node:test'
import { FEEDBACK_SCHEMA, REQUEST_SCHEMA } from '../contract/marking.mjs'
import { makeVerifier } from '../owner/auth.mjs'
import { handleOwner } from '../owner/handler.mjs'
import { resetMemoryStore } from '../owner/store.mjs'
import { makeMarkingRoutes } from '../marking/routes.mjs'
import { approveForTest, fixture, FIXTURE_ID } from './helpers.mjs'
import { mockOpenRouter } from './mock-provider.mjs'

const ORIGIN = 'http://localhost:4174'
const KEY = 'route-test-key-0123456789abcdefghijklmnop'
let env
let rubricsDir

before(async () => {
  env = {
    OWNER_KEY_VERIFIER: await makeVerifier(KEY, { N: 2 ** 14 }),
    OWNER_SESSION_SECRET: 'z'.repeat(48),
    OPENROUTER_API_KEY: 'test-key',
    OPENROUTER_ORIGIN: 'https://mock.invalid',
  }
  const { question, scheme, rubric } = await fixture()
  rubricsDir = mkdtempSync(path.join(tmpdir(), 'rubrics-'))
  mkdirSync(path.join(rubricsDir, '9702'))
  writeFileSync(path.join(rubricsDir, '9702', `${FIXTURE_ID}.json`), JSON.stringify(approveForTest(rubric, question, scheme)))
})
beforeEach(() => resetMemoryStore())

function client(mock, environment = env) {
  const api = makeMarkingRoutes({ fetchImpl: mock.fetchImpl, rubricsDir })
  const call = (url, { method = 'GET', body, cookie } = {}) =>
    handleOwner(
      new Request(`${ORIGIN}${url}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...(cookie ? { Cookie: cookie } : {}) },
      }),
      { env: environment, api },
    )
  return {
    call,
    async login() {
      const res = await call('/owner/api/login', { method: 'POST', body: { key: KEY } })
      return res.headers.getSetCookie()[0].split(';')[0]
    },
  }
}

const markBody = (extra = {}) => ({
  schema: REQUEST_SCHEMA,
  attemptId: crypto.randomUUID(),
  answerRevision: 1,
  markingRunId: crypto.randomUUID(),
  subject: '9702',
  questionId: FIXTURE_ID,
  parts: ['a'],
  answers: { a: { text: 'Work done per unit mass moving a mass from infinity to the point.' } },
  ...extra,
})

describe('mark route', () => {
  it('needs a session and returns a validated result', async () => {
    const mock = mockOpenRouter()
    const c = client(mock)
    assert.equal((await c.call('/owner/api/mark', { method: 'POST', body: markBody() })).status, 401)
    assert.equal(mock.log.length, 0)
    const cookie = await c.login()
    const res = await c.call('/owner/api/mark', { method: 'POST', body: markBody(), cookie })
    assert.equal(res.status, 200)
    const result = await res.json()
    assert.equal(result.schema, 'topicalpaper-marking/v1')
    assert.equal(result.parts[0].score, 2)
    assert.match(res.headers.get('cache-control'), /no-store/)
  })

  it('refuses requests that try to supply criteria or a model', async () => {
    const c = client(mockOpenRouter())
    const cookie = await c.login()
    const res = await c.call('/owner/api/mark', { method: 'POST', body: { ...markBody(), model: 'openai/other', criteria: [] }, cookie })
    assert.equal(res.status, 400)
  })

  it('bounds duplicate requests for the same run and answer revision', async () => {
    const mock = mockOpenRouter()
    const c = client(mock)
    const cookie = await c.login()
    const body = markBody()
    const statuses = []
    for (let i = 0; i < 5; i++) statuses.push((await c.call('/owner/api/mark', { method: 'POST', body, cookie })).status)
    assert.deepEqual(statuses, [200, 200, 200, 429, 429])
    assert.equal(mock.counts.jev, 3, 'refused duplicates spend nothing')
  })

  it('stops spending at the daily limit, as an error and not a zero', async () => {
    const mock = mockOpenRouter({ cost: 0.6 })
    const c = client(mock, { ...env, MARKING_DAILY_USD: '1' })
    const cookie = await c.login()
    const first = await (await c.call('/owner/api/mark', { method: 'POST', body: markBody(), cookie })).json()
    assert.equal(first.parts[0].status, 'marked')
    const second = await (await c.call('/owner/api/mark', { method: 'POST', body: markBody(), cookie })).json()
    assert.equal(second.parts[0].status, 'marked', '0.6 spent so far')
    const third = await (await c.call('/owner/api/mark', { method: 'POST', body: markBody(), cookie })).json()
    assert.deepEqual([third.parts[0].status, third.parts[0].score, third.parts[0].error.code], ['error', null, 'limit_reached'])
    const usage = await (await c.call('/owner/api/usage', { cookie })).json()
    assert.equal(usage.spentUsd, 1.2)
  })
})

describe('feedback route', () => {
  const feedbackBody = (extra = {}) => ({
    schema: FEEDBACK_SCHEMA,
    attemptId: crypto.randomUUID(),
    answerRevision: 1,
    markingRevision: 3,
    subject: '9702',
    questionId: FIXTURE_ID,
    answers: { a: { text: 'Work done per unit mass.' } },
    parts: [{ partId: 'a', score: 2, overridden: true, points: [{ id: 'a-p1', awarded: 1, decision: 'counted' }, { id: 'a-p2', awarded: 0, decision: 'missed' }] }],
    ...extra,
  })

  it('echoes the marking revision it was written for', async () => {
    const c = client(mockOpenRouter())
    const cookie = await c.login()
    const res = await c.call('/owner/api/feedback', { method: 'POST', body: feedbackBody(), cookie })
    assert.equal(res.status, 200)
    const fb = await res.json()
    assert.equal(fb.markingRevision, 3)
    assert.equal(fb.parts[0].partId, 'a')
    assert.match(fb.parts[0].comment, /set by the marker/)
  })

  it('drops quotations that are not in the answer', async () => {
    const mock = mockOpenRouter({
      lunaOutput: () => ({ parts: [{ partId: 'a', comment: 'c', nextTime: 'n', points: [{ id: 'a-p1', comment: 'ok', evidence: 'per unit mass' }, { id: 'a-p2', comment: 'x', evidence: 'from infinity' }] }] }),
    })
    const c = client(mock)
    const cookie = await c.login()
    const fb = await (await c.call('/owner/api/feedback', { method: 'POST', body: feedbackBody(), cookie })).json()
    assert.deepEqual(fb.parts[0].points.map((p) => p.evidence), ['per unit mass', null])
  })

  it('rejects unknown points and provider failures visibly', async () => {
    const c = client(mockOpenRouter())
    const cookie = await c.login()
    const bad = feedbackBody({ parts: [{ partId: 'a', score: 1, overridden: false, points: [{ id: 'a-p7', awarded: 1, decision: 'counted' }] }] })
    assert.equal((await c.call('/owner/api/feedback', { method: 'POST', body: bad, cookie })).status, 400)
    const failing = client(mockOpenRouter({ fail: () => 500 }))
    const cookie2 = await failing.login()
    const res = await failing.call('/owner/api/feedback', { method: 'POST', body: feedbackBody(), cookie: cookie2 })
    assert.equal(res.status, 502)
    assert.equal((await res.json()).error.code, 'provider_unavailable')
  })
})
