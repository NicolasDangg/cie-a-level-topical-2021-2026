import { useCallback, useMemo } from 'react'
import type { ExtractedQuestion, TopicFile } from '../../src/content/types'
import type { PartAnswer, QuestionAnswers, SetState } from '../../src/practice/answers'
import { SetScreen } from '../../src/practice/SetPage'
import type { Attempt, SaveState } from './attempts'
import { autoMarkOnOpen, partsToMark } from './marking'
import { PartSummaryList } from './PartViews'
import { SaveStatus } from './SaveStatus'
import { useMarker } from './useMarker'

export type AttemptProps = {
  attempt: Attempt
  update: (change: (a: Attempt) => Attempt) => void
  latest: () => Attempt
  saveState: SaveState
  topic: TopicFile
  questions: ExtractedQuestion[]
}

/** Answering an owner attempt: the public practice screen, with answers kept in the attempt. */
export function OwnerDraft({ attempt, update, latest, saveState, topic, questions }: AttemptProps) {
  const spec = useMemo(() => ({ subject: attempt.subject, topic: attempt.topic, ids: attempt.questionIds, mode: attempt.mode }), [attempt.subject, attempt.topic, attempt.questionIds, attempt.mode])
  const marker = useMarker('practice', update, latest)

  const useAnswers = useCallback(
    (qid: string): [QuestionAnswers, (partId: string, change: Partial<PartAnswer>) => void] => [
      attempt.answers[qid] ?? {},
      (partId, change) =>
        update((a) => {
          if (a.submittedAt) return a // finished answers stay fixed
          const q = a.answers[qid] ?? {}
          return { ...a, answers: { ...a.answers, [qid]: { ...q, [partId]: { ...q[partId], ...change } } }, revisions: { ...a.revisions, [qid]: (a.revisions[qid] ?? 1) + 1 } }
        }),
    ],
    [attempt.answers, update],
  )
  const readAnswers = useCallback((qid: string) => attempt.answers[qid] ?? {}, [attempt.answers])

  const set: SetState = { startedAt: attempt.startedAt, submittedAt: attempt.submittedAt ?? undefined, flagged: attempt.flagged, marks: {} }
  const updateSet = useCallback(
    (change: (s: SetState) => SetState) =>
      update((a) => {
        const next = change({ startedAt: a.startedAt, submittedAt: a.submittedAt ?? undefined, flagged: a.flagged, marks: {} })
        return { ...a, flagged: next.flagged }
      }),
    [update],
  )

  const submit = () => {
    update((a) => {
      if (a.submittedAt) return a
      const now = Date.now()
      const revisions = Object.fromEntries(a.questionIds.map((id) => [id, a.revisions[id] ?? 1]))
      const snapshot = {
        at: now,
        answers: structuredClone(a.answers),
        revisions,
        questions: Object.fromEntries(questions.map((q) => [q.id, { marksTotal: q.marks_total, parts: q.parts.map((p) => ({ partId: p.partId, label: p.label, marks: p.marks, kind: p.kind })) }])),
      }
      // Practice marks about exactly these answers carry over; older ones don't.
      const marking = Object.fromEntries(Object.entries(a.practice).filter(([id, m]) => m.answerRevision === revisions[id]).map(([id, m]) => [id, structuredClone(m)]))
      return { ...a, submittedAt: now, snapshot, marking }
    })
    if (attempt.mode === 'test') autoMarkOnOpen.add(attempt.id)
    window.scrollTo({ top: 0 })
  }

  const practice = attempt.mode === 'practice'
  return (
    <>
      <SetScreen
        spec={spec}
        topic={topic}
        questions={questions}
        set={set}
        updateSet={updateSet}
        useAnswers={useAnswers}
        readAnswers={readAnswers}
        onSubmit={submit}
        leaveHref="/"
        extras={
          practice
            ? (q) => {
                const m = attempt.practice[q.id]
                const stale = m && m.answerRevision !== (attempt.revisions[q.id] ?? 1)
                const todo = partsToMark(attempt, 'practice', q)
                const failed = m && !stale && Object.keys(m.errors).length > 0
                return (
                  <div className="flex flex-col gap-2">
                    <button
                      type="button"
                      onClick={() => marker.mark(q)}
                      disabled={marker.busy[q.id] || todo.length === 0}
                      className="inline-flex h-9 items-center justify-center rounded-md bg-accent text-sm font-medium text-desk disabled:opacity-60"
                    >
                      {marker.busy[q.id] ? 'Marking…' : todo.length === 0 ? 'Marked' : failed ? 'Retry marking' : 'Mark this question'}
                    </button>
                    {stale && <p className="m-0 text-xs text-ink-muted">You changed your answer after it was marked.</p>}
                  </div>
                )
              }
            : undefined
        }
        below={
          practice
            ? (q) => {
                const m = attempt.practice[q.id]
                if (!m || m.answerRevision !== (attempt.revisions[q.id] ?? 1)) return null
                return (
                  <section aria-label="Marking of your current answers" className="mt-6 rounded-md border border-rule bg-paper p-4">
                    <h2 className="m-0 mb-2 text-sm font-semibold">Marking</h2>
                    <PartSummaryList question={q} marking={m} />
                  </section>
                )
              }
            : undefined
        }
      />
      <SaveStatus state={saveState} attempt={attempt} />
    </>
  )
}
