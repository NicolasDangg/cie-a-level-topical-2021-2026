import { RichText } from '../components/question-text/RichText'
import type { ExtractedQuestion } from '../content/types'
import { partIsAnswered, type PartAnswer } from './answers'
import { DrawingFigure } from './DrawingFigure'
import { drawingTarget } from './parts'

// Pieces of the results page shared with other result views.

/** Marks for one part: one button per possible mark. */
export function MarkPicker({ label, max, value, onChange }: { label: string; max: number; value: number | undefined; onChange: (v: number) => void }) {
  return (
    <div role="radiogroup" aria-label={`Marks for ${label}, out of ${max}`} className="flex flex-wrap justify-end gap-1">
      {Array.from({ length: max + 1 }, (_, v) => (
        <button
          key={v}
          type="button"
          role="radio"
          aria-checked={value === v}
          onClick={() => onChange(v)}
          className={`h-8 min-w-8 rounded-md border px-1.5 font-mono text-sm ${value === v ? 'border-mark bg-mark text-paper' : 'border-rule-strong text-ink hover:bg-desk'}`}
        >
          {v}
        </button>
      ))}
    </div>
  )
}

export function PartAnswerView({ question: q, index, answer }: { question: ExtractedQuestion; index: number; answer: PartAnswer | undefined }) {
  const part = q.parts[index]
  if (!partIsAnswered(answer)) return <p className="m-0 text-sm italic text-ink-muted">No answer.</p>
  const target = drawingTarget(q, index)
  const strokes = target ? (answer?.drawings?.[target.id] ?? []) : []
  const pen = 'text-[15px] text-[var(--color-answer)]'
  return (
    <div className="flex flex-col gap-2">
      {part.text.includes('[[blank]]') && (answer?.blanks ?? []).some((b) => b?.trim()) && (
        <div className="text-[15px]">
          <RichText
            text={part.text}
            figures={[]}
            blank={(i, { line }) => {
              const v = answer?.blanks?.[i]
              return <span className={`gap-answer ${line ? 'blank-line' : ''} ${v ? '' : 'gap-empty'}`}>{v || <span className="sr-only">left blank</span>}</span>
            }}
          />
        </div>
      )}
      {part.slots?.map((slot, i) => (
        <p key={slot} className="m-0 text-sm">
          <span className="text-ink-muted">{slot}: </span>
          <span className={`whitespace-pre-wrap ${pen}`}>{answer?.slots?.[i] || '—'}</span>
        </p>
      ))}
      {answer?.text?.trim() && <p className={`m-0 whitespace-pre-wrap ${part.kind === 'code' ? 'font-mono text-sm' : ''} ${pen}`}>{answer.text}</p>}
      {answer?.final?.trim() && (
        <p className="m-0 text-[15px]">
          {part.answer?.symbol && <i className="">{part.answer.symbol} = </i>}
          <span className={`font-mono ${pen}`}>{answer.final}</span> {part.answer?.unit}
        </p>
      )}
      {target && strokes.length > 0 && (
        <div className="max-w-md">
          <DrawingFigure figure={target} strokes={strokes} />
        </div>
      )}
    </div>
  )
}
