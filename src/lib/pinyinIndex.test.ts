import { describe, expect, it } from 'vitest'
import { PINYIN_INDEX_LETTERS, groupByPinyin, pinyinInitial } from './pinyinIndex'

describe('真题拼音索引', () => {
  it('A 开头、Z 结尾，跳过 I/U/V', () => {
    expect(PINYIN_INDEX_LETTERS[0]).toBe('A')
    expect(PINYIN_INDEX_LETTERS[PINYIN_INDEX_LETTERS.length - 1]).toBe('Z')
    expect(PINYIN_INDEX_LETTERS).toEqual([...PINYIN_INDEX_LETTERS].sort())
    expect(PINYIN_INDEX_LETTERS).not.toContain('I')
    expect(PINYIN_INDEX_LETTERS).not.toContain('U')
    expect(PINYIN_INDEX_LETTERS).not.toContain('V')
  })

  it('课程首字按拼音归到正确字母', () => {
    expect(pinyinInitial('大学物理A')).toBe('D')
    expect(pinyinInitial('习概')).toBe('X')
    expect(pinyinInitial('中国近现代史纲要')).toBe('Z')
    expect(pinyinInitial('微观经济学')).toBe('W')
    expect(pinyinInitial('概率论与数理统计')).toBe('G')
    expect(pinyinInitial('管理学（0356）')).toBe('G')
    expect(pinyinInitial('农业生态学')).toBe('N')
    expect(pinyinInitial('传热学')).toBe('C')
    expect(pinyinInitial('Algorithm')).toBe('A')
    expect(pinyinInitial('')).toBe('#')
  })

  it('分组按 A→Z 排、组内按课程全拼排', () => {
    const groups = groupByPinyin(['安全', '政治', '财政', '概率论', '高等数学', '管理学', '大学物理'], text => text)
    expect(groups.map(group => group.letter)).toEqual(['A', 'C', 'D', 'G', 'Z'])
    expect(groups.find(group => group.letter === 'G')?.items).toEqual(['概率论', '高等数学', '管理学'])
  })

  it('对同一课程的多份资料保持输入顺序', () => {
    const docs = [
      { id: '1', course: '微观经济学' },
      { id: '2', course: '微观经济学' },
    ]
    const groups = groupByPinyin(docs, doc => doc.course)
    expect(groups).toHaveLength(1)
    expect(groups[0].items.map(doc => doc.id)).toEqual(['1', '2'])
  })
})