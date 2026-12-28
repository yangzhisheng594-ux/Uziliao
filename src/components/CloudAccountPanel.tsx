/**
 * 设置页「云同步（可选登录）」面板：
 * - 不登录也能用全部本地功能；只有用户主动登录邮箱账号时才启用云端同步；
 * - 登录后自动同步（启动/前台/联网/每5分钟），也可手动点「立即同步」；
 * - 退出登录只清本机登录态，不影响本地数据；可注销云端账号。
 */
import { useState } from 'react'
import { runCloudSyncNow } from '../lib/cloud/cloudSyncRunner'
import {
  cloudDeleteAccount, cloudLogin, cloudLogout, cloudLogoutAll, cloudRegister, cloudResetPassword,
  formatAutoSyncHint, readCloudAccount, type CloudAccount,
} from '../lib/cloud/cloudAccount'
import { formatSyncReport, syncErrorMessage } from '../lib/lanSync'
import { askConfirm } from '../lib/uiConfirm'

type Mode = 'login' | 'register' | 'reset'

export function CloudAccountPanel() {
  const [account, setAccount] = useState<CloudAccount | null>(() => readCloudAccount())
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState(() => readCloudAccount()?.email || '')
  const [password, setPassword] = useState('')
  const [nickname, setNickname] = useState('')
  const [recoveryInput, setRecoveryInput] = useState('')
  const [recoveryNotice, setRecoveryNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const switchMode = (next: Mode) => {
    setMode(next)
    setMsg('')
    setPassword('')
    setRecoveryInput('')
  }

  const submit = async () => {
    if (busy) return
    const mail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { setMsg('请输入正确的邮箱地址'); return }
    if (mode === 'reset') {
      if (recoveryInput.replace(/[^0-9a-fA-F]/g, '').length !== 16) { setMsg('请输入 16 位恢复码（XXXX-XXXX-XXXX-XXXX）'); return }
    }
    if (password.length < 6) { setMsg(mode === 'reset' ? '新密码至少 6 位' : '密码至少 6 位'); return }
    setBusy(true)
    setMsg(mode === 'login' ? '正在登录…' : mode === 'register' ? '正在注册并登录…' : '正在重置密码…')
    try {
      if (mode === 'reset') {
        const nextCode = await cloudResetPassword(mail, recoveryInput, password)
        setRecoveryNotice(nextCode)
        setPassword('')
        setRecoveryInput('')
        setMode('login')
        setMsg('密码已重置，请保存新的恢复码（旧恢复码已失效），再用新密码登录')
      } else if (mode === 'login') {
        const next = await cloudLogin(mail, password)
        setAccount(next)
        setPassword('')
        setMsg('登录成功，已开启自动同步；也可以随时点「立即同步」')
      } else {
        const { account: next, recoveryCode } = await cloudRegister(mail, password, nickname)
        setAccount(next)
        setPassword('')
        setRecoveryNotice(recoveryCode)
        setMsg('注册成功，已自动登录并开启自动同步；请立即保存下面的恢复码')
      }
    } catch (err) {
      const action = mode === 'login' ? '登录' : mode === 'register' ? '注册' : '重置密码'
      setMsg(`${action}未完成：${syncErrorMessage(err)}`)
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

  const doLogoutAll = async () => {
    if (busy) return
    if (!(await askConfirm('退出所有设备', '所有已登录此云账号的设备都会退出，包括当前这台；本机本地数据不会删除。'))) return
    setBusy(true)
    setMsg('正在退出所有设备…')
    try {
      await cloudLogoutAll()
      setAccount(null)
      setPassword('')
      setMsg('已退出所有设备，本机数据保留')
    } finally {
      setBusy(false)
    }
  }

  const doDeleteAccount = async () => {
    if (busy) return
    if (!(await askConfirm('注销云账号', '将永久删除云端账号、云端同步数据、上传记录和登录会话，无法恢复；本机上的资料和笔记不会删除。确定注销？'))) return
    setBusy(true)
    setMsg('正在注销云账号…')
    try {
      await cloudDeleteAccount()
      setAccount(null)
      setPassword('')
      setRecoveryNotice('')
      setMsg('云账号已注销，云端数据已删除；本机数据保留')
    } catch (err) {
      setMsg(`注销未完成：${syncErrorMessage(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const recoveryBanner = recoveryNotice ? <div className="settings-row">
    <span className="settings-row-text">
      <b>恢复码（只显示这一次，请立即保存）</b>
      <span className="settings-note" style={{ userSelect: 'text', fontFamily: 'monospace', fontSize: 16 }}>{recoveryNotice}</span>
      <span className="settings-note">忘记密码时用它重置；没有邮箱验证码，丢了恢复码只能重新注册。</span>
    </span>
  </div> : null

  if (account) {
    return <div className="settings-group">
      <p className="settings-title">云同步（可选登录）</p>
      {recoveryBanner}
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
          <button type="button" className="settings-chip" disabled={busy} onClick={() => void doLogoutAll()}>退出所有设备</button>
          <button type="button" className="settings-chip" disabled={busy} onClick={() => void doDeleteAccount()}>注销账号</button>
        </div>
        <span className="settings-note">{formatAutoSyncHint() || '登录后已开启自动同步'}。同步内容：待办、考试、记账、截止日、笔记；只走你自己的云账号，不登录不会上传任何数据。</span>
      </div>
      {msg && <div className="settings-row"><span className="settings-row-text"><span className="settings-note" role="status">{msg}</span></span></div>}
    </div>
  }

  return <div className="settings-group">
    <p className="settings-title">云同步（可选登录）</p>
    {recoveryBanner}
    <div className="settings-row settings-row-stack">
      <span className="settings-row-text">
        <b>{mode === 'login' ? '邮箱登录' : mode === 'register' ? '邮箱注册' : '忘记密码（用恢复码重置）'}</b>
        <span className="settings-note">不登录也能用全部本地功能；只有想跨手机同步或换机恢复时才需要登录，邮箱 + 密码，不收验证码。</span>
      </span>
      <div className="settings-chips" role="group" aria-label="云账号操作">
        <button type="button" className={`settings-chip${mode === 'login' ? ' active' : ''}`} disabled={busy} onClick={() => switchMode('login')}>登录</button>
        <button type="button" className={`settings-chip${mode === 'register' ? ' active' : ''}`} disabled={busy} onClick={() => switchMode('register')}>注册</button>
        <button type="button" className={`settings-chip${mode === 'reset' ? ' active' : ''}`} disabled={busy} onClick={() => switchMode('reset')}>忘记密码</button>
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
      {mode === 'reset' && <input
        className="settings-input"
        value={recoveryInput}
        onChange={e => setRecoveryInput(e.target.value)}
        placeholder="16 位恢复码，如 ABCD-1234-EF56-7890"
        autoCapitalize="characters"
        autoCorrect="off"
        spellCheck={false}
        aria-label="恢复码"
      />}
      <input
        className="settings-input"
        value={password}
        onChange={e => setPassword(e.target.value)}
        placeholder={mode === 'register' ? '设置密码（至少 6 位）' : mode === 'reset' ? '新密码（至少 6 位）' : '密码'}
        type="password"
        autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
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
          {busy ? '请稍候…' : mode === 'login' ? '登录云账号' : mode === 'register' ? '注册并登录' : '重置密码'}
        </button>
      </div>
    </div>
    {msg && <div className="settings-row"><span className="settings-row-text"><span className="settings-note" role="status">{msg}</span></span></div>}
  </div>
}