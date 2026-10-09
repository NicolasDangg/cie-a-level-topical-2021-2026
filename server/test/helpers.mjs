// Test helpers. `approveForTest` stands in for the owner's interactive review
// so tests can exercise approved-rubric paths; it is never used outside tests.
import { readFileSync } from 'node:fs'
import { loadQuestion, loadSchemeEntry } from '../content.mjs'
import { contentHash, sourceHashes } from '../rubrics/rubric.mjs'

export const FIXTURE_ID = '9702-2021-on-41-q02'

export async function fixture() {
  const question = await loadQuestion('9702', FIXTURE_ID)
  const scheme = (await loadSchemeEntry('9702', FIXTURE_ID)).entry
  const rubric = JSON.parse(readFileSync(new URL('./fixtures/rubric-9702-2021-on-41-q02.json', import.meta.url), 'utf8'))
  rubric.source = { ...rubric.source, ...sourceHashes(question, scheme) }
  return { question, scheme, rubric }
}

export function approveForTest(rubric, question, scheme) {
  const approved = structuredClone({ ...rubric, status: 'reviewed' })
  const hashes = sourceHashes(question, scheme)
  approved.review = { reviewer: 'test', reviewedAt: '2026-10-02T00:00:00.000Z', contentHash: contentHash(approved), source: hashes, flagsAcknowledged: rubric.flags.length }
  return approved
}
