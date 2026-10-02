import { useEffect, useMemo, useRef, useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { PageError, PageLoading } from '../../src/components/AppShell'
import { partIsAnswered, readAnswers } from '../../src/practice/answers'
import { readSetSpec, type SetSpec } from '../../src/practice/data'
import { useSetData } from '../../src/practice/SetPage'
import { newAttempt, saveAttempt, type Attempt } from './attempts'
import { AttemptView } from './AttemptPage'
import { OwnerShell } from './OwnerShell'

// /practice/set?s=…&q=…: every visit starts a new attempt with its own id.
// The public picker links here, so the owner builds sets the same way.
export function NewAttempt() {
  const [params] = useSearchParams()
  const spec = useMemo(() => readSetSpec(params), [params])
  const data = useSetData(spec)
  if (!spec) return <Navigate to="/practice" replace />
  if (data.status === 'loading') return <PageLoading label="Preparing the set" />
  if (data.status === 'error')
    return (
      <OwnerShell title="New set">
        <main id="main">
          <PageError title="This set didn't load" detail="Check your connection and try again." onRetry={data.retry} />
        </main>
      </OwnerShell>
    )
  return <Create spec={spec} topicLabel={data.data.topic.topic.label} fresh={params.get('fresh') === '1'} />
}

function Create({ spec, topicLabel, fresh }: { spec: SetSpec; topicLabel: string; fresh: boolean }) {
  const navigate = useNavigate()
  const [unsaved, setUnsaved] = useState<Attempt | null>(null)
  const practiced = useMemo(() => (fresh ? [] : spec.ids.filter((id) => Object.values(readAnswers(id)).some(partIsAnswered))), [spec, fresh])
  const [choice, setChoice] = useState<'empty' | 'import' | null>(practiced.length ? null : 'empty')

  const started = useRef(false)
  const start = (imported: boolean) => {
    if (started.current) return
    started.current = true
    const answers = imported ? Object.fromEntries(practiced.map((id) => [id, readAnswers(id)])) : {}
    const attempt = newAttempt(spec, topicLabel, answers)
    if (saveAttempt(attempt, null)) navigate(`/attempt/${attempt.id}`, { replace: true })
    else setUnsaved(attempt)
  }

  useEffect(() => {
    if (choice === 'empty') start(false)
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- start once, when the choice is made
  }, [choice])

  if (unsaved) return <AttemptView initial={unsaved} startedUnsaved />
  if (choice === 'empty') return <PageLoading label="Preparing the set" />
  return (
    <OwnerShell title="New set">
      <main id="main" className="mx-auto max-w-[40rem] px-4 py-10">
        <h1 className="m-0 text-2xl font-semibold">Start from your practice answers?</h1>
        <p className="text-sm text-ink-muted">
          {practiced.length} of these questions have answers from public practice on this device. You can copy them into this new attempt as an imported draft, or start
          empty. Either way, nothing already saved changes.
        </p>
        <div className="mt-6 flex flex-wrap gap-2">
          <button type="button" onClick={() => setChoice('empty')} className="h-10 rounded-md bg-ink px-4 text-sm font-medium text-desk">
            Start empty
          </button>
          <button type="button" onClick={() => start(true)} className="h-10 rounded-md border border-ink px-4 text-sm">
            Copy them as an imported draft
          </button>
        </div>
      </main>
    </OwnerShell>
  )
}
