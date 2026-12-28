import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { ChevronLeft, FileText, Info, List, MessageCircle, MoreHorizontal, NotebookPen, Trash2, X } from 'lucide-react'
import type { DocumentRecord, NoteAnchor, NoteRecord, ShelfRecord } from '../../lib/storage'
import type { SearchLocator } from '../../lib/searchIndex'
import { useBackLayer } from '../../lib/backLayer'
import { isImageFile, isTextFile } from '../../lib/filetypes'
import { resolveRoute, type Route } from '../../lib/route'
import { epubCfiForBlock } from '../../lib/epubCfi'
import { showComingSoon } from '../../lib/comingSoon'
import { ErrorBoundary } from '../../ErrorBoundary'
import { OpeningOverlay } from '../../Loading'
import { PdfReader } from '../../PdfReader'
import { EpubReader } from '../../EpubReader'
import { OfficeReader } from '../../OfficeReader'
import { ReaderZoom } from '../../ReaderZoom'
import { formatDate, formatSize } from '../library/libraryUtils'

export function Reader({ document, shelves, notes, url, initialLocator, onClose, onTrash, onToggleShelf, onNewNote, onProgress }: { document: DocumentRecord; shelves: ShelfRecord[]; notes: NoteRecord[]; url: string; initialLocator?: SearchLocator | null; onClose: () => void; onTrash: () => void; onToggleShelf: (shelfId: string) => void; onNewNote: (anchor: NoteAnchor | null) => void; onProgress: (progress: number) => void }) {
  const [text, setText] = useState('')
  const [imageFailed, setImageFailed] = useState(false)
  // 用系统应用打开失败：以前直接 window.alert，安卓上又是一张「127.0.0.1 说…」；改成阅读器内的一行提示
  const [exportError, setExportError] = useState('')
  const [confirmTrash, setConfirmTrash] = useState(false)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [immersive, setImmersive] = useState(false)
  const [readerPanelTab, setReaderPanelTab] = useState<'page' | 'all' | 'outline'>('page')
  const toggleImmersive = () => setImmersive(current => {
    const next = !current
    if (next) setInspectorOpen(false)
    return next
  })
  const onReaderContentClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (pdfType) return
    const target = event.target as HTMLElement
    if (target.closest('button, a, input, textarea, select, label, [role="button"]')) return
    if (window.getSelection?.()?.toString().trim()) return
    toggleImmersive()
  }
  useEffect(() => { setImmersive(false) }, [document.id])
  // 阅读器内浮层：删除确认框、侧栏，返回键先收浮层，再轮到 App 关阅读器
  useBackLayer(confirmTrash || inspectorOpen, () => {
    if (confirmTrash) setConfirmTrash(false)
    else setInspectorOpen(false)
  })
  useEffect(() => {
    const host = window as unknown as { __readerExitImmersive?: () => boolean }
    host.__readerExitImmersive = () => {
      if (!immersive) return false
      setImmersive(false)
      return true
    }
    return () => { delete host.__readerExitImmersive }
  }, [immersive])
  useEffect(() => {
    if (!immersive) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      setImmersive(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [immersive])
  // W3 入口分派：Office/压缩包不进阅读器，改名的 Office 按魔数纠偏
  const [route, setRoute] = useState<Route | null>(null)
  useEffect(() => {
    let alive = true
    setRoute(null)
    void resolveRoute(document.blob, document.name)
      .then(next => { if (alive) setRoute(next) })
      .catch(() => { if (alive) setRoute({ target: 'external', reason: '分派失败', by: 'error' }) })
    return () => { alive = false }
  }, [document.blob, document.name])
  // 侧栏以前写死「还没有笔记」，写完笔记也看不见，这里按当前资料过滤真实笔记
  const documentNotes = notes.filter(note => note.documentId === document.id)
  const [pdfPage, setPdfPage] = useState(1)
  const [pdfTotal, setPdfTotal] = useState(0)
  const [epubChapter, setEpubChapter] = useState(0)
  const [epubBlock, setEpubBlock] = useState(0)
  const [textOffset, setTextOffset] = useState(0)
  const [jumpTarget, setJumpTarget] = useState<{ kind: 'pdf' | 'epub' | 'text'; value: number; token: number; relativeY?: number; cfi?: string } | null>(null)
  const [noteVersionNotice, setNoteVersionNotice] = useState('')
  const [locatorNotice, setLocatorNotice] = useState('')
  const readerContentRef = useRef<HTMLDivElement>(null)
  const pdfRelativeYRef = useRef(0)
  const [pdfRelativeY, setPdfRelativeY] = useState(0)
  const handlePdfPage = useCallback((page: number, total: number) => {
    setPdfPage(page)
    setPdfTotal(total)
  }, [])
  const handlePdfPosition = useCallback((relativeY: number) => {
    pdfRelativeYRef.current = relativeY
    setPdfRelativeY(relativeY)
  }, [])
  const handleEpubChapter = useCallback((chapter: number) => setEpubChapter(chapter), [])
  const handleEpubPosition = useCallback((chapter: number, block: number) => {
    setEpubChapter(chapter)
    setEpubBlock(block)
  }, [])
  useEffect(() => {
    setPdfPage(1); setPdfTotal(0); setPdfRelativeY(0); setEpubChapter(0); setEpubBlock(0); setTextOffset(0)
    pdfRelativeYRef.current = 0
  }, [document.id])
  useEffect(() => {
    setLocatorNotice('')
    if (!initialLocator) return
    if (initialLocator.kind === 'pdf') setJumpTarget(current => ({ kind: 'pdf', value: initialLocator.page, token: (current?.token ?? 0) + 1, relativeY: 0 }))
    else if (initialLocator.kind === 'epub') setJumpTarget(current => ({ kind: 'epub', value: initialLocator.chapter, token: (current?.token ?? 0) + 1, cfi: initialLocator.cfi }))
    else if (initialLocator.kind === 'text') setJumpTarget(current => ({ kind: 'text', value: initialLocator.offset, token: (current?.token ?? 0) + 1 }))
    else if (initialLocator.kind === 'office' && initialLocator.section) setLocatorNotice(`Office 预览暂不支持按节定位，已从头打开（原命中第 ${initialLocator.section} 节）`)
  }, [initialLocator])
  // 判定只看文件名 + 实际类型两条线，任何一个说「这是图」就当图渲染，
  // 避免安卓端 octet-stream 把照片打到文本分支变成乱码。
  const imageType = isImageFile(document.name, document.blob.type)
  // 不能只看扩展名：无扩展名/改名文件会被 resolveRoute 按文件头识别成 PDF，
  // 这里若还按 extension 判断，PDF 专属 padding/overflow 样式就不会挂上。
  const pdfType = (route?.target === 'viewer' && route.plugin === 'pdf') || (!route && document.extension === 'pdf')
  const textType = !imageType && !pdfType && isTextFile(document.name, document.blob.type)
  const textMode = textType || (route?.target === 'viewer' && route.plugin === 'text')
  // 文本阅读位置：滚动比例换算成字符偏移，供写入 text 锚点和回到原位置。
  useEffect(() => {
    if (!textMode || !text || !readerContentRef.current) return
    const scroller = readerContentRef.current.querySelector('.reader-zoom-viewport') as HTMLElement | null
    if (!scroller) return
    const report = () => {
      const range = Math.max(1, scroller.scrollHeight - scroller.clientHeight)
      const ratio = Math.max(0, Math.min(1, scroller.scrollTop / range))
      setTextOffset(Math.round(ratio * text.length))
    }
    report()
    scroller.addEventListener('scroll', report, { passive: true })
    return () => scroller.removeEventListener('scroll', report)
  }, [textMode, text, document.id])
  useEffect(() => {
    if (jumpTarget?.kind !== 'text' || !textMode || !text || !readerContentRef.current) return
    const scroller = readerContentRef.current.querySelector('.reader-zoom-viewport') as HTMLElement | null
    if (!scroller) return
    const ratio = Math.max(0, Math.min(1, (jumpTarget.value || 0) / Math.max(1, text.length)))
    scroller.scrollTop = ratio * Math.max(0, scroller.scrollHeight - scroller.clientHeight)
    setTextOffset(Math.round(ratio * text.length))
  }, [jumpTarget, textMode, text])
  const plugin = route?.target === 'viewer' ? route.plugin : null
  const currentAnchor: NoteAnchor | null = plugin === 'pdf'
    ? { kind: 'pdf', page: pdfPage, relativeRect: { x: 0, y: pdfRelativeY, w: 1, h: 0 }, fileHash: document.hash }
    : plugin === 'epub'
      ? { kind: 'epub', chapter: epubChapter, cfi: epubCfiForBlock(epubChapter, epubBlock), fileHash: document.hash }
      : plugin === 'text'
        ? { kind: 'text', offset: textOffset, fileHash: document.hash }
        : null
  const noteMatchesCurrentPage = (note: NoteRecord) => {
    const anchor = note.anchor
    if (!anchor) return false
    if (plugin === 'pdf') return anchor.kind === 'pdf' && anchor.page === pdfPage
    if (plugin === 'epub') return anchor.kind === 'epub' && anchor.chapter === epubChapter
    if (plugin === 'text') return anchor.kind === 'text' && Math.abs((anchor.offset ?? 0) - textOffset) <= 800
    return false
  }
  const visibleNotes = readerPanelTab === 'page' ? documentNotes.filter(noteMatchesCurrentPage) : documentNotes
  const noteAnchorLabel = (note: NoteRecord) => {
    const anchor = note.anchor
    if (!anchor) return ''
    if (anchor.kind === 'pdf') return `第 ${anchor.page ?? 1} 页`
    if (anchor.kind === 'epub') return `第 ${(anchor.chapter ?? 0) + 1} 节`
    return '正文'
  }
  const jumpToNote = (note: NoteRecord) => {
    const anchor = note.anchor
    if (!anchor) return
    setNoteVersionNotice(anchor.fileHash && anchor.fileHash !== document.hash ? '文件已换版：按旧版锚点定位，请核对内容位置。' : '')
    if (anchor.kind === 'pdf') setJumpTarget(current => ({ kind: 'pdf', value: anchor.page ?? 1, token: (current?.token ?? 0) + 1, relativeY: anchor.relativeRect?.y ?? 0 }))
    else if (anchor.kind === 'epub') setJumpTarget(current => ({ kind: 'epub', value: anchor.chapter ?? 0, token: (current?.token ?? 0) + 1, cfi: anchor.cfi }))
    else if (anchor.kind === 'text') setJumpTarget(current => ({ kind: 'text', value: anchor.offset ?? 0, token: (current?.token ?? 0) + 1 }))
  }
  const notePositionLabel = plugin === 'pdf' && pdfTotal ? `第 ${pdfPage} / ${pdfTotal} 页` : plugin === 'epub' ? `第 ${epubChapter + 1} 节` : plugin === 'text' ? '正文' : ''
  const [finished, setFinished] = useState(document.progress >= 100)
  useEffect(() => { if (document.progress >= 100) setFinished(true) }, [document.progress])
  useEffect(() => {
    let last = Date.now()
    const timer = window.setInterval(() => {
      const now = Date.now()
      if (globalThis.document.visibilityState === 'visible' && globalThis.document.hasFocus()) {
        const delta = Math.min(5, (now - last) / 1000)
        // 按书累计：每本单独记时长，「阅读时长」页才能一本书一行。
        const readSeconds = (key: string): Record<string, number> => {
          try {
            const parsed = JSON.parse(localStorage.getItem(key) || '{}')
            return parsed && typeof parsed === 'object' ? parsed as Record<string, number> : {}
          } catch { return {} }
        }
        // 存储被写脏成字符串时 `+` 会变成拼接（"abc"+5 → "abc5"），必须先归一成数字
        const num = (value: unknown): number => { const parsed = Number(value); return Number.isFinite(parsed) && parsed > 0 ? parsed : 0 }
        const byDoc = readSeconds('reading-seconds-by-doc')
        byDoc[document.id] = num(byDoc[document.id]) + delta
        try { localStorage.setItem('reading-seconds-by-doc', JSON.stringify(byDoc)) } catch { /* 隐私模式忽略 */ }
        // 原有按天统计保留，用于首页/我的总时长；只留最近 90 天，别让 localStorage 一年堆 365+ 键（B014）
        const date = new Date().toLocaleDateString('sv-SE')
        const stored = readSeconds('reading-seconds')
        stored[date] = num(stored[date]) + delta
        const cutoff = new Date(Date.now() - 89 * 86_400_000).toLocaleDateString('sv-SE')
        for (const key of Object.keys(stored)) {
          if (/^\d{4}-\d{2}-\d{2}$/.test(key) && key < cutoff) delete stored[key]
        }
        try { localStorage.setItem('reading-seconds', JSON.stringify(stored)) } catch { /* 隐私模式忽略 */ }
      }
      last = now
    }, 5000)
    return () => clearInterval(timer)
  }, [document.id])
  // 纯文本/图片阅读器没有分页，靠 reader-content 自己连续向下滚。
  // 以前这里会把上次 scrollTop 直接赋值，打开就跳到底部；已去掉自动跳转，
  // 只保留手动滚动，打开永远从开头看。
  const openExternal = async () => {
    try {
      const bridge = (window as unknown as { LibraryImport?: { beginExport: (name: string) => string; exportChunk: (id: string, data: string) => void; openExport: (id: string) => void } }).LibraryImport
      if (bridge) {
        const id = bridge.beginExport(document.name)
        // 分块读、分块 base64：不要一次性 arrayBuffer 整个文件，几百 MB 的课件会直接把 WebView 内存打爆。
        // 24576 是 3 的倍数，每块 base64 不会出现中间 padding。
        const CHUNK = 24576
        for (let offset = 0; offset < document.blob.size; offset += CHUNK) {
          const bytes = new Uint8Array(await document.blob.slice(offset, offset + CHUNK).arrayBuffer())
          bridge.exportChunk(id, btoa(String.fromCharCode(...bytes)))
        }
        bridge.openExport(id)
      } else {
        const anchor = globalThis.document.createElement('a'); anchor.href = url; anchor.download = document.name; anchor.click()
      }
    } catch (error) { setExportError(`用系统应用打开失败：${String(error)}。可以先在「文件」里找「下载」，或换一个阅读器再试`) }
  }
  // 判定只看文件名 + 实际类型两条线，任何一个说「这是图」就当图渲染，
  // 避免安卓端 octet-stream 把照片打到文本分支变成乱码。
  useEffect(() => () => URL.revokeObjectURL(url), [url])
  useEffect(() => {
    if (!textMode) return
    void document.blob.text().then(setText).catch(() => setText('此格式暂不支持预览，请在设备上使用对应应用打开。'))
  }, [document.id, document.blob, textMode])

  return <div className={`reader-shell${pdfType ? ' is-pdf' : ''}${textMode ? ' is-text' : ''}${route?.target === 'viewer' && route.plugin === 'office' ? ' is-office' : ''}${route && 'plugin' in route && route.plugin === 'image' ? ' is-image' : ''}${immersive ? ' is-immersive' : ''}`}><header className="reader-topbar"><button type="button" className="icon-button" aria-label="返回" onClick={onClose}><ChevronLeft size={21} /></button><span className="reader-title"><b>{document.name}</b><small>{document.extension.toUpperCase()} · {formatSize(document.size)}</small></span><button type="button" className="button button-secondary reader-note" aria-label="写笔记" onClick={() => onNewNote(currentAnchor)}><NotebookPen size={16} />写笔记</button><button type="button" className="button button-secondary reader-finish" onClick={() => { const next = !finished; setFinished(next); onProgress(next ? 100 : 0) }}>{finished ? "已读完" : "标记读完"}</button><button type="button" className="icon-button inspector-toggle" aria-label="显示笔记与目录" onClick={() => setInspectorOpen(!inspectorOpen)}><Info size={20} /></button><button type="button" className="icon-button" aria-label="移入最近删除" title="移入最近删除" onClick={() => setConfirmTrash(true)}><MoreHorizontal size={20} /></button></header><div className="reader-body"><aside className="reader-rail"><button type="button" className="active" title="笔记" onClick={() => { setInspectorOpen(true); setReaderPanelTab('page') }}><FileText size={18} /></button><button type="button" title="阅读目录" onClick={() => { setInspectorOpen(true); setReaderPanelTab('outline') }}><List size={18} /></button></aside><div className="reader-content" ref={readerContentRef} onClick={onReaderContentClick}>{exportError && <div className="reader-panel-empty reader-export-error" role="status">{exportError}</div>}{locatorNotice && <div className="reader-panel-empty reader-export-error" role="status">{locatorNotice}</div>}{!route ? <OpeningOverlay /> : route.target === 'external' ? <div className="format-container"><div className="reader-panel-empty">{document.extension.toUpperCase()} 用系统应用打开</div><button type="button" className="button button-secondary" onClick={() => void openExternal()}>用其他应用打开</button></div> : route.plugin === 'pdf' ? <ErrorBoundary label="PDF 阅读器"><PdfReader blob={document.blob} documentId={document.id} onProgress={onProgress} onToggleImmersive={toggleImmersive} onPageChange={handlePdfPage} onPositionChange={handlePdfPosition} initialPage={jumpTarget?.kind === 'pdf' ? jumpTarget.value : undefined} initialRelativeY={jumpTarget?.kind === 'pdf' ? jumpTarget.relativeY : undefined} jumpToken={jumpTarget?.kind === 'pdf' ? jumpTarget.token : undefined} /></ErrorBoundary> : <ReaderZoom key={document.id} resetKey={document.id} kind={route.plugin === 'epub' ? 'epub' : route.plugin === 'office' ? 'office' : route.plugin === 'image' ? 'image' : 'text'}>{route.plugin === 'epub' ? <ErrorBoundary label="EPUB 阅读器"><EpubReader file={document.blob} documentId={document.id} onProgress={onProgress} onChapterChange={handleEpubChapter} onPositionChange={handleEpubPosition} initialChapter={jumpTarget?.kind === 'epub' ? jumpTarget.value : undefined} initialCfi={jumpTarget?.kind === 'epub' ? jumpTarget.cfi : undefined} jumpToken={jumpTarget?.kind === 'epub' ? jumpTarget.token : undefined} /></ErrorBoundary> : route.plugin === 'office' ? <ErrorBoundary label="Office 预览"><OfficeReader file={document.blob} extension={document.extension} onExternal={() => void openExternal()} /></ErrorBoundary> : route.plugin === 'image' ? (imageFailed ? <div className="format-container"><div className="reader-panel-empty">这张图片本机打不开</div><button type="button" className="button button-secondary" onClick={() => void openExternal()}>其他应用打开</button></div> : <img src={url} alt={document.name} draggable={false} onError={() => setImageFailed(true)} />) : <><pre>{text}</pre>{!text && <OpeningOverlay />}</>}</ReaderZoom>}</div><aside className={`reader-inspector ${inspectorOpen ? 'inspector-open' : ''}`}><div className="reader-panel-tabs" role="tablist" aria-label="阅读侧栏">{([['page', '本页笔记'], ['all', '全部笔记'], ['outline', '目录']] as const).map(([id, label]) => <button type="button" key={id} role="tab" aria-selected={readerPanelTab === id} className={readerPanelTab === id ? 'active' : ''} onClick={() => setReaderPanelTab(id)}>{label}</button>)}<button type="button" className="reader-panel-collapse" aria-label="收起侧栏" onClick={() => setInspectorOpen(false)}>‹‹</button></div>{readerPanelTab === 'outline' ? <div className="reader-panel-content"><div className="reader-outline-current"><span>当前阅读</span><b>{document.name.replace(/\.[^.]+$/, '')}</b></div><div className="reader-panel-empty">这份课件没有目录</div></div> : <div className="reader-panel-content"><div className="reader-note-page">{notePositionLabel ? `${notePositionLabel} · ` : ''}阅读进度 {Math.round(document.progress || 0)}%</div>{noteVersionNotice && <div className="reader-note-version" role="status">{noteVersionNotice}</div>}<button type="button" className="reader-note-card" onClick={() => onNewNote(currentAnchor)}><span className="reader-note-mark" /><b>{plugin === 'pdf' && pdfTotal ? `为第 ${pdfPage} 页添加笔记` : plugin === 'epub' ? `为第 ${epubChapter + 1} 节添加笔记` : '添加笔记'}</b></button><div className="reader-note-empty">{visibleNotes.length ? '' : (readerPanelTab === 'page' ? '这一页还没有笔记' : '还没有笔记')}</div>{visibleNotes.length > 0 && <div className="reader-note-list">{visibleNotes.map(note => { const stale = Boolean(note.anchor?.fileHash && note.anchor.fileHash !== document.hash); return <button type="button" className={`reader-note-item${stale ? ' is-stale' : ''}`} key={note.id} onClick={() => jumpToNote(note)}><b>{note.title || '未命名笔记'}{note.anchor && <em>{noteAnchorLabel(note)}</em>}{stale && <i>文件已换版</i>}</b><small>{note.content.slice(0, 80)}</small></button> })}</div>}<button type="button" className="reader-note-compose" onClick={() => onNewNote(currentAnchor)}>写下你的疑问或经验…<span>➤</span></button><button type="button" className="reader-panel-info" onClick={() => setReaderPanelTab('all')}>{document.name}<small>{formatSize(document.size)} · {formatDate(document.importedAt)}</small></button><div className="reader-shelf-controls"><span>所属资料集</span><div>{document.shelfIds.map(id => { const shelf = shelves.find(item => item.id === id); return shelf ? <button type="button" key={id} onClick={() => onToggleShelf(id)}>{shelf.name} <X size={11} /></button> : null })}</div>{shelves.some(shelf => !document.shelfIds.includes(shelf.id)) && <select value="" aria-label="加入资料集" onChange={event => event.target.value && onToggleShelf(event.target.value)}><option value="" disabled>加入资料集…</option>{shelves.filter(shelf => !document.shelfIds.includes(shelf.id)).map(shelf => <option key={shelf.id} value={shelf.id}>{shelf.name}</option>)}</select>}</div><button type="button" className="inspector-action comment-placeholder" onClick={() => showComingSoon()}><MessageCircle size={16} />课程评论区<small>尚未开发</small></button></div>}</aside></div>{confirmTrash && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setConfirmTrash(false) }}><div className="modal confirm-modal" role="dialog" aria-modal="true"><div className="modal-heading"><div><h2>移入最近删除？</h2><p>《{document.name}》会从书架移除，最近删除里还能找回。</p></div><button type="button" className="icon-button" aria-label="取消" onClick={() => setConfirmTrash(false)}><X size={18} /></button></div><div className="confirm-actions"><button type="button" className="button button-secondary" onClick={() => setConfirmTrash(false)}>取消</button><button type="button" className="button button-danger" onClick={() => { setConfirmTrash(false); onTrash() }}><Trash2 size={15} />移入删除</button></div></div></div>}</div>
}
