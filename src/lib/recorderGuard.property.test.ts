import { describe, expect, it } from 'vitest'
import { forAll, intBetween, pick, stringOf } from './propertyTestUtils'
import {
  READY_KEYS,
  hasRecordableContent,
  modelDownloadError,
  readyStartBlocked,
  visibleReadyKeys,
  type ReadyItemLike,
  type ReadyStatusLike,
} from './recorderGuard'

const ITEMS: ReadyItemLike[] = ['ok', 'denied', 'off', 'missing', 'unknown', 'none']
const WHITESPACE = ['', ' ', '\n', '\t', '\u3000', '  \n\t ']

function randomStatus(rng: () => number): ReadyStatusLike {
  return {
    mic: pick(rng, ITEMS),
    battery: pick(rng, ITEMS),
    notify: pick(rng, ITEMS),
    model: pick(rng, ITEMS),
  }
}

describe('录音落库守卫 hasRecordableContent：属性不变量', () => {
  it('与独立真值表一致：有字节/有 pcm 路径/有一行非空文字 才是可保存', () => {
    const sizes = [undefined, null, -5, 0, 1, 7, 4096, Number.NaN, Number.POSITIVE_INFINITY, 0.5] as const
    const paths = [undefined, null, '', '   ', '/data/x.pcm', ' a.pcm '] as const
    const texts = ['', ' ', '\n', '你好', ' a ', '0'] as const
    forAll(
      20261228,
      600,
      rng => {
        const blobSize = pick(rng, sizes)
        const pcmPath = pick(rng, paths)
        const lineCount = intBetween(rng, 0, 4)
        const lines = Array.from({ length: lineCount }, () => ({ text: pick(rng, texts) as string | null }))
        return { blobSize, pcmPath, lines }
      },
      ({ blobSize, pcmPath, lines }) => {
        const expectTrue =
          (typeof blobSize === 'number' && Number.isFinite(blobSize) && blobSize > 0)
          || (typeof pcmPath === 'string' && pcmPath.trim().length > 0)
          || lines.some(line => typeof line.text === 'string' && line.text.trim().length > 0)
        expect(hasRecordableContent({ blobSize, pcmPath, lines })).toBe(expectTrue)
      },
    )
  })

  it('纯空白文本 + 0 字节/负数/NaN 字节 + 空白路径 永远不落库', () => {
    forAll(
      424242,
      300,
      rng => ({
        blobSize: pick(rng, [0, -1, -1024, Number.NaN] as const),
        pcmPath: pick(rng, [undefined, null, '', '   \t\n'] as const),
        lines: Array.from({ length: intBetween(rng, 0, 6) }, () => ({ text: pick(rng, WHITESPACE) as string })),
      }),
      input => {
        expect(hasRecordableContent(input)).toBe(false)
      },
    )
  })

  it('只要补上任意一种有效内容就立刻变可保存（单调性）', () => {
    forAll(
      77,
      300,
      rng => ({
        empty: {
          blobSize: pick(rng, [0, -3, undefined, Number.NaN] as const),
          pcmPath: pick(rng, [undefined, '', '  '] as const),
          lines: Array.from({ length: intBetween(rng, 0, 5) }, () => ({ text: pick(rng, WHITESPACE) as string })),
        },
        token: stringOf(rng, 'abc学习 \n\t', 0, 6) + 'x',
      }),
      ({ empty, token }) => {
        expect(hasRecordableContent(empty)).toBe(false)
        expect(hasRecordableContent({ ...empty, blobSize: 1 })).toBe(true)
        expect(hasRecordableContent({ ...empty, pcmPath: '/a/b.pcm' })).toBe(true)
        expect(hasRecordableContent({ ...empty, lines: [...(empty.lines ?? []), { text: token }] })).toBe(true)
      },
    )
  })
})

describe('录音前检查清单：可见项与开始按钮禁用口径', () => {
  it('visibleReadyKeys 只隐藏 none，unknown 必须留下，顺序固定且不漏项', () => {
    forAll(9001, 500, randomStatus, status => {
      const keys = visibleReadyKeys(status)
      expect(keys).toEqual(READY_KEYS.filter(key => status[key] !== 'none'))
      expect(keys.every(key => status[key] !== 'none')).toBe(true)
      for (const key of READY_KEYS) {
        expect(keys.includes(key)).toBe(status[key] !== 'none')
      }
      const order = keys.map(key => READY_KEYS.indexOf(key))
      expect(order).toEqual([...order].sort((a, b) => a - b))
      if (status.mic === 'unknown' || status.battery === 'unknown' || status.notify === 'unknown' || status.model === 'unknown') {
        expect(keys.length).toBeGreaterThan(0)
      }
    })
  })

  it('只要不是全 none，清单永远不会出现 0 项；仅未知状态也会列出来', () => {
    forAll(31337, 300, randomStatus, status => {
      const keys = visibleReadyKeys(status)
      const anyApplicable = READY_KEYS.some(key => status[key] !== 'none')
      expect(keys.length === 0).toBe(!anyApplicable)
    })
    expect(visibleReadyKeys({ mic: 'unknown', battery: 'unknown', notify: 'unknown', model: 'unknown' }).length).toBe(4)
  })

  it('模型缺失/下载中/麦克风永久拒绝时不能直接开录，电池/通知从不阻止开录', () => {
    forAll(
      512512,
      500,
      rng => ({ status: randomStatus(rng), downloading: rng() > 0.5 }),
      ({ status, downloading }) => {
        const blocked = readyStartBlocked(status, downloading)
        expect(blocked).toBe(downloading || status.mic === 'denied' || status.model === 'missing')
        if (!downloading && status.mic !== 'denied' && status.model !== 'missing') expect(blocked).toBe(false)
        // 电池/通知怎么变都不影响是否可开录
        expect(readyStartBlocked({ ...status, battery: 'off', notify: 'off' }, downloading)).toBe(blocked)
        expect(readyStartBlocked({ ...status, battery: 'ok', notify: 'ok' }, downloading)).toBe(blocked)
        // 模型缺失必须拦住，模型就绪且非下载中则不再因模型拦
        expect(readyStartBlocked({ ...status, model: 'missing' }, downloading)).toBe(true)
        if (!downloading && status.mic !== 'denied') expect(readyStartBlocked({ ...status, model: 'ok' }, false)).toBe(false)
      },
    )
  })
})

describe('模型下载失败状态：永远落到 error 且带明确文案', () => {
  it('任意异常（Error/字符串/空值/对象）都不会停在 downloading，文案必非空', () => {
    const causes: unknown[] = [
      new Error('network down'),
      new Error(''),
      new Error('   '),
      'timeout',
      '   ',
      '',
      null,
      undefined,
      0,
      123,
      { message: 'not an Error' },
      ['x'],
      Symbol('boom'),
    ]
    forAll(
      8888,
      200,
      rng => pick(rng, causes),
      cause => {
        const next = modelDownloadError(cause)
        expect(next.phase).toBe('error')
        expect(next.percent).toBe(0)
        expect(next.message.trim().length).toBeGreaterThan(0)
        expect(next.message).toBe(next.message.trim())
        expect(modelDownloadError(cause)).toEqual(next)
      },
    )
    for (const cause of causes) {
      const next = modelDownloadError(cause)
      expect(next.phase).toBe('error')
      expect(next.message.length).toBeGreaterThan(0)
    }
  })

  it('有具体原因的 Error 保留原因，空原因回落固定文案', () => {
    const randomText = (seed: number) => forAll(seed, 100, rng => stringOf(rng, 'abc 网络失败\n\t', 0, 12), text => {
      const next = modelDownloadError(new Error(text))
      const expected = text.trim() || '模型下载启动失败'
      expect(next.message).toBe(expected)
      expect(next.phase).toBe('error')
    })
    randomText(111)
    randomText(222)
  })
})