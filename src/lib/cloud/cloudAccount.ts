/**
 * 可选云账号（邮箱 + 密码）：不登录也能用全部本地功能；
 * 只有用户主动在「设置 → 云同步（可选登录）」里登录/注册时，才切到云端账号同步。
 */
import { readJson, writeJson, removeKey } from '../safeStorage'
import {
  CLOUD_API_BASE, CloudApiError, cloudClient, clearCloudToken, readCloudToken, readCloudSettings, writeCloudSettings,
} from './cloudClient'
import { runCloudSyncNow } from './cloudSyncRunner'
import { formatSyncReport, syncErrorMessage } from '../lanSync'

export const CLOUD_ACCOUNT_KEY = 'zlk.cloud.account.v1'

export type CloudAccount = {
  userId: string
  email: string
  nickname: string
  emailVerified?: boolean
}

export function readCloudAccount(): CloudAccount | null {
  const raw = readJson<Partial<CloudAccount> | null>(CLOUD_ACCOUNT_KEY, null)
  if (!raw || typeof raw !== 'object') return null
  const email = typeof raw.email === 'string' ? raw.email.trim() : ''
  const userId = typeof raw.userId === 'string' ? raw.userId : ''
  if (!email || !userId) return null
  return { userId, email, nickname: typeof raw.nickname === 'string' ? raw.nickname : '', emailVerified: raw.emailVerified === true }
}

function notifyAccountChanged(): void {
  try { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('zlk-cloud-auth-changed')) } catch { /* 非浏览器忽略 */ }
}

export function updateCloudAccountVerified(verified: boolean): CloudAccount | null {
  const cur = readCloudAccount()
  if (!cur) return null
  const next: CloudAccount = { ...cur, emailVerified: verified }
  writeJson(CLOUD_ACCOUNT_KEY, next)
  notifyAccountChanged()
  return next
}

export function isCloudAccountMode(): boolean {
  return Boolean(readCloudAccount() && readCloudToken())
}

export function clearCloudAccount(): void {
  removeKey(CLOUD_ACCOUNT_KEY)
  clearCloudToken()
}

function ensureCloudBase(): void {
  const cur = readCloudSettings()
  if (cur.baseUrl !== CLOUD_API_BASE) writeCloudSettings({ ...cur, baseUrl: CLOUD_API_BASE })
}

function enableCloudAutoSync(): void {
  const cur = readCloudSettings()
  if (cur.baseUrl !== CLOUD_API_BASE || !cur.autoSync) writeCloudSettings({ ...cur, baseUrl: CLOUD_API_BASE, autoSync: true })
}

function rememberAccount(user: { id: string; email?: string; username: string; nickname?: string; emailVerified?: boolean }, fallbackEmail: string): CloudAccount {
  const account: CloudAccount = {
    userId: user.id,
    email: (user.email || user.username || fallbackEmail).trim().toLowerCase(),
    nickname: user.nickname || '',
    emailVerified: user.emailVerified === true,
  }
  writeJson(CLOUD_ACCOUNT_KEY, account)
  enableCloudAutoSync()
  notifyAccountChanged()
  void autoSyncCloudNow(true)
  return account
}

export async function cloudRegister(email: string, password: string, nickname?: string): Promise<{ account: CloudAccount; recoveryCode: string }> {
  ensureCloudBase()
  const data = await cloudClient.register(email.trim().toLowerCase(), password, nickname?.trim() || undefined)
  return { account: rememberAccount(data.user, email), recoveryCode: data.recoveryCode || '' }
}

export async function cloudLogin(email: string, password: string): Promise<CloudAccount> {
  ensureCloudBase()
  const data = await cloudClient.login(email.trim().toLowerCase(), password)
  return rememberAccount(data.user, email)
}

export async function cloudSendEmailCode(email: string, purpose: 'verify' | 'reset'): Promise<{ alreadyVerified?: boolean }> {
  ensureCloudBase()
  const data = await cloudClient.sendEmailCode(email.trim().toLowerCase(), purpose)
  return { alreadyVerified: data.alreadyVerified }
}

export async function cloudVerifyEmail(email: string, code: string): Promise<CloudAccount | null> {
  ensureCloudBase()
  await cloudClient.verifyEmail(email.trim().toLowerCase(), code.trim())
  return updateCloudAccountVerified(true)
}

export async function cloudResetPassword(email: string, recoveryCode: string, newPassword: string): Promise<string> {
  ensureCloudBase()
  const data = await cloudClient.resetPassword(email.trim().toLowerCase(), recoveryCode, newPassword)
  return data.recoveryCode || ''
}

export async function cloudResetPasswordByCode(email: string, code: string, newPassword: string): Promise<string> {
  ensureCloudBase()
  const data = await cloudClient.resetPasswordByCode(email.trim().toLowerCase(), code.trim(), newPassword)
  return data.recoveryCode || ''
}

export async function cloudLogout(): Promise<void> {
  try { await cloudClient.logout() } catch { /* 网络失败也清本地登录态 */ }
  clearCloudAccount()
  notifyAccountChanged()
  const cur = readCloudSettings()
  if (cur.baseUrl === CLOUD_API_BASE) writeCloudSettings({ ...cur, baseUrl: '', autoSync: false })
}

export async function cloudLogoutAll(): Promise<void> {
  try { await cloudClient.logoutAll() } catch (err) {
    // 只有 401（登录已失效）才视为成功退出；断网/服务异常时保留登录态并报错，不假装成功
    if (!(err instanceof CloudApiError) || err.status !== 401) throw err
  }
  clearCloudAccount()
  notifyAccountChanged()
  const cur = readCloudSettings()
  if (cur.baseUrl === CLOUD_API_BASE) writeCloudSettings({ ...cur, baseUrl: '', autoSync: false })
}

export async function cloudDeleteAccount(): Promise<void> {
  await cloudClient.deleteAccount()
  clearCloudAccount()
  notifyAccountChanged()
  const cur = readCloudSettings()
  if (cur.baseUrl === CLOUD_API_BASE) writeCloudSettings({ ...cur, baseUrl: '', autoSync: false })
}

let autoSyncTimer: number | null = null
let autoSyncListenersOn = false
let autoSyncLastAt = 0
let autoSyncRunning = false
const autoSyncWake = () => { void autoSyncCloudNow() }
const autoSyncVisible = () => { if (document.visibilityState === 'visible') autoSyncWake() }

/** 登录后自动同步：启动、切回前台、联网恢复、每 5 分钟各触发一次；未登录不发起任何网络请求。 */
export async function autoSyncCloudNow(force = false): Promise<void> {
  if (autoSyncRunning) return
  if (!isCloudAccountMode()) return
  if (!readCloudSettings().autoSync) return
  if (!force && Date.now() - autoSyncLastAt < 30_000) return
  autoSyncRunning = true
  autoSyncLastAt = Date.now()
  try { await runCloudSyncNow() } catch { /* 后台自动同步失败静默，下次重试；手动同步会显示原因 */ }
  finally { autoSyncRunning = false }
}

export function startCloudAutoSync(): () => void {
  if (typeof window === 'undefined') return () => {}
  if (!autoSyncListenersOn) {
    autoSyncListenersOn = true
    document.addEventListener('visibilitychange', autoSyncVisible)
    window.addEventListener('focus', autoSyncWake)
    window.addEventListener('online', autoSyncWake)
    autoSyncTimer = window.setInterval(autoSyncWake, 5 * 60_000)
  }
  window.setTimeout(() => { void autoSyncCloudNow(true) }, 8_000)
  return () => {
    if (autoSyncTimer !== null) { window.clearInterval(autoSyncTimer); autoSyncTimer = null }
    if (autoSyncListenersOn) {
      document.removeEventListener('visibilitychange', autoSyncVisible)
      window.removeEventListener('focus', autoSyncWake)
      window.removeEventListener('online', autoSyncWake)
      autoSyncListenersOn = false
    }
  }
}

export function formatAutoSyncHint(): string {
  const cur = readCloudSettings()
  return cur.autoSync && isCloudAccountMode() ? '已开启自动同步：启动、切回前台、联网恢复和每 5 分钟自动同步一次' : ''
}

export { formatSyncReport, syncErrorMessage }