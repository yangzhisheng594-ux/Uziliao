import { afterEach, describe, expect, it, vi } from 'vitest'
import { subtitleSupported } from './subtitleBridge'

describe('跨应用悬浮字幕平台能力', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('iPhone 上不报告系统悬浮窗可用', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} })
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })
    expect(subtitleSupported()).toBe(false)
  })

  it('Android 原生桥明确支持时可用', () => {
    vi.stubGlobal('window', { ZlkSubtitle: { supported: () => '1' } })
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Linux; Android 15)' })
    expect(subtitleSupported()).toBe(true)
  })

  it('桌面 Tauri 使用独立置顶窗口', () => {
    vi.stubGlobal('window', { __TAURI_INTERNALS__: {} })
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })
    expect(subtitleSupported()).toBe(true)
  })
})
