import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import type { DocumentRecord } from '../../lib/storage'
import { readJson } from '../../lib/storage'

// 书架/资料库共用：第一段长按弹菜单，继续按住才进拖拽；浮层跟手，其余卡片按静态槽位让位（手机桌面同款）
const MENU_HOLD_MS = 380

export function useGridReorder(enabled: boolean, opts?: { onMenu?: (id: string, x: number, y: number) => void; onMenuClose?: () => void }) {
  const [order, setOrder] = useState<string[]>(() => { const v = readJson<unknown>('ziliaoku-shelf-order', []); return Array.isArray(v) ? v.filter((item): item is string => typeof item === 'string') : [] })
  const [dragId, setDragId] = useState<string | null>(null)
  const press = useRef<{ id: string; x: number; y: number; pointerId: number; menuTimer: number; dragTimer: number; stage: 0 | 1 | 2 } | null>(null)
  const ghostRef = useRef<HTMLElement | null>(null)
  const ghostStart = useRef({ x: 0, y: 0 })
  const ghostTo = useRef({ x: 0, y: 0 })
  const ghostRaf = useRef(0)
  const targetRef = useRef<string | null>(null)
  const suppressClick = useRef(false)
  const gridRef = useRef<HTMLDivElement | null>(null)
  const slots = useRef<{ left: number; top: number }[]>([])
  const visualOrder = useRef<string[]>([])
  const shiftMap = useRef<Map<string, { dx: number; dy: number }>>(new Map())
  const dragIdRef = useRef<string | null>(null)
  const optsRef = useRef(opts)
  optsRef.current = opts

  const orderIndex = useMemo(() => (id: string) => { const i = order.indexOf(id); return i < 0 ? Number.MAX_SAFE_INTEGER : i }, [order])

  const tileOf = (id: string) => gridRef.current?.querySelector<HTMLElement>(`[data-doc-id="${id}"]`) ?? null

  // 滚动原则：没在拖拽的时候，一根手指都不许拦，页面必须能自由滑。
  // 以前是 pointerdown 就全局锁 touchmove、等 pointerup 解锁，结果抬手事件一旦被系统手势（小布识屏）吃掉，
  // 锁就永久挂在 document 上，整个 App 所有页面全滑不动——书架、隐私政策、真题全中招。
  // 现在只认一件事：真的进了拖拽（dragIdRef 有值）才拦 touchmove，避免拖卡片时页面跟着滚。
  useEffect(() => {
    const guard = (event: TouchEvent) => {
      if (!dragIdRef.current) return
      if (event.cancelable) event.preventDefault()
    }
    document.addEventListener('touchmove', guard, { passive: false })
    return () => document.removeEventListener('touchmove', guard)
  }, [])

  const clearGhost = () => {
    if (ghostRaf.current) { cancelAnimationFrame(ghostRaf.current); ghostRaf.current = 0 }
    ghostRef.current?.remove()
    ghostRef.current = null
    targetRef.current = null
    dragIdRef.current = null
    if (gridRef.current) gridRef.current.style.touchAction = ''
    setDragId(null)
  }

  const stopPress = () => {
    const p = press.current
    if (p) { window.clearTimeout(p.menuTimer); window.clearTimeout(p.dragTimer) }
    press.current = null
  }

  /** 让位位移只用「按下瞬间抓的静态槽位表」计算，绝不读动画中的实时 rect——那是上下拖时左右乱晃的根因。 */
  const applyShift = () => {
    const grid = gridRef.current
    const shift = shiftMap.current
    if (!grid || shift.size === 0) return
    shiftMap.current = new Map()
    shift.forEach(({ dx, dy }, id) => {
      if (id === dragIdRef.current) return
      const el = tileOf(id)
      if (!el) return
      el.style.transition = 'none'
      el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`
      void el.offsetWidth
      el.style.transition = 'transform 180ms cubic-bezier(.2, .9, .2, 1)'
      el.style.transform = ''
    })
  }

  useLayoutEffect(() => { applyShift() }, [order])

  const commitReorder = (fromId: string, toId: string) => {
    const from = visualOrder.current.indexOf(fromId)
    const to = visualOrder.current.indexOf(toId)
    if (from < 0 || to < 0 || from === to) return
    const a = slots.current[from]
    const b = slots.current[to]
    if (!a || !b) return
    const next = visualOrder.current.slice()
    const shift = new Map<string, { dx: number; dy: number }>()
    // 同一列里上下换位就用交换，不做整排插队——插队会把左右两列全推着横移，看着就是"晃"
    if (Math.abs(a.left - b.left) < 1) {
      next[from] = toId
      next[to] = fromId
      shift.set(fromId, { dx: 0, dy: a.top - b.top })
      shift.set(toId, { dx: 0, dy: b.top - a.top })
    } else {
      next.splice(from, 1)
      next.splice(to, 0, fromId)
      next.forEach((id, newIdx) => {
        const oldIdx = visualOrder.current.indexOf(id)
        const oa = slots.current[oldIdx]
        const ob = slots.current[newIdx]
        if (oldIdx < 0 || oldIdx === newIdx || !oa || !ob) return
        shift.set(id, { dx: oa.left - ob.left, dy: oa.top - ob.top })
      })
    }
    shiftMap.current = shift
    visualOrder.current = next
    setOrder(next)
    try { localStorage.setItem('ziliaoku-shelf-order', JSON.stringify(next)) } catch { /* 存不下就只留内存顺序 */ }
  }

  /** 克隆整卡做浮层：手指按在卡面哪一点，浮层就一直保持那个相对位置，移动只改 translate。 */
  const armDrag = (id: string) => {
    const el = tileOf(id)
    const grid = gridRef.current
    const p = press.current
    if (!el || !grid || !p) return
    const tiles = [...grid.querySelectorAll<HTMLElement>('[data-doc-id]')]
    // 槽位用 offsetLeft/Top 抓：布局坐标不含 transform，不会被上一次没跑完的动画污染（左右乱晃就是这么来的）
    tiles.forEach(tile => { tile.style.transition = 'none'; tile.style.transform = '' })
    slots.current = tiles.map(tile => ({ left: tile.offsetLeft, top: tile.offsetTop }))
    visualOrder.current = tiles.map(tile => tile.dataset.docId || '')
    const rect = el.getBoundingClientRect()
    const ghost = el.cloneNode(true) as HTMLElement
    ghost.classList.add('zlk-drag-ghost')
    ghost.removeAttribute('data-doc-id')
    ghost.style.left = `${rect.left}px`
    ghost.style.top = `${rect.top}px`
    ghost.style.width = `${rect.width}px`
    ghost.style.height = `${rect.height}px`
    ghost.style.transition = 'none'
    document.body.appendChild(ghost)
    grid.style.touchAction = 'none'
    ghostRef.current = ghost
    ghostStart.current = { x: p.x, y: p.y }
    ghostTo.current = { x: p.x, y: p.y }
    dragIdRef.current = id
    setDragId(id)
    optsRef.current?.onMenuClose?.()
    if (navigator.vibrate) navigator.vibrate(12)
  }

  const flushGhost = () => {
    ghostRaf.current = 0
    const ghost = ghostRef.current
    if (!ghost) return
    ghost.style.transform = `translate3d(${ghostTo.current.x - ghostStart.current.x}px, ${ghostTo.current.y - ghostStart.current.y}px, 0) scale(1.06)`
  }

  const gridDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!enabled || event.button > 0) return
    const tile = (event.target as HTMLElement).closest<HTMLElement>('[data-doc-id]')
    if (!tile || !gridRef.current?.contains(tile)) return
    const id = tile.dataset.docId
    if (!id) return
    stopPress()
    clearGhost()
    suppressClick.current = false
    const p = { id, x: event.clientX, y: event.clientY, pointerId: event.pointerId, stage: 0 as 0 | 1 | 2, menuTimer: 0, dragTimer: 0 }
    // 长按只有一个用途：拖拽排序。功能菜单走卡片右上角的「⋯」，不再抢长按手势。
    // 以前是两段（380ms 弹菜单、再 520ms 进拖拽），手指一动就被判成滑走，长按到底能不能拖全看运气。
    p.dragTimer = window.setTimeout(() => {
      if (press.current !== p) return
      p.stage = 2
      suppressClick.current = true
      armDrag(id)
    }, MENU_HOLD_MS)
    press.current = p
  }

  const gridMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current
    if (!p) return
    if (p.stage < 2) {
      // 进拖拽前容一点手指漂移：真机按住不动也会有 3~8px 抖动
      if (Math.hypot(event.clientX - p.x, event.clientY - p.y) > 14) stopPress()
      return
    }
    ghostTo.current = { x: event.clientX, y: event.clientY }
    if (!ghostRaf.current) ghostRaf.current = requestAnimationFrame(flushGhost)
    const hit = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-doc-id]')
    if (!hit || hit.dataset.docId === p.id) return
    const overId = hit.dataset.docId
    if (!overId || overId === targetRef.current) return
    // 滞回：指针要进到卡片里侧 10px 的区域才换位，卡在两格缝上不会来回反复
    const r = hit.getBoundingClientRect()
    if (event.clientX < r.left + 10 || event.clientX > r.right - 10) return
    if (event.clientY < r.top + 10 || event.clientY > r.bottom - 10) return
    targetRef.current = overId
    commitReorder(p.id, overId)
  }

  const gridUp = () => {
    const held = press.current
    const dragged = held?.stage === 2
    if (held) { try { gridRef.current?.releasePointerCapture(held.pointerId) } catch { /* 已经释放过 */ } }
    stopPress()
    if (!ghostRef.current) return
    const ghost = ghostRef.current
    const base = ghost.style.transform || ''
    ghost.style.transition = 'transform 200ms cubic-bezier(.22, .9, .24, 1), opacity 200ms ease'
    ghost.style.transform = `${base} scale(.96)`
    ghost.style.opacity = '0'
    window.setTimeout(() => { if (ghostRef.current === ghost) clearGhost(); else ghost.remove() }, 210)
    dragIdRef.current = null
    setDragId(null)
    if (dragged) {
      suppressClick.current = true
      window.setTimeout(() => { suppressClick.current = false }, 320)
    }
  }

  const handleOpen = (document: DocumentRecord, open: (document: DocumentRecord) => void) => {
    if (suppressClick.current) { suppressClick.current = false; return }
    open(document)
  }

  useEffect(() => () => { stopPress(); clearGhost() }, [])

  return { orderIndex, dragId, gridRef, handleOpen, gridProps: { onPointerDown: gridDown, onPointerMove: gridMove, onPointerUp: gridUp, onPointerCancel: gridUp } }
}
