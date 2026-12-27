/**
 * 设置页「多设备同步（局域网）」面板：
 * - 电脑端（Windows 桌面 U资料）：显示内置同步服务地址、生成 6 位配对码、绑定本机并同步；
 * - 手机端：填电脑地址 + 配对码 → 配对并同步；之后可随时「立即同步」或解除配对。
 */
import { useCallback, useEffect, useState } from 'react'
import { runCloudSyncNow } from '../lib/cloud/cloudSyncRunner'
import {
  bindSelfAndSync, fetchLanInfo, formatSyncReport, generatePairCode, isDesktopApp, pairWithComputer,
  syncErrorMessage, syncStatusText, unpairComputer, type LanSyncInfo,
} from '../lib/lanSync'

export function DeviceSyncPanel() {
  const desktop = isDesktopApp()
  const [info, setInfo] = useState<LanSyncInfo | null>(null)
  const [code, setCode] = useState('')
  const [base, setBase] = useState(() => syncStatusText().baseUrl)
  const [codeInput, setCodeInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')
  const [paired, setPaired] = useState(() => syncStatusText().paired)

  const refresh = useCallback(async () => {
    if (!desktop) return
    const next = await fetchLanInfo()
    setInfo(next)
  }, [desktop])

  useEffect(() => { void refresh() }, [refresh])

  const copyAddress = async () => {
    const url = info?.urls?.[0] || ''
    if (!url) return
    try {
      await navigator.clipboard.writeText(url)
      setMsg(`已复制电脑地址：${url}，发到手机即可粘贴`)
    } catch {
      setMsg(`请手动记下电脑地址：${url}`)
    }
  }

  const makeCode = async () => {
    if (busy) return
    setBusy(true)
    setMsg('')
    try {
      const res = await generatePairCode()
      setCode(res.code)
      setMsg(`配对码已生成，5 分钟内有效，只能用一次；输错密码重来即可`)
      void refresh()
    } catch (err) {
      setMsg(`生成配对码失败：${syncErrorMessage(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const syncNow = async (prefix: string) => {
    const report = await runCloudSyncNow()
    setMsg(`${prefix}${formatSyncReport(report)}`)
    setPaired(syncStatusText().paired)
    setBase(syncStatusText().baseUrl)
  }

  const doSelfSync = async () => {
    if (busy) return
    setBusy(true)
    setMsg('正在连本机同步服务并同步…')
    try {
      const report = await bindSelfAndSync()
      setMsg(formatSyncReport(report))
      setPaired(true)
      setBase(syncStatusText().baseUrl)
    } catch (err) {
      setMsg(`同步未完成：${syncErrorMessage(err)}（本地数据不受影响，下次重试不会丢）`)
    } finally {
      setBusy(false)
    }
  }

  const doResync = async () => {
    if (busy) return
    setBusy(true)
    setMsg('同步中…')
    try {
      await syncNow('')
    } catch (err) {
      setMsg(`同步未完成：${syncErrorMessage(err)}（本地数据不受影响，下次重试不会丢）`)
    } finally {
      setBusy(false)
    }
  }

  const doPair = async () => {
    if (busy) return
    setBusy(true)
    setMsg('正在配对并同步…')
    try {
      const res = await pairWithComputer(base, codeInput, '安卓手机')
      setPaired(true)
      setCodeInput('')
      setBase(res.baseUrl)
      await syncNow('已连上电脑，')
    } catch (err) {
      setMsg(`配对未完成：${syncErrorMessage(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const doUnpair = () => {
    unpairComputer()
    setPaired(false)
    setBase('')
    setCodeInput('')
    setCode('')
    setMsg('已解除配对：这台设备不再连电脑同步，本地数据保留')
  }

  if (desktop) {
    const lanUrls = (info?.urls || []).filter(u => !u.includes('127.0.0.1'))
    const phones = (info?.devices || []).filter(d => d.id !== 'dev-self')
    return <div className="settings-group">
      <p className="settings-title">多设备同步（局域网）</p>
      <div className="settings-row">
        <span className="settings-row-text">
          <b>电脑同步服务</b>
          <span className="settings-note">{info?.running ? `已启动，端口 ${info.port}，共 ${info.itemCount} 条同步数据` : '未启动（仅桌面客户端可用；手机请连电脑）'}</span>
        </span>
        <span className="settings-tag">{info?.running ? '运行中' : '未启动'}</span>
      </div>
      {info?.running && <div className="settings-row settings-row-stack">
        <span className="settings-row-text">
          <b>手机填这个地址</b>
          <span className="settings-note">{lanUrls.length ? lanUrls.join(' 或 ') : '没检测到局域网 IP，确认电脑已连 Wi-Fi/网线'}</span>
        </span>
        <div className="settings-chips">
          <button type="button" className="settings-chip" disabled={!lanUrls.length} onClick={() => void copyAddress()}>复制电脑地址</button>
          <button type="button" className="settings-chip" disabled={busy} onClick={() => void makeCode()}>生成配对码</button>
        </div>
        {code && <span className="settings-row-text"><b style={{ fontSize: 26, letterSpacing: 4 }}>{code}</b><span className="settings-note">在手机「设置 → 多设备同步」里填上面的电脑地址和这 6 位数字，5 分钟内有效、只能用一次</span></span>}
      </div>}
      {info?.running && <div className="settings-row settings-row-stack">
        <span className="settings-row-text">
          <b>已配对的手机</b>
          <span className="settings-note">{phones.length ? phones.map(d => d.name).join('、') : '还没有手机配对过'}</span>
        </span>
        <div className="settings-chips">
          <button type="button" className="settings-chip" disabled={busy} onClick={() => void doSelfSync()}>{paired ? '本机立即同步' : '绑定本机并同步'}</button>
        </div>
      </div>}
      {msg && <div className="settings-row"><span className="settings-row-text"><span className="settings-note" role="status">{msg}</span></span></div>}
    </div>
  }

  return <div className="settings-group">
    <p className="settings-title">多设备同步（局域网）</p>
    <div className="settings-row settings-row-stack">
      <span className="settings-row-text">
        <b>电脑地址</b>
        <span className="settings-note">{paired ? `已配对：${base}` : '在电脑上打开 U资料 → 设置 → 多设备同步，填那里显示的 http://192.168.x.x:39745'}</span>
      </span>
      {!paired && <input
        className="settings-input"
        value={base}
        onChange={e => setBase(e.target.value)}
        placeholder="例如 192.168.1.101:39745"
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        aria-label="电脑地址"
      />}
    </div>
    {!paired && <div className="settings-row settings-row-stack">
      <span className="settings-row-text">
        <b>配对码</b>
        <span className="settings-note">电脑上点「生成配对码」后显示的 6 位数字</span>
      </span>
      <input
        className="settings-input"
        value={codeInput}
        onChange={e => setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
        placeholder="6 位数字"
        inputMode="numeric"
        maxLength={6}
        aria-label="配对码"
      />
      <div className="settings-chips">
        <button type="button" className="settings-chip active" disabled={busy || !base.trim() || codeInput.length !== 6} onClick={() => void doPair()}>配对并同步</button>
      </div>
    </div>}
    {paired && <div className="settings-row settings-row-stack">
      <div className="settings-chips">
        <button type="button" className="settings-chip active" disabled={busy} onClick={() => void doResync()}>立即同步</button>
        <button type="button" className="settings-chip" disabled={busy} onClick={doUnpair}>解除配对</button>
      </div>
    </div>}
    {msg && <div className="settings-row"><span className="settings-row-text"><span className="settings-note" role="status">{msg}</span></span></div>}
  </div>
}