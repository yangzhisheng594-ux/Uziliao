import { describe, expect, it } from 'vitest'
import { paperHeatScore, sortByHeat } from './paperHeat'

describe('真题热度排序', () => {
  it('微积分是所有课程里第一档', () => {
    expect(paperHeatScore('微积分A')).toBe(100)
    expect(paperHeatScore('微积分C')).toBe(100)
    expect(paperHeatScore('中国近现代史纲要')).toBeLessThan(paperHeatScore('微积分B'))
    expect(paperHeatScore('线性代数')).toBeLessThan(paperHeatScore('微积分A'))
  })

  it('公共课和基础课排在冷门专业课前面，未知课程最后', () => {
    expect(paperHeatScore('高等数学A')).toBeGreaterThan(paperHeatScore('微观经济学'))
    expect(paperHeatScore('大学物理A')).toBeGreaterThan(paperHeatScore('植物学'))
    expect(paperHeatScore('植物学')).toBeGreaterThan(paperHeatScore('传热学'))
    expect(paperHeatScore('传热学')).toBeGreaterThan(paperHeatScore(''))
  })

  it('按热度从高到低排，同课多份资料保持原顺序', () => {
    const docs = [
      { id: '1', course: '传热学' },
      { id: '2', course: '微积分A' },
      { id: '3', course: '中国近现代史纲要' },
      { id: '4', course: '微积分A' },
    ]
    expect(sortByHeat(docs).map(doc => doc.id)).toEqual(['2', '4', '3', '1'])
  })
})