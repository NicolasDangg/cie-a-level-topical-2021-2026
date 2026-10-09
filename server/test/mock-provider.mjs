// A stand-in for OpenRouter in tests and local checks. It is NOT a model:
// Jev answers come from keyword overlap between a criterion and the answer,
// Luna answers are schema-valid templates. Results from it are never
// evaluation results.
import { createServer } from 'node:http'

const WORDS = /[a-z0-9]+(?:\.[0-9]+)?/gi
const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'in', 'is', 'and', 'or', 'for', 'by', 'with', 'from', 'are', 'be', 'as', 'at', 'on', 'that', 'this', 'it'])
const words = (s) => (String(s).toLowerCase().match(WORDS) ?? []).filter((w) => !STOP.has(w) && w.length > 1)

function answerText(learner) {
  if (!learner) return ''
  return [learner.written, learner.answer_line?.value, ...(learner.labelled_spaces ?? []).map((s) => s.value), ...(learner.gaps ?? []).map((g) => g.value)]
    .filter((v) => v && v !== '(left blank)')
    .join(' ')
}

/** P(yes) from how many criterion words appear in the answer. */
export function keywordProbability(criterion, answer) {
  const want = [...new Set(words(criterion))]
  if (!want.length) return 0.5
  const have = new Set(words(answer))
  const share = want.filter((w) => have.has(w)).length / want.length
  return share >= 0.6 ? 0.96 : share >= 0.3 ? 0.5 : 0.03
}

function sentenceWith(answer, criterion) {
  const want = new Set(words(criterion))
  return answer.split(/(?<=[.!?\n])\s*/).find((s) => words(s).some((w) => want.has(w)))?.trim() || null
}

/**
 * @param options.judge      (state, questions) => { [key]: probability }  (default: keyword overlap)
 * @param options.fail       (kind, n) => number | null: HTTP status to fail the nth call of a kind with
 * @param options.jevAnswers (data) => raw answers object, to send malformed output
 * @param options.lunaOutput (schemaName, payload) => object, to replace Luna's answer
 * @param options.cost       cost to report per call
 */
export function mockOpenRouter(options = {}) {
  const log = []
  const counts = { jev: 0, luna: 0 }
  async function handle(url, body) {
    const kind = url.endsWith('/api/alpha/decisions') ? 'jev' : url.endsWith('/chat/completions') ? 'luna' : null
    if (!kind) return { status: 404, json: { error: 'not found' } }
    counts[kind]++
    log.push({ kind, body })
    const failure = options.fail?.(kind, counts[kind])
    if (failure) return { status: failure, json: { error: { message: 'mock failure' } }, headers: failure === 429 ? { 'retry-after': '0' } : {} }
    const usage = { input_tokens: 100, output_tokens: 0, cost: options.cost ?? 0.00001 }
    if (kind === 'jev') {
      const probs = options.judge
        ? options.judge(body.state, body.questions)
        : Object.fromEntries(Object.keys(body.questions).map((k) => [k, keywordProbability(body.state.mark_points[k]?.criterion ?? '', answerText(body.state.learner_answer))]))
      const answers = Object.fromEntries(Object.entries(probs).map(([k, p]) => [k, { type: 'noul', noul: p }]))
      return { status: 200, json: options.jevAnswers ? options.jevAnswers({ answers, usage }) : { answers, usage, model: 'typesafe/jev-1.13' } }
    }
    const schemaName = body.response_format?.json_schema?.name
    const userText = typeof body.messages[1].content === 'string' ? body.messages[1].content : body.messages[1].content[0].text
    const payload = JSON.parse(userText.slice(userText.indexOf('{'), userText.lastIndexOf('}') + 1))
    let out
    if (options.lunaOutput) out = options.lunaOutput(schemaName, payload)
    else if (schemaName === 'mark_point_decisions') {
      out = {
        decisions: payload.parts.flatMap((part) => {
          const answer = answerText(part.learner_answer)
          return Object.entries(part.mark_points).map(([id, p]) => {
            const evidence = sentenceWith(answer, p.criterion)
            return { pointId: id, decision: evidence ? 'award' : 'deny', evidence, reason: evidence ? 'Mock: matching words found.' : 'Mock: no matching words.' }
          })
        }),
      }
    } else if (schemaName === 'feedback') {
      out = {
        parts: payload.parts.map((part) => ({
          partId: part.partId,
          comment: `Mock feedback for ${part.question.label} (${part.score}).`,
          nextTime: 'Mock: state the missing point explicitly.',
          points: part.mark_points.map((m) => ({ id: m.id, comment: `Mock: ${m.decision}.`, evidence: null })),
        })),
      }
    } else out = {}
    return {
      status: 200,
      json: { model: 'openai/gpt-6-luna-mock', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(out) } }], usage: { prompt_tokens: 200, completion_tokens: 50, cost: options.cost ?? 0.0002 } },
    }
  }

  const fetchImpl = async (url, init) => {
    const { status, json, headers = {} } = await handle(String(url), JSON.parse(init.body))
    return new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json', ...headers } })
  }
  return { fetchImpl, log, counts, handle }
}

/** The same mock over HTTP, for checks that run the real server (OPENROUTER_ORIGIN). */
export function startMockServer(port, options = {}) {
  const mock = mockOpenRouter(options)
  const server = createServer((req, res) => {
    let data = ''
    req.on('data', (c) => (data += c))
    req.on('end', async () => {
      const { status, json, headers = {} } = await mock.handle(req.url, JSON.parse(data || '{}'))
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
      res.end(JSON.stringify(json))
    })
  })
  return new Promise((resolve) => server.listen(port, () => resolve({ ...mock, close: () => server.close() })))
}
