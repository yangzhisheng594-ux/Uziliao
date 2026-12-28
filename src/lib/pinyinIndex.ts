/**
 * 真题列表按课程名称的拼音首字母分组，给 A–Z 快速定位条用。
 * 只依赖浏览器自带的 Intl.Collator('zh-Hans-CN')，不额外引拼音库。
 */

// 和微信联系人一样跳过没有中文拼音声母的 I / U / V，首尾仍是 A 和 Z
export const PINYIN_INDEX_LETTERS = 'ABCDEFGHJKLMNOPQRSTWXYZ'.split('')

const BOUNDARIES: readonly [string, string][] = [
  ['阿', 'A'], ['八', 'B'], ['嚓', 'C'], ['哒', 'D'], ['妸', 'E'], ['发', 'F'],
  ['噶', 'G'], ['哈', 'H'], ['击', 'J'], ['喀', 'K'], ['垃', 'L'], ['妈', 'M'],
  ['拿', 'N'], ['哦', 'O'], ['啪', 'P'], ['期', 'Q'], ['然', 'R'], ['撒', 'S'],
  ['塌', 'T'], ['挖', 'W'], ['昔', 'X'], ['压', 'Y'], ['匝', 'Z'],
]

const collator = new Intl.Collator('zh-Hans-CN', { numeric: true })

export function pinyinInitial(text: string): string {
  const first = text.trim().charAt(0)
  if (!first) return '#'
  const ascii = first.toUpperCase()
  if (ascii >= 'A' && ascii <= 'Z') return ascii
  if (/[\u3400-\u9fff]/.test(first)) {
    for (let index = BOUNDARIES.length - 1; index >= 0; index -= 1) {
      const [boundary, letter] = BOUNDARIES[index]
      if (collator.compare(first, boundary) >= 0) return letter
    }
    return 'A'
  }
  return '#'
}

export interface PinyinGroup<T> {
  letter: string
  items: T[]
}

/**
 * 按 labelOf 的拼音首字母分组；组内再按完整拼音排序。
 * 没有中文/字母的归到 #，并固定排在最后。
 */
export function groupByPinyin<T>(items: readonly T[], labelOf: (item: T) => string): PinyinGroup<T>[] {
  const buckets = new Map<string, T[]>()
  for (const item of items) {
    const letter = pinyinInitial(labelOf(item))
    const bucket = buckets.get(letter)
    if (bucket) bucket.push(item)
    else buckets.set(letter, [item])
  }
  for (const bucket of buckets.values()) {
    bucket.sort((a, b) => collator.compare(labelOf(a), labelOf(b)))
  }
  const order = new Map(PINYIN_INDEX_LETTERS.map((letter, index) => [letter, index]))
  return [...buckets.entries()]
    .sort(([a], [b]) => {
      const ai = order.get(a) ?? 99
      const bi = order.get(b) ?? 99
      return ai - bi || a.localeCompare(b)
    })
    .map(([letter, groupItems]) => ({ letter, items: groupItems }))
}