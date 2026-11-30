import type { Question } from '../content/types'

// One A4 PDF from many questions: each question's PDF is cut from the original
// paper as vectors, so it prints as sharp as the paper itself. Used by a topic's
// "Download PDF" and the practice set builder's "Build a PDF".

/** Merges the questions' PDFs in order, with the title and page numbers in each footer. */
export async function mergeQuestionPdfs(questions: Question[], title: string, onProgress: (done: number) => void) {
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

export function savePdf(bytes: Uint8Array, filename: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }))
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}
