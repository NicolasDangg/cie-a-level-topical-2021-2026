import type { ExtractedQuestion } from '../../src/content/types'
import type { QuestionMarking } from './attempts'
import { effectivePart, type EffectivePart, type EffectivePoint } from './scoring'

// How a part's marking reads: status, score line, mark points.

const STATUS: Record<EffectivePart['kind'], { label: string; tone: string }> = {
  ai: { label: 'Marked', tone: 'border-ink text-ink' },
  manual: { label: 'Self-marked', tone: 'border-accent text-accent' },
  unresolved: { label: 'Needs your check', tone: 'border-flag text-flag' },
  error: { label: 'Marking failed', tone: 'border-mark text-mark' },
  unmarked: { label: 'Not marked yet', tone: 'border-rule-strong text-ink-muted' },
}

export function StatusBadge({ part }: { part: EffectivePart }) {
  const s = part.overridden ? { label: 'Your score', tone: 'border-ink text-ink' } : part.kind === 'manual' && part.score === null ? { label: 'Mark it yourself', tone: 'border-accent text-accent' } : STATUS[part.kind]
  return <span className={`inline-flex h-6 items-center rounded-full border px-2 text-xs ${s.tone}`}>{s.label}</span>
}

/** "Your score: 2/2 · AI originally awarded 1/2", or what is still missing. */
export function scoreText(part: EffectivePart): string {
  const max = part.maxScore
  if (part.score === null) {
    if (part.kind === 'unresolved' && part.ai?.confirmedScore != null) return `Not final: ${part.ai.confirmedScore}/${max} certain so far`
    return part.kind === 'manual' ? `—/${max}: mark it against the official scheme` : `—/${max}`
  }
  const own = part.overridden || part.corrected || part.kind === 'manual'
  const ai = part.aiScore !== null && part.aiScore !== part.score ? ` · AI originally awarded ${part.aiScore}/${max}` : part.ai && part.ai.status !== 'marked' && part.kind !== 'manual' ? ' · AI left this unresolved' : ''
  return `${own ? 'Your score' : 'Score'}: ${part.score}/${max}${ai}`
}

const DECISION: Record<EffectivePoint['decision'], { label: string; tone: string }> = {
  counted: { label: 'Credited', tone: 'bg-ink text-desk' },
  missed: { label: 'Not credited', tone: 'border border-rule-strong text-ink-muted' },
  capped: { label: 'Over the limit', tone: 'border border-flag text-flag' },
  blocked: { label: 'Blocked', tone: 'border border-flag text-flag' },
  uncertain: { label: 'Unsure', tone: 'border border-dashed border-flag text-flag' },
}

const METHOD: Record<string, string> = { jev: 'judged', luna: 'checked by the reasoning model', numeric: 'compared numerically', empty: 'no answer', rule: 'implied by another mark' }

export function PointList({
  part,
  editable = false,
  onCorrect,
  corrections = {},
  feedback,
}: {
  part: EffectivePart
  editable?: boolean
  onCorrect?: (pointId: string, awarded: number | null) => void
  /** The owner's own award per point (what they chose, before rules apply). */
  corrections?: Record<string, { awarded: number }>
  feedback?: Record<string, { comment: string; evidence: string | null }>
}) {
  return (
    <ul className="m-0 flex list-none flex-col gap-2 p-0">
      {part.points.map((p) => {
        const d = DECISION[p.decision]
        const fb = feedback?.[p.id]
        const evidence = fb?.evidence ?? p.evidence
        return (
          <li key={p.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 rounded-md border border-rule px-3 py-2">
            <span className="font-mono text-xs text-ink-muted">
              {p.code ?? '·'}
              <span className="block">
                {p.awarded ?? '?'}/{p.maxMarks}
              </span>
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`inline-flex h-5 items-center rounded-full px-2 text-[11px] ${d.tone}`}>{d.label}</span>
                <span className="text-sm">{p.criterion}</span>
              </div>
              {evidence && <blockquote className="m-0 mt-1 border-l-2 border-rule-strong pl-2 text-sm text-[var(--color-answer)]">“{evidence}”</blockquote>}
              {(fb?.comment ?? p.comment) && <p className="m-0 mt-1 text-xs text-ink-muted">{fb?.comment ?? p.comment}</p>}
              <p className="m-0 mt-0.5 text-[11px] text-ink-faint">
                {p.corrected ? `Corrected by you · AI: ${DECISION[p.aiDecision].label.toLowerCase()}` : METHOD[p.method] ?? p.method}
              </p>
              {p.note && <p className="m-0 mt-1 text-xs text-flag">{p.note}</p>}
              {editable && onCorrect && (
                <div role="radiogroup" aria-label={`Your mark for ${p.code ?? p.id}: ${p.criterion}`} className="mt-2 flex flex-wrap items-center gap-1">
                  {[0, p.maxMarks].map((v) => {
                    const on = corrections[p.id]?.awarded === v
                    return (
                      <button
                        key={v}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => onCorrect(p.id, v)}
                        className={`h-7 min-w-14 rounded-md border px-2 text-xs ${on ? 'border-mark bg-mark text-paper' : 'border-rule-strong text-ink hover:bg-desk'}`}
                      >
                        {v === 0 ? 'Not earned' : `Earned (${v})`}
                      </button>
                    )
                  })}
                  {p.corrected && (
                    <button type="button" onClick={() => onCorrect(p.id, null)} className="h-7 px-2 text-xs text-ink-muted underline">
                      Use AI decision
                    </button>
                  )}
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** A compact view of one question's marking, under the question while practising. */
export function PartSummaryList({ question, marking }: { question: ExtractedQuestion; marking: QuestionMarking }) {
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {question.parts.map((qp) => {
        const part = effectivePart(qp, marking)
        const error = marking.errors[qp.partId]
        return (
          <li key={qp.partId} className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-medium">{qp.label || 'Answer'}</span>
              <StatusBadge part={part} />
              <span className="text-sm">{scoreText(part)}</span>
            </div>
            {error && !part.ai && <p className="m-0 text-xs text-mark">{error.message}</p>}
            {part.ai?.error && <p className="m-0 text-xs text-ink-muted">{part.ai.error.message}</p>}
            {part.points.length > 0 && <PointList part={part} />}
          </li>
        )
      })}
    </ul>
  )
}
