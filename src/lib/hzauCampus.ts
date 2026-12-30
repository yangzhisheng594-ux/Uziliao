/**
 * 华农教务课表导入：学号 + 密码 → 本学期课表。
 *
 * 走的接口是本校「狮山有你」App 的 v2 接口（lion.hzau.edu.cn/app/v2）：
 * /bind 用 RSA(PKCS#1 v1.5) 加密密码换 portalToken，/timetable 拿整学期课表。
 * 该接口返回 Access-Control-Allow-Origin: *，WebView 里可以直接 fetch，
 * 不用为了 CORS 去改 Rust 侧代理。
 *
 * 密码加密为什么是手写的：WebCrypto 只给 OAEP 和 padding-free，学校接口只认
 * PKCS#1 v1.5，所以这里用 BigInt 自己做模幂和 EME-PKCS1-v1_5 填充。
 * 1024 位、e=65537，加密一次不到 1ms。
 */
import { mergeBlocks } from './courseImport'
import type { CourseBlock, Term } from './timetable'
import { readJson, writeJson, removeKey } from './safeStorage'

const LION_BASE = 'https://lion.hzau.edu.cn/app/v2'
const LION_PUBLIC_KEY_B64 =
  'MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQC4juOc5iyP+n1xZCtEtT4lZNeZ9UsFMla+t/+wIEx62Kwej7fiMZq04XfeS9yJQ1yTIT+08xezGGOo06H9OeKXy4etWZ/tRqrSp8Qv/IOJO+RxgcarrZqdSKZaoygscePqWaZzWv0z26vkY43z5tdm7MSCCAwbgL5zteyGGD5gmQIDAQAB'

export const LION_ACCOUNT_KEY = 'udata-lion-account-v1'

/** 本机保存的教务账号：用户要求「点开就能用」，所以学号密码都留在本机，不上传任何服务器。 */
export type LionAccount = {
  username: string
  password: string
  portalToken: string
  jwxtToken: string
  displayName: string
  /** 上次导入成功时的学年学期，界面上用来显示「上次导入 2026-1」 */
  lastYear: number
  lastTerm: number
  updatedAt: number
}

export function loadLionAccount(): LionAccount | null {
  const raw = readJson<unknown>(LION_ACCOUNT_KEY, null)
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const source = raw as Record<string, unknown>
  const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
  const username = text(source.username, 32)
  if (!username) return null
  const year = Number(source.lastYear)
  const termValue = Number(source.lastTerm)
  return {
    username,
    password: text(source.password, 128),
    portalToken: text(source.portalToken, 4096),
    jwxtToken: text(source.jwxtToken, 4096),
    displayName: text(source.displayName, 60),
    lastYear: Number.isInteger(year) && year > 2000 && year < 2100 ? year : 0,
    lastTerm: termValue === 1 || termValue === 2 ? termValue : 0,
    updatedAt: Number.isFinite(Number(source.updatedAt)) ? Number(source.updatedAt) : 0,
  }
}

export function saveLionAccount(account: LionAccount): boolean {
  return writeJson(LION_ACCOUNT_KEY, account)
}

export function clearLionAccount(): boolean {
  return removeKey(LION_ACCOUNT_KEY)
}

/* ------------------------------------------------------------------ *
 * RSA / EME-PKCS1-v1_5
 * ------------------------------------------------------------------ */

type RsaKey = { n: bigint; e: bigint; k: number }

function tlv(bytes: Uint8Array, at: number): { tag: number; start: number; end: number } {
  const tag = bytes[at]
  let cursor = at + 1
  let length = bytes[cursor]
  cursor += 1
  if (length & 0x80) {
    const count = length & 0x7f
    length = 0
    for (let index = 0; index < count; index += 1) length = (length << 8) | bytes[cursor + index]
    cursor += count
  }
  return { tag, start: cursor, end: cursor + length }
}

function bytesToBigInt(bytes: Uint8Array): bigint {
  let value = 0n
  for (const byte of bytes) value = (value << 8n) | BigInt(byte)
  return value
}

function bigIntToBytes(value: bigint, length: number): Uint8Array {
  const out = new Uint8Array(length)
  let rest = value
  for (let index = length - 1; index >= 0; index -= 1) {
    out[index] = Number(rest & 0xffn)
    rest >>= 8n
  }
  return out
}

let cachedKey: RsaKey | null = null

/** 从 X.509 SubjectPublicKeyInfo 里取出 modulus/exponent；解不出来就抛，调用方转成报错文案。 */
function lionKey(): RsaKey {
  if (cachedKey) return cachedKey
  const binary = globalThis.atob(LION_PUBLIC_KEY_B64)
  const der = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) der[index] = binary.charCodeAt(index)
  const outer = tlv(der, 0)
  if (outer.tag !== 0x30) throw new Error('公钥格式异常')
  const algorithm = tlv(der, outer.start)
  const bitString = tlv(der, algorithm.end)
  if (bitString.tag !== 0x03) throw new Error('公钥格式异常')
  const inner = tlv(der, bitString.start + 1)
  if (inner.tag !== 0x30) throw new Error('公钥格式异常')
  const modulusNode = tlv(der, inner.start)
  const exponentNode = tlv(der, modulusNode.end)
  const modulusBytes = der.subarray(modulusNode.start, modulusNode.end)
  const n = bytesToBigInt(modulusBytes)
  const e = bytesToBigInt(der.subarray(exponentNode.start, exponentNode.end))
  const k = modulusBytes[0] === 0x00 ? modulusBytes.length - 1 : modulusBytes.length
  cachedKey = { n, e, k }
  return cachedKey
}

function powMod(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n
  let factor = base % modulus
  let rest = exponent
  while (rest > 0n) {
    if (rest & 1n) result = (result * factor) % modulus
    factor = (factor * factor) % modulus
    rest >>= 1n
  }
  return result
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return globalThis.btoa(binary)
}

/** 密码加密成接口要的格式：base64(RSA_EME_PKCS1_v1_5) + "_RSA"。 */
export function encryptLionPassword(plain: string): string {
  const { n, e, k } = lionKey()
  const message = new TextEncoder().encode(plain)
  if (message.length > k - 11) throw new Error('密码太长')
  const paddingLength = k - 3 - message.length
  const padding = new Uint8Array(paddingLength)
  const random = new Uint8Array(paddingLength)
  globalThis.crypto.getRandomValues(random)
  for (let index = 0; index < paddingLength; index += 1) padding[index] = (random[index] % 255) + 1
  const block = new Uint8Array(k)
  block[1] = 0x02
  block.set(padding, 2)
  block.set(message, 2 + paddingLength + 1)
  const cipher = powMod(bytesToBigInt(block), e, n)
  return `${toBase64(bigIntToBytes(cipher, k))}_RSA`
}

/* ------------------------------------------------------------------ *
 * 接口
 * ------------------------------------------------------------------ */

type LionEnvelope = { code?: unknown; msg?: unknown; data?: unknown }

async function postLion(path: string, body: Record<string, unknown>, timeoutMs = 15000): Promise<LionEnvelope> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(`${LION_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    })
    const text = await response.text()
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch {
      throw new Error(`教务接口返回异常（HTTP ${response.status}）`)
    }
    if (!parsed || typeof parsed !== 'object') throw new Error('教务接口返回异常')
    return parsed as LionEnvelope
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('连接教务超时，校外请先连 aTrust 再试')
    }
    if (error instanceof Error && /教务接口返回/.test(error.message)) throw error
    throw new Error('连不上教务，请检查网络；校外需要先连 aTrust')
  } finally {
    clearTimeout(timer)
  }
}

function envelopeData(envelope: LionEnvelope): Record<string, unknown> {
  const raw = envelope.data
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) return parsed as Record<string, unknown>
    } catch {
      return {}
    }
  }
  return {}
}

export type LionSession = {
  username: string
  password: string
  portalToken: string
  jwxtToken: string
  displayName: string
}

export type LionLoginOutcome =
  | { ok: true; session: LionSession }
  | { ok: false; error: string }

/** 学号密码登录：换 portalToken，顺手取姓名学院（取不到不影响导入）。 */
export async function loginLion(username: string, password: string): Promise<LionLoginOutcome> {
  const user = username.trim()
  if (!user || !password) return { ok: false, error: '请填写学号和密码' }
  let envelope: LionEnvelope
  try {
    envelope = await postLion('/bind', { username: user, password: encryptLionPassword(password), type: 1 })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '登录失败' }
  }
  const code = Number(envelope.code)
  if (code === 22) {
    return { ok: false, error: '这个账号需要短信验证：先在「狮山有你」App 登录一次，回来再试' }
  }
  const data = envelopeData(envelope)
  const token = typeof data.portalToken === 'string' ? data.portalToken.trim() : ''
  if (code !== 2 || !token) {
    const message = typeof envelope.msg === 'string' && envelope.msg.trim() ? envelope.msg.trim() : `登录失败（code=${code}）`
    return { ok: false, error: message }
  }
  let displayName = ''
  try {
    const southLake = await postLion('/southlake', { username: user, portalToken: token }, 8000)
    const info = envelopeData(southLake)
    displayName = [info.name, info.className]
      .filter((value): value is string => typeof value === 'string' && value.trim() !== '')
      .map(value => value.trim())
      .join(' · ')
  } catch {
    displayName = ''
  }
  return { ok: true, session: { username: user, password, portalToken: token, jwxtToken: '', displayName } }
}

/* ------------------------------------------------------------------ *
 * 学期与课表
 * ------------------------------------------------------------------ */

export type AcademicTerm = { year: number; term: 1 | 2 }

/** 8–12 月算当年第 1 学期，2–7 月算上一学年第 2 学期，1 月算上一学年第 1 学期。 */
export function currentAcademicTerm(today: Date = new Date()): AcademicTerm {
  const month = today.getMonth() + 1
  if (month >= 8 && month <= 12) return { year: today.getFullYear(), term: 1 }
  if (month >= 2 && month <= 7) return { year: today.getFullYear() - 1, term: 2 }
  return { year: today.getFullYear() - 1, term: 1 }
}

/** 当前学期再往前一个学期，用来兜住「课表还没排好」和跨学期的情况。 */
export function previousTerm(target: AcademicTerm): AcademicTerm {
  return target.term === 1 ? { year: target.year - 1, term: 2 } : { year: target.year, term: 1 }
}

const CONFIRMED_SEMESTER_STARTS: Record<string, string> = {
  '2025-1': '2025-09-01',
  '2025-2': '2026-03-02',
  '2026-1': '2026-08-31',
}

function isoDate(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** 第一周周一：有校历依据的用确认值，其余按往年规律估算（秋季 9/1 或之前最近周一，春季 3/1 及之后最近周一）。 */
export function semesterStartFor(target: AcademicTerm): string {
  const key = `${target.year}-${target.term}`
  const confirmed = CONFIRMED_SEMESTER_STARTS[key]
  if (confirmed) return confirmed
  const anchor = target.term === 1
    ? new Date(target.year, 8, 1)
    : new Date(target.year + 1, 2, 1)
  const weekday = anchor.getDay() === 0 ? 7 : anchor.getDay()
  const shift = target.term === 1 ? weekday - 1 : (8 - weekday) % 7
  const date = target.term === 1
    ? new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() - shift)
    : new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate() + shift)
  return isoDate(date)
}

export function isConfirmedSemesterStart(target: AcademicTerm): boolean {
  return Boolean(CONFIRMED_SEMESTER_STARTS[`${target.year}-${target.term}`])
}

export const DEFAULT_IMPORTED_WEEKS = 20

/** 服务端给的是周次数组，课表这边存的是 "1-16,18" 这种文本。 */
export function formatWeeks(weeks: number[]): string {
  const sorted = [...new Set(weeks.filter(week => Number.isInteger(week) && week > 0 && week <= 30))].sort((a, b) => a - b)
  if (!sorted.length) return ''
  const parts: string[] = []
  let from = sorted[0]
  let previous = sorted[0]
  for (let index = 1; index < sorted.length; index += 1) {
    const week = sorted[index]
    if (week === previous + 1) {
      previous = week
      continue
    }
    parts.push(from === previous ? String(from) : `${from}-${previous}`)
    from = week
    previous = week
  }
  parts.push(from === previous ? String(from) : `${from}-${previous}`)
  return parts.join(',')
}

type LionModel = Record<string, unknown>

function num(value: unknown, fallback: number): number {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : fallback
}

/** 接口里的 timetableModels → 课表块。字段越界/缺名字的整条丢掉，不猜。 */
export function toCourseBlocks(models: unknown[], tag: string): CourseBlock[] {
  const blocks: CourseBlock[] = []
  models.forEach((raw, index) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
    const model = raw as LionModel
    const name = typeof model.name === 'string' ? model.name.trim() : ''
    if (!name) return
    const weekday = Math.min(Math.max(Math.trunc(num(model.day, 1)), 1), 7)
    const startSlot = Math.min(Math.max(Math.trunc(num(model.start, 1)), 1), 12)
    const step = Math.max(Math.trunc(num(model.step, 2)), 1)
    const endSlot = Math.min(startSlot + step - 1, 12)
    const weekList = Array.isArray(model.weekList) ? model.weekList.map(value => Math.trunc(num(value, -1))) : []
    blocks.push({
      id: `hzau-${tag}-${index}`,
      name,
      teacher: typeof model.teacher === 'string' ? model.teacher.trim() : '',
      weekday,
      startSlot,
      endSlot,
      room: typeof model.room === 'string' ? model.room.trim() : '',
      weeks: formatWeeks(weekList),
    })
  })
  return blocks
}

export type LionTimetablePayload = {
  blocks: CourseBlock[]
  year: number
  term: 1 | 2
  semesterStart: string
  semesterStartConfirmed: boolean
  totalWeeks: number
}

/**
 * 拿某个学期的课表：先用已有令牌查，令牌失效再用学号密码重新登录重试一次。
 * 返回的 jwxtToken 要回写，服务端每次都会换。
 */
export async function requestLionTimetable(
  session: LionSession,
  target: AcademicTerm,
): Promise<{ ok: true; payload: LionTimetablePayload; jwxtToken: string } | { ok: false; error: string }> {
  const body = (portalToken: string, jwxtToken: string) => ({
    year: String(target.year),
    term: String(target.term),
    username: session.username,
    yhm: session.username,
    portalToken,
    jwxtToken,
  })
  let token = session.portalToken
  let jwxt = session.jwxtToken
  let envelope: LionEnvelope
  try {
    envelope = token
      ? await postLion('/timetable', body(token, jwxt))
      : await postLion('/timetable', body('', ''))
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '查询课表失败' }
  }
  if (Number(envelope.code) !== 2 && session.password) {
    const relogin = await loginLion(session.username, session.password)
    if (!relogin.ok) return { ok: false, error: relogin.error }
    token = relogin.session.portalToken
    jwxt = ''
    try {
      envelope = await postLion('/timetable', body(token, jwxt))
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : '查询课表失败' }
    }
  }
  if (Number(envelope.code) !== 2) {
    const message = typeof envelope.msg === 'string' && envelope.msg.trim() ? envelope.msg.trim() : `课表接口返回异常（code=${Number(envelope.code)}）`
    return { ok: false, error: message }
  }
  const data = envelopeData(envelope)
  const models = Array.isArray(data.timetableModels) ? data.timetableModels : []
  const blocks = toCourseBlocks(models, `${target.year}${target.term}`)
  if (!blocks.length) return { ok: false, error: `${target.year}-${target.term} 这台账号下没排到课表` }
  const maxWeek = Math.max(
    ...blocks.flatMap(block => {
      if (!block.weeks) return [0]
      const weeks: number[] = []
      for (const part of block.weeks.split(',')) {
        const range = part.split('-').map(Number)
        const from = Number.isFinite(range[0]) ? range[0] : 0
        const to = Number.isFinite(range[1]) ? range[1] : from
        if (from > 0) weeks.push(to)
      }
      return weeks
    }),
  )
  const nextJwxt = typeof data.token === 'string' ? data.token.trim() : ''
  return {
    ok: true,
    payload: {
      blocks,
      year: target.year,
      term: target.term,
      semesterStart: semesterStartFor(target),
      semesterStartConfirmed: isConfirmedSemesterStart(target),
      totalWeeks: Math.min(Math.max(DEFAULT_IMPORTED_WEEKS, Number.isFinite(maxWeek) ? maxWeek : 0), 30),
    },
    jwxtToken: nextJwxt,
  }
}

export type LionImportOutcome =
  | { ok: true; payload: LionTimetablePayload; account: LionAccount }
  | { ok: false; error: string }

/** 一键导入：登录（或复用令牌）→ 当前学期 → 没有就退到上一个学期。 */
export async function importLionTimetable(input: {
  username: string
  password: string
  portalToken?: string
  jwxtToken?: string
  displayName?: string
  today?: Date
}): Promise<LionImportOutcome> {
  const username = input.username.trim()
  const password = input.password
  if (!username || !password) return { ok: false, error: '请填写学号和密码' }
  let session: LionSession = {
    username,
    password,
    portalToken: input.portalToken ?? '',
    jwxtToken: input.jwxtToken ?? '',
    displayName: input.displayName ?? '',
  }
  if (!session.portalToken) {
    const login = await loginLion(username, password)
    if (!login.ok) return { ok: false, error: login.error }
    session = login.session
  }
  const target = currentAcademicTerm(input.today ?? new Date())
  const candidates = [target, previousTerm(target)]
  let lastError = ''
  for (const candidate of candidates) {
    const result = await requestLionTimetable(session, candidate)
    if (result.ok) {
      const account: LionAccount = {
        username,
        password,
        portalToken: session.portalToken,
        jwxtToken: result.jwxtToken || session.jwxtToken,
        displayName: session.displayName,
        lastYear: result.payload.year,
        lastTerm: result.payload.term,
        updatedAt: Date.now(),
      }
      return { ok: true, payload: result.payload, account }
    }
    lastError = result.error
    // 账号或密码错了就别再试别的学期，越试越像被盗号
    if (/账号或密码|密码错误|用户不存在/.test(result.error)) break
  }
  return { ok: false, error: lastError || '没查到课表' }
}

/** 导入结果落进本机课表：同一门课替换、其余追加；学期只在这份课表跨学期时才改。 */
export function planTimetableApply(
  existing: { blocks: CourseBlock[]; term: Term },
  incoming: LionTimetablePayload,
): { blocks: CourseBlock[]; term: Term } {
  const blocks = mergeBlocks(existing.blocks, incoming.blocks)
  const previousStart = existing.term.startDate
  const sameSemester = previousStart
    ? Math.abs(
      new Date(`${previousStart}T00:00:00`).getTime() - new Date(`${incoming.semesterStart}T00:00:00`).getTime(),
    ) < 70 * 86_400_000
    : false
  return {
    blocks,
    term: {
      startDate: sameSemester ? previousStart : incoming.semesterStart,
      totalWeeks: Math.max(existing.term.totalWeeks || 18, incoming.totalWeeks),
    },
  }
}
