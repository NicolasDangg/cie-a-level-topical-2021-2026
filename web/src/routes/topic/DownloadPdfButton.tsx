import { FileDown } from 'lucide-react'
import { useState } from 'react'
import type { Question } from '../../content/types'

type State = { kind: 'idle' } | { kind: 'working'; done: number; total: number } | { kind: 'error'; message: string }

const ALL_YEARS = 'all'

/**
 * Saves the questions on screen as one A4 PDF, optionally just one year's. Each question's PDF is cut from
 * the original paper as vectors, so it prints as sharp as the paper itself.
 */
export function DownloadPdfButton({ questions, title, filename }: { questions: Question[]; title: string; filename: string }) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [year, setYear] = useState(ALL_YEARS)
  const withPdf = questions.filter((q) => q.pdf_path)
  const years = [...new Set(withPdf.map((q) => String(q.year)))].sort().reverse()
  // A year picked earlier can disappear when the page filters change.
  const selectedYear = years.includes(year) ? year : ALL_YEARS
  const printable = selectedYear === ALL_YEARS ? withPdf : withPdf.filter((q) => String(q.year) === selectedYear)
  const pdfTitle = selectedYear === ALL_YEARS ? title : `${title} · ${selectedYear}`
  const pdfFilename = selectedYear === ALL_YEARS ? filename : filename.replace(/\.pdf$/, `-${selectedYear}.pdf`)

  const download = async () => {
    setState({ kind: 'working', done: 0, total: printable.length })
    try {
      const bytes = await mergeQuestionPdfs(printable, pdfTitle, (done) =>
        setState({ kind: 'working', done, total: printable.length }),
      )
      save(new Blob([bytes as BlobPart], { type: 'application/pdf' }), pdfFilename)
      setState({ kind: 'idle' })
    } catch {
      setState({ kind: 'error', message: "The PDF couldn't be made. Check your connection and try again." })
    }
  }

  if (!withPdf.length) return null
  const working = state.kind === 'working'
  return (
    <>
      <span className="inline-flex h-9 items-stretch rounded-md border border-rule-strong bg-paper text-sm text-ink">
        <button
          type="button"
          onClick={download}
          disabled={working}
          className="inline-flex items-center gap-2 rounded-l-md px-3 hover:bg-desk disabled:cursor-progress disabled:opacity-70"
        >
          <FileDown size={15} aria-hidden />
          {working ? `Preparing ${state.done}/${state.total}` : 'Download PDF'}
        </button>
        {years.length > 1 && (
          <select
            aria-label="Paper year to download"
            value={selectedYear}
            onChange={(e) => setYear(e.target.value)}
            disabled={working}
            className="rounded-r-md border-l border-rule-strong bg-transparent pl-2 pr-1 hover:bg-desk disabled:opacity-70"
          >
            <option value={ALL_YEARS}>All years ({withPdf.length})</option>
            {years.map((y) => (
              <option key={y} value={y}>
                {y} ({withPdf.filter((q) => String(q.year) === y).length})
              </option>
            ))}
          </select>
        )}
      </span>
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
