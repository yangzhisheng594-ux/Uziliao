import { describe, expect, it } from 'vitest'
import { forAll, intBetween } from './propertyTestUtils'
import {
  currentAcademicTerm,
  encryptLionPassword,
  formatWeeks,
  planTimetableApply,
  previousTerm,
  semesterStartFor,
  toCourseBlocks,
  type LionTimetablePayload,
} from './hzauCampus'
import { parseWeeksDetail, type CourseBlock, type Term } from './timetable'

const emptyTerm: Term = { startDate: '', totalWeeks: 18 }

describe('formatWeeks', () => {
  it('把连续周次压成区间', () => {
    expect(formatWeeks([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])).toBe('1-16')
    expect(formatWeeks([1, 2, 3, 5, 6, 9])).toBe('1-3,5-6,9')
    expect(formatWeeks([18])).toBe('18')
    expect(formatWeeks([])).toBe('')
  })

  it('去重、排序并丢掉越界周次', () => {
    expect(formatWeeks([3, 1, 2, 3, 0, 31, -1])).toBe('1-3')
  })

  it('属性：压好之后用课表解析器读回来还是同一批周次', () => {
    forAll(20261231, 200, rng => {
      const weeks: number[] = []
      const length = intBetween(rng, 0, 40)
      for (let index = 0; index < length; index += 1) weeks.push(intBetween(rng, 1, 30))
      return weeks
    }, weeks => {
      const text = formatWeeks(weeks)
      const expected = [...new Set(weeks)].sort((a, b) => a - b)
      const parsed = parseWeeksDetail(text)
      expect(parsed.invalid).toBe(false)
      if (!expected.length) {
        expect(parsed.weeks).toBeNull()
        return
      }
      expect([...(parsed.weeks ?? [])].sort((a, b) => a - b)).toEqual(expected)
    })
  })
})

describe('toCourseBlocks', () => {
  it('把接口课表映射成课表块', () => {
    const blocks = toCourseBlocks([
      { name: '水产动物营养学', day: 2, start: 3, step: 2, room: '三教 305', teacher: '李老师', weekList: [1, 2, 3, 4] },
    ], '20261')
    expect(blocks).toHaveLength(1)
    expect(blocks[0]).toMatchObject({
      name: '水产动物营养学',
      weekday: 2,
      startSlot: 3,
      endSlot: 4,
      room: '三教 305',
      teacher: '李老师',
      weeks: '1-4',
    })
  })

  it('缺名字的整条丢掉，越界的星期/节次收敛到合法范围', () => {
    const blocks = toCourseBlocks([
      { name: '' },
      { name: '体育', day: 9, start: 99, step: 0 },
    ], 'x')
    expect(blocks).toHaveLength(1)
    expect(blocks[0].weekday).toBe(7)
    expect(blocks[0].startSlot).toBe(12)
    expect(blocks[0].endSlot).toBe(12)
    expect(blocks[0].weeks).toBe('')
  })

  it('id 带学期标记，重复导入不会换 id', () => {
    const first = toCourseBlocks([{ name: '大英', day: 1, start: 1, step: 2 }], '20261')
    const second = toCourseBlocks([{ name: '大英', day: 1, start: 1, step: 2 }], '20261')
    expect(first[0].id).toBe(second[0].id)
  })
})

describe('密码加密', () => {
  it('输出 128 字节 RSA 密文并带 _RSA 后缀', () => {
    const encrypted = encryptLionPassword('hzau-1234')
    expect(encrypted.endsWith('_RSA')).toBe(true)
    const body = encrypted.slice(0, -4)
    expect(Buffer.from(body, 'base64')).toHaveLength(128)
  })

  it('同一密码每次密文都不同（PKCS#1 v1.5 随机填充）', () => {
    expect(encryptLionPassword('same')).not.toBe(encryptLionPassword('same'))
  })

  it('超长密码直接拒绝，不生成半个密文', () => {
    expect(() => encryptLionPassword('x'.repeat(200))).toThrow('密码太长')
  })
})

describe('学期推断', () => {
  it('按月份落到对应学年学期', () => {
    expect(currentAcademicTerm(new Date(2026, 8, 3))).toEqual({ year: 2026, term: 1 })
    expect(currentAcademicTerm(new Date(2026, 11, 31))).toEqual({ year: 2026, term: 1 })
    expect(currentAcademicTerm(new Date(2027, 2, 5))).toEqual({ year: 2026, term: 2 })
    expect(currentAcademicTerm(new Date(2027, 0, 15))).toEqual({ year: 2026, term: 1 })
  })

  it('上一学期能正确回退', () => {
    expect(previousTerm({ year: 2026, term: 1 })).toEqual({ year: 2025, term: 2 })
    expect(previousTerm({ year: 2026, term: 2 })).toEqual({ year: 2026, term: 1 })
  })

  it('已确认的开学日和估算出来的开学日都是周一', () => {
    expect(semesterStartFor({ year: 2026, term: 1 })).toBe('2026-08-31')
    expect(semesterStartFor({ year: 2025, term: 2 })).toBe('2026-03-02')
    for (const year of [2023, 2024, 2027, 2028]) {
      for (const term of [1, 2] as const) {
        const date = new Date(`${semesterStartFor({ year, term })}T00:00:00`)
        expect(date.getDay()).toBe(1)
      }
    }
  })
})

function payload(overrides: Partial<LionTimetablePayload> = {}): LionTimetablePayload {
  return {
    blocks: [{
      id: 'hzau-20261-0', name: '水产养殖学', teacher: '王老师', weekday: 1,
      startSlot: 1, endSlot: 2, room: '一教 101', weeks: '1-16',
    }],
    year: 2026,
    term: 1,
    semesterStart: '2026-08-31',
    semesterStartConfirmed: true,
    totalWeeks: 20,
    ...overrides,
  }
}

describe('planTimetableApply', () => {
  it('空课表直接用导入的学期和课程', () => {
    const plan = planTimetableApply({ blocks: [], term: emptyTerm }, payload())
    expect(plan.blocks).toHaveLength(1)
    expect(plan.term).toEqual({ startDate: '2026-08-31', totalWeeks: 20 })
  })

  it('同一学期保留用户自己设的开学日，只补周数', () => {
    const existing = { blocks: [] as CourseBlock[], term: { startDate: '2026-08-31', totalWeeks: 18 } }
    const plan = planTimetableApply(existing, payload())
    expect(plan.term.startDate).toBe('2026-08-31')
    expect(plan.term.totalWeeks).toBe(20)
  })

  it('换了学期就跟着换开学日', () => {
    const existing = { blocks: [] as CourseBlock[], term: { startDate: '2026-03-02', totalWeeks: 18 } }
    const plan = planTimetableApply(existing, payload())
    expect(plan.term.startDate).toBe('2026-08-31')
  })

  it('同学期同节次的课被替换而不是重复堆一条', () => {
    const existing = {
      blocks: [{
        id: 'old', name: '水产养殖学', teacher: '', weekday: 1, startSlot: 1, endSlot: 2, room: '', weeks: '1-8',
      }],
      term: { startDate: '2026-08-31', totalWeeks: 18 },
    }
    const plan = planTimetableApply(existing, payload())
    expect(plan.blocks).toHaveLength(1)
    expect(plan.blocks[0].weeks).toBe('1-16')
    expect(plan.blocks[0].teacher).toBe('王老师')
  })
})
