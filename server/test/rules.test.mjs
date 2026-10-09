// Deterministic marking rules and number reading.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { checkNumeric, parseNumber } from '../marking/numbers.mjs'
import { applyRules } from '../marking/rules.mjs'

const pt = (id, extra = {}) => ({ id, marks: 1, requires: [], impliedBy: [], ...extra })
const part = (points, extra = {}) => ({ partId: 'x', maxMarks: points.reduce((s, p) => s + p.marks, 0), points, groups: [], ...extra })
const decisions = (r) => Object.fromEntries(r.points.map((p) => [p.id, p.decision]))

describe('rules', () => {
  it('counts independent points', () => {
    const r = applyRules(part([pt('x-p1'), pt('x-p2')]), { 'x-p1': 'yes', 'x-p2': 'no' })
    assert.deepEqual([r.status, r.score], ['marked', 1])
    assert.deepEqual(decisions(r), { 'x-p1': 'counted', 'x-p2': 'missed' })
  })

  it('blocks an A mark without its M mark', () => {
    const p = part([pt('x-p1'), pt('x-p2', { requires: ['x-p1'] })])
    const r = applyRules(p, { 'x-p1': 'no', 'x-p2': 'yes' })
    assert.equal(r.score, 0)
    assert.equal(decisions(r)['x-p2'], 'blocked')
  })

  it('implies a compensatory mark from a correct final answer', () => {
    const p = part([pt('x-p1', { impliedBy: ['x-p3'] }), pt('x-p2', { impliedBy: ['x-p3'] }), pt('x-p3')])
    const r = applyRules(p, { 'x-p1': 'no', 'x-p2': 'no', 'x-p3': 'yes' })
    assert.equal(r.score, 3)
    assert.equal(r.points[0].implied, true)
    // A wrong final answer leaves the working marks to stand on their own.
    const wrong = applyRules(p, { 'x-p1': 'yes', 'x-p2': 'no', 'x-p3': 'no' })
    assert.equal(wrong.score, 1)
  })

  it('caps a "max 2" group and the part maximum', () => {
    const p = part([pt('x-p1'), pt('x-p2'), pt('x-p3'), pt('x-p4')], { maxMarks: 3, groups: [{ id: 'x-g1', max: 2, pointIds: ['x-p1', 'x-p2', 'x-p3'] }] })
    const r = applyRules(p, { 'x-p1': 'yes', 'x-p2': 'yes', 'x-p3': 'yes', 'x-p4': 'yes' })
    assert.equal(r.score, 3)
    assert.deepEqual(decisions(r), { 'x-p1': 'counted', 'x-p2': 'counted', 'x-p3': 'capped', 'x-p4': 'counted' })
    const overMax = applyRules(part([pt('x-p1'), pt('x-p2'), pt('x-p3')], { maxMarks: 2 }), { 'x-p1': 'yes', 'x-p2': 'yes', 'x-p3': 'yes' })
    assert.equal(overMax.score, 2)
    assert.equal(decisions(overMax)['x-p3'], 'capped')
  })

  it('never turns uncertainty into a zero or a mark', () => {
    const r = applyRules(part([pt('x-p1'), pt('x-p2')]), { 'x-p1': 'yes', 'x-p2': 'unsure' })
    assert.equal(r.status, 'needs_review')
    assert.equal(r.score, null)
    assert.equal(r.confirmedScore, 1)
    assert.equal(r.maxPossible, 2)
    assert.equal(r.points[1].awarded, null)
  })

  it('stays marked when the uncertain point cannot change the score', () => {
    const p = part([pt('x-p1'), pt('x-p2'), pt('x-p3')], { maxMarks: 2, groups: [] })
    const r = applyRules(p, { 'x-p1': 'yes', 'x-p2': 'yes', 'x-p3': 'unsure' })
    assert.deepEqual([r.status, r.score], ['marked', 2])
    assert.equal(decisions(r)['x-p3'], 'uncertain')
  })

  it('propagates uncertainty through dependencies', () => {
    const p = part([pt('x-p1'), pt('x-p2', { requires: ['x-p1'] })])
    const r = applyRules(p, { 'x-p1': 'unsure', 'x-p2': 'yes' })
    assert.equal(r.status, 'needs_review')
    assert.deepEqual([r.confirmedScore, r.maxPossible], [0, 2])
  })

  it('keeps multi-mark points whole under a cap', () => {
    const p = part([pt('x-p1', { marks: 2 }), pt('x-p2', { marks: 2 })], { maxMarks: 3 })
    const r = applyRules(p, { 'x-p1': 'yes', 'x-p2': 'yes' })
    assert.equal(r.score, 2)
    assert.ok(Number.isInteger(r.score))
  })
})

describe('numbers', () => {
  it('reads the ways students write numbers', () => {
    for (const [s, v] of [
      ['-1.3 × 10⁶', -1.3e6],
      ['−1.3x10^6', -1.3e6],
      ['-1.3e6', -1.3e6],
      ['1.3 × 10⁻⁶', 1.3e-6],
      ['1,300,000', 1.3e6],
      ['1 300 000', 1.3e6],
      ['0.5', 0.5],
      ['6.67*10^-11', 6.67e-11],
    ])
      assert.equal(parseNumber(s), v, s)
    for (const s of ['about a million', '1.3 J', '', '1.2.3', '1,30,00']) assert.equal(parseNumber(s), null, s)
  })

  it('checks a value against its tolerance and sign', () => {
    const spec = { value: -1.3e6, tolerance: { rel: 0.04 }, field: 'final', signMatters: true }
    assert.equal(checkNumeric(spec, { final: '-1.3 × 10⁶' }), 'yes')
    assert.equal(checkNumeric(spec, { final: '-1.33e6' }), 'yes')
    assert.equal(checkNumeric(spec, { final: '1.3e6' }), 'no', 'sign matters')
    assert.equal(checkNumeric({ ...spec, signMatters: false }, { final: '1.3e6' }), 'yes')
    assert.equal(checkNumeric(spec, { final: '-1.5e6' }), 'no')
    assert.equal(checkNumeric(spec, { final: 'minus 1.3 million' }), 'unsure')
    assert.equal(checkNumeric(spec, { final: '' }), 'no')
    assert.equal(checkNumeric(spec, { final: '', text: 'phi = -1.3e6' }), 'unsure', 'answer only in the working')
  })
})
