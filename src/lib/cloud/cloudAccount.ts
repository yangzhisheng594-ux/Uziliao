/**
 * 可选云账号（邮箱 + 密码）：不登录也能用全部本地功能；
 * 只有用户主动在「设置 → 云同步（可选登录）」里登录/注册时，才切到云端账号同步。
 */
import { readJson, writeJson, removeKey } from '../safeStorage'
import {
  CLOUD_API_BASE, cloudClient, clearCloudToken, readCloudToken, readCloudSettings, writeCloudSettings,
} from './cloudClient'

export const CLOUD_ACCOUNT_KEY = 'zlk.cloud.account.v1'

export type CloudAccount = {
  userId: string
  email: string
  nickname: string
}

export function readCloudAccount(): CloudAccount | null {
  const raw = readJson<Partial<CloudAccount> | null>(CLOUD_ACCOUNT_KEY, null)
  if (!raw || typeof raw !== 'object') return null
  const email = typeof raw.email === 'string' ? raw.email.trim() : ''
  const userId = typeof raw.userId === 'string' ? raw.userId : ''
  if (!email || !userId) return null
  return { userId, email, nickname: typeof raw.nickname === 'string' ? raw.nickname : '' }
}

export function isCloudAccountMode(): boolean {
  return Boolean(readCloudAccount() && readCloudToken())
}

export function clearCloudAccount(): void {
  removeKey(CLOUD_ACCOUNT_KEY)
  clearCloudToken()
}

function useCloudBase(): void {
  const cur = readCloudSettings()
  if (cur.baseUrl !== CLOUD_API_BASE) writeCloudSettings({ ...cur, baseUrl: CLOUD_API_BASE })
}

function rememberAccount(user: { id: string; email?: string; username: string; nickname?: string }, fallbackEmail: string): CloudAccount {
  const account: CloudAccount = {
    userId: user.id,
    email: (user.email || user.username || fallbackEmail).trim().toLowerCase(),
    nickname: user.nickname || '',
  }
  writeJson(CLOUD_ACCOUNT_KEY, account)
  return account
}

export async function cloudRegister(email: string, password: string, nickname?: string): Promise<CloudAccount> {
  useCloudBase()
  const data = await cloudClient.register(email.trim().toLowerCase(), password, nickname?.trim() || undefined)
  return rememberAccount(data.user, email)
}

export async function cloudLogin(email: string, password: string): Promise<CloudAccount> {
  useCloudBase()
  const data = await cloudClient.login(email.trim().toLowerCase(), password)
  return rememberAccount(data.user, email)
}

export async function cloudLogout(): Promise<void> {
  try { await cloudClient.logout() } catch { /* 网络失败也清本地登录态 */ }
  clearCloudAccount()
  const cur = readCloudSettings()
  if (cur.baseUrl === CLOUD_API_BASE) writeCloudSettings({ ...cur, baseUrl: '' })
}