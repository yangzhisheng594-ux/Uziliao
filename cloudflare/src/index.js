/**
 * U资料 免费云端后端（Cloudflare Workers + D1）
 * 只做四件事：可选邮箱账号、账号级云同步、崩溃上报转企业微信群机器人、上传内容先审后发。
 * 不强制登录：所有接口都需要用户主动调用，App 本地功能不依赖本服务。
 */

import { connect } from 'cloudflare:sockets'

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
  return { id: row.id, username: row.email, email: row.email, nickname: row.nickname || '', emailVerified: Boolean(row.email_verified) }
}

function bytesToBase64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(binary)
}

function utf8Base64(text) {
  return bytesToBase64(new TextEncoder().encode(String(text)))
}

async function smtpSession(env, action) {
  const host = env.SMTP_HOST || 'smtp.qq.com'
  const port = Number(env.SMTP_PORT || 465)
  const socket = connect({ hostname: host, port }, { secureTransport: 'on' })
  const writer = socket.writable.getWriter()
  const reader = socket.readable.getReader()
  const encoder = new TextEncoder()
  const decoder = new TextDecoder()
  let buf = ''
  async function readLine() {
    const deadline = Date.now() + 15_000
    while (true) {
      const idx = buf.indexOf('\r\n')
      if (idx >= 0) {
        const line = buf.slice(0, idx)
        buf = buf.slice(idx + 2)
        return line
      }
      if (Date.now() > deadline) throw new Error('smtp_timeout')
      const { value, done } = await reader.read()
      if (done) throw new Error('smtp_closed')
      buf += decoder.decode(value, { stream: true })
    }
  }
  async function readReply() {
    let line = await readLine()
    const code = Number(line.slice(0, 3))
    let raw = line
    while (line.length > 3 && line[3] === '-') {
      line = await readLine()
      raw += '\n' + line
    }
    return { code, raw }
  }
  async function cmd(line) {
    await writer.write(encoder.encode(line + '\r\n'))
    return await readReply()
  }
  try {
    const greeting = await readReply()
    if (greeting.code !== 220) throw new Error('smtp_greeting_failed')
    const ehlo = await cmd('EHLO uziliao-api')
    if (ehlo.code !== 250) throw new Error('smtp_ehlo_failed')
    if (action === 'probe') return { ok: true, greeting: greeting.raw }
    const user = env.SMTP_USER || ''
    const pass = env.SMTP_PASS || ''
    if (!user || !pass) throw new Error('smtp_not_configured')
    let r = await cmd('AUTH LOGIN')
    if (r.code !== 334) throw new Error('smtp_auth_unavailable')
    r = await cmd(btoa(user))
    if (r.code !== 334) throw new Error('smtp_auth_failed')
    r = await cmd(btoa(pass))
    if (r.code !== 235) throw new Error(`smtp_auth_failed_${r.code}`)
    const from = env.SMTP_FROM || user
    r = await cmd(`MAIL FROM:<${from}>`)
    if (r.code !== 250) throw new Error('smtp_mail_from_failed')
    r = await cmd(`RCPT TO:<${action.to}>`)
    if (r.code !== 250 && r.code !== 251) throw new Error('smtp_rcpt_failed')
    r = await cmd('DATA')
    if (r.code !== 354) throw new Error('smtp_data_failed')
    const subjectB64 = utf8Base64(action.subject || 'U资料')
    const bodyB64 = utf8Base64(action.text || '').replace(/.{76}/g, '$&\r\n')
    const message = [
      `From: "U资料" <${from}>`,
      `To: <${action.to}>`,
      `Subject: =?UTF-8?B?${subjectB64}?=`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=UTF-8',
      'Content-Transfer-Encoding: base64',
      '',
      bodyB64,
    ].join('\r\n')
    await writer.write(encoder.encode(message + '\r\n.\r\n'))
    r = await readReply()
    if (r.code !== 250) throw new Error('smtp_send_failed')
    try { await cmd('QUIT') } catch { /* 关闭前忽略 */ }
    return { ok: true }
  } finally {
    try { writer.releaseLock() } catch { /* 忽略 */ }
    try { reader.releaseLock() } catch { /* 忽略 */ }
    try { await socket.close() } catch { /* 忽略 */ }
  }
}

async function sendMail(env, input) {
  return smtpSession(env, input)
}

function randomEmailCode() {
  // 6 位数字验证码用 CSPRNG 生成，避免 Math.random 可预测
  const buf = new Uint32Array(1)
  const range = 900000
  const limit = Math.floor(0x100000000 / range) * range
  do { crypto.getRandomValues(buf) } while (buf[0] >= limit)
  return String(100000 + (buf[0] % range))
}

async function issueEmailCode(env, email, purpose) {
  const code = randomEmailCode()
  const codeHash = await sha256Hex(code)
  await env.DB.prepare(
    `INSERT INTO email_codes (email, purpose, code_hash, expires_at, attempts, created_at)
     VALUES (?, ?, ?, ?, 0, ?)
     ON CONFLICT(email, purpose) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, created_at = excluded.created_at`,
  ).bind(email, purpose, codeHash, nowMs() + 10 * 60_000, nowMs()).run()
  return code
}

async function verifyEmailCode(env, email, purpose, code) {
  const row = await env.DB.prepare(
    'SELECT code_hash, expires_at, attempts FROM email_codes WHERE email = ? AND purpose = ? LIMIT 1',
  ).bind(email, purpose).first()
  if (!row) return false
  if (Number(row.expires_at) < nowMs() || Number(row.attempts) >= 6) return false
  const hash = await sha256Hex(String(code || '').trim())
  if (!timingSafeEqual(hash, row.code_hash)) {
    await env.DB.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE email = ? AND purpose = ?').bind(email, purpose).run()
    return false
  }
  await env.DB.prepare('DELETE FROM email_codes WHERE email = ? AND purpose = ?').bind(email, purpose).run()
  return true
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

async function checkRateLimit(env, request, bucket, limit, windowMs) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown'
  const key = `${bucket}:${ip}`
  const now = nowMs()
  const row = await env.DB.prepare('SELECT count, reset_at FROM auth_rate WHERE key = ?').bind(key).first()
  if (row && Number(row.reset_at) > now) {
    if (Number(row.count) >= limit) return false
    await env.DB.prepare('UPDATE auth_rate SET count = count + 1 WHERE key = ?').bind(key).run()
    return true
  }
  await env.DB.prepare(
    `INSERT INTO auth_rate (key, count, reset_at) VALUES (?, 1, ?)
     ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at`,
  ).bind(key, now + windowMs).run()
  return true
}

async function issueRecoveryCode(env, userId) {
  const raw = randomHex(8).toUpperCase().match(/.{4}/g).join('-')
  const codeHash = await sha256Hex(raw.replace(/-/g, ''))
  await env.DB.prepare(
    `INSERT INTO recovery_codes (user_id, code_hash, used_at) VALUES (?, ?, NULL)
     ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, used_at = NULL`,
  ).bind(userId, codeHash).run()
  return raw
}

async function authenticate(request, env) {
  const header = request.headers.get('Authorization') || ''
  const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim() || ''
  if (!token) return null
  const tokenHash = await sha256Hex(token)
  const now = nowMs()
  const row = await env.DB.prepare(
    `SELECT u.id, u.email, u.nickname, u.email_verified, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? LIMIT 1`,
  ).bind(tokenHash).first()
  if (!row) return null
  if (Number(row.expires_at) <= now) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run()
    return null
  }
  return { id: row.id, email: row.email, nickname: row.nickname || '', emailVerified: Boolean(row.email_verified), tokenHash }
}

async function getOrInitCursor(env, userId) {
  await env.DB.prepare('INSERT OR IGNORE INTO user_sync_state (user_id, last_cursor) VALUES (?, ?)')
    .bind(userId, nowMs()).run()
  const row = await env.DB.prepare('SELECT last_cursor FROM user_sync_state WHERE user_id = ?').bind(userId).first()
  return Number(row?.last_cursor || 0)
}

async function handleRegister(request, env) {
  if (!(await checkRateLimit(env, request, 'register', 10, 3600_000))) return fail(429, 'rate_limited', '操作太频繁，请稍后再试')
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
  const recoveryCode = await issueRecoveryCode(env, id)
  return json({ token, recoveryCode, user: publicUser({ id, email, nickname, email_verified: 0 }) })
}

async function handleSendCode(request, env) {
  if (!(await checkRateLimit(env, request, 'sendcode', 12, 15 * 60_000))) return fail(429, 'rate_limited', '验证码发送太频繁，请稍后再试')
  const body = await readJsonBody(request)
  const email = cleanText(body.email, 160).trim().toLowerCase()
  const purpose = cleanText(body.purpose || 'verify', 20)
  if (!isEmail(email) || email.endsWith('.example.com') || email.endsWith('@example.com')) return fail(400, 'invalid_email', '请输入正确的邮箱地址')
  if (purpose !== 'verify' && purpose !== 'reset') return fail(400, 'invalid_purpose', '验证码用途不正确')
  const now = nowMs()
  const emailKey = `mail:${purpose}:${email}`
  const rateRow = await env.DB.prepare('SELECT count, reset_at FROM auth_rate WHERE key = ?').bind(emailKey).first()
  if (rateRow && Number(rateRow.reset_at) > now && Number(rateRow.count) >= 5) return fail(429, 'rate_limited', '这个邮箱收验证码太频繁，请稍后再试')
  if (rateRow && Number(rateRow.reset_at) > now) {
    await env.DB.prepare('UPDATE auth_rate SET count = count + 1 WHERE key = ?').bind(emailKey).run()
  } else {
    await env.DB.prepare('INSERT INTO auth_rate (key, count, reset_at) VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = 1, reset_at = excluded.reset_at')
      .bind(emailKey, now + 15 * 60_000).run()
  }
  let user
  if (purpose === 'verify') {
    user = await authenticate(request, env)
    if (!user || user.email.toLowerCase() !== email) return fail(401, 'unauthorized', '请先登录云账号再验证邮箱')
    if (user.emailVerified) return json({ ok: true, alreadyVerified: true })
  } else {
    user = await env.DB.prepare('SELECT id FROM users WHERE email = ? LIMIT 1').bind(email).first()
    // 找回密码不暴露邮箱是否注册：未注册也返回 ok，但不会真的发信
    if (!user) return json({ ok: true })
  }
  const code = await issueEmailCode(env, email, purpose)
  const subject = purpose === 'verify' ? '【U资料】邮箱验证码' : '【U资料】重置密码验证码'
  const text = purpose === 'verify'
    ? `你正在验证 U资料 云账号邮箱。\n\n验证码：${code}\n\n10 分钟内有效，只可使用一次。如果不是你本人操作，忽略这封邮件即可。`
    : `你正在重置 U资料 云账号密码。\n\n验证码：${code}\n\n10 分钟内有效，只可使用一次。如果不是你本人操作，请尽快修改密码并忽略这封邮件。`
  try {
    await sendMail(env, { to: email, subject, text })
  } catch (err) {
    const msg = String(err?.message || err)
    if (msg === 'smtp_not_configured') return fail(503, 'mail_not_configured', '邮件服务尚未配置，请先使用恢复码重置')
    console.error('send mail failed', msg)
    return fail(502, 'mail_failed', '验证码邮件发送失败，请稍后再试或使用恢复码')
  }
  return json({ ok: true })
}

async function handleVerifyEmail(request, env) {
  if (!(await checkRateLimit(env, request, 'verifyemail', 30, 15 * 60_000))) return fail(429, 'rate_limited', '验证太频繁，请稍后再试')
  const body = await readJsonBody(request)
  const email = cleanText(body.email, 160).trim().toLowerCase()
  const code = cleanText(body.code, 12).trim()
  if (!isEmail(email) || !/^\d{6}$/.test(code)) return fail(400, 'invalid_input', '请输入 6 位邮箱验证码')
  const user = await env.DB.prepare('SELECT id FROM users WHERE email = ? LIMIT 1').bind(email).first()
  if (!user) return fail(400, 'invalid_code', '验证码不正确或已过期')
  const ok = await verifyEmailCode(env, email, 'verify', code)
  if (!ok) return fail(400, 'invalid_code', '验证码不正确或已过期')
  await env.DB.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').bind(user.id).run()
  return json({ ok: true, emailVerified: true })
}

async function handleLogin(request, env) {
  if (!(await checkRateLimit(env, request, 'login', 30, 15 * 60_000))) return fail(429, 'rate_limited', '登录尝试太频繁，请稍后再试')
  const body = await readJsonBody(request)
  const email = cleanText(body.email ?? body.username, 160).trim().toLowerCase()
  const password = String(body.password ?? '')
  if (!email || !password) return fail(400, 'invalid_input', '请输入邮箱和密码')
  const user = await env.DB.prepare('SELECT id, email, password_hash, nickname, email_verified FROM users WHERE email = ? LIMIT 1')
    .bind(email).first()
  const generic = fail(401, 'invalid_credentials', '邮箱或密码不正确')
  if (!user) return generic
  const ok = await verifyPassword(password, user.password_hash)
  if (!ok) return generic
  const token = await createSession(env, user.id)
  return json({ token, user: publicUser(user) })
}

async function handleResetPassword(request, env) {
  if (!(await checkRateLimit(env, request, 'reset', 10, 15 * 60_000))) return fail(429, 'rate_limited', '操作太频繁，请稍后再试')
  const body = await readJsonBody(request)
  const email = cleanText(body.email, 160).trim().toLowerCase()
  const recoveryCode = cleanText(body.recoveryCode, 40).trim().toUpperCase().replace(/[^A-F0-9]/g, '')
  const emailCode = cleanText(body.code, 12).trim()
  const newPassword = String(body.newPassword ?? '')
  if (newPassword.length < 6) return fail(400, 'weak_password', '新密码至少 6 位')
  if (newPassword.length > 72) return fail(400, 'invalid_password', '新密码不能超过 72 位')
  if (!isEmail(email)) return fail(400, 'invalid_input', '请输入正确的邮箱地址')
  const user = await env.DB.prepare('SELECT id FROM users WHERE email = ? LIMIT 1').bind(email).first()
  if (!user) return fail(400, 'invalid_recovery', '邮箱或验证方式不正确')
  if (emailCode) {
    if (!/^\d{6}$/.test(emailCode)) return fail(400, 'invalid_code', '请输入 6 位邮箱验证码')
    const okCode = await verifyEmailCode(env, email, 'reset', emailCode)
    if (!okCode) return fail(400, 'invalid_code', '验证码不正确或已过期')
  } else {
    if (recoveryCode.length !== 16) return fail(400, 'invalid_recovery', '邮箱或恢复码不正确')
    const generic = fail(400, 'invalid_recovery', '邮箱或恢复码不正确')
    const rec = await env.DB.prepare('SELECT code_hash, used_at FROM recovery_codes WHERE user_id = ?').bind(user.id).first()
    if (!rec || rec.used_at) return generic
    const hash = await sha256Hex(recoveryCode)
    if (!timingSafeEqual(hash, rec.code_hash)) return generic
  }
  const passwordHash = await hashPassword(newPassword)
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(passwordHash, user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
  ])
  const nextRecovery = await issueRecoveryCode(env, user.id)
  return json({ ok: true, recoveryCode: nextRecovery })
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
  if (!(await checkRateLimit(env, request, 'crash', 20, 10 * 60_000))) return fail(429, 'rate_limited', '崩溃日志上报太频繁，请稍后再试')
  let body
  try { body = await readJsonBody(request, 80 * 1024) } catch (err) {
    if (String(err?.message) === 'BODY_TOO_LARGE') return fail(413, 'too_large', '日志过大，已忽略')
    return fail(400, 'invalid_json', '日志格式不正确')
  }
  // 用服务端接收时间，避免客户端伪造 ts 绕过 10 分钟去重与全局推送上限
  const createdAt = nowMs()
  const entry = {
    appVersion: cleanText(body.appVersion ?? body.version, 40),
    platform: cleanText(body.platform, 120),
    message: cleanText(body.message, 500),
    stack: cleanText(body.stack, 1800),
    detail: cleanText(typeof body.detail === 'string' ? body.detail : JSON.stringify(body.events ?? body.detail ?? ''), 1800),
    createdAt,
  }
  if (!entry.message && !entry.stack && !entry.detail) return fail(400, 'empty_report', '没有可上报的日志')
  const recent = await env.DB.prepare(
    'SELECT id FROM crashes WHERE message = ? AND created_at > ? LIMIT 1',
  ).bind(entry.message, nowMs() - 10 * 60_000).first()
  if (recent) return json({ ok: true, notified: false, duplicate: true })
  try {
    await env.DB.prepare(
      'INSERT INTO crashes (created_at, app_version, platform, message, stack, detail) VALUES (?, ?, ?, ?, ?, ?)',
    ).bind(entry.createdAt, entry.appVersion, entry.platform, entry.message, entry.stack, entry.detail).run()
  } catch { /* 存库失败不阻塞报警 */ }
  // 全局限流：10 分钟内最多往企业微信群推 30 条，防止被刷屏；超出只落库不推送
  const recentAlert = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM crashes WHERE created_at > ?',
  ).bind(nowMs() - 10 * 60_000).first().catch(() => null)
  const alertSuppressed = Number(recentAlert?.n || 0) >= 30
  const notified = alertSuppressed ? false : await notifyCrashWebhook(env, entry)
  return json({ ok: true, notified, ...(alertSuppressed ? { suppressed: true } : {}) })
}

const UPLOAD_META_SELECT = `CASE WHEN json_valid(payload) THEN COALESCE(json_extract(payload,'$.fileName'),'') ELSE '' END AS fileName,
            CASE WHEN json_valid(payload) THEN COALESCE(json_extract(payload,'$.mime'),'application/octet-stream') ELSE 'application/octet-stream' END AS mime,
            CASE WHEN json_valid(payload) THEN COALESCE(json_extract(payload,'$.size'),0) ELSE length(payload) END AS size,
            CASE WHEN json_valid(payload) THEN COALESCE(json_extract(payload,'$.note'),'') ELSE '' END AS note`

function parseUploadPayload(text) {
  try {
    const data = JSON.parse(text || '{}')
    if (data && typeof data === 'object') return data
  } catch { /* 旧格式 */ }
  return { dataBase64: bytesToBase64(new TextEncoder().encode(String(text || ''))), fileName: 'upload.txt', mime: 'text/plain', size: String(text || '').length, note: '' }
}

async function handleCreateUpload(request, env, user) {
  const body = await readJsonBody(request, 2 * 1024 * 1024)
  const title = cleanText(body.title, 120).trim()
  const kind = cleanText(body.kind || 'material', 30) || 'material'
  const note = cleanText(body.note, 300).trim()
  const fileName = cleanText(body.fileName, 160).trim()
  const mime = cleanText(body.mime || 'application/octet-stream', 100).trim() || 'application/octet-stream'
  const dataBase64 = typeof body.dataBase64 === 'string' ? body.dataBase64 : ''
  let payloadText = ''
  if (dataBase64) {
    if (!/^[A-Za-z0-9+/=\r\n]+$/.test(dataBase64)) return fail(400, 'invalid_file', '文件内容格式不正确')
    const compact = dataBase64.replace(/\s+/g, '')
    const size = Math.floor(compact.length * 3 / 4)
    if (size > 550 * 1024) return fail(413, 'too_large', '轻量上传单个文件不能超过 550KB；大文件后续接对象存储')
    payloadText = JSON.stringify({ fileName: fileName || '资料文件', mime, size, note, dataBase64: compact })
  } else {
    const rawPayload = typeof body.payload === 'string' ? body.payload : JSON.stringify(body.payload ?? body.content ?? '')
    payloadText = rawPayload
  }
  if (!title) return fail(400, 'invalid_title', '请填写标题')
  if (payloadText.length > 800000) return fail(413, 'too_large', '上传内容过大')
  const id = crypto.randomUUID()
  const createdAt = nowMs()
  await env.DB.prepare(
    'INSERT INTO uploads (id, user_id, kind, title, payload, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(id, user.id, kind, title, payloadText, 'pending', createdAt).run()
  return json({ upload: { id, kind, title, status: 'pending', createdAt } })
}

async function handleMyUploads(request, env, user) {
  const rows = await env.DB.prepare(
    `SELECT id, kind, title, status, created_at AS createdAt, reviewed_at AS reviewedAt, reviewer_note AS reviewerNote, ${UPLOAD_META_SELECT}
       FROM uploads WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`,
  ).bind(user.id).all()
  return json({ uploads: rows.results || [] })
}

async function handlePublicUploads(request, env) {
  const rows = await env.DB.prepare(
    `SELECT id, kind, title, created_at AS createdAt, reviewed_at AS reviewedAt, ${UPLOAD_META_SELECT}
       FROM uploads WHERE status = 'approved' ORDER BY reviewed_at DESC LIMIT 100`,
  ).all()
  return json({ uploads: rows.results || [] })
}

async function handlePublicUploadDownload(request, env, id) {
  const row = await env.DB.prepare("SELECT id, title, payload FROM uploads WHERE id = ? AND status = 'approved' LIMIT 1").bind(id).first()
  if (!row) return fail(404, 'not_found', '资料不存在或尚未通过审核')
  const data = parseUploadPayload(row.payload)
  return json({ upload: { id: row.id, title: row.title, fileName: data.fileName || '资料文件', mime: data.mime || 'application/octet-stream', size: data.size || 0, dataBase64: data.dataBase64 || '' } })
}

async function handleAdminUploadDownload(request, env, id) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  const row = await env.DB.prepare('SELECT id, title, payload FROM uploads WHERE id = ? LIMIT 1').bind(id).first()
  if (!row) return fail(404, 'not_found', '上传记录不存在')
  const data = parseUploadPayload(row.payload)
  return json({ upload: { id: row.id, title: row.title, fileName: data.fileName || '资料文件', mime: data.mime || 'application/octet-stream', size: data.size || 0, dataBase64: data.dataBase64 || '' } })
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
            reviewer_note AS reviewerNote,
            CASE WHEN json_valid(payload) THEN
              TRIM(COALESCE(json_extract(payload,'$.note'),'') || ' ' ||
              CASE WHEN json_extract(payload,'$.fileName') IS NOT NULL THEN '[文件] ' || json_extract(payload,'$.fileName') || ' (' || COALESCE(json_extract(payload,'$.size'),0) || ' 字节)' ELSE '' END)
            ELSE substr(payload, 1, 2000) END AS preview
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

async function handleDeleteAccount(request, env, user) {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sync_items WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM user_sync_state WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM email_codes WHERE email = ?').bind(String(user.email || '').toLowerCase()),
    env.DB.prepare('DELETE FROM uploads WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ])
  return json({ ok: true })
}

async function handleAdminCrashes(request, env) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  const rows = await env.DB.prepare(
    'SELECT id, created_at AS createdAt, app_version AS appVersion, platform, message, stack, detail FROM crashes ORDER BY id DESC LIMIT 100',
  ).all()
  return json({ crashes: rows.results || [] })
}

async function buildExportData(env) {
  const [users, sync, uploads, crashes] = await Promise.all([
    env.DB.prepare('SELECT id, email, nickname, email_verified, created_at FROM users ORDER BY created_at').all(),
    env.DB.prepare('SELECT user_id, coll, id, data, updated_at, deleted FROM sync_items ORDER BY user_id, coll, id').all(),
    env.DB.prepare('SELECT id, user_id, kind, title, payload, status, created_at, reviewed_at, reviewer_note FROM uploads ORDER BY created_at').all(),
    env.DB.prepare('SELECT id, created_at, app_version, platform, message, stack, detail FROM crashes ORDER BY id DESC LIMIT 5000').all(),
  ])
  return {
    exportedAt: nowMs(),
    counts: {
      users: (users.results || []).length,
      syncItems: (sync.results || []).length,
      uploads: (uploads.results || []).length,
      crashes: (crashes.results || []).length,
    },
    users: users.results || [],
    syncItems: sync.results || [],
    uploads: uploads.results || [],
    crashes: crashes.results || [],
  }
}

async function handleAdminExport(request, env) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  return json(await buildExportData(env))
}

async function backupToGithub(env) {
  const token = env.BACKUP_GITHUB_TOKEN
  const repo = env.BACKUP_GITHUB_REPO || 'yangzhisheng594-ux/Uziliao-backup'
  if (!token) throw new Error('backup_not_configured')
  const data = await buildExportData(env)
  const beijingNow = new Date(Date.now() + 8 * 3600_000)
  const day = beijingNow.toISOString().slice(0, 10)
  const time = beijingNow.toISOString().slice(11, 19).replace(/:/g, '')
  const path = `backups/uziliao-${day}.json`
  const content = JSON.stringify(data, null, 2)
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'User-Agent': 'uziliao-backup-worker',
    'X-GitHub-Api-Version': '2022-11-28',
  }
  const apiBase = `https://api.github.com/repos/${repo}/contents/${path}`
  let sha = ''
  const existing = await fetch(apiBase, { headers })
  if (existing.status === 200) {
    const meta = await existing.json()
    sha = meta.sha || ''
  } else if (existing.status !== 404) {
    throw new Error(`backup_lookup_${existing.status}`)
  }
  const res = await fetch(apiBase, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: `backup: ${day} ${time} (${data.counts.users} users, ${data.counts.syncItems} sync items)`,
      content: bytesToBase64(new TextEncoder().encode(content)),
      ...(sha ? { sha } : {}),
    }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`backup_put_${res.status}_${text.slice(0, 120)}`)
  }
  const body = await res.json().catch(() => ({}))
  return { ok: true, repo, path, bytes: content.length, commit: body.commit?.sha || '' }
}

async function handleAdminBackup(request, env) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  try {
    return json(await backupToGithub(env))
  } catch (err) {
    const msg = String(err?.message || err)
    return fail(500, 'backup_failed', msg === 'backup_not_configured' ? 'GitHub 备份令牌未配置' : `备份失败：${msg}`)
  }
}

async function handleAdminSmtpProbe(request, env) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  try {
    return json(await smtpSession(env, 'probe'))
  } catch (err) {
    return fail(502, 'smtp_probe_failed', String(err?.message || err))
  }
}

async function handleAdminMailTest(request, env) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  const body = await readJsonBody(request).catch(() => ({}))
  const to = cleanText(body.to || env.SMTP_USER || '', 160).trim()
  if (!isEmail(to)) return fail(400, 'invalid_email', '测试收件邮箱不正确')
  try {
    await sendMail(env, { to, subject: '【U资料】云端发信测试', text: '这是一封来自 U资料 云服务的测试邮件，收到说明 QQ 邮箱 SMTP 配置可用。' })
    return json({ ok: true, to })
  } catch (err) {
    return fail(502, 'mail_test_failed', String(err?.message || err))
  }
}

function adminPageHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>U资料审核后台</title>
<style>body{font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif;margin:0;background:#f5f7fa;color:#18212f}header{background:#1a3a5c;color:#fff;padding:16px 20px}h1{font-size:18px;margin:0}main{max-width:960px;margin:20px auto;padding:0 14px}.bar{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:16px}input,button{font:inherit;padding:8px 12px;border-radius:8px;border:1px solid #cfd8e3}button{cursor:pointer;background:#2563eb;color:#fff;border-color:#2563eb}button.ghost{background:#fff;color:#18212f;border-color:#cfd8e3}button.red{background:#dc2626;border-color:#dc2626}.card{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:14px;margin-bottom:12px}.muted{color:#64748b;font-size:13px}pre{white-space:pre-wrap;word-break:break-word;background:#f8fafc;padding:8px;border-radius:6px;font-size:12px}.row{display:flex;gap:8px;flex-wrap:wrap;margin-top:8px}h2{font-size:16px;margin:20px 0 10px}</style></head><body>
<header><h1>U资料 · 审核与运维后台（管理员）</h1></header><main>
<div class="bar"><input id="key" type="password" placeholder="管理员密钥（X-Admin-Key）" style="min-width:280px"><button onclick="load()">加载</button><button class="ghost" onclick="exportData()">导出 D1 JSON</button><button class="ghost" onclick="backupNow()">立即备份到 GitHub</button></div>
<div id="msg" class="muted"></div>
<h2>待审核上传</h2><div id="uploads">未加载</div>
<h2>最近崩溃报警</h2><div id="crashes">未加载</div>
</main><script>
const $=s=>document.querySelector(s); const key=()=>$('#key').value.trim();
function esc(s){return String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
async function load(){const k=key();if(!k){$('#msg').textContent='先填管理员密钥';return}$('#msg').textContent='加载中…';try{const [u,c]=await Promise.all([fetch('/api/admin/uploads?status=pending',{headers:{'X-Admin-Key':k}}).then(r=>r.json()),fetch('/api/admin/crashes',{headers:{'X-Admin-Key':k}}).then(r=>r.json())]);if(u.error){$('#msg').textContent='加载失败：'+u.error.message;return}$('#msg').textContent='已加载';$('#uploads').innerHTML=(u.uploads||[]).length?(u.uploads||[]).map(item=>'<div class="card"><b>'+esc(item.title)+'</b> <span class="muted">'+esc(item.kind)+' · '+esc(item.userId)+' · '+new Date(item.createdAt).toLocaleString()+'</span><pre>'+esc(item.preview||'')+'</pre><div class="row"><button onclick="review(\\''+item.id+'\\',\\'approve\\')">通过</button><button class="red" onclick="review(\\''+item.id+'\\',\\'reject\\')">驳回</button><button class="ghost" onclick="downloadUpload(\\''+item.id+'\\')">下载查看</button></div></div>').join(''):'<div class="card muted">暂无待审核内容</div>';$('#crashes').innerHTML=(c.crashes||[]).length?(c.crashes||[]).map(x=>'<div class="card"><b>'+esc(x.message)+'</b><div class="muted">v'+esc(x.appVersion)+' · '+esc(x.platform)+' · '+new Date(x.createdAt).toLocaleString()+'</div><pre>'+esc(x.stack||x.detail||'')+'</pre></div>').join(''):'<div class="card muted">暂无崩溃记录</div>'}catch(e){$('#msg').textContent='请求失败：'+e.message}}
async function review(id,action){const note=prompt(action==='approve'?'通过备注（可不填）':'驳回原因','')||'';const r=await fetch('/api/admin/uploads/'+encodeURIComponent(id)+'/'+action,{method:'POST',headers:{'X-Admin-Key':key(),'Content-Type':'application/json'},body:JSON.stringify({note})});const d=await r.json();if(d.error){alert(d.error.message);return}load()}
async function downloadUpload(id){const r=await fetch('/api/admin/uploads/'+encodeURIComponent(id)+'/download',{headers:{'X-Admin-Key':key()}});const d=await r.json();if(d.error){alert(d.error.message);return}const b=atob(d.upload.dataBase64||'');const u=new Uint8Array(b.length);for(let i=0;i<b.length;i++)u[i]=b.charCodeAt(i);const blob=new Blob([u],{type:d.upload.mime||'application/octet-stream'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=d.upload.fileName||d.upload.title||'download';a.click()}
async function backupNow(){const k=key();if(!k){alert('先填管理员密钥');return}$('#msg').textContent='备份中…';const r=await fetch('/api/admin/backup',{method:'POST',headers:{'X-Admin-Key':k}});const d=await r.json();$('#msg').textContent=d.error?('备份失败：'+d.error.message):('已备份到 '+d.repo+'：'+d.path+' ('+d.bytes+' 字节)')}
async function exportData(){const k=key();if(!k){alert('先填管理员密钥');return}const r=await fetch('/api/admin/export',{headers:{'X-Admin-Key':k}});const d=await r.json();if(d.error){alert(d.error.message);return}const blob=new Blob([JSON.stringify(d,null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='uziliao-d1-backup-'+new Date().toISOString().slice(0,10)+'.json';a.click()}
</script></body></html>`
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS })
    const url = new URL(request.url)
    const path = url.pathname.replace(/\/+$/, '') || '/'
    try {
      if (path === '/admin' && request.method === 'GET') {
        return new Response(adminPageHtml(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      }
      if (path === '/api/health' && request.method === 'GET') {
        return json({ ok: true, service: 'uziliao-cloudflare', modelConfigured: false, voiceprintConfigured: false, time: nowMs() })
      }
      if (path === '/api/auth/register' && request.method === 'POST') return await handleRegister(request, env)
      if (path === '/api/auth/login' && request.method === 'POST') return await handleLogin(request, env)
      if (path === '/api/auth/reset-password' && request.method === 'POST') return await handleResetPassword(request, env)
      if (path === '/api/auth/send-code' && request.method === 'POST') return await handleSendCode(request, env)
      if (path === '/api/auth/verify-email' && request.method === 'POST') return await handleVerifyEmail(request, env)
      if (path === '/api/auth/me' && request.method === 'GET') {
        const user = await authenticate(request, env)
        if (!user) return fail(401, 'unauthorized', '登录已失效，请重新登录')
        return json({ user: { id: user.id, username: user.email, email: user.email, nickname: user.nickname, emailVerified: user.emailVerified } })
      }
      if (path === '/api/auth/logout' && request.method === 'POST') {
        const user = await authenticate(request, env)
        if (user) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(user.tokenHash).run()
        return json({ ok: true })
      }
      if (path === '/api/auth/logout-all' && request.method === 'POST') {
        const user = await authenticate(request, env)
        if (user) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run()
        return json({ ok: true })
      }
      if (path === '/api/account' && request.method === 'DELETE') {
        const user = await authenticate(request, env)
        if (!user) return fail(401, 'unauthorized', '登录已失效，请重新登录')
        return await handleDeleteAccount(request, env, user)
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
      if (path === '/api/uploads/public' && request.method === 'GET') return await handlePublicUploads(request, env)
      const publicUploadMatch = /^\/api\/uploads\/public\/([^/]+)$/.exec(path)
      if (publicUploadMatch && request.method === 'GET') return await handlePublicUploadDownload(request, env, decodeURIComponent(publicUploadMatch[1]))
      if (path === '/api/admin/uploads' && request.method === 'GET') return await handleAdminUploads(request, env)
      if (path === '/api/admin/crashes' && request.method === 'GET') return await handleAdminCrashes(request, env)
      if (path === '/api/admin/export' && request.method === 'GET') return await handleAdminExport(request, env)
      if (path === '/api/admin/backup' && request.method === 'POST') return await handleAdminBackup(request, env)
      if (path === '/api/admin/smtp-probe' && request.method === 'GET') return await handleAdminSmtpProbe(request, env)
      if (path === '/api/admin/mail-test' && request.method === 'POST') return await handleAdminMailTest(request, env)
      const adminUploadDownloadMatch = /^\/api\/admin\/uploads\/([^/]+)\/download$/.exec(path)
      if (adminUploadDownloadMatch && request.method === 'GET') return await handleAdminUploadDownload(request, env, decodeURIComponent(adminUploadDownloadMatch[1]))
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
  async scheduled(event, env, ctx) {
    ctx.waitUntil(backupToGithub(env).catch(err => console.error('scheduled backup failed', String(err?.message || err))))
  },
}