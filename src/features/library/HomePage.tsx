import { useRef, useState } from 'react'
import { BookOpen, Grid2X2, List, Plus, Search } from 'lucide-react'
import type { DocumentRecord, ShelfRecord } from '../../lib/storage'
import { setCoverPreloadEnabled, useCoverPreload } from '../../lib/coverPrefs'
import { nextGridCols, useGridCols } from '../../lib/gridDensity'
import { ShelfTabs } from '../../ShelfTabs'
import type { ViewMode } from './libraryUtils'
import { flagOrder } from './libraryUtils'
import { DocumentSelectionBar } from './DocumentSelectionBar'
import { DocumentTile } from './DocumentTile'
import { useDocumentSelection } from './useDocumentSelection'
import { useGridReorder } from './useGridReorder'

export function HomePage({ documents, shelves, mode, onMode, search, onSearch, onImport, onOpen, onToggleStar, onLongPress, onMenuClose, onBatchTrash, selectRequest, onSelectRequestDone }: {
  documents: DocumentRecord[]; shelves: ShelfRecord[]; mode: ViewMode; onMode: (mode: ViewMode) => void; search: string; onSearch: (value: string) => void; onImport: () => void; onOpen: (document: DocumentRecord) => void; onToggleStar: (document: DocumentRecord) => void; onLongPress: (document: DocumentRecord, x: number, y: number) => void; onMenuClose: () => void; onBatchTrash: (documents: DocumentRecord[]) => Promise<void>; selectRequest?: string | null; onSelectRequestDone?: () => void
}) {
  const [sort, setSort] = useState<'default' | 'progress' | 'name' | 'category'>('default')
  const [gridCols, setGridCols] = useGridCols()
  const preloadCovers = useCoverPreload()
  const [activeShelf, setActiveShelf] = useState<string | null>(null)
  const selection = useDocumentSelection({ onBatchTrash, selectRequest, onSelectRequestDone })
  const docRef = useRef(documents)
  docRef.current = documents
  const drag = useGridReorder(sort === 'default' && !selection.selectMode, {
    onMenu: (id, x, y) => { const found = docRef.current.find(document => document.id === id); if (found) onLongPress(found, x, y) },
    onMenuClose,
  })
  const visible = documents.filter(document => !activeShelf || document.shelfIds.includes(activeShelf)).sort((a, b) => {
    if (sort === 'progress') return b.progress - a.progress || b.importedAt - a.importedAt
    if (sort === 'name') return a.name.localeCompare(b.name, 'zh-CN')
    if (sort === 'category') return (a.course || '个人资料').localeCompare(b.course || '个人资料', 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN')
    // 只有「置顶」会排到最前；收藏只是打个星标，不动位置。
    return (flagOrder(b) - flagOrder(a)) || drag.orderIndex(a.id) - drag.orderIndex(b.id) || b.importedAt - a.importedAt
  })
  const sortOptions: { id: typeof sort; label: string }[] = [
    { id: 'default', label: '默认' }, { id: 'progress', label: '进度' }, { id: 'name', label: '书名' }, { id: 'category', label: '分类' },
  ]
  return <section className="home-page weread-home">
    <div className="mobile-home-search"><Search size={18} /><input value={search} maxLength={100} onChange={event => onSearch(event.target.value)} placeholder="搜索书名、作者或笔记" aria-label="搜索资料" /><button type="button" className="home-search-add" aria-label="导入资料" onClick={onImport}><Plus size={22} strokeWidth={1.6} /></button></div>
    {!selection.selectMode && <ShelfTabs current="home" />}
    <div className="shelf-home-heading"><div><h1>书架</h1><p>{documents.length} 份资料 · {shelves.length} 个分类</p></div><button type="button" className="icon-button shelf-add" aria-label="导入资料" title="导入资料" onClick={onImport}><Plus size={22} /></button></div>
    <div className="book-sort-row">
      <div className="book-sort-tabs" role="tablist" aria-label="书架排序">{sortOptions.map(option => <button type="button" key={option.id} className={sort === option.id ? 'active' : ''} role="tab" aria-selected={sort === option.id} onClick={() => setSort(option.id)}>{option.label}</button>)}</div>
      <div className="home-view-switch" role="group" aria-label="书架工具">
        <button type="button" title={preloadCovers ? '已开启预加载封面，点一下关闭' : '预加载封面'} aria-label="预加载封面" aria-pressed={preloadCovers} className={preloadCovers ? 'active' : ''} onClick={() => setCoverPreloadEnabled(!preloadCovers)}><BookOpen size={16} /></button>
        <button type="button" title="网格视图" aria-label="网格视图" className={mode === 'grid' || mode === 'cover' ? 'active' : ''} onClick={() => onMode('grid')}><Grid2X2 size={16} /></button>
        <button type="button" title="列表视图" aria-label="列表视图" className={mode === 'list' ? 'active' : ''} onClick={() => onMode('list')}><List size={16} /></button>
        <button type="button" className="grid-cols-chip" aria-label={`每行 ${gridCols} 个，点一下换一档`} onClick={() => setGridCols(nextGridCols(gridCols))}>{gridCols} 列</button>
      </div>
    </div>
    {sort === 'category' && shelves.length > 0 && <div className="home-shelf-tabs"><button type="button" className={!activeShelf ? 'active' : ''} onClick={() => setActiveShelf(null)}>全部</button>{shelves.map(shelf => <button type="button" key={shelf.id} className={activeShelf === shelf.id ? 'active' : ''} onClick={() => setActiveShelf(activeShelf === shelf.id ? null : shelf.id)}>{shelf.name}</button>)}</div>}
    {selection.selectMode && <DocumentSelectionBar visible={visible} selection={selection} />}
    {visible.length > 0 ? <div ref={drag.gridRef} className={`weread-book-grid mode-${mode}${drag.dragId ? ' is-dragging' : ''}${selection.selectMode ? ' is-selecting' : ''}`} style={mode === 'list' ? undefined : { gridTemplateColumns: `repeat(${gridCols}, minmax(0, 1fr))` }} {...drag.gridProps}>{visible.map((document, index) => <DocumentTile key={document.id} document={document} index={index} onOpen={selection.selectMode ? selection.togglePick : d => drag.handleOpen(d, onOpen)} onToggleStar={onToggleStar} onLongPress={selection.selectMode ? undefined : onLongPress} selectMode={selection.selectMode} selected={selection.picked.includes(document.id)} dragManaged={sort === 'default' && !selection.selectMode} isDragging={drag.dragId === document.id} />)}{!selection.selectMode && <button type="button" className="book-add-tile" onClick={onImport} aria-label="添加资料"><Plus size={42} strokeWidth={1.2} /></button>}</div> : <div className="weread-empty"><BookOpen size={34} strokeWidth={1.3} /><b>{search ? '没找到相关资料' : '书架还没有书'}</b><button type="button" onClick={onImport}><Plus size={17} />添加资料</button></div>}
  </section>
}
