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

const A4 = { long: 841.89, short: 595.28 }

/**
 * The official mark scheme for each question, in the same order: each of its mark-scheme
 * page images on an A4 page (landscape for landscape pages), headed with the question it
 * belongs to, with the same footer as the questions.
 */
export async function mergeMarkSchemes(
  questions: Question[],
  title: string,
  subjectLabel: string,
  onProgress: (done: number) => void,
) {
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib')
  const sources = [...new Set(questions.flatMap((q) => q.answer.image_paths))]
  let done = 0
  const images = new Map<string, ArrayBuffer>(
    await Promise.all(
      sources.map(async (src) => {
        const res = await fetch(src)
        if (!res.ok) throw new Error(`${src}: ${res.status}`)
        const buffer = await res.arrayBuffer()
        onProgress(++done)
        return [src, buffer] as const
      }),
    ),
  )

  const doc = await PDFDocument.create()
  doc.setTitle(title)
  doc.setCreator('topicalpaper.me')
  const font = await doc.embedFont(StandardFonts.Helvetica)
  const bold = await doc.embedFont(StandardFonts.HelveticaBold)
  const grey = rgb(0.35, 0.38, 0.43)
  const embedded = new Map<string, Awaited<ReturnType<typeof doc.embedPng>>>()
  const embed = async (src: string) => {
    let image = embedded.get(src)
    if (!image) {
      const bytes = images.get(src)!
      image = /\.jpe?g$/i.test(src) ? await doc.embedJpg(bytes) : await doc.embedPng(bytes)
      embedded.set(src, image)
    }
    return image
  }

  for (const q of questions) {
    const heading = `${subjectLabel} · ${q.session} ${q.year} · Paper ${q.variant} · Question ${q.question_number} · Mark scheme`
    const paths = q.answer.status === 'available' ? q.answer.image_paths : []
    if (!paths.length) {
      const page = doc.addPage([A4.short, A4.long])
      page.drawText(heading, { x: 42, y: page.getHeight() - 40, size: 10, font: bold })
      page.drawText('No mark scheme is available for this question.', { x: 42, y: page.getHeight() - 62, size: 10, font, color: grey })
      continue
    }
    for (const [i, src] of paths.entries()) {
      const image = await embed(src)
      const landscape = image.width > image.height
      const page = doc.addPage(landscape ? [A4.long, A4.short] : [A4.short, A4.long])
      const top = 34 // room for the heading
      const bottom = 34 // room for the footer
      const scale = Math.min(page.getWidth() / image.width, (page.getHeight() - top - bottom) / image.height)
      const w = image.width * scale
      const h = image.height * scale
      page.drawImage(image, { x: (page.getWidth() - w) / 2, y: bottom + (page.getHeight() - top - bottom - h) / 2, width: w, height: h })
      const label = paths.length > 1 ? `${heading} (${i + 1} of ${paths.length})` : heading
      page.drawText(label, { x: 42, y: page.getHeight() - 22, size: 9, font: bold, color: rgb(0.09, 0.13, 0.16) })
    }
  }

  const pages = doc.getPages()
  pages.forEach((page, i) => {
    const number = `${i + 1} / ${pages.length}`
    page.drawText(`${title} · topicalpaper.me`, { x: 42, y: 16, size: 8, font, color: grey })
    page.drawText(number, { x: page.getWidth() - 42 - font.widthOfTextAtSize(number, 8), y: 16, size: 8, font, color: grey })
  })
  return doc.save()
}
