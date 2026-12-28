import { useRef } from 'react'
import type { TouchEvent } from 'react'

const tab_paths = ['/app/calendar', '/app/statistics', '/app/settings']
function has_blocking_overlay() {
  return Boolean(document.querySelector('dialog[open], [aria-modal="true"], [role="alertdialog"]'))
    || (CSS.supports('selector(:popover-open)') && Boolean(document.querySelector(':popover-open')))
}

type SwipeStart = { path: string; id: number; x: number; y: number }

function uses_own_gesture(target: Element, boundary: HTMLElement) {
  if (target.closest('[data-month-swipe], input, textarea, select, [contenteditable], .reorder-handle')) {
    return true
  }

  // Let scrollable lists consume their own gesture even when they are at an edge.
  for (let element: Element | null = target; element && element !== boundary; element = element.parentElement) {
    const { overflowX } = window.getComputedStyle(element)
    if ((overflowX === 'auto' || overflowX === 'scroll') && element.scrollWidth > element.clientWidth) {
      return true
    }
  }
  return false
}

export function useTabSwipe(path: string, navigate: (path: string) => void) {
  const start = useRef<SwipeStart | null>(null)
  const tab_index = tab_paths.indexOf(path)

  function clear() {
    start.current = null
  }

  function onTouchStartCapture(event: TouchEvent<HTMLElement>) {
    clear()
    if (tab_index < 0 || event.touches.length !== 1 || has_blocking_overlay()) {
      return
    }
    const target = event.target
    if (!(target instanceof Element) || !event.currentTarget.contains(target)
      || uses_own_gesture(target, event.currentTarget)) {
      return
    }

    const touch = event.touches[0]
    // Leave screen-edge gestures available to the OS and WebView.
    if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24) {
      return
    }
    start.current = { path, id: touch.identifier, x: touch.clientX, y: touch.clientY }
  }

  function onTouchMoveCapture(event: TouchEvent<HTMLElement>) {
    const gesture = start.current
    if (!gesture) return
    const touch = event.touches[0]
    if (event.touches.length !== 1 || touch.identifier !== gesture.id) {
      clear()
      return
    }

    const dx = Math.abs(touch.clientX - gesture.x)
    const dy = Math.abs(touch.clientY - gesture.y)
    if (dy >= 10 && dy >= dx) {
      clear()
    }
  }

  function onTouchEndCapture(event: TouchEvent<HTMLElement>) {
    const gesture = start.current
    clear()
    if (!gesture || gesture.path !== path || has_blocking_overlay()) {
      return
    }

    const touch = Array.from(event.changedTouches).find(item => item.identifier === gesture.id)
    if (!touch) return
    const dx = touch.clientX - gesture.x
    const dy = touch.clientY - gesture.y
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.5) {
      return
    }

    if (event.cancelable) event.preventDefault()
    const next = tab_paths[tab_index + (dx < 0 ? 1 : -1)]
    if (next) navigate(next)
  }

  return { onTouchStartCapture, onTouchMoveCapture, onTouchEndCapture, onTouchCancelCapture: clear }
}
