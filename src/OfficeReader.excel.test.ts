import { describe, expect, it } from 'vitest'
import * as XLSX from 'xlsx'
import { buildSheetData } from './OfficeReader'

function workbookOf(sheets: Record<string, unknown[][]>, merges: XLSX.Range[] = []): XLSX.WorkBook {
  const book = XLSX.utils.book_new()
  for (const [name, rows] of Object.entries(sheets)) {
    const sheet = XLSX.utils.aoa_to_sheet(rows)
    if (merges.length) sheet['!merges'] = merges
    XLSX.utils.book_append_sheet(book, sheet, name)
  }
  return book
}

describe('Excel 预览解析', () => {
  it('二维表内容完整保留，长文字列自动加宽而不是被挤成窄条', () => {
    const book = workbookOf({
      预算表: [
        ['项目', '负责人', '备注'],
        ['狮山欢乐节主舞台', '杨志胜', '含音响、灯光、舞台搭建及撤场费用'],
      ],
    })
    const data = buildSheetData(XLSX, book, '预算表')
    expect(data.rows[0]).toEqual(['项目', '负责人', '备注'])
    expect(data.rows[1][2]).toBe('含音响、灯光、舞台搭建及撤场费用')
    expect(data.colWidths[2]).toBeGreaterThan(data.colWidths[0])
    expect(data.colWidths.every(width => width >= 72 && width <= 300)).toBe(true)
    expect(data.truncated).toBe(false)
  })

  it('合并单元格转成 rowSpan / colSpan，被合并的从属格跳过', () => {
    const book = workbookOf({ 表: [['标题', '', ''], ['A', 'B', 'C']] }, [{ s: { r: 0, c: 0 }, e: { r: 0, c: 2 } }])
    const data = buildSheetData(XLSX, book, '表')
    expect(data.merges.get('0-0')).toEqual({ rowSpan: 1, colSpan: 3 })
    expect(data.skipped.has('0-1')).toBe(true)
    expect(data.skipped.has('0-2')).toBe(true)
    expect(data.skipped.has('1-0')).toBe(false)
  })

  it('超大表只取前 400 行、80 列并标记截断', () => {
    const rows = Array.from({ length: 405 }, (_, row) => Array.from({ length: 85 }, (_, col) => `${row}-${col}`))
    const data = buildSheetData(XLSX, workbookOf({ 大表: rows }), '大表')
    expect(data.rows).toHaveLength(400)
    expect(data.rows[0]).toHaveLength(80)
    expect(data.totalRows).toBe(405)
    expect(data.totalCols).toBe(85)
    expect(data.truncated).toBe(true)
  })
})