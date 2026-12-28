/**
 * 2.0 云端客户端（纯 fetch 封装，支持注入 fetchFn 做单测；不自动后台连网，未配置/连不上时抛出清晰中文错误）。
 * 凭据安全：
 * - token 存 localStorage `zlk.cloud.token.v1`（绝不加进 .zlkpack 备份白名单）。
 * - 服务器地址与偏好存 `zlk.cloud.settings.v1`（非密钥，可备份）。
 * - 模型 API Key 不在本文件出现：走云端中转时由服务端持有。
 */
import { readJson, writeJson, removeKey } from '../safeStorage'

export const CLOUD_TOKEN_KEY = 'zlk.cloud.token.v1'
export const CLOUD_SETTINGS_KEY = 'zlk.cloud.settings.v1'
/** 免费云后端（Cloudflare Workers + D1）；自定义域名比 workers.dev 在国内更稳 */
export const CLOUD_API_BASE = 'https://api.aijiayouzhan.com'

export type CloudSettings = {
  baseUrl: string
  autoSync: boolean
  modelMode: 'direct' | 'cloud'
}

export const DEFAULT_CLOUD_SETTINGS: CloudSettings = { baseUrl: '', autoSync: false, modelMode: 'direct' }

export function readCloudSettings(): CloudSettings {
  const raw = readJson<Partial<CloudSettings>>(CLOUD_SETTINGS_KEY, {})
  return {
    baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim().replace(/\/+$/, '') : '',
    autoSync: raw.autoSync === true,
    modelMode: raw.modelMode === 'cloud' ? 'cloud' : 'direct',
  }
}

export function writeCloudSettings(next: CloudSettings): void {
  writeJson(CLOUD_SETTINGS_KEY, { ...next, baseUrl: next.baseUrl.trim().replace(/\/+$/, '') })
}

export function readCloudToken(): string { return readJson<string>(CLOUD_TOKEN_KEY, '') || '' }
export function writeCloudToken(token: string): void { writeJson(CLOUD_TOKEN_KEY, token) }
export function clearCloudToken(): void { removeKey(CLOUD_TOKEN_KEY) }

export type CloudUser = { id: string; username: string; email?: string; nickname: string; emailVerified?: boolean }

export type CloudUpload = {
  id: string
  kind: string
  title: string
  status: 'pending' | 'approved' | 'rejected'
  createdAt: number
  reviewedAt?: number | null
  reviewerNote?: string | null
  fileName?: string
  mime?: string
  size?: number
  note?: string
}

export type CloudUploadFile = {
  id: string
  title: string
  fileName: string
  mime: string
  size: number
  dataBase64: string
}


export class CloudApiError extends Error {
  status: number
  code: string
  constructor(status: number, code: string, message: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export type CloudClientOptions = { fetchFn?: typeof fetch; baseUrl?: string }

export class CloudClient {
  private readonly options: CloudClientOptions
  constructor(options: CloudClientOptions = {}) { this.options = options }

  // 必须绑定：request 里以 this.fetchFn(...) 调用，未绑定的原生 fetch 会因 this 不是 Window 抛 Illegal invocation
  private get fetchFn(): typeof fetch { return this.options.fetchFn || globalThis.fetch.bind(globalThis) }

  private base(): string {
    const base = this.options.baseUrl || readCloudSettings().baseUrl
    if (!base) throw new CloudApiError(0, 'not_configured', '还没配置云端服务器地址：到「设置 → 云同步（可选登录）」登录云账号，或填入服务器地址')
    return base
  }

  private async request<T>(method: string, path: string, opts: { body?: unknown; auth?: boolean; adminKey?: string; timeoutMs?: number } = {}): Promise<T> {
    const headers: Record<string, string> = {}
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json'
    const token = readCloudToken()
    if (opts.auth !== false && token) headers.Authorization = `Bearer ${token}`
    if (opts.adminKey) headers['X-Admin-Key'] = opts.adminKey
    const controller = new AbortController()
    const timeoutMs = opts.timeoutMs ?? 25_000
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    const base = this.base()
    let res: Response
    try {
      res = await this.fetchFn(`${base}${path}`, { method, headers, body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined, signal: controller.signal })
    } catch (err) {
      if (controller.signal.aborted) throw new CloudApiError(0, 'timeout', `请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒无响应）：请检查服务器地址与局域网连接`)
      try { console.warn('[cloud] request failed:', err instanceof Error ? err.message : String(err)) } catch { /* 非浏览器忽略 */ }
      throw new CloudApiError(0, 'unreachable', `连不上云端服务器（${base}），请确认地址、HTTPS 证书或服务是否启动。本地离线功能不受影响。`)
    } finally {
      clearTimeout(timer)
    }
    const text = await res.text()
    let data: Record<string, unknown> = {}
    try { data = text ? JSON.parse(text) as Record<string, unknown> : {} } catch { data = {} }
    if (!res.ok) {
      const errObj = data.error as { code?: string; message?: string } | string | undefined
      const code = typeof errObj === 'object' && errObj ? errObj.code || `http_${res.status}` : `http_${res.status}`
      const msg = (typeof errObj === 'object' && errObj ? errObj.message : typeof errObj === 'string' ? errObj : '') || `请求失败（HTTP ${res.status}）`
      if (res.status === 401 && code === 'unauthorized' && opts.auth !== false) {
        clearCloudToken()
        try { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('zlk-cloud-auth-changed')) } catch { /* 非浏览器忽略 */ }
        throw new CloudApiError(401, 'unauthorized', '登录状态已失效，请重新登录后再操作')
      }
      throw new CloudApiError(res.status, code, msg)
    }
    return data as T
  }

  health() { return this.request<{ ok: boolean; modelConfigured: boolean; voiceprintConfigured: boolean }>('GET', '/api/health', { auth: false, timeoutMs: 8_000 }) }

  async register(email: string, password: string, nickname?: string) {
    const data = await this.request<{ token: string; user: CloudUser; recoveryCode?: string }>('POST', '/api/auth/register', { body: { email, password, nickname }, auth: false })
    writeCloudToken(data.token)
    return data
  }
  async login(email: string, password: string) {
    const data = await this.request<{ token: string; user: CloudUser }>('POST', '/api/auth/login', { body: { email, password }, auth: false })
    writeCloudToken(data.token)
    return data
  }
  async resetPassword(email: string, recoveryCode: string, newPassword: string) {
    return this.request<{ ok: boolean; recoveryCode: string }>('POST', '/api/auth/reset-password', { body: { email, recoveryCode, newPassword }, auth: false })
  }
  async resetPasswordByCode(email: string, code: string, newPassword: string) {
    return this.request<{ ok: boolean; recoveryCode: string }>('POST', '/api/auth/reset-password', { body: { email, code, newPassword }, auth: false })
  }
  sendEmailCode(email: string, purpose: 'verify' | 'reset') {
    return this.request<{ ok: boolean; alreadyVerified?: boolean }>('POST', '/api/auth/send-code', { body: { email, purpose } })
  }
  verifyEmail(email: string, code: string) {
    return this.request<{ ok: boolean; emailVerified: boolean }>('POST', '/api/auth/verify-email', { body: { email, code } })
  }
  logout() {
    try { return this.request('POST', '/api/auth/logout') } finally { clearCloudToken() }
  }
  async logoutAll() {
    const res = await this.request('POST', '/api/auth/logout-all', { body: {} })
    clearCloudToken()
    return res
  }
  async deleteAccount() {
    return this.request<{ ok: boolean }>('DELETE', '/api/account')
  }
  me() { return this.request<{ user: CloudUser }>('GET', '/api/auth/me') }

  createUpload(input: { title: string; kind?: string; fileName?: string; mime?: string; dataBase64?: string; note?: string }) {
    return this.request<{ upload: CloudUpload }>('POST', '/api/uploads', { body: input, timeoutMs: 60_000 })
  }
  listMyUploads() { return this.request<{ uploads: CloudUpload[] }>('GET', '/api/uploads/mine') }
  listPublicUploads() { return this.request<{ uploads: CloudUpload[] }>('GET', '/api/uploads/public') }
  downloadPublicUpload(id: string) { return this.request<{ upload: CloudUploadFile }>('GET', `/api/uploads/public/${encodeURIComponent(id)}`, { auth: false, timeoutMs: 60_000 }) }

  syncPush(items: { coll: string; id: string; data: unknown; updatedAt: number; deleted?: boolean }[]) {
    return this.request<{ accepted: number; skipped: number; rejected?: number; serverTime: number; acceptedIds?: string[]; rejectedIds?: string[] }>('POST', '/api/sync/push', { body: { items }, timeoutMs: 60_000 })
  }
  syncPullPage(since: number, pageSince = 0, afterSeq = 0, limit = 1000) {
    const qs = new URLSearchParams({ since: String(Math.max(0, Math.floor(since))), limit: String(limit) })
    if (afterSeq > 0) { qs.set('pageSince', String(pageSince)); qs.set('afterSeq', String(afterSeq)) }
    return this.request<{ serverTime: number; items: PulledSyncItem[]; hasMore?: boolean; lastUpdatedAt?: number | null; lastSeq?: number | null }>('GET', `/api/sync/pull?${qs.toString()}`)
  }
  /** 自动翻完所有增量页（rowid 复合游标，同毫秒多条不漏不重），返回首个高水位 serverTime */
  async syncPull(since: number): Promise<{ serverTime: number; items: PulledSyncItem[] }> {
    const collected: PulledSyncItem[] = []
    let serverTime = 0
    let pageSince = since
    let afterSeq = 0
    for (let page = 0; page < 200; page += 1) {
      const res = await this.syncPullPage(since, pageSince, afterSeq)
      if (page === 0) serverTime = res.serverTime
      collected.push(...(res.items || []))
      if (!res.hasMore || res.lastUpdatedAt == null || res.lastSeq == null) break
      if (res.lastUpdatedAt === pageSince && res.lastSeq === afterSeq) break
      pageSince = res.lastUpdatedAt
      afterSeq = res.lastSeq
    }
    return { serverTime, items: collected }
  }

  }

export type PulledSyncItem = { coll: string; id: string; data: Record<string, unknown>; updatedAt: number; deleted: boolean }

export const cloudClient = new CloudClient()
