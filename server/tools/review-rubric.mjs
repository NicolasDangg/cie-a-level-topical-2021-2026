// The owner's rubric review: shows a draft beside the official scheme and,
// on explicit approval typed at an interactive terminal, records it as
// reviewed with hashes of the rubric and its sources.
//
//   node server/tools/review-rubric.mjs --subject 9702 --list
//   node server/tools/review-rubric.mjs --subject 9702 --id 9702-2021-on-41-q02
//   node server/tools/review-rubric.mjs --subject 9702 --id <id> --revoke
//
// Edit the rubric JSON by hand to fix it, then review again. Approval is
// refused while validation problems remain, without a terminal, or when the
// typed question id doesn't match. An approval cannot be granted by a script
// or an agent on the owner's behalf; it records that the owner compared the
// criteria with the official scheme.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { createInterface } from 'node:readline/promises'
import { parseArgs } from 'node:util'
import { loadQuestion, loadSchemeEntry } from '../content.mjs'
import { RUBRICS_DIR, contentHash, rubricPath, rubricState, sourceHashes, validateRubric } from '../rubrics/rubric.mjs'

const { values: args } = parseArgs({
  options: { subject: { type: 'string' }, id: { type: 'string' }, list: { type: 'boolean', default: false }, revoke: { type: 'boolean', default: false } },
})
if (!args.subject || (!args.list && !args.id)) {
  console.error('usage: --subject 9702 (--list | --id <questionId> [--revoke])')
  process.exit(2)
}

if (args.list) {
  let files = []
  try {
    files = readdirSync(path.join(RUBRICS_DIR, args.subject)).filter((f) => f.endsWith('.json'))
  } catch {
    // No rubrics yet.
  }
  for (const file of files.sort()) {
    const rubric = JSON.parse(readFileSync(path.join(RUBRICS_DIR, args.subject, file), 'utf8'))
    const question = await loadQuestion(args.subject, rubric.questionId)
    const scheme = await loadSchemeEntry(args.subject, rubric.questionId)
    const state = question ? rubricState(rubric, question, scheme?.entry) : { usable: false, code: 'question_missing' }
    console.log(`${rubric.questionId}  v${rubric.version}  ${state.usable ? 'APPROVED' : state.code}  ${rubric.flags?.length ?? 0} flag(s)`)
  }
  if (!files.length) console.log('no rubrics')
  process.exit(0)
}

const file = rubricPath(args.subject, args.id)
const rubric = JSON.parse(readFileSync(file, 'utf8'))
const question = await loadQuestion(args.subject, args.id)
const scheme = await loadSchemeEntry(args.subject, args.id)
if (!question || !scheme) {
  console.error('question or scheme not found')
  process.exit(1)
}

if (args.revoke) {
  writeFileSync(file, `${JSON.stringify({ ...rubric, status: 'draft', review: null }, null, 2)}\n`)
  console.log(`${args.id}: approval removed`)
  process.exit(0)
}

const rule = (title) => console.log(`\n${'─'.repeat(8)} ${title} ${'─'.repeat(Math.max(4, 70 - title.length))}`)
console.log(`${args.id}  rubric v${rubric.version} (${rubric.status}), prepared by ${rubric.generatedWith?.model} (responded: ${rubric.generatedWith?.respondedModel ?? 'unknown'}) on ${rubric.generatedWith?.date}`)
console.log('Compare every criterion with the official scheme image as well as this text: the text was extracted from a PDF.')
for (const p of scheme.entry.answer.image_paths ?? []) console.log(`  scheme image: ${p}`)

for (const [i, part] of rubric.parts.entries()) {
  const q = question.parts[i]
  rule(`${q?.label ?? part.partId}  [${part.maxMarks}]  ${part.mode}${part.manualReason ? ` (${part.manualReason})` : ''}`)
  console.log(`Question: ${q?.text}`)
  console.log(`Scheme excerpt:\n  ${String(part.source).replaceAll('\n', '\n  ')}`)
  for (const pt of part.points ?? []) {
    console.log(`\n  ${pt.id}  ${pt.code ?? '--'}  ${pt.marks} mark(s)  [${pt.check}]`)
    console.log(`    criterion: ${pt.criterion}`)
    console.log(`    from:      ${pt.source}`)
    if (pt.accept.length) console.log(`    accept:    ${pt.accept.join(' | ')}`)
    if (pt.reject.length) console.log(`    reject:    ${pt.reject.join(' | ')}`)
    if (pt.numeric) console.log(`    numeric:   ${pt.numeric.value} ± ${JSON.stringify(pt.numeric.tolerance)} on ${pt.numeric.field}, sign ${pt.numeric.signMatters ? 'matters' : 'ignored'}`)
    if (pt.requires.length) console.log(`    requires:  ${pt.requires.join(', ')}`)
    if (pt.impliedBy.length) console.log(`    implied by: ${pt.impliedBy.join(', ')}`)
  }
  for (const g of part.groups ?? []) console.log(`\n  group ${g.id}: at most ${g.max} from ${g.pointIds.join(', ')}`)
  for (const l of part.levels ?? []) console.log(`\n  Level ${l.level} (${l.marks.join('–')}): ${l.descriptor}`)
}
rule('General instructions')
for (const g of rubric.general) console.log(`- ${g}`)
rule(`Flags (${rubric.flags.length})`)
for (const f of rubric.flags) console.log(`- ${f.partId ?? 'question'}: ${f.issue}`)

const problems = validateRubric(rubric, question)
const hashes = sourceHashes(question, scheme.entry)
if (rubric.source?.question !== hashes.question || rubric.source?.scheme !== hashes.scheme) problems.push('the question or scheme changed since this draft was prepared: prepare it again')
rule('Validation')
if (problems.length) {
  for (const p of problems) console.log(`✗ ${p}`)
  console.log('\nFix these in the JSON file before approving.')
  process.exit(1)
}
console.log('✓ structure, maxima, references, groups and graph modes are consistent')

if (!process.stdin.isTTY || !process.stdout.isTTY || process.env.CI) {
  console.log('\nApproval needs an interactive terminal. Nothing was changed.')
  process.exit(1)
}
const rl = createInterface({ input: process.stdin, output: process.stdout })
const typed = (await rl.question(`\nApprove this rubric for live marking? Having checked it against the official scheme, type the question id (${args.id}) to approve, or press Enter to leave it as a draft: `)).trim()
rl.close()
if (typed !== args.id) {
  console.log('Left as a draft.')
  process.exit(0)
}
const approved = { ...rubric, status: 'reviewed' }
approved.review = {
  reviewer: 'owner',
  reviewedAt: new Date().toISOString(),
  contentHash: contentHash(approved),
  source: { question: hashes.question, scheme: hashes.scheme },
  flagsAcknowledged: rubric.flags.length,
}
writeFileSync(file, `${JSON.stringify(approved, null, 2)}\n`)
console.log(`${args.id}: approved (v${approved.version}). Editing the rubric or its sources later sends it back to draft.`)
