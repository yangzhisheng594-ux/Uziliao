import { useEffect, useRef, useState } from 'react'
import { checkForUpdate, exitApp, nativeUpdateBridge, type UpdateCheck } from './lib/updater'
import { useBackLayer } from './lib/backLayer'
import './UpdatePanel.css'

/**
 * 更新面板：一屏说完——标签 + 大小、发现新版本、旧 → 新、说明、一个大主按钮。
 * 安卓：GitHub Release → 原生下载 → 系统安装器；桌面：打开 Release 页面。
 */
export function UpdatePanel({ onClose, forced = false, initialCheck = null }: { onClose: () => void; forced?: boolean; initialCheck?: UpdateCheck | null }) {
  const [checking, setChecking] = useState(!initialCheck)
  const [result, setResult] = useState<UpdateCheck | null>(initialCheck)
  const [phase, setPhase] = useState<'idle' | 'downloading' | 'ready' | 'permission'>('idle')
  const [percent, setPercent] = useState(0)
  const [downloadId, setDownloadId] = useState('')
  const [error, setError] = useState('')
  const bridge = nativeUpdateBridge()
  const mustUpdate = forced || Boolean(result?.forced)
  const timer = useRef<number | null>(null)
  const downloadStart = useRef(0)
  const lastProgress = useRef({ at: 0, bytes: 0 })
  const stopPolling = () => {
    if (timer.current !== null) { window.clearInterval(timer.current); timer.current = null }
  }
  const close = () => {
    stopPolling()
    if (phase === 'downloading' && downloadId) bridge?.cancel?.(downloadId)
    onClose()
  }
  useBackLayer(true, close)

  const runCheck = async () => {
    setChecking(true)
    setError('')
    setResult(await checkForUpdate())
    setChecking(false)
  }

  const hadInitial = useRef(initialCheck !== null)
  useEffect(() => { if (!hadInitial.current) void runCheck() }, [])
  useEffect(() => () => {
    if (timer.current !== null) window.clearInterval(timer.current)
  }, [])

  const latest = result?.release
  const hasUpdate = Boolean(latest && result?.hasUpdate)
  const canDownload = Boolean(bridge?.download && latest?.apk)
  const sizeText = !latest?.apk?.size
    ? ''
    : latest.apk.size >= 1048576 ? `${(latest.apk.size / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(latest.apk.size / 1024))} KB`
  const notes = latest
    ? latest.notes.split(/\r?\n/).map(line => line.trim().replace(/^[-*•]\s*/, '')).filter(Boolean).slice(0, 8)
    : []

  const startDownload = () => {
    if (!bridge?.download || !latest?.apk) return
    const apk = latest.apk
    const id = bridge.download(apk.url, latest.version)
    if (!id) { setError('下载没有启动'); return }
    setDownloadId(id)
    setPhase('downloading')
    setPercent(0)
    setError('')
    if (timer.current !== null) window.clearInterval(timer.current)
    downloadStart.current = Date.now()
    lastProgress.current = { at: Date.now(), bytes: 0 }
    timer.current = window.setInterval(() => {
      const now = Date.now()
      // 原生既不回调成功也不失败时，轮询不能永远挂着：5 分钟总上限，或 60 秒没有任何字节增长
      if (now - downloadStart.current > 5 * 60 * 1000 || now - lastProgress.current.at > 60 * 1000) {
        stopPolling()
        setPhase('idle')
        setError('下载超时')
        return
      }
      const raw = bridge.progress?.(id) ?? ''
      try {
        const state = JSON.parse(raw) as { status?: string; bytes?: number; total?: number }
        const total = state.total ?? 0
        if ((state.bytes ?? 0) > lastProgress.current.bytes) lastProgress.current = { at: now, bytes: state.bytes ?? 0 }
        if (total > 0) setPercent(Math.min(100, Math.round((state.bytes ?? 0) * 100 / total)))
        if (state.status === 'successful') {
          if (timer.current !== null) { window.clearInterval(timer.current); timer.current = null }
          setPercent(100)
          const verified = bridge.verify?.(id, apk.sha256 ?? '') ?? 'ok'
          if (verified === 'ok') { setPhase('ready'); setError('') }
          else if (verified === 'unknown') { setPhase('ready'); setError('没有校验值，确认来源再装') }
          else { setPhase('idle'); setError('安装包校验失败，重试') }
        } else if (state.status === 'failed') {
          if (timer.current !== null) { window.clearInterval(timer.current); timer.current = null }
          setPhase('idle')
          setError('网络断开')
        }
      } catch { /* 原生进度还没准备好，下一轮再读 */ }
    }, 800)
  }

  const install = () => {
    if (!bridge?.install || !downloadId) return
    const code = bridge.install(downloadId)
    if (code === 'ok') { setPhase('ready'); setError('') }
    else if (code === 'permission') { setPhase('permission'); setError('') }
    else { setError('安装包不见了，重下') }
  }

  return <div
    className={`update-mask${mustUpdate ? ' is-forced' : ''}`}
    role="dialog"
    aria-modal="true"
    aria-label={mustUpdate ? '必须更新' : '检查更新'}
    onClick={event => { if (!mustUpdate && event.target === event.currentTarget) close() }}
  >
    <div className="update-card">
      {checking ? <div className="update-state"><span className="update-spinner" />检查中…</div> : hasUpdate && latest ? <>
        <div className="update-top">
          <span className={`update-tag${mustUpdate ? ' is-required' : ''}`}>{mustUpdate ? '必须更新' : '新版本'}</span>
          {sizeText && <span className="update-size">{sizeText}</span>}
        </div>
        <h2 className="update-title">发现新版本</h2>
        <p className="update-versions"><span>v{__APP_VERSION__}</span><i>→</i><b>v{latest.version}</b></p>
        {notes.length > 0 && <ul className="update-notes">{notes.map((line, index) => <li key={`${index}-${line.slice(0, 8)}`}>{line}</li>)}</ul>}
        {error && <p className="update-error">{error}</p>}
        {phase === 'downloading'
          ? <button type="button" className="update-primary is-busy" disabled>正在下载 {percent}%</button>
          : phase === 'ready' || phase === 'permission'
            ? <button type="button" className="update-primary" onClick={install}>继续安装</button>
            : canDownload
              ? <button type="button" className="update-primary" onClick={startDownload}>下载并安装</button>
              : latest.releaseUrl
                ? <a className="update-primary" href={latest.releaseUrl} target="_blank" rel="noreferrer">浏览器打开</a>
                : null}
        {!mustUpdate && <button type="button" className="update-later" onClick={close}>稍后</button>}
      </> : latest && !hasUpdate ? <>
        <h2 className="update-title">已是最新版本</h2>
        <p className="update-versions"><b>v{__APP_VERSION__}</b></p>
        {mustUpdate ? <>
          <button type="button" className="update-primary" onClick={() => void runCheck()}>重试</button>
          <button type="button" className="update-later" onClick={exitApp}>退出应用</button>
        </> : <button type="button" className="update-later" onClick={close}>关闭</button>}
      </> : <>
        <h2 className="update-title">检查失败</h2>
        <p className="update-error">{result?.error || error || '网络不可用'}</p>
        <button type="button" className="update-primary" onClick={() => void runCheck()}>重试</button>
        {mustUpdate
          ? <button type="button" className="update-later" onClick={exitApp}>退出应用</button>
          : <button type="button" className="update-later" onClick={close}>稍后</button>}
      </>}
    </div>
  </div>
}
