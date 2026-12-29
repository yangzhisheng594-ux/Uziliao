import { flushSync } from 'react-dom'

/**
 * 返回动效：用浏览器同文档 View Transitions 给「旧页滑出 + 新页滑入」拍快照。
 * 不延迟业务状态更新；不支持或开启「减少动态效果」时返回 false，由调用方直接更新并走 CSS 兜底。
 * 只负责动效，不碰导航模型与页面内容。
 */
type ViewTransitionLike = {
  finished: Promise<void>
  skipTransition?: () => void
}

type ViewTransitionDocument = Document & {
  startViewTransition?: (callback: () => void | Promise<void>) => ViewTransitionLike
}

let motionSerial = 0

export function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

export function supportsViewTransition(): boolean {
  return typeof document !== 'undefined' && typeof (document as ViewTransitionDocument).startViewTransition === 'function' && !prefersReducedMotion()
}

/** 尝试启动一次返回转场；返回 true 表示已接管 update，false 表示未启动（尚未调用 update）。 */
export function startBackTransition(update: () => void): boolean {
  const doc = document as ViewTransitionDocument
  if (!supportsViewTransition() || typeof doc.startViewTransition !== 'function') return false
  const root = document.documentElement
  const serial = ++motionSerial
  root.dataset.navMotion = 'back'
  try {
    const transition = doc.startViewTransition(() => { flushSync(update) })
    Promise.resolve(transition.finished).catch(() => undefined).finally(() => {
      if (serial === motionSerial) delete root.dataset.navMotion
    })
    return true
  } catch {
    if (serial === motionSerial) delete root.dataset.navMotion
    return false
  }
}

/** 子页面/浮层内返回：支持转场就带返回动效，不支持就直接执行。 */
export function runBackMotion(update: () => void): void {
  if (!startBackTransition(update)) update()
}