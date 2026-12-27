import { describe, expect, it } from 'vitest'
import { formatSyncReport, normalizeLanBase } from './lanSync'

describe('1.7 局域网同步工具', () => {
  it('normalizeLanBase：自动补 http:// 与默认端口，保留已写端口与路径', () => {
    expect(normalizeLanBase('192.168.1.101')).toBe('http://192.168.1.101:39745')
    expect(normalizeLanBase(' 192.168.1.101:39746/ ')).toBe('http://192.168.1.101:39746')
    expect(normalizeLanBase('http://192.168.1.101:39745')).toBe('http://192.168.1.101:39745')
    expect(normalizeLanBase('https://sync.example.com')).toBe('https://sync.example.com')
    expect(normalizeLanBase('')).toBe('')
  })

  it('formatSyncReport：汇总推送/拉取/保留/失败告警', () => {
    const base = { pushed: 2, pushedBytesSkipped: 0, rejectedPushCount: 0, appliedRemote: 1, appliedTombstones: 0, deletedLocalNotes: 0, localKept: 0, serverTime: 1, cursor: 1, noteWriteFailures: 0, metaSaveFailed: false }
    expect(formatSyncReport(base)).toBe('同步完成：推送 2 条，应用远端更新 1 条，应用远端删除 0 条')
    const warn = formatSyncReport({ ...base, rejectedPushCount: 1, metaSaveFailed: true, localKept: 2 })
    expect(warn).toContain('本地较新保留 2 条')
    expect(warn).toContain('1 条被服务端拒收')
    expect(warn).toContain('同步进度没写进本机')
  })
})