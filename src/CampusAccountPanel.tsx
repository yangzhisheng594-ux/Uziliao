import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { KeyRound, Loader2 } from 'lucide-react'
import {
  importLionTimetable,
  loadLionAccount,
  planTimetableApply,
  saveLionAccount,
} from './lib/hzauCampus'
import { loadBlocks, loadTerm, saveBlocks, saveTerm } from './lib/timetable'
import './CampusAccount.css'

type ImportSummary = { count: number; total: number; year: number; term: number }

/**
 * 华农教务账号面板：填一次学号密码，本学期课表直接进课表页。
 *
 * 账号留在这台设备上（用户要的是「点开就能用」），所以再打开时表单已经填好，
 * 直接点一次就同步，不需要重输。密码不上传任何自有服务器，只发给学校接口。
 */
export function CampusAccountPanel({ onClose, onImported, onEditProfile }: {
  onClose: () => void
  onImported?: (summary: ImportSummary) => void
  onEditProfile?: () => void
}) {
  const [account, setAccount] = useState(() => loadLionAccount())
  const [username, setUsername] = useState(() => loadLionAccount()?.username ?? '')
  const [password, setPassword] = useState(() => loadLionAccount()?.password ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const [summary, setSummary] = useState<ImportSummary | null>(null)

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
      setError('学号和密码都填上')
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
        setError('课表没存上，手机存储可能满了')
        return
      }
      saveTerm(plan.term)
      const next: ImportSummary = {
        count: outcome.payload.blocks.length,
        total: plan.blocks.length,
        year: outcome.payload.year,
        term: outcome.payload.term,
      }
      setSummary(next)
      setDone(`已导入 ${next.count} 门课 · 共 ${next.total} 门 · ${next.year}-${next.term} 学期`)
      onImported?.(next)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '导入失败，请重试')
    } finally {
      setBusy(false)
    }
  }

  return createPortal(<div className="hzau-layer">
    <button type="button" className="hzau-mask" aria-label="关闭" onClick={onClose} />
    <section className="hzau-sheet" role="dialog" aria-modal="true" aria-label="华农教务">
      <header>
        <div>
          <b>华农教务</b>
          <small>学号密码登录，把本学期课表直接导进课表页</small>
        </div>
        <button type="button" className="hzau-close" aria-label="关闭" onClick={onClose}>×</button>
      </header>
      <label className="hzau-field">
        <span>学号</span>
        <input
          value={username}
          inputMode="numeric"
          autoComplete="username"
          placeholder="华农学号"
          onChange={event => { setUsername(event.target.value); setError(''); setDone('') }}
        />
      </label>
      <label className="hzau-field">
        <span>密码</span>
        <input
          value={password}
          type="password"
          autoComplete="current-password"
          placeholder="教务系统密码"
          onChange={event => { setPassword(event.target.value); setError(''); setDone('') }}
          onKeyDown={event => { if (event.key === 'Enter') void submit() }}
        />
      </label>
      <p className="hzau-hint">账号只留在这台设备上，不经过我们的服务器；校外导入前先连学校 aTrust。</p>
      {!!error && <p className="hzau-error" role="alert">{error}</p>}
      {!!done && <p className="hzau-done" role="status">{done}</p>}
      <div className={onEditProfile ? 'hzau-actions' : 'hzau-actions hzau-actions-single'}>
        {onEditProfile && <button type="button" className="button button-secondary" onClick={onEditProfile}>编辑头像与资料</button>}
        <button type="button" className="button button-primary" disabled={busy} onClick={() => void submit()}>
          {busy
            ? <><Loader2 size={16} className="hzau-spin" />正在导入</>
            : <><KeyRound size={16} />{summary ? '再同步一次' : '登录并导入课表'}</>}
        </button>
      </div>
    </section>
  </div>, document.body)
}
