// Types for marking.mjs, shared with the owner app (web/owner).

export const REQUEST_SCHEMA: 'topicalpaper-mark-request/v1'
export const RESULT_SCHEMA: 'topicalpaper-marking/v1'
export const FEEDBACK_SCHEMA: 'topicalpaper-feedback/v1'
export const PART_STATUSES: readonly PartStatus[]
export const POINT_DECISIONS: readonly PointDecision[]
export const LIMITS: { requestBytes: number; fieldChars: number; listItems: number; parts: number }

/** As PartAnswer in web/src/practice/answers.ts, minus drawings. */
export type MarkAnswer = { text?: string; final?: string; blanks?: string[]; slots?: string[] }

export type MarkRequest = {
  schema: 'topicalpaper-mark-request/v1'
  attemptId: string
  answerRevision: number
  markingRunId: string
  subject: string
  questionId: string
  /** Parts to mark; null or absent means every eligible part. */
  parts: string[] | null
  /** Every part's answer, so earlier parts give context. */
  answers: Record<string, MarkAnswer>
}

export type PartStatus = 'marked' | 'manual' | 'needs_review' | 'error'
export type PointDecision = 'counted' | 'missed' | 'capped' | 'blocked' | 'uncertain'

export type ResultPoint = {
  id: string
  /** Mark-scheme code, e.g. "M1", "A1", "B1", "C1". */
  code: string | null
  criterion: string
  maxMarks: number
  /** Integer award; null while uncertain. */
  awarded: number | null
  decision: PointDecision
  /** Why a point is blocked/capped/implied: point ids and group ids it depends on. */
  rule: { requires: string[]; impliedBy: string[]; group: string | null; impliedCredit: boolean } | null
  /** How the decision was made. */
  method: 'jev' | 'luna' | 'numeric' | 'empty' | 'rule'
  /** Words copied from the learner's answer, or null. */
  evidence: string | null
  comment: string | null
}

export type PartError = {
  code: 'provider_unavailable' | 'provider_invalid' | 'rubric_missing' | 'rubric_unreviewed' | 'rubric_mismatch' | 'rubric_invalid' | 'limit_reached' | 'missing_answer' | 'internal'
  message: string
}

export type ResultPart = {
  partId: string
  label: string
  status: PartStatus
  /** "points" for point-based parts; manual parts say why they are manual. */
  mode: 'points' | 'levels' | 'manual'
  manualReason: 'graph' | 'drawing' | 'visual_context' | 'levels_not_evaluated' | 'no_rubric_points' | null
  score: number | null
  /** Marks already certain while some decisions are unresolved. */
  confirmedScore: number | null
  maxScore: number
  points: ResultPoint[]
  groups: { id: string; max: number; pointIds: string[] }[]
  comment: string | null
  nextTime: string | null
  error: PartError | null
}

export type MarkResult = {
  schema: 'topicalpaper-marking/v1'
  attemptId: string
  answerRevision: number
  markingRunId: string
  questionId: string
  resultRevision: number
  rubric: { version: number; reviewedAt: string; hash: string } | null
  models: { judge: string | null; reasoner: string | null }
  markedAt: string
  parts: ResultPart[]
  diagnostics: MarkDiagnostics
}

export type ProviderCall = {
  provider: 'jev' | 'luna'
  purpose: string
  requestedModel: string
  respondedModel: string | null
  ms: number
  ok: boolean
  status: number | null
  error: string | null
  usage: Record<string, number> | null
  /** Raw answer from the provider (bounded). */
  raw: unknown
}

export type MarkDiagnostics = {
  promptVersion: string
  thresholds: { award: number; deny: number; evaluated: boolean }
  calls: ProviderCall[]
  /** What the judge saw, per part (bounded). */
  inputs: Record<string, unknown>
  /** Jev's probability per point: not a probability that the mark is right. */
  probabilities: Record<string, number>
  totalMs: number
  costUsd: number | null
  rubricStatus: string
  escalationFailed?: boolean
  problems?: string[]
}

export type FeedbackRequest = {
  schema: 'topicalpaper-feedback/v1'
  attemptId: string
  answerRevision: number
  /** The marking state the feedback is about; feedback for an older one is stale. */
  markingRevision: number
  subject: string
  questionId: string
  answers: Record<string, MarkAnswer>
  /** Effective decisions after the owner's corrections. */
  parts: { partId: string; score: number | null; overridden: boolean; points: { id: string; awarded: number | null; decision: PointDecision }[] }[]
}

export type FeedbackResult = {
  schema: 'topicalpaper-feedback/v1'
  attemptId: string
  answerRevision: number
  markingRevision: number
  questionId: string
  parts: { partId: string; comment: string; nextTime: string; points: { id: string; comment: string; evidence: string | null }[] }[]
  model: string | null
  generatedAt: string
  diagnostics: { calls: ProviderCall[] }
}

export function isUuid(v: unknown): v is string
export function isQuestionId(v: unknown): v is string
export function isPartId(v: unknown): v is string
export function readPartAnswer(value: unknown): [MarkAnswer, null] | [null, string]
export function readMarkRequest(body: unknown): { ok: true; value: MarkRequest } | { ok: false; problems: string[] }
export function answerIsEmpty(answer: MarkAnswer | undefined): boolean
export function validateResult(result: unknown, options?: { maxima?: Record<string, number> | null; answers?: Record<string, MarkAnswer> | null }): string[]
export function evidenceInAnswer(evidence: string, answer: MarkAnswer | undefined): boolean
export function readFeedbackRequest(body: unknown): { ok: true; value: FeedbackRequest } | { ok: false; problems: string[] }
