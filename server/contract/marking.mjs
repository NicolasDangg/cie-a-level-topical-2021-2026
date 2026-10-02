// The marking contract between the owner app and the server, validated at
// runtime on both sides. The browser sends IDs and the original answers only:
// question text, criteria, maxima and models always come from server records.
//
// Types: marking.d.mts. Imported by server/marking and web/owner.

export const REQUEST_SCHEMA = 'topicalpaper-mark-request/v1'
export const RESULT_SCHEMA = 'topicalpaper-marking/v1'
export const FEEDBACK_SCHEMA = 'topicalpaper-feedback/v1'

export const PART_STATUSES = ['marked', 'manual', 'needs_review', 'error']
export const POINT_DECISIONS = ['counted', 'missed', 'capped', 'blocked', 'uncertain']

export const LIMITS = {
  requestBytes: 64 * 1024,
  fieldChars: 8000,
  listItems: 24,
  parts: 40,
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const QUESTION_ID = /^\d{4}-20\d\d-(?:m|mj|on)-\d\d-q\d\d$/
const PART_ID = /^[a-z0-9][a-z0-9-]{0,31}$/
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v)
const isInt = (v, min = -Infinity, max = Infinity) => Number.isInteger(v) && v >= min && v <= max

export const isUuid = (v) => typeof v === 'string' && UUID.test(v)
export const isQuestionId = (v) => typeof v === 'string' && QUESTION_ID.test(v)
export const isPartId = (v) => typeof v === 'string' && PART_ID.test(v)

/**
 * One part's answer, as PartAnswer in web/src/practice/answers.ts. Strings
 * are kept exactly (code whitespace, order of slots and gaps). Drawings never
 * leave the browser: graph and drawing parts are self-marked.
 * Returns [answer, null] or [null, problem].
 */
export function readPartAnswer(value) {
  if (value === undefined || value === null) return [{}, null]
  if (!isObject(value)) return [null, 'answer is not an object']
  const out = {}
  for (const [key, v] of Object.entries(value)) {
    if (key === 'text' || key === 'final') {
      if (typeof v !== 'string') return [null, `${key} is not a string`]
      if (v.length > LIMITS.fieldChars) return [null, `${key} is too long`]
      out[key] = v
    } else if (key === 'blanks' || key === 'slots') {
      if (!Array.isArray(v) || v.length > LIMITS.listItems) return [null, `${key} is not a short list`]
      // Sparse arrays from the editor arrive as null: keep the position, empty.
      if (!v.every((s) => s === null || (typeof s === 'string' && s.length <= LIMITS.fieldChars))) return [null, `${key} has a bad entry`]
      out[key] = v.map((s) => s ?? '')
    } else if (key === 'drawings') {
      return [null, 'drawings are not sent for marking']
    } else {
      return [null, `unknown answer field ${key}`]
    }
  }
  return [out, null]
}

/** Validates a browser marking request. Returns { ok, value } or { ok: false, problems }. */
export function readMarkRequest(body) {
  const problems = []
  if (!isObject(body)) return { ok: false, problems: ['body is not an object'] }
  const allowed = new Set(['schema', 'attemptId', 'answerRevision', 'markingRunId', 'subject', 'questionId', 'parts', 'answers'])
  for (const key of Object.keys(body)) if (!allowed.has(key)) problems.push(`unexpected field ${key}`)
  if (body.schema !== REQUEST_SCHEMA) problems.push('wrong schema')
  if (!isUuid(body.attemptId)) problems.push('attemptId is not a UUID')
  if (!isUuid(body.markingRunId)) problems.push('markingRunId is not a UUID')
  if (!isInt(body.answerRevision, 1, 1e9)) problems.push('answerRevision is not a positive integer')
  if (!/^\d{4}$/.test(body.subject ?? '')) problems.push('bad subject')
  if (!isQuestionId(body.questionId) || !String(body.questionId).startsWith(`${body.subject}-`)) problems.push('bad questionId')
  if (body.parts !== undefined && (!Array.isArray(body.parts) || body.parts.length > LIMITS.parts || !body.parts.every(isPartId))) problems.push('bad parts')
  const answers = {}
  if (!isObject(body.answers) || Object.keys(body.answers).length > LIMITS.parts) problems.push('answers is not an object')
  else
    for (const [partId, value] of Object.entries(body.answers)) {
      if (!isPartId(partId)) {
        problems.push(`bad part id ${partId}`)
        continue
      }
      const [answer, problem] = readPartAnswer(value)
      if (problem) problems.push(`${partId}: ${problem}`)
      else answers[partId] = answer
    }
  if (problems.length) return { ok: false, problems }
  return {
    ok: true,
    value: {
      schema: REQUEST_SCHEMA,
      attemptId: body.attemptId,
      answerRevision: body.answerRevision,
      markingRunId: body.markingRunId,
      subject: body.subject,
      questionId: body.questionId,
      parts: body.parts ? [...new Set(body.parts)] : null,
      answers,
    },
  }
}

/** True when the part has no content at all (a deliberate blank, not a missing field). */
export function answerIsEmpty(answer) {
  if (!answer) return true
  const filled = (s) => typeof s === 'string' && s.trim().length > 0
  return !filled(answer.text) && !filled(answer.final) && !(answer.blanks ?? []).some(filled) && !(answer.slots ?? []).some(filled)
}

/**
 * The checks a result must pass before the server returns it or the owner
 * app stores it. A corrupt result is an error, never a quietly fixed grade.
 * `maxima` maps partId -> trusted maximum when known.
 */
export function validateResult(result, { maxima = null, answers = null } = {}) {
  const problems = []
  if (!isObject(result) || result.schema !== RESULT_SCHEMA) return ['not a marking result']
  if (!isUuid(result.attemptId)) problems.push('attemptId')
  if (!isInt(result.answerRevision, 1)) problems.push('answerRevision')
  if (!isUuid(result.markingRunId)) problems.push('markingRunId')
  if (!isQuestionId(result.questionId)) problems.push('questionId')
  if (!isInt(result.resultRevision, 1)) problems.push('resultRevision')
  if (!Array.isArray(result.parts)) return [...problems, 'parts']
  const seenParts = new Set()
  for (const part of result.parts) {
    const where = `part ${part?.partId}`
    if (!isObject(part) || !isPartId(part.partId)) {
      problems.push('bad part')
      continue
    }
    if (seenParts.has(part.partId)) problems.push(`${where}: duplicate`)
    seenParts.add(part.partId)
    if (!PART_STATUSES.includes(part.status)) problems.push(`${where}: status`)
    if (!isInt(part.maxScore, 0, 100)) problems.push(`${where}: maxScore`)
    if (maxima && maxima[part.partId] !== undefined && maxima[part.partId] !== part.maxScore) problems.push(`${where}: maxScore differs from the question`)
    if (part.status === 'marked') {
      if (!isInt(part.score, 0, part.maxScore)) problems.push(`${where}: score out of range`)
    } else if (part.score !== null) problems.push(`${where}: unresolved part has a score`)
    if (part.status === 'error' && (!isObject(part.error) || typeof part.error.code !== 'string')) problems.push(`${where}: error without a code`)
    if (!Array.isArray(part.points)) {
      problems.push(`${where}: points`)
      continue
    }
    const seenPoints = new Set()
    let counted = 0
    for (const point of part.points) {
      if (!isObject(point) || typeof point.id !== 'string' || seenPoints.has(point.id)) {
        problems.push(`${where}: bad or duplicate point`)
        continue
      }
      seenPoints.add(point.id)
      if (!POINT_DECISIONS.includes(point.decision)) problems.push(`${where} ${point.id}: decision`)
      if (!isInt(point.maxMarks, 1, 20)) problems.push(`${where} ${point.id}: maxMarks`)
      if (point.decision === 'uncertain') {
        if (point.awarded !== null) problems.push(`${where} ${point.id}: uncertain point has an award`)
      } else if (!isInt(point.awarded, 0, point.maxMarks)) problems.push(`${where} ${point.id}: award out of range`)
      else if (point.decision !== 'counted' && point.awarded !== 0) problems.push(`${where} ${point.id}: ${point.decision} point awarded marks`)
      if (point.decision === 'counted') counted += point.awarded
      if (point.evidence !== null && point.evidence !== undefined) {
        if (typeof point.evidence !== 'string') problems.push(`${where} ${point.id}: evidence`)
        else if (answers && !evidenceInAnswer(point.evidence, answers[part.partId])) problems.push(`${where} ${point.id}: evidence is not in the answer`)
      }
    }
    if (part.status === 'marked' && part.points.length && part.mode !== 'levels' && counted !== part.score) problems.push(`${where}: points don't add up to the score`)
  }
  return problems
}

const squashSpace = (s) => s.replace(/\s+/g, ' ').trim()

/** Evidence must be copied from the learner's own answer (whitespace aside). */
export function evidenceInAnswer(evidence, answer) {
  if (typeof evidence !== 'string' || !evidence.trim() || !answer) return false
  const needle = squashSpace(evidence)
  const hay = [answer.text, answer.final, ...(answer.slots ?? []), ...(answer.blanks ?? [])].filter((s) => typeof s === 'string').map(squashSpace)
  return hay.some((h) => h.includes(needle))
}

/**
 * Validates a feedback request: the original answers plus the effective
 * decisions (after the owner's corrections) that feedback must explain.
 */
export function readFeedbackRequest(body) {
  const problems = []
  if (!isObject(body)) return { ok: false, problems: ['body is not an object'] }
  const allowed = new Set(['schema', 'attemptId', 'answerRevision', 'markingRevision', 'subject', 'questionId', 'answers', 'parts'])
  for (const key of Object.keys(body)) if (!allowed.has(key)) problems.push(`unexpected field ${key}`)
  if (body.schema !== FEEDBACK_SCHEMA) problems.push('wrong schema')
  if (!isUuid(body.attemptId)) problems.push('attemptId')
  if (!isInt(body.answerRevision, 1, 1e9)) problems.push('answerRevision')
  if (!isInt(body.markingRevision, 1, 1e9)) problems.push('markingRevision')
  if (!/^\d{4}$/.test(body.subject ?? '') || !isQuestionId(body.questionId) || !String(body.questionId).startsWith(`${body.subject}-`)) problems.push('question')
  const answers = {}
  if (!isObject(body.answers)) problems.push('answers')
  else
    for (const [partId, value] of Object.entries(body.answers)) {
      const [answer, problem] = isPartId(partId) ? readPartAnswer(value) : [null, 'bad part id']
      if (problem) problems.push(`${partId}: ${problem}`)
      else answers[partId] = answer
    }
  const parts = []
  if (!Array.isArray(body.parts) || body.parts.length === 0 || body.parts.length > LIMITS.parts) problems.push('parts')
  else
    for (const p of body.parts) {
      if (!isObject(p) || !isPartId(p.partId) || !(p.score === null || isInt(p.score, 0, 100)) || typeof p.overridden !== 'boolean' || !Array.isArray(p.points) || p.points.length > 40) {
        problems.push('bad part')
        continue
      }
      const points = []
      for (const pt of p.points) {
        if (!isObject(pt) || typeof pt.id !== 'string' || !POINT_DECISIONS.includes(pt.decision) || !(pt.awarded === null || isInt(pt.awarded, 0, 20))) problems.push(`${p.partId}: bad point`)
        else points.push({ id: pt.id, awarded: pt.awarded, decision: pt.decision })
      }
      parts.push({ partId: p.partId, score: p.score, overridden: p.overridden, points })
    }
  if (problems.length) return { ok: false, problems }
  return { ok: true, value: { schema: FEEDBACK_SCHEMA, attemptId: body.attemptId, answerRevision: body.answerRevision, markingRevision: body.markingRevision, subject: body.subject, questionId: body.questionId, answers, parts } }
}
