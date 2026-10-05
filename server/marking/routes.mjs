// Signed-in marking routes, keyed "METHOD name" for server/owner/handler.mjs,
// which has already checked the session and the request's origin.
//
//   POST /owner/api/mark       MarkRequest     -> MarkResult
//   POST /owner/api/feedback   FeedbackRequest -> FeedbackResult
//   GET  /owner/api/usage      today's recorded spend and this hour's calls
import { LIMITS, readFeedbackRequest, readMarkRequest } from '../contract/marking.mjs'
import { errorJson, json, readJson } from '../owner/http.mjs'
import { writeFeedback } from './feedback.mjs'
import { checkBudget, recordUsage, usageToday } from './limits.mjs'
import { MarkingRefused, markQuestion } from './mark.mjs'

function refusal(err) {
  if (!(err instanceof MarkingRefused)) throw err
  const body = { error: { code: err.code, message: err.message } }
  // Signed-in owner only: detailed diagnostics are safe to return here.
  if (err.diagnostics) body.diagnostics = err.diagnostics
  return json(body, { status: err.status })
}

/**
 * Builds the routes; tests pass a mock fetch. OWNER_RUBRICS_DIR points local
 * checks at test rubrics; it is ignored on Vercel.
 */
export function makeMarkingRoutes({ fetchImpl, rubricsDir = process.env.VERCEL ? undefined : process.env.OWNER_RUBRICS_DIR || undefined } = {}) {
  return {
    async 'POST mark'({ request, store, env }) {
      const parsed = readMarkRequest(await readJson(request, LIMITS.requestBytes))
      if (!parsed.ok) return errorJson(400, 'bad_request', `Invalid request: ${parsed.problems.slice(0, 3).join('; ')}`)
      const m = parsed.value
      let refusedBy = null
      const budget = async () => (refusedBy = await checkBudget(store, env, { duplicateKey: `${m.markingRunId}:${m.questionId}:${m.answerRevision}` }))
      try {
        const result = await markQuestion(m, { env, fetchImpl, budget, rubricsDir })
        await recordUsage(store, result.diagnostics.calls)
        if (refusedBy?.code === 'duplicate' || refusedBy?.code === 'rate_limited')
          return errorJson(429, refusedBy.code, 'Too many marking requests. Wait a moment and try again.', { 'Retry-After': String(refusedBy.retryAfter) })
        return json(result)
      } catch (err) {
        if (err instanceof MarkingRefused && err.diagnostics?.calls) await recordUsage(store, err.diagnostics.calls)
        return refusal(err)
      }
    },

    async 'POST feedback'({ request, store, env }) {
      const parsed = readFeedbackRequest(await readJson(request, LIMITS.requestBytes))
      if (!parsed.ok) return errorJson(400, 'bad_request', `Invalid request: ${parsed.problems.slice(0, 3).join('; ')}`)
      try {
        const result = await writeFeedback(parsed.value, { env, fetchImpl, rubricsDir, budget: () => checkBudget(store, env) })
        await recordUsage(store, result.diagnostics.calls)
        return json(result)
      } catch (err) {
        if (err instanceof MarkingRefused && err.diagnostics?.calls) await recordUsage(store, err.diagnostics.calls)
        return refusal(err)
      }
    },

    async 'GET usage'({ store }) {
      return json(await usageToday(store))
    },
  }
}

export const markingRoutes = makeMarkingRoutes()
