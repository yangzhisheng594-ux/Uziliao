/**
 * 设置页「资料共享（轻量上传）」面板：
 * - 浏览已通过审核的公开资料不需要登录；
 * - 上传资料需要先登录云账号，单个文件不超过 550KB，提交后进入管理员审核；
 * - 审核通过后才会出现在公开资料列表，未通过不会公开。
 */
import { useEffect, useState } from 'react'
import { CLOUD_API_BASE, CloudClient, cloudClient, readCloudToken, type CloudUpload } from '../lib/cloud/cloudClient'
import { isCloudAccountMode } from '../lib/cloud/cloudAccount'
import { syncErrorMessage } from '../lib/lanSync'

const MAX_UPLOAD_BYTES = 550 * 1024
const publicCloud = new CloudClient({ baseUrl: CLOUD_API_BASE })

function formatBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return ''
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}

function statusText(status: CloudUpload['status']): string {
  return status === 'approved' ? '已通过' : status === 'rejected' ? '已驳回' : '待审核'
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64 || '')
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

async function saveDownloadedFile(file: { fileName: string; mime: string; dataBase64: string }): Promise<void> {
  const bytes = base64ToBytes(file.dataBase64)
  const tauri = (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  if (tauri) {
    try {
      const [{ save }, { writeFile }] = await Promise.all([
        import('@tauri-apps/plugin-dialog'),
        import('@tauri-apps/plugin-fs'),
      ])
      const path = await save({ defaultPath: file.fileName || '资料文件' })
      if (!path) return
      await writeFile(path, bytes)
      return
    } catch {
      /* 系统保存框不可用时退回浏览器下载 */
    }
  }
  const buffer = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buffer).set(bytes)
  const blob = new Blob([buffer], { type: file.mime || 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = file.fileName || '资料文件'
  a.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export function CloudMaterialPanel() {
  const [loggedIn, setLoggedIn] = useState(() => isCloudAccountMode())
  const [publicList, setPublicList] = useState<CloudUpload[]>([])
  const [publicLoading, setPublicLoading] = useState(true)
  const [publicError, setPublicError] = useState('')
  const [myList, setMyList] = useState<CloudUpload[]>([])
  const [title, setTitle] = useState('')
  const [note, setNote] = useState('')
  const [file, setFile] = useState<{ name: string; mime: string; size: number; dataBase64: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState('')

  const loadPublic = async () => {
    setPublicLoading(true)
    setPublicError('')
    try {
      const data = await publicCloud.listPublicUploads()
      setPublicList(data.uploads || [])
    } catch (err) {
      setPublicError(syncErrorMessage(err))
    } finally {
      setPublicLoading(false)
    }
  }

  const loadMine = async () => {
    if (!isCloudAccountMode() || !readCloudToken()) return
    try {
      const data = await cloudClient.listMyUploads()
      setMyList(data.uploads || [])
    } catch {
      /* 我的上传加载失败不打断公开资料浏览 */
    }
  }

  useEffect(() => {
    void loadPublic()
    void loadMine()
    const refresh = () => {
      setLoggedIn(isCloudAccountMode())
      void loadMine()
      void loadPublic()
    }
    window.addEventListener('zlk-cloud-auth-changed', refresh)
    return () => window.removeEventListener('zlk-cloud-auth-changed', refresh)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const onPickFile = (picked: File | null | undefined) => {
    if (!picked) return
    if (picked.size > MAX_UPLOAD_BYTES) {
      setFile(null)
      setMsg(`文件 ${formatBytes(picked.size)} 超过 550KB 轻量上限，请压缩后再传`)
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const base64 = result.includes(',') ? result.slice(result.indexOf(',') + 1) : result
      setFile({ name: picked.name, mime: picked.type || 'application/octet-stream', size: picked.size, dataBase64: base64 })
      if (!title.trim()) setTitle(picked.name.replace(/\.[^.]+$/, ''))
      setMsg('')
    }
    reader.onerror = () => setMsg('读取文件失败，请重试')
    reader.readAsDataURL(picked)
  }

  const submitUpload = async () => {
    if (busy) return
    if (!isCloudAccountMode()) { setMsg('请先登录云账号再上传资料'); return }
    if (!title.trim()) { setMsg('请填写资料标题'); return }
    if (!file) { setMsg('请选择要上传的文件'); return }
    setBusy(true)
    setMsg('正在上传，等待服务器接收…')
    try {
      await cloudClient.createUpload({
        title: title.trim(),
        kind: 'material',
        fileName: file.name,
        mime: file.mime,
        dataBase64: file.dataBase64,
        note: note.trim(),
      })
      setTitle('')
      setNote('')
      setFile(null)
      setMsg('已提交审核；管理员通过后会出现在下方「公开资料」里')
      await loadMine()
    } catch (err) {
      setMsg(`上传未完成：${syncErrorMessage(err)}`)
    } finally {
      setBusy(false)
    }
  }

  const download = async (id: string) => {
    if (busy) return
    setBusy(true)
    setMsg('正在下载…')
    try {
      const data = await publicCloud.downloadPublicUpload(id)
      await saveDownloadedFile(data.upload)
      setMsg(`已保存：${data.upload.fileName}`)
    } catch (err) {
      setMsg(`下载未完成：${syncErrorMessage(err)}`)
    } finally {
      setBusy(false)
    }
  }

  return <div className="settings-group">
    <p className="settings-title">资料共享（轻量上传）</p>
    <div className="settings-row">
      <span className="settings-row-text">
        <b>公开资料</b>
        <span className="settings-note">只展示管理员审核通过的内容；不登录也能浏览和下载。单文件上限 550KB，大文件后续接对象存储。</span>
      </span>
      <button type="button" className="settings-chip" disabled={busy || publicLoading} onClick={() => void loadPublic()}>刷新</button>
    </div>
    {publicLoading && <div className="settings-row"><span className="settings-row-text"><span className="settings-note" role="status">正在加载公开资料…</span></span></div>}
    {!publicLoading && publicError && <div className="settings-row"><span className="settings-row-text"><span className="settings-note" role="status">公开资料加载失败：{publicError}</span></span></div>}
    {!publicLoading && !publicError && publicList.length === 0 && <div className="settings-row"><span className="settings-row-text"><span className="settings-note">还没有审核通过的公开资料。</span></span></div>}
    {publicList.length > 0 && <div style={{ maxHeight: 300, overflowY: 'auto' }}>
      {publicList.map(item => <div className="settings-row" key={item.id}>
        <span className="settings-row-text">
          <b>{item.title}</b>
          <span className="settings-note">
            {item.fileName ? `${item.fileName} · ${formatBytes(Number(item.size) || 0)}` : '资料'}
            {item.note ? ` · ${item.note}` : ''}
          </span>
        </span>
        <button type="button" className="settings-chip" disabled={busy} onClick={() => void download(item.id)}>下载</button>
      </div>)}
    </div>}

    <div className="settings-row settings-row-stack">
      <span className="settings-row-text">
        <b>上传资料（需要登录云账号）</b>
        <span className="settings-note">文件只在审核通过后公开展示；未通过不会公开。请勿上传含个人隐私或未授权的内容。</span>
      </span>
      {!loggedIn
        ? <span className="settings-note">登录云账号后可在上方「云同步（可选登录）」登录，再回来上传资料。</span>
        : <>
          <input
            className="settings-input"
            type="file"
            aria-label="选择资料文件"
            onChange={e => onPickFile(e.target.files?.[0])}
          />
          {file && <span className="settings-note">已选择：{file.name} · {formatBytes(file.size)}</span>}
          <input
            className="settings-input"
            value={title}
            onChange={e => setTitle(e.target.value)}
            placeholder="资料标题（必填）"
            maxLength={120}
            aria-label="资料标题"
          />
          <input
            className="settings-input"
            value={note}
            onChange={e => setNote(e.target.value)}
            placeholder="备注（可选，例如适用课程/版本）"
            maxLength={300}
            aria-label="资料备注"
          />
          <div className="settings-chips">
            <button type="button" className="settings-chip active" disabled={busy || !title.trim() || !file} onClick={() => void submitUpload()}>
              {busy ? '请稍候…' : '提交审核'}
            </button>
          </div>
        </>}
    </div>

    {loggedIn && myList.length > 0 && <div className="settings-row settings-row-stack">
      <span className="settings-row-text"><b>我的上传</b></span>
      <div style={{ maxHeight: 220, overflowY: 'auto', width: '100%' }}>
        {myList.map(item => <div className="settings-row" key={item.id}>
          <span className="settings-row-text">
            <b>{item.title}</b>
            <span className="settings-note">
              {statusText(item.status)}
              {item.reviewerNote ? ` · ${item.reviewerNote}` : ''}
              {item.fileName ? ` · ${item.fileName}` : ''}
            </span>
          </span>
          <span className="settings-tag">{statusText(item.status)}</span>
        </div>)}
      </div>
    </div>}

    {msg && <div className="settings-row"><span className="settings-row-text"><span className="settings-note" role="status">{msg}</span></span></div>}
  </div>
}