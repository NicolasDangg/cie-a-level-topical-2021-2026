// The evaluation harness runs end to end (mock provider: pipeline check only).
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { it } from 'node:test'
import { evaluate, summarize } from '../tools/evaluate-marking.mjs'
import { approveForTest, fixture, FIXTURE_ID } from './helpers.mjs'
import { mockOpenRouter } from './mock-provider.mjs'

it('summarizes over-awards, under-awards and unresolved parts', () => {
  const s = summarize([
    { score: 2, expected: 2, ms: 1, cost: 0.1 },
    { score: 2, expected: 1, ms: 1, cost: null },
    { score: 0, expected: 1, ms: 1, cost: null },
    { score: null, expected: 1, ms: 1, cost: null },
  ])
  assert.deepEqual([s.resolved, s.overAwards, s.underAwards, s.unresolvedRate, s.exactAgreement], [3, 1, 1, 25, 33.3])
})

it('compares modes and sweeps thresholds on the tune split only', async () => {
  const { question, scheme, rubric } = await fixture()
  const dir = mkdtempSync(path.join(tmpdir(), 'rubrics-'))
  mkdirSync(path.join(dir, '9702'))
  writeFileSync(path.join(dir, '9702', `${FIXTURE_ID}.json`), JSON.stringify(approveForTest(rubric, question, scheme)))
  // Test fixture labels, written for this test, not owner labels.
  const labels = {
    items: [
      { id: 't1', questionId: FIXTURE_ID, partId: 'a', answer: { text: 'Work done per unit mass in moving a mass from infinity to the point.' }, expected: 2, kind: 'correct', split: 'tune' },
      { id: 't2', questionId: FIXTURE_ID, partId: 'a', answer: { text: 'Energy per kilogram.' }, expected: 0, kind: 'wrong', split: 'tune' },
      { id: 'h1', questionId: FIXTURE_ID, partId: 'b-iii', answer: { text: 'sum of potentials', final: '-1.3e6' }, expected: 3, kind: 'correct', split: 'heldout' },
    ],
  }
  const report = await evaluate(labels, { modes: ['jev', 'hybrid'], env: { OPENROUTER_API_KEY: 'k', OPENROUTER_ORIGIN: 'https://mock.invalid' }, fetchImpl: mockOpenRouter().fetchImpl, rubricsDir: dir })
  assert.equal(report.jev.tune.items, 2)
  assert.equal(report.jev.heldout.items, 1)
  assert.ok(report.jev.thresholdSweep.grid.length > 0)
  assert.ok(report.jev.heldoutAtChosen)
  assert.equal(report.hybrid.thresholdSweep, undefined)
})
