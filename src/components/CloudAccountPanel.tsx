/**
 * 设置页「云同步（可选登录）」面板：
 * - 不登录也能用全部本地功能；只有用户主动登录邮箱账号时才启用云端同步；
 * - 登录后自动同步（启动/前台/联网/每5分钟），也可手动点「立即同步」；
 * - 支持邮箱验证码验证邮箱、邮箱验证码或恢复码重置密码；
 * - 退出登录只清本机登录态，不影响本地数据；可注销云端账号。
 */
import { useState } from 'react'
import { runCloudSyncNow } from '../lib/cloud/cloudSyncRunner'
import {
  cloudDeleteAccount, cloudLogin, cloudLogout, cloudLogoutAll, cloudRegister, cloudResetPassword,
  cloudResetPasswordByCode, cloudSendEmailCode, cloudVerifyEmail, formatAutoSyncHint, readCloudAccount, type CloudAccount,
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
  const [code, setCode] = useState('')
  const [recoveryInput, setRecoveryInput] = useState('')
  const [recoveryNotice, setRecoveryNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const switchMode = (next: Mode) => {
    setMode(next)
    setMsg('')
    setPassword('')
    setCode('')
    setRecoveryInput('')
  }

  const sendCode = async (purpose: 'verify' | 'reset') => {
    if (busy) return
    const mail = (purpose === 'verify' ? account?.email || '' : email).trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { setMsg('请输入正确的邮箱地址'); return }
    setBusy(true)
    setMsg('正在发送邮箱验证码…')
    try {
      const result = await cloudSendEmailCode(mail, purpose)
      if (purpose === 'verify' && result.alreadyVerified) {
        setAccount(prev => prev ? { ...prev, emailVerified: true } : prev)
        setMsg('邮箱已经验证过了')
      } else {
        setMsg(purpose === 'reset'
          ? `如果 ${mail} 已注册，验证码会在 1 分钟内发送，10 分钟内有效；没收到请看垃圾邮件`
          : `验证码已发送到 ${mail}，10 分钟内有效；没收到请看垃圾邮件`)
      }
    } catch (err) {
      setMsg(`验证码发送未完成：${syncErrorMessage(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const verifyAccountEmail = async () => {
    if (busy || !account) return
    if (!/^\d{6}$/.test(code.trim())) { setMsg('请输入 6 位邮箱验证码'); return }
    setBusy(true)
    setMsg('正在验证邮箱…')
    try {
      const next = await cloudVerifyEmail(account.email, code)
      setAccount(next || { ...account, emailVerified: true })
      setCode('')
      setMsg('邮箱验证成功，之后忘记密码可以直接用邮箱验证码重置')
    } catch (err) {
      setMsg(`邮箱验证未完成：${syncErrorMessage(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const submit = async () => {
    if (busy) return
    const mail = email.trim().toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { setMsg('请输入正确的邮箱地址'); return }
    const useEmailCode = mode === 'reset' && /^\d{6}$/.test(code.trim())
    if (mode === 'reset' && !useEmailCode && recoveryInput.replace(/[^0-9a-fA-F]/g, '').length !== 16) {
      setMsg('请输入 6 位邮箱验证码，或填写 16 位恢复码')
      return
    }
    if (password.length < 6) { setMsg(mode === 'reset' ? '新密码至少 6 位' : '密码至少 6 位'); return }
    setBusy(true)
    setMsg(mode === 'login' ? '正在登录…' : mode === 'register' ? '正在注册并登录…' : '正在重置密码…')
    try {
      if (mode === 'reset') {
        const nextCode = useEmailCode
          ? await cloudResetPasswordByCode(mail, code, password)
          : await cloudResetPassword(mail, recoveryInput, password)
        setRecoveryNotice(nextCode)
        setPassword('')
        setCode('')
        setRecoveryInput('')
        setMode('login')
        setMsg('密码已重置，请保存新的恢复码（旧恢复码与旧密码已失效），再用新密码登录')
      } else if (mode === 'login') {
        const next = await cloudLogin(mail, password)
        setAccount(next)
        setPassword('')
        setCode('')
        setMsg('登录成功，已开启自动同步；也可以随时点「立即同步」')
      } else {
        const { account: next, recoveryCode } = await cloudRegister(mail, password, nickname)
        setAccount(next)
        setPassword('')
        setCode('')
        setRecoveryNotice(recoveryCode)
        setMsg('注册成功，已自动登录并开启自动同步；请立即保存下面的恢复码，并建议顺手验证邮箱')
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
      setCode('')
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
      setCode('')
      setMsg('已退出所有设备，本机数据保留')
    } catch (err) {
      setMsg(`退出所有设备未完成：${syncErrorMessage(err)}（当前账号仍保持登录，本机数据未变）`)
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
      setCode('')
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
      <span className="settings-note">忘记密码时可以用恢复码，也可以验证邮箱后用邮箱验证码重置。</span>
    </span>
  </div> : null

  if (account) {
    const verified = account.emailVerified === true
    return <div className="settings-group">
      <p className="settings-title">云同步（可选登录）</p>
      {recoveryBanner}
      <div className="settings-row">
        <span className="settings-row-text">
          <b>{account.email}</b>
          <span className="settings-note">{account.nickname ? `${account.nickname} · ` : ''}已登录云账号；换手机或重装后用同一邮箱登录即可同步</span>
        </span>
        <span className="settings-tag">{verified ? '已登录 · 邮箱已验证' : '已登录 · 邮箱未验证'}</span>
      </div>
      {!verified && <div className="settings-row settings-row-stack">
        <span className="settings-row-text">
          <b>验证邮箱（可选）</b>
          <span className="settings-note">验证后忘记密码可直接用邮箱验证码重置，邮箱会收到 6 位验证码。</span>
        </span>
        <input
          className="settings-input"
          value={code}
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="6 位邮箱验证码"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label="邮箱验证码"
        />
        <div className="settings-chips">
          <button type="button" className="settings-chip" disabled={busy} onClick={() => void sendCode('verify')}>发送验证码</button>
          <button type="button" className="settings-chip active" disabled={busy || code.trim().length !== 6} onClick={() => void verifyAccountEmail()}>验证邮箱</button>
        </div>
      </div>}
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
        <b>{mode === 'login' ? '邮箱登录' : mode === 'register' ? '邮箱注册' : '忘记密码（邮箱验证码或恢复码重置）'}</b>
        <span className="settings-note">不登录也能用全部本地功能；只有想跨手机同步或换机恢复时才需要登录，邮箱 + 密码即可，验证邮箱是可选的。</span>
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
      {mode === 'reset' && <>
        <input
          className="settings-input"
          value={code}
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          placeholder="6 位邮箱验证码（和恢复码二选一）"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label="邮箱验证码"
        />
        <div className="settings-chips">
          <button type="button" className="settings-chip" disabled={busy || !email.trim()} onClick={() => void sendCode('reset')}>发送邮箱验证码</button>
        </div>
        <input
          className="settings-input"
          value={recoveryInput}
          onChange={e => setRecoveryInput(e.target.value)}
          placeholder="或填 16 位恢复码，如 ABCD-1234-EF56-7890"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          aria-label="恢复码"
        />
      </>}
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