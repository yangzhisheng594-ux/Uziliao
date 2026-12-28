/**
 * 真题列表「热度排序」：按华农选课人数大致从多到少排。
 * 没有后台真实选课人数，用公共基础课/大面积专业课的固定权重做同校口碑排序，
 * 保证微积分等全校公共课排在前面，未知课程落到最后。
 */

export type PaperSortMode = 'pinyin' | 'hot'

type HeatRule = {
  pattern: RegExp
  score: number
}

const HEAT_RULES: readonly HeatRule[] = [
  { pattern: /^微积分/, score: 100 },
  { pattern: /中国近现代史|史纲/, score: 96 },
  { pattern: /线性代数|线代/, score: 92 },
  { pattern: /概率论|概率统计|数理统计/, score: 90 },
  { pattern: /高等数学|大学数学|高数/, score: 88 },
  { pattern: /大学英语|英语|四六级/, score: 86 },
  { pattern: /大学物理/, score: 84 },
  { pattern: /毛泽东思想和中国特色社会主义理论体系概论|毛概/, score: 82 },
  { pattern: /习近平新时代中国特色社会主义思想概论|习概/, score: 80 },
  { pattern: /马克思主义基本原理|马原/, score: 78 },
  { pattern: /军事理论|军理/, score: 72 },
  { pattern: /数分高代|数学分析/, score: 70 },
  { pattern: /有机化学/, score: 66 },
  { pattern: /无机及分析化学|无机化学|分析化学/, score: 64 },
  { pattern: /微观经济学/, score: 60 },
  { pattern: /宏观经济学/, score: 58 },
  { pattern: /离散数学/, score: 54 },
  { pattern: /管理学|运营管理/, score: 48 },
  { pattern: /社会学|法理学|基础生态学|农业生态学|植物学|普通生物学/, score: 44 },
]

const DEFAULT_HEAT_SCORE = 30
const collator = new Intl.Collator('zh-Hans-CN', { numeric: true })

export function paperHeatScore(course: string): number {
  const name = course.trim()
  if (!name) return 20
  const rule = HEAT_RULES.find(item => item.pattern.test(name))
  return rule ? rule.score : DEFAULT_HEAT_SCORE
}

/** 热度高的在前；同一门课的多份资料保持原顺序，方便连续点开。 */
export function sortByHeat<T extends { course: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => {
    const score = paperHeatScore(b.course) - paperHeatScore(a.course)
    if (score) return score
    return collator.compare(a.course, b.course)
  })
}