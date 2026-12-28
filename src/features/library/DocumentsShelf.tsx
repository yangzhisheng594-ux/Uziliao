import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronLeft, ChevronRight, MoreHorizontal, Plus, Search, Trash2, Upload, X } from 'lucide-react'
import type { DocumentRecord, ShelfRecord } from '../../lib/storage'
import { askConfirm } from '../../lib/uiConfirm'
import { nextGridCols, useGridCols } from '../../lib/gridDensity'
import { PAPER_DOCS } from '../../lib/paperBank'
import { ShelfTabs } from '../../ShelfTabs'
import type { ViewMode } from './libraryUtils'
import { flagOrder, formatSize } from './libraryUtils'
import { DocumentTile } from './DocumentTile'
import { EmptyState } from './EmptyState'
import { useGridReorder } from './useGridReorder'

export function DocumentsShelf({ documents, shelves, mode, onMode, onOpen, onToggleStar, onLongPress, onMenuClose, search, onSearch, onImport, onBatchTrash, selectRequest, onSelectRequestDone, onCreateCollection, onDeleteCollection, onAddToCollection, onImportToCollection }: { documents: DocumentRecord[]; shelves: ShelfRecord[]; mode: ViewMode; onMode: (mode: ViewMode) => void; onOpen: (document: DocumentRecord) => void; onToggleStar: (document: DocumentRecord) => void; onLongPress: (document: DocumentRecord, x: number, y: number) => void; onMenuClose: () => void; search: string; onSearch: (value: string) => void; onImport: () => void; onBatchTrash: (documents: DocumentRecord[]) => Promise<void>; selectRequest?: string | null; onSelectRequestDone?: () => void; onCreateCollection: () => void; onDeleteCollection: (shelf: ShelfRecord) => void; onAddToCollection: (shelfId: string, ids: string[]) => Promise<void>; onImportToCollection: (shelfId: string) => void }) {
  const [activeCourse, setActiveCourse] = useState('全部')
  const [activeCollection, setActiveCollection] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [pickerQuery, setPickerQuery] = useState('')
  const [pickerPicked, setPickerPicked] = useState<string[]>([])
  const [pickerBusy, setPickerBusy] = useState(false)
  // 资料库和书架共用同一档列数
  const [gridCols, setGridCols] = useGridCols()
  // 多选删除：只走「移入最近删除」，不给永久删除开后门
  const [selectMode, setSelectMode] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  // 长按菜单里的「多选」把目标 id 带进来，进页面就选中那一份
  useEffect(() => {
    if (!selectRequest) return
    setSelectMode(true)
    setPicked([selectRequest])
    onSelectRequestDone?.()
  }, [selectRequest, onSelectRequestDone])
  const currentCollection = shelves.find(shelf => shelf.id === activeCollection) ?? null
  // 进入资料集后，课程分类、拖拽、空状态都只针对这一叠资料。
  const collectionDocuments = useMemo(() => activeCollection ? documents.filter(document => document.shelfIds.includes(activeCollection)) : documents, [documents, activeCollection])
  const courses = useMemo(() => [...new Set(collectionDocuments.map(document => document.course).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN')), [collectionDocuments])
  useEffect(() => { if (activeCourse !== '全部' && !courses.includes(activeCourse)) setActiveCourse('全部') }, [activeCourse, courses])
  // 资料集被删掉时，别把页面卡在一个不存在的分组里。
  useEffect(() => { if (activeCollection && !shelves.some(shelf => shelf.id === activeCollection)) setActiveCollection(null) }, [activeCollection, shelves])
  const docRef = useRef(documents)
  docRef.current = documents
  const drag = useGridReorder(!selectMode, {
    onMenu: (id, x, y) => { const found = docRef.current.find(document => document.id === id); if (found) onLongPress(found, x, y) },
    onMenuClose,
  })
  const visible = useMemo(() => [...collectionDocuments].sort((a, b) => {
    const manual = drag.orderIndex(a.id) - drag.orderIndex(b.id)
    const flag = flagOrder(b) - flagOrder(a)
    // 只有置顶压过手动顺序；收藏不参与排序。
    return flag || manual || (a.course || '个人资料').localeCompare(b.course || '个人资料', 'zh-CN') || b.importedAt - a.importedAt
  }).filter(document => activeCourse === '全部' || document.course === activeCourse), [collectionDocuments, activeCourse, drag.orderIndex])
  const exitSelect = () => { setSelectMode(false); setPicked([]) }
  const togglePick = (document: DocumentRecord) => setPicked(previous => previous.includes(document.id) ? previous.filter(id => id !== document.id) : [...previous, document.id])
  const collectionCount = (shelf: ShelfRecord) => documents.filter(document => document.shelfIds.includes(shelf.id)).length
  const openPicker = () => { setPickerQuery(''); setPickerPicked([]); setPickerOpen(true) }
  const pickerDocuments = useMemo(() => {
    const keyword = pickerQuery.trim().toLowerCase()
    return documents.filter(document => !activeCollection || !document.shelfIds.includes(activeCollection)).filter(document => !keyword || document.name.toLowerCase().includes(keyword) || document.course.toLowerCase().includes(keyword))
  }, [documents, activeCollection, pickerQuery])
  const confirmPicker = async () => {
    if (!activeCollection || !pickerPicked.length || pickerBusy) return
    setPickerBusy(true)
    try {
      await onAddToCollection(activeCollection, pickerPicked)
      setPickerOpen(false)
      setPickerPicked([])
    } finally {
      setPickerBusy(false)
    }
  }
  const openCollection = (shelf: ShelfRecord | null) => {
    setActiveCollection(shelf?.id ?? null)
    setActiveCourse('全部')
  }
  // 资料集/选集弹层里的系统返回：先关选集弹层 → 再退回「全部资料」→ 再按一次才离开资料库
  useEffect(() => {
    const onBack = (event: Event) => {
      if (pickerOpen) { event.preventDefault(); setPickerOpen(false); return }
      if (selectMode) { event.preventDefault(); exitSelect(); return }
      if (activeCollection) { event.preventDefault(); setActiveCollection(null); setActiveCourse('全部') }
    }
    window.addEventListener('library-back', onBack)
    return () => window.removeEventListener('library-back', onBack)
  }, [pickerOpen, selectMode, activeCollection])
  const runBatchTrash = async () => {
    const targets = visible.filter(document => picked.includes(document.id))
    if (!targets.length || batchBusy) return
    if (!(await askConfirm('移入最近删除', `选中的 ${targets.length} 份资料会移入最近删除，可以在那里恢复。`))) return
    setBatchBusy(true)
    try { await onBatchTrash(targets); exitSelect() } finally { setBatchBusy(false) }
  }
  return <section className={`documents-shelf reference-library${selectMode ? ' is-selecting' : ''}`}>
    <div className="mobile-home-search"><Search size={18} /><input value={search} maxLength={100} onChange={event => onSearch(event.target.value)} placeholder="搜索资料" aria-label="搜索资料" /><button type="button" className="home-search-add" aria-label="导入资料" onClick={onImport}><Plus size={22} strokeWidth={1.6} /></button></div>
    <div className="reference-library-heading"><div><h1>资料库</h1></div><span className="reference-library-count">{documents.length} 份资料</span></div>
    {!selectMode && <ShelfTabs current="documents" />}
    <div className="library-collections">
      <button type="button" className={`library-collections-master${activeCollection ? '' : ' is-current'}`} onClick={() => openCollection(null)} aria-label="查看全部资料">
        <span className="library-collections-art" aria-hidden="true"><i /><i /><i /><u /></span>
        <span className="library-collections-copy"><strong>全部资料</strong><em>{documents.length} 份资料 · {PAPER_DOCS.length} 套真题 · {shelves.length} 个资料集</em></span>
        <ChevronRight size={18} />
      </button>
      {activeCollection ? <div className="library-collections-inside">
        <button type="button" className="library-collections-back" onClick={() => openCollection(null)}><ChevronLeft size={13} />全部资料</button>
        <div className="library-collections-inside-title"><span>{currentCollection?.name}</span><button type="button" className="library-collections-add" onClick={openPicker}><Plus size={13} />添加资料</button></div>
      </div> : <div className="library-collections-branches">
        <div className="library-collections-branch-head"><span>资料集</span><button type="button" onClick={onCreateCollection}><Plus size={13} />新建</button></div>
        <div className="library-collections-branch-row">
          {shelves.map((shelf, index) => <div className="library-collections-branch-wrap" key={shelf.id}>
            <button type="button" className="library-collections-branch" onClick={() => openCollection(shelf)}>
              <span className="library-collections-branch-art" data-tone={index % 6} aria-hidden="true"><i /><b>{shelf.name.slice(0, 1)}</b><u /></span>
              <strong>{shelf.name}</strong>
              <small>{collectionCount(shelf)} 份资料</small>
            </button>
            <button type="button" className="library-collections-branch-more" aria-label={`删除${shelf.name}`} onClick={() => onDeleteCollection(shelf)}><MoreHorizontal size={14} /></button>
          </div>)}
          <button type="button" className="library-collections-new" onClick={onCreateCollection}><span><Plus size={17} /></span><b>新建资料集</b></button>
        </div>
      </div>}
    </div>
    {courses.length > 0 && <div className="reference-category-tabs" role="tablist" aria-label="课程分类"><button type="button" className={activeCourse === '全部' ? 'active' : ''} role="tab" aria-selected={activeCourse === '全部'} onClick={() => setActiveCourse('全部')}>全部</button>{courses.map(course => <button type="button" key={course} className={activeCourse === course ? 'active' : ''} role="tab" aria-selected={activeCourse === course} onClick={() => setActiveCourse(course)}>{course}</button>)}</div>}
    {selectMode && createPortal(<div className="select-action-bar">
      <button type="button" className="text-button" onClick={() => setPicked(picked.length === visible.length ? [] : visible.map(document => document.id))}>{picked.length === visible.length ? '取消全选' : '全选'}</button>
      <span>已选 {picked.length} 份</span>
      <button type="button" className="button button-secondary" onClick={exitSelect}>退出</button>
      <button type="button" className="button button-danger" disabled={!picked.length || batchBusy} onClick={() => void runBatchTrash()}><Trash2 size={15} />{batchBusy ? '处理中…' : '删除'}</button>
    </div>, document.body)}
    {selectMode ? null : <div className="reference-library-tools"><span>{activeCourse === '全部' ? (activeCollection ? `资料集 · ${currentCollection?.name ?? ''}` : '全部课程') : activeCourse}</span><div className="view-switch" role="group" aria-label="排列与选择"><button type="button" className={mode === 'cover' ? 'active' : ''} onClick={() => onMode('cover')}>封面</button><button type="button" className={mode === 'grid' ? 'active' : ''} onClick={() => onMode('grid')}>网格</button><button type="button" className={mode === 'list' ? 'active' : ''} onClick={() => onMode('list')}>列表</button><button type="button" onClick={() => setSelectMode(true)}>选择</button></div><button type="button" className="grid-cols-chip" aria-label={`每行 ${gridCols} 个，点一下换一档`} onClick={() => setGridCols(nextGridCols(gridCols))}>{gridCols} 列</button></div>}
    {visible.length ? <div ref={drag.gridRef} className={`document-grid mode-${mode} reference-book-grid${drag.dragId ? ' is-dragging' : ''}`} style={mode === 'list' ? undefined : { gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }} {...drag.gridProps}>{visible.map((document, index) => <DocumentTile key={document.id} document={document} index={index} onOpen={selectMode ? togglePick : d => drag.handleOpen(d, onOpen)} onToggleStar={onToggleStar} onLongPress={selectMode ? () => undefined : onLongPress} selectMode={selectMode} selected={picked.includes(document.id)} dragManaged={!selectMode} isDragging={drag.dragId === document.id} />)}{!selectMode && <button type="button" className="reference-add-book" onClick={activeCollection ? openPicker : onImport} aria-label={activeCollection ? '添加已有资料' : '添加资料'}><Plus size={30} strokeWidth={1.3} /><span>{activeCollection ? '添加已有资料' : '添加资料'}</span></button>}</div> : <EmptyState title={search ? '没找到相关资料' : activeCollection ? '这个资料集还没有资料' : activeCourse === '全部' ? '还没有资料' : '这门课还没有课件'} action={activeCollection ? () => { const id = activeCollection; setPickerOpen(false); onImportToCollection(id) } : onImport} />}
    {pickerOpen && activeCollection && createPortal(<div className="library-collection-picker-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setPickerOpen(false) }}>
      <div className="library-collection-picker" role="dialog" aria-modal="true" aria-label="添加资料到资料集">
        <div className="library-collection-picker-head"><div><b>添加到「{currentCollection?.name}」</b></div><button type="button" aria-label="关闭" onClick={() => setPickerOpen(false)}><X size={17} /></button></div>
        <button type="button" className="library-collection-import-btn" onClick={() => { const id = activeCollection; setPickerOpen(false); if (id) onImportToCollection(id) }}><Upload size={15} />从手机导入新资料</button>
        <label className="library-collection-picker-search"><Search size={15} /><input value={pickerQuery} maxLength={100} aria-label="搜索资料名或课程" onChange={event => setPickerQuery(event.target.value)} placeholder="搜索资料名或课程" /></label>
        <div className="library-collection-picker-list">{pickerDocuments.length ? pickerDocuments.map(document => {
          const picked = pickerPicked.includes(document.id)
          return <button type="button" key={document.id} className={`library-collection-pick${picked ? ' is-picked' : ''}`} onClick={() => setPickerPicked(previous => previous.includes(document.id) ? previous.filter(id => id !== document.id) : [...previous, document.id])}>
            <span className="library-collection-pick-mark" aria-hidden="true">{document.extension.slice(0, 4).toUpperCase() || 'FILE'}</span>
            <span className="library-collection-pick-main"><b>{document.name}</b><small>{document.course || '未分类'} · {formatSize(document.size)}</small></span>
            <span className="library-collection-pick-check" aria-hidden="true"><Check size={12} /></span>
          </button>
        }) : <div className="library-collection-picker-empty">{pickerQuery ? '没找到资料' : '资料库里还没有可添加的文件，直接点上方「从手机导入新资料」'}</div>}</div>
        <div className="library-collection-picker-foot"><button type="button" className="button button-secondary" onClick={() => setPickerOpen(false)}>取消</button><button type="button" className="button button-primary" disabled={!pickerPicked.length || pickerBusy} onClick={() => void confirmPicker()}>{pickerBusy ? '加入中…' : `加入 ${pickerPicked.length} 份`}</button></div>
      </div>
    </div>, document.body)}
  </section>
}
