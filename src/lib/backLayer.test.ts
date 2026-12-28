import { describe, expect, it, beforeEach } from 'vitest'
import { backLayerCount, handleTopBackLayer, pushBackLayer, resetBackLayersForTest } from './backLayer'

describe('backLayer 顶层返回栈', () => {
  beforeEach(() => resetBackLayersForTest())

  it('空栈不消费返回', () => {
    expect(handleTopBackLayer()).toBe(false)
  })

  it('后打开的浮层先被返回关闭，关闭后自动出栈再轮到下一层', () => {
    const calls: string[] = []
    let removeBottom = () => {}
    let removeTop = () => {}
    removeBottom = pushBackLayer(() => { calls.push('first'); removeBottom() })
    removeTop = pushBackLayer(() => { calls.push('second'); removeTop() })
    expect(handleTopBackLayer()).toBe(true)
    expect(calls).toEqual(['second'])
    expect(backLayerCount()).toBe(1)
    expect(handleTopBackLayer()).toBe(true)
    expect(calls).toEqual(['second', 'first'])
    expect(handleTopBackLayer()).toBe(false)
  })

  it('提前卸载的层会从栈里摘掉，重复卸载不误删其它层', () => {
    const calls: string[] = []
    let removeB = () => {}
    const removeA = pushBackLayer(() => calls.push('a'))
    removeB = pushBackLayer(() => { calls.push('b'); removeB() })
    removeA()
    removeA()
    expect(backLayerCount()).toBe(1)
    handleTopBackLayer()
    expect(calls).toEqual(['b'])
    expect(handleTopBackLayer()).toBe(false)
  })
})