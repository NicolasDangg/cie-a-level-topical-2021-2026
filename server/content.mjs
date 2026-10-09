// Trusted content for marking, read from the repository on the server (the
// function bundle includes content/*/questions and content/*/topics): the
// extracted question and the official mark-scheme text. Nothing the browser
// sends replaces these.
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isQuestionId } from './contract/marking.mjs'

export const REPO = fileURLToPath(new URL('..', import.meta.url))
const read = async (file) => JSON.parse(await readFile(file, 'utf8'))

/** The extracted question (topicalpaper-question/v1), or null. */
export async function loadQuestion(subject, id, repo = REPO) {
  if (!/^\d{4}$/.test(subject) || !isQuestionId(id) || !id.startsWith(`${subject}-`)) return null
  try {
    return await read(path.join(repo, 'content', subject, 'questions', `${id}.json`))
  } catch {
    return null
  }
}

const topicIndex = new Map()

/** The question's topic entry (with answer.mark_scheme_text) and topic slug, or null. */
export async function loadSchemeEntry(subject, id, repo = REPO) {
  const cacheKey = `${repo}:${subject}`
  let index = topicIndex.get(cacheKey)
  if (!index) {
    index = (async () => {
      const map = new Map()
      const dir = path.join(repo, 'content', subject, 'topics')
      for (const file of (await readdir(dir)).filter((f) => f.endsWith('.json')).sort()) {
        const topic = await read(path.join(dir, file))
        for (const q of topic.questions) if (!map.has(q.id)) map.set(q.id, { topic: topic.topic.slug, entry: q })
      }
      return map
    })()
    index.catch(() => topicIndex.delete(cacheKey))
    topicIndex.set(cacheKey, index)
  }
  return (await index).get(id) ?? null
}

/** The question's parts with the context a marker needs, in order. */
export function partContexts(question) {
  const topLabel = (label) => /^\(\w+\)/.exec(label)?.[0] ?? label
  return question.parts.map((part, index) => {
    const leads = []
    for (let i = index; i >= 0; i--) {
      const prev = question.parts[i]
      if (i !== index && topLabel(prev.label) !== topLabel(part.label)) break
      if (prev.lead) leads.unshift(prev.lead)
    }
    const context = [question.stem ?? '', ...leads, part.text].join('\n')
    const placed = new Set([...context.matchAll(/\[\[fig:([A-Za-z0-9_-]+)\]\]/g)].map((m) => m[1]))
    return {
      partId: part.partId,
      label: part.label,
      kind: part.kind,
      marks: part.marks,
      stem: question.stem,
      leads,
      text: part.text,
      slots: part.slots ?? null,
      printedAnswer: part.answer,
      // Described in words only: no model here sees the figure itself.
      figures: question.figures.filter((f) => placed.has(f.id)).map((f) => ({ id: f.id, caption: f.caption, alt: f.alt })),
    }
  })
}
