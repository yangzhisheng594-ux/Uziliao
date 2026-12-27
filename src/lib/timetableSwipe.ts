/**
 * 课表左右滑切周的多指状态机（纯逻辑，供 TimetablePage 与属性测试共用）。
 *
 * 口径：一根手指拖动切周时，第二根手指按下只冻结当前位移，绝不重置起点或让页面弹走；
 * 多余手指抬起后从冻结位置继续跟手；主手指抬起时把跟手权交给剩下的手指并保留已拖位移。
 */

export type SwipePoint = { id: number; x: number; y: number }

export type SwipeState = {
  /** 当前跟手的那根手指 */
  primaryId: number
  /** 位移基准：dx = 当前手指 x - startX（换手时重算基准以保持 dx 连续） */
  startX: number
  startY: number
  lastX: number
  lastY: number
  /** 相对起点的原始位移 */
  dx: number
  dy: number
  /** 多指按住时冻结，不跟随任何手指移动 */
  frozen: boolean
}

export function swipeStart(points: SwipePoint[], prev: SwipeState | null): SwipeState | null {
  if (prev) {
    // 已有一根手指在拖：第二根手指按下只冻结，不重置位移
    return prev.frozen ? prev : { ...prev, frozen: true }
  }
  const p = points[0]
  if (!p) return null
  return {
    primaryId: p.id,
    startX: p.x,
    startY: p.y,
    lastX: p.x,
    lastY: p.y,
    dx: 0,
    dy: 0,
    frozen: points.length > 1,
  }
}

export function swipeMove(state: SwipeState, points: SwipePoint[]): { state: SwipeState; moved: boolean } {
  if (points.length !== 1) {
    // 多指还在屏上：保持冻结，dx/dy 一个像素都不动
    return { state: state.frozen ? state : { ...state, frozen: true }, moved: false }
  }
  const p = points[0]
  if (state.frozen) {
    // 退回单指：重算起点，保证 dx 不跳，同时接下来能继续跟手
    return {
      state: {
        ...state,
        frozen: false,
        primaryId: p.id,
        startX: p.x - state.dx,
        startY: p.y - state.dy,
        lastX: p.x,
        lastY: p.y,
      },
      moved: false,
    }
  }
  const primary = points.find(pt => pt.id === state.primaryId) ?? p
  return {
    state: {
      ...state,
      primaryId: primary.id,
      lastX: primary.x,
      lastY: primary.y,
      dx: primary.x - state.startX,
      dy: primary.y - state.startY,
    },
    moved: true,
  }
}

export function swipeEnd(state: SwipeState, remaining: SwipePoint[]): { state: SwipeState | null; finished: boolean; dx: number; dy: number } {
  if (remaining.length > 0) {
    // 还有手指按在屏上：不结算、不弹走，把跟手权交给剩下那根并保留 dx/dy
    const next = remaining.find(pt => pt.id === state.primaryId) ?? remaining[0]
    return {
      state: {
        ...state,
        frozen: false,
        primaryId: next.id,
        startX: next.x - state.dx,
        startY: next.y - state.dy,
        lastX: next.x,
        lastY: next.y,
      },
      finished: false,
      dx: state.dx,
      dy: state.dy,
    }
  }
  return { state: null, finished: true, dx: state.dx, dy: state.dy }
}