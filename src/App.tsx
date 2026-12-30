import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ErrorBoundary } from './ErrorBoundary'
import type { ViewMode } from './features/library/libraryUtils'
import { PageHeading } from './features/library/PageHeading'
import { HomePage } from './features/library/HomePage'
import { LocalDocsDialog } from './features/library/LocalDocsDialog'
import { ImportPage } from './features/library/ImportPage'
import { DocumentsShelf } from './features/library/DocumentsShelf'
import { DocumentCollection } from './features/library/DocumentCollection'
import { TrashPage } from './features/library/TrashPage'
import { CoursesPage } from './features/courses/CoursesPage'
import { NotesPage } from './features/notes/NotesPage'
import { Reader } from './features/reader/Reader'
import {
  Archive, BookOpen, CalendarDays, Check, ChevronRight, Activity, Compass,
  FilePlus2, FileText, GraduationCap, Grid2X2,
  Home, Library, ListChecks, Menu, Mic, MoreHorizontal, NotebookPen, Package, Pencil, Plus, Repeat2, Search, Settings2,
  UserRound, X, Trash2, Star, StarOff, Pin, PinOff, Armchair, Map as MapIcon, Bot, Cloud, Radar,
} from 'lucide-react'
import {
  deleteDocument, deleteNote, deleteShelf, getDocuments, getNotes, getShelves, hashFile,
  loadDocumentBlob, putDocument, putNote, putShelf, readJson,
} from './lib/storage'
import type { DocumentRecord, NoteAnchor, NoteRecord, ReviewStatus, ShelfRecord } from './lib/storage'
import { addMaterials, loadMaterials, makeMaterial, saveMaterials } from './lib/courseMaterials'
import { QuizPage } from './QuizPage'
import { ReviewPage } from './ReviewPage'
import { TimetablePage } from './TimetablePage'
import { UpdatePanel } from './UpdatePanel'
import { checkForceUpdate, exitApp, type UpdateCheck } from './lib/updater'
import { PrivacyPage } from './PrivacyPage'
import { ensureSeed } from './lib/localStore'
import { initializeClassAiConfig } from './lib/classAi'
import { readText, writeText } from './lib/safeStorage'
import { handleTopBackLayer } from './lib/backLayer'
import { newId } from './lib/ids'
import { nativeBuildInfo, clearWebCache } from './lib/buildInfo'
import { createCourseDocumentCover, createDocumentCover } from './lib/covers'
import { releaseNotesFor } from './data/releaseNotes'
import { releaseStatusFor } from './lib/releaseStatus'
import { checkImportFile, extensionOf, resolveMime } from './lib/filetypes'
import { isLatestRequest } from './lib/readerInteraction'
import { baseNameOfPath, type LocalDocTab } from './lib/localDocs'
import { ImportCenter } from './features/import/ImportCenter'
import { importAccept, importKindSpec, type ImportKind } from './features/import/importKinds'
import './RainProgress.css'
import './App.css'
import './Reader.css'
import './ResponsiveFixes.css'
import './ReferenceRefresh.css'
import './LibraryRefresh.css'
import './WeReadAlign.css'
import './Learning.css'
import './WeReadSkin.css'
import './UxMotion.css'
import './Desktop.css'
import './Geek.css'
import { Skeleton } from './Skeleton'
import { Loading, OpeningOverlay } from './Loading'
import { ProfilePage } from './ProfilePage'
import { Recorder } from './Recorder'
import { ConfirmHost } from './components/ConfirmHost'
import { askConfirm } from './lib/uiConfirm'
import { exitGuardActive, runExitGuards } from './lib/exitGuard'
import { SearchPage } from './SearchPage'
import { CalendarPage } from './CalendarPage'
import { FitnessPage } from './FitnessPage'
import { PickupPage } from './PickupPage'
import { CampusPage } from './CampusPage'
import { ToolsPage } from './ToolsPage'
import { CampusLifePage } from './CampusLifePage'
import { CampusMapPage } from './CampusMapPage'
import { AgentPage } from './AgentPage'
import { RadarPage } from './RadarPage'
import { startCloudAutoSync } from './lib/cloud/cloudAccount'
import { WidgetsHubPage } from './WidgetsHubPage'
import {
  MODULE_BY_ID, applyStoredGeekAppearance, subscribeGeekConfig, type GeekConfig, type ModuleId,
} from './lib/geek/customization'
import { loadSearchIndex, syncSearchIndex, type SearchSyncProgress } from './lib/searchService'
import type { SearchIndex, SearchLocator } from './lib/searchIndex'
import {
  goBack as navGoBack, goBackOr as navGoBackOr, initNav, pushPage, resetTo, switchRoot,
  type NavState,
} from './lib/navigation'
import { ScrollMemory } from './lib/scrollMemory'
import { runBackMotion, startBackTransition } from './lib/motion'

type Page = 'home' | 'shelf' | 'documents' | 'courses' | 'notes' | 'settings' | 'import' | 'trash' | 'record' | 'quiz' | 'review' | 'timetable' | 'privacy' | 'search' | 'calendar' | 'fitness' | 'pickup' | 'campus' | 'tools' | 'life' | 'map' | 'agent' | 'radar' | 'cloud' | 'widgets'
type ImportedDocLite = { id: string; name: string; size: number }
type ImportOptions = { onImported?: (documents: ImportedDocLite[]) => void; collectionId?: string }

const navItems: { id: Page; label: string; icon: typeof Home }[] = [
  { id: 'timetable', label: '课表', icon: CalendarDays },
  { id: 'record', label: '课堂录音', icon: Mic },
  { id: 'documents', label: '资料', icon: Archive },
  { id: 'quiz', label: '题库', icon: FileText },
  { id: 'search', label: '搜索', icon: Search },
]

const MODULE_ICONS: Record<string, typeof Home> = {
  home: BookOpen,
  timetable: CalendarDays,
  record: Mic,
  life: Armchair,
  campus: Compass,
  tools: ListChecks,
  agent: Bot,
  review: Repeat2,
  widgets: Grid2X2,
  radar: Radar,
  quiz: FileText,
  calendar: CalendarDays,
  fitness: Activity,
  pickup: Package,
  map: MapIcon,
  cloud: Cloud,
  shelf: Library,
  documents: Archive,
  courses: GraduationCap,
  notes: NotebookPen,
  search: Search,
  settings: UserRound,
}

function isBottomTabActive(id: ModuleId, page: Page, tabs: ModuleId[]): boolean {
  if (id === 'home') return ['home', 'shelf', 'documents', 'courses', 'import', 'quiz'].includes(page)
  if (id === 'settings') {
    if (['settings', 'notes', 'trash'].includes(page)) return true
    if (['home', 'shelf', 'documents', 'courses', 'import', 'quiz'].includes(page)) return false
    return !tabs.some(tab => tab !== 'settings' && tab !== 'home' && MODULE_BY_ID[tab]?.target === page)
  }
  return MODULE_BY_ID[id]?.target === page
}

/** 1.0.43 是稳定版；之后每个版本由版本号自动推导为「待测」。 */
const RELEASE_STATUS = releaseStatusFor(__APP_VERSION__)

// 更新说明按版本号取，别在页面里手写：换个版本号忘了改文案，弹窗就会念上一版的稿子
const RELEASE_NOTES_CURRENT = releaseNotesFor(__APP_VERSION__)


// 导航分组：同组换页滑动，跨组换页淡入淡出
function navGroup(target: string) {
  if (['home', 'shelf', 'documents', 'courses', 'import', 'trash', 'review', 'timetable', 'search', 'calendar', 'fitness', 'pickup', 'campus', 'tools', 'life', 'map'].includes(target)) return 'library'
  if (['record', 'quiz'].includes(target)) return 'record'
  return 'me'
}



function App() {
  const [page, updatePage] = useState<Page>('timetable')
  const [geek, setGeek] = useState<GeekConfig>(() => applyStoredGeekAppearance())
  useEffect(() => subscribeGeekConfig(setGeek), [])
  // 主窗口关闭：Rust 先拦下 CloseRequested 并发 app-close-requested，这里负责落盘与确认，
  // 确认后调 confirm_close 才真正退出；录音中要先落草稿（下次打开自动找回）再弹确认。
  useEffect(() => {
    if (!('__TAURI_INTERNALS__' in window)) return
    let disposed = false
    let unlisten: (() => void) | undefined
    void import('@tauri-apps/api/event').then(({ listen }) => listen('app-close-requested', async () => {
      const recording = exitGuardActive()
      await runExitGuards()
      if (recording) {
        const leave = await askConfirm('正在录音', '现在退出会结束录音，已录内容会保存为草稿，下次打开自动找回。确定退出吗？', '退出')
        if (!leave) {
          try { await invoke('cancel_close') } catch { /* 旧壳没有这条命令就算了 */ }
          return
        }
      }
      try { await invoke('confirm_close') } catch { /* 旧壳没有这条命令时忽略 */ }
    })).then(stop => { if (disposed) stop(); else unlisten = stop }).catch(() => undefined)
    return () => { disposed = true; unlisten?.() }
  }, [])
  const visibleNavItems = navItems
  // 移动端只保留四个最高频入口，资料库与真题在「资料」页内分区切换。
  const bottomModules = useMemo(() => (['timetable', 'home', 'record', 'settings'] as ModuleId[]).map(id => MODULE_BY_ID[id]), [])
  // 导航栈与当前页放在 ref：Tauri/安卓返回回调、异步导入回调里也能同步读到最新值。
  const navRef = useRef<NavState<Page>>(initNav<Page>('timetable'))
  const currentPage = useRef<Page>('timetable')
  // 返回时：优先用 View Transition 做旧页退出 + 新页滑入；不支持时退回 CSS 的 anim-back
  const pageDirRef = useRef<'forward' | 'back'>('forward')
  const skipPageAnimRef = useRef(false)
  const commitNav = (next: NavState<Page>, motion: 'forward' | 'back' | 'root' = 'forward') => {
    const changed = next.page !== navRef.current.page
    navRef.current = next
    currentPage.current = next.page
    if (changed && motion === 'back') {
      pageDirRef.current = 'back'
      // 先占位：转场成功时新页不再叠加 CSS 入场动画；启动失败再恢复
      skipPageAnimRef.current = true
      if (startBackTransition(() => updatePage(next.page))) return
      skipPageAnimRef.current = false
      updatePage(next.page)
      return
    }
    pageDirRef.current = 'forward'
    updatePage(next.page)
  }
  // 普通前进（首页卡片/列表/onNavigate）：当前页压栈，系统返回可回到上一层。
  const setPage = (next: Page) => commitNav(pushPage(navRef.current, next), 'forward')
  // 一级 tab / 侧栏切换：清空中间栈，避免来回切 tab 把系统返回键堆成长历史。
  const switchRootPage = (root: Page) => commitNav(switchRoot(navRef.current, root), 'root')
  // 页内“返回”按钮：有栈 pop，无栈回退到 fallback；不能用 setPage 压栈，否则刚关闭的子页会被返回键重新弹出。
  const goBackOrPage = (fallback: Page) => commitNav(navGoBackOr(navRef.current, fallback), 'back')
  // 外部入口（悬浮球/小组件/通知/冷启动跳转）：按新任务处理，不带入旧栈。
  const resetNavTo = (target: Page) => commitNav(resetTo(target), 'root')
  // 录音中把整屏转写收成悬浮小条：退回进录音页之前的那个页面。
  const minimizeRecord = () => {
    if (currentPage.current !== 'record') return
    const outcome = navGoBack(navRef.current, 'timetable')
    if (outcome.handled) commitNav(outcome.state, 'back')
  }
  // 按页面记忆滚动位置：返回长页面时回到原位置；没访问过的新页面仍从顶部开始。
  const scrollMemoryRef = useRef(new ScrollMemory<Page>())
  useEffect(() => {
    const onScroll = () => scrollMemoryRef.current.save(currentPage.current, window.scrollY)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useLayoutEffect(() => {
    const targetY = scrollMemoryRef.current.restore(page)
    let cancelled = false
    // 用户在恢复完成前主动滑动/触摸，就不要再用程序滚动抢手势。
    const cancelByUser = () => { cancelled = true }
    window.addEventListener('wheel', cancelByUser, { once: true, passive: true })
    window.addEventListener('touchstart', cancelByUser, { once: true, passive: true })
    const outerRaf = window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => { if (!cancelled) window.scrollTo(0, targetY) })
    })
    // 自加载数据的页面首帧可能还是骨架屏，数据回来撑高后再校准一次；用户已操作则放弃。
    const settleTimer = window.setTimeout(() => { if (!cancelled) window.scrollTo(0, targetY) }, 320)
    return () => {
      cancelled = true
      window.cancelAnimationFrame(outerRaf)
      window.clearTimeout(settleTimer)
      window.removeEventListener('wheel', cancelByUser)
      window.removeEventListener('touchstart', cancelByUser)
    }
  }, [page])
  // 书架 / 资料库 / 真题 那一行在页面内部渲染，切页靠这个事件回传
  // 分区切换走压栈：从资料库/真题按返回要退回上一个分区，不能直接落回课表首页
  useEffect(() => {
    const jump = (event: Event) => {
      const target = (event as CustomEvent<string>).detail
      if (target === 'home' || target === 'documents' || target === 'quiz') setPage(target)
    }
    window.addEventListener('zlk-goto', jump)
    return () => window.removeEventListener('zlk-goto', jump)
  }, [])
  const [booting, setBooting] = useState(true)
  const [documents, setDocuments] = useState<DocumentRecord[]>([])
  const [shelves, setShelves] = useState<ShelfRecord[]>([])
  const [notes, setNotes] = useState<NoteRecord[]>([])
  const [search, setSearch] = useState('')
  const handleSearchChange = (value: string) => {
    setSearch(value)
  }
  const [selectedShelf, setSelectedShelf] = useState<string | null>(null)
  const [viewMode, setViewModeState] = useState<ViewMode>(() => {
    try {
      const saved = localStorage.getItem('ziliaoku-view-mode')
      return saved === 'grid' || saved === 'list' || saved === 'cover' ? saved : 'cover'
    } catch { return 'cover' }
  })
  const setViewMode = (mode: ViewMode) => {
    setViewModeState(mode)
    try { localStorage.setItem('ziliaoku-view-mode', mode) } catch { /* 隐私模式忽略 */ }
  }
  const [selectedDocument, setSelectedDocument] = useState<DocumentRecord | null>(null)
  const [selectedNote, setSelectedNote] = useState<NoteRecord | null>(null)
  const [modal, setModal] = useState<'shelf' | 'collection' | 'course' | 'note' | null>(null)
  const [draftName, setDraftName] = useState('')
  const [draftNoteTitle, setDraftNoteTitle] = useState('')
  const [draftNoteContent, setDraftNoteContent] = useState('')
  const [draftNoteAnchor, setDraftNoteAnchor] = useState<NoteAnchor | null>(null)
  const [readerLocator, setReaderLocator] = useState<SearchLocator | null>(null)
  const [searchIndexData, setSearchIndexData] = useState<SearchIndex | null>(null)
  const [searchProgress, setSearchProgress] = useState<SearchSyncProgress | null>(null)
  const [searchIndexing, setSearchIndexing] = useState(false)
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
      if (selectedDocument) return
      event.preventDefault()
      setPage('search')
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [selectedDocument])
  const [courseNames, setCourseNames] = useState<string[]>(() => {
    return readJson<string[]>('ziliaoku-courses', [])
  })
  const [selectedCourse, setSelectedCourse] = useState('')
  const [toast, setToast] = useState('')
  const [busy, setBusy] = useState(false)
  // 打开文档的预览式加载：点下去立刻转圈，字节读完了再渲染阅读器，避免先空白后弹出
  const [opening, setOpening] = useState(false)
  const openSeq = useRef(0)
  // 进度回写是串行队列，任务真正执行时组件可能已经重渲染好几轮；闭包里的
  // selectedDocument 会过期，必须读 ref 的最新值，否则会把星标/书架盖回去。
  const selectedDocumentRef = useRef(selectedDocument)
  selectedDocumentRef.current = selectedDocument
  const progressQueue = useRef<Promise<void>>(Promise.resolve())
  const [importMenu, setImportMenu] = useState(false)
  // 手机全盘文档（Android 11+ 需「所有文件访问权限」）：开了就能像 WPS 一样直接列手机里的文件
  const [localDocs, setLocalDocs] = useState<{ open: boolean; loading: boolean; denied: boolean; initialTab: LocalDocTab; files: { name: string; path: string; size: number; mtime: number; ext: string }[] }>({ open: false, loading: false, denied: false, initialTab: 'recent', files: [] })
  const importing = useRef(false)
  /**
   * 导入前授权确认（DEV/04 Must）。用户在系统选择器里点了「打开」不等于同意落库：
   * 这里先攒着，确认后才真正写进资料库；取消就当没选过。
   * 用 ref + state 双份：ref 供 importFiles 判断这一轮是不是已确认，state 驱动弹窗。
   */
  const pendingImportRef = useRef<{ files: File[]; course?: string; options?: ImportOptions } | null>(null)
  const [pendingImport, setPendingImport] = useState<{ files: File[]; course?: string; options?: ImportOptions } | null>(null)
  // 选完文件到原生桥回调之间要记住「这次导入落到哪个资料集」
  const pendingCollectionRef = useRef<string | null>(null)
  // 导入进行中用户又选了一批：排队接着导，不能再静默丢弃
  const importQueueRef = useRef<File[] | null>(null)
  // 「我的复习」点录音时要展开哪一条；进录音页后由 Recorder 消费一次
  const [recorderOpenId, setRecorderOpenId] = useState('')
  const [importLabel, setImportLabel] = useState('')
  const [trashTarget, setTrashTarget] = useState<DocumentRecord | null>(null)
  const [tileMenu, setTileMenu] = useState<{ document: DocumentRecord; x: number; y: number; at: number } | null>(null)
  const [renameTarget, setRenameTarget] = useState<DocumentRecord | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  /** 长按菜单点「多选」时把要选中的那份带进当前页；必须带 page，
   *  否则在书架点了多选再切资料库，选择态会跨页漏过去。 */
  const [selectRequest, setSelectRequest] = useState<{ id: string; page: Page } | null>(null)
  // 换页就丢掉还没消费的多选请求，避免书架的多选在资料库页面被误触发。
  useEffect(() => { setSelectRequest(null) }, [page])
  // 侧栏/底栏换页动效：同一组内滑动，跨组淡入淡出；返回单独走左侧滑入
  const prevGroup = useRef(navGroup(page))
  const pageAnim = useMemo(() => {
    const group = navGroup(page)
    if (skipPageAnimRef.current) {
      skipPageAnimRef.current = false
      prevGroup.current = group
      return ''
    }
    if (pageDirRef.current === 'back') {
      prevGroup.current = group
      return 'anim-back'
    }
    const kind = prevGroup.current === group ? 'anim-slide' : 'anim-fade'
    prevGroup.current = group
    return kind
  }, [page])
  const documentsRef = useRef<DocumentRecord[]>([])
  documentsRef.current = documents
  const selectedCourseRef = useRef('')
  selectedCourseRef.current = selectedCourse
  const reloadRef = useRef<() => Promise<void>>(async () => {})
  const [mobileNav, setMobileNav] = useState(false)
  const [showUpdate, setShowUpdate] = useState(false)
  // 安卓上每次换版本都弹一次自检卡：界面版本 vs 安装包版本，直接看出是否在读旧资源
  const build = useMemo(() => nativeBuildInfo(), [])
  const [showSelfCheck, setShowSelfCheck] = useState(() => Boolean(build && readText('zlk-selfcheck') !== build.versionName))
  const [forceUpdate, setForceUpdate] = useState<UpdateCheck | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (readText('ziliaoku-last-version') !== __APP_VERSION__) setShowUpdate(true)
  }, [])

  // 启动时静默查一次版本：只有 Release 里写了「最低支持版本」且当前低于它，才弹不可关闭的强更页；
  // 离线/请求失败一律放行，不拿联网失败卡住离线使用。拿到最新 Release 后顺便补发排队中的崩溃报警。
  useEffect(() => {
    let cancelled = false
    void checkForceUpdate().then(result => {
      if (cancelled || !result.forced) return
      setForceUpdate({ release: result.release, hasUpdate: result.hasUpdate, forced: true, minSupportedVersion: result.minSupportedVersion, error: '' })
    })
    return () => { cancelled = true }
  }, [])
  // 题库种子只写一次（localStore 里用模块级 Promise 兜 StrictMode 双挂载）。
  // 以前 ensureSeed 从来没被调用过，所以「真题」进去是空的——不是没数据，是根本没种下去。
  useEffect(() => { void ensureSeed().catch(() => undefined) }, [])
  // 登录云账号后自动同步：启动、切回前台、联网恢复、每 5 分钟；未登录不发起任何请求
  useEffect(() => startCloudAutoSync(), [])

  const [recordAutoToken, setRecordAutoToken] = useState(0)

  // 3.0 小组件快照 + 4.0 主动跟进（默认关闭）：App 存活期间每 5 分钟轻量检查一次，不偷跑模型、不花 Token；
  // 同时把真实候选提醒同步给原生 AlarmManager（杀后台/息屏/重启后也能弹系统通知）。
  useEffect(() => {
    let cancelled = false
    const tick = async () => {
      if (cancelled) return
      try {
        const widgetMod = await import('./lib/widgetBridge')
        await widgetMod.pushWidgetSnapshot()
        const dataMod = await import('./lib/agent/localAgentData')
        const nativeMod = await import('./lib/agent/nativeProactive')
        await nativeMod.syncNativeProactive()
        const proactive = dataMod.loadProactiveState()
        if (!proactive.settings.enabled) return
        const { evaluateProactive } = await import('./lib/agent/proactive')
        const { loadBlocks, loadTerm, weekOf, runsInWeek } = await import('./lib/timetable')
        const { loadTodos } = await import('./lib/tools')
        const [{ getAll: getAllStore }, { isDue: isReviewDue }] = await Promise.all([import('./lib/localStore'), import('./lib/spacedRepetition')])
        const now = new Date()
        const nowMs = now.getTime()
        const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
        const blocks = loadBlocks()
        const term = loadTerm()
        const jsWeek = now.getDay() === 0 ? 7 : now.getDay()
        const tomorrowDow = (jsWeek % 7) + 1
        const tomorrowCoursesCount = blocks.filter(b => b.weekday === tomorrowDow && runsInWeek(b, weekOf(term, new Date(nowMs + 86400000)))).length
        const todayCourses = blocks.filter(b => b.weekday === jsWeek && runsInWeek(b, weekOf(term, now))).sort((a, b) => a.startSlot - b.startSlot)
        const [radar, reviewItems] = await Promise.all([
          dataMod.collectRadarNow(),
          getAllStore<import('./lib/localStore').ReviewItem>('reviews').catch(() => [] as import('./lib/localStore').ReviewItem[]),
        ])
        const realReviewDue = reviewItems.filter(r => isReviewDue(r, nowMs)).length
        const unfinishedTodayTodos = loadTodos().filter(t => !t.done && t.due && t.due <= ymd(now)).map(t => ({ id: t.id, title: t.title }))
        const ev = evaluateProactive({
          now, settings: proactive.settings, radar, todayCourses, tomorrowCoursesCount,
          reviewDueCount: realReviewDue, unfinishedTodayTodos, notices: proactive.notices,
        })
        if (!cancelled && ev.fresh.length) {
          dataMod.saveProactiveState({ ...proactive, notices: [...ev.fresh, ...proactive.notices].slice(0, 120) })
          const w = window as unknown as { ZlkWidget?: { notify?: (t: string, b: string) => boolean } }
          try { w.ZlkWidget?.notify?.(ev.fresh[0].title, ev.fresh[0].body) } catch { /* 通知权限未开时静默留在应用内卡片 */ }
        }
      } catch { /* 小组件/主动提醒失败绝不影响主流程 */ }
    }
    const first = window.setTimeout(() => { void tick() }, 45_000)
    const timer = window.setInterval(() => { void tick() }, 5 * 60_000)
    return () => { cancelled = true; window.clearTimeout(first); window.clearInterval(timer) }
  }, [])

  // 原生小组件/悬浮窗/后台通知深链（支持 docId 直达阅读器、page 跳 PDF 页码、autoRecord 一键开始录音）
  // 返回 true 才由原生清空 pendingOpenPage，冷启动前端未就绪时原生保留重试。
  useEffect(() => {
    const host = window as unknown as { __zlkOpenPage?: (page: string, extra?: Record<string, unknown> | string | null) => boolean }
    host.__zlkOpenPage = (target: string, rawExtra?: Record<string, unknown> | string | null) => {
      const allowed: Page[] = ['record', 'timetable', 'calendar', 'fitness', 'pickup', 'campus', 'tools', 'life', 'map', 'quiz', 'review', 'settings', 'home', 'agent', 'radar', 'cloud', 'widgets', 'notes', 'documents', 'import', 'search', 'shelf', 'courses']
      let extra: Record<string, unknown> = {}
      if (typeof rawExtra === 'string') { try { extra = JSON.parse(rawExtra) as Record<string, unknown> } catch { extra = {} } }
      else if (rawExtra && typeof rawExtra === 'object') extra = rawExtra
      const docId = typeof extra.docId === 'string' ? extra.docId : ''
      const pageNum = typeof extra.page === 'number' && Number.isFinite(extra.page) ? Math.max(1, Math.floor(extra.page)) : 0
      const autoRecord = extra.autoRecord === true || extra.autoRecord === 1 || extra.autoRecord === '1'
      if (docId) {
        void getDocuments().then(docs => {
          const doc = docs.find(d => d.id === docId && !d.deletedAt)
          if (doc) void openDocument(doc, pageNum > 0 ? { kind: 'pdf', page: pageNum } : undefined)
          else resetNavTo('documents')
        }).catch(() => { resetNavTo('documents') })
        return true
      }
      if (autoRecord) {
        setRecorderOpenId('')
        setRecordAutoToken(t => t + 1)
      }
      if (allowed.includes(target as Page)) { resetNavTo(target as Page); return true }
      return false
    }
    return () => { delete host.__zlkOpenPage }
  }, [])

  useEffect(() => {
    const back = () => {
      // 全屏弹层（确认框/更新面板/导入弹层等）按打开顺序倒序先退，再交给页面自己的返回逻辑
      if (handleTopBackLayer()) return true
      const event = new Event("library-back", { cancelable: true })
      window.dispatchEvent(event)
      if (event.defaultPrevented) return true
      if ((window as unknown as { __readerExitImmersive?: () => boolean }).__readerExitImmersive?.()) return true
      // 一层一层往回退。以前只认导入菜单和加课弹窗，更新说明/版本自检这类浮层按返回键没反应，
      // 再按一次直接退出应用（2026-12-09 真机冒烟就这么红的）。
      if (tileMenu) { setTileMenu(null); return true }
      if (trashTarget) { setTrashTarget(null); return true }
      if (renameTarget) { setRenameTarget(null); return true }
      if (pendingImport) { pendingImportRef.current = null; setPendingImport(null); return true }
      if (localDocs.open) { setLocalDocs(state => ({ ...state, open: false })); return true }
      if (showSelfCheck) { writeText('zlk-selfcheck', build?.versionName ?? ''); setShowSelfCheck(false); return true }
      if (showUpdate) { writeText('ziliaoku-last-version', __APP_VERSION__); setShowUpdate(false); return true }
      if (importMenu) { setImportMenu(false); return true }
      if (modal) { setModal(null); return true }
      if (selectedDocument) { runBackMotion(() => { setSelectedDocument(null); setReaderLocator(null); void reload() }); return true }
      const outcome = navGoBack(navRef.current, 'timetable')
      if (outcome.handled) { commitNav(outcome.state, 'back'); return true }
      return false
    }
    ;(window as unknown as { libraryBack: () => boolean }).libraryBack = back
    // Esc 关闭当前浮层（弹窗/导入菜单/长按菜单/阅读器），符合桌面与浏览器通用直觉
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (tileMenu) { setTileMenu(null); return }
      if (trashTarget) { setTrashTarget(null); return }
      back()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      delete (window as unknown as { libraryBack?: () => boolean }).libraryBack
    }
  }, [page, modal, importMenu, selectedDocument, tileMenu, trashTarget, renameTarget, pendingImport, localDocs.open, showSelfCheck, showUpdate, build])

  // 原生扫盘结果回到这里（Kotlin 侧扫完调用 window.__localDocs）
  useEffect(() => {
    const host = window as unknown as { __localDocs?: (json: string, denied: boolean) => void }
    host.__localDocs = (json, denied) => {
      let files: { name: string; path: string; size: number; mtime: number; ext: string }[] = []
      try { files = JSON.parse(json) as typeof files } catch { files = [] }
      setLocalDocs(state => ({ ...state, open: true, loading: false, denied, files }))
    }
    return () => { delete host.__localDocs }
  }, [])

  /** 「手机里的文档」：有全盘权限就直接扫，没有就跳系统设置让用户开一次。 */
  const scanLocalDocs = (initialTab: LocalDocTab = 'recent') => {
    const bridge = (window as unknown as { LocalFiles?: { hasAccess: () => boolean; requestAccess: () => void; scan: () => void; importPaths: (paths: string) => void } }).LocalFiles
    if (!bridge) { void pickFiles(); return }
    if (!bridge.hasAccess()) {
      if (initialTab === 'recent') {
        setToast('没开全盘权限，先用系统「最近文件」选')
        void pickFiles('all')
        return
      }
      bridge.requestAccess()
      setToast('去设置里打开「所有文件访问权限」，回来再点一次就行')
      return
    }
    setLocalDocs({ open: true, loading: true, denied: false, initialTab, files: [] })
    bridge.scan()
  }

  const importTimerRef = useRef(0)
  const fastImportPollRef = useRef(true)
  /** 选中后交给原生复制，pending 轮询会立刻被唤醒把它们导进书架。 */
  const importLocalDocs = (paths: string[]) => {
    const bridge = (window as unknown as { LocalFiles?: { importPaths: (paths: string) => void } }).LocalFiles
    if (!bridge || !paths.length) return
    setLocalDocs(state => ({ ...state, open: false }))
    // 点下去立刻转圈，别等轮询才有反应；原生落盘+轮询导入期间持续显示
    setBusy(true)
    setImportLabel(paths.length === 1 ? '正在导入…' : `正在导入 ${paths.length} 份…`)
    fastImportPollRef.current = true
    window.dispatchEvent(new CustomEvent('zlk-import-kick'))
    bridge.importPaths(JSON.stringify(paths))
    // 兜底：若原生侧没产出待导入文件，10 秒后收掉转圈，避免卡死（卸载时清掉，B090）
    window.clearTimeout(importTimerRef.current)
    importTimerRef.current = window.setTimeout(() => { if (!importing.current) { setBusy(false); setImportLabel('') } }, 10000)
  }
  useEffect(() => () => window.clearTimeout(importTimerRef.current), [])

  const pickFiles = async (kind: ImportKind = 'all', options?: ImportOptions) => {
    pendingCollectionRef.current = options?.collectionId ?? null
    const bridge = (window as unknown as { LibraryImport?: { pick: (kind?: string) => void } }).LibraryImport
    if (bridge) { bridge.pick(kind); return }
    if ('__TAURI_INTERNALS__' in window) {
      try {
        const [{ open }, { readFile }] = await Promise.all([
          import('@tauri-apps/plugin-dialog'),
          import('@tauri-apps/plugin-fs'),
        ])
        const spec = importKindSpec(kind)
        const selected = await open({ multiple: true, directory: false, filters: [{ name: spec.label, extensions: spec.extensions }] })
        const paths = selected ? (Array.isArray(selected) ? selected : [selected]) : []
        if (!paths.length) return
        // 逐个读：一个文件被占用/路径异常只跳过它，不能整批 reject 让用户白选。
        const files: File[] = []
        const failedNames: string[] = []
        for (const filePath of paths) {
          try {
            const bytes = await readFile(filePath)
            const name = baseNameOfPath(filePath) || '未命名资料'
            // 以前只认 pdf/png/jpg 三种，webp/gif/heic/avif 全被塞成 octet-stream，
            // 打开就变成一屏二进制乱码。这里按扩展名 + 文件头统一判定。
            const type = resolveMime(name, null, new Uint8Array(bytes.slice(0, 16)))
            files.push(new File([bytes], name, { type }))
          } catch {
            failedNames.push(baseNameOfPath(filePath) || filePath)
          }
        }
        if (failedNames.length) setToast(`有 ${failedNames.length} 个文件读不了，已跳过：${failedNames.slice(0, 3).join('、')}`)
        if (files.length) {
          pendingCollectionRef.current = null
          await importFiles(files, undefined, options)
        }
      } catch (error) {
        setToast(`选择文件失败：${error instanceof Error ? error.message : String(error)}`)
      }
      return
    }
    if (fileInput.current) {
      // 浏览器兜底也要按类型过滤；accept 只影响选择器，不改变最终文件校验。
      fileInput.current.accept = importAccept(kind)
      fileInput.current.click()
    }
  }
  const sharedHandler = useRef<(files: File[]) => Promise<boolean>>(async () => false)
  useEffect(() => {
    const bridge = (window as unknown as { LibraryImport?: { pending: () => string; acknowledge: (id: string) => void; readText?: (path: string) => string } }).LibraryImport
    if (!bridge) return
    let running = false
    let idle = 0
    let timer = 0
    let disposed = false
    const schedule = (delay: number) => {
      if (disposed) return
      window.clearTimeout(timer)
      timer = window.setTimeout(tick, delay)
    }
    const kick = () => { idle = 0; schedule(60) }
    const onVisible = () => { if (document.visibilityState === 'visible') kick() }
    window.addEventListener('zlk-import-kick', kick)
    const importHost = window as unknown as { __localImportsChanged?: () => void }
    importHost.__localImportsChanged = kick
    document.addEventListener('visibilitychange', onVisible)
    const tick = () => {
      if (disposed || running || importing.current) { schedule(800); return }
      // 退到后台别再敲桥：WebView 被回收后 Java 接口会抛
      // 「Java exception was raised during method invocation」，以前会当成导入失败弹到界面上。
      if (document.visibilityState !== 'visible') return
      running = true
      void (async () => {
        let files: { id: string; name: string; size: number; type: string; path: string; hash: string }[] = []
        try {
          files = JSON.parse(bridge.pending()) as typeof files
        } catch {
          // 桥暂时不可用（WebView 重载/Activity 重建）：这一轮当没有待导入文件，不打扰用户
          return
        }
        if (!files.length) { idle += 1; return }
        idle = 0
        importing.current = true
        setBusy(true)
        let added = 0
        let duplicates = 0
        const failures: string[] = []
        let routedIcs = false
        try {
          const collectionId = pendingCollectionRef.current
          const existingDocs = documentsRef.current.filter(document => !document.deletedAt)
          const existing = new Set(existingDocs.map(document => document.hash))
          for (const file of files) {
            setImportLabel(file.name)
            try {
              // .ics 不是资料，是课表：微信「用其他应用打开」直接落到这里，
              // 以前会当成文档塞进书架，看起来就是「点了没反应」。
              if (file.name.toLowerCase().endsWith('.ics')) {
                const text = bridge.readText?.(file.path) ?? ''
                if (text.trim()) {
                  writeText('zlk-ics-inbox', JSON.stringify({ text, name: file.name, at: Date.now() }))
                  window.dispatchEvent(new CustomEvent('zlk-ics-inbox'))
                  setPage('timetable')
                  setToast('课表文件已收到，正在导入')
                  routedIcs = true
                  added += 1
                } else {
                  failures.push(file.name)
                }
                bridge.acknowledge(file.id)
                continue
              }
              if (existing.has(file.hash)) {
                duplicates += 1
                // 文件已在资料库也要挂进当前资料集，否则「从手机导入」后资料集还是空的
                if (collectionId) {
                  const same = existingDocs.find(document => document.hash === file.hash)
                  if (same && !same.shelfIds.includes(collectionId)) await putDocument({ ...same, shelfIds: [...same.shelfIds, collectionId] })
                }
                continue
              }
              // 文件已在原生侧落盘并算好 SHA-256，这里只让 Rust 流式移入资料库并写元数据，JS 不碰字节
              const id = newId()
              await invoke('import_cached_file', { id, sourcePath: file.path })
              const extension = extensionOf(file.name) || 'file'
              await putDocument({
                id, name: file.name, extension, size: file.size, hash: file.hash,
                importedAt: Date.now(), lastReadAt: null, progress: 0, shelfIds: collectionId ? [collectionId] : [],
                course: selectedCourseRef.current, deletedAt: null, starredAt: null, pinnedAt: null, blob: new Blob(), cover: null,
              })
              existing.add(file.hash)
              added += 1
            } catch (error) {
              // 原生 copy 失败（命令不可用/路径被清）时用 JS 兜底读缓存文件再落库，
              // 不能把用户选好的书直接丢掉。
              try {
                const [{ readFile }, { putDocument }] = await Promise.all([
                  import('@tauri-apps/plugin-fs'),
                  import('./lib/storage'),
                ])
                const bytes = await readFile(file.path)
                const extension = extensionOf(file.name) || 'file'
                const id = newId()
                await putDocument({
                  id, name: file.name, extension, size: file.size, hash: file.hash,
                  importedAt: Date.now(), lastReadAt: null, progress: 0, shelfIds: collectionId ? [collectionId] : [],
                  course: selectedCourseRef.current, deletedAt: null, starredAt: null, pinnedAt: null,
                  blob: new Blob([bytes]), cover: null,
                })
                existing.add(file.hash)
                added += 1
              } catch {
                failures.push(`${file.name}（${error instanceof Error ? error.message : '读取失败'}）`)
              }
            } finally {
              bridge.acknowledge(file.id)
            }
          }
        } finally {
          pendingCollectionRef.current = null
          importing.current = false
          setBusy(false)
          setImportLabel('')
        }
        await reloadRef.current()
        setToast(routedIcs
          ? (failures.length ? `课表没读出来：${failures.join('、')}` : '课表已导入')
          : failures.length ? `导入完成：成功 ${added} 份，失败 ${failures.length} 份（${failures.join('、')}）` : duplicates ? `已导入 ${added} 份资料，跳过 ${duplicates} 个重复文件` : `已导入 ${added} 份资料`)
      })().catch(() => { importing.current = false; setBusy(false); setImportLabel(''); setToast('这次导入没成功，回书架再试一次') }).finally(() => { running = false; schedule(idle >= 3 ? 4000 : 800) })
    }
    schedule(800)
    return () => {
      disposed = true
      window.clearTimeout(timer)
      window.removeEventListener('zlk-import-kick', kick)
      if (importHost.__localImportsChanged === kick) delete importHost.__localImportsChanged
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  const reload = async () => {
    const [nextDocuments, nextShelves, nextNotes] = await Promise.all([getDocuments(), getShelves(), getNotes()])
    setDocuments(nextDocuments)
    setShelves(nextShelves)
    setNotes(nextNotes.sort((a, b) => b.updatedAt - a.updatedAt))
  }
  reloadRef.current = reload

  useEffect(() => {
    let mounted = true
    // 兜底：本地库打不开也别让骨架屏一直转，最多等 1.2 秒就放行
    const gate = window.setTimeout(() => { if (mounted) setBooting(false) }, 1200)
    Promise.all([getDocuments(), getShelves(), getNotes(), initializeClassAiConfig()]).then(([nextDocuments, nextShelves, nextNotes, keyWarning]) => {
      if (!mounted) return
      setDocuments(nextDocuments)
      setShelves(nextShelves)
      setNotes(nextNotes.sort((a, b) => b.updatedAt - a.updatedAt))
      if (keyWarning) setToast(keyWarning)
    }).catch(() => { if (mounted) setToast('本地资料库暂时无法打开') }).finally(() => {
      if (!mounted) return
      window.clearTimeout(gate)
      setBooting(false)
    })
    return () => { mounted = false; window.clearTimeout(gate) }
  }, [])
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(''), 2600)
    return () => window.clearTimeout(timer)
  }, [toast])

  const liveDocuments = useMemo(() => documents.filter(document => !document.deletedAt), [documents])
  // 全局搜索：先读上次的索引，再在后台增量补新导入/改过的资料；不阻塞书架首屏。
  useEffect(() => {
    let alive = true
    void loadSearchIndex().then(index => { if (alive) setSearchIndexData({ ...index }) }).catch(() => undefined)
    return () => { alive = false }
  }, [])
  useEffect(() => {
    if (booting) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      setSearchIndexing(true)
      void syncSearchIndex(documents, notes, {
        onProgress: progress => { if (!cancelled) setSearchProgress(progress) },
        isCancelled: () => cancelled,
      }).then(result => {
        if (cancelled) return
        setSearchIndexData({ ...result.index })
      }).catch(error => console.warn('[search-index] sync failed', String(error))).finally(() => {
        if (!cancelled) { setSearchIndexing(false); setSearchProgress(null) }
      })
    }, 900)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [booting, documents, notes])
  // 搜索框逐字触发，过滤却要扫全量资料：以前每敲一个字都把整个 App 连同全部瓦片
  // 重渲染一遍，卡片多的时候输入会顿。用 deferred 让输入先上屏，过滤退到低优先级。
  const deferredSearch = useDeferredValue(search)
  const filteredDocuments = useMemo(() => {
    const query = deferredSearch.trim().toLocaleLowerCase()
    return liveDocuments.filter(document => {
      const matchesShelf = page !== 'shelf' || !selectedShelf || document.shelfIds.includes(selectedShelf)
      const matchesQuery = !query || `${document.name} ${document.extension} ${document.course}`.toLocaleLowerCase().includes(query)
      return matchesShelf && matchesQuery
    }).sort((a, b) => b.importedAt - a.importedAt)
  }, [liveDocuments, page, deferredSearch, selectedShelf])
  // 搜索框写着「搜索资料、课程或笔记」，以前笔记页根本没按关键词过滤
  const filteredNotes = useMemo(() => {
    const query = deferredSearch.trim().toLocaleLowerCase()
    if (!query) return notes
    return notes.filter(note => `${note.title} ${note.content}`.toLocaleLowerCase().includes(query))
  }, [notes, deferredSearch])

  const importFiles = async (files: FileList | File[] | null, courseOverride?: string, options?: ImportOptions) => {
    if (!files?.length) return false
    // B089：空文件/超大文件在弹确认框之前就拦下，别让用户点完确认才失败
    const incoming = Array.from(files)
    const rejected = incoming.map(file => ({ file, reason: checkImportFile(file) })).filter(item => item.reason)
    if (rejected.length) {
      const kept = incoming.filter(file => !checkImportFile(file))
      setToast(`${rejected[0].reason}，已跳过 ${rejected.length} 个文件`)
      if (!kept.length) return false
      files = kept
    }
    if (importing.current) {
      importQueueRef.current = [...(importQueueRef.current ?? []), ...Array.from(files)]
      setToast(`正在导入上一批，这 ${files.length} 个已排队`)
      return false
    }
    // 确认弹窗还开着时又选了一批：新选择应该替换旧待确认，而不是被 pendingImportRef
    // 直接 return 丢掉。确认按钮传的是同一个数组引用，所以不会误判。
    if (pendingImportRef.current && pendingImportRef.current.files !== files) {
      const payload = { files: Array.from(files), course: courseOverride, options }
      pendingImportRef.current = payload
      setPendingImport(payload)
      return false
    }
    // 第一道：还没确认过就先弹确认单，一个字节都不写库
    if (!pendingImportRef.current) {
      const list = Array.from(files)
      const payload = { files: list, course: courseOverride, options }
      pendingImportRef.current = payload
      setPendingImport(payload)
      return false
    }
    const pending = pendingImportRef.current
    pendingImportRef.current = null
    const resolvedOptions = options ?? pending?.options
    const collectionId = resolvedOptions?.collectionId
    importing.current = true
    setImportMenu(false)
    setBusy(true)
    let added = 0
    let duplicates = 0
    let failed = 0
    const failedNames: string[] = []
    const importedDocs: DocumentRecord[] = []
    try {
      const existingDocs = (await getDocuments()).filter(document => !document.deletedAt)
      const existingHashes = new Set(existingDocs.map(document => document.hash))
      // 单文件容错：try 放在循环内部，一个文件失败只跳过它，不中断整批。
      // 雨课堂批量下载课件走同一条路径，单份课件异常不能拖垮其余课件。
      for (const file of Array.from(files)) {
        try {
          const hash = await hashFile(file)
          if (existingHashes.has(hash)) {
            duplicates += 1
            // 从课程详情/资料集直接上传旧文件时，文件虽然早就在资料库，也要挂进这门课/这个资料集，
            // 否则用户看到「重复」但点开的资料夹还是空的。
            const same = existingDocs.find(item => item.hash === hash)
            if (same && (courseOverride || collectionId)) {
              let linked = same
              if (courseOverride && linked.course !== courseOverride) linked = { ...linked, course: courseOverride }
              if (collectionId && !linked.shelfIds.includes(collectionId)) linked = { ...linked, shelfIds: [...linked.shelfIds, collectionId] }
              if (linked !== same) {
                await putDocument(linked)
                importedDocs.push(linked)
              }
            }
            continue
          }
          const extension = extensionOf(file.name) || 'file'
          const course = courseOverride ?? selectedCourse
          // 封面只是展示增强，生成失败不能把整份文件判成导入失败。
          const cover = await (course && extension === 'pdf'
            ? createCourseDocumentCover(file)
            : createDocumentCover(file, file.name, course)).catch(() => null)
          const record: DocumentRecord = {
            id: newId(), name: file.name, extension, size: file.size, hash,
            importedAt: Date.now(), lastReadAt: null, progress: 0, shelfIds: collectionId ? [collectionId] : [],
            course, deletedAt: null, starredAt: null, pinnedAt: null, blob: file,
            cover,
          }
          await putDocument(record)
          existingHashes.add(hash)
          importedDocs.push(record)
          added += 1
        } catch (fileError) {
          failed += 1
          failedNames.push(file.name)
        }
      }
      if (courseOverride && !courseNames.includes(courseOverride)) {
        const nextCourses = [...courseNames, courseOverride]
      writeText('ziliaoku-courses', JSON.stringify(nextCourses))
        setCourseNames(nextCourses)
      }
      if (courseOverride && importedDocs.length) {
        const incoming = importedDocs.map(document => makeMaterial('document', document.id, document.name, undefined, document.size))
        saveMaterials(courseOverride, addMaterials(loadMaterials(courseOverride), incoming))
        resolvedOptions?.onImported?.(importedDocs)
      }
      await reload()
      if (!courseOverride) setPage('documents')
      const parts = [`已导入 ${added} 份资料`]
      if (duplicates) parts.push(`跳过 ${duplicates} 个重复`)
      if (failed) parts.push(`${failed} 个失败（${failedNames.slice(0, 3).join('、')}${failedNames.length > 3 ? '…' : ''}）`)
      setToast(parts.join('，'))
      return failed === 0
    } catch (error) {
      await reload().catch(() => undefined)
      setToast(`导入失败：${error instanceof Error ? error.message : String(error)}`)
      return false
    } finally {
      importing.current = false
      setBusy(false)
      if (fileInput.current) fileInput.current.value = ''
      // 上一批结束后接着处理排队的文件，别让用户白选
      const queued = importQueueRef.current
      if (queued?.length) {
        importQueueRef.current = null
        window.setTimeout(() => { void importFiles(queued, courseOverride, options) }, 0)
      }
    }
  }

  sharedHandler.current = files => importFiles(files)

  const openDocument = async (document: DocumentRecord, locator?: SearchLocator | null) => {
    const seq = ++openSeq.current
    setOpening(true)
    try {
      const blob = await loadDocumentBlob(document)
      // 快速点 A 再点 B：A 的字节读得慢，不能让它在 B 之后落地。
      if (!isLatestRequest(seq, openSeq.current)) return
      const updated = { ...document, lastReadAt: Date.now(), blob }
      await putDocument(updated)
      if (!isLatestRequest(seq, openSeq.current)) return
      setReaderLocator(locator ?? null)
      setSelectedDocument(updated)
      await reload()
    } catch (error) {
      if (isLatestRequest(seq, openSeq.current)) setToast(`打开失败：${error instanceof Error ? error.message : String(error)}`)
    } finally {
      if (isLatestRequest(seq, openSeq.current)) setOpening(false)
    }
  }

  const createShelf = async () => {
    const name = draftName.trim()
    if (!name) return
    await putShelf({ id: newId(), name, createdAt: Date.now() })
    setDraftName('')
    setModal(null)
    await reload()
    setToast('书架已创建')
  }

  // 资料库的「资料集」复用同一张 shelves 表：它本来就是一组资料的名字，
  // 只是资料库把它画成一叠纸，不画文件夹图标。这样旧书架数据不会丢。
  const createCollection = async () => {
    const name = draftName.trim()
    if (!name) return
    await putShelf({ id: newId(), name, createdAt: Date.now() })
    setDraftName('')
    setModal(null)
    await reload()
    setToast('资料集已创建')
  }

  const removeCollection = async (shelf: ShelfRecord) => {
    if (!(await askConfirm('删除资料集', `「${shelf.name}」会被删掉，里面的资料不会被删除。`))) return
    await deleteShelf(shelf.id)
    if (selectedShelf === shelf.id) setSelectedShelf(null)
    await reload()
    setToast('资料集已删除')
  }

  const addDocumentsToCollection = async (shelfId: string, ids: string[]) => {
    const targets = documents.filter(document => ids.includes(document.id) && !document.shelfIds.includes(shelfId))
    for (const document of targets) {
      await putDocument({ ...document, shelfIds: [...document.shelfIds, shelfId] })
    }
    await reload()
    if (targets.length) setToast(`已加入 ${targets.length} 份资料`)
  }

  const addCourse = () => {
    const name = draftName.trim()
    if (!name || courseNames.includes(name)) return
    const next = [...courseNames, name]
    writeText('ziliaoku-courses', JSON.stringify(next))
    setCourseNames(next)
    setDraftName('')
    setModal(null)
    setToast('课程已添加')
  }

  const saveNote = async () => {
    const title = draftNoteTitle.trim() || '未命名笔记'
    // 阅读页「写笔记」传进来的是 id 为空串的草稿对象；用 ?? 会把它当成有效 id，
    // 于是每条新笔记都写进同一个空 id，后一条覆盖前一条（A01）。
    const record: NoteRecord = {
      id: selectedNote?.id || newId(), title, content: draftNoteContent,
      updatedAt: Date.now(), documentId: selectedNote?.documentId ?? null,
      anchor: draftNoteAnchor,
    }
    await putNote(record)
    setSelectedNote(null)
    setDraftNoteTitle('')
    setDraftNoteContent('')
    setDraftNoteAnchor(null)
    setModal(null)
    await reload()
    setToast('笔记已保存')
  }

  const moveToTrash = async (document: DocumentRecord) => {
    await putDocument({ ...document, deletedAt: Date.now() })
    setSelectedDocument(null)
    setTrashTarget(null)
    await reload()
    setToast('已移入最近删除')
  }

  /** 批量移入最近删除。逐份写，单份失败不影响其余，最后如实报数。 */
  const batchMoveToTrash = async (targets: DocumentRecord[]) => {
    const stamp = Date.now()
    let done = 0
    const failed: string[] = []
    for (const document of targets) {
      try { await putDocument({ ...document, deletedAt: stamp }); done += 1 } catch { failed.push(document.name) }
    }
    await reload()
    setToast(failed.length ? `已移入最近删除 ${done} 份，${failed.length} 份没成功` : `已把 ${done} 份资料移入最近删除`)
  }

  const toggleDocumentFlag = async (document: DocumentRecord, flag: 'starredAt' | 'pinnedAt') => {
    const value = document[flag] ? null : Date.now()
    const next = { ...document, [flag]: value }
    // 先改界面再落库：星标动画和金色填充同一帧发生，不等 IndexedDB 回来再整页刷新
    setDocuments(current => current.map(item => item.id === document.id ? next : item))
    try {
      await putDocument(next)
      const message = flag === 'starredAt' ? (value ? '已加星标' : '已取消星标') : (value ? '已置顶' : '已取消置顶')
      // 星标动画 0.62s，提示等它收完再出，避免动画中途整页重渲染抢帧
      if (flag === 'starredAt' && value) window.setTimeout(() => setToast(message), 620)
      else setToast(message)
    } catch {
      setDocuments(current => current.map(item => item.id === document.id ? document : item))
      setToast('没保存成功，再点一次')
    }
  }

  /**
   * 重命名只改显示名，不动后缀：用户把「高数.pdf」改成「高数第一章」也该还是 PDF。
   * 只有他明确敲了新的 .xxx 才按新的来，防止手误会把文件类型改坏。
   */
  const renameDocument = async () => {
    const target = renameTarget
    if (!target) return
    const typed = renameDraft.trim()
    if (!typed) { setToast('名字不能为空'); return }
    const oldExt = target.extension || (target.name.includes('.') ? target.name.split('.').pop() ?? '' : '')
    const hasExt = /\.[^./\\]{1,8}$/.test(typed)
    // 改后缀会让路由和阅读器按错格式走（PDF 改成 .docx 仍按 PDF 渲染）。
    // 这里只允许改主文件名，后缀必须和原文件一致；想转格式请用导出，不要靠改名。
    if (hasExt && oldExt && (typed.split('.').pop() ?? '').toLowerCase() !== oldExt.toLowerCase()) {
      setToast('不能改文件后缀，只改前面的名字')
      return
    }
    const name = hasExt || !oldExt ? typed : `${typed}.${oldExt}`
    if (name === target.name) { setRenameTarget(null); return }
    try {
      await putDocument({ ...target, name })
      await reload()
      setToast('已重命名')
      setRenameTarget(null)
    } catch {
      setToast('重命名失败，名字可能已存在')
    }
  }

  /** 我的复习：资料侧三态标记。再点一次同一个状态就是取消，恢复成没标过。 */
  const markDocumentReview = async (document: DocumentRecord, status: ReviewStatus | null) => {
    await putDocument({ ...document, reviewStatus: status, reviewedAt: status ? Date.now() : null })
    await reload()
  }

  const restoreDocument = async (document: DocumentRecord) => {
    await putDocument({ ...document, deletedAt: null })
    await reload()
    setToast('资料已恢复')
  }

  const purgeDocument = async (document: DocumentRecord) => {
    // 彻底删除不可恢复，也不进任何回收站，必须先问一句
    if (!(await askConfirm('彻底删除', `《${document.name}》删掉后无法恢复。`))) return
    await deleteDocument(document)
    await reload()
    setToast('已彻底删除')
  }

  const toggleDocumentShelf = async (shelfId: string) => {
    if (!selectedDocument) return
    // 以列表里的最新记录为准：阅读页里「标记读完」写的是另一份对象，
    // 直接拿 selectedDocument 回写会把进度盖回旧值（A08）。
    const fresh = documents.find(item => item.id === selectedDocument.id) ?? selectedDocument
    const shelfIds = fresh.shelfIds.includes(shelfId)
      ? fresh.shelfIds.filter(id => id !== shelfId)
      : [...fresh.shelfIds, shelfId]
    // blob 必须跟着当前打开的这一份走：列表记录里的 blob 恒为空占位（真身在本机 bin 文件里），
    // 直接用 fresh 会把阅读器已经读出来的二进制换掉，PDF 立刻变成「0 字节」。
    const updated = { ...fresh, shelfIds, blob: selectedDocument.blob.size ? selectedDocument.blob : fresh.blob }
    await putDocument(updated)
    setSelectedDocument(updated)
    await reload()
  }

  /** 阅读进度单独回写：先取最新记录，避免把书架、星标等其它字段覆盖成旧值。 */
  const updateReadingProgress = async (progress: number) => {
    const opened = selectedDocumentRef.current
    if (!opened) return
    const docId = opened.id
    // 翻页会连着触发多次；不排队时后完成的旧请求会把新进度盖回去。
    progressQueue.current = progressQueue.current.then(async () => {
      const fresh = documentsRef.current.find(item => item.id === docId) ?? opened
      const updated = { ...fresh, progress, blob: opened.blob.size ? opened.blob : fresh.blob }
      await putDocument(updated)
      setSelectedDocument(current => (current && current.id === docId ? { ...current, progress } : current))
      setDocuments(current => current.map(item => item.id === docId ? { ...item, progress } : item))
    }).catch(() => { /* 单次进度写失败不阻塞下一次 */ })
    await progressQueue.current
  }

  const exportNote = (note: NoteRecord) => {
    const anchor = note.anchor
    const anchorLabel = anchor
      ? anchor.kind === 'pdf' ? `PDF 第 ${anchor.page ?? 1} 页` : anchor.kind === 'epub' ? `EPUB 第 ${(anchor.chapter ?? 0) + 1} 节` : '正文'
      : ''
    const anchorMeta = anchor ? `\n\n> 锚点：${anchorLabel}${anchor.cfi ? ` · ${anchor.cfi}` : ''}\n> 文件校验：${anchor.fileHash.slice(0, 16)}` : ''
    const blob = new Blob([`# ${note.title}\n\n${note.content}${anchorMeta}\n`], { type: 'text/markdown;charset=utf-8' })
    // 文件名去掉 Windows/Android 非法字符，避免保存失败或路径穿越
    const safeName = (note.title || '未命名笔记').replace(/[\\/:*?"<>|\r\n]+/g, '_').trim().slice(0, 80) || '未命名笔记'
    const fileName = `${safeName}.md`
    const bridge = (window as unknown as { LibraryImport?: { beginExport: (name: string) => string; exportChunk: (id: string, data: string) => void; openExport: (id: string) => void; cancelExport?: (id: string) => void } }).LibraryImport
    if (bridge) {
      let id = ''
      try {
        id = bridge.beginExport(fileName)
        if (!id) throw new Error('系统没有给导出分配临时文件')
        const CHUNK = 24576
        void (async () => {
          let opened = false
          try {
            for (let offset = 0; offset < blob.size; offset += CHUNK) {
              const bytes = new Uint8Array(await blob.slice(offset, offset + CHUNK).arrayBuffer())
              bridge.exportChunk(id, btoa(String.fromCharCode(...bytes)))
            }
            bridge.openExport(id)
            opened = true
          } catch (error) {
            setToast(`导出失败：${error instanceof Error ? error.message : String(error)}`)
          } finally {
            if (!opened) { try { bridge.cancelExport?.(id) } catch { /* 忽略清理失败 */ } }
          }
        })()
      } catch (error) {
        if (id) { try { bridge.cancelExport?.(id) } catch { /* 忽略清理失败 */ } }
        setToast(`导出失败：${error instanceof Error ? error.message : String(error)}`)
      }
      return
    }
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
  }

  const pageTitle = page === 'record' ? '课堂录音' : page === 'home' ? '资料' : page === 'shelf' ? '分类' : page === 'documents' ? '资料库' : page === 'courses' ? '课程中心' : page === 'notes' ? '笔记' : page === 'trash' ? '最近删除' : page === 'import' ? '导入' : page === 'quiz' ? '真题' : page === 'review' ? '我的复习' : page === 'timetable' ? '课表' : page === 'calendar' ? '校历倒计时' : page === 'fitness' ? '体测计算' : page === 'pickup' ? '取件码' : page === 'campus' ? '校园服务' : page === 'tools' ? '学习工具' : page === 'life' ? '校园生活' : page === 'map' ? '校园地图' : page === 'agent' ? 'Agent' : page === 'radar' ? '截止雷达与课醒' : page === 'cloud' ? '云端中心' : page === 'widgets' ? '桌面小组件' : page === 'privacy' ? '隐私政策' : page === 'search' ? '全局搜索' : '我'

  // 阅读页用的 blob 地址按「当前打开的资料」建一次，换资料时再释放；以前每次渲染都新建一个，从不释放
  const readerUrl = useMemo(() => (selectedDocument ? URL.createObjectURL(selectedDocument.blob) : ''), [selectedDocument?.id, selectedDocument?.blob])
  useEffect(() => () => { if (readerUrl) URL.revokeObjectURL(readerUrl) }, [readerUrl])

  if (selectedDocument) {
    return <Reader document={selectedDocument} shelves={shelves} notes={notes} url={readerUrl} initialLocator={readerLocator} onClose={() => { runBackMotion(() => { setSelectedDocument(null); setReaderLocator(null); void reload() }) }} onProgress={progress => void updateReadingProgress(progress)} onTrash={() => void moveToTrash(selectedDocument)} onToggleShelf={shelfId => void toggleDocumentShelf(shelfId)} onNewNote={anchor => {
      setSelectedNote({ id: '', title: `关于${selectedDocument.name}`, content: '', updatedAt: Date.now(), documentId: selectedDocument.id, anchor })
      setDraftNoteTitle(`关于${selectedDocument.name}`)
      setDraftNoteContent('')
      setDraftNoteAnchor(anchor)
      setModal('note')
      setSelectedDocument(null)
      setReaderLocator(null)
    }} />
  }

  return (
    <div className={`app-shell page-${page}`} onDragOver={event => { event.preventDefault() }} onDrop={event => { event.preventDefault(); void importFiles(event.dataTransfer.files) }}>
      <aside className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}>
        <div className="brand-row"><img src={geek.appearance.logoImage || '/app-icon.png'} alt="" className="brand-icon" /><span>U资料</span><button type="button" className="icon-button mobile-close" aria-label="关闭导航" onClick={() => setMobileNav(false)}><X size={18} /></button></div>

        <nav className="primary-nav">{visibleNavItems.map(item => {
          const Icon = item.icon
          return <button type="button" key={item.id} className={`nav-item ${page === item.id ? 'active' : ''}`} onClick={() => { switchRootPage(item.id); setMobileNav(false) }}><Icon size={18} strokeWidth={1.8} /><span>{item.label}</span>{item.id === 'documents' && liveDocuments.length > 0 && <small>{liveDocuments.length}</small>}</button>
        })}</nav>
        <div className="nav-caption shelf-caption"><span>我的书架</span><button type="button" className="tiny-button" aria-label="新建书架" onClick={() => { setDraftName(''); setModal('shelf') }}><Plus size={15} /></button></div>
        <nav className="shelf-nav">{shelves.map((shelf, index) => <button type="button" key={shelf.id} className={`nav-item ${selectedShelf === shelf.id && page === 'shelf' ? 'active' : ''}`} onClick={() => { setSelectedShelf(shelf.id); setPage('shelf'); setMobileNav(false) }}><span className={`shelf-dot shelf-dot-${index % 5}`} /><span>{shelf.name}</span></button>)}{shelves.length === 0 && <div className="sidebar-empty">还没有书架</div>}</nav>
        <div className="sidebar-spacer" />
        <button type="button" className={`nav-item settings-link ${page === 'settings' ? 'active' : ''}`} onClick={() => switchRootPage('settings')}><Settings2 size={18} /><span>设置</span></button>
      </aside>
      {mobileNav && <button type="button" className="scrim" aria-label="关闭导航" onClick={() => setMobileNav(false)} />}
      <main className="main-area">
        <header className="topbar"><button type="button" className="icon-button mobile-menu" aria-label="打开导航" onClick={() => setMobileNav(true)}><Menu size={19} /></button><div className="breadcrumbs"><span>U资料</span><ChevronRight size={14} /><b>{pageTitle}</b></div><div className="topbar-actions">{page !== 'record' && <label className="search-box"><Search size={16} /><input value={search} maxLength={100} aria-label="搜索资料、课程或笔记" onChange={event => handleSearchChange(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && search.trim()) { setPage('search'); event.currentTarget.blur() } }} placeholder="搜索资料、课程或笔记" /><kbd>⌘ K</kbd></label>}{page !== 'timetable' && <button type="button" className="button button-primary top-import" onClick={() => setImportMenu(true)} disabled={busy}><Plus size={16} />{busy ? '正在导入' : '导入资料'}</button>}{page !== 'timetable' && <button type="button" className="icon-button" aria-label="新建笔记" title="新建笔记" onClick={() => { setSelectedNote(null); setDraftNoteTitle(''); setDraftNoteContent(''); setDraftNoteAnchor(null); setModal('note') }}><FilePlus2 size={18} /></button>}</div></header>
        <input ref={fileInput} className="visually-hidden" type="file" multiple onChange={event => { const files = Array.from(event.target.files ?? []); event.target.value = ''; const collectionId = pendingCollectionRef.current ?? undefined; pendingCollectionRef.current = null; if (files.length) void importFiles(files, undefined, collectionId ? { collectionId } : undefined) }} />
        <div className={`page-content ${pageAnim}`} key={page} hidden={page === 'record'}>
          {booting ? <Skeleton variant="grid" rows={8} /> : <>
          {page === 'home' && <HomePage documents={filteredDocuments} shelves={shelves} mode={viewMode} onMode={setViewMode} search={search} onSearch={handleSearchChange} onImport={() => setImportMenu(true)} onOpen={document => void openDocument(document)} onToggleStar={document => void toggleDocumentFlag(document, 'starredAt')} onLongPress={(document, x, y) => setTileMenu({ document, x, y, at: Date.now() })} onMenuClose={() => setTileMenu(null)} onBatchTrash={batchMoveToTrash} selectRequest={selectRequest?.page === 'home' ? selectRequest.id : null} onSelectRequestDone={() => setSelectRequest(null)} />}
          {page === 'shelf' && <section><PageHeading title={selectedShelf ? shelves.find(shelf => shelf.id === selectedShelf)?.name ?? '我的书架' : '我的书架'} actions={<button type="button" className="button button-secondary" onClick={() => { setDraftName(''); setModal('shelf') }}><Plus size={16} />新建书架</button>} /><div className="shelf-grid">{shelves.map((shelf, index) => <button type="button" key={shelf.id} className={`shelf-card ${selectedShelf === shelf.id ? 'selected' : ''}`} onClick={() => setSelectedShelf(selectedShelf === shelf.id ? null : shelf.id)}><div className={`shelf-cover shelf-art-${index % 6}`}><span>{shelf.name.slice(0, 1)}</span><div className="shelf-books"><i /><i /><i /></div></div><b>{shelf.name}</b><small>{liveDocuments.filter(document => document.shelfIds.includes(shelf.id)).length} 份资料</small><button type="button" className="shelf-remove" aria-label={`删除${shelf.name}`} onClick={async event => { event.stopPropagation(); if (!(await askConfirm('删除书架', `「${shelf.name}」会被删掉，书架里的资料不会被删除。`))) return; void deleteShelf(shelf.id).then(reload); if (selectedShelf === shelf.id) setSelectedShelf(null) }}><MoreHorizontal size={17} /></button></button>)}</div>{selectedShelf && <div className="shelf-filter-label"><span>书架内资料</span><button type="button" onClick={() => setSelectedShelf(null)}>清除筛选 <X size={14} /></button></div>}<DocumentCollection documents={filteredDocuments} mode={viewMode} onMode={setViewMode} onOpen={document => void openDocument(document)} onToggleStar={document => void toggleDocumentFlag(document, 'starredAt')} onLongPress={(document, x, y) => setTileMenu({ document, x, y, at: Date.now() })} emptyTitle={selectedShelf ? '这个书架还没有资料' : '还没有资料'} emptyAction={() => pickFiles()} onBatchTrash={batchMoveToTrash} selectRequest={selectRequest?.page === 'shelf' ? selectRequest.id : null} onSelectRequestDone={() => setSelectRequest(null)} /></section>}
          {page === 'documents' && <DocumentsShelf documents={filteredDocuments} shelves={shelves} mode={viewMode} onMode={setViewMode} onOpen={document => void openDocument(document)} onToggleStar={document => void toggleDocumentFlag(document, 'starredAt')} onLongPress={(document, x, y) => setTileMenu({ document, x, y, at: Date.now() })} onMenuClose={() => setTileMenu(null)} search={search} onSearch={handleSearchChange} onImport={() => pickFiles()} onBatchTrash={batchMoveToTrash} selectRequest={selectRequest?.page === 'documents' ? selectRequest.id : null} onSelectRequestDone={() => setSelectRequest(null)} onCreateCollection={() => { setDraftName(''); setModal('collection') }} onDeleteCollection={shelf => void removeCollection(shelf)} onAddToCollection={addDocumentsToCollection} onImportToCollection={shelfId => { void pickFiles('all', { collectionId: shelfId }) }} />}
          {page === 'import' && <ImportPage busy={busy} onBack={() => goBackOrPage('timetable')} onLocalImport={() => pickFiles()} onScanDevice={scanLocalDocs} canScanDevice={Boolean((window as unknown as { LocalFiles?: unknown }).LocalFiles)} />}
          {page === 'courses' && <CoursesPage courses={courseNames} documents={liveDocuments} onBack={() => goBackOrPage('import')} onCreate={() => { setDraftName(''); setModal('course') }} onSelect={setSelectedCourse} selectedCourse={selectedCourse} onImport={() => pickFiles()} onOpen={document => void openDocument(document)} onRainImport={async (file, course) => { if (!await importFiles([file], course)) throw new Error("保存失败") }} />}
          {page === 'notes' && <NotesPage notes={filteredNotes} documents={liveDocuments} onCreate={() => { setSelectedNote(null); setDraftNoteTitle(''); setDraftNoteContent(''); setDraftNoteAnchor(null); setModal('note') }} onEdit={note => { setSelectedNote(note); setDraftNoteTitle(note.title); setDraftNoteContent(note.content); setDraftNoteAnchor(note.anchor ?? null); setModal('note') }} onOpenAnchor={note => { const target = note.documentId ? liveDocuments.find(document => document.id === note.documentId) : undefined; if (!target || !note.anchor) return; const locator: SearchLocator = note.anchor.kind === 'pdf' ? { kind: 'pdf', page: note.anchor.page ?? 1 } : note.anchor.kind === 'epub' ? { kind: 'epub', chapter: note.anchor.chapter ?? 0, cfi: note.anchor.cfi } : { kind: 'text', offset: note.anchor.offset ?? 0 }; void openDocument(target, locator) }} onDelete={async note => { if (await askConfirm('删除笔记', `「${note.title}」删掉后不能恢复。`)) void deleteNote(note.id).then(reload) }} onExport={exportNote} />}
          {page === 'search' && <SearchPage documents={liveDocuments} notes={notes} index={searchIndexData} query={search} onQueryChange={handleSearchChange} progress={searchProgress} indexing={searchIndexing} onOpenDocument={(document, locator) => void openDocument(document, locator)} onOpenNote={note => { setSelectedNote(note); setDraftNoteTitle(note.title); setDraftNoteContent(note.content); setDraftNoteAnchor(note.anchor ?? null); setModal('note') }} />}
          {page === 'calendar' && <ErrorBoundary label="校历倒计时"><CalendarPage /></ErrorBoundary>}
          {page === 'fitness' && <ErrorBoundary label="体测计算"><FitnessPage /></ErrorBoundary>}
          {page === 'pickup' && <ErrorBoundary label="取件码"><PickupPage /></ErrorBoundary>}
          {page === 'campus' && <ErrorBoundary label="校园服务"><CampusPage /></ErrorBoundary>}
          {page === 'tools' && <ErrorBoundary label="学习工具"><ToolsPage /></ErrorBoundary>}
          {page === 'life' && <ErrorBoundary label="校园生活"><CampusLifePage /></ErrorBoundary>}
          {page === 'map' && <ErrorBoundary label="校园地图"><CampusMapPage /></ErrorBoundary>}
          {page === 'agent' && <ErrorBoundary label="Agent"><AgentPage onNavigate={target => setPage(target as Page)} /></ErrorBoundary>}
          {page === 'radar' && <ErrorBoundary label="截止雷达与课醒"><RadarPage onOpenPdfPage={(docId, pageNum) => { const target = liveDocuments.find(d => d.id === docId); if (target) void openDocument(target, { kind: 'pdf', page: pageNum }) }} /></ErrorBoundary>}
          {page === 'cloud' && <ErrorBoundary label="云同步"><section className="settings-page">
            <div className="settings-group">
              <p className="settings-title">云端中心已整合到「设置 → 云同步（可选登录）」</p>
              <p className="settings-note">旧的社区/帖子入口已下线，云账号登录、跨设备同步和崩溃报警都在新的云同步面板里。</p>
              <div className="settings-chips"><button type="button" className="settings-chip active" onClick={() => setPage('settings')}>去设置里的云同步</button></div>
            </div>
          </section></ErrorBoundary>}
          {page === 'widgets' && <ErrorBoundary label="桌面小组件"><WidgetsHubPage onNavigate={target => setPage(target as Page)} /></ErrorBoundary>}
          {page === 'quiz' && <ErrorBoundary label="真题"><QuizPage /></ErrorBoundary>}
          {page === 'review' && <ErrorBoundary label="我的复习">
            <ReviewPage
              documents={liveDocuments}
              onMark={(document, status) => void markDocumentReview(document, status)}
              onOpenDocument={document => void openDocument(document)}
              onOpenRecording={id => { setRecorderOpenId(id); setPage('record') }}
              onNavigate={target => setPage(target as Page)}
            />
          </ErrorBoundary>}
          {page === 'timetable' && <ErrorBoundary label="课表">
            <TimetablePage
              documents={liveDocuments}
              onOpenDocument={id => { const target = liveDocuments.find(document => document.id === id); if (target) void openDocument(target) }}
              onOpenRecording={id => { setRecorderOpenId(id); setPage('record') }}
              onImport={(files, course, options) => { void importFiles(files, course, options) }}
            />
          </ErrorBoundary>}
          {page === 'privacy' && <ErrorBoundary label="隐私政策"><PrivacyPage onBack={() => goBackOrPage('settings')} /></ErrorBoundary>}
          {page === 'trash' && <TrashPage documents={documents.filter(document => document.deletedAt)} onRestore={document => void restoreDocument(document)} onPurge={document => void purgeDocument(document)} onBack={() => goBackOrPage('settings')} />}
          </>}
          {page === 'settings' && <ProfilePage documents={liveDocuments} noteCount={notes.length} shelfCount={shelves.length} trashCount={documents.filter(document => document.deletedAt).length} onNavigate={setPage} onOpen={document => void openDocument(document)} onDataRestored={() => reload()} />}
        </div>
        {/* 录音器常驻在页面容器外面：切到别的页面不会卸载，录音/转写继续跑；离开录音页时自己缩成底部小条（1.8.2） */}
        <ErrorBoundary label="课堂录音">
          <div className="page-content" hidden={page !== 'record'} data-record-host>
            <Recorder
              active={page === 'record'}
              initialOpenId={recorderOpenId}
              onInitialOpen={() => setRecorderOpenId('')}
              onDataChanged={() => void reload()}
              onMinimize={minimizeRecord}
              onExpand={() => setPage('record')}
              autoStartToken={recordAutoToken}
            />
          </div>
        </ErrorBoundary>
      </main>
      {importMenu && <ImportCenter
        busy={busy}
        hasLocalFiles={Boolean((window as unknown as { LocalFiles?: unknown }).LocalFiles)}
        onClose={() => setImportMenu(false)}
        onPick={kind => { setImportMenu(false); void pickFiles(kind) }}
        onScan={mode => { setImportMenu(false); scanLocalDocs(mode === 'recent' ? 'recent' : 'all') }}
      />}
      {localDocs.open && <LocalDocsDialog docs={localDocs.files} loading={localDocs.loading} denied={localDocs.denied} initialTab={localDocs.initialTab} onClose={() => setLocalDocs(state => ({ ...state, open: false }))} onImport={paths => importLocalDocs(paths)} />}
      {trashTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setTrashTarget(null) }}><div className="modal confirm-modal" role="dialog" aria-modal="true"><div className="modal-heading"><div><h2>移入最近删除？</h2><p>《{trashTarget.name}》可在最近删除里找回。</p></div><button type="button" className="icon-button" aria-label="取消" onClick={() => setTrashTarget(null)}><X size={18} /></button></div><div className="confirm-actions"><button type="button" className="button button-secondary" onClick={() => setTrashTarget(null)}>取消</button><button type="button" className="button button-danger" onClick={() => void moveToTrash(trashTarget)}><Trash2 size={15} />移入删除</button></div></div></div>}
      {renameTarget && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setRenameTarget(null) }}><div className="modal" role="dialog" aria-modal="true"><div className="modal-heading"><div><h2>重命名</h2></div><button type="button" className="icon-button" aria-label="取消" onClick={() => setRenameTarget(null)}><X size={18} /></button></div><label className="field-label">新名字<input value={renameDraft} maxLength={120} onChange={event => setRenameDraft(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void renameDocument() }} placeholder="输入新的名字" /></label><div className="modal-footer"><button type="button" className="button button-secondary" onClick={() => setRenameTarget(null)}>取消</button><button type="button" className="button button-primary" onClick={() => void renameDocument()}><Check size={16} />保存</button></div></div></div>}
      {busy && importLabel && <div className="import-progress-toast" role="status"><Loading size="sm" /><span>正在导入<b>{importLabel}</b></span></div>}
      {opening && <OpeningOverlay />}
      {tileMenu && <><button type="button" className="context-scrim" aria-label="关闭菜单" onClick={() => { if (Date.now() - tileMenu.at < 260) return; setTileMenu(null) }} onContextMenu={event => { event.preventDefault(); setTileMenu(null) }} /><div className="context-menu" onClickCapture={event => { if (Date.now() - tileMenu.at < 260) { event.preventDefault(); event.stopPropagation() } }} style={{ left: Math.max(10, Math.min(tileMenu.x - 55, window.innerWidth - 160)), top: Math.max(10, Math.min(tileMenu.y - 20, window.innerHeight - 230)) }}>
        <button type="button" onClick={() => { const doc = tileMenu.document; setTileMenu(null); setRenameDraft(doc.name.replace(/\.[^./\\]+$/, '')); setRenameTarget(doc) }}><Pencil size={16} />重命名</button>
        <button type="button" onClick={() => { const doc = tileMenu.document; setTileMenu(null); void toggleDocumentFlag(doc, 'starredAt') }}>{tileMenu.document.starredAt ? <><StarOff size={16} />取消收藏</> : <><Star size={16} />收藏</>}</button>
        <button type="button" onClick={() => { const doc = tileMenu.document; setTileMenu(null); void toggleDocumentFlag(doc, 'pinnedAt') }}>{tileMenu.document.pinnedAt ? <><PinOff size={16} />取消置顶</> : <><Pin size={16} />置顶</>}</button>
        <button type="button" onClick={() => { const doc = tileMenu.document; setTileMenu(null); setSelectRequest({ id: doc.id, page }) }}><ListChecks size={16} />多选</button>
        <button type="button" className="danger" onClick={() => { const doc = tileMenu.document; setTileMenu(null); setTrashTarget(doc) }}><Trash2 size={16} />删除</button>
      </div></>}
      {pendingImport && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) { pendingImportRef.current = null; setPendingImport(null) } }}><div className="modal import-confirm-modal" role="dialog" aria-modal="true">
        <div className="modal-heading"><div><h2>导入这 {pendingImport.files.length} 个文件？</h2></div><button type="button" className="icon-button" aria-label="取消" onClick={() => { pendingImportRef.current = null; setPendingImport(null) }}><X size={18} /></button></div>
        <ul className="import-confirm-list">
          {pendingImport.files.slice(0, 5).map((file, index) => <li key={`${file.name}-${file.size}-${index}`}>{file.name}<small>{Math.round(file.size / 1024)} KB</small></li>)}
          {pendingImport.files.length > 5 && <li className="more">还有 {pendingImport.files.length - 5} 个…</li>}
        </ul>
        {pendingImport.options?.collectionId && <p className="import-confirm-hint">导入后会直接加入当前资料集</p>}
        <div className="modal-footer">
          <button type="button" className="button button-secondary" onClick={() => { pendingImportRef.current = null; setPendingImport(null) }}>取消</button>
          <button type="button" className="button button-primary" onClick={() => { const payload = pendingImport; setPendingImport(null); if (payload) void importFiles(payload.files, payload.course, payload.options) }}><Check size={16} />确认导入</button>
        </div>
      </div></div>}
      {modal && <div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) setModal(null) }}><div className={`modal ${modal === 'note' ? 'note-modal' : ''}`} role="dialog" aria-modal="true">
        <div className="modal-heading"><div><h2>{modal === 'shelf' ? '新建书架' : modal === 'collection' ? '新建资料集' : modal === 'course' ? '添加课程' : selectedNote?.id ? '编辑笔记' : '新建笔记'}</h2></div><button type="button" className="icon-button" aria-label="关闭" onClick={() => setModal(null)}><X size={18} /></button></div>
        {modal === 'note' ? <><input className="note-title-input" aria-label="笔记标题" value={draftNoteTitle} maxLength={120} onChange={event => setDraftNoteTitle(event.target.value)} placeholder="笔记标题" /><textarea className="note-content-input" aria-label="笔记内容" maxLength={20000} value={draftNoteContent} onChange={event => setDraftNoteContent(event.target.value)} placeholder="记录想法、摘录和待办…" /><div className="modal-footer"><span>本机</span><button type="button" className="button button-primary" onClick={() => void saveNote()}><Check size={16} />保存笔记</button></div></> : <><label className="field-label">名称<input value={draftName} maxLength={40} onChange={event => setDraftName(event.target.value)} onKeyDown={event => event.key === 'Enter' && (modal === 'shelf' ? void createShelf() : modal === 'collection' ? void createCollection() : addCourse())} placeholder={modal === 'shelf' ? '例如：阅读清单' : modal === 'collection' ? '例如：生态学期末' : '例如：现代文学导论'} /></label><div className="modal-footer"><button type="button" className="button button-secondary" onClick={() => setModal(null)}>取消</button><button type="button" className="button button-primary" onClick={() => modal === 'shelf' ? void createShelf() : modal === 'collection' ? void createCollection() : addCourse()}><Plus size={16} />{modal === 'shelf' ? '创建书架' : modal === 'collection' ? '创建资料集' : '添加课程'}</button></div></>}
      </div></div>}
      {showSelfCheck && build && <div className="modal-backdrop"><div className="modal selfcheck-modal" role="dialog" aria-modal="true"><div className="modal-heading"><div><h2>版本自检</h2><p>先确认你用的是这次装的包</p></div><button type="button" className="icon-button" aria-label="关闭" onClick={() => { writeText('zlk-selfcheck', build.versionName); setShowSelfCheck(false) }}><X size={18} /></button></div><ul className="update-notes"><li>界面版本：{__APP_VERSION__}</li><li>安装包版本：{build.versionName}</li><li>包名：{build.packageName}</li></ul>{build.versionName !== __APP_VERSION__ ? <p className="selfcheck-bad">装的是 {build.versionName}，界面停在 {__APP_VERSION__}，是旧缓存：点「清缓存并重启」。</p> : <p className="selfcheck-ok">界面与安装包一致，可以正常使用。</p>}<div className="modal-footer">{build.versionName !== __APP_VERSION__ && <button type="button" className="button button-secondary" onClick={() => clearWebCache()}>清缓存并重启</button>}<button type="button" className="button button-primary" onClick={() => { writeText('zlk-selfcheck', build.versionName); setShowSelfCheck(false) }}><Check size={16} />我知道了</button></div></div></div>}
      {showUpdate && <div className="modal-backdrop"><div className="modal update-modal" role="dialog" aria-modal="true"><div className="modal-heading"><div><h2>更新到 {__APP_VERSION__}（{RELEASE_STATUS}）</h2><p>本次更新内容</p></div><button type="button" className="icon-button" aria-label="关闭" onClick={() => { writeText('ziliaoku-last-version', __APP_VERSION__); setShowUpdate(false) }}><X size={18} /></button></div><ul className="update-notes">{(RELEASE_NOTES_CURRENT.length ? RELEASE_NOTES_CURRENT : ['本版以稳定性修复为主。']).map(note => <li key={note}>{note}</li>)}</ul><div className="modal-footer"><span>音频、笔记、资料只存本机</span><button type="button" className="button button-primary" onClick={() => { writeText('ziliaoku-last-version', __APP_VERSION__); setShowUpdate(false) }}><Check size={16} />知道了</button></div></div></div>}
      {forceUpdate && <UpdatePanel forced initialCheck={forceUpdate} onClose={exitApp} />}
      {toast && <div className="toast"><Check size={16} />{toast}</div>}
      <ConfirmHost />
      <nav className="mobile-tabbar">{bottomModules.map(mod => {
        const Icon = MODULE_ICONS[mod.id] || BookOpen
        const active = isBottomTabActive(mod.id, page, bottomModules.map(m => m.id))
        return <button type="button" key={mod.id} className={active ? 'active' : ''} onClick={() => switchRootPage(mod.target as Page)}><Icon size={24} strokeWidth={1.7} /><span>{mod.bottomLabel || mod.label}</span></button>
      })}</nav>
    </div>
  )
}


export default App
