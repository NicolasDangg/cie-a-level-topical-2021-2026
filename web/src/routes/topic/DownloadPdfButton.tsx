import { FileDown } from 'lucide-react'
import { useState } from 'react'
import type { Question } from '../../content/types'

type State = { kind: 'idle' } | { kind: 'working'; done: number; total: number } | { kind: 'error'; message: string }

/**
 * Saves the questions on screen as one A4 PDF. Each question's PDF is cut from
 * the original paper as vectors, so it prints as sharp as the paper itself.
 */
export function DownloadPdfButton({ questions, title, filename }: { questions: Question[]; title: string; filename: string }) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const printable = questions.filter((q) => q.pdf_path)

  const download = async () => {
    setState({ kind: 'working', done: 0, total: printable.length })
    try {
      const bytes = await mergeQuestionPdfs(printable, title, (done) =>
        setState({ kind: 'working', done, total: printable.length }),
      )
      save(new Blob([bytes as BlobPart], { type: 'application/pdf' }), filename)
      setState({ kind: 'idle' })
    } catch {
      setState({ kind: 'error', message: "The PDF couldn't be made. Check your connection and try again." })
    }
  }

  if (!printable.length) return null
  const working = state.kind === 'working'
  return (
    <>
      <button
        type="button"
        onClick={download}
        disabled={working}
        className="inline-flex h-9 items-center gap-2 rounded-md border border-rule-strong bg-paper px-3 text-sm text-ink hover:bg-desk disabled:cursor-progress disabled:opacity-70"
      >
        <FileDown size={15} aria-hidden />
        {working ? `Preparing ${state.done}/${state.total}` : 'Download PDF'}
      </button>
      <span role="status" className={state.kind === 'error' ? 'text-sm text-ink-muted' : 'sr-only'}>
        {state.kind === 'error' ? state.message : working ? 'Preparing PDF' : ''}
      </span>
    </>
  )
}

async function mergeQuestionPdfs(questions: Question[], title: string, onProgress: (done: number) => void) {
  // Loaded on first use; most visits never download.
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  let done = 0
  const files = await Promise.all(
    questions.map(async (q) => {
      const res = await fetch(q.pdf_path!)
      if (!res.ok) throw new Error(`${q.id}: ${res.status}`)
      const buffer = await res.arrayBuffer()
      onProgress(++done)
      return buffer
    }),
  )

  const merged = await PDFDocument.create()
  merged.setTitle(title)
  merged.setCreator('topicalpaper.me')
  for (const file of files) {
    const doc = await PDFDocument.load(file)
    for (const page of await merged.copyPages(doc, doc.getPageIndices())) merged.addPage(page)
  }

  const font = await merged.embedFont(StandardFonts.Helvetica)
  const pages = merged.getPages()
  const grey = rgb(0.35, 0.38, 0.43)
  pages.forEach((page, i) => {
    const number = `${i + 1} / ${pages.length}`
    page.drawText(`${title} · topicalpaper.me`, { x: 42, y: 22, size: 8, font, color: grey })
    page.drawText(number, { x: page.getWidth() - 42 - font.widthOfTextAtSize(number, 8), y: 22, size: 8, font, color: grey })
  })
  return merged.save()
}

function save(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
