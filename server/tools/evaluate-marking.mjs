// Compares automatic marking with the owner's own marks.
//
//   node server/tools/evaluate-marking.mjs --labels server/eval/labels/<file>.json [--modes jev,luna,hybrid] [--out report.json]
//   node server/tools/evaluate-marking.mjs --labels <file> --mock      # pipeline check only, no provider
//
// Labels (topicalpaper-marking-labels/v1) are answers the owner wrote or
// collected and marked by hand against the official scheme:
//   { schema, labelledBy, items: [{ id, questionId, partId, answer, context?, expected, kind, split }] }
//   kind:  correct | partial | wrong | borderline | alternative | injection
//   split: tune (thresholds may be chosen on these) | heldout (never used for tuning)
// Only approved rubrics are used, as in live marking.
//
// Reports per mode and split: exact agreement on resolved parts, over-awards,
// under-awards, unresolved rate, latency and reported cost, and the models
// that actually responded. For Jev it also sweeps award/deny thresholds on
// the tune split offline, from the recorded probabilities (no extra calls),
// and reports the held-out split at the chosen thresholds.
// With --mock every number comes from the keyword stand-in and is NOT an
// evaluation result.
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { REQUEST_SCHEMA, readPartAnswer } from '../contract/marking.mjs'
import { REPO, loadQuestion } from '../content.mjs'
import { decide } from '../marking/judge.mjs'
import { markQuestion } from '../marking/mark.mjs'
import { applyRules } from '../marking/rules.mjs'
import { loadRubric } from '../rubrics/rubric.mjs'

export const LABELS_SCHEMA = 'topicalpaper-marking-labels/v1'

const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : null)
const quantile = (xs, q) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] : null)

export function summarize(rows) {
  const resolved = rows.filter((r) => Number.isInteger(r.score))
  return {
    items: rows.length,
    resolved: resolved.length,
    unresolvedRate: pct(rows.length - resolved.length, rows.length),
    exactAgreement: pct(resolved.filter((r) => r.score === r.expected).length, resolved.length),
    overAwards: resolved.filter((r) => r.score > r.expected).length,
    overAwardedMarks: resolved.reduce((s, r) => s + Math.max(0, r.score - r.expected), 0),
    underAwards: resolved.filter((r) => r.score < r.expected).length,
    underAwardedMarks: resolved.reduce((s, r) => s + Math.max(0, r.expected - r.score), 0),
    latencyMs: { p50: quantile(rows.map((r) => r.ms), 0.5), p90: quantile(rows.map((r) => r.ms), 0.9) },
    costUsd: rows.some((r) => r.cost !== null) ? Math.round(rows.reduce((s, r) => s + (r.cost ?? 0), 0) * 1e6) / 1e6 : null,
  }
}

/** Re-scores Jev rows at other thresholds from recorded probabilities. */
export function rescore(rows, rubrics, t) {
  return rows.map((r) => {
    if (!r.points || !r.probabilities) return r
    const rp = rubrics.get(r.questionId)?.parts.find((p) => p.partId === r.partId)
    if (!rp || rp.mode !== 'points') return r
    const raw = {}
    for (const p of rp.points) {
      const prob = r.probabilities[p.id]
      raw[p.id] = prob !== undefined ? decide(prob, t) : (r.points.find((x) => x.id === p.id)?.raw ?? 'unsure')
    }
    const applied = applyRules(rp, raw)
    return { ...r, score: applied.score }
  })
}

export async function evaluate(labels, { modes, env, fetchImpl, rubricsDir }) {
  const rubrics = new Map()
  const out = {}
  for (const mode of modes) {
    const rows = []
    for (const item of labels.items) {
      const [answer, problem] = readPartAnswer(item.answer)
      if (problem) throw new Error(`${item.id}: ${problem}`)
      const subject = item.questionId.slice(0, 4)
      if (!rubrics.has(item.questionId)) rubrics.set(item.questionId, await loadRubric(subject, item.questionId, rubricsDir))
      const started = Date.now()
      const result = await markQuestion(
        {
          schema: REQUEST_SCHEMA,
          attemptId: crypto.randomUUID(),
          answerRevision: 1,
          markingRunId: crypto.randomUUID(),
          subject,
          questionId: item.questionId,
          parts: [item.partId],
          answers: { ...(item.context ?? {}), [item.partId]: answer },
        },
        { env, fetchImpl, mode, rubricsDir },
      )
      const part = result.parts[0]
      rows.push({
        id: item.id,
        questionId: item.questionId,
        partId: item.partId,
        kind: item.kind,
        split: item.split,
        expected: item.expected,
        score: part.status === 'marked' ? part.score : null,
        status: part.status,
        error: part.error?.code ?? null,
        ms: Date.now() - started,
        cost: result.diagnostics.costUsd,
        models: [...new Set(result.diagnostics.calls.map((c) => c.respondedModel).filter(Boolean))],
        probabilities: mode === 'jev' ? result.diagnostics.probabilities : null,
        points: part.points.map((p) => ({ id: p.id, decision: p.decision, method: p.method, raw: p.method === 'numeric' || p.method === 'empty' ? (p.decision === 'missed' ? 'no' : p.decision === 'uncertain' ? 'unsure' : 'yes') : undefined })),
      })
    }
    const bySplit = (split) => rows.filter((r) => r.split === split)
    out[mode] = { all: summarize(rows), tune: summarize(bySplit('tune')), heldout: summarize(bySplit('heldout')), models: [...new Set(rows.flatMap((r) => r.models))], rows }
    if (mode === 'jev') {
      const grid = []
      for (const award of [0.6, 0.7, 0.8, 0.85, 0.9, 0.95])
        for (const deny of [0.05, 0.1, 0.2, 0.3, 0.4]) {
          const s = summarize(rescore(bySplit('tune'), rubrics, { award, deny }))
          grid.push({ award, deny, ...s })
        }
      // Prefer no over-awards, then fewest unresolved, then agreement.
      grid.sort((a, b) => a.overAwardedMarks - b.overAwardedMarks || a.unresolvedRate - b.unresolvedRate || (b.exactAgreement ?? 0) - (a.exactAgreement ?? 0))
      const chosen = grid[0]
      out.jev.thresholdSweep = { chosenOnTune: chosen ? { award: chosen.award, deny: chosen.deny } : null, grid }
      if (chosen) out.jev.heldoutAtChosen = summarize(rescore(bySplit('heldout'), rubrics, chosen))
    }
  }
  return out
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { values: args } = parseArgs({ options: { labels: { type: 'string' }, modes: { type: 'string', default: 'jev,luna,hybrid' }, out: { type: 'string' }, mock: { type: 'boolean', default: false } } })
  if (!args.labels) {
    console.error('usage: --labels <file> [--modes jev,luna,hybrid] [--out report.json] [--mock]')
    process.exit(2)
  }
  const labels = JSON.parse(readFileSync(path.resolve(args.labels), 'utf8'))
  if (labels.schema !== LABELS_SCHEMA || !Array.isArray(labels.items)) throw new Error('not a labels file')
  for (const item of labels.items) {
    const q = await loadQuestion(item.questionId.slice(0, 4), item.questionId)
    if (!q?.parts.some((p) => p.partId === item.partId)) throw new Error(`${item.id}: unknown question part`)
    if (!Number.isInteger(item.expected) || !['tune', 'heldout'].includes(item.split)) throw new Error(`${item.id}: expected mark and split are required`)
  }
  let env = process.env
  let fetchImpl
  if (args.mock) {
    const { mockOpenRouter } = await import('../test/mock-provider.mjs')
    fetchImpl = mockOpenRouter().fetchImpl
    env = { ...process.env, OPENROUTER_API_KEY: 'mock', OPENROUTER_ORIGIN: 'https://mock.invalid' }
    console.log('MOCK RUN: keyword stand-in, not a model. These numbers are not an evaluation.')
  } else {
    const envFile = path.join(REPO, '.env')
    try {
      for (const line of readFileSync(envFile, 'utf8').split('\n')) {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
        if (m && env[m[1]] === undefined) env[m[1]] = m[2]
      }
    } catch {
      // No .env; the environment must carry OPENROUTER_API_KEY.
    }
  }
  const report = { generatedAt: new Date().toISOString(), mock: args.mock, labels: path.basename(args.labels), labelledBy: labels.labelledBy ?? null, ...(await evaluate(labels, { modes: args.modes.split(','), env, fetchImpl })) }
  if (args.out) writeFileSync(args.out, `${JSON.stringify(report, null, 2)}\n`)
  for (const mode of args.modes.split(',')) {
    const r = report[mode]
    console.log(`\n${mode}${args.mock ? ' (mock)' : ''}: models ${r.models.join(', ') || 'none'}`)
    for (const split of ['tune', 'heldout']) console.log(`  ${split}: ${JSON.stringify(r[split])}`)
    if (r.thresholdSweep) console.log(`  thresholds chosen on tune: ${JSON.stringify(r.thresholdSweep.chosenOnTune)}; held-out at those: ${JSON.stringify(r.heldoutAtChosen)}`)
  }
}
