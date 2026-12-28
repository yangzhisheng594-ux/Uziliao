/**
 * 设置页「云同步（可选登录）」面板：
 * - 不登录也能用全部本地功能；只有用户主动登录邮箱账号时才启用云端同步；
 * - 登录后手动点「立即同步」，不偷偷后台联网；退出登录只清本机登录态，不影响本地数据。
 */
import { useState } from 'react'
import { runCloudSyncNow } from '../lib/cloud/cloudSyncRunner'
import { cloudLogin, cloudLogout, cloudRegister, readCloudAccount, type CloudAccount } from '../lib/cloud/cloudAccount'
import { formatSyncReport, syncErrorMessage } from '../lib/lanSync'

type Mode = 'login' | 'register'

export function CloudAccountPanel() {
  const [account, setAccount] = useState<CloudAccount | null>(() => readCloudAccount())
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState(() => readCloudAccount()?.email || '')
  const [password, setPassword] = useState('')
  const [nickname, setNickname] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const submit = async () => {
    if (busy) return
    const mail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { setMsg('请输入正确的邮箱地址'); return }
    if (password.length < 6) { setMsg('密码至少 6 位'); return }
    setBusy(true)
    setMsg(mode === 'login' ? '正在登录…' : '正在注册并登录…')
    try {
      const next = mode === 'login' ? await cloudLogin(mail, password) : await cloudRegister(mail, password, nickname)
      setAccount(next)
      setPassword('')
      setMsg(mode === 'login' ? '登录成功，可点「立即同步」把本机数据同步到云端' : '注册成功，已自动登录，可点「立即同步」')
    } catch (err) {
      setMsg(`${mode === 'login' ? '登录' : '注册'}未完成：${syncErrorMessage(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const doSync = async () => {
    if (busy) return
    setBusy(true)
    setMsg('正在云同步…')
    try {
      const report = await runCloudSyncNow()
      setMsg(formatSyncReport(report))
    } catch (err) {
      setMsg(`同步未完成：${syncErrorMessage(err)}（本地数据不受影响，下次重试不会丢）`)
    } finally {
      setBusy(false)
    }
  }

  const doLogout = async () => {
    if (busy) return
    setBusy(true)
    setMsg('正在退出…')
    try {
      await cloudLogout()
      setAccount(null)
      setPassword('')
      setMsg('已退出云账号，本机数据保留；不登录也能继续用全部本地功能')
    } finally {
      setBusy(false)
    }
  }

  if (account) {
    return <div className="settings-group">
      <p className="settings-title">云同步（可选登录）</p>
      <div className="settings-row">
        <span className="settings-row-text">
          <b>{account.email}</b>
          <span className="settings-note">{account.nickname ? `${account.nickname} · ` : ''}已登录云账号；换手机或重装后用同一邮箱登录即可同步</span>
        </span>
        <span className="settings-tag">已登录</span>
      </div>
      <div className="settings-row settings-row-stack">
        <div className="settings-chips">
          <button type="button" className="settings-chip active" disabled={busy} onClick={() => void doSync()}>立即同步</button>
          <button type="button" className="settings-chip" disabled={busy} onClick={() => void doLogout()}>退出登录</button>
        </div>
        <span className="settings-note">同步内容：待办、考试、记账、截止日、笔记；只走你自己的云账号，不登录不会上传任何数据。</span>
      </div>
      {msg && <div className="settings-row"><span className="settings-row-text"><span className="settings-note" role="status">{msg}</span></span></div>}
    </div>
  }

  return <div className="settings-group">
    <p className="settings-title">云同步（可选登录）</p>
    <div className="settings-row settings-row-stack">
      <span className="settings-row-text">
        <b>{mode === 'login' ? '邮箱登录' : '邮箱注册'}</b>
        <span className="settings-note">不登录也能用全部本地功能；只有想跨手机同步或换机恢复时才需要登录，邮箱 + 密码，不收验证码。</span>
      </span>
      <div className="settings-chips" role="group" aria-label="云账号操作">
        <button type="button" className={`settings-chip${mode === 'login' ? ' active' : ''}`} disabled={busy} onClick={() => { setMode('login'); setMsg('') }}>登录</button>
        <button type="button" className={`settings-chip${mode === 'register' ? ' active' : ''}`} disabled={busy} onClick={() => { setMode('register'); setMsg('') }}>注册</button>
      </div>
      <input
        className="settings-input"
        value={email}
        onChange={e => setEmail(e.target.value)}
        placeholder="邮箱，例如 name@qq.com"
        inputMode="email"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        aria-label="邮箱"
      />
      <input
        className="settings-input"
        value={password}
        onChange={e => setPassword(e.target.value)}
        placeholder={mode === 'register' ? '设置密码（至少 6 位）' : '密码'}
        type="password"
        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
        aria-label="密码"
      />
      {mode === 'register' && <input
        className="settings-input"
        value={nickname}
        onChange={e => setNickname(e.target.value)}
        placeholder="昵称（可不填）"
        maxLength={40}
        aria-label="昵称"
      />}
      <div className="settings-chips">
        <button type="button" className="settings-chip active" disabled={busy || !email.trim() || password.length < 6} onClick={() => void submit()}>
          {busy ? '请稍候…' : mode === 'login' ? '登录云账号' : '注册并登录'}
        </button>
      </div>
    </div>
    {msg && <div className="settings-row"><span className="settings-row-text"><span className="settings-note" role="status">{msg}</span></span></div>}
  </div>
}