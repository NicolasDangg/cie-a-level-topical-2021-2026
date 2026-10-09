import { FEEDBACK_SCHEMA, REQUEST_SCHEMA, validateResult, type FeedbackResult, type MarkResult } from '../../../server/contract/marking.mjs'
import type { ExtractedQuestion } from '../../src/content/types'
import { emptyMarking, forMarking, type Attempt, type QuestionMarking } from './attempts'
import { feedbackParts } from './scoring'
import type { OwnerApiError } from './session'

// Marking requests from the owner app, and merging their answers into an
// attempt. A response is applied only if it still belongs: same attempt,
// same answer revision, and the latest run for that question. Anything else
// (a slow response after a retry, an edit, a new attempt) is dropped.

type Api = <T>(name: string, init?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal }) => Promise<T>
export type Phase = 'practice' | 'results'

const DIAGNOSTICS_CHARS = 60_000

/** Keeps diagnostics small enough for localStorage: raw provider bodies are trimmed first. */
function boundDiagnostics(d: MarkResult['diagnostics']) {
  if (JSON.stringify(d).length <= DIAGNOSTICS_CHARS) return d
  const calls = d.calls.map((c) => ({ ...c, raw: typeof c.raw === 'string' ? c.raw.slice(0, 1500) : JSON.stringify(c.raw ?? null).slice(0, 1500) }))
  const trimmed = { ...d, calls, inputs: { note: 'Inputs dropped to fit browser storage.' } }
  return JSON.stringify(trimmed).length <= DIAGNOSTICS_CHARS ? trimmed : { ...trimmed, calls: calls.map((c) => ({ ...c, raw: '[trimmed]' })) }
}

const addUsage = (u: QuestionMarking['usage'], cost: number | null, calls: number) => ({ costUsd: (u?.costUsd ?? 0) + (cost ?? 0), calls: (u?.calls ?? 0) + calls })

/** Reported provider cost for an attempt: practice and results marking plus feedback. */
export function attemptUsage(a: Attempt) {
  const all = [...Object.values(a.practice), ...Object.values(a.marking)]
  return { costUsd: all.reduce((s, m) => s + (m.usage?.costUsd ?? 0), 0), calls: all.reduce((s, m) => s + (m.usage?.calls ?? 0), 0) }
}

const store = (a: Attempt, phase: Phase) => (phase === 'practice' ? a.practice : a.marking)

export function answersFor(a: Attempt, phase: Phase, qid: string) {
  return phase === 'results' ? (a.snapshot?.answers[qid] ?? {}) : (a.answers[qid] ?? {})
}
export function revisionFor(a: Attempt, phase: Phase, qid: string) {
  return phase === 'results' ? (a.snapshot?.revisions[qid] ?? 1) : (a.revisions[qid] ?? 1)
}

/** Parts still worth sending: no AI result yet (errors are retried). */
export function partsToMark(a: Attempt, phase: Phase, question: ExtractedQuestion): string[] {
  const m = store(a, phase)[question.id]
  const current = m && m.answerRevision === revisionFor(a, phase, question.id)
  return question.parts.filter((p) => !(current && m.ai[p.partId])).map((p) => p.partId)
}

export async function requestMarking(api: Api, a: Attempt, phase: Phase, question: ExtractedQuestion, parts: string[], markingRunId: string, signal?: AbortSignal) {
  if (phase === 'results' && !a.snapshot) throw Object.assign(new Error('This attempt has not been submitted.'), { code: 'not_submitted' })
  const answerRevision = revisionFor(a, phase, question.id)
  const answers = forMarking(answersFor(a, phase, question.id))
  // Every part goes in, answered or not: blank is a deliberate empty answer.
  for (const p of question.parts) answers[p.partId] ??= {}
  const result = await api<MarkResult>('mark', {
    method: 'POST',
    body: { schema: REQUEST_SCHEMA, attemptId: a.id, answerRevision, markingRunId, subject: a.subject, questionId: question.id, parts, answers },
    signal,
  })
  const maxima = Object.fromEntries(question.parts.map((p) => [p.partId, p.marks]))
  const problems = validateResult(result, { maxima, answers })
  if (problems.length) throw Object.assign(new Error(`The marking result failed its checks: ${problems[0]}`), { code: 'invalid_result' })
  return { result, markingRunId, answerRevision }
}

/** Applies a mark result if it still belongs to this attempt and these answers. */
export function mergeResult(a: Attempt, phase: Phase, question: ExtractedQuestion, sent: { result: MarkResult; markingRunId: string; answerRevision: number }, latestRun: string | undefined): Attempt | null {
  const { result } = sent
  if (result.attemptId !== a.id || result.markingRunId !== sent.markingRunId || sent.markingRunId !== latestRun) return null
  if (sent.answerRevision !== revisionFor(a, phase, question.id) || result.answerRevision !== sent.answerRevision) return null
  if (phase === 'results' && !a.snapshot) return null
  const prev = store(a, phase)[question.id]
  // Marks about an older answer revision don't carry over.
  const m: QuestionMarking = prev && prev.answerRevision === sent.answerRevision ? structuredClone(prev) : { ...emptyMarking(), revision: (prev?.revision ?? 0) + 1 }
  m.answerRevision = sent.answerRevision
  const now = Date.now()
  let changed = false
  for (const part of result.parts) {
    if (part.status === 'error') {
      m.errors[part.partId] = { ...part.error!, at: now }
      continue
    }
    delete m.errors[part.partId]
    // The first non-error AI result is the original and stays as it is.
    if (!m.ai[part.partId]) {
      m.ai[part.partId] = { result: part, markingRunId: result.markingRunId, markedAt: result.markedAt, models: result.models, rubric: result.rubric }
      changed = true
    }
  }
  if (changed) m.revision += 1
  m.usage = addUsage(m.usage, result.diagnostics.costUsd, result.diagnostics.calls.length)
  m.diagnostics = { at: result.markedAt, markingRunId: result.markingRunId, data: boundDiagnostics(result.diagnostics) }
  const next = { ...a, [phase === 'practice' ? 'practice' : 'marking']: { ...store(a, phase), [question.id]: m } }
  return next
}

export function recordFailure(a: Attempt, phase: Phase, question: ExtractedQuestion, parts: string[], err: OwnerApiError | Error, answerRevision: number): Attempt | null {
  if (answerRevision !== revisionFor(a, phase, question.id)) return null
  const prev = store(a, phase)[question.id]
  const m: QuestionMarking = prev && prev.answerRevision === answerRevision ? structuredClone(prev) : { ...emptyMarking(), answerRevision, revision: (prev?.revision ?? 0) + 1 }
  const code = ('code' in err && typeof err.code === 'string' ? err.code : 'network') as never
  for (const partId of parts) if (!m.ai[partId]) m.errors[partId] = { code, message: err.message, at: Date.now() }
  return { ...a, [phase === 'practice' ? 'practice' : 'marking']: { ...store(a, phase), [question.id]: m } }
}

/** Test-mode sets start marking as soon as they are submitted. */
export const autoMarkOnOpen = new Set<string>()

/** Runs jobs with at most `limit` in flight, reporting progress. */
export async function runBounded<T>(items: T[], limit: number, job: (item: T) => Promise<void>, onProgress?: (done: number) => void) {
  let next = 0
  let done = 0
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++]
      await job(item)
      onProgress?.(++done)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

export async function requestFeedback(api: Api, a: Attempt, question: ExtractedQuestion, m: QuestionMarking) {
  const snap = a.snapshot!.questions[question.id]
  const parts = feedbackParts(snap, m)
  const result = await api<FeedbackResult>('feedback', {
    method: 'POST',
    body: {
      schema: FEEDBACK_SCHEMA,
      attemptId: a.id,
      answerRevision: a.snapshot!.revisions[question.id] ?? 1,
      markingRevision: m.revision,
      subject: a.subject,
      questionId: question.id,
      answers: forMarking(a.snapshot!.answers[question.id] ?? {}),
      parts,
    },
  })
  return result
}

const sumCost = (calls: { usage: Record<string, number> | null }[]) => calls.reduce((s, c) => s + (typeof c.usage?.cost === 'number' ? c.usage.cost : 0), 0)

/** Applies feedback only to the attempt and marking revision it was written for. */
export function mergeFeedback(a: Attempt, question: ExtractedQuestion, fb: FeedbackResult): Attempt | null {
  const m = a.marking[question.id]
  if (fb.attemptId !== a.id || !m || fb.markingRevision !== m.revision) return null
  const { diagnostics: _omit, ...saved } = fb
  void _omit
  return { ...a, marking: { ...a.marking, [question.id]: { ...m, usage: addUsage(m.usage, sumCost(fb.diagnostics.calls), fb.diagnostics.calls.length), feedback: { result: saved, basedOn: fb.markingRevision } } } }
}

/** Every change to a question's marks goes through here: it bumps the marking revision. */
export function changeMarking(a: Attempt, qid: string, change: (m: QuestionMarking) => void): Attempt {
  const m = structuredClone(a.marking[qid] ?? { ...emptyMarking(), answerRevision: a.snapshot?.revisions[qid] ?? 1 })
  change(m)
  m.revision += 1
  return { ...a, marking: { ...a.marking, [qid]: m } }
}
