import { useEffect, useRef } from 'react'

/**
 * 最顶层浮层的返回键栈：确认框、更新面板、导入弹层这类全屏遮罩挂进来，
 * 安卓返回键 / Esc 先按「打开顺序的逆序」逐层关闭，再交给页面自己的 library-back 处理。
 * 光靠 library-back 事件监听会按「组件挂载顺序」触发，嵌套弹层（比如录音页上的确认框）
 * 会被父页面抢先消费掉，所以全屏弹层统一走栈。
 */
type BackHandler = () => void

const stack: BackHandler[] = []

export function pushBackLayer(handler: BackHandler): () => void {
  stack.push(handler)
  let removed = false
  return () => {
    if (removed) return
    removed = true
    const index = stack.lastIndexOf(handler)
    if (index >= 0) stack.splice(index, 1)
  }
}

/** 处理栈顶浮层；返回 true 表示已消费这次返回。 */
export function handleTopBackLayer(): boolean {
  const top = stack[stack.length - 1]
  if (!top) return false
  top()
  return true
}

export function backLayerCount(): number {
  return stack.length
}

/** 只给单测用：清空残留栈，避免测试之间互相串。 */
export function resetBackLayersForTest() {
  stack.length = 0
}

/** 组件里挂一层：active 为 true 时入栈，关闭或卸载时自动出栈。 */
export function useBackLayer(active: boolean, handler: BackHandler) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    if (!active) return
    return pushBackLayer(() => ref.current())
  }, [active])
}