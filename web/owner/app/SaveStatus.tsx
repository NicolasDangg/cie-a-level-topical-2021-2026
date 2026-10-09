import { downloadJson, type Attempt, type SaveState } from './attempts'

/** Says whether this attempt is saved on this device, and offers an export when it isn't. */
export function SaveStatus({ state, attempt, inline = false }: { state: SaveState; attempt: Attempt; inline?: boolean }) {
  if (state === 'saved')
    return inline ? (
      <span className="text-xs text-ink-muted" role="status">
        Saved on this device
      </span>
    ) : null
  return (
    <div role="alert" className={`${inline ? '' : 'fixed bottom-20 left-3 z-40 max-w-[22rem] shadow-sheet'} rounded-md border border-mark bg-paper px-3 py-2 text-sm text-ink`}>
      <p className="m-0 font-medium text-mark">{state === 'failed' ? "Not saved: this device's storage refused the last change." : 'Not saved on this device yet.'}</p>
      <p className="m-0 mt-1 text-xs text-ink-muted">Your work is kept while this page stays open. Export it to keep a copy.</p>
      <button type="button" onClick={() => downloadJson(`attempt-${attempt.id}.json`, attempt)} className="mt-2 h-8 rounded-md border border-ink px-2 text-xs">
        Export this attempt
      </button>
    </div>
  )
}
