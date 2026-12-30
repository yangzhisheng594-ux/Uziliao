import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Loader2 } from 'lucide-react'
import {
  clearLionAccount,
  importLionTimetable,
  loadLionAccount,
  planTimetableApply,
  saveLionAccount,
} from './lib/hzauCampus'
import { loadBlocks, loadTerm, saveBlocks, saveTerm } from './lib/timetable'
import './CampusAccount.css'

type ImportSummary = { count: number; total: number; year: number; term: number }

/**
 * 华农教务账号面板：只做一件事——学号密码点「登录」，课表直接进课表页；
 * 已经登录过的话按钮就是「刷新」，再点一次同步；「退出登录」清掉本机账号方便换号。账号留在这台设备上，重开自动填好。
 */
export function CampusAccountPanel({ onClose, onImported }: {
  onClose: () => void
  onImported?: (summary: ImportSummary) => void
}) {
  const [account, setAccount] = useState(() => loadLionAccount())
  const [username, setUsername] = useState(() => loadLionAccount()?.username ?? '')
  const [password, setPassword] = useState(() => loadLionAccount()?.password ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  useEffect(() => {
    const onBack = (event: Event) => {
      event.preventDefault()
      onClose()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('library-back', onBack)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('library-back', onBack)
      window.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  const submit = async () => {
    if (busy) return
    const user = username.trim()
    if (!user || !password) {
      setError('填学号密码')
      return
    }
    setBusy(true)
    setError('')
    setDone('')
    try {
      const reuse = account && account.username === user ? account : null
      const outcome = await importLionTimetable({
        username: user,
        password,
        portalToken: reuse?.portalToken ?? '',
        jwxtToken: reuse?.jwxtToken ?? '',
        displayName: reuse?.displayName ?? '',
      })
      if (!outcome.ok) {
        setError(outcome.error)
        return
      }
      saveLionAccount(outcome.account)
      setAccount(outcome.account)
      const plan = planTimetableApply({ blocks: loadBlocks(), term: loadTerm() }, outcome.payload)
      if (!saveBlocks(plan.blocks)) {
        setError('没存上')
        return
      }
      saveTerm(plan.term)
      const next: ImportSummary = {
        count: outcome.payload.blocks.length,
        total: plan.blocks.length,
        year: outcome.payload.year,
        term: outcome.payload.term,
      }
      setDone('已导入')
      onImported?.(next)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '导入失败')
    } finally {
      setBusy(false)
    }
  }

  const logout = () => {
    clearLionAccount()
    setAccount(null)
    setUsername('')
    setPassword('')
    setError('')
    setDone('')
  }

  return createPortal(<div className="hzau-layer">
    <button type="button" className="hzau-mask" aria-label="关闭" onClick={onClose} />
    <section className="hzau-sheet" role="dialog" aria-modal="true" aria-label="华农教务">
      <header>
        <div><b>华农教务</b></div>
        <button type="button" className="hzau-close" aria-label="关闭" onClick={onClose}>×</button>
      </header>
      <label className="hzau-field">
        <span>学号</span>
        <input
          value={username}
          inputMode="numeric"
          autoComplete="username"
          onChange={event => { setUsername(event.target.value); setError(''); setDone('') }}
        />
      </label>
      <label className="hzau-field">
        <span>密码</span>
        <input
          value={password}
          type="password"
          autoComplete="current-password"
          onChange={event => { setPassword(event.target.value); setError(''); setDone('') }}
          onKeyDown={event => { if (event.key === 'Enter') void submit() }}
        />
      </label>
      {!!error && <p className="hzau-error" role="alert">{error}</p>}
      {!!done && <p className="hzau-done" role="status">{done}</p>}
      <div className="hzau-actions hzau-actions-single">
        <button type="button" className="button button-primary" disabled={busy} onClick={() => void submit()}>
          {busy ? <><Loader2 size={16} className="hzau-spin" />登录中</> : (account ? '刷新' : '登录')}
        </button>
      </div>
      {account && !busy && <button type="button" className="hzau-logout" onClick={logout}>退出登录</button>}
    </section>
  </div>, document.body)
}
