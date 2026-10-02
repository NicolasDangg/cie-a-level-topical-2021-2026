// Owner app logic: effective scores, corrections, stale responses, storage.
//   node --import ./scripts/ts-resolve.mjs --test owner/test/*.test.ts
import assert from 'node:assert/strict'
import { beforeEach, describe, it } from 'node:test'
import type { MarkResult, ResultPart, ResultPoint } from '../../../server/contract/marking.mjs'
import type { ExtractedQuestion } from '../../src/content/types'
import { attemptProblems, emptyMarking, loadAttempt, newAttempt, readIndex, saveAttempt, type Attempt, type QuestionMarking } from '../app/attempts'
import { changeMarking, mergeFeedback, mergeResult, partsToMark } from '../app/marking'
import { attemptSummary, effectivePart } from '../app/scoring'

// A minimal localStorage for the store's checked writes.
class MemoryStorage {
  data = new Map<string, string>()
  failWrites = false
  get length() {
    return this.data.size
  }
  key(i: number) {
    return [...this.data.keys()][i] ?? null
  }
  getItem(k: string) {
    return this.data.get(k) ?? null
  }
  setItem(k: string, v: string) {
    if (this.failWrites) throw new DOMException('quota', 'QuotaExceededError')
    this.data.set(k, v)
  }
  removeItem(k: string) {
    this.data.delete(k)
  }
}
const storage = new MemoryStorage()
;(globalThis as unknown as { window: unknown }).window = { localStorage: storage }
beforeEach(() => {
  storage.data.clear()
  storage.failWrites = false
})

const point = (id: string, over: Partial<ResultPoint> = {}): ResultPoint => ({
  id,
  code: 'B1',
  criterion: id,
  maxMarks: 1,
  awarded: 1,
  decision: 'counted',
  rule: { requires: [], impliedBy: [], group: null, impliedCredit: false },
  method: 'jev',
  evidence: null,
  comment: null,
  ...over,
})
const aiPart = (partId: string, points: ResultPoint[], over: Partial<ResultPart> = {}): ResultPart => {
  const score = points.reduce((s, p) => s + (p.decision === 'counted' ? (p.awarded ?? 0) : 0), 0)
  return { partId, label: `(${partId})`, status: 'marked', mode: 'points', manualReason: null, score, confirmedScore: score, maxScore: points.reduce((s, p) => s + p.maxMarks, 0), points, groups: [], comment: null, nextTime: null, error: null, ...over }
}
const marking = (parts: ResultPart[]): QuestionMarking => ({
  ...emptyMarking(),
  answerRevision: 1,
  ai: Object.fromEntries(parts.map((p) => [p.partId, { result: p, markingRunId: crypto.randomUUID(), markedAt: '2026-10-02T00:00:00Z', models: { judge: 'j', reasoner: 'l' }, rubric: null }])),
})
const qp = (partId: string, marks: number, kind = 'written') => ({ partId, label: `(${partId})`, marks, kind })

describe('effective marks', () => {
  it('a point correction changes the score and keeps the AI original', () => {
    const m = marking([aiPart('a', [point('a-p1'), point('a-p2')])])
    m.corrections.a = { source: 'user', points: { 'a-p2': { awarded: 0, at: 1 } }, override: null }
    const part = effectivePart(qp('a', 2), m)
    assert.deepEqual([part.score, part.aiScore, part.corrected], [1, 2, true])
    assert.equal(m.ai.a.result.score, 2, 'original untouched')
  })

  it('reapplies dependencies and explains a correction they cancel', () => {
    const m = marking([aiPart('a', [point('a-p1', { awarded: 0, decision: 'missed' }), point('a-p2', { awarded: 0, decision: 'blocked', rule: { requires: ['a-p1'], impliedBy: [], group: null, impliedCredit: false } })])])
    // Crediting only the dependent point: still blocked, with a reason.
    m.corrections.a = { source: 'user', points: { 'a-p2': { awarded: 1, at: 1 } }, override: null }
    let part = effectivePart(qp('a', 2), m)
    assert.equal(part.score, 0)
    assert.equal(part.points[1].decision, 'blocked')
    assert.match(part.points[1].note!, /depends on a-p1/)
    // Crediting the requirement too releases it.
    m.corrections.a.points['a-p1'] = { awarded: 1, at: 2 }
    part = effectivePart(qp('a', 2), m)
    assert.equal(part.score, 2)
  })

  it('keeps group caps when crediting more points', () => {
    const pts = [point('a-p1', { rule: { requires: [], impliedBy: [], group: 'a-g1', impliedCredit: false } }), point('a-p2', { awarded: 0, decision: 'missed', rule: { requires: [], impliedBy: [], group: 'a-g1', impliedCredit: false } })]
    const m = marking([aiPart('a', pts, { maxScore: 2, groups: [{ id: 'a-g1', max: 1, pointIds: ['a-p1', 'a-p2'] }] })])
    m.corrections.a = { source: 'user', points: { 'a-p2': { awarded: 1, at: 1 } }, override: null }
    const part = effectivePart(qp('a', 2), m)
    assert.equal(part.score, 1)
    assert.match(part.points[1].note!, /at most 1 mark/)
  })

  it('a direct part score overrides point corrections, within the maximum', () => {
    const m = marking([aiPart('a', [point('a-p1'), point('a-p2')])])
    m.corrections.a = { source: 'user', points: { 'a-p1': { awarded: 0, at: 1 } }, override: { score: 2, at: 2 } }
    const part = effectivePart(qp('a', 2), m)
    assert.deepEqual([part.score, part.overridden], [2, true])
  })

  it('resolves an uncertain part only when the owner decides the point', () => {
    const m = marking([aiPart('a', [point('a-p1'), point('a-p2', { awarded: null, decision: 'uncertain' })], { status: 'needs_review', score: null, confirmedScore: 1 })])
    assert.equal(effectivePart(qp('a', 2), m).score, null)
    m.corrections.a = { source: 'user', points: { 'a-p2': { awarded: 1, at: 1 } }, override: null }
    assert.equal(effectivePart(qp('a', 2), m).score, 2)
  })

  it('graph parts are self-marked and reset clears the self-mark', () => {
    const m = { ...emptyMarking(), answerRevision: 1 }
    assert.equal(effectivePart(qp('b', 3, 'diagram'), m).kind, 'manual')
    assert.equal(effectivePart(qp('b', 3, 'diagram'), m).score, null)
    m.selfMarks.b = { score: 2, at: 1 }
    assert.equal(effectivePart(qp('b', 3, 'diagram'), m).score, 2)
    delete m.selfMarks.b
    assert.equal(effectivePart(qp('b', 3, 'diagram'), m).score, null)
  })
})

const question = { id: '9702-2021-on-41-q02', parts: [{ partId: 'a', label: '(a)', marks: 2, kind: 'written' }, { partId: 'b', label: '(b)', marks: 3, kind: 'diagram' }], marks_total: 5 } as unknown as ExtractedQuestion

function submitted(): Attempt {
  const a = newAttempt({ subject: '9702', topic: 't', ids: [question.id], mode: 'test' }, 'Topic')
  return {
    ...a,
    submittedAt: 1,
    snapshot: { at: 1, answers: { [question.id]: { a: { text: 'x' } } }, revisions: { [question.id]: 4 }, questions: { [question.id]: { marksTotal: 5, parts: question.parts.map((p) => ({ partId: p.partId, label: p.label, marks: p.marks, kind: p.kind })) } } },
  }
}
const result = (a: Attempt, runId: string, rev: number, parts: ResultPart[]): MarkResult =>
  ({ schema: 'topicalpaper-marking/v1', attemptId: a.id, answerRevision: rev, markingRunId: runId, questionId: question.id, resultRevision: 1, rubric: null, models: { judge: 'j', reasoner: null }, markedAt: 'now', parts, diagnostics: { calls: [] } }) as unknown as MarkResult

describe('merging responses', () => {
  it('applies the latest run for the submitted answers', () => {
    const a = submitted()
    const run = crypto.randomUUID()
    const next = mergeResult(a, 'results', question, { result: result(a, run, 4, [aiPart('a', [point('a-p1'), point('a-p2')])]), markingRunId: run, answerRevision: 4 }, run)!
    assert.equal(next.marking[question.id].ai.a.result.score, 2)
    assert.deepEqual(partsToMark(next, 'results', question), ['b'])
  })

  it('drops stale, foreign and superseded responses', () => {
    const a = submitted()
    const run = crypto.randomUUID()
    const sent = (r: MarkResult, rev = 4) => ({ result: r, markingRunId: run, answerRevision: rev })
    const ok = [aiPart('a', [point('a-p1'), point('a-p2')])]
    assert.equal(mergeResult(a, 'results', question, sent(result(a, run, 4, ok)), crypto.randomUUID()), null, 'a newer run was started')
    assert.equal(mergeResult(a, 'results', question, sent(result(a, run, 3, ok), 3), run), null, 'older answer revision')
    assert.equal(mergeResult(a, 'results', question, sent({ ...result(a, run, 4, ok), attemptId: crypto.randomUUID() }), run), null, 'another attempt')
  })

  it('never replaces an original AI result; failed parts can be retried', () => {
    const a = submitted()
    const r1 = crypto.randomUUID()
    const failed = aiPart('a', [], { status: 'error', score: null, confirmedScore: null, error: { code: 'provider_unavailable', message: 'down' } })
    let next = mergeResult(a, 'results', question, { result: result(a, r1, 4, [failed]), markingRunId: r1, answerRevision: 4 }, r1)!
    assert.ok(next.marking[question.id].errors.a)
    assert.equal(next.marking[question.id].ai.a, undefined, 'an error is not a mark')
    const r2 = crypto.randomUUID()
    next = mergeResult(next, 'results', question, { result: result(a, r2, 4, [aiPart('a', [point('a-p1'), point('a-p2', { awarded: 0, decision: 'missed' })])]), markingRunId: r2, answerRevision: 4 }, r2)!
    assert.equal(next.marking[question.id].ai.a.result.score, 1)
    assert.equal(next.marking[question.id].errors.a, undefined)
    const r3 = crypto.randomUUID()
    next = mergeResult(next, 'results', question, { result: result(a, r3, 4, [aiPart('a', [point('a-p1'), point('a-p2')])]), markingRunId: r3, answerRevision: 4 }, r3)!
    assert.equal(next.marking[question.id].ai.a.result.score, 1, 'the original stays')
  })

  it('accepts feedback only for the current marking revision', () => {
    let a = submitted()
    a = changeMarking(a, question.id, (m) => void (m.selfMarks.b = { score: 1, at: 1 }))
    const rev = a.marking[question.id].revision
    const fb = { schema: 'topicalpaper-feedback/v1', attemptId: a.id, answerRevision: 4, markingRevision: rev, questionId: question.id, parts: [], model: null, generatedAt: 'now', diagnostics: { calls: [] } } as never
    assert.ok(mergeFeedback(a, question, fb))
    const changed = changeMarking(a, question.id, (m) => void (m.selfMarks.b = { score: 2, at: 2 }))
    assert.equal(mergeFeedback(changed, question, fb), null, 'marks changed since: stale feedback is not stored as current')
  })
})

describe('attempt storage', () => {
  it('each attempt has its own id and retrying leaves the old one alone', () => {
    const spec = { subject: '9702', topic: 't', ids: [question.id], mode: 'test' as const }
    const first = { ...newAttempt(spec, 'T'), answers: { [question.id]: { a: { text: 'old answer' } } } }
    assert.ok(saveAttempt(first, null))
    const retry = newAttempt(spec, 'T')
    assert.notEqual(retry.id, first.id)
    assert.deepEqual(retry.answers, {})
    assert.ok(saveAttempt(retry, null))
    const reread = loadAttempt(first.id)
    assert.ok(reread.ok && reread.attempt.answers[question.id].a.text === 'old answer')
    assert.equal(readIndex().entries.length, 2)
  })

  it('reports a failed write instead of claiming it saved', () => {
    storage.failWrites = true
    assert.equal(saveAttempt(newAttempt({ subject: '9702', topic: 't', ids: [question.id], mode: 'test' }, 'T'), null), false)
    assert.equal(storage.data.size, 0)
  })

  it('keeps corrupted records and says why they cannot open', () => {
    const id = crypto.randomUUID()
    storage.data.set(`tp-owner:v1:attempt:${id}`, '{not json')
    const r = loadAttempt(id)
    assert.equal(r.ok, false)
    assert.ok(!r.ok && r.raw === '{not json')
    assert.ok(storage.data.has(`tp-owner:v1:attempt:${id}`), 'not deleted')
    const bad = { ...submitted(), marking: { [question.id]: { ...emptyMarking(), corrections: { a: { source: 'user', points: {}, override: { score: -3, at: 1 } } } } } }
    assert.ok(attemptProblems(bad).some((p) => p.includes('correction')))
    assert.ok(attemptProblems({ ...submitted(), snapshot: null }).includes('submitted without a snapshot'))
    assert.deepEqual(attemptProblems({ ...submitted(), submittedAt: Date.now() }), [], 'real timestamps pass')
  })

  it('totals only effective marks and counts pending parts', () => {
    let a = submitted()
    const run = crypto.randomUUID()
    a = mergeResult(a, 'results', question, { result: result(a, run, 4, [aiPart('a', [point('a-p1'), point('a-p2', { awarded: 0, decision: 'missed' })])]), markingRunId: run, answerRevision: 4 }, run)!
    assert.deepEqual(attemptSummary(a), { got: 1, max: 5, markedParts: 1, totalParts: 2 })
    a = changeMarking(a, question.id, (m) => void (m.selfMarks.b = { score: 3, at: 1 }))
    assert.deepEqual(attemptSummary(a), { got: 4, max: 5, markedParts: 2, totalParts: 2 })
  })
})
