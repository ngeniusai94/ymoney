import { useCallback, useLayoutEffect, useRef } from 'react'
import type { MouseEvent, TouchEvent } from 'react'

const tab_paths = ['/app/calendar', '/app/statistics', '/app/settings']
function has_blocking_overlay() {
  return Boolean(document.querySelector('dialog[open], [aria-modal="true"], [role="alertdialog"]'))
    || (CSS.supports('selector(:popover-open)') && Boolean(document.querySelector(':popover-open')))
}

type SwipeStart = {
  id: number
  x: number
  y: number
  time: number
  width: number
  horizontal: boolean
}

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
  const content = useRef<HTMLElement>(null)
  const start = useRef<SwipeStart | null>(null)
  const offset = useRef(0)
  const animation = useRef<Animation | null>(null)
  const pending_tab = useRef<{ path: string; enter_from: number } | null>(null)
  const suppress_click = useRef(false)
  const tab_index = tab_paths.indexOf(path)

  const move_to = useCallback((x: number) => {
    offset.current = x
    if (content.current) content.current.style.left = x ? x + 'px' : ''
  }, [])

  const animate_to = useCallback((x: number, duration: number, on_finish?: () => void) => {
    const element = content.current
    const from = offset.current
    if (!element?.animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      move_to(0)
      on_finish?.()
      return
    }
    move_to(x)
    if (from === x) {
      on_finish?.()
      return
    }
    // Relative positioning leaves fixed controls and the bottom tab bar anchored.

    const transition = element.animate([{ left: from + 'px' }, { left: x + 'px' }], {
      duration,
      easing: 'cubic-bezier(.22,.61,.36,1)',
    })
    animation.current = transition
    transition.onfinish = () => {
      if (animation.current !== transition) return
      animation.current = null
      on_finish?.()
    }
  }, [move_to])

  useLayoutEffect(() => {
    const next = pending_tab.current
    pending_tab.current = null
    if (next?.path === path && !has_blocking_overlay()) {
      move_to(next.enter_from)
      animate_to(0, 220)
    }

    return () => {
      animation.current?.cancel()
      animation.current = null
      start.current = null
      move_to(0)
    }
  }, [path, animate_to, move_to])

  const cancel_gesture = useCallback(() => {
    start.current = null
    if (offset.current && !animation.current) animate_to(0, 180)
  }, [animate_to])

  function onTouchStartCapture(event: TouchEvent<HTMLElement>) {
    if (animation.current || pending_tab.current) return
    if (event.touches.length !== 1) {
      cancel_gesture()
      return
    }
    start.current = null
    suppress_click.current = false
    if (tab_index < 0 || has_blocking_overlay()) return

    const target = event.target
    if (!(target instanceof Element) || !event.currentTarget.contains(target)
      || uses_own_gesture(target, event.currentTarget)) {
      return
    }

    const touch = event.touches[0]
    // Leave screen-edge gestures available to the OS and WebView.
    if (touch.clientX < 24 || touch.clientX > window.innerWidth - 24) return
    start.current = {
      id: touch.identifier, x: touch.clientX, y: touch.clientY,
      time: event.timeStamp, width: event.currentTarget.clientWidth, horizontal: false,
    }
  }

  const on_touch_move = useCallback((event: globalThis.TouchEvent) => {
    const gesture = start.current
    if (!gesture) return
    const touch = event.touches[0]
    if (event.touches.length !== 1 || touch.identifier !== gesture.id || has_blocking_overlay()) {
      cancel_gesture()
      return
    }

    const dx = touch.clientX - gesture.x
    const dy = touch.clientY - gesture.y
    if (!gesture.horizontal) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 5) return
      if (Math.abs(dx) < Math.abs(dy) * 1.5) {
        cancel_gesture()
        return
      }
      gesture.horizontal = true
      suppress_click.current = true
    }

    // Once the browser owns a vertical scroll, do not animate a tab alongside it.
    if (!event.cancelable) {
      cancel_gesture()
      return
    }
    event.preventDefault()

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const next = tab_paths[tab_index + (dx < 0 ? 1 : -1)]
    const drag = Math.max(-gesture.width, Math.min(gesture.width, dx))
    move_to(next ? drag : drag * 0.18)
  }, [cancel_gesture, move_to, tab_index])

  const attach_content = useCallback((element: HTMLElement | null) => {
    content.current = element
    if (!element) return

    // React's delegated touchmove listener is passive.
    element.addEventListener('touchmove', on_touch_move, { passive: false })
    return () => {
      element.removeEventListener('touchmove', on_touch_move)
      content.current = null
    }
  }, [on_touch_move])

  function onTouchEndCapture(event: TouchEvent<HTMLElement>) {
    const gesture = start.current
    start.current = null
    if (!gesture?.horizontal || has_blocking_overlay()) {
      cancel_gesture()
      return
    }

    if (event.cancelable) event.preventDefault()
    const touch = Array.from(event.changedTouches).find(item => item.identifier === gesture.id)
    if (!touch) {
      cancel_gesture()
      return
    }

    const dx = touch.clientX - gesture.x
    const dy = touch.clientY - gesture.y
    const distance = Math.abs(dx)
    const speed = distance / Math.max(1, event.timeStamp - gesture.time)
    const direction = dx < 0 ? 1 : -1
    const next = tab_paths[tab_index + direction]
    const crosses_threshold = distance >= Math.max(48, gesture.width * 0.18) || (distance >= 24 && speed >= 0.45)
    if (!next || !crosses_threshold || distance < Math.abs(dy) * 1.5) {
      cancel_gesture()
      return
    }

    animate_to(-direction * gesture.width, 160, () => {
      if (has_blocking_overlay()) {
        move_to(0)
        return
      }
      pending_tab.current = { path: next, enter_from: direction * gesture.width }
      navigate(next)
    })
  }

  function onClickCapture(event: MouseEvent<HTMLElement>) {
    if (!suppress_click.current || event.detail === 0) return
    suppress_click.current = false
    event.preventDefault()
    event.stopPropagation()
  }

  return {
    ref: attach_content, onClickCapture, onTouchStartCapture, onTouchEndCapture,
    onTouchCancelCapture: cancel_gesture,
  }
}
