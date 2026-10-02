import { Download } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { exportEverything, loadAttempt, readIndex, unindexedIds, type IndexEntry } from './attempts'
import { OwnerShell } from './OwnerShell'
import { useSession } from './session'

const date = (t: number) => new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

/** Saved sets: every owner attempt on this device. */
export function OwnerHome() {
  const { api } = useSession()
  const [{ entries, readable }] = useState(readIndex)
  const extra = useMemo(() => unindexedIds(entries), [entries])
  const [usage, setUsage] = useState<{ spentUsd: number; callsThisHour: number } | null>(null)
  useEffect(() => {
    api<{ spentUsd: number; callsThisHour: number }>('usage').then(setUsage, () => {})
  }, [api])

  return (
    <OwnerShell title="Saved sets">
      <main id="main" className="mx-auto max-w-[60rem] px-4 pb-16 pt-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="m-0 text-3xl font-semibold tracking-tight">Saved sets</h1>
            <p className="m-0 mt-1 text-sm text-ink-muted">Saved on this device. Another browser or device won't see them, and clearing site data removes them.</p>
          </div>
          <Link to="/practice" className="inline-flex h-10 items-center rounded-md bg-ink px-4 text-sm font-medium text-desk no-underline">
            Start a new set
          </Link>
        </div>

        {!readable && (
          <p role="alert" className="mt-6 rounded-md border border-mark px-4 py-3 text-sm">
            The list of saved sets on this device couldn't be read. Your records are untouched; export them below to keep a copy.
          </p>
        )}

        <ul className="m-0 mt-6 flex list-none flex-col gap-2 p-0">
          {entries.length === 0 && extra.length === 0 && <li className="text-sm text-ink-muted">No saved sets yet.</li>}
          {entries.map((e) => (
            <SavedSet key={e.id} entry={e} />
          ))}
          {extra.map((id) => (
            <UnindexedSet key={id} id={id} />
          ))}
        </ul>

        <div className="mt-8 flex flex-wrap items-center gap-4 border-t border-rule pt-4 text-sm text-ink-muted">
          <button type="button" onClick={exportEverything} className="inline-flex h-9 items-center gap-2 rounded-md border border-rule-strong px-3 text-ink">
            <Download size={14} aria-hidden /> Export all as JSON
          </button>
          {usage && (
            <span>
              Marking today: ${usage.spentUsd.toFixed(4)} reported · {usage.callsThisHour} provider calls this hour
            </span>
          )}
        </div>
      </main>
    </OwnerShell>
  )
}

function SavedSet({ entry: e }: { entry: IndexEntry }) {
  const s = e.summary
  const complete = s && s.markedParts === s.totalParts
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-md border border-rule bg-paper px-4 py-3">
      <div className="min-w-0 flex-1 basis-full sm:basis-0">
        <p className="m-0 truncate font-medium">{e.topicLabel}</p>
        <p className="m-0 text-xs text-ink-muted">
          {e.subject} · {e.mode === 'test' ? 'Test' : 'Practice'} · {e.questionCount} question{e.questionCount === 1 ? '' : 's'} · started {date(e.createdAt)}
        </p>
      </div>
      <span className="text-sm">{e.submittedAt ? 'Submitted' : 'Draft'}</span>
      {s && (
        <span className="font-mono text-sm text-mark" aria-label={`${s.got} of ${s.max} marks${complete ? '' : `, ${s.markedParts} of ${s.totalParts} parts marked`}`}>
          {s.got}/{s.max}
          {!complete && <span className="ml-1 text-xs text-ink-muted">({s.markedParts}/{s.totalParts} parts marked)</span>}
        </span>
      )}
      <Link to={`/attempt/${e.id}`} className="inline-flex h-9 items-center rounded-md border border-ink px-3 text-sm text-ink no-underline">
        {e.submittedAt ? 'Open results' : 'Resume'}
      </Link>
    </li>
  )
}

/** A record the index doesn't list (its index write failed): still openable. */
function UnindexedSet({ id }: { id: string }) {
  const loaded = useMemo(() => loadAttempt(id), [id])
  return (
    <li className="flex flex-wrap items-center gap-4 rounded-md border border-dashed border-rule-strong bg-paper px-4 py-3 text-sm">
      <span className="flex-1">{loaded.ok ? `${loaded.attempt.topicLabel} (not in the list)` : `Unreadable record ${id.slice(0, 8)}: ${loaded.reason}`}</span>
      <Link to={`/attempt/${id}`} className="text-ink">
        Open
      </Link>
    </li>
  )
}
