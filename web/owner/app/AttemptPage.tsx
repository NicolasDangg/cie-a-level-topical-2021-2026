import { useMemo } from 'react'
import { Link, useParams } from 'react-router'
import { PageError, PageLoading } from '../../src/components/AppShell'
import { useSetData } from '../../src/practice/SetPage'
import { downloadJson, loadAttempt, useAttempt, type Attempt } from './attempts'
import { OwnerDraft } from './OwnerDraft'
import { OwnerResults } from './OwnerResults'
import { OwnerShell } from './OwnerShell'
import { attemptSummary } from './scoring'

export function AttemptPage() {
  const { id = '' } = useParams()
  const loaded = useMemo(() => loadAttempt(id), [id])
  if (!loaded.ok)
    return (
      <OwnerShell title="Saved set">
        <main id="main" className="mx-auto max-w-[40rem] px-4 py-10">
          <h1 className="m-0 text-2xl font-semibold">This saved set can't be opened</h1>
          <p className="text-sm text-ink-muted">{loaded.reason} The record has not been changed or deleted.</p>
          <div className="mt-4 flex gap-2">
            {loaded.raw !== null && (
              <button type="button" onClick={() => downloadJson(`attempt-${id}-raw.json`, { id, raw: loaded.raw })} className="h-10 rounded-md border border-ink px-4 text-sm">
                Export the raw record
              </button>
            )}
            <Link to="/" className="inline-flex h-10 items-center rounded-md px-4 text-sm text-ink">
              Back to saved sets
            </Link>
          </div>
        </main>
      </OwnerShell>
    )
  return <AttemptView key={id} initial={loaded.attempt} />
}

/** A loaded attempt: the draft screen until submitted, then its results. */
export function AttemptView({ initial, startedUnsaved = false }: { initial: Attempt; startedUnsaved?: boolean }) {
  const store = useAttempt(initial, attemptSummary, startedUnsaved ? 'unsaved' : 'saved')
  const { attempt } = store
  const spec = useMemo(() => ({ subject: attempt.subject, topic: attempt.topic, ids: attempt.questionIds, mode: attempt.mode }), [attempt.subject, attempt.topic, attempt.questionIds, attempt.mode])
  const data = useSetData(spec)
  if (data.status === 'loading') return <PageLoading label="Loading the set" />
  if (data.status === 'error')
    return (
      <OwnerShell title={attempt.topicLabel}>
        <main id="main">
          <PageError title="This set's questions didn't load" detail="Your saved answers are safe on this device. Check your connection and try again." onRetry={data.retry} />
        </main>
      </OwnerShell>
    )
  const props = { ...store, topic: data.data.topic, questions: data.data.questions }
  return attempt.submittedAt ? <OwnerResults {...props} /> : <OwnerDraft {...props} />
}
