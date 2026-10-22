import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Check, ChevronDown, FileDown } from 'lucide-react'
import { useState } from 'react'
import type { Question } from '../../content/types'

type State = { kind: 'idle' } | { kind: 'working'; done: number; total: number } | { kind: 'error'; message: string }

const item =
  'flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none ' +
  'data-[highlighted]:bg-desk data-[disabled]:text-ink-muted'

/**
 * Saves the questions on screen as one A4 PDF, optionally just some years'. Each question's PDF is cut from
 * the original paper as vectors, so it prints as sharp as the paper itself.
 */
export function DownloadPdfButton({ questions, title, filename }: { questions: Question[]; title: string; filename: string }) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const withPdf = questions.filter((q) => q.pdf_path)
  const years = [...new Set(withPdf.map((q) => String(q.year)))].sort().reverse()
  // Years picked earlier can disappear when the page filters change; none picked means all.
  const selected = years.filter((y) => picked.has(y)).reverse()
  const printable = selected.length ? withPdf.filter((q) => selected.includes(String(q.year))) : withPdf
  const label = yearsLabel(selected)
  const pdfTitle = selected.length ? `${title} · ${label}` : title
  const pdfFilename = selected.length ? filename.replace(/\.pdf$/, `-${label.replace(/[–, ]+/g, '-')}.pdf`) : filename
  const countFor = (y: string) => withPdf.filter((q) => String(q.year) === y).length

  const toggle = (y: string) => {
    const next = new Set(selected)
    if (next.has(y)) next.delete(y)
    else next.add(y)
    setPicked(next)
  }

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
          <DropdownMenu.Root>
            <DropdownMenu.Trigger
              disabled={working}
              aria-label={`Paper years to download: ${selected.length ? label : 'all years'}`}
              className="inline-flex items-center gap-1.5 rounded-r-md border-l border-rule-strong pl-2.5 pr-2 hover:bg-desk disabled:opacity-70"
            >
              <span className="font-mono">{selected.length ? label : 'All years'}</span>
              <span className="text-xs text-ink-muted">{printable.length}</span>
              <ChevronDown size={14} aria-hidden />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="start"
                sideOffset={6}
                className="z-50 min-w-48 rounded-md border border-rule bg-paper p-1 text-ink shadow-sheet"
              >
                <DropdownMenu.Label className="px-2 pb-1 pt-1.5 text-xs text-ink-muted">Years to download</DropdownMenu.Label>
                <DropdownMenu.CheckboxItem
                  checked={!selected.length}
                  onCheckedChange={() => setPicked(new Set())}
                  onSelect={(e) => e.preventDefault()}
                  className={item}
                >
                  <Box />
                  <span className="flex-1">All years</span>
                  <span className="text-xs text-ink-muted">{withPdf.length}</span>
                </DropdownMenu.CheckboxItem>
                <DropdownMenu.Separator className="my-1 h-px bg-rule" />
                {years.map((y) => (
                  <DropdownMenu.CheckboxItem
                    key={y}
                    checked={selected.includes(y)}
                    onCheckedChange={() => toggle(y)}
                    onSelect={(e) => e.preventDefault()}
                    className={item}
                  >
                    <Box />
                    <span className="flex-1 font-mono">{y}</span>
                    <span className="text-xs text-ink-muted">{countFor(y)}</span>
                  </DropdownMenu.CheckboxItem>
                ))}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
      </span>
      <span role="status" className={state.kind === 'error' ? 'text-sm text-ink-muted' : 'sr-only'}>
        {state.kind === 'error' ? state.message : working ? 'Preparing PDF' : ''}
      </span>
    </>
  )
}

function Box() {
  return (
    <span className="inline-flex h-[15px] w-[15px] items-center justify-center rounded-[3px] border border-rule-strong">
      <DropdownMenu.ItemIndicator>
        <Check size={12} aria-hidden />
      </DropdownMenu.ItemIndicator>
    </span>
  )
}

/** "2024–2026" for a run of consecutive years, otherwise "2021, 2024". Expects ascending years. */
function yearsLabel(years: string[]) {
  if (years.length < 3) return years.join(', ')
  const consecutive = years.every((y, i) => i === 0 || Number(y) === Number(years[i - 1]) + 1)
  return consecutive ? `${years[0]}–${years[years.length - 1]}` : years.join(', ')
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
