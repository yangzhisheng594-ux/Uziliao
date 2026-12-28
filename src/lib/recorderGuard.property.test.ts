import { describe, expect, it } from 'vitest'
import { forAll, intBetween, pick, stringOf } from './propertyTestUtils'
import {
  READY_KEYS,
  hasRecordableContent,
  modelDownloadError,
  readyStartBlocked,
  recorderBackAction,
  shouldShowReadyChecklist,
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

describe('检查清单确认一次后不再每次启动都弹', () => {
  const allOk: ReadyStatusLike = { mic: 'ok', battery: 'ok', notify: 'ok', model: 'ok' }
  const softOff: ReadyStatusLike = { mic: 'ok', battery: 'off', notify: 'off', model: 'ok' }

  it('确认过之后：只有硬阻塞（麦克风被拒 / 模型缺失或下载中）才再弹，电池/通知提醒不再反复弹', () => {
    expect(shouldShowReadyChecklist({ status: allOk, downloadingModel: false, acked: true })).toBe(false)
    expect(shouldShowReadyChecklist({ status: softOff, downloadingModel: false, acked: true })).toBe(false)
    expect(shouldShowReadyChecklist({ status: { ...allOk, mic: 'denied' }, downloadingModel: false, acked: true })).toBe(true)
    expect(shouldShowReadyChecklist({ status: { ...allOk, model: 'missing' }, downloadingModel: false, acked: true })).toBe(true)
    expect(shouldShowReadyChecklist({ status: allOk, downloadingModel: true, acked: true })).toBe(true)
  })

  it('没确认过：有可见项就弹一次；确认过且全就绪永不弹（属性遍历全部状态组合）', () => {
    forAll(
      20261228,
      400,
      rng => ({ status: randomStatus(rng), downloading: rng() > 0.5 }),
      ({ status, downloading }) => {
        const blocked = readyStartBlocked(status, downloading)
        const firstTime = shouldShowReadyChecklist({ status, downloadingModel: downloading, acked: false })
        const again = shouldShowReadyChecklist({ status, downloadingModel: downloading, acked: true })
        // 首次：有可见项必弹；全是 none（非安卓）不弹
        expect(firstTime).toBe(visibleReadyKeys(status).length > 0)
        // 确认后：仅硬阻塞才弹
        expect(again).toBe(blocked)
        if (blocked) expect(firstTime).toBe(true)
        // 幂等：同一状态反复问结果不变
        expect(shouldShowReadyChecklist({ status, downloadingModel: downloading, acked: true })).toBe(again)
      },
    )
  })
})

describe('录音页安卓返回键分层退回', () => {
  const base = { recording: false, active: true, readyOpen: false, aiOpen: false, selectMode: false, openId: '' }

  it('AI 课堂整理开着按返回 → 只关 AI 面板，不再一路退回课表首页', () => {
    expect(recorderBackAction({ ...base, aiOpen: true, openId: 'rec-1' })).toBe('close-ai')
  })

  it('逐层退：清单 → AI → 多选 → 详情 → 放行；录音中收起；不在录音页不拦', () => {
    expect(recorderBackAction({ ...base, readyOpen: true, aiOpen: true, openId: 'r1' })).toBe('close-ready')
    expect(recorderBackAction({ ...base, selectMode: true, openId: 'r1' })).toBe('exit-select')
    expect(recorderBackAction({ ...base, openId: 'r1' })).toBe('close-detail')
    expect(recorderBackAction(base)).toBe('pass')
    expect(recorderBackAction({ ...base, recording: true })).toBe('minimize')
    // 录音中已收起（active=false）或在其它页面：不拦返回
    expect(recorderBackAction({ ...base, recording: true, active: false })).toBe('ignore')
    expect(recorderBackAction({ ...base, active: false, openId: 'r1', aiOpen: true })).toBe('ignore')
  })

  it('任意浮层组合下，结果非 ignore/pass 时一定对应一个真正打开的层（不会空拦返回）', () => {
    forAll(
      20261228,
      400,
      rng => ({
        recording: rng() > 0.6,
        active: rng() > 0.3,
        readyOpen: rng() > 0.6,
        aiOpen: rng() > 0.5,
        selectMode: rng() > 0.6,
        openId: rng() > 0.5 ? 'r1' : '',
      }),
      state => {
        const action = recorderBackAction(state)
        if (action === 'close-ready') expect(state.active && !state.recording && state.readyOpen).toBe(true)
        if (action === 'close-ai') expect(state.active && !state.recording && state.aiOpen && !state.readyOpen).toBe(true)
        if (action === 'exit-select') expect(state.active && !state.recording && state.selectMode && !state.readyOpen && !state.aiOpen).toBe(true)
        if (action === 'close-detail') expect(state.active && !state.recording && state.openId && !state.readyOpen && !state.aiOpen && !state.selectMode).toBe(true)
        // 录音中在录音页永远先收起，不会退页
        if (state.recording && state.active) expect(action).toBe('minimize')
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