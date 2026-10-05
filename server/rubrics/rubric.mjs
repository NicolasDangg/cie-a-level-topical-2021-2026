// Private marking rubrics: one file per question, server/rubrics/{subject}/{id}.json.
// Never published (the site assembler publishes an allowlist) and read only by
// the owner function and the tools in server/tools.
//
// A rubric is prepared by Luna from the trusted question and the official
// scheme (server/tools/prepare-rubrics.mjs) as a draft, then approved by the
// owner (server/tools/review-rubric.mjs). The approval records hashes of the
// sources and of the rubric's content, so editing either afterwards sends the
// rubric back to draft. Live marking refuses anything not approved and current.
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isQuestionId } from '../contract/marking.mjs'

export const RUBRIC_SCHEMA = 'topicalpaper-rubric/v1'
/** Bump when the preparation prompt or schema changes: rubrics made earlier become drafts. */
export const PREP_PROMPT_VERSION = 'rubric-prep/v1'
export const RUBRICS_DIR = fileURLToPath(new URL('.', import.meta.url))

const CODES = /^(M|A|B|C)\d$/
const POINT_ID = /^[a-z0-9-]+-p\d{1,2}$/

/** JSON with sorted keys: equal content, equal hash. */
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`)
      .join(',')}}`
  return JSON.stringify(value)
}
export const sha256 = (text) => createHash('sha256').update(text).digest('hex')

/** Hashes of what a rubric was prepared from: the question as extracted, and the official scheme. */
export function sourceHashes(question, schemeEntry) {
  const q = {
    id: question.id,
    stem: question.stem,
    parts: question.parts.map((p) => ({ partId: p.partId, label: p.label, lead: p.lead, text: p.text, marks: p.marks, kind: p.kind, slots: p.slots ?? null, answer: p.answer })),
    figures: question.figures.map((f) => ({ id: f.id, caption: f.caption, alt: f.alt })),
  }
  const answer = schemeEntry?.answer ?? {}
  return {
    question: sha256(canonical(q)),
    scheme: sha256(canonical({ text: answer.mark_scheme_text ?? '', images: answer.image_paths ?? [] })),
  }
}

/** Hash of everything the owner reviews: criteria, rules, modes, flags. */
export const contentHash = (rubric) => sha256(canonical({ general: rubric.general, parts: rubric.parts, flags: rubric.flags }))

const GRAPH = /\b(graph|plot|sketch|axes|axis|curve|line of best fit|best-fit line|gradient of the line)\b|\bdraw\b[^.]*\b(line|curve|graph)\b/i

/**
 * The marking mode code forces for a part, or null when AI marking may be
 * considered. Every drawn answer is self-marked: graphs are the stated case,
 * and other drawings (tables, circuits, ray diagrams) are not judged from
 * typed notes either. This is per part: the rest of a question can still be AI-marked.
 */
export function forcedMode(part) {
  if (part.kind !== 'diagram') return null
  return { mode: 'manual', manualReason: GRAPH.test(part.text) ? 'graph' : 'drawing' }
}

const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max
const isText = (v, max = 2000) => typeof v === 'string' && v.trim().length > 0 && v.length <= max

/**
 * Problems that make a rubric unusable. `question` is the trusted extracted
 * question; the rubric's parts must match it exactly.
 */
export function validateRubric(rubric, question) {
  const problems = []
  if (!rubric || rubric.schema !== RUBRIC_SCHEMA) return ['not a rubric']
  if (!isQuestionId(rubric.questionId) || rubric.questionId !== question?.id) problems.push('questionId does not match the question')
  if (!isInt(rubric.version, 1, 1e6)) problems.push('version')
  if (!['draft', 'reviewed'].includes(rubric.status)) problems.push('status')
  if (!Array.isArray(rubric.general) || !rubric.general.every((g) => isText(g))) problems.push('general instructions')
  if (!Array.isArray(rubric.flags)) problems.push('flags')
  if (!Array.isArray(rubric.parts)) return [...problems, 'parts']
  const expected = question?.parts ?? []
  if (rubric.parts.length !== expected.length) problems.push(`has ${rubric.parts.length} parts, the question has ${expected.length}`)
  rubric.parts.forEach((part, i) => {
    const q = expected[i]
    const where = `part ${part?.partId}`
    if (!q || part.partId !== q.partId) return problems.push(`part ${i + 1} is ${part?.partId}, expected ${q?.partId}`)
    if (part.maxMarks !== q.marks) problems.push(`${where}: maxMarks ${part.maxMarks}, the question gives ${q.marks}`)
    const forced = forcedMode(q)
    if (!['points', 'levels', 'manual'].includes(part.mode)) problems.push(`${where}: mode`)
    if (forced && part.mode !== 'manual') problems.push(`${where}: ${forced.manualReason} parts are self-marked`)
    if (part.mode === 'manual' && !['graph', 'drawing', 'visual_context', 'levels_not_evaluated'].includes(part.manualReason)) problems.push(`${where}: manual without a reason`)
    if (!isText(part.source, 6000)) problems.push(`${where}: no source excerpt from the official scheme`)
    if (part.mode === 'levels') {
      if (!Array.isArray(part.levels) || part.levels.length < 2) problems.push(`${where}: levels`)
      else
        for (const level of part.levels) {
          if (!isInt(level.level, 0, 10) || !Array.isArray(level.marks) || !isInt(level.marks[0], 0, part.maxMarks) || !isInt(level.marks[1], level.marks[0], part.maxMarks) || !isText(level.descriptor))
            problems.push(`${where}: level ${level.level}`)
        }
    }
    if (part.mode !== 'points') return
    if (!Array.isArray(part.points) || part.points.length === 0) return problems.push(`${where}: no mark points`)
    const ids = new Set()
    for (const point of part.points) {
      const pw = `${where} ${point?.id}`
      if (!POINT_ID.test(point?.id ?? '') || !point.id.startsWith(`${part.partId}-p`) || ids.has(point.id)) problems.push(`${pw}: id`)
      ids.add(point.id)
      if (!isInt(point.marks, 1, part.maxMarks)) problems.push(`${pw}: marks`)
      if (point.code !== null && !CODES.test(point.code ?? '')) problems.push(`${pw}: code`)
      if (!isText(point.criterion, 600)) problems.push(`${pw}: criterion`)
      if (!isText(point.source, 1500)) problems.push(`${pw}: source excerpt`)
      if (!Array.isArray(point.accept) || !point.accept.every((a) => isText(a, 400))) problems.push(`${pw}: accept`)
      if (!Array.isArray(point.reject) || !point.reject.every((a) => isText(a, 400))) problems.push(`${pw}: reject`)
      if (!['semantic', 'numeric'].includes(point.check)) problems.push(`${pw}: check`)
      if (point.check === 'numeric') {
        const n = point.numeric
        const tolOk = n && ((n.tolerance?.abs !== undefined && n.tolerance.abs >= 0) || (n.tolerance?.rel !== undefined && n.tolerance.rel >= 0 && n.tolerance.rel < 0.5))
        if (!n || !Number.isFinite(n.value) || !tolOk || !['final', 'text'].includes(n.field) || typeof n.signMatters !== 'boolean') problems.push(`${pw}: numeric check`)
      }
      for (const key of ['requires', 'impliedBy']) if (!Array.isArray(point[key])) problems.push(`${pw}: ${key}`)
    }
    for (const point of part.points) {
      for (const key of ['requires', 'impliedBy']) for (const ref of point[key] ?? []) if (!ids.has(ref) || ref === point.id) problems.push(`${where} ${point.id}: ${key} ${ref} is not another point of this part`)
    }
    if (hasCycle(part.points)) problems.push(`${where}: requires/impliedBy form a cycle`)
    const grouped = new Set()
    for (const group of part.groups ?? []) {
      if (!/^[a-z0-9-]+-g\d{1,2}$/.test(group.id ?? '') || !isInt(group.max, 1, part.maxMarks) || !Array.isArray(group.pointIds) || group.pointIds.length < 2) problems.push(`${where}: group ${group?.id}`)
      for (const id of group.pointIds ?? []) {
        if (!ids.has(id)) problems.push(`${where}: group ${group.id} names unknown point ${id}`)
        if (grouped.has(id)) problems.push(`${where}: point ${id} is in two groups`)
        grouped.add(id)
      }
    }
    if (!Array.isArray(part.groups)) problems.push(`${where}: groups`)
    if (reachableMax(part) < part.maxMarks) problems.push(`${where}: the points can never reach ${part.maxMarks} marks`)
  })
  return problems
}

function hasCycle(points) {
  const edges = new Map(points.map((p) => [p.id, [...(p.requires ?? []), ...(p.impliedBy ?? [])]]))
  const state = new Map()
  const visit = (id) => {
    if (state.get(id) === 1) return true
    if (state.get(id) === 2) return false
    state.set(id, 1)
    for (const next of edges.get(id) ?? []) if (edges.has(next) && visit(next)) return true
    state.set(id, 2)
    return false
  }
  return points.some((p) => visit(p.id))
}

function reachableMax(part) {
  let total = 0
  const inGroup = new Set()
  for (const group of part.groups ?? []) {
    const sum = group.pointIds.reduce((s, id) => s + (part.points.find((p) => p.id === id)?.marks ?? 0), 0)
    total += Math.min(group.max, sum)
    group.pointIds.forEach((id) => inGroup.add(id))
  }
  for (const p of part.points) if (!inGroup.has(p.id)) total += p.marks
  return total
}

/**
 * Whether a rubric may be used for live marking now:
 *   { usable: true } or { usable: false, code: 'rubric_unreviewed' | 'rubric_mismatch' | 'rubric_invalid', detail }
 */
export function rubricState(rubric, question, schemeEntry) {
  const problems = validateRubric(rubric, question)
  if (problems.length) return { usable: false, code: 'rubric_invalid', detail: problems }
  const hashes = sourceHashes(question, schemeEntry)
  if (rubric.source?.question !== hashes.question || rubric.source?.scheme !== hashes.scheme) return { usable: false, code: 'rubric_mismatch', detail: ['the question or scheme changed since this rubric was prepared'] }
  if (rubric.status !== 'reviewed' || !rubric.review) return { usable: false, code: 'rubric_unreviewed', detail: ['not approved by the owner'] }
  const review = rubric.review
  if (review.contentHash !== contentHash(rubric) || review.source?.question !== hashes.question || review.source?.scheme !== hashes.scheme)
    return { usable: false, code: 'rubric_mismatch', detail: ['the rubric or its sources changed after approval'] }
  return { usable: true }
}

export const rubricPath = (subject, id, dir = RUBRICS_DIR) => path.join(dir, subject, `${id}.json`)

/** The stored rubric, or null when there is none. Throws on unreadable JSON. */
export async function loadRubric(subject, id, dir = RUBRICS_DIR) {
  if (!/^\d{4}$/.test(subject) || !isQuestionId(id)) return null
  let text
  try {
    text = await readFile(rubricPath(subject, id, dir), 'utf8')
  } catch {
    return null
  }
  return JSON.parse(text)
}

