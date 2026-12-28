import { useState } from 'react'
import { Check, Plus, Search, X } from 'lucide-react'
import { countLocalDocs, filterLocalDocs, localDocExt, type LocalDocTab } from '../../lib/localDocs'
import { docKind, humanSize } from './libraryUtils'

export function LocalDocsDialog({ docs, loading, denied, initialTab, onClose, onImport }: {
  docs: { name: string; path: string; size: number; mtime: number; ext: string }[]
  loading: boolean
  denied: boolean
  initialTab: LocalDocTab
  onClose: () => void
  onImport: (paths: string[]) => void
}) {
  const [tab, setTab] = useState<LocalDocTab>(initialTab)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const extOf = localDocExt
  const counts = countLocalDocs(docs)
  const visible = filterLocalDocs(docs, tab, query)
  const toggle = (path: string) => setSelected(existing => {
    const next = new Set(existing)
    if (next.has(path)) next.delete(path); else next.add(path)
    return next
  })
  const tabs: { id: LocalDocTab; label: string }[] = [
    { id: 'recent', label: '最近' }, { id: 'pdf', label: 'PDF' }, { id: 'word', label: 'Word' },
    { id: 'ppt', label: 'PPT' }, { id: 'sheet', label: '表格' }, { id: 'image', label: '图片' },
    { id: 'text', label: '文本' }, { id: 'all', label: '全部' }, { id: 'other', label: '其他' },
  ]
  return <div className="import-menu-backdrop local-docs-backdrop" onClick={event => { if (event.target === event.currentTarget) onClose() }}><div className="import-menu local-docs-menu" role="dialog" aria-modal="true">
    <div className="import-menu-title"><b>手机里的文档</b><button type="button" className="icon-button" aria-label="关闭" onClick={onClose}><X size={20} /></button></div>
    {loading && <p className="local-docs-note">正在扫描手机存储…</p>}
    {denied && <div className="local-docs-note"><p>系统还没给「所有文件访问权限」，给了才能直接列文件。</p><button type="button" className="button button-primary" onClick={() => (window as unknown as { LocalFiles?: { requestAccess: () => void } }).LocalFiles?.requestAccess()}>去设置里打开</button></div>}
    {!loading && !denied && docs.length === 0 && <p className="local-docs-note">没扫到文档。照片、PDF、Word、Excel、PPT、txt 都在扫描范围里。</p>}
    {!loading && !denied && docs.length > 0 && <>
      <div className="local-docs-tabs" role="tablist" aria-label="按格式筛选">{tabs.map(item => <button type="button" key={item.id} role="tab" aria-selected={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => setTab(item.id)}>{item.label}<small>{counts[item.id]}</small></button>)}</div>
      <div className="local-docs-search"><Search size={16} /><input value={query} maxLength={100} onChange={event => setQuery(event.target.value)} placeholder="搜文件名" aria-label="搜索文件名" />{query && <button type="button" aria-label="清空搜索" onClick={() => setQuery('')}><X size={15} /></button>}</div>
      <div className="local-docs-bar"><span>共 {visible.length} 个{selected.size ? ` · 已选 ${selected.size}` : ''}</span>{visible.length > 0 && <button type="button" onClick={() => setSelected(existing => { const next = new Set(existing); const allOn = visible.every(file => next.has(file.path)); visible.forEach(file => { if (allOn) next.delete(file.path); else next.add(file.path) }); return next })}>{visible.every(file => selected.has(file.path)) ? '取消全选' : '全选这些'}</button>}</div>
      {visible.length === 0 && <p className="local-docs-note">这个筛选下没有文件。</p>}
      {visible.length > 0 && <ul className="local-docs-list">{visible.map(file => {
        const ext = extOf(file)
        const on = selected.has(file.path)
        return <li key={file.path} className={on ? 'on' : ''}><button type="button" onClick={() => toggle(file.path)}><span className={`local-doc-icon kind-${docKind(ext)}`}>{(ext || 'file').slice(0, 4).toUpperCase()}</span><span className="local-doc-meta"><b>{file.name}</b><small>{humanSize(file.size)} · {new Date(file.mtime).toLocaleDateString('zh-CN')}</small></span>{on ? <Check size={18} className="local-doc-check" /> : <Plus size={18} className="local-doc-chevron" />}</button></li>
      })}</ul>}
      <div className="local-docs-footer"><button type="button" className="button button-secondary" onClick={onClose}>取消</button><button type="button" className="button button-primary" disabled={!selected.size} onClick={() => onImport([...selected])}>导入选中{selected.size ? `（${selected.size}）` : ''}</button></div>
    </>}
  </div></div>
}
