import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { validNetdiskUrl } from './links'

const builtin = JSON.parse(readFileSync('src/data/index.builtin.json', 'utf8')) as {
  count: number
  items: { id: string; course: string; url: string; code?: string; platform: string; note?: string }[]
}

describe('内置真题网盘索引', () => {
  it('78 条资料全部可渲染，链接都是有效百度网盘链接', () => {
    expect(builtin.count).toBe(78)
    expect(builtin.items).toHaveLength(78)
    expect(new Set(builtin.items.map(item => item.id)).size).toBe(78)
    expect(new Set(builtin.items.map(item => item.url)).size).toBe(78)
    for (const item of builtin.items) {
      expect(item.course).toBeTruthy()
      expect(item.code).toBeTruthy()
      expect(item.code).toBe(new URL(item.url).searchParams.get('pwd'))
      expect(item.platform).toBe('百度网盘')
      expect(validNetdiskUrl(item.url)).toBe(item.url)
    }
    expect(builtin.items.map(item => item.course)).toEqual(expect.arrayContaining(['农业生态学', '管理学', '理论力学', '微观经济学', '中国近现代史纲要', '概率论与数理统计', '微积分C']))
    expect(builtin.items.filter(item => item.code === '541w')).toHaveLength(54)
    // 军事理论原分享提取码校验失败，改用同内容的备用分享
    expect(builtin.items.find(item => item.course === '军事理论' && item.code === 'xuuu')).toMatchObject({ code: 'xuuu' })
  })

  it('纯网盘索引卡片点进去直接走网盘链接页，不出现 0 题背题入口', () => {
    const source = readFileSync('src/PaperLibrary.tsx', 'utf8')
    expect(source).toContain('isNetdiskDoc(doc)')
    expect(source).toContain('sourceOnly')
    expect(source).toContain('paper-link-url')
  })
})