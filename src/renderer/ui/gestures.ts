import { useEffect, type RefObject } from 'react'

/**
 * Touch gestures, like native apps:
 * - 'right': swipe the screen to the right to go back (the screen follows the finger).
 * - 'down': pull a sheet down to close it (only when it is scrolled to the top).
 * Mouse and pen are ignored, so nothing changes on a computer.
 */
export function useSwipe(ref: RefObject<HTMLElement | null>, direction: 'right' | 'down', onSwipe: () => void, enabled = true): void {
  useEffect(() => {
    const el = ref.current
    if (!el || !enabled) return
    let startX = 0
    let startY = 0
    let startT = 0
    let tracking = false
    let dragging = false
    let delta = 0

    const reset = (animate: boolean): void => {
      el.style.transition = animate ? 'transform .2s ease-out' : ''
      el.style.transform = ''
    }

    const onStart = (e: TouchEvent): void => {
      if (e.touches.length !== 1) return
      const target = e.target as HTMLElement
      // Leave text fields, horizontal scrollers and the GIF grid alone.
      if (target.closest('input, textarea, select, .gif-picker, .picker, [data-no-swipe]')) return
      if (direction === 'down' && el.scrollTop > 0) return
      const t = e.touches[0]
      startX = t.clientX
      startY = t.clientY
      startT = Date.now()
      tracking = true
      dragging = false
      delta = 0
    }

    const onMove = (e: TouchEvent): void => {
      if (!tracking) return
      const t = e.touches[0]
      const dx = t.clientX - startX
      const dy = t.clientY - startY
      const main = direction === 'right' ? dx : dy
      const cross = direction === 'right' ? dy : dx
      if (!dragging) {
        // Decide once the finger has moved a little: our direction, or let the page scroll.
        if (Math.abs(main) < 10 && Math.abs(cross) < 10) return
        if (main <= 0 || Math.abs(cross) > Math.abs(main)) {
          tracking = false
          return
        }
        dragging = true
        el.style.transition = ''
      }
      delta = Math.max(0, main)
      el.style.transform = direction === 'right' ? `translateX(${delta}px)` : `translateY(${delta}px)`
      if (e.cancelable) e.preventDefault()
    }

    const onEnd = (): void => {
      if (!tracking) return
      tracking = false
      if (!dragging) return
      const size = direction === 'right' ? el.clientWidth : el.clientHeight
      const fast = delta / Math.max(1, Date.now() - startT) > 0.6
      if (delta > size * 0.3 || (fast && delta > 40)) {
        el.style.transition = 'transform .18s ease-out'
        el.style.transform = direction === 'right' ? 'translateX(100%)' : 'translateY(100%)'
        window.setTimeout(() => {
          onSwipe()
          reset(false)
        }, 170)
      } else {
        reset(true)
      }
    }

    el.addEventListener('touchstart', onStart, { passive: true })
    el.addEventListener('touchmove', onMove, { passive: false })
    el.addEventListener('touchend', onEnd)
    el.addEventListener('touchcancel', onEnd)
    return () => {
      el.removeEventListener('touchstart', onStart)
      el.removeEventListener('touchmove', onMove)
      el.removeEventListener('touchend', onEnd)
      el.removeEventListener('touchcancel', onEnd)
      reset(false)
    }
  }, [ref, direction, onSwipe, enabled])
}
