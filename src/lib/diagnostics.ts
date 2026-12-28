/**
 * 前端诊断记录：只管三件事——JS 报错、未处理的 Promise、卡超过 300ms 的操作。
 *
 * 存在哪：localStorage 环形缓冲（最新 60 条），不联网、不上报。
 * 为什么不用内存数组：白屏要重进 App 才能看，内存数据一重载就没了。
 * 为什么不用 console 全量：WebView 的 console 拿不到历史，翻不回去。
 */

import { CLOUD_API_BASE } from './cloud/cloudClient'
import { nativeBuildInfo } from './buildInfo'

const KEY = 'zlk-diag-v1'
const MAX_ENTRIES = 60
/** 只留最近 7 天：诊断是给「刚出的事」用的，陈年日志没价值，还占地方。 */
const KEEP_DAYS = 7
const KEEP_MS = KEEP_DAYS * 86400_000
const SLOW_TASK_MS = 300

export type DiagKind = 'js' | 'promise' | 'console' | 'slow'

export type DiagEntry = { at: number; kind: DiagKind; message: string }

let installed = false
let nativeCrashChecked = false
const reportedKeys = new Set<string>()
const MAX_AUTO_REPORTS_PER_SESSION = 5
const CRASH_UPLOAD_KEY = 'zlk-crash-upload-v1'

/** 崩溃自动上报总开关：默认开启，用户可在设置→隐私与政策→诊断日志里关闭。 */
export function isCrashUploadEnabled(): boolean {
  try { return localStorage.getItem(CRASH_UPLOAD_KEY) !== '0' } catch { return true }
}

export function setCrashUploadEnabled(enabled: boolean): void {
  try { localStorage.setItem(CRASH_UPLOAD_KEY, enabled ? '1' : '0') } catch { /* 忽略 */ }
}

async function sendCrashPayload(payload: Record<string, unknown>): Promise<boolean> {
  if (!isCrashUploadEnabled()) return false
  try {
    const res = await fetch(`${CLOUD_API_BASE}/api/crash/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive: true,
    })
    return res.ok
  } catch { return false }
}

/** 把当前本地诊断摘要 + 报错主动发到云端，由服务端转发企业微信群机器人；失败静默，不影响本地使用。 */
export async function reportCrashNow(message: string, stack = '', detailOverride?: string): Promise<boolean> {
  const cleanMessage = String(message || '未知错误').slice(0, 500)
  const cleanStack = String(stack || '').slice(0, 1800)
  const detail = (detailOverride ?? readDiagnostics().slice(0, 8).map(item => {
    const time = new Date(item.at).toISOString().slice(11, 19)
    return `[${time}][${item.kind}] ${item.message}`
  }).join('\n')).slice(0, 1800)
  let appVersion = __APP_VERSION__
  try { appVersion = nativeBuildInfo()?.versionName || appVersion } catch { /* 忽略 */ }
  let platform = 'unknown'
  try { platform = `${navigator.userAgent || 'unknown'} | ${navigator.platform || ''}` } catch { /* 忽略 */ }
  return sendCrashPayload({
    appVersion,
    platform: platform.slice(0, 120),
    message: cleanMessage,
    stack: cleanStack,
    detail,
    ts: Date.now(),
  })
}

function autoCrashReport(message: string, stack = '') {
  const cleanMessage = String(message || '').slice(0, 500)
  const key = `${cleanMessage.slice(0, 160)}|${String(stack || '').slice(0, 120)}`
  if (!cleanMessage || reportedKeys.has(key) || reportedKeys.size >= MAX_AUTO_REPORTS_PER_SESSION) return
  reportedKeys.add(key)
  void reportCrashNow(cleanMessage, stack)
}

async function reportPendingNativeCrash() {
  if (nativeCrashChecked) return
  nativeCrashChecked = true
  let native = ''
  try { native = nativeReport() || '' } catch { native = '' }
  if (!native.trim()) return
  const ok = await reportCrashNow('上次异常退出/原生崩溃', '', native)
  if (ok) clearNativeCrash()
}

function read(): DiagEntry[] {
  try {
    const raw = localStorage.getItem(KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed as DiagEntry[] : []
  } catch { return [] }
}

/** 过期 + 超量的都裁掉；只在真裁了东西时回写，避免每次启动都动 localStorage。 */
function prune(list: DiagEntry[]): DiagEntry[] {
  const since = Date.now() - KEEP_MS
  const kept = list.filter(item => Number.isFinite(item.at) && item.at >= since).slice(-MAX_ENTRIES)
  return kept.length === list.length ? list : kept
}

function push(kind: DiagKind, message: string) {
  try {
    const list = read()
    list.push({ at: Date.now(), kind, message: message.slice(0, 500) })
    localStorage.setItem(KEY, JSON.stringify(prune(list)))
  } catch { /* 存不下就算了，诊断本身不能把 App 搞崩 */ }
}

export function readDiagnostics(): DiagEntry[] {
  return prune(read()).slice().reverse()
}

/** 手动/定时清理：过期、超量的一次性丢掉。 */
export function pruneDiagnostics(): number {
  try {
    const list = read()
    const kept = prune(list)
    if (kept.length !== list.length) localStorage.setItem(KEY, JSON.stringify(kept))
    return list.length - kept.length
  } catch { return 0 }
}

export function clearDiagnostics() {
  try { localStorage.removeItem(KEY) } catch { /* 忽略 */ }
}

/** 在 main.tsx 里调一次。重复调用无副作用。 */
export function installDiagnostics() {
  if (installed || typeof window === 'undefined') return
  installed = true

  // 启动先扫一遍，之后每天扫一次：只留 7 天内、最多 60 条，不用用户操心
  pruneDiagnostics()
  window.setInterval(() => pruneDiagnostics(), 86400_000)
  window.setTimeout(() => void reportPendingNativeCrash(), 1500)

  window.addEventListener('error', event => {
    const target = event.target as (EventTarget & { tagName?: string }) | null
    // 资源加载失败（img/script）不是 JS 异常，单独记一句，避免刷屏
    if (target && target.tagName && target !== window) {
      push('js', `${target.tagName} 加载失败：${(target as HTMLImageElement).src || ''}`)
      return
    }
    const message = `${event.message || '脚本错误'} @ ${event.filename || '?'}:${event.lineno || 0}`
    push('js', message)
    autoCrashReport(message, (event.error as { stack?: string } | undefined)?.stack || '')
  }, true)

  window.addEventListener('unhandledrejection', event => {
    const reason = event.reason as { message?: string; stack?: string } | string | undefined
    const message = typeof reason === 'string' ? reason : reason?.message || String(reason)
    push('promise', message)
    autoCrashReport(message, typeof reason === 'object' && reason ? reason.stack || '' : '')
  })

  const nativeError = console.error.bind(console)
  console.error = (...args: unknown[]) => {
    try { push('console', args.map(item => typeof item === 'string' ? item : String(item)).join(' ')) } catch { /* 忽略 */ }
    nativeError(...args)
  }

  try {
    new PerformanceObserver(list => {
      for (const entry of list.getEntries()) {
        if (entry.duration >= SLOW_TASK_MS) push('slow', `主线程阻塞 ${Math.round(entry.duration)}ms`)
      }
    }).observe({ entryTypes: ['longtask'] })
  } catch { /* 老 WebView 不支持 longtask，跳过 */ }
}

/** 报错的人话标签，界面上直接用。 */
export const DIAG_LABEL: Record<DiagKind, string> = {
  js: '脚本报错',
  promise: '未处理异常',
  console: '控制台错误',
  slow: '卡顿',
}

export type SystemSnapshot = {
  version: string
  userAgent: string
  webview: string
  screen: string
  memory: string
  origin: string
}

export function systemSnapshot(appVersion: string): SystemSnapshot {
  const ua = navigator.userAgent
  const chrome = /Chrome\/([\d.]+)/.exec(ua)?.[1] ?? ''
  const heap = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory
  return {
    version: appVersion,
    userAgent: ua,
    webview: chrome ? `Chromium ${chrome.split('.')[0]}` : '未知',
    screen: `${Math.round(window.innerWidth)}×${Math.round(window.innerHeight)} @${window.devicePixelRatio}x`,
    memory: heap ? `${Math.round(heap.usedJSHeapSize / 1048576)}MB / ${Math.round(heap.jsHeapSizeLimit / 1048576)}MB` : '系统不提供',
    origin: location.origin,
  }
}

type DiagnosticsBridge = { report?: () => string; clear?: () => boolean }

function bridge(): DiagnosticsBridge | undefined {
  return (window as unknown as { ZlkDiagnostics?: DiagnosticsBridge }).ZlkDiagnostics
}

/** 原生侧报告：闪退堆栈 + 系统异常退出记录。浏览器里没有桥，返回 null。 */
export function nativeReport(): string | null {
  try { return bridge()?.report?.() ?? null } catch { return null }
}

export function clearNativeCrash(): boolean {
  try { return Boolean(bridge()?.clear?.()) } catch { return false }
}
