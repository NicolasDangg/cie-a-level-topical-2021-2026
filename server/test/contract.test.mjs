// The browser -> server marking request and the result checks.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { REQUEST_SCHEMA, RESULT_SCHEMA, answerIsEmpty, evidenceInAnswer, readMarkRequest, validateResult } from '../contract/marking.mjs'

const ok = {
  schema: REQUEST_SCHEMA,
  attemptId: 'a1c164aa-03ce-4ea0-8880-c1f0946a4f41',
  answerRevision: 1,
  markingRunId: '0b7d2a6e-5f1c-4c55-9a39-0c1f7d0e2b11',
  subject: '9702',
  questionId: '9702-2021-on-41-q02',
  answers: { a: { text: '  work done\n\tper unit mass  ' }, 'b-iii': { final: '-1.3e6' } },
}

describe('mark request', () => {
  it('keeps answers exactly as typed', () => {
    const r = readMarkRequest(ok)
    assert.equal(r.ok, true)
    assert.equal(r.value.answers.a.text, '  work done\n\tper unit mass  ')
    assert.equal(r.value.parts, null)
  })

  it('refuses fields that would override server records', () => {
    for (const extra of [{ model: 'openai/anything' }, { criteria: [] }, { maxMarks: { a: 9 } }, { question: {} }, { rubric: {} }]) {
      const r = readMarkRequest({ ...ok, ...extra })
      assert.equal(r.ok, false, JSON.stringify(extra))
    }
  })

  it('refuses drawings, unknown answer fields and oversized text', () => {
    assert.equal(readMarkRequest({ ...ok, answers: { a: { drawings: { f1: [] } } } }).ok, false)
    assert.equal(readMarkRequest({ ...ok, answers: { a: { score: 2 } } }).ok, false)
    assert.equal(readMarkRequest({ ...ok, answers: { a: { text: 'x'.repeat(9000) } } }).ok, false)
  })

  it('keeps gap and slot order, holes included', () => {
    const r = readMarkRequest({ ...ok, answers: { a: { blanks: ['first', null, 'third'], slots: ['B1', 'D1'] } } })
    assert.deepEqual(r.value.answers.a.blanks, ['first', '', 'third'])
    assert.deepEqual(r.value.answers.a.slots, ['B1', 'D1'])
  })

  it('validates ids', () => {
    assert.equal(readMarkRequest({ ...ok, attemptId: 'nope' }).ok, false)
    assert.equal(readMarkRequest({ ...ok, questionId: '9618-2021-on-41-q02' }).ok, false, 'question from another subject')
    assert.equal(readMarkRequest({ ...ok, questionId: '../../etc/passwd' }).ok, false)
    assert.equal(readMarkRequest({ ...ok, answerRevision: 0 }).ok, false)
  })

  it('tells a blank answer from a filled one', () => {
    assert.equal(answerIsEmpty({ text: '   ' }), true)
    assert.equal(answerIsEmpty({ blanks: ['', ' '] }), true)
    assert.equal(answerIsEmpty({ final: '0' }), false)
  })
})

describe('result checks', () => {
  const part = (over) => ({ partId: 'a', label: '(a)', status: 'marked', mode: 'points', manualReason: null, score: 1, confirmedScore: 1, maxScore: 2, points: [], groups: [], comment: null, nextTime: null, error: null, ...over })
  const point = (over) => ({ id: 'a-p1', code: 'B1', criterion: 'c', maxMarks: 1, awarded: 1, decision: 'counted', rule: null, method: 'jev', evidence: null, comment: null, ...over })
  const result = (parts) => ({ schema: RESULT_SCHEMA, attemptId: ok.attemptId, answerRevision: 1, markingRunId: ok.markingRunId, questionId: ok.questionId, resultRevision: 1, parts })

  it('accepts a consistent result', () => {
    assert.deepEqual(validateResult(result([part({ points: [point(), point({ id: 'a-p2', awarded: 0, decision: 'missed' })] })]), { maxima: { a: 2 } }), [])
  })

  it('rejects out-of-range, fractional, inconsistent and unresolved-with-score results', () => {
    assert.ok(validateResult(result([part({ score: 3 })])).length)
    assert.ok(validateResult(result([part({ score: 0.5 })])).length)
    assert.ok(validateResult(result([part({ points: [point({ awarded: 0, decision: 'counted' })] })])).length, 'points must add up')
    assert.ok(validateResult(result([part({ status: 'needs_review', score: 1 })])).length)
    assert.ok(validateResult(result([part({ points: [point({ decision: 'uncertain', awarded: 1 })] })])).length)
    assert.ok(validateResult(result([part()]), { maxima: { a: 3 } }).length, 'maximum must match the question')
    assert.ok(validateResult(result([part({ status: 'error', score: null, error: null })])).length, 'errors need a code')
  })

  it('rejects fabricated evidence', () => {
    const answers = { a: { text: 'It is the work done per unit mass.' } }
    assert.equal(evidenceInAnswer('work done per  unit mass', answers.a), true)
    assert.deepEqual(validateResult(result([part({ points: [point({ evidence: 'work done per unit mass' }), point({ id: 'a-p2', awarded: 0, decision: 'missed' })] })]), { answers }), [])
    assert.ok(validateResult(result([part({ points: [point({ evidence: 'from infinity' }), point({ id: 'a-p2', awarded: 0, decision: 'missed' })] })]), { answers }).length)
  })
})
