// One small live call to each provider, to confirm the key, the endpoints,
// the response shapes and the model versions that actually respond.
// Spends a fraction of a cent; refuses to run without --spend.
//   node server/tools/smoke-providers.mjs --spend
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { REPO } from '../content.mjs'
import { ProviderError, chatJson, decideNoul, providerConfig, totalCost } from '../marking/openrouter.mjs'

if (!process.argv.includes('--spend')) {
  console.error('This makes paid calls. Re-run with --spend to confirm.')
  process.exit(2)
}
try {
  for (const line of readFileSync(path.join(REPO, '.env'), 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2]
  }
} catch {
  // No .env.
}
const config = providerConfig()
if (!config) {
  console.error('OPENROUTER_API_KEY is not set, or a MARKING_*_MODEL is not on the allowlist.')
  process.exit(1)
}
const calls = []
const report = (name, fn) =>
  fn().then(
    (value) => console.log(`${name}: OK`, JSON.stringify(value)),
    (err) => console.log(`${name}: FAILED (${err instanceof ProviderError ? `${err.code} ${err.status ?? ''}` : err.message})`),
  )
await report('jev', () =>
  decideNoul(config, {
    purpose: 'smoke',
    state: { learner_answer: 'Gravitational potential is the work done per unit mass in bringing a mass from infinity.' },
    questions: { defines: { type: 'noul', instructions: 'Does the answer define gravitational potential as work done per unit mass?', criteria: { true: 'It does.', false: 'It does not.' } } },
    calls,
  }),
)
await report('luna', () =>
  chatJson(config, {
    purpose: 'smoke',
    system: 'Answer in the given JSON schema.',
    content: 'What is 2 + 2?',
    schema: { type: 'object', additionalProperties: false, required: ['answer'], properties: { answer: { type: 'integer' } } },
    schemaName: 'smoke',
    maxTokens: 50,
    calls,
  }),
)
for (const c of calls) console.log(`${c.provider}: requested ${c.requestedModel}, responded ${c.respondedModel ?? 'unknown'}, ${c.ms} ms, status ${c.status}, usage ${JSON.stringify(c.usage)}`)
console.log(`reported cost: ${totalCost(calls) ?? 'not reported'}`)
