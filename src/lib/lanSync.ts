/**
 * 1.7.0 局域网多设备同步（替代公网云服务器）：
 * - 桌面端（U资料 Windows 客户端）启动时内置同步服务（Rust lan_sync，默认端口 39745）；
 * - 手机和电脑连同一个 Wi-Fi，手机端填「电脑地址 + 6 位配对码」→ 换设备 token → 复用现有 cloudClient/cloudSyncRunner 同步。
 * 这里只负责配对、绑定本机与结果文案；同步算法本身仍是 cloudSyncRunner.runCloudSyncNow。
 */
import { invoke } from '@tauri-apps/api/core'
import { readCloudSettings, readCloudToken, writeCloudSettings, writeCloudToken, clearCloudToken } from './cloud/cloudClient'
import { clearCloudAccount, readCloudAccount } from './cloud/cloudAccount'
import { runCloudSyncNow, type SyncRunReport } from './cloud/cloudSyncRunner'
import { isAndroidUA, isTauriEnv } from './floatingBall'

export const LAN_SYNC_DEFAULT_PORT = 39745

export type LanSyncDevice = { id: string; name: string; pairedAt: number }
export type LanSyncInfo = {
  running: boolean
  port: number
  urls: string[]
  devices: LanSyncDevice[]
  itemCount: number
  codeActive: boolean
}

export type PairResult = { baseUrl: string; deviceName: string }

export function isDesktopApp(): boolean {
  return isTauriEnv() && !isAndroidUA()
}

/** 用户只输 `192.168.1.101` 或 `192.168.1.101:39746` 也能用：自动补 http:// 和默认端口 */
export function normalizeLanBase(raw: string): string {
  let s = raw.trim().replace(/\/+$/, '')
  if (!s) return ''
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`
  const m = /^(https?:\/\/)([^/:]+)(:\d+)?$/i.exec(s)
  if (m && !m[3] && m[1].toLowerCase() === 'http://') s = `${m[1]}${m[2]}:${LAN_SYNC_DEFAULT_PORT}`
  return s
}

/** 只在桌面端调用 Rust 内置服务；手机/网页返回 null */
export async function fetchLanInfo(): Promise<LanSyncInfo | null> {
  if (!isDesktopApp()) return null
  try {
    return await invoke<LanSyncInfo>('lan_sync_info')
  } catch {
    return null
  }
}

export async function generatePairCode(): Promise<{ code: string; expiresAt: number }> {
  return invoke<{ code: string; expiresAt: number }>('lan_sync_new_code')
}

/** 手机端：用 6 位配对码换设备 token，并把电脑地址写进 cloud 设置（后续同步都走它） */
export async function pairWithComputer(rawBase: string, rawCode: string, deviceName: string): Promise<PairResult> {
  const base = normalizeLanBase(rawBase)
  if (!base) throw new Error('先填电脑地址（电脑端「多设备同步」里显示的 http://192.168.x.x:39745）')
  const code = rawCode.trim()
  if (!/^\d{6}$/.test(code)) throw new Error('配对码是电脑上显示的 6 位数字')
  let res: Response
  try {
    res = await fetch(`${base}/api/sync/pair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, device: deviceName }),
    })
  } catch {
    throw new Error(`连不上电脑（${base}）：确认手机和电脑连的是同一个 Wi-Fi、电脑上 U资料 正开着；还不行就在电脑防火墙里允许 U资料 访问「专用网络」`)
  }
  const text = await res.text()
  let data: Record<string, unknown> = {}
  try { data = text ? JSON.parse(text) as Record<string, unknown> : {} } catch { data = {} }
  if (!res.ok) {
    const err = data.error as { message?: string } | string | undefined
    const msg = (typeof err === 'object' && err ? err.message : typeof err === 'string' ? err : '') || `配对失败（HTTP ${res.status}）`
    throw new Error(msg)
  }
  const token = typeof data.token === 'string' ? data.token : ''
  if (!token) throw new Error('电脑返回异常：没拿到设备凭证，请重试')
  clearCloudAccount()
  writeCloudToken(token)
  writeCloudSettings({ ...readCloudSettings(), baseUrl: base })
  const name = typeof data.deviceName === 'string' ? data.deviceName : deviceName
  return { baseUrl: base, deviceName: name }
}

/** 桌面端：把本机直接绑成自己的同步设备（不占给手机用的配对码） */
export async function bindSelfAndSync(): Promise<SyncRunReport> {
  const res = await invoke<{ token: string; baseUrl: string }>('lan_sync_pair_self')
  clearCloudAccount()
  writeCloudToken(res.token)
  writeCloudSettings({ ...readCloudSettings(), baseUrl: res.baseUrl })
  return runCloudSyncNow()
}

export function syncStatusText(): { paired: boolean; baseUrl: string } {
  const s = readCloudSettings()
  const cloudMode = Boolean(readCloudAccount())
  return { paired: Boolean(!cloudMode && s.baseUrl && readCloudToken()), baseUrl: s.baseUrl }
}

export function unpairComputer(): void {
  clearCloudToken()
  writeCloudSettings({ ...readCloudSettings(), baseUrl: '' })
}

export function formatSyncReport(r: SyncRunReport): string {
  const parts = [`推送 ${r.pushed} 条`, `应用远端更新 ${r.appliedRemote} 条`, `应用远端删除 ${r.appliedTombstones} 条`]
  if (r.deletedLocalNotes) parts.push(`删本地笔记 ${r.deletedLocalNotes} 篇`)
  if (r.localKept) parts.push(`本地较新保留 ${r.localKept} 条`)
  if (r.rejectedPushCount) parts.push(`⚠️ ${r.rejectedPushCount} 条被服务端拒收，已保留重试`)
  if (r.noteWriteFailures) parts.push(`⚠️ ${r.noteWriteFailures} 条笔记写回失败`)
  if (r.metaSaveFailed) parts.push('⚠️ 同步进度没写进本机，下次会重新同步')
  return `同步完成：${parts.join('，')}`
}

export function syncErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}