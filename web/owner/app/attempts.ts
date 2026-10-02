import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { FeedbackResult, MarkDiagnostics, PartError, ResultPart } from '../../../server/contract/marking.mjs'
import type { QuestionAnswers } from '../../src/practice/answers'
import type { Mode } from '../../src/practice/data'

// The owner's attempts, saved in this browser only (localStorage). Nothing
// here syncs between devices or survives clearing site data, and anyone with
// this browser profile can read it: the server session gates the app and the
// marking, not this storage.
//
// Layout: one record per attempt (`tp-owner:v1:attempt:<uuid>`) plus a
// compact index (`tp-owner:v1:index`). The record is written before its index
// entry. Writes are checked: a failed write is reported, never shown as saved.
// Records that fail validation are listed as unreadable and kept as they are.

export const ATTEMPT_SCHEMA = 'topicalpaper-owner-attempt/v1'
const NS = 'tp-owner:v1'
const INDEX_KEY = `${NS}:index`
const recordKey = (id: string) => `${NS}:attempt:${id}`
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** The AI's own result for one part: kept as it came, never edited. */
export type SavedAiPart = { result: ResultPart; markingRunId: string; markedAt: string; models: { judge: string | null; reasoner: string | null }; rubric: { version: number; reviewedAt: string; hash: string } | null }
export type PartCorrection = {
  source: 'user'
  /** Point id -> the owner's award (whole point or nothing). */
  points: Record<string, { awarded: number; at: number }>
  /** A direct part score; takes precedence over point corrections. */
  override: { score: number; at: number } | null
}
export type SavedFeedback = Omit<FeedbackResult, 'diagnostics'>

export type QuestionMarking = {
  /** Bumps on every change to this question's marks; feedback records the one it was written for. */
  revision: number
  /** Which answer revision the AI results are about. */
  answerRevision: number | null
  ai: Record<string, SavedAiPart>
  /** The latest failure per part, until a retry succeeds. */
  errors: Record<string, PartError & { at: number }>
  corrections: Record<string, PartCorrection>
  /** Self-marks for graph, drawing and other manual parts. */
  selfMarks: Record<string, { score: number; at: number }>
  feedback: { result: SavedFeedback; basedOn: number } | null
  /** Provider cost reported for this question's marking and feedback, summed (USD); calls counted either way. */
  usage?: { costUsd: number; calls: number }
  /** The last marking run's diagnostics, trimmed. Owner-only. */
  diagnostics: { at: string; markingRunId: string; data: MarkDiagnostics | Record<string, unknown> } | null
}

export type QuestionSnapshot = { marksTotal: number | null; parts: { partId: string; label: string; marks: number; kind: string }[] }

export type Attempt = {
  schema: typeof ATTEMPT_SCHEMA
  id: string
  subject: string
  topic: string
  topicLabel: string
  mode: Mode
  questionIds: string[]
  createdAt: number
  startedAt: number
  submittedAt: number | null
  flagged: string[]
  /** Working answers while drafting; fixed once submitted (see snapshot). */
  answers: Record<string, QuestionAnswers>
  /** Answer revision per question: bumps on every edit while drafting. */
  revisions: Record<string, number>
  /** True when the draft started from answers copied from public practice on this device. */
  imported: boolean
  /** Written once, at submission: the answers results are about. */
  snapshot: { at: number; answers: Record<string, QuestionAnswers>; revisions: Record<string, number>; questions: Record<string, QuestionSnapshot> } | null
  /** Marks on draft answers in Practice mode. */
  practice: Record<string, QuestionMarking>
  /** Marks on the submitted snapshot. */
  marking: Record<string, QuestionMarking>
}

export type IndexEntry = {
  id: string
  subject: string
  topic: string
  topicLabel: string
  mode: Mode
  questionCount: number
  createdAt: number
  updatedAt: number
  submittedAt: number | null
  summary: { got: number; max: number; markedParts: number; totalParts: number } | null
}

export const emptyMarking = (): QuestionMarking => ({ revision: 1, answerRevision: null, ai: {}, errors: {}, corrections: {}, selfMarks: {}, feedback: null, diagnostics: null })

export function newAttempt(spec: { subject: string; topic: string; ids: string[]; mode: Mode }, topicLabel: string, answers: Record<string, QuestionAnswers> = {}): Attempt {
  const now = Date.now()
  return {
    schema: ATTEMPT_SCHEMA,
    id: crypto.randomUUID(),
    subject: spec.subject,
    topic: spec.topic,
    topicLabel,
    mode: spec.mode,
    questionIds: [...spec.ids],
    createdAt: now,
    startedAt: now,
    submittedAt: null,
    flagged: [],
    answers: structuredClone(answers),
    revisions: Object.fromEntries(spec.ids.map((id) => [id, 1])),
    imported: Object.keys(answers).length > 0,
    snapshot: null,
    practice: {},
    marking: {},
  }
}

// --- reading -----------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isInt = (v: unknown, min = 0, max = 1e9) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max

function markingProblems(m: unknown, where: string): string[] {
  if (!isObj(m)) return [`${where}: not an object`]
  const out: string[] = []
  if (!isInt(m.revision, 1)) out.push(`${where}: revision`)
  if (!isObj(m.ai) || !isObj(m.corrections) || !isObj(m.selfMarks) || !isObj(m.errors)) return [...out, `${where}: shape`]
  for (const [partId, saved] of Object.entries(m.ai)) {
    const r = isObj(saved) && isObj(saved.result) ? saved.result : null
    if (!r || r.partId !== partId || !isInt(r.maxScore, 0, 100) || !(r.score === null || isInt(r.score, 0, r.maxScore as number))) out.push(`${where} ${partId}: AI result`)
  }
  for (const [partId, c] of Object.entries(m.corrections)) {
    if (!isObj(c) || !isObj(c.points) || !(c.override === null || (isObj(c.override) && isInt(c.override.score, 0, 100)))) out.push(`${where} ${partId}: correction`)
  }
  for (const [partId, s] of Object.entries(m.selfMarks)) if (!isObj(s) || !isInt(s.score, 0, 100)) out.push(`${where} ${partId}: self-mark`)
  return out
}

/** Problems that make a stored record unusable; empty when it is fine. */
export function attemptProblems(a: unknown): string[] {
  if (!isObj(a)) return ['not an object']
  if (a.schema !== ATTEMPT_SCHEMA) return [`unknown format ${String(a.schema)}`]
  const out: string[] = []
  if (typeof a.id !== 'string' || !UUID.test(a.id)) out.push('id')
  if (!Array.isArray(a.questionIds) || !a.questionIds.every((x) => typeof x === 'string')) out.push('questionIds')
  if (a.mode !== 'test' && a.mode !== 'practice') out.push('mode')
  if (!isObj(a.answers) || !isObj(a.revisions) || !isObj(a.marking) || !isObj(a.practice) || !Array.isArray(a.flagged)) out.push('shape')
  if (!(a.submittedAt === null || isInt(a.submittedAt, 0, Number.MAX_SAFE_INTEGER))) out.push('submittedAt')
  if (a.submittedAt !== null && !isObj(a.snapshot)) out.push('submitted without a snapshot')
  for (const [qid, m] of Object.entries(isObj(a.marking) ? a.marking : {})) out.push(...markingProblems(m, qid))
  for (const [qid, m] of Object.entries(isObj(a.practice) ? a.practice : {})) out.push(...markingProblems(m, `practice ${qid}`))
  return out
}

export type LoadedAttempt = { ok: true; attempt: Attempt } | { ok: false; id: string; reason: string; raw: string | null }

export function loadAttempt(id: string): LoadedAttempt {
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(recordKey(id))
  } catch {
    return { ok: false, id, reason: "This browser's storage can't be read.", raw: null }
  }
  if (raw === null) return { ok: false, id, reason: 'No saved record for this attempt on this device.', raw: null }
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { ok: false, id, reason: 'The saved record is damaged (not valid JSON).', raw }
  }
  const problems = attemptProblems(parsed)
  if (problems.length) return { ok: false, id, reason: `The saved record failed its checks: ${problems.slice(0, 3).join('; ')}.`, raw }
  return { ok: true, attempt: parsed as Attempt }
}

export function readIndex(): { entries: IndexEntry[]; readable: boolean } {
  try {
    const raw = window.localStorage.getItem(INDEX_KEY)
    if (!raw) return { entries: [], readable: true }
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return { entries: [], readable: false }
    return { entries: parsed.filter((e) => isObj(e) && typeof e.id === 'string' && UUID.test(e.id)), readable: true }
  } catch {
    return { entries: [], readable: false }
  }
}

/** Records on this device that the index doesn't list (e.g. after a failed index write). */
export function unindexedIds(entries: IndexEntry[]): string[] {
  const known = new Set(entries.map((e) => e.id))
  const out: string[] = []
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      const id = key?.startsWith(`${NS}:attempt:`) ? key.slice(`${NS}:attempt:`.length) : null
      if (id && !known.has(id)) out.push(id)
    }
  } catch {
    // Storage unreadable: nothing to add.
  }
  return out
}

// --- writing -----------------------------------------------------------------

/** A write that reports failure (blocked storage, quota) instead of hiding it. */
export function checkedWrite(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value)
    return window.localStorage.getItem(key) === value
  } catch {
    return false
  }
}

export function indexEntry(a: Attempt, summary: IndexEntry['summary']): IndexEntry {
  return { id: a.id, subject: a.subject, topic: a.topic, topicLabel: a.topicLabel, mode: a.mode, questionCount: a.questionIds.length, createdAt: a.createdAt, updatedAt: Date.now(), submittedAt: a.submittedAt, summary }
}

/** Saves the record, then its index entry. Returns false when either write failed. */
export function saveAttempt(a: Attempt, summary: IndexEntry['summary']): boolean {
  if (!checkedWrite(recordKey(a.id), JSON.stringify(a))) return false
  const { entries, readable } = readIndex()
  // Never overwrite an index we couldn't read: the records stay findable through unindexedIds.
  if (!readable) return false
  const next = [indexEntry(a, summary), ...entries.filter((e) => e.id !== a.id)]
  return checkedWrite(INDEX_KEY, JSON.stringify(next))
}

export type SaveState = 'saved' | 'failed' | 'unsaved'

/**
 * An attempt held in memory and saved on every change. A failed save keeps
 * the in-memory attempt (nothing is lost while the page is open) and reports
 * 'failed' until a later save succeeds.
 */
export function useAttempt(initial: Attempt, summarize: (a: Attempt) => IndexEntry['summary'], initialState: SaveState = 'saved') {
  const [attempt, setAttempt] = useState(initial)
  const [saveState, setSaveState] = useState<SaveState>(initialState)
  const summarizeRef = useRef(summarize)
  useEffect(() => {
    summarizeRef.current = summarize
  })
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    setSaveState(saveAttempt(attempt, summarizeRef.current(attempt)) ? 'saved' : 'failed')
  }, [attempt])
  const update = useCallback((change: (a: Attempt) => Attempt) => setAttempt((a) => change(a)), [])
  const current = useRef(attempt)
  // A layout effect: it runs before any child's passive effects, so a child
  // that starts work in an effect (auto-marking on submit) sees this render's attempt.
  useLayoutEffect(() => {
    current.current = attempt
  })
  /** The latest attempt, for async callbacks that must check they are still current. */
  const latest = useCallback(() => current.current, [])
  return { attempt, update, saveState, latest }
}

// --- export ------------------------------------------------------------------

export function downloadJson(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Every owner record on this device, readable or not, for safekeeping. */
export function exportEverything() {
  const records: Record<string, unknown> = {}
  try {
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i)
      if (key?.startsWith(`${NS}:`)) {
        const raw = window.localStorage.getItem(key)
        try {
          records[key] = raw === null ? null : JSON.parse(raw)
        } catch {
          records[key] = raw
        }
      }
    }
  } catch {
    // Partial export is still useful.
  }
  downloadJson(`topicalpaper-owner-history-${new Date().toISOString().slice(0, 10)}.json`, { exportedAt: new Date().toISOString(), records })
}

// --- drafting ----------------------------------------------------------------

/** Removes drawings: they stay on the device and are never sent for marking. */
export function forMarking(answers: QuestionAnswers): Record<string, { text?: string; final?: string; blanks?: string[]; slots?: string[] }> {
  return Object.fromEntries(
    Object.entries(answers).map(([partId, a]) => {
      const out: { text?: string; final?: string; blanks?: string[]; slots?: string[] } = {}
      if (typeof a.text === 'string') out.text = a.text
      if (typeof a.final === 'string') out.final = a.final
      if (Array.isArray(a.blanks)) out.blanks = Array.from(a.blanks, (s) => s ?? '')
      if (Array.isArray(a.slots)) out.slots = Array.from(a.slots, (s) => s ?? '')
      return [partId, out]
    }),
  )
}
