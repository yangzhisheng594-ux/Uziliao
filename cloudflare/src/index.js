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

/* ------------------------- 小U 运营埋点 ------------------------- */

const OPS_EVENTS = new Set(['first_open', 'launch', 'feature'])

/** 按北京时间切天；日期在服务端算，客户端改系统时间不影响统计口径。 */
function opsDay(ms) {
  return new Date(ms + 8 * 3600_000).toISOString().slice(0, 10)
}

async function handleOpsEvent(request, env) {
  if (!(await checkRateLimit(env, request, 'ops_event', 40, 10 * 60_000))) {
    return fail(429, 'rate_limited', '上报太频繁')
  }
  let body
  try {
    body = await readJsonBody(request, 24 * 1024)
  } catch (err) {
    if (String(err?.message) === 'BODY_TOO_LARGE') return fail(413, 'too_large', '事件过多')
    return fail(400, 'invalid_json', '格式不正确')
  }
  const uid = cleanText(body.uid, 64).trim()
  if (uid.length < 8) return fail(400, 'bad_uid', '缺少设备标识')
  const ver = cleanText(body.ver, 40)
  const vc = Number(body.vc) || 0
  const now = nowMs()
  const day = opsDay(now)
  const rows = []
  for (const item of Array.isArray(body.events) ? body.events.slice(0, 50) : []) {
    const event = cleanText(item?.e, 24)
    if (!OPS_EVENTS.has(event)) continue
    rows.push([uid, event, ver, vc, cleanText(item?.x, 60), day, now])
  }
  if (!rows.length) return fail(400, 'empty_events', '没有合法事件')
  try {
    await env.DB.batch(rows.map(row => env.DB.prepare(
      'INSERT INTO app_events (uid, event, ver, vc, extra, day, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).bind(...row)))
  } catch {
    return fail(500, 'store_failed', '写入失败')
  }
  return json({ ok: true, accepted: rows.length })
}

/** 运营看板取数：日活、新设备、次日留存、版本分布、功能使用、崩溃数。 */
async function handleOpsStats(url, request, env) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  const wanted = Number(url.searchParams.get('days')) || 14
  const days = Math.min(Math.max(wanted, 1), 90)
  const since = opsDay(nowMs() - (days - 1) * 86400_000)
  const windowStart = nowMs() - days * 86400_000

  const [dailyRows, retentionRows, versionRows, featureRows, crashRow] = await Promise.all([
    env.DB.prepare(
      `SELECT day,
              COUNT(DISTINCT uid) AS dau,
              SUM(CASE WHEN event = 'launch' THEN 1 ELSE 0 END) AS launches,
              SUM(CASE WHEN event = 'first_open' THEN 1 ELSE 0 END) AS activations
         FROM app_events WHERE day >= ? GROUP BY day ORDER BY day`,
    ).bind(since).all(),
    // 新设备 = 该 UID 首次出现的那天；次日留存 = 这批设备第二天还有事件的量
    env.DB.prepare(
      `SELECT a.day AS day,
              COUNT(DISTINCT a.uid) AS newDevices,
              COUNT(DISTINCT b.uid) AS d1
         FROM (SELECT uid, MIN(day) AS day FROM app_events GROUP BY uid) a
         LEFT JOIN app_events b ON b.uid = a.uid AND b.day = date(a.day, '+1 day')
        WHERE a.day >= ? GROUP BY a.day ORDER BY a.day`,
    ).bind(since).all(),
    env.DB.prepare(
      `SELECT ver, COUNT(DISTINCT uid) AS devices FROM app_events
        WHERE day >= ? GROUP BY ver ORDER BY devices DESC`,
    ).bind(since).all(),
    env.DB.prepare(
      `SELECT extra AS name, COUNT(DISTINCT uid) AS users, COUNT(*) AS hits
         FROM app_events WHERE event = 'feature' AND day >= ? AND extra <> ''
        GROUP BY extra ORDER BY users DESC LIMIT 30`,
    ).bind(since).all(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM crashes WHERE created_at >= ?')
      .bind(windowStart).first().catch(() => null),
  ])

  const retention = (retentionRows.results || []).map(row => {
    const newDevices = Number(row.newDevices) || 0
    const d1 = Number(row.d1) || 0
    return {
      day: row.day,
      newDevices,
      d1,
      d1Rate: newDevices ? Math.round((d1 / newDevices) * 1000) / 10 : 0,
    }
  })

  const [totalRow, crashDailyRows, snapRows] = await Promise.all([
    env.DB.prepare('SELECT COUNT(DISTINCT uid) AS n FROM app_events').first(),
    env.DB.prepare(
      "SELECT date(created_at / 1000, 'unixepoch', '+8 hours') AS day, COUNT(*) AS n FROM crashes WHERE created_at >= ? GROUP BY day ORDER BY day",
    ).bind(windowStart).all(),
    env.DB.prepare('SELECT day, apk_downloads AS apk, total_downloads AS total, devices FROM ops_snapshots ORDER BY day DESC LIMIT 30')
      .all().catch(() => ({ results: [] })),
  ])

  return json({
    ok: true,
    range: { days, since },
    daily: dailyRows.results || [],
    retention,
    versions: versionRows.results || [],
    features: featureRows.results || [],
    crashes: Number(crashRow?.n || 0),
    dailyCrashes: crashDailyRows.results || [],
    totalDevices: Number(totalRow?.n || 0),
    snapshots: (snapRows.results || []).slice().reverse(),
  })
}

/** GitHub Release 下载量（APK 单独统计，插件包/说明文件不算安装）。 */
async function fetchGithubReleaseStats(env) {
  const repo = env.OPS_GITHUB_REPO || 'yangzhisheng594-ux/xiaou'
  const res = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=100`, {
    headers: { 'User-Agent': 'xiaou-ops-dashboard', Accept: 'application/vnd.github+json' },
    cf: { cacheTtl: 600, cacheEverything: true },
  })
  if (!res.ok) throw new Error(`GitHub 返回 ${res.status}`)
  const releases = await res.json()
  let apkDownloads = 0
  let totalDownloads = 0
  const perRelease = []
  for (const rel of Array.isArray(releases) ? releases : []) {
    let apk = 0
    for (const a of rel.assets || []) {
      const count = Number(a.download_count) || 0
      totalDownloads += count
      if (String(a.name || '').toLowerCase().endsWith('.apk')) apk += count
    }
    apkDownloads += apk
    perRelease.push({ tag: rel.tag_name, publishedAt: rel.published_at, apk })
  }
  return { repo, apkDownloads, totalDownloads, releases: perRelease }
}

async function handleOpsGithub(request, env) {
  const auth = await requireAdmin(request, env)
  if (auth.error) return auth.error
  try {
    return json({ ok: true, ...(await fetchGithubReleaseStats(env)) })
  } catch (err) {
    return fail(502, 'github_failed', String(err?.message || err))
  }
}

/** 定时任务里调用：把当天 GitHub 下载量落快照，才能算出"每日下载"趋势。 */
async function opsSnapshot(env) {
  try {
    const stats = await fetchGithubReleaseStats(env)
    const day = opsDay(nowMs() - 4 * 3600_000) // cron 在北京时间 03:30 跑，归属前一天
    const deviceRow = await env.DB.prepare('SELECT COUNT(DISTINCT uid) AS n FROM app_events').first().catch(() => null)
    await env.DB.prepare(
      `INSERT INTO ops_snapshots (day, apk_downloads, total_downloads, devices, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(day) DO UPDATE SET apk_downloads = excluded.apk_downloads,
         total_downloads = excluded.total_downloads, devices = excluded.devices, created_at = excluded.created_at`,
    ).bind(day, stats.apkDownloads, stats.totalDownloads, Number(deviceRow?.n || 0), nowMs()).run()
  } catch (err) {
    console.error('ops snapshot failed', String(err?.message || err))
  }
}

/** 每天早上 9 点（北京时间）把昨日运营日报推到现有企业微信群，复用崩溃告警的 Webhook。 */
async function sendDailyOpsReport(env) {
  const webhook = env.CRASH_WEBHOOK || env.FEEDBACK_WEBHOOK
  if (!webhook) return
  try {
    const now = nowMs()
    const day = opsDay(now - 10 * 3600_000) // 09:00 北京时间 → 昨天
    const dayStart = Date.parse(day + 'T00:00:00+08:00')
    const dailyRow = await env.DB.prepare(
      `SELECT COUNT(DISTINCT uid) AS dau,
              SUM(CASE WHEN event = 'launch' THEN 1 ELSE 0 END) AS launches,
              SUM(CASE WHEN event = 'first_open' THEN 1 ELSE 0 END) AS activations
         FROM app_events WHERE day = ?`,
    ).bind(day).first().catch(() => null)
    const retRow = await env.DB.prepare(
      `SELECT COUNT(DISTINCT a.uid) AS newDevices, COUNT(DISTINCT b.uid) AS d1
         FROM (SELECT uid, MIN(day) AS day FROM app_events GROUP BY uid) a
         LEFT JOIN app_events b ON b.uid = a.uid AND b.day = date(a.day, '+1 day')
        WHERE a.day = ?`,
    ).bind(day).first().catch(() => null)
    const crashRow = await env.DB.prepare('SELECT COUNT(*) AS n FROM crashes WHERE created_at >= ? AND created_at < ?')
      .bind(dayStart, dayStart + 86400_000).first().catch(() => null)
    const newDevices = Number(retRow?.newDevices || 0)
    const d1 = Number(retRow?.d1 || 0)
    let ghLine = ''
    try {
      const gh = await fetchGithubReleaseStats(env)
      const prev = await env.DB.prepare('SELECT apk_downloads FROM ops_snapshots WHERE day < ? ORDER BY day DESC LIMIT 1').bind(day).first().catch(() => null)
      const delta = prev ? gh.apkDownloads - Number(prev.apk_downloads || 0) : null
      ghLine = `> GitHub APK 累计下载：${gh.apkDownloads}${prev ? `（较前一日 ${delta >= 0 ? '+' : ''}${delta}）` : ''}`
    } catch { /* GitHub 拉不到就不写这一行 */ }
    const content = [
      `### 小U 运营日报 · ${day}`,
      `> 新增设备：${newDevices}`,
      `> 日活 DAU：${Number(dailyRow?.dau || 0)}`,
      `> 启动次数：${Number(dailyRow?.launches || 0)}`,
      `> 次日留存：${newDevices ? Math.round((d1 / newDevices) * 1000) / 10 : 0}%（${newDevices} 台新增里 ${d1} 台次日回访）`,
      `> 崩溃报告：${Number(crashRow?.n || 0)} 条`,
      ghLine,
      '> 看板：https://api.aijiayouzhan.com/ops',
    ].filter(Boolean).join('\n')
    await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ msgtype: 'markdown', markdown: { content } }) })
  } catch (err) {
    console.error('ops daily report failed', String(err?.message || err))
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

async function handleFeedback(request, env) {
  if (!(await checkRateLimit(env, request, 'feedback', 12, 10 * 60_000))) return fail(429, 'rate_limited', '提交太频繁，请稍后再试')
  let body
  try { body = await readJsonBody(request, 32 * 1024) } catch (err) {
    if (String(err?.message) === 'BODY_TOO_LARGE') return fail(413, 'too_large', '反馈内容过大')
    return fail(400, 'invalid_json', '反馈格式不正确')
  }
  const content = cleanText(body.content, 1200).trim()
  if (content.length < 5) return fail(400, 'empty_feedback', '再多写几个字吧，方便我们定位问题')
  const entry = {
    id: cleanText(body.id, 24).toUpperCase().replace(/[^A-Z0-9]/g, '') || randomHex(6).toUpperCase(),
    source: cleanText(body.source || 'xiaou', 20) || 'xiaou',
    subject: cleanText(body.subject, 120),
    category: cleanText(body.category || '其他', 30) || '其他',
    content,
    contact: cleanText(body.contact, 80),
    appVersion: cleanText(body.appVersion, 40),
    versionCode: Number(body.versionCode) || 0,
    platform: cleanText(body.platform, 120),
    logs: cleanText(body.logs, 3000),
    createdAt: nowMs(),
  }
  try {
    await env.DB.prepare(
      `INSERT INTO feedback (id, source, subject, category, content, contact, app_version, version_code, platform, logs, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(entry.id, entry.source, entry.subject, entry.category, entry.content, entry.contact, entry.appVersion, entry.versionCode, entry.platform, entry.logs, entry.createdAt).run()
  } catch (err) {
    console.error('feedback insert failed', String(err?.message || err))
    return fail(500, 'server_error', '反馈保存失败，请稍后再试')
  }
  const webhook = env.FEEDBACK_WEBHOOK || env.CRASH_WEBHOOK
  if (webhook) {
    const md = [
      '### 小U 用户反馈',
      `> 类型：${entry.category}${entry.subject ? ` · ${entry.subject}` : ''}`,
      `> 版本：小U ${entry.appVersion || '未知'}`,
      `> 设备：${entry.platform || '未知'}`,
      `> 编号：${entry.id}`,
      `> 内容：${entry.content}`,
      entry.contact ? `> 联系方式：${entry.contact}` : '',
    ].filter(Boolean).join('\n').slice(0, 3600)
    try {
      await fetch(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ msgtype: 'markdown', markdown: { content: md } }) })
    } catch { /* 推送失败不影响反馈入库 */ }
  }
  return json({ ok: true, id: entry.id })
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
  const [users, sync, uploads, crashes, feedback] = await Promise.all([
    env.DB.prepare('SELECT id, email, nickname, email_verified, created_at FROM users ORDER BY created_at').all(),
    env.DB.prepare('SELECT user_id, coll, id, data, updated_at, deleted FROM sync_items ORDER BY user_id, coll, id').all(),
    env.DB.prepare('SELECT id, user_id, kind, title, payload, status, created_at, reviewed_at, reviewer_note FROM uploads ORDER BY created_at').all(),
    env.DB.prepare('SELECT id, created_at, app_version, platform, message, stack, detail FROM crashes ORDER BY id DESC LIMIT 5000').all(),
    env.DB.prepare('SELECT id, source, subject, category, content, contact, app_version, version_code, platform, logs, created_at FROM feedback ORDER BY created_at DESC LIMIT 5000').all(),
  ])
  return {
    exportedAt: nowMs(),
    counts: {
      users: (users.results || []).length,
      syncItems: (sync.results || []).length,
      uploads: (uploads.results || []).length,
      crashes: (crashes.results || []).length,
      feedback: (feedback.results || []).length,
    },
    users: users.results || [],
    syncItems: sync.results || [],
    uploads: uploads.results || [],
    crashes: crashes.results || [],
    feedback: feedback.results || [],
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
<header><h1>U资料 · 审核与运维后台（管理员）</h1><p style="margin:8px 0 0;font-size:13px"><a href="/ops" style="color:#bfdbfe">小U 运营看板 →</a></p></header><main>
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

function opsPageHtml() {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>小U · 运营看板</title>
<style>
:root{--bg:#f3f5fa;--card:#fff;--ink:#111827;--muted:#6b7280;--line:#e5e7eb;--blue:#2563eb;--green:#16a34a;--orange:#f59e0b;--red:#dc2626}
*{box-sizing:border-box}body{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;margin:0;background:var(--bg);color:var(--ink)}
header{background:linear-gradient(135deg,#1e3a8a,#2563eb);color:#fff;padding:22px 24px}header h1{margin:0;font-size:20px;letter-spacing:.5px}header p{margin:6px 0 0;font-size:13px;opacity:.85}
main{max-width:1080px;margin:22px auto;padding:0 16px 40px}
.bar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:18px}
input,button{font:inherit;padding:9px 13px;border-radius:10px;border:1px solid #d1d5db;background:#fff}
button{cursor:pointer;background:var(--blue);color:#fff;border-color:var(--blue);font-weight:600}
button.ghost{background:#fff;color:var(--ink);border-color:#d1d5db;font-weight:500}
button.active{background:#111827;border-color:#111827;color:#fff}
#msg{font-size:13px;color:var(--muted)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:18px}
.kpi{background:var(--card);border-radius:14px;padding:14px 16px;box-shadow:0 1px 3px rgba(15,23,42,.06)}
.kpi .label{font-size:12px;color:var(--muted)}.kpi .val{font-size:26px;font-weight:700;margin-top:4px}.kpi .sub{font-size:12px;color:var(--muted);margin-top:2px}
.card{background:var(--card);border-radius:14px;padding:16px 18px;box-shadow:0 1px 3px rgba(15,23,42,.06);margin-bottom:16px}
.card h2{font-size:15px;margin:0 0 10px}.legend{font-size:12px;color:var(--muted);display:flex;gap:14px;margin-bottom:6px}
.dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:4px}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}@media(max-width:760px){.two{grid-template-columns:1fr}}
.rowline{display:flex;align-items:center;gap:8px;font-size:13px;margin:6px 0}.rowline .nm{width:120px;flex:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.track{flex:1;background:#eef2f7;border-radius:6px;height:10px;overflow:hidden}.fill{height:100%;background:var(--blue);border-radius:6px}
.rowline .num{width:70px;text-align:right;flex:none;color:var(--muted)}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:right}
th:first-child,td:first-child{text-align:left}th{color:var(--muted);font-weight:500}
.note{font-size:12px;color:var(--muted);line-height:1.7}
svg{width:100%;height:auto;display:block}
</style></head><body>
<header><h1>小U · 运营看板</h1><p>数据来自 App 端匿名埋点 + GitHub Release 下载统计 · 免费运行在 Cloudflare 上 · <a href="/admin" style="color:#bfdbfe">去审核后台 →</a></p></header>
<main>
<div class="bar">
<input id="key" type="password" placeholder="管理员密钥（X-Admin-Key）" style="min-width:260px">
<span id="range">
<button class="ghost" data-days="7">7天</button>
<button class="ghost active" data-days="14">14天</button>
<button class="ghost" data-days="30">30天</button>
<button class="ghost" data-days="90">90天</button>
</span>
<button id="reload">刷新</button>
<span id="msg"></span>
</div>
<div class="kpis" id="kpis"></div>
<div class="card"><h2>新增设备 vs 日活</h2>
<div class="legend"><span><i class="dot" style="background:#2563eb"></i>日活 DAU</span><span><i class="dot" style="background:#16a34a"></i>新增设备</span></div>
<div id="chartMain"></div></div>
<div class="card"><h2>次日留存率</h2><div id="chartRet"></div></div>
<div class="two">
<div class="card"><h2>功能渗透（用过该功能的设备数）</h2><div id="feat"></div></div>
<div class="card"><h2>版本分布（设备数）</h2><div id="vers"></div></div>
</div>
<div class="card"><h2>每日明细</h2><div style="overflow-x:auto"><table id="tbl"><thead><tr><th>日期</th><th>新增设备</th><th>次日留存</th><th>日活 DAU</th><th>启动次数</th><th>崩溃</th></tr></thead><tbody></tbody></table></div></div>
<div class="card"><h2>GitHub 下载</h2><div id="gh"></div></div>
<div class="card note"><b>指标口径：</b>新增设备 = 某台设备首次打开 App 的那一天（按服务端北京时间切天，不信任手机时间）；日活 = 当天有任意一次启动或功能点击的独立设备数；次日留存 = 昨天新增的设备今天还回来的比例；功能渗透 = 近 N 天触发过该功能的设备数；崩溃 = 服务端收到的崩溃报告条数。<br>
<b>拿不到的：</b>卸载量（App 卸载后不会再上报，GitHub 分发的包也无法感知；需要上架华为/小米/应用商店才能拿到官方卸载数据）。下载量只统计 GitHub 上 APK 附件的下载次数，不含镜像站与直链转发。</div>
</main>
<script>
var KEY_STORE='xiaou_ops_key', days=14, stats=null, gh=null;
var $=function(s){return document.querySelector(s)};
function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function today(){var d=new Date(Date.now()+8*3600*1000);return d.toISOString().slice(0,10)}
function dayList(since,n){var out=[],d=new Date(since+'T00:00:00Z');for(var i=0;i<n;i++){out.push(d.toISOString().slice(0,10));d.setUTCDate(d.getUTCDate()+1)}return out}
function kpi(label,val,sub,color){return '<div class="kpi"><div class="label">'+esc(label)+'</div><div class="val" style="color:'+(color||'#111827')+'">'+esc(val)+'</div><div class="sub">'+esc(sub||'')+'</div></div>'}
function barChart(daysArr,map,keys,colors){var W=720,H=190,padL=8,padB=22,padT=10,n=daysArr.length;var max=0;daysArr.forEach(function(d){keys.forEach(function(k){var v=(map[d]||{})[k]||0;if(v>max)max=v})});max=Math.max(max,1);var slot=(W-padL)/n,bw=Math.max(2,slot/(keys.length+1)),svg='<svg viewBox="0 0 '+W+' '+H+'">';for(var i=0;i<5;i++){var y=padT+(H-padT-padB)*i/4;svg+='<line x1="0" y1="'+y+'" x2="'+W+'" y2="'+y+'" stroke="#eef2f7"/>'};daysArr.forEach(function(d,i){keys.forEach(function(k,j){var v=(map[d]||{})[k]||0;var h=(H-padT-padB)*v/max;var x=padL+i*slot+slot/(keys.length+1)*(j+0.5);svg+='<rect x="'+x.toFixed(1)+'" y="'+(H-padB-h).toFixed(1)+'" width="'+bw.toFixed(1)+'" height="'+h.toFixed(1)+'" rx="2" fill="'+colors[j]+'"/>'})});var step=Math.max(1,Math.ceil(n/8));daysArr.forEach(function(d,i){if(i%step===0||i===n-1){svg+='<text x="'+(padL+i*slot+slot/2)+'" y="'+(H-6)+'" font-size="10" fill="#9ca3af" text-anchor="middle">'+d.slice(5)+'</text>'}});return svg+'</svg>'}
function lineChart(daysArr,map){var W=720,H=150,padL=8,padB=20,padT=10,n=daysArr.length;var pts='';var step=(W-padL)/Math.max(1,n-1);daysArr.forEach(function(d,i){var v=(map[d]||{}).d1Rate;if(v==null)v=0;var x=padL+i*step,y=padT+(H-padT-padB)*(1-Math.min(100,v)/100);pts+=(i?' ':'')+x.toFixed(1)+','+y.toFixed(1)});var svg='<svg viewBox="0 0 '+W+' '+H+'">';for(var i=0;i<5;i++){var y=padT+(H-padT-padB)*i/4;svg+='<line x1="0" y1="'+y+'" x2="'+W+'" y2="'+y+'" stroke="#eef2f7"/>'};svg+='<polyline fill="none" stroke="#f59e0b" stroke-width="2" points="'+pts+'"/>';daysArr.forEach(function(d,i){var v=(map[d]||{}).d1Rate;if(v==null)v=0;var x=padL+i*step,y=padT+(H-padT-padB)*(1-Math.min(100,v)/100);svg+='<circle cx="'+x.toFixed(1)+'" cy="'+y.toFixed(1)+'" r="3" fill="#f59e0b"/>';if(i%Math.max(1,Math.ceil(n/8))===0||i===n-1){svg+='<text x="'+x.toFixed(1)+'" y="'+(y-7)+'" font-size="10" fill="#9ca3af" text-anchor="middle">'+v+'%</text>'}});return svg+'</svg>'}
function rowsFrom(list){return '<div>'+list.map(function(r){return '<div class="rowline"><span class="nm" title="'+esc(r.name)+'">'+esc(r.name)+'</span><div class="track"><div class="fill" style="width:'+r.pct+'%;background:'+r.color+'"></div></div><span class="num">'+esc(r.text)+'</span></div>'}).join('')+'</div>'}
function render(){if(!stats)return;var s=stats,t=today(),yes=new Date(Date.now()+8*3600*1000-86400000).toISOString().slice(0,10);
var dailyMap={};s.daily.forEach(function(r){dailyMap[r.day]=r});
var retMap={};s.retention.forEach(function(r){retMap[r.day]=r});
var crashMap={};s.dailyCrashes.forEach(function(r){crashMap[r.day]=r.n});
var todayD=dailyMap[t]||{dau:0,launches:0,activations:0};var yesterday=retMap[yes]||null;
var ghApk=gh&&gh.ok?gh.apkDownloads:null;
function snapDelta(){if(!gh||!gh.ok||!s.snapshots||!s.snapshots.length)return '';var last=s.snapshots[s.snapshots.length-1];return '较 '+last.day+' 快照 '+(gh.apkDownloads-last.apk>0?'+':'')+(gh.apkDownloads-last.apk)}
var kp='';kp+=kpi('今日新增设备',todayD.activations||0,'首次打开 App 的设备数',todayD.activations?'#16a34a':'#111827');
kp+=kpi('今日日活 DAU',todayD.dau||0,'今天有活动（去重设备）','#2563eb');
kp+=kpi('昨日新增的次日留存',yesterday?yesterday.d1Rate+'%':'-',yesterday?('昨日新增 '+yesterday.newDevices+' 台'):'暂无数据','#f59e0b');
kp+=kpi('累计激活设备',s.totalDevices||0,'历史所有首次打开设备','#7c3aed');
kp+=kpi('近'+s.range.days+'天崩溃',s.crashes||0,'服务端收到的崩溃报告','#dc2626');
kp+=kpi('GitHub APK 下载',ghApk==null?'加载中':ghApk,'累计下载次数（含更新下载）','#0f766e');
$('#kpis').innerHTML=kp;
var allDays=dayList(s.range.since,s.range.days);var dm={};allDays.forEach(function(d){dm[d]={dau:(dailyMap[d]||{}).dau||0,newDevices:(retMap[d]||{}).newDevices||0}});
$('#chartMain').innerHTML=barChart(allDays,dm,['dau','newDevices'],['#2563eb','#16a34a']);
$('#chartRet').innerHTML=lineChart(allDays,retMap);
var fn=s.features||[];var totalUsers=Math.max(1,(fn[0]||{users:1}).users);var cn={'tab_home':'首页','tab_timetable':'课表','tab_manage':'课表管理','tab_materials':'资料库','tab_games':'小游戏','tab_guide':'办事指南','tab_hotwater':'热水','tab_scores':'成绩','tab_plugins':'插件市场','tab_settings':'设置'};
$('#feat').innerHTML=fn.length?rowsFrom(fn.map(function(f){return {name:cn[f.name]||f.name,pct:Math.round(100*f.users/totalUsers),text:f.users+' 台',color:'#2563eb'}})):'<div class="note">还没有功能数据（等下一个版本上线后产生）</div>';
var vs=s.versions||[];var vmax=Math.max(1,(vs[0]||{devices:1}).devices);
$('#vers').innerHTML=vs.length?rowsFrom(vs.map(function(v){return {name:v.ver||'未知',pct:Math.round(100*v.devices/vmax),text:v.devices+' 台',color:'#7c3aed'}})):'<div class="note">暂无版本数据</div>';
var tb='';allDays.slice().reverse().forEach(function(d){var r=dailyMap[d]||{},rr=retMap[d];tb+='<tr><td>'+d+'</td><td>'+(rr?rr.newDevices:0)+'</td><td>'+(rr?rr.d1Rate+'%':'-')+'</td><td>'+(r.dau||0)+'</td><td>'+(r.launches||0)+'</td><td>'+(crashMap[d]||0)+'</td></tr>'});
$('#tbl tbody').innerHTML=tb;
if(gh&&gh.ok){var rows=(gh.releases||[]).slice(0,8).map(function(r){return '<tr><td>'+esc(r.tag)+'</td><td>'+new Date(r.publishedAt).toLocaleDateString()+'</td><td>'+r.apk+'</td></tr>'}).join('');$('#gh').innerHTML='<div class="kpis">'+kpi('APK 累计下载',gh.apkDownloads,'只算 .apk 附件','#0f766e')+kpi('全部附件下载',gh.totalDownloads,'含插件包/说明文件','#64748b')+kpi('Release 数',(gh.releases||[]).length,'','#64748b')+'</div>'+(snapDelta()?'<div class="note">'+snapDelta()+'</div>':'')+'<table style="margin-top:8px"><thead><tr><th>版本</th><th>发布时间</th><th>APK 下载</th></tr></thead><tbody>'+rows+'</tbody></table>'}else{$('#gh').innerHTML='<div class="note">GitHub 数据加载失败：'+esc(gh&&gh.error?gh.error:'未知')+'</div>'}}
function load(){var k=$('#key').value.trim();if(!k){$('#msg').textContent='先填管理员密钥';return}$('#msg').textContent='加载中…';localStorage.setItem(KEY_STORE,k);
var h={'X-Admin-Key':k};Promise.all([fetch('/api/ops/stats?days='+days,{headers:h}).then(function(r){return r.json()}),fetch('/api/ops/github',{headers:h}).then(function(r){return r.json()})]).then(function(res){var s=res[0];if(s.error){$('#msg').textContent='加载失败：'+s.error.message;return}stats=s;gh=res[1];$('#msg').textContent='更新于 '+new Date().toLocaleTimeString();render()}).catch(function(e){$('#msg').textContent='请求失败：'+e.message})}
document.querySelectorAll('#range button').forEach(function(b){b.onclick=function(){document.querySelectorAll('#range button').forEach(function(x){x.classList.remove('active')});b.classList.add('active');days=Number(b.dataset.days);load()}});
$('#reload').onclick=load;$('#key').onkeydown=function(e){if(e.key==='Enter')load()};
$('#key').value=localStorage.getItem(KEY_STORE)||'';if($('#key').value)load();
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
      // 运营埋点：客户端上报 + 看板取数（取数走管理员密钥）
      if (path === '/ops' && request.method === 'GET') {
        return new Response(opsPageHtml(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
      }
      if (path === '/api/ops/event' && request.method === 'POST') return await handleOpsEvent(request, env)
      if (path === '/api/ops/stats' && request.method === 'GET') return await handleOpsStats(url, request, env)
      if (path === '/api/ops/github' && request.method === 'GET') return await handleOpsGithub(request, env)
      if (path === '/api/feedback' && request.method === 'POST') return await handleFeedback(request, env)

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
    if (event && event.cron === '0 1 * * *') {
      ctx.waitUntil(sendDailyOpsReport(env))
    } else {
      ctx.waitUntil(opsSnapshot(env))
    }
  },
}