import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useState } from 'react'
import type { ExtractedQuestion } from '../../src/content/types'
import type { QuestionMarking } from './attempts'

// The raw marking response for one question: what was sent to the models,
// what came back, model versions, rubric version, timings, usage and errors.
// Rendered as text (React escapes it), never as HTML. Credentials and request
// headers are never recorded, so they can't appear here. Model probabilities
// are not the probability that a mark is right, and there is no hidden
// reasoning to show: only what the providers returned.

export function ResponseButton({ question, marking }: { question: ExtractedQuestion; marking: QuestionMarking | undefined }) {
  const [open, setOpen] = useState(false)
  if (!marking?.diagnostics && !marking?.ai) return null
  const parts = Object.fromEntries(Object.entries(marking.ai).map(([id, saved]) => [id, { status: saved.result.status, score: saved.result.score, models: saved.models, rubric: saved.rubric, markingRunId: saved.markingRunId, markedAt: saved.markedAt, points: saved.result.points }]))
  return (
    <Dialog.Root open={open} onOpenChange={setOpen} modal={false}>
      <Dialog.Trigger className="h-9 rounded-md border border-rule-strong px-3 text-sm">Response</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed bottom-3 right-3 top-16 z-50 flex w-[min(44rem,calc(100vw-1.5rem))] flex-col rounded-lg border border-rule bg-paper text-ink shadow-sheet"
        >
          <div className="flex items-center gap-2 border-b border-rule px-4 py-3">
            <Dialog.Title className="m-0 flex-1 text-base font-semibold">Marking response · {question.id}</Dialog.Title>
            <Dialog.Close aria-label="Close" className="inline-flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:bg-surface hover:text-ink">
              <X size={16} aria-hidden />
            </Dialog.Close>
          </div>
          <div className="min-h-0 flex-1 overflow-auto px-4 py-3 text-xs">
            <p className="m-0 mb-2 text-ink-muted">
              Raw data from the last marking run, as returned. Jev's numbers are its probabilities for each yes/no question, not the chance that a mark is correct.
            </p>
            <Block title="Saved AI results (originals)" value={parts} />
            {marking.diagnostics ? (
              <>
                <Block title={`Last run ${marking.diagnostics.markingRunId} at ${marking.diagnostics.at}`} value={summaryOf(marking.diagnostics.data)} />
                <Block title="Provider calls (raw responses)" value={(marking.diagnostics.data as { calls?: unknown }).calls} />
                <Block title="Prepared input context" value={(marking.diagnostics.data as { inputs?: unknown }).inputs} />
              </>
            ) : (
              <p>No run diagnostics saved.</p>
            )}
            {Object.keys(marking.errors).length > 0 && <Block title="Errors" value={marking.errors} />}
            {marking.feedback && <Block title={`Feedback (for marking revision ${marking.feedback.basedOn}; current ${marking.revision})`} value={marking.feedback.result} />}
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function summaryOf(d: Record<string, unknown>) {
  const { calls: _c, inputs: _i, ...rest } = d
  void _c
  void _i
  return rest
}

function Block({ title, value }: { title: string; value: unknown }) {
  return (
    <details open className="mb-3">
      <summary className="cursor-pointer font-medium">{title}</summary>
      <pre className="m-0 mt-1 whitespace-pre-wrap break-words rounded-md bg-surface p-2 font-mono text-[11px] leading-snug">{JSON.stringify(value, null, 2)}</pre>
    </details>
  )
}
