// OpenRouter, server side only, with the one OPENROUTER_API_KEY:
//   Luna (chat completions, strict JSON schema output) for rubric preparation,
//   escalation and feedback;
//   Jev (the alpha Decisions API) for narrow yes/no judgments.
//
// Wire format of the Decisions API, as documented by OpenRouter/TypeSafe and
// observed in third-party harnesses (not yet confirmed live from this repo):
//   POST {origin}/api/alpha/decisions
//   { model, state, questions: { key: { type: 'noul', instructions, criteria: { true, false } } } }
//   -> { answers: { key: { type: 'noul', noul: <P(yes)> } }, usage: { input_tokens, output_tokens, cost }, model? }
// readNoulAnswers() checks every answer, so a different shape fails visibly.
//
// Models come from an allowlist; the browser never names one.

export const MODELS = {
  // The dated snapshot (seen responding on 2026-10-02) pins the judge; the
  // undated alias may move to a newer snapshot without notice.
  judge: ['typesafe/jev-1.13', 'typesafe/jev-1.13-20260917'],
  reasoner: ['openai/gpt-6-luna'],
}

export class ProviderError extends Error {
  /** @param {'not_configured'|'auth'|'credits'|'model_unavailable'|'rate_limited'|'timeout'|'invalid_response'|'unavailable'|'bad_request'} code */
  constructor(code, status = null, retryAfter = null) {
    super(code)
    this.code = code
    this.status = status
    this.retryAfter = retryAfter
  }
}

/** Provider settings from the environment, or null when marking isn't configured. */
export function providerConfig(env = process.env) {
  const key = env.OPENROUTER_API_KEY?.trim()
  if (!key) return null
  const judge = env.MARKING_JUDGE_MODEL?.trim() || MODELS.judge[0]
  const reasoner = env.MARKING_REASONER_MODEL?.trim() || MODELS.reasoner[0]
  if (!MODELS.judge.includes(judge) || !MODELS.reasoner.includes(reasoner)) return null
  const origin = (env.OPENROUTER_ORIGIN?.trim() || 'https://openrouter.ai').replace(/\/+$/, '')
  return { key, judge, reasoner, origin }
}

const RAW_LIMIT = 12_000
const MAX_ATTEMPTS = 3

function bounded(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (text === undefined) return null
  if (text.length <= RAW_LIMIT) return typeof value === 'string' ? value : JSON.parse(text)
  return `${text.slice(0, RAW_LIMIT)}… [${text.length - RAW_LIMIT} more characters]`
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

function classify(status) {
  if (status === 401 || status === 403) return 'auth'
  if (status === 402) return 'credits'
  if (status === 404) return 'model_unavailable'
  if (status === 429) return 'rate_limited'
  if (status === 400 || status === 413 || status === 422) return 'bad_request'
  return 'unavailable'
}
const transient = (code) => code === 'rate_limited' || code === 'unavailable' || code === 'timeout'

/**
 * POSTs JSON with a timeout and bounded retries for transient failures only.
 * Every attempt is appended to `calls` (no headers, no key).
 */
async function postJson({ url, key, body, timeoutMs, provider, purpose, model, calls, fetchImpl = fetch, signal }) {
  let lastError
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const started = Date.now()
    const record = { provider, purpose, requestedModel: model, respondedModel: null, ms: 0, ok: false, status: null, error: null, usage: null, raw: null, attempt }
    calls.push(record)
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs),
      })
      record.status = res.status
      const text = await res.text()
      record.ms = Date.now() - started
      let data = null
      try {
        data = JSON.parse(text)
      } catch {
        // Not JSON; handled below.
      }
      record.raw = bounded(data ?? text)
      if (!res.ok) {
        const retryAfter = Number(res.headers.get('retry-after'))
        throw new ProviderError(classify(res.status), res.status, Number.isFinite(retryAfter) ? retryAfter : null)
      }
      if (!data || typeof data !== 'object') throw new ProviderError('invalid_response', res.status)
      record.ok = true
      record.respondedModel = typeof data.model === 'string' ? data.model : null
      record.usage = readUsage(data.usage)
      return data
    } catch (err) {
      record.ms = Date.now() - started
      const error =
        err instanceof ProviderError
          ? err
          : signal?.aborted
            ? new ProviderError('unavailable')
            : err?.name === 'TimeoutError' || err?.name === 'AbortError'
              ? new ProviderError('timeout')
              : new ProviderError('unavailable')
      record.error = error.code
      record.ok = false
      lastError = error
      if (!transient(error.code) || attempt === MAX_ATTEMPTS || signal?.aborted) throw error
      const wait = error.retryAfter ? Math.min(5, error.retryAfter) * 1000 : 400 * 3 ** (attempt - 1)
      await sleep(wait)
    }
  }
  throw lastError
}

function readUsage(usage) {
  if (!usage || typeof usage !== 'object') return null
  const out = {}
  for (const [k, v] of Object.entries(usage)) if (typeof v === 'number' && Number.isFinite(v)) out[k] = v
  return Object.keys(out).length ? out : null
}

/**
 * Luna with a strict JSON schema. Returns the parsed object; a refusal,
 * truncation or non-JSON content is 'invalid_response'.
 * `content` is a string or an array of chat content parts (text and images).
 */
export async function chatJson(config, { purpose, system, content, schema, schemaName, maxTokens, calls, fetchImpl, signal, timeoutMs = 45_000 }) {
  const data = await postJson({
    url: `${config.origin}/api/v1/chat/completions`,
    key: config.key,
    provider: 'luna',
    purpose,
    model: config.reasoner,
    calls,
    fetchImpl,
    signal,
    timeoutMs,
    body: {
      model: config.reasoner,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content },
      ],
      response_format: { type: 'json_schema', json_schema: { name: schemaName, strict: true, schema } },
      max_tokens: maxTokens,
      temperature: 0,
      usage: { include: true },
    },
  })
  const choice = data.choices?.[0]
  const text = choice?.message?.content
  if (choice?.finish_reason === 'length' || typeof text !== 'string' || choice?.message?.refusal) throw new ProviderError('invalid_response')
  try {
    return JSON.parse(text)
  } catch {
    throw new ProviderError('invalid_response')
  }
}

/** Jev: one request, several noul questions about the same state. Returns { [key]: probability }. */
export async function decideNoul(config, { purpose, state, questions, calls, fetchImpl, signal, timeoutMs = 20_000 }) {
  const data = await postJson({
    url: `${config.origin}/api/alpha/decisions`,
    key: config.key,
    provider: 'jev',
    purpose,
    model: config.judge,
    calls,
    fetchImpl,
    signal,
    timeoutMs,
    body: { model: config.judge, state, questions },
  })
  return readNoulAnswers(data, Object.keys(questions))
}

/** Exactly the asked keys, each a noul probability in [0, 1]; anything else is invalid. */
export function readNoulAnswers(data, keys) {
  const answers = data?.answers
  if (!answers || typeof answers !== 'object') throw new ProviderError('invalid_response')
  const extra = Object.keys(answers).filter((k) => !keys.includes(k))
  if (extra.length) throw new ProviderError('invalid_response')
  const out = {}
  for (const key of keys) {
    const a = answers[key]
    if (!a || a.type !== 'noul' || typeof a.noul !== 'number' || !Number.isFinite(a.noul) || a.noul < 0 || a.noul > 1) throw new ProviderError('invalid_response')
    out[key] = a.noul
  }
  return out
}

/** Total provider cost (USD) of the calls, when the provider reported it. */
export function totalCost(calls) {
  const costs = calls.map((c) => c.usage?.cost).filter((c) => typeof c === 'number')
  return costs.length ? costs.reduce((a, b) => a + b, 0) : null
}
