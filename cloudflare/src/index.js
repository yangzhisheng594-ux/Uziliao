/**
 * U资料 免费云端后端（Cloudflare Workers + D1）
 * 只做四件事：可选邮箱账号、账号级云同步、崩溃上报转企业微信群机器人、上传内容先审后发。
 * 不强制登录：所有接口都需要用户主动调用，App 本地功能不依赖本服务。
 */

const ALLOWED_COLLS = new Set(['todos', 'exams', 'ledger', 'custom_deadlines', 'notes'])
const SESSION_DAYS = 180

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key',
  'Access-Control-Max-Age': '86400',
}

function json(data, status = 200, extra = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extra },
  })
}

function fail(status, code, message) {
  return json({ error: { code, message } }, status)
}

function cleanText(value, max) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, max)
}

function nowMs() { return Date.now() }

function isEmail(value) {
  return /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/.test(value)
}

function toHex(bytes) {
  let out = ''
  for (const b of new Uint8Array(bytes)) out += b.toString(16).padStart(2, '0')
  return out
}

function fromHex(hex) {
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i += 1) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

function randomHex(bytes = 24) {
  const buf = new Uint8Array(bytes)
  crypto.getRandomValues(buf)
  return toHex(buf)
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return toHex(digest)
}

async function pbkdf2Hex(password, saltHex, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: fromHex(saltHex), iterations, hash: 'SHA-256' },
    key,
    256,
  )
  return toHex(bits)
}

async function hashPassword(password) {
  const salt = randomHex(16)
  const iterations = 100000
  const hash = await pbkdf2Hex(password, salt, iterations)
  return `pbkdf2$${iterations}$${salt}$${hash}`
}

function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$')
  if (parts.length !== 4 || parts[0] !== 'pbkdf2') return false
  const iterations = Number(parts[1])
  if (!Number.isFinite(iterations) || iterations < 1000) return false
  const actual = await pbkdf2Hex(password, parts[2], iterations)
  return timingSafeEqual(actual, parts[3])
}

async function readJsonBody(request, maxBytes = 1024 * 1024) {
  const text = await request.text()
  if (text.length > maxBytes) throw new Error('BODY_TOO_LARGE')
  if (!text) return {}
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? value : {}
  } catch {
    throw new Error('INVALID_JSON')
  }
}

function publicUser(row) {
  return { id: row.id, username: row.email, email: row.email, nickname: row.nickname || '' }
}

async function createSession(env, userId) {
  const token = randomHex(32)
  const tokenHash = await sha256Hex(token)
  const now = nowMs()
  const expiresAt = now + SESSION_DAYS * 86400_000
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, userId, expiresAt, now).run()
  return token
}

async function authenticate(request, env) {
  const header = request.headers.get('Authorization') || ''
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim() || ''
  if (!token) return null
  const tokenHash = await sha256Hex(token)
  const now = nowMs()
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.nickname, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? LIMIT 1`,
  ).bind(tokenHash).first()
  if (!row) return null
  if (Number(row.expires_at) <= now) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run()
    return null
  }
  return { id: row.id, email: row.email, nickname: row.nickname || '', tokenHash }
}

async function getOrInitCursor(env, userId) {
  await env.DB.prepare('INSERT OR IGNORE INTO user_sync_state (user_id, last_cursor) VALUES (?, ?)')
    .bind(userId, nowMs()).run()
  const row = await env.DB.prepare('SELECT last_cursor FROM user_sync_state WHERE user_id = ?').bind(userId).first()
  return Number(row?.last_cursor || 0)
}

async function handleRegister(request, env) {
  const body = await readJsonBody(request)
  const email = cleanText(body.email ?? body.username, 160).trim().toLowerCase()
  const password = String(body.password ?? '')
  const nickname = cleanText(body.nickname, 40).trim() || email.split('@')[0]
  if (!isEmail(email)) return fail(400, 'invalid_email', '请输入正确的邮箱地址')
  if (password.length < 6) return fail(400, 'weak_password', '密码至少 6 位')
  if (password.length > 72) return fail(400, 'invalid_password', '密码不能超过 72 位')
  const exists = await env.DB.prepare('SELECT id FROM users WHERE email = ? LIMIT 1').bind(email).first()
  if (exists) return fail(409, 'email_exists', '这个邮箱已经注册过，直接登录即可')
  const id = crypto.randomUUID()
  const passwordHash = await hashPassword(password)
  const now = nowMs()
  try {
    await env.DB.prepare('INSERT INTO users (id, email, password_hash, nickname, created_at) VALUES (?, ?, ?, ?, ?)')
      .bind(id, email, passwordHash, nickname, now).run()
  } catch {
    return fail(409, 'email_exists', '这个邮箱已经注册过，直接登录即可')
  }
  const token = await createSession(env, id)
  return json({ token, user: { id, username: email, email, nickname } })
}

async function handleLogin(request, env) {
  const body = await readJsonBody(request)
  const email = cleanText(body.email ?? body.username, 160).trim().toLowerCase()
  const password = String(body.password ?? '')
  if (!email || !password) return fail(400, 'invalid_input', '请输入邮箱和密码')
  const user = await env.DB.prepare('SELECT id, email, password_hash, nickname FROM users WHERE email = ? LIMIT 1')
    .bind(email).first()
  const generic = fail(401, 'invalid_credentials', '邮箱或密码不正确')
  if (!user) return generic
  const ok = await verifyPassword(password, user.password_hash)
  if (!ok) return generic
  const token = await createSession(env, user.id)
  return json({ token, user: publicUser(user) })
}

async function handleSyncPush(request, env, user) {
  const body = await readJsonBody(request, 4 * 1024 * 1024)
  const items = Array.isArray(body.items) ? body.items : []
  const acceptedIds = []
  const rejectedIds = []
  const valid = []
  for (const raw of items.slice(0, 1000)) {
    if (!raw || typeof raw !== 'object') continue
    const coll = cleanText(raw.coll, 40)
    const id = cleanText(raw.id, 200)
    const key = `${coll}::${id}`
    if (!ALLOWED_COLLS.has(coll) || !id || typeof raw.data !== 'object' || raw.data === null) {
      rejectedIds.push(key)
      continue
    }
    let dataText
    try { dataText = JSON.stringify(raw.data) } catch { rejectedIds.push(key); continue }
    if (dataText.length > 300000) { rejectedIds.push(key); continue }
    const deleted = raw.deleted === true ? 1 : 0
    valid.push({ coll, id, key, dataText: deleted ? '{}' : dataText, deleted })
    acceptedIds.push(key)
  }

  const oldCursor = await getOrInitCursor(env, user.id)
  const cursor = Math.max(nowMs(), oldCursor + 1)
  if (valid.length) {
    for (let i = 0; i < valid.length; i += 60) {
      const chunk = valid.slice(i, i + 60)
      const statements = chunk.map(item => env.DB.prepare(
        `INSERT INTO sync_items (user_id, coll, id, data, updated_at, deleted)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(user_id, coll, id) DO UPDATE SET
           data = excluded.data, updated_at = excluded.updated_at, deleted = excluded.deleted`,
      ).bind(user.id, item.coll, item.id, item.dataText, cursor, item.deleted))
      await env.DB.batch(statements)
    }
    await env.DB.prepare('UPDATE user_sync_state SET last_cursor = ? WHERE user_id = ?').bind(cursor, user.id).run()
  }

  return json({
    accepted: acceptedIds.length,
    skipped: 0,
    rejected: rejectedIds.length,
    serverTime: cursor,
    acceptedIds,
    rejectedIds,
  })
}

async function handleSyncPull(request, env, user) {
  const url = new URL(request.url)
  const since = Math.max(0, Math.floor(Number(url.searchParams.get('since') || 0)))
  const pageSince = Math.max(0, Math.floor(Number(url.searchParams.get('pageSince') || 0)))
  const afterSeq = Math.max(0, Math.floor(Number(url.searchParams.get('afterSeq') || 0)))
  const limit = Math.min(1000, Math.max(1, Math.floor(Number(url.searchParams.get('limit') || 1000))))
  const cursor = await getOrInitCursor(env, user.id)

  let rows
  if (afterSeq > 0 && pageSince > 0) {
    rows = await env.DB.prepare(
      `SELECT rowid AS seq, coll, id, data, updated_at, deleted FROM sync_items
        WHERE user_id = ? AND (updated_at > ? OR (updated_at = ? AND rowid > ?))
        ORDER BY updated_at ASC, rowid ASC LIMIT ?`,
    ).bind(user.id, pageSince, pageSince, afterSeq, limit).all()
  } else {
    rows = await env.DB.prepare(
      `SELECT rowid AS seq, coll, id, data, updated_at, deleted FROM sync_items
        WHERE user_id = ? AND updated_at > ?
        ORDER BY updated_at ASC, rowid ASC LIMIT ?`,
    ).bind(user.id, since, limit).all()
  }
  const list = rows.results || []
  const items = list.map(row => {
    let data = {}
    if (!row.deleted) { try { data = JSON.parse(row.data || '{}') } catch { data = {} } }
    return { coll: row.coll, id: row.id, data, updatedAt: Number(row.updated_at), deleted: Boolean(row.deleted) }
  })
  const last = list[list.length - 1]
  return json({
    serverTime: cursor,
    items,
    hasMore: list.length >= limit,
    lastUpdatedAt: last ? Number(last.updated_at) : null,
    lastSeq: last ? Number(last.seq) : null,
  })
}

function formatBeijingTime(ts) {
  try {
    return new Date(ts + 8 * 3600_000).toISOString().replace('T', ' ').slice(0, 19) + '（北京时间）'
  } catch { return String(ts) }
}

async function notifyCrashWebhook(env, entry) {
  const webhook = env.CRASH_WEBHOOK
  if (!webhook) return false
  const content = [
    '### U资料崩溃报警',
    `> 版本：${entry.appVersion || '未知'}`,
    `> 平台：${entry.platform || '未知'}`,
    `> 时间：${formatBeijingTime(entry.createdAt)}`,
    `> 错误：${entry.message || '无摘要'}`,
    entry.stack ? `> 堆栈：\n${entry.stack}` : '',
    entry.detail ? `> 现场：${entry.detail}` : '',
  ].filter(Boolean).join('\n').slice(0, 3600)
  try {
    const res = await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ msgtype: 'markdown', markdown: { content } }),
    })
    if (!res.ok) return false
    const data = await res.json().catch(() => ({}))
    return Number(data.errcode || 0) === 0
  } catch {
    return false
  }
}

async function handleCrashReport(request, env) {
  let body
  try { body = await readJsonBody(request, 80 * 1024) } catch (err) {
    if (String(err?.message) === 'BODY_TOO_LARGE') return fail(413, 'too_large', '日志过大，已忽略')
    return fail(400, 'invalid_json', '日志格式不正确')
  }
  const createdAt = Number(body.ts) > 0 ? Number(body.ts) : nowMs()
  const entry = {
    appVersion: cleanText(body.appVersion ?? body.version, 40),
    platform: cleanText(body.platform, 120),
    message: cleanText(body.message, 500),
    stack: cleanText(body.stack, 1800),
    detail: cleanText(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.events ?? body.detail ?? ''), 1800),
    createdAt,
  }
  if (!entry.message && !entry.stack && !entry.detail) return fail(400, 'empty_report', '没有可上报的日志')
  try {
    await env.DB.prepare(
      'INSERT INTO crashes (created_at, app_version, platform, message, stack, detail) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(entry.createdAt, entry.appVersion, entry.platform, entry.message, entry.stack, entry.detail).run()
  } catch { /* 存库失败不阻塞报警 */ }
  const notified = await notifyCrashWebhook(env, entry)
  return json({ ok: true, notified })
}

async function handleCreateUpload(request, env, user) {
  const body = await readJsonBody(request, 2 * 1024 * 1024)
  const title = cleanText(body.title, 120).trim()
  const kind = cleanText(body.kind || 'note', 30)
  const payload = typeof body.payload === 'string' ? body.payload : JSON.stringify(body.payload ?? body.content ?? '')
  if (!title) return fail(400, 'invalid_title', '请填写标题')
  if (payload.length > 800000) return fail(413, 'too_large', '上传内容过大')
  const id = crypto.randomUUID()
  await env.DB.prepare(
    'INSERT INTO uploads (id, user_id, kind, title, payload, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(id, user.id, kind, title, payload, 'pending', nowMs()).run()
  return json({ upload: { id, kind, title, status: 'pending', createdAt: nowMs() } })
}

async function handleMyUploads(request, env, user) {
  const rows = await env.DB.prepare(
    'SELECT id, kind, title, status, created_at AS createdAt, reviewed_at AS reviewedAt, reviewer_note AS reviewerNote FROM uploads WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
  ).bind(user.id).all()
  return json({ uploads: rows.results || [] })
}

async function requireAdmin(request, env) {
  if (!env.ADMIN_KEY) return { error: fail(503, 'admin_not_configured', '后台审核密钥未配置') }
  const supplied = request.headers.get('X-Admin-Key') || ''
  if (!supplied || !timingSafeEqual(supplied, env.ADMIN_KEY)) return { error: fail(401, 'unauthorized', '审核密钥不正确') }
  return { ok: true }
}

async function handleAdminUploads(request, env) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  const url = new URL(request.url)
  const status = cleanText(url.searchParams.get('status') || 'pending', 20)
  const rows = await env.DB.prepare(
    `SELECT id, user_id AS userId, kind, title, status, created_at AS createdAt, reviewed_at AS reviewedAt,
            reviewer_note AS reviewerNote, substr(payload, 1, 2000) AS preview
       FROM uploads WHERE status = ? ORDER BY created_at ASC LIMIT 100`,
  ).bind(status).all()
  return json({ uploads: rows.results || [] })
}

async function handleReviewUpload(request, env, id) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  const url = new URL(request.url)
  const decision = url.pathname.endsWith('/approve') ? 'approved' : 'rejected'
  const body = await readJsonBody(request).catch(() => ({}))
  const note = cleanText(body.note, 300)
  const res = await env.DB.prepare(
    'UPDATE uploads SET status = ?, reviewed_at = ?, reviewer_note = ? WHERE id = ?',
  ).bind(decision, nowMs(), note, id).run()
  if (!res.meta || Number(res.meta.changes || 0) === 0) return fail(404, 'not_found', '上传记录不存在')
  return json({ ok: true, id, status: decision })
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    const url = new URL(request.url)
    const path = url.pathname.replace(/\/+$/, '') || '/'
    try {
      if (path === '/api/health' && request.method === 'GET') {
        return json({ ok: true, service: 'uziliao-cloudflare', modelConfigured: false, voiceprintConfigured: false, time: nowMs() })
      }
      if (path === '/api/auth/register' && request.method === 'POST') return await handleRegister(request, env)
      if (path === '/api/auth/login' && request.method === 'POST') return await handleLogin(request, env)
      if (path === '/api/auth/me' && request.method === 'GET') {
        const user = await authenticate(request, env)
        if (!user) return fail(401, 'unauthorized', '登录已失效，请重新登录')
        return json({ user: { id: user.id, username: user.email, email: user.email, nickname: user.nickname } })
      }
      if (path === '/api/auth/logout' && request.method === 'POST') {
        const user = await authenticate(request, env)
        if (user) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(user.tokenHash).run()
        return json({ ok: true })
      }
      if (path === '/api/crash/report' && request.method === 'POST') return await handleCrashReport(request, env)

      if (path === '/api/sync/push' && request.method === 'POST') {
        const user = await authenticate(request, env)
        if (!user) return fail(401, 'unauthorized', '请先登录云账号')
        return await handleSyncPush(request, env, user)
      }
      if (path === '/api/sync/pull' && request.method === 'GET') {
        const user = await authenticate(request, env)
        if (!user) return fail(401, 'unauthorized', '请先登录云账号')
        return await handleSyncPull(request, env, user)
      }

      if (path === '/api/uploads' && request.method === 'POST') {
        const user = await authenticate(request, env)
        if (!user) return fail(401, 'unauthorized', '请先登录云账号')
        return await handleCreateUpload(request, env, user)
      }
      if (path === '/api/uploads/mine' && request.method === 'GET') {
        const user = await authenticate(request, env)
        if (!user) return fail(401, 'unauthorized', '请先登录云账号')
        return await handleMyUploads(request, env, user)
      }
      if (path === '/api/admin/uploads' && request.method === 'GET') return await handleAdminUploads(request, env)
      const reviewMatch = /^\/api\/admin\/uploads\/([^/]+)\/(approve|reject)$/.exec(path)
      if (reviewMatch && request.method === 'POST') return await handleReviewUpload(request, env, decodeURIComponent(reviewMatch[1]))

      return fail(404, 'not_found', '接口不存在')
    } catch (err) {
      const message = String(err?.message || err)
      if (message === 'BODY_TOO_LARGE') return fail(413, 'too_large', '请求内容过大')
      if (message === 'INVALID_JSON') return fail(400, 'invalid_json', '请求格式不正确')
      console.error('worker error', message)
      return fail(500, 'server_error', '服务器开小差了，请稍后重试')
    }
  },
}