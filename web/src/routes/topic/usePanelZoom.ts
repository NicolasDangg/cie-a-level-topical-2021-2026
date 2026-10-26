import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

export const MIN_ZOOM = 1
export const MAX_ZOOM = 4

// Kept for the visit so the next question opens at the same size.
let lastZoom = MIN_ZOOM

const clamp = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z))

type GestureEvent = UIEvent & { scale: number; clientX: number; clientY: number }

/**
 * Pinch zoom confined to one scroll container. The browser would otherwise zoom
 * the whole page: Chrome, Edge and Firefox deliver a trackpad pinch as a wheel
 * event with ctrlKey set, Safari as gesture events, touch screens as two touches.
 * The caller widens `content` to `zoom` × the column, so the container scrolls in
 * both directions and overlays laid out in percentages stay in place.
 */
export function usePanelZoom(scroller: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>) {
  const [zoom, setZoomState] = useState(lastZoom)
  const zoomRef = useRef(lastZoom)
  // Scroll position for the zoom being rendered; pinch events can outrun renders.
  const pending = useRef<{ left: number; top: number } | null>(null)

  // Zoom to `next`, keeping the point at (clientX, clientY) under the pointer.
  const zoomTo = useCallback(
    (next: number, clientX?: number, clientY?: number) => {
      const el = scroller.current
      const box = content.current
      const prev = zoomRef.current
      next = clamp(next)
      if (!el || !box || next === prev) return
      const rect = el.getBoundingClientRect()
      const fx = clientX === undefined ? el.clientWidth / 2 : clientX - rect.left
      const fy = clientY === undefined ? el.clientHeight / 2 : clientY - rect.top
      // Content origin within the scrolled area; only the content itself scales.
      const ox = box.offsetLeft
      const oy = box.offsetTop
      const r = next / prev
      const from = pending.current ?? { left: el.scrollLeft, top: el.scrollTop }
      pending.current = {
        left: ox + (from.left + fx - ox) * r - fx,
        top: oy + (from.top + fy - oy) * r - fy,
      }
      zoomRef.current = next
      lastZoom = next
      setZoomState(next)
    },
    [scroller, content],
  )

  // The content has its new width; scroll so the pinched point stays put.
  useLayoutEffect(() => {
    const el = scroller.current
    const target = pending.current
    pending.current = null
    if (el && target) el.scrollTo(target.left, target.top)
  }, [zoom, scroller])

  useEffect(() => {
    const el = scroller.current
    if (!el) return

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      // Trackpad pinches send small deltas; a ctrl+mouse-wheel notch sends ~100.
      const delta = Math.max(-50, Math.min(50, e.deltaY))
      zoomTo(zoomRef.current * Math.exp(-delta * 0.01), e.clientX, e.clientY)
    }

    let gestureStart = 1
    const onGestureStart = (e: Event) => {
      e.preventDefault()
      gestureStart = zoomRef.current
    }
    const onGestureChange = (e: Event) => {
      e.preventDefault()
      const g = e as GestureEvent
      zoomTo(gestureStart * g.scale, g.clientX, g.clientY)
    }

    let pinch: { distance: number; zoom: number } | null = null
    const spread = (t: TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY)
    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 2) pinch = { distance: spread(e.touches), zoom: zoomRef.current }
    }
    const onTouchMove = (e: TouchEvent) => {
      if (!pinch || e.touches.length !== 2) return
      e.preventDefault()
      const [a, b] = [e.touches[0], e.touches[1]]
      zoomTo(pinch.zoom * (spread(e.touches) / pinch.distance), (a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2)
    }
    const onTouchEnd = (e: TouchEvent) => {
      if (e.touches.length < 2) pinch = null
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('gesturestart', onGestureStart)
    el.addEventListener('gesturechange', onGestureChange)
    el.addEventListener('touchstart', onTouchStart, { passive: true })
    el.addEventListener('touchmove', onTouchMove, { passive: false })
    el.addEventListener('touchend', onTouchEnd)
    el.addEventListener('touchcancel', onTouchEnd)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('gesturestart', onGestureStart)
      el.removeEventListener('gesturechange', onGestureChange)
      el.removeEventListener('touchstart', onTouchStart)
      el.removeEventListener('touchmove', onTouchMove)
      el.removeEventListener('touchend', onTouchEnd)
      el.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [scroller, zoomTo])

  return { zoom, zoomTo }
}
