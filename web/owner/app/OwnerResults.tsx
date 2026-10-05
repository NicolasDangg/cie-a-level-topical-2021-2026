import { BookOpenCheck, Download, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import { CropSheet } from '../../src/components/question-card/CropSheet'
import type { ExtractedQuestion, TopicFile } from '../../src/content/types'
import { setHref } from '../../src/practice/data'
import { MarkPicker, PartAnswerView } from '../../src/practice/ResultParts'
import { downloadJson, type Attempt, type QuestionMarking } from './attempts'
import { attemptUsage, autoMarkOnOpen, changeMarking, mergeFeedback, partsToMark, requestFeedback } from './marking'
import type { AttemptProps } from './OwnerDraft'
import { OwnerShell } from './OwnerShell'
import { PointList, StatusBadge, scoreText } from './PartViews'
import { ResponseButton } from './ResponsePanel'
import { SaveStatus } from './SaveStatus'
import { attemptSummary, effectivePart, questionParts, type EffectivePart } from './scoring'
import { OwnerApiError, useSession } from './session'
import { useMarker } from './useMarker'

/** A submitted attempt: marking, corrections, feedback. Answers are the submitted snapshot. */
export function OwnerResults({ attempt, update, latest, saveState, topic, questions }: AttemptProps) {
  const navigate = useNavigate()
  const marker = useMarker('results', update, latest)
  const summary = attemptSummary(attempt)!
  const aiTotal = questions.reduce((s, q) => s + questionParts(attempt.snapshot!.questions[q.id] ?? snapshotOf(q), attempt.marking[q.id]).reduce((t, p) => t + (p.aiScore ?? 0), 0), 0)
  const complete = summary.markedParts === summary.totalParts
  const failed = questions.filter((q) => Object.keys(attempt.marking[q.id]?.errors ?? {}).length > 0)

  // Test mode marks on submission.
  useEffect(() => {
    if (autoMarkOnOpen.delete(attempt.id)) void marker.markAll(questions)
  }, [attempt.id, marker, questions])

  const retry = () => navigate(`${setHref({ subject: attempt.subject, topic: attempt.topic, ids: attempt.questionIds, mode: attempt.mode })}&fresh=1`)

  return (
    <OwnerShell title={`${attempt.topicLabel} · results`}>
      <main id="main" className="mx-auto max-w-[72rem] px-4 pb-24 pt-8 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="m-0 text-sm text-ink-muted">
              {attempt.topicLabel} · {attempt.subject} · {attempt.mode === 'test' ? 'Test' : 'Practice'} · submitted {new Date(attempt.submittedAt!).toLocaleString()}
              {attempt.imported && ' · started from imported practice answers'}
            </p>
            <h1 className="m-0 mt-1 text-3xl font-semibold tracking-tight">Results</h1>
          </div>
          <div className="text-right">
            <p className="m-0 font-mono text-mark" aria-label={`${summary.got} out of ${summary.max} marks${complete ? '' : ' so far'}`}>
              <span className="text-5xl">{summary.got}</span>
              <span className="text-2xl">/{summary.max}</span>
            </p>
            <p className="m-0 text-sm text-ink-muted">
              {complete ? 'Every part marked' : `Partial total: ${summary.markedParts} of ${summary.totalParts} parts marked, ${summary.totalParts - summary.markedParts} pending`}
              {aiTotal !== summary.got && ` · AI's own marks: ${aiTotal}`}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => marker.markAll(questions)} disabled={!!marker.progress} className="h-10 rounded-md bg-ink px-4 text-sm font-medium text-desk disabled:opacity-60">
            {marker.progress ? `Marking ${marker.progress.done} of ${marker.progress.total} questions…` : failed.length ? 'Mark set (retries failed parts)' : 'Mark set'}
          </button>
          <button type="button" onClick={retry} className="inline-flex h-10 items-center gap-2 rounded-md border border-ink px-4 text-sm">
            <RotateCcw size={14} aria-hidden /> Retry as new attempt
          </button>
          <button type="button" onClick={() => downloadJson(`attempt-${attempt.id}.json`, attempt)} className="inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm text-ink-muted hover:text-ink">
            <Download size={14} aria-hidden /> Export
          </button>
          <span className="flex-1" />
          <UsageNote attempt={attempt} />
          <SaveStatus state={saveState} attempt={attempt} inline />
        </div>
        <p role="status" className="sr-only">
          {marker.progress ? `Marking ${marker.progress.done} of ${marker.progress.total}` : ''}
        </p>

        <div className="mt-6 flex flex-col gap-6">
          {questions.map((q, i) => (
            <QuestionResult key={q.id} number={i + 1} question={q} meta={topic.questions.find((x) => x.id === q.id)} attempt={attempt} update={update} latest={latest} marker={marker} />
          ))}
        </div>
      </main>
    </OwnerShell>
  )
}

const snapshotOf = (q: ExtractedQuestion) => ({ marksTotal: q.marks_total, parts: q.parts.map((p) => ({ partId: p.partId, label: p.label, marks: p.marks, kind: p.kind })) })

function QuestionResult({
  number,
  question: q,
  meta,
  attempt,
  update,
  latest,
  marker,
}: {
  number: number
  question: ExtractedQuestion
  meta: TopicFile['questions'][number] | undefined
  attempt: Attempt
  update: AttemptProps['update']
  latest: AttemptProps['latest']
  marker: ReturnType<typeof useMarker>
}) {
  const { api } = useSession()
  const [showScheme, setShowScheme] = useState(false)
  const [checking, setChecking] = useState(false)
  const [feedbackState, setFeedbackState] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null })
  const snap = attempt.snapshot!.questions[q.id] ?? snapshotOf(q)
  const m = attempt.marking[q.id]
  const parts = questionParts(snap, m)
  const answers = attempt.snapshot!.answers[q.id] ?? {}
  const got = parts.reduce((s, p) => s + (p.score ?? 0), 0)
  const pending = parts.filter((p) => p.score === null).length
  const ms = meta?.answer
  const scheme =
    ms?.status === 'available'
      ? ms.image_paths.map((src, i) => <CropSheet key={src} src={src} alt={`Official mark scheme for ${q.id}, page ${ms.source_pages[i] ?? i + 1}`} sourcePdfUrl={ms.mark_scheme_url ?? meta?.source_pdf_url ?? ''} sourcePage={ms.source_pages[i]} />)
      : [<p key="none" className="m-0 text-sm text-ink-muted">The official mark scheme for this question isn't available.</p>]

  const todo = partsToMark(attempt, 'results', q)
  const feedbackStale = m?.feedback && m.feedback.basedOn !== m.revision
  const canFeedback = !!m && parts.some((p) => p.ai?.mode === 'points' && p.points.length > 0 && (p.score !== null || p.overridden))

  const getFeedback = async () => {
    const current = latest().marking[q.id]
    if (!current || feedbackState.busy) return
    setFeedbackState({ busy: true, error: null })
    try {
      const fb = await requestFeedback(api, latest(), q, current)
      // Feedback about an older marking revision is dropped, not shown as current.
      const stale = latest().marking[q.id]?.revision !== fb.markingRevision
      if (!stale) update((a) => mergeFeedback(a, q, fb) ?? a)
      setFeedbackState({ busy: false, error: stale ? 'Your marks changed while feedback was being written. Update it again.' : null })
    } catch (err) {
      if (err instanceof OwnerApiError && err.status === 401) return
      setFeedbackState({ busy: false, error: err instanceof Error ? err.message : 'Feedback failed.' })
    }
  }

  const fbFor = (partId: string) => m?.feedback?.result.parts.find((p) => p.partId === partId)

  return (
    <section aria-labelledby={`q-${q.id}`} className="rounded-lg border border-rule bg-paper shadow-sheet">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-rule px-5 py-3">
        <span className="inline-flex h-7 min-w-7 items-center justify-center rounded-md bg-ink px-1.5 font-mono text-sm text-desk">{number}</span>
        <h2 id={`q-${q.id}`} className="m-0 font-mono text-sm font-medium">
          {q.id}
        </h2>
        {meta && (
          <span className="text-sm text-ink-muted">
            {meta.session} {meta.year} · Paper {meta.variant} · Q{meta.question_number}
          </span>
        )}
        <span className="ml-auto font-mono text-sm text-mark">
          {got}/{q.marks_total}
          {pending > 0 && <span className="ml-1 text-xs text-ink-muted">({pending} pending)</span>}
        </span>
      </header>

      <div className="flex flex-col gap-5 p-5">
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setShowScheme((s) => !s)} aria-expanded={showScheme} className="inline-flex h-9 items-center gap-2 rounded-md border border-rule-strong px-3 text-sm">
            <BookOpenCheck size={14} aria-hidden /> {showScheme ? 'Hide official scheme' : 'View official scheme'}
          </button>
          <button type="button" onClick={() => setChecking((c) => !c)} aria-pressed={checking} className="h-9 rounded-md border border-rule-strong px-3 text-sm">
            {checking ? 'Done checking' : 'Check marking'}
          </button>
          <button type="button" onClick={() => marker.mark(q)} disabled={marker.busy[q.id] || todo.length === 0} className="h-9 rounded-md border border-rule-strong px-3 text-sm disabled:opacity-60">
            {marker.busy[q.id] ? 'Marking…' : todo.length === 0 ? 'Marked' : m && Object.keys(m.errors).length ? 'Retry failed parts' : 'Mark this question'}
          </button>
          {canFeedback && (
            <button type="button" onClick={getFeedback} disabled={feedbackState.busy} className="h-9 rounded-md border border-rule-strong px-3 text-sm disabled:opacity-60">
              {feedbackState.busy ? 'Writing feedback…' : m?.feedback ? 'Update feedback' : 'Get feedback'}
            </button>
          )}
          <ResponseButton question={q} marking={m} />
        </div>
        {feedbackState.error && (
          <p role="alert" className="m-0 text-sm text-mark">
            {feedbackState.error}
          </p>
        )}
        {feedbackStale && <p className="m-0 text-sm text-flag">The feedback below is based on earlier marking. Update it to match the current marks.</p>}
        {showScheme && <div className="flex flex-col gap-3">{scheme}</div>}

        <ol className="m-0 flex list-none flex-col gap-5 p-0">
          {q.parts.map((qp, index) => (
            <PartBlock
              key={qp.partId}
              question={q}
              index={index}
              part={parts.find((p) => p.partId === qp.partId) ?? effectivePart(qp, m)}
              marking={m}
              answer={answers[qp.partId]}
              checking={checking}
              scheme={scheme}
              feedback={fbFor(qp.partId)}
              update={update}
            />
          ))}
        </ol>
      </div>
    </section>
  )
}

function PartBlock({
  question,
  index,
  part,
  marking: m,
  answer,
  checking,
  scheme,
  feedback,
  update,
}: {
  question: ExtractedQuestion
  index: number
  part: EffectivePart
  marking: QuestionMarking | undefined
  answer: Parameters<typeof PartAnswerView>[0]['answer']
  checking: boolean
  scheme: React.ReactNode[]
  feedback: { comment: string; nextTime: string; points: { id: string; comment: string; evidence: string | null }[] } | undefined
  update: AttemptProps['update']
}) {
  const qid = question.id
  const label = part.label || 'Answer'
  const correction = m?.corrections[part.partId]
  const error = m?.errors[part.partId]

  const setPoint = (pointId: string, awarded: number | null) =>
    update((a) =>
      changeMarking(a, qid, (mm) => {
        const c = (mm.corrections[part.partId] ??= { source: 'user', points: {}, override: null })
        if (awarded === null) delete c.points[pointId]
        else c.points[pointId] = { awarded, at: Date.now() }
      }),
    )
  const setOverride = (score: number) =>
    update((a) =>
      changeMarking(a, qid, (mm) => {
        const c = (mm.corrections[part.partId] ??= { source: 'user', points: {}, override: null })
        c.override = { score: Math.max(0, Math.min(part.maxScore, Math.round(score))), at: Date.now() }
      }),
    )
  const setSelf = (score: number) => update((a) => changeMarking(a, qid, (mm) => void (mm.selfMarks[part.partId] = { score: Math.max(0, Math.min(part.maxScore, score)), at: Date.now() })))
  const reset = () =>
    update((a) =>
      changeMarking(a, qid, (mm) => {
        delete mm.corrections[part.partId]
        // A self-marked part has no AI mark to return to: resetting clears the self-mark.
        delete mm.selfMarks[part.partId]
      }),
    )
  const changed = !!correction || (part.kind === 'manual' && !!m?.selfMarks[part.partId])

  return (
    <li className="flex flex-col gap-3 border-b border-rule pb-5 last:border-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm font-medium">
          {label} <span className="font-normal text-ink-muted">[{part.maxScore}]</span>
        </span>
        <StatusBadge part={part} />
        <span className="text-sm">{scoreText(part)}</span>
        {changed && (
          <button type="button" onClick={reset} className="ml-auto h-8 rounded-md px-2 text-xs text-ink-muted underline hover:text-ink">
            {part.kind === 'manual' ? 'Clear self-mark' : 'Reset to AI marking'}
          </button>
        )}
      </div>

      {part.kind === 'manual' ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-2">
            <p className="m-0 text-xs font-medium uppercase tracking-wide text-ink-muted">Your answer</p>
            <PartAnswerView question={question} index={index} answer={answer} />
            <p className="m-0 text-sm text-ink-muted">{part.ai?.comment ?? 'Mark this part yourself against the official scheme.'}</p>
            <MarkPicker label={`${label} (self-mark)`} max={part.maxScore} value={m?.selfMarks[part.partId]?.score} onChange={setSelf} />
          </div>
          <div className="flex flex-col gap-2">
            <p className="m-0 text-xs font-medium uppercase tracking-wide text-ink-muted">Official mark scheme</p>
            {scheme}
          </div>
        </div>
      ) : (
        <>
          <PartAnswerView question={question} index={index} answer={answer} />
          {part.overridden && <p className="m-0 text-xs text-flag">You set this part's score directly; the mark points below may no longer add up to it.</p>}
          {part.points.length > 0 && <PointList part={part} editable={checking} onCorrect={setPoint} corrections={correction?.points} feedback={feedback ? Object.fromEntries(feedback.points.map((p) => [p.id, p])) : undefined} />}
          {(part.ai?.error || (error && !part.ai)) && (
            <p className="m-0 text-sm text-mark">{part.ai?.error?.message ?? error?.message}</p>
          )}
          {(feedback?.comment || part.ai?.comment) && <p className="m-0 text-sm">{feedback?.comment ?? part.ai?.comment}</p>}
          {feedback?.nextTime && (
            <p className="m-0 rounded-md bg-surface px-3 py-2 text-sm">
              <span className="font-medium">Next time: </span>
              {feedback.nextTime}
            </p>
          )}
          {checking && (
            <div className="flex flex-wrap items-center gap-3 rounded-md border border-dashed border-rule-strong px-3 py-2">
              <span className="text-sm">Set the part score yourself (overrides the points):</span>
              <MarkPicker label={`${label} part score`} max={part.maxScore} value={correction?.override?.score} onChange={setOverride} />
            </div>
          )}
        </>
      )}
    </li>
  )
}

function UsageNote({ attempt }: { attempt: Attempt }) {
  const u = attemptUsage(attempt)
  if (!u.calls) return null
  return (
    <span className="text-xs text-ink-muted">
      Marking cost for this attempt: ${u.costUsd.toFixed(4)} reported over {u.calls} provider call{u.calls === 1 ? '' : 's'}
    </span>
  )
}
