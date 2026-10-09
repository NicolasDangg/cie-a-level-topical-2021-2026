// Marking one question: trusted question + approved rubric + the learner's
// original answers -> a validated topicalpaper-marking/v1 result.
//
// Per part, in order of preference:
//   graph / drawing parts      manual (self-marked), no provider call
//   no usable rubric           needs_review with the rubric's error code
//   level-marked parts         manual until levels are evaluated
//   answer field absent        needs_review (missing_answer): absent is not blank
//   blank answer               every point missed, score 0, no provider call
//   numeric points             compared in code
//   semantic points            Jev, then one Luna escalation for unsure points
// Provider failures and limits make a part `error`, never a zero.
import { RESULT_SCHEMA, answerIsEmpty, validateResult } from '../contract/marking.mjs'
import { loadQuestion, loadSchemeEntry, partContexts } from '../content.mjs'
import { forcedMode, loadRubric, rubricState } from '../rubrics/rubric.mjs'
import { PROMPT_VERSION, escalateWithLuna, judgeWithJev, thresholds } from './judge.mjs'
import { checkNumeric } from './numbers.mjs'
import { ProviderError, providerConfig, totalCost } from './openrouter.mjs'
import { applyRules } from './rules.mjs'

export class MarkingRefused extends Error {
  constructor(status, code, message) {
    super(message)
    this.status = status
    this.code = code
  }
}

const DEADLINE_MS = 50_000
const EARLIER_CHARS = 1500

const ERROR_MESSAGES = {
  provider_unavailable: "The marking service didn't respond. Your answer is safe; try this part again.",
  provider_invalid: 'The marking service returned something unusable. Nothing was recorded as a mark; try again.',
  rubric_missing: 'This question has no reviewed rubric yet. Mark it yourself against the official scheme.',
  rubric_unreviewed: "This question's rubric hasn't been approved yet. Mark it yourself against the official scheme.",
  rubric_mismatch: "The question or scheme changed after its rubric was approved. Mark it yourself until it's reviewed again.",
  rubric_invalid: "This question's rubric has problems. Mark it yourself against the official scheme.",
  limit_reached: 'The marking limit has been reached for now. Try again later.',
  missing_answer: 'No answer was sent for this part.',
  internal: 'Something went wrong while marking this part.',
}

const partError = (code) => ({ code, message: ERROR_MESSAGES[code] ?? ERROR_MESSAGES.internal })

function earlierAnswers(question, index, answers) {
  const top = (label) => /^\(\w+\)/.exec(label)?.[0] ?? label
  const out = []
  for (let i = 0; i < index; i++) {
    const p = question.parts[i]
    const a = answers[p.partId]
    if (!a || answerIsEmpty(a)) continue
    // Same group first (b)(i) for (b)(ii); other earlier parts only when short.
    const text = [a.text, a.final && `answer line: ${a.final}`, ...(a.slots ?? []), ...(a.blanks ?? [])].filter(Boolean).join(' | ')
    if (top(p.label) === top(question.parts[index].label) || text.length < 300) out.push({ part: p.label, answer: text.slice(0, EARLIER_CHARS) })
  }
  return out
}

function pointComment(point, decision, rubricPart, implied) {
  switch (decision) {
    case 'counted':
      return implied ? `Credited because ${rubricPart.points.find((p) => point.impliedBy.includes(p.id))?.code ?? 'the final answer'} was earned.` : `Credited: ${point.criterion}`
    case 'missed':
      return `Not found: ${point.criterion}`
    case 'blocked':
      return `Not credited: it depends on ${point.requires.join(', ')}, which was not earned.`
    case 'capped':
      return 'Not counted: the marks for this group or part were already at their maximum.'
    default:
      return 'Unclear: check this point against the official scheme.'
  }
}

function manualPart(qpart, reason, extra = {}) {
  return {
    partId: qpart.partId,
    label: qpart.label,
    status: 'manual',
    mode: reason === 'levels_not_evaluated' ? 'levels' : 'manual',
    manualReason: reason,
    score: null,
    confirmedScore: null,
    maxScore: qpart.marks,
    points: [],
    groups: [],
    comment: reason === 'graph' ? 'Check your graph against the official mark scheme.' : reason === 'drawing' ? 'Check your drawing against the official mark scheme.' : reason === 'levels_not_evaluated' ? 'Level-marked: compare your answer with the level descriptors in the official scheme.' : 'Mark this part yourself against the official scheme.',
    nextTime: null,
    error: null,
    ...extra,
  }
}

const unresolvedPart = (qpart, status, code) => ({ ...manualPart(qpart, null), status, mode: 'points', manualReason: null, comment: null, error: partError(code) })

/**
 * @param request validated MarkRequest (contract/marking.mjs readMarkRequest)
 * @param deps { env, fetchImpl, mode: 'hybrid'|'jev'|'luna', budget: async () => null | {code}, signal, repo, rubricsDir }
 */
export async function markQuestion(request, deps = {}) {
  const env = deps.env ?? process.env
  const started = Date.now()
  const mode = deps.mode ?? 'hybrid'
  const question = await loadQuestion(request.subject, request.questionId, deps.repo)
  if (!question || question.status !== 'reviewed') throw new MarkingRefused(404, 'not_found', 'Question not available for marking.')
  const schemeEntry = (await loadSchemeEntry(request.subject, request.questionId, deps.repo))?.entry ?? null
  const contexts = partContexts(question)
  const wanted = request.parts ?? question.parts.map((p) => p.partId)
  const unknown = wanted.filter((id) => !question.parts.some((p) => p.partId === id))
  if (unknown.length) throw new MarkingRefused(400, 'bad_request', `Unknown part ${unknown[0]}.`)

  let rubric = null
  let rubricStatus
  try {
    rubric = await loadRubric(request.subject, request.questionId, deps.rubricsDir)
    rubricStatus = rubric ? rubricState(rubric, question, schemeEntry) : { usable: false, code: 'rubric_missing' }
  } catch {
    rubricStatus = { usable: false, code: 'rubric_invalid' }
  }

  const t = thresholds(env)
  const calls = []
  const diagnostics = { promptVersion: PROMPT_VERSION, thresholds: t, calls, inputs: {}, probabilities: {}, totalMs: 0, costUsd: null, rubricStatus: rubricStatus.usable ? 'approved' : rubricStatus.code }
  const parts = new Map()
  const pending = [] // { index, qpart, rubricPart, answer, raw, methods }

  question.parts.forEach((qpart, index) => {
    if (!wanted.includes(qpart.partId)) return
    const forced = forcedMode(qpart)
    if (forced) return parts.set(qpart.partId, manualPart(qpart, forced.manualReason))
    if (!rubricStatus.usable) return parts.set(qpart.partId, unresolvedPart(qpart, 'needs_review', rubricStatus.code))
    const rubricPart = rubric.parts[index]
    if (rubricPart.mode === 'manual') return parts.set(qpart.partId, manualPart(qpart, rubricPart.manualReason))
    if (rubricPart.mode === 'levels') return parts.set(qpart.partId, manualPart(qpart, 'levels_not_evaluated'))
    if (!Object.hasOwn(request.answers, qpart.partId)) return parts.set(qpart.partId, unresolvedPart(qpart, 'needs_review', 'missing_answer'))
    const answer = request.answers[qpart.partId]
    const raw = {}
    const methods = {}
    if (answerIsEmpty(answer)) {
      for (const p of rubricPart.points) [raw[p.id], methods[p.id]] = ['no', 'empty']
    } else {
      for (const p of rubricPart.points.filter((x) => x.check === 'numeric')) [raw[p.id], methods[p.id]] = [checkNumeric(p.numeric, answer), 'numeric']
      if (mode === 'luna') for (const p of rubricPart.points.filter((x) => x.check === 'semantic')) [raw[p.id], methods[p.id]] = ['unsure', 'luna']
    }
    pending.push({ index, qpart, rubricPart, answer, raw, methods })
  })

  const needsJev = pending.filter((w) => w.rubricPart.points.some((p) => !(p.id in w.raw)))
  const needsProvider = needsJev.length > 0 || (mode !== 'jev' && pending.some((w) => Object.values(w.raw).includes('unsure')))
  const config = needsProvider ? providerConfig(env) : null
  const failed = new Map()
  let blocked = null
  if (needsProvider && !config) blocked = 'provider_unavailable'
  else if (needsProvider && deps.budget) {
    const limit = await deps.budget()
    if (limit) blocked = 'limit_reached'
  }
  const signal = deps.signal ? AbortSignal.any([deps.signal, AbortSignal.timeout(DEADLINE_MS)]) : AbortSignal.timeout(DEADLINE_MS)

  if (!blocked) {
    await Promise.all(
      needsJev.map(async (w) => {
        try {
          const earlier = earlierAnswers(question, w.index, request.answers)
          const { raw, probabilities, input } = await judgeWithJev(config, t, contexts[w.index], w.rubricPart, w.answer, earlier, calls, signal, deps.fetchImpl)
          for (const [id, r] of Object.entries(raw)) [w.raw[id], w.methods[id]] = [r, 'jev']
          Object.assign(diagnostics.probabilities, probabilities)
          diagnostics.inputs[w.qpart.partId] = input
        } catch (err) {
          failed.set(w.qpart.partId, err instanceof ProviderError && err.code === 'invalid_response' ? 'provider_invalid' : 'provider_unavailable')
        }
      }),
    )
    const unsure = pending.filter((w) => !failed.has(w.qpart.partId)).map((w) => ({ context: contexts[w.index], rubricPart: w.rubricPart, answer: w.answer, pointIds: Object.keys(w.raw).filter((id) => w.raw[id] === 'unsure'), w }))
    if (mode !== 'jev' && unsure.some((u) => u.pointIds.length)) {
      try {
        const decided = await escalateWithLuna(config, unsure.filter((u) => u.pointIds.length), calls, signal, deps.fetchImpl, mode === 'luna' ? 40 : 12)
        for (const u of unsure)
          for (const id of u.pointIds) {
            const d = decided[id]
            if (!d) continue
            u.w.raw[id] = d.raw
            u.w.methods[id] = 'luna'
            ;(u.w.evidence ??= {})[id] = d.evidence
            ;(u.w.reasons ??= {})[id] = d.reason
          }
      } catch {
        // Escalation is optional: the points stay unsure and the part says so.
        diagnostics.escalationFailed = true
      }
    }
  }

  for (const w of pending) {
    // Points never judged make the part an error; judged-but-unsure points just leave it for review.
    const code = blocked && w.rubricPart.points.some((p) => !(p.id in w.raw)) ? blocked : failed.get(w.qpart.partId)
    if (code) {
      parts.set(w.qpart.partId, unresolvedPart(w.qpart, 'error', code))
      continue
    }
    const applied = applyRules(w.rubricPart, w.raw)
    const points = applied.points.map((a) => {
      const p = w.rubricPart.points.find((x) => x.id === a.id)
      const group = w.rubricPart.groups.find((g) => g.pointIds.includes(p.id))?.id ?? null
      return {
        id: p.id,
        code: p.code,
        criterion: p.criterion,
        maxMarks: p.marks,
        awarded: a.awarded,
        decision: a.decision,
        rule: { requires: p.requires, impliedBy: p.impliedBy, group, impliedCredit: a.implied },
        method: a.implied ? 'rule' : w.methods[p.id],
        evidence: w.evidence?.[p.id] ?? null,
        // Luna's one-line reason explains a denial or doubt better than a template.
        comment: w.reasons?.[p.id] && (a.decision === 'missed' || a.decision === 'uncertain') ? w.reasons[p.id] : pointComment(p, a.decision, w.rubricPart, a.implied),
      }
    })
    parts.set(w.qpart.partId, {
      partId: w.qpart.partId,
      label: w.qpart.label,
      status: applied.status,
      mode: 'points',
      manualReason: null,
      score: applied.score,
      confirmedScore: applied.confirmedScore,
      maxScore: w.qpart.marks,
      points,
      groups: w.rubricPart.groups.map((g) => ({ id: g.id, max: g.max, pointIds: g.pointIds })),
      comment: answerIsEmpty(w.answer) ? 'No answer was given for this part.' : null,
      nextTime: null,
      error: null,
    })
  }

  diagnostics.totalMs = Date.now() - started
  diagnostics.costUsd = totalCost(calls)
  const result = {
    schema: RESULT_SCHEMA,
    attemptId: request.attemptId,
    answerRevision: request.answerRevision,
    markingRunId: request.markingRunId,
    questionId: request.questionId,
    resultRevision: 1,
    rubric: rubricStatus.usable ? { version: rubric.version, reviewedAt: rubric.review.reviewedAt, hash: rubric.review.contentHash } : null,
    models: { judge: config?.judge ?? null, reasoner: config && mode !== 'jev' ? config.reasoner : null },
    markedAt: new Date().toISOString(),
    parts: question.parts.filter((p) => parts.has(p.partId)).map((p) => parts.get(p.partId)),
    diagnostics,
  }
  const maxima = Object.fromEntries(question.parts.map((p) => [p.partId, p.marks]))
  const problems = validateResult(result, { maxima, answers: request.answers })
  if (problems.length) {
    const err = new MarkingRefused(502, 'invalid_result', 'The marking result failed its checks and was not used.')
    err.diagnostics = { ...diagnostics, problems }
    throw err
  }
  return result
}
