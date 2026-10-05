// Prepares draft marking rubrics with Luna, from the trusted question and the
// official scheme. Drafts only: the owner approves each one with
// review-rubric.mjs before it can be used.
//
//   node server/tools/prepare-rubrics.mjs --subject 9702 --topic 9702-topic-13-gravitational-fields [--limit 20] [--only <id>] [--dry-run] [--no-images] [--force]
//
// Needs OPENROUTER_API_KEY (from the environment or the repo's .env) unless
// --dry-run, which prints what would be sent and calls nothing.
// An approved rubric whose sources and prompt version are unchanged is kept.
// Otherwise a new draft is written (version + 1) and any approval is dropped.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { REPO, loadQuestion, loadSchemeEntry } from '../content.mjs'
import { ProviderError, chatJson, providerConfig, totalCost } from '../marking/openrouter.mjs'
import { RUBRIC_OUTPUT_SCHEMA, PREP_SYSTEM, draftFromOutput, prepContent } from '../rubrics/prep-prompt.mjs'
import { PREP_PROMPT_VERSION, RUBRIC_SCHEMA, loadRubric, rubricPath, rubricState, sourceHashes, validateRubric } from '../rubrics/rubric.mjs'

const { values: args } = parseArgs({
  options: {
    subject: { type: 'string' },
    topic: { type: 'string' },
    only: { type: 'string', multiple: true },
    limit: { type: 'string', default: '20' },
    'dry-run': { type: 'boolean', default: false },
    'no-images': { type: 'boolean', default: false },
    force: { type: 'boolean', default: false },
  },
})
if (!args.subject || !args.topic) {
  console.error('usage: --subject 9702 --topic <slug> [--limit N] [--only <id>] [--dry-run] [--no-images] [--force]')
  process.exit(2)
}

// The pipeline's .env (git-ignored), as python files/llm_config.py reads it.
const envFile = path.join(REPO, '.env')
if (existsSync(envFile))
  for (const line of readFileSync(envFile, 'utf8').split('\n')) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }

const topic = JSON.parse(readFileSync(path.join(REPO, 'content', args.subject, 'topics', `${args.topic}.json`), 'utf8'))
const candidates = []
for (const entry of topic.questions) {
  if (entry.duplicate_of) continue
  if (args.only?.length && !args.only.includes(entry.id)) continue
  const question = await loadQuestion(args.subject, entry.id)
  if (question?.status === 'reviewed') candidates.push(question)
}
const chosen = candidates.slice(0, Number(args.limit))
console.log(`${chosen.length} reviewed question(s) in ${args.topic}${candidates.length > chosen.length ? ` (of ${candidates.length})` : ''}`)

const config = providerConfig()
if (!args['dry-run'] && !config) {
  console.error('OPENROUTER_API_KEY is not set (or MARKING_REASONER_MODEL is not on the allowlist). Use --dry-run to see the requests.')
  process.exit(1)
}

function schemeImages(entry) {
  if (args['no-images']) return []
  return (entry.answer.image_paths ?? []).map((p) => {
    const file = path.join(REPO, p.replace(/^\/+/, ''))
    return `data:image/png;base64,${readFileSync(file).toString('base64')}`
  })
}

let spent = 0
for (const question of chosen) {
  const scheme = await loadSchemeEntry(args.subject, question.id)
  if (!scheme || scheme.entry.answer.status !== 'available' || !scheme.entry.answer.mark_scheme_text.trim()) {
    console.log(`${question.id}: no official scheme text, skipped`)
    continue
  }
  const hashes = sourceHashes(question, scheme.entry)
  const existing = await loadRubric(args.subject, question.id)
  if (existing && !args.force) {
    const state = rubricState(existing, question, scheme.entry)
    if (existing.prompt === PREP_PROMPT_VERSION && (state.usable || existing.status === 'draft') && existing.source?.question === hashes.question && existing.source?.scheme === hashes.scheme) {
      console.log(`${question.id}: ${state.usable ? 'approved' : 'draft'} rubric is current, kept`)
      continue
    }
  }
  const images = schemeImages(scheme.entry)
  const content = prepContent(question, scheme.entry, images)
  if (args['dry-run']) {
    console.log(`\n=== ${question.id} (dry run: nothing sent) ===\n${content[0].text}\n[+ ${images.length} scheme image(s)]`)
    continue
  }
  const calls = []
  try {
    const output = await chatJson(config, {
      purpose: `rubric ${question.id}`,
      system: PREP_SYSTEM,
      content,
      schema: RUBRIC_OUTPUT_SCHEMA,
      schemaName: 'marking_rubric',
      maxTokens: 6000,
      calls,
      timeoutMs: 120_000,
    })
    const draft = {
      schema: RUBRIC_SCHEMA,
      questionId: question.id,
      subject: args.subject,
      topic: args.topic,
      version: (existing?.version ?? 0) + 1,
      prompt: PREP_PROMPT_VERSION,
      generatedWith: {
        model: config.reasoner,
        respondedModel: calls.at(-1)?.respondedModel ?? null,
        date: new Date().toISOString(),
        usage: calls.at(-1)?.usage ?? null,
        schemeImages: images.length,
      },
      source: { ...hashes, schemeImages: scheme.entry.answer.image_paths, schemeText: scheme.entry.answer.mark_scheme_text },
      status: 'draft',
      review: null,
      ...draftFromOutput(question, output),
    }
    const problems = validateRubric(draft, question)
    // A draft that fails validation is still written, with the problems as
    // flags, so the reviewer sees what Luna produced; it cannot be approved
    // until they are fixed.
    if (problems.length) draft.flags = [...draft.flags, ...problems.map((issue) => ({ partId: null, issue: `validation: ${issue}` }))]
    const file = rubricPath(args.subject, question.id)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, `${JSON.stringify(draft, null, 2)}\n`)
    spent += totalCost(calls) ?? 0
    console.log(`${question.id}: draft v${draft.version} written (${draft.flags.length} flag(s)${problems.length ? `, ${problems.length} validation problem(s)` : ''})`)
  } catch (err) {
    console.log(`${question.id}: failed (${err instanceof ProviderError ? err.code : err.message})`)
  }
}
if (!args['dry-run']) console.log(`provider cost reported: $${spent.toFixed(4)}`)
