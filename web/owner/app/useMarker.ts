import { useCallback, useEffect, useRef, useState } from 'react'
import type { ExtractedQuestion } from '../../src/content/types'
import type { Attempt } from './attempts'
import { mergeResult, partsToMark, recordFailure, requestMarking, revisionFor, runBounded, type Phase } from './marking'
import { OwnerApiError, useSession } from './session'

/**
 * Marking from the owner app. One run at a time per question (double clicks
 * are ignored), every run has its own id, and only the latest run's response
 * for the current answers is applied. Leaving the page aborts what's in flight.
 */
export function useMarker(phase: Phase, update: (change: (a: Attempt) => Attempt) => void, latest: () => Attempt) {
  const { api } = useSession()
  const runs = useRef(new Map<string, string>())
  const [busy, setBusy] = useState<Record<string, boolean>>({})
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const controller = useRef(new AbortController())
  useEffect(() => {
    const c = new AbortController()
    controller.current = c
    return () => c.abort()
  }, [])

  const mark = useCallback(
    async (question: ExtractedQuestion, only?: string[]) => {
      const a = latest()
      if (runs.current.has(`busy:${question.id}`)) return
      const parts = only ?? partsToMark(a, phase, question)
      if (!parts.length) return
      const runId = crypto.randomUUID()
      const answerRevision = revisionFor(a, phase, question.id)
      runs.current.set(question.id, runId)
      runs.current.set(`busy:${question.id}`, runId)
      setBusy((b) => ({ ...b, [question.id]: true }))
      try {
        const sent = await requestMarking(api, a, phase, question, parts, runId, controller.current.signal)
        update((now) => mergeResult(now, phase, question, sent, runs.current.get(question.id)) ?? now)
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return
        if (err instanceof OwnerApiError && err.status === 401) return // the session has ended; nothing to record
        update((now) => (runs.current.get(question.id) === runId ? (recordFailure(now, phase, question, parts, err as Error, answerRevision) ?? now) : now))
      } finally {
        runs.current.delete(`busy:${question.id}`)
        setBusy((b) => ({ ...b, [question.id]: false }))
      }
    },
    [api, latest, phase, update],
  )

  /** Marks every question still needing it, two at a time. */
  const markAll = useCallback(
    async (questions: ExtractedQuestion[]) => {
      const todo = questions.filter((q) => partsToMark(latest(), phase, q).length > 0)
      if (!todo.length) return
      setProgress({ done: 0, total: todo.length })
      await runBounded(todo, 2, (q) => mark(q), (done) => setProgress({ done, total: todo.length }))
      setProgress(null)
    },
    [latest, mark, phase],
  )

  return { mark, markAll, busy, progress }
}
