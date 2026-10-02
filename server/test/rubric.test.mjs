// Rubric preparation contract: validation, approval binding, graph parts.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { loadQuestion } from '../content.mjs'
import { draftFromOutput } from '../rubrics/prep-prompt.mjs'
import { forcedMode, rubricState, validateRubric } from '../rubrics/rubric.mjs'
import { approveForTest, fixture } from './helpers.mjs'

describe('rubric validation', () => {
  it('accepts the fixture and maps every source part', async () => {
    const { question, rubric } = await fixture()
    assert.deepEqual(validateRubric(rubric, question), [])
    assert.deepEqual(
      rubric.parts.map((p) => [p.partId, p.maxMarks]),
      question.parts.map((p) => [p.partId, p.marks]),
    )
  })

  it('rejects parts that do not match the question', async () => {
    const { question, rubric } = await fixture()
    const wrongMax = structuredClone(rubric)
    wrongMax.parts[0].maxMarks = 3
    assert.ok(validateRubric(wrongMax, question).some((p) => p.includes('maxMarks 3')))
    const missing = structuredClone(rubric)
    missing.parts.pop()
    assert.ok(validateRubric(missing, question).some((p) => p.includes('parts')))
    const renamed = structuredClone(rubric)
    renamed.parts[1].partId = 'b'
    assert.ok(validateRubric(renamed, question).length > 0)
  })

  it('checks references, groups, cycles and reachability', async () => {
    const { question, rubric } = await fixture()
    const bad = structuredClone(rubric)
    bad.parts[2].points[1].requires = ['b-ii-p9']
    assert.ok(validateRubric(bad, question).some((p) => p.includes('requires b-ii-p9')))

    const cycle = structuredClone(rubric)
    cycle.parts[2].points[1].requires = ['b-ii-p1']
    assert.ok(validateRubric(cycle, question).some((p) => p.includes('cycle')))

    const group = structuredClone(rubric)
    group.parts[0].groups = [{ id: 'a-g1', max: 1, pointIds: ['a-p1', 'a-p2'] }]
    assert.ok(validateRubric(group, question).some((p) => p.includes('never reach 2')), 'a cap below the part maximum is caught')

    const dup = structuredClone(rubric)
    dup.parts[0].points[1].id = 'a-p1'
    assert.ok(validateRubric(dup, question).some((p) => p.includes(': id')))

    const numeric = structuredClone(rubric)
    numeric.parts[3].points[2].numeric.tolerance = {}
    assert.ok(validateRubric(numeric, question).some((p) => p.includes('numeric')))
  })

  it('keeps alternatives as one point, not extra credit', async () => {
    const { rubric } = await fixture()
    const p = rubric.parts[2].points[0]
    assert.deepEqual(p.accept, ['g = GM/r^2'])
    assert.equal(rubric.parts[2].points.length, 2)
  })
})

describe('approval', () => {
  it('blocks drafts and accepts an approved, current rubric', async () => {
    const { question, scheme, rubric } = await fixture()
    assert.equal(rubricState(rubric, question, scheme).code, 'rubric_unreviewed')
    assert.deepEqual(rubricState(approveForTest(rubric, question, scheme), question, scheme), { usable: true })
  })

  it('a rubric edited after approval needs approving again', async () => {
    const { question, scheme, rubric } = await fixture()
    const approved = approveForTest(rubric, question, scheme)
    approved.parts[0].points[0].criterion = 'Anything at all'
    assert.equal(rubricState(approved, question, scheme).code, 'rubric_mismatch')
  })

  it('a changed question or scheme makes the rubric stale', async () => {
    const { question, scheme, rubric } = await fixture()
    const approved = approveForTest(rubric, question, scheme)
    const editedQuestion = structuredClone(question)
    editedQuestion.parts[0].text += ' (edited)'
    assert.equal(rubricState(approved, editedQuestion, scheme).code, 'rubric_mismatch')
    const editedScheme = structuredClone(scheme)
    editedScheme.answer.mark_scheme_text += ' extra'
    assert.equal(rubricState(approved, question, editedScheme).code, 'rubric_mismatch')
  })

  it('a self-declared review without matching hashes is not an approval', async () => {
    const { question, scheme, rubric } = await fixture()
    const forged = { ...rubric, status: 'reviewed', review: { reviewer: 'owner', contentHash: 'x', source: rubric.source } }
    assert.equal(rubricState(forged, question, scheme).code, 'rubric_mismatch')
  })
})

describe('graph and drawing parts', () => {
  it('forces graph sketches and other drawings to self-marking, per part', async () => {
    const question = await loadQuestion('9702', '9702-2021-on-42-q02')
    const modes = question.parts.map((p) => [p.partId, forcedMode(p)?.manualReason ?? null])
    assert.deepEqual(modes.find(([id]) => id === 'b-iii'), ['b-iii', 'graph'])
    assert.ok(modes.some(([, m]) => m === null), 'the rest of the question can still be AI-marked')
    const table = await loadQuestion('9702', '9702-2022-m-42-q02')
    assert.equal(forcedMode(table.parts.find((p) => p.partId === 'c')).manualReason, 'drawing')
  })

  it('refuses a rubric that AI-marks a graph, and the prep step overrides it', async () => {
    const question = await loadQuestion('9702', '9702-2021-on-42-q02')
    const output = {
      general: [],
      flags: [],
      parts: question.parts.map((p) => ({
        partId: p.partId,
        maxMarks: p.marks,
        mode: 'points',
        manualReason: null,
        source: 'scheme',
        points: Array.from({ length: p.marks }, (_, i) => ({ id: `${p.partId}-p${i + 1}`, code: 'B1', marks: 1, criterion: 'c', source: 's', accept: [], reject: [], check: 'semantic', numeric: null, requires: [], impliedBy: [] })),
        groups: [],
        levels: null,
      })),
    }
    const asIs = { schema: 'topicalpaper-rubric/v1', questionId: question.id, version: 1, status: 'draft', ...output }
    assert.ok(validateRubric(asIs, question).some((p) => p.includes('graph parts are self-marked')))
    const draft = { schema: 'topicalpaper-rubric/v1', questionId: question.id, version: 1, status: 'draft', ...draftFromOutput(question, output) }
    assert.deepEqual(validateRubric(draft, question), [])
    assert.equal(draft.parts.find((p) => p.partId === 'b-iii').mode, 'manual')
  })
})
