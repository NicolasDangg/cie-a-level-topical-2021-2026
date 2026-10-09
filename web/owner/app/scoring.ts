import type { PointDecision, ResultPart, ResultPoint } from '../../../server/contract/marking.mjs'
import { applyRules, type Judgment } from '../../../server/marking/rules.mjs'
import type { Attempt, IndexEntry, QuestionMarking, QuestionSnapshot } from './attempts'

// Effective marks: the AI's original result with the owner's corrections on
// top. The original is never changed.
//
//   direct part override  > the part score is the owner's number;
//   point corrections     > re-run through the same rules as the server
//                            (dependencies, groups, the part maximum), so a
//                            correction that a rule cancels is explained,
//                            not silently dropped;
//   manual parts          > the owner's self-mark (graphs, drawings, levels).

export type EffectivePoint = ResultPoint & { aiDecision: PointDecision; aiAwarded: number | null; corrected: boolean; note: string | null }

export type EffectivePart = {
  partId: string
  label: string
  maxScore: number
  kind: 'ai' | 'manual' | 'unresolved' | 'error' | 'unmarked'
  ai: ResultPart | null
  /** The AI's own score, when it gave one. */
  aiScore: number | null
  /** The score that counts, or null while the part is not fully marked. */
  score: number | null
  overridden: boolean
  corrected: boolean
  points: EffectivePoint[]
}

/** Parts that are always self-marked, before any AI result exists. */
export const isDrawnPart = (kind: string) => kind === 'diagram'

/** Credit the AI's judgment implies, before rules: what the point itself earned. */
function aiJudgment(p: ResultPoint): Judgment {
  if (p.decision === 'uncertain') return 'unsure'
  if (p.decision === 'missed') return 'no'
  // Credit that came only from another point's implication is re-derived by the rules.
  if (p.rule?.impliedCredit) return 'no'
  return 'yes' // counted, capped, blocked: the point itself was judged earned
}

function explain(p: EffectivePoint, part: ResultPart): string | null {
  if (!p.corrected) return null
  if (p.decision === 'blocked') return `You credited this, but it depends on ${p.rule?.requires.join(', ')}, which is not credited, so it can't count.`
  if (p.decision === 'capped') {
    const group = part.groups.find((g) => g.pointIds.includes(p.id))
    return group && group.id === p.rule?.group ? `You credited this, but at most ${group.max} mark${group.max === 1 ? '' : 's'} can come from its group.` : 'You credited this, but the part is already at its maximum.'
  }
  return null
}

export function effectivePart(qp: { partId: string; label: string; marks: number; kind: string }, m: QuestionMarking | undefined): EffectivePart {
  const saved = m?.ai[qp.partId]?.result ?? null
  const correction = m?.corrections[qp.partId]
  const self = m?.selfMarks[qp.partId]
  const base = { partId: qp.partId, label: qp.label, maxScore: qp.marks, ai: saved, aiScore: saved?.status === 'marked' ? saved.score : null, overridden: false, corrected: false, points: [] as EffectivePoint[] }

  if (saved?.status === 'manual' || (!saved && isDrawnPart(qp.kind))) return { ...base, kind: 'manual', score: self?.score ?? null }
  if (correction?.override) {
    return { ...base, kind: saved ? 'ai' : 'unmarked', score: correction.override.score, overridden: true, corrected: true, points: (saved?.points ?? []).map((p) => ({ ...p, aiDecision: p.decision, aiAwarded: p.awarded, corrected: false, note: null })) }
  }
  if (!saved) return { ...base, kind: m?.errors[qp.partId] ? 'error' : 'unmarked', score: null }
  if (!saved.points.length) return { ...base, kind: saved.status === 'error' ? 'error' : 'unresolved', score: saved.status === 'marked' ? saved.score : null }

  const corrections = correction?.points ?? {}
  const raw: Record<string, Judgment> = {}
  for (const p of saved.points) raw[p.id] = p.id in corrections ? (corrections[p.id].awarded > 0 ? 'yes' : 'no') : aiJudgment(p)
  const applied = applyRules(
    { maxMarks: saved.maxScore, points: saved.points.map((p) => ({ id: p.id, marks: p.maxMarks, requires: p.rule?.requires ?? [], impliedBy: p.rule?.impliedBy ?? [] })), groups: saved.groups },
    raw,
  )
  const points = saved.points.map((p) => {
    const a = applied.points.find((x) => x.id === p.id)!
    const point: EffectivePoint = {
      ...p,
      awarded: a.awarded,
      decision: a.decision,
      rule: p.rule ? { ...p.rule, impliedCredit: a.implied } : null,
      aiDecision: p.decision,
      aiAwarded: p.awarded,
      corrected: p.id in corrections,
      note: null,
    }
    point.note = explain(point, saved)
    return point
  })
  const corrected = Object.keys(corrections).length > 0
  return { ...base, kind: applied.status === 'marked' ? 'ai' : 'unresolved', score: applied.score, corrected, points }
}

export function questionParts(snapshot: QuestionSnapshot, m: QuestionMarking | undefined) {
  return snapshot.parts.map((p) => effectivePart(p, m))
}

/** Totals over every part of a submitted attempt, counting only effective marks. */
export function attemptSummary(a: Attempt): IndexEntry['summary'] {
  if (!a.snapshot) return null
  let got = 0
  let max = 0
  let markedParts = 0
  let totalParts = 0
  for (const qid of a.questionIds) {
    const snap = a.snapshot.questions[qid]
    if (!snap) continue
    for (const part of questionParts(snap, a.marking[qid])) {
      totalParts++
      max += part.maxScore
      if (part.score !== null) {
        markedParts++
        got += part.score
      }
    }
  }
  return { got, max, markedParts, totalParts }
}

/** The decisions feedback should explain: effective, after corrections. */
export function feedbackParts(snapshot: QuestionSnapshot, m: QuestionMarking) {
  return questionParts(snapshot, m)
    .filter((p) => p.ai?.mode === 'points' && p.points.length > 0 && (p.score !== null || p.overridden))
    .map((p) => ({ partId: p.partId, score: p.score, overridden: p.overridden, points: p.points.map((x) => ({ id: x.id, awarded: x.awarded, decision: x.decision })) }))
}
