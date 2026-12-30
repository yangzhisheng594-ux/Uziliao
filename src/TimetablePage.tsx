/**
 * 课表页：周课表网格。
 *
 * 上面一行是「第 N 周 + 周一到周日的日期」，左边一列是节次和时间，
 * 中间按星期几 × 节次铺格子，一门课按它占的节次跨行显示，点一下进课程详情。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { MouseEvent as ReactMouseEvent } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Download, FileJson, KeyRound, Minus, Plus, Upload } from 'lucide-react'
import { ICS_ACCEPT } from './lib/filetypes'
import {
  DEFAULT_SLOTS, WEEKDAY_LABELS, loadBlocks, loadTerm, maxWeekFor, saveBlocks, saveTerm,
  weekOf, weekSchedule, weekdayOf,
  type CourseBlock, type Term,
} from './lib/timetable'
import { mergeBlocks, parseIcsBlocks } from './lib/courseImport'
import { exportTimetableJson, parseTimetableJson } from './lib/timetableJson'
import { timetableToIcs } from './lib/timetableIcs'
import { courseTableTemplateCsv, parseCourseTableFile } from './lib/timetableTable'
import { saveTextFile } from './lib/saveTextFile'
import { overlapLayout } from './lib/timetableOverlap'
import { readText, writeText } from './lib/safeStorage'
import { formatDayTitle, formatWeekLabel } from './lib/scheduleLabels'
import { openExternal } from './lib/links'
import { CourseDetail } from './CourseDetail'
import { AddCoursePage, type AddCourseValues, type CourseSegment } from './AddCoursePage'
import { CampusAccountPanel } from './CampusAccountPanel'
import './Timetable.css'

const TOTAL_ROWS = 12
const IS_ANDROID = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
const COURSE_COLORS = ['#9c7a5b', '#8fae4e', '#5b9bd5', '#a983c9', '#df8a5f', '#57b2a3', '#c8797f', '#7d8ccb']

function colorOf(name: string): string {
  let hash = 0
  for (let index = 0; index < name.length; index += 1) hash = (hash * 31 + name.charCodeAt(index)) >>> 0
  return COURSE_COLORS[hash % COURSE_COLORS.length]
}

type DocLite = { id: string; name: string; extension: string; size: number; importedAt: number; course: string }
type ImportOptions = { onImported?: (documents: { id: string; name: string; size: number }[]) => void }
type ImportFailure = { title: string; message: string; details: string[] }

export function TimetablePage({ documents, onOpenDocument, onOpenRecording, onImport }: {
  documents: DocLite[]
  onOpenDocument: (id: string) => void
  onOpenRecording: (id: string) => void
  onImport: (files: File[], course: string, options?: ImportOptions) => void
}) {
  const [blocks, setBlocks] = useState<CourseBlock[]>(loadBlocks)
  const [term, setTerm] = useState<Term>(loadTerm)
  // preview 是空白格点出来的灰色加号；再点这个加号才进「手动添课」整页。
  const [preview, setPreview] = useState<CourseSegment | null>(null)
  const [previewRun, setPreviewRun] = useState<{ weekday: number; slot: number; low: number; high: number } | null>(null)
  const [previewCount, setPreviewCount] = useState(2)
  const [rangeSheet, setRangeSheet] = useState(false)
  const [adding, setAdding] = useState<CourseSegment | null>(null)
  const [addWeeksText, setAddWeeksText] = useState('')
  // 查日期：主界面点标题/日历键，选一个具体日子就跳到那一周，不再让人手填「第几周、一共几周」
  const [jumpOpen, setJumpOpen] = useState(false)
  const [pickedDate, setPickedDate] = useState('')
  // 点周几表头：整列铺一条淡灰底，表示「看这天的安排」，不是加课；再点一下收起
  const [focusWeekday, setFocusWeekday] = useState(0)
  // 年月日分开存：点哪一位改哪一位，改年份时月日保持不动
  const [draftDate, setDraftDate] = useState({ y: '', m: '', d: '' })
  const [importNote, setImportNote] = useState('')
  const [importToast, setImportToast] = useState('')
  const [importFailure, setImportFailure] = useState<ImportFailure | null>(null)
  const [saveHint, setSaveHint] = useState('')
  const [importGuide, setImportGuide] = useState(false)
  // 华农教务账号面板：跟「我」页头像共用同一个面板，导入结果两边一致
  const [campusOpen, setCampusOpen] = useState(false)
  const [wechatHint, setWechatHint] = useState('')
  const [icsPaste, setIcsPaste] = useState('')
  const [activeBlock, setActiveBlock] = useState<CourseBlock | null>(null)
  const [activeBlockWeek, setActiveBlockWeek] = useState<number | null>(null)
  const [viewWeek, setViewWeek] = useState(() => weekOf(loadTerm(), new Date()) || 1)
  // 周数输入框的本地草稿：允许中途清空重打，不会一删就跳回 1，也不会把输入黏住
  const [weekDraft, setWeekDraft] = useState('')
  const fileRef = useRef<HTMLInputElement>(null)
  const jsonFileRef = useRef<HTMLInputElement>(null)
  const tableFileRef = useRef<HTMLInputElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const scrollRafRef = useRef(0)
  const scrollLockRef = useRef<number | null>(null)
  const scrollLockTimerRef = useRef<number | null>(null)
  const lastScrollWeekRef = useRef(0)
  const suppressTapRef = useRef(0)

  useEffect(() => () => {
    if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current)
    if (scrollLockTimerRef.current) window.clearTimeout(scrollLockTimerRef.current)
  }, [])

  /** 程序切周时把横向滚动条送到目标周；页面上直接左右拖是自由滚动，不回弹。 */
  const scrollToWeek = useCallback((week: number, smooth = false) => {
    const el = viewportRef.current
    if (!el) return
    const width = el.clientWidth
    if (!width) return
    const target = Math.max(1, week)
    if (scrollLockTimerRef.current) window.clearTimeout(scrollLockTimerRef.current)
    scrollLockRef.current = target
    lastScrollWeekRef.current = target
    const maxLeft = Math.max(0, el.scrollWidth - width)
    const left = Math.min((target - 1) * width, maxLeft)
    el.scrollTo({ left, behavior: smooth ? 'smooth' : 'auto' })
    // 平滑滚动期间不要被 onScroll 的中间周次把标题带跑；到站或超时后释放
    scrollLockTimerRef.current = window.setTimeout(() => {
      scrollLockRef.current = null
      scrollLockTimerRef.current = null
    }, smooth ? 700 : 80)
  }, [])

  /** 横向滚动停在两周边界之间时，表头以左边露出的那一周为准，不强行吸回整周。 */
  const handleViewportScroll = useCallback(() => {
    if (scrollRafRef.current) return
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0
      const el = viewportRef.current
      if (!el) return
      suppressTapRef.current = Date.now() + 180
      const width = el.clientWidth || 1
      const lock = scrollLockRef.current
      if (lock !== null) {
        // 平滑滚动还没到目标周：忽略中间位置；到站后释放锁
        if (Math.abs(el.scrollLeft - (lock - 1) * width) > 2 && el.scrollLeft < Math.max(0, el.scrollWidth - width) - 2) return
        scrollLockRef.current = null
        return
      }
      const next = Math.min(Math.max(1, Math.floor((el.scrollLeft + 2) / width) + 1), Math.round(el.scrollWidth / width))
      if (next === lastScrollWeekRef.current) return
      lastScrollWeekRef.current = next
      setViewWeek(next)
    })
  }, [])

  // 查日期不在本学期这类轻提示只飘一下，不长期占着课表上方
  useEffect(() => {
    if (!importNote) return
    const timer = window.setTimeout(() => setImportNote(''), 4000)
    return () => window.clearTimeout(timer)
  }, [importNote])

  // 导入成功只闪一下：悬浮提示 2 秒自动消失，不占布局、不把课表往下挤
  useEffect(() => {
    if (!importToast) return
    const timer = window.setTimeout(() => setImportToast(''), 2000)
    return () => window.clearTimeout(timer)
  }, [importToast])

  // 课表里的四层浮层吃返回键（B032）：按返回逐层收起
  useEffect(() => {
    const back = (event: Event) => {
      if (importFailure) { event.preventDefault(); setImportFailure(null); return }
      if (activeBlock) { event.preventDefault(); setActiveBlock(null); setActiveBlockWeek(null); return }
      if (rangeSheet) { event.preventDefault(); setRangeSheet(false); return }
      if (adding) { event.preventDefault(); setAdding(null); return }
      if (importGuide) { event.preventDefault(); setImportGuide(false); return }
      if (jumpOpen) { event.preventDefault(); setJumpOpen(false); return }
      if (preview) { event.preventDefault(); setPreview(null); setPreviewRun(null); return }
    }
    window.addEventListener('library-back', back)
    return () => window.removeEventListener('library-back', back)
  }, [activeBlock, rangeSheet, adding, importGuide, jumpOpen, preview, importFailure])

  const persist = useCallback((next: CourseBlock[]) => {
    setBlocks(next)
    // 先别急着显示成功：localStorage 满了/隐私模式会写失败，必须告诉用户。
    setSaveHint(saveBlocks(next) ? '' : '没保存上，手机存储空间可能满了')
  }, [])

  const reportImportFailure = useCallback((message: string, details: string[] = [], title = '导入失败') => {
    setImportFailure({ title, message, details })
  }, [])

  /** 教务面板已经写进本机存储，这里只负责把页面状态对齐（含跳到当前周）。 */
  const applyLionImport = useCallback((summary: { count: number }) => {
    const nextBlocks = loadBlocks()
    const nextTerm = loadTerm()
    setBlocks(nextBlocks)
    setTerm(nextTerm)
    const week = weekOf(nextTerm, new Date())
    if (week) { setViewWeek(week); scrollToWeek(week, true) }
    setImportFailure(null)
    setImportNote('')
    setImportToast(`已导入 ${summary.count} 门课`)
  }, [scrollToWeek])

  /** 一段 ICS 文本落到课表：选择器导入和微信分享共用同一条路径。 */
  const applyIcsText = useCallback((text: string) => {
    try {
      const outcome = parseIcsBlocks(text, term)
      // 文件里有未识别成功的内容就整份判失败：一条也不写入，并列出具体位置
      if (outcome.issues.length) {
        reportImportFailure(
          '文件里有未识别成功的内容，请确认课表文件的格式。本次没有导入任何课程。',
          outcome.issues.map(issue => `第 ${issue.line} 行 · ${issue.name} · ${issue.reason}`),
        )
        return
      }
      if (!outcome.blocks.length) {
        reportImportFailure('这个文件里没有识别到课程，请确认课表文件的格式。')
        return
      }
      const merged = mergeBlocks(blocks, outcome.blocks)
      persist(merged)
      if (outcome.termStart && !term.startDate) {
        const next = { ...term, startDate: outcome.termStart }
        setTerm(next)
        saveTerm(next)
      }
      setImportFailure(null)
      setImportNote('')
      setImportToast('导入成功')
    } catch {
      reportImportFailure('课表解析失败，请确认课表文件的格式。')
    }
  }, [blocks, persist, term, reportImportFailure])

  // 课表 JSON（U资料自己的格式）：导入合并进现有课表；导出整份课表 + 学期
  const applyJsonText = useCallback((raw: string, sourceName?: string) => {
    const outcome = parseTimetableJson(raw)
    if (!outcome.ok) {
      reportImportFailure(outcome.error, sourceName ? [`文件：${sourceName}`] : [])
      return
    }
    if (!outcome.blocks.length && !outcome.skipped) {
      reportImportFailure('这个课表 JSON 里没有课程。')
      return
    }
    const merged = mergeBlocks(blocks, outcome.blocks)
    persist(merged)
    if (outcome.term.startDate && !term.startDate) {
      const next = { ...term, startDate: outcome.term.startDate, totalWeeks: outcome.term.totalWeeks }
      setTerm(next)
      saveTerm(next)
      const week = weekOf(next, new Date())
      if (week) { setViewWeek(week); scrollToWeek(week) }
    }
    setImportFailure(null)
    setImportGuide(false)
    setImportToast(outcome.skipped ? `导入 ${outcome.blocks.length} 条，跳过 ${outcome.skipped} 条无效课程` : '课表 JSON 导入成功')
    if (outcome.skipped) setImportNote(`课表 JSON 里有 ${outcome.skipped} 条无效课程已跳过`)
  }, [blocks, persist, term, reportImportFailure])

  const exportJson = useCallback(async () => {
    try {
      const text = exportTimetableJson(blocks, term)
      const result = await saveTextFile(`U资料课表-${term.startDate || '未设开学日'}.json`, text, 'application/json;charset=utf-8')
      if (result === 'none') {
        reportImportFailure('导出失败：当前环境不支持保存文件。', [], '导出失败')
        return
      }
      setImportToast(result === 'export' ? '已生成课表 JSON，可选保存或分享' : '课表 JSON 已导出')
    } catch (reason) {
      reportImportFailure(reason instanceof Error ? reason.message : '导出课表 JSON 失败，请重试。', [], '导出失败')
    }
  }, [blocks, term, reportImportFailure])

  // A10：课表导出 .ics（按周展开成具体日程，带提前 15 分钟提醒）
  const exportIcs = useCallback(async () => {
    const outcome = timetableToIcs(blocks, term)
    if (!outcome.ok) {
      reportImportFailure(outcome.error, [], '导出失败')
      return
    }
    try {
      const result = await saveTextFile(`U资料课表-${term.startDate || '未设开学日'}.ics`, outcome.text, 'text/calendar;charset=utf-8')
      if (result === 'none') {
        reportImportFailure('导出失败：当前环境不支持保存文件。', [], '导出失败')
        return
      }
      setImportGuide(false)
      setImportToast(result === 'export' ? `已生成 ${outcome.events} 条课程日程，可选保存或分享` : `已导出 ${outcome.events} 条课程日程`)
    } catch (reason) {
      reportImportFailure(reason instanceof Error ? reason.message : '导出课表 ICS 失败，请重试。', [], '导出失败')
    }
  }, [blocks, term, reportImportFailure])

  // A5：CSV / TSV / Excel(.xlsx) 表格导入，表头别名识别后合并进现有课表
  const applyTableFile = useCallback(async (file: File) => {
    const outcome = await parseCourseTableFile({
      name: file.name,
      size: file.size,
      arrayBuffer: () => file.arrayBuffer(),
      text: () => file.text(),
    })
    if (!outcome.ok) {
      reportImportFailure(outcome.error, [`文件：${file.name}`])
      return
    }
    const merged = mergeBlocks(blocks, outcome.blocks)
    persist(merged)
    setImportFailure(null)
    setImportGuide(false)
    setImportToast(`已从表格导入 ${outcome.blocks.length} 门课`)
    if (outcome.skipped) setImportNote(`表格里有 ${outcome.skipped} 行无法识别，已跳过`)
  }, [blocks, persist, reportImportFailure])

  const downloadTableTemplate = useCallback(async () => {
    try {
      const result = await saveTextFile('U资料课表导入模板.csv', courseTableTemplateCsv(), 'text/csv;charset=utf-8')
      if (result === 'none') {
        reportImportFailure('导出失败：当前环境不支持保存文件。', [], '导出失败')
        return
      }
      setImportToast('模板已生成：填好后用「导入表格」')
    } catch (reason) {
      reportImportFailure(reason instanceof Error ? reason.message : '生成模板失败，请重试。', [], '导出失败')
    }
  }, [reportImportFailure])

  // 微信/QQ 里点「用其他应用打开」分享进来的 .ics，由 App 落到这个收件箱；
  // 页面已挂着就靠事件当场导入，没挂载则在挂载时消费一次。
  useEffect(() => {
    const consume = () => {
      const raw = readText('zlk-ics-inbox')
      if (!raw) return
      writeText('zlk-ics-inbox', '')
      try {
        const payload = JSON.parse(raw) as { text?: string; name?: string }
        if (payload.text) applyIcsText(payload.text)
      } catch { reportImportFailure('课表文件已收到，但读不出来，请确认课表文件的格式。') }
    }
    consume()
    window.addEventListener('zlk-ics-inbox', consume)
    return () => window.removeEventListener('zlk-ics-inbox', consume)
  }, [applyIcsText, reportImportFailure])

  const now = new Date()
  const currentWeek = weekOf(term, now)
  const today = weekdayOf(now)
  // 一共几周不再手填：有课就按课表里写到的最大周次（16 周学期不再翻到第 18 周空白页，B033）
  const maxWeek = maxWeekFor(blocks, term, currentWeek)
  const safeWeek = Math.min(Math.max(viewWeek, 1), maxWeek)

  const goToWeek = useCallback((week: number, smooth = false) => {
    const target = Math.min(maxWeek, Math.max(1, week))
    setPreview(null)
    setViewWeek(target)
    scrollToWeek(target, smooth)
  }, [maxWeek, scrollToWeek])

  // 当前点开的那节课：用真实日期当「分课」目录的键；学期没设开始日就退回第几周+星期几
  const activeSession = useMemo(() => {
    if (!activeBlock) return null
    const weekdayLabel = WEEKDAY_LABELS[activeBlock.weekday - 1] ?? '?'
    const blockWeek = activeBlockWeek ?? safeWeek
    if (term.startDate) {
      const base = new Date(`${term.startDate}T00:00:00`)
      if (!Number.isNaN(base.getTime())) {
        const date = new Date(base)
        date.setDate(base.getDate() + (blockWeek - 1) * 7 + (activeBlock.weekday - 1))
        const ymd = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
        return { key: ymd, label: `${date.getMonth() + 1}/${date.getDate()} 周${weekdayLabel}` }
      }
    }
    return { key: `w${blockWeek}-d${activeBlock.weekday}`, label: `第 ${blockWeek} 周 周${weekdayLabel}` }
  }, [activeBlock, activeBlockWeek, safeWeek, term.startDate])

  useEffect(() => {
    if (currentWeek) { setViewWeek(currentWeek); scrollToWeek(currentWeek) }
  }, [currentWeek, scrollToWeek])

  // 课表从空到有（导入/添课后网格才挂载）时，把滚动位置对齐到当前周
  useEffect(() => {
    const el = viewportRef.current
    if (!el || !el.clientWidth) return
    el.scrollLeft = (safeWeek - 1) * el.clientWidth
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blocks.length])

  // 换周就收起表头点出来的列高亮：它只说明「这一周这天的安排」
  useEffect(() => { setFocusWeekday(0) }, [safeWeek])

  // 周数被别处改了（左右滑、上一周/下一周、回今天）时同步输入框草稿
  useEffect(() => { setWeekDraft(String(safeWeek)) }, [safeWeek])

  const dates = useMemo(() => {
    if (!term.startDate) return [] as string[]
    const base = new Date(`${term.startDate}T00:00:00`)
    if (Number.isNaN(base.getTime())) return [] as string[]
    const monday = new Date(base)
    monday.setDate(base.getDate() + (safeWeek - 1) * 7)
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(monday)
      day.setDate(monday.getDate() + index)
      return `${day.getMonth() + 1}/${day.getDate()}`
    })
  }, [term.startDate, safeWeek])

  /** 顶部那颗大日期：看的那一周里、和今天同一个星期几（或用户挑的那天），显示成 2026/12/15 */
  const focusDate = useMemo(() => {
    if (!term.startDate) return ''
    const base = new Date(`${term.startDate}T00:00:00`)
    if (Number.isNaN(base.getTime())) return ''
    let anchor = today
    if (pickedDate) {
      const picked = new Date(`${pickedDate}T00:00:00`)
      if (!Number.isNaN(picked.getTime()) && weekOf(term, picked) === safeWeek) anchor = weekdayOf(picked)
    }
    const day = new Date(base)
    day.setDate(base.getDate() + (safeWeek - 1) * 7 + (anchor - 1))
    return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`
  }, [term, safeWeek, pickedDate, today])

  const lanes = useMemo(() => weekSchedule(blocks, safeWeek), [blocks, safeWeek])
  const dayCount = lanes.reduce((total, lane) => total + lane.length, 0)
  const slots = DEFAULT_SLOTS

  /** 选中那一天落在当前这一周时，给日期格子上高亮，翻完页也知道自己看的是哪天 */
  const pickedWeekday = useMemo(() => {
    if (!pickedDate || !term.startDate) return 0
    const day = new Date(`${pickedDate}T00:00:00`)
    if (Number.isNaN(day.getTime())) return 0
    return weekOf(term, day) === safeWeek ? weekdayOf(day) : 0
  }, [pickedDate, term.startDate, safeWeek])

  /** 选一个具体日子 → 直接跳到它所在的周；没设首周就静默补一个，不让用户再去填设置 */
  const jumpToDate = (ymd: string) => {
    if (!ymd) { setPickedDate(''); return }
    const day = new Date(`${ymd}T00:00:00`)
    if (Number.isNaN(day.getTime())) return
    setPickedDate(ymd)
    let viewTerm = term
    if (!viewTerm.startDate) {
      // 没首周：把这一天所在周对齐到当前看的周，首周自己算出来，用户不用管
      const monday = new Date(day)
      monday.setDate(day.getDate() - (weekdayOf(day) - 1) - (safeWeek - 1) * 7)
      viewTerm = { ...term, startDate: `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}` }
      setTerm(viewTerm); saveTerm(viewTerm)
    }
    const week = weekOf(viewTerm, day)
    if (!week) {
      setImportNote('这个日期不在本学期')
      return
    }
    setImportNote('')
    setPreview(null)
    goToWeek(week, true)
  }

  const ymdOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`

  /** 打开查日期：默认停在今天（或上次挑的那天），年月日三段都能单独改 */
  const openJump = () => {
    const base = focusDate || pickedDate || ymdOf(new Date())
    const [yy = '', mm = '', dd = ''] = base.split('-')
    setDraftDate({ y: yy, m: mm, d: dd })
    setJumpOpen(true)
  }

  /** 只改草稿，不自动跳；按「确认」才跳到那天 */
  const changeDate = (part: 'y' | 'm' | 'd', raw: string) => {
    const digits = raw.replace(/\D/g, '').slice(0, part === 'y' ? 4 : 2)
    setDraftDate(prev => ({ ...prev, [part]: digits }))
  }

  /** 把三段输入校验成一个真实存在的 YYYY-MM-DD；不合法返回空串 */
  const draftDateValue = useMemo(() => {
    if (draftDate.y.length !== 4 || !draftDate.m || !draftDate.d) return ''
    const year = Number(draftDate.y)
    const month = Number(draftDate.m)
    const day = Number(draftDate.d)
    if (year < 1900 || year > 2100) return ''
    const probe = new Date(year, month - 1, day)
    if (probe.getFullYear() !== year || probe.getMonth() !== month - 1 || probe.getDate() !== day) return ''
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
  }, [draftDate])

  /** 当前输入的这个日子落在第几周：改完要有一句准话，不然不知道生效没有 */
  const jumpedWeek = useMemo(() => {
    if (!draftDateValue) return 0
    return weekOf(term, new Date(`${draftDateValue}T00:00:00`)) || 0
  }, [term, draftDateValue])

  const jumpedWeekInTerm = jumpedWeek > 0 && jumpedWeek <= maxWeek
  const canJumpDate = Boolean(draftDateValue) && (!term.startDate || jumpedWeekInTerm)
  const confirmJump = () => {
    if (!canJumpDate) return
    jumpToDate(draftDateValue)
    setJumpOpen(false)
  }

  // 点空白格时，先算出这一格上下能连到多少空闲节次；默认给 2 块，弹层里可以改成 1 块或全部。
  const freeRunAt = (weekday: number, slot: number) => {
    const lane = lanes[weekday - 1] ?? []
    const used = new Set<number>()
    for (const block of lane) {
      const from = Math.max(1, Math.min(block.startSlot, TOTAL_ROWS))
      const to = Math.max(from, Math.min(block.endSlot, TOTAL_ROWS))
      for (let item = from; item <= to; item += 1) used.add(item)
    }
    const free = (value: number) => value >= 1 && value <= TOTAL_ROWS && !used.has(value)
    if (!free(slot)) return null
    let low = slot
    let high = slot
    while (free(low - 1)) low -= 1
    while (free(high + 1)) high += 1
    return { weekday, slot, low, high }
  }

  const rangeForCount = (run: { weekday: number; slot: number; low: number; high: number }, count: number): CourseSegment => {
    const total = run.high - run.low + 1
    const safeCount = Math.min(Math.max(1, count), total)
    // 让选区尽量从手指点的这一节往下长；下方不够时整体往上挪，始终包含起点格。
    const start = Math.max(run.low, Math.min(run.slot, run.high - safeCount + 1))
    return { weekday: run.weekday, startSlot: start, endSlot: start + safeCount - 1 }
  }

  const openAddPage = (spot: CourseSegment, weeksText = String(safeWeek)) => {
    setPreview(null)
    setPreviewRun(null)
    setRangeSheet(false)
    setAddWeeksText(weeksText)
    setAdding({ ...spot })
  }

  // 第一次点空白格：只把灰色加号放上去，不进表单。
  // 再点这个加号，才进「手动添课」整页；点课程块不触发。
  const handleLaneClick = (event: ReactMouseEvent<HTMLDivElement>, laneIndex: number) => {
    if (Date.now() < suppressTapRef.current) return
    const target = event.target as HTMLElement
    if (target.closest('.tt-block') || target.closest('.tt-add-slot')) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (!rect.height) return
    const slot = Math.min(TOTAL_ROWS, Math.max(1, Math.floor(((event.clientY - rect.top) / rect.height) * TOTAL_ROWS) + 1))
    const run = freeRunAt(laneIndex + 1, slot)
    if (!run) return
    const count = Math.min(2, run.high - run.low + 1)
    setPreviewRun(run)
    setPreviewCount(count)
    setPreview(rangeForCount(run, count))
    setRangeSheet(false)
  }

  const saveCourse = (values: AddCourseValues) => {
    const stamp = Date.now().toString(36)
    const next = values.segments.map((segment, index): CourseBlock => ({
      id: `c-${stamp}-${index}`,
      name: values.name,
      teacher: values.teacher.trim(),
      weekday: Math.min(7, Math.max(1, segment.weekday)),
      startSlot: Math.min(segment.startSlot, segment.endSlot),
      endSlot: Math.min(TOTAL_ROWS, Math.max(segment.startSlot, segment.endSlot)),
      room: values.room.trim(),
      weeks: values.weeks.trim(),
    }))
    persist([...blocks, ...next])
    if (values.files.length) onImport(values.files, values.name)
    setPreview(null)
    setAdding(null)
  }

  const remove = (id: string) => persist(blocks.filter(block => block.id !== id))

  /** 导 ics：学校/脚本导出来的课表文件，读文本直接灌进来，不用一条条手敲 */
  const importIcs = async (file: File) => {
    try {
      applyIcsText(await file.text())
    } catch {
      reportImportFailure('文件读不出来，确认是 .ics 课表文件。')
    }
  }

  const openWeChat = () => {
    if (openExternal('weixin://')) setWechatHint('')
    else setWechatHint('没跳成功：去微信里长按 ICS 文件')
  }

  /** 任意一周的周一到周日日期，预览隔壁那周用。 */
  const datesFor = (week: number) => {
    if (!term.startDate) return [] as string[]
    const base = new Date(`${term.startDate}T00:00:00`)
    if (Number.isNaN(base.getTime())) return [] as string[]
    const monday = new Date(base)
    monday.setDate(base.getDate() + (week - 1) * 7)
    return Array.from({ length: 7 }, (_, index) => {
      const day = new Date(monday)
      day.setDate(monday.getDate() + index)
      return `${day.getMonth() + 1}/${day.getDate()}`
    })
  }

  /** 一周的网格：每一周都真实渲染在横向轨道里，左右拖可以停在任意跨周位置。 */
  const renderWeekPanel = (week: number) => {
    const isBase = week === safeWeek
    const panelLanes = isBase ? lanes : weekSchedule(blocks, week)
    const panelDates = isBase ? dates : datesFor(week)
    const panelSpot = isBase ? preview : null
    return <>
      <div className="tt-days">
        <div className="tt-days-corner" aria-label={`第 ${week} 周`}>
          <span>第</span>
          <b>{week}</b>
          <span>周</span>
        </div>
        {WEEKDAY_LABELS.map((label, index) => {
          const isToday = currentWeek === week && today === index + 1
          const isPicked = isBase && pickedWeekday === index + 1
          const isFocus = isBase && focusWeekday === index + 1
          return <div
            className={`tt-day-cell${isToday ? ' is-today' : ''}${isPicked ? ' is-picked' : ''}${isFocus ? ' is-focus' : ''}`}
            key={label}
            role="button"
            aria-pressed={isFocus}
            aria-label={`查看第${week}周周${label}`}
            onClick={event => {
              event.stopPropagation()
              if (!isBase) { goToWeek(week, true); return }
              setFocusWeekday(prev => prev === index + 1 ? 0 : index + 1)
              if (isPicked) setPickedDate('')
            }}
          >
            <b>周{label}</b>
            <small>{panelDates[index] ?? ''}</small>
          </div>
        })}
      </div>

      <div className="tt-board">
        <div className="tt-times">
          {slots.map(item => <div className="tt-time-cell" key={item.slot}>
            <b>{item.slot}</b>
            <small>{item.start}</small>
            <small>{item.end}</small>
          </div>)}
        </div>
        <div className="tt-lanes">
          {panelLanes.map((lane, index) => {
            const spot = panelSpot?.weekday === index + 1 ? panelSpot : null
            const layout = overlapLayout(lane)
            return <div className="tt-lane" key={index + 1} role="button" tabIndex={0} aria-label={`第${week}周周${WEEKDAY_LABELS[index]}空白处添课`} onClick={event => {
              if (!isBase) { goToWeek(week, true); return }
              handleLaneClick(event, index)
            }} onKeyDown={event => { if (event.key !== 'Enter' && event.key !== ' ') return; event.preventDefault(); const run = freeRunAt(index + 1, 1); if (!run) return; const count = Math.min(2, run.high - run.low + 1); setPreviewRun(run); setPreviewCount(count); setPreview(rangeForCount(run, count)); setRangeSheet(false) }}>
              {lane.map(block => {
                const from = Math.max(1, Math.min(block.startSlot, TOTAL_ROWS))
                const to = Math.max(from, Math.min(block.endSlot, TOTAL_ROWS))
                const top = ((from - 1) / TOTAL_ROWS) * 100
                const height = ((to - from + 1) / TOTAL_ROWS) * 100
                const slot = layout.get(block.id)
                const stacked = (slot?.count ?? 1) > 1
                return <button type="button"
                  className={`tt-block${to === from ? ' is-short' : ''}${stacked ? ' is-stacked' : ''}`}
                  key={block.id}
                  aria-label={`${block.name} ${block.room}`}
                  title={`${block.name}${block.room ? ` @${block.room}` : ''}`}
                  style={stacked ? {
                    top: `calc(${top}% + 1px)`,
                    height: `calc(${height}% - 2px)`,
                    background: colorOf(block.name),
                    left: `calc(${((slot?.index ?? 0) / Math.max(1, slot?.count ?? 1)) * 100}% + 1px)`,
                    width: `calc(${100 / Math.max(1, slot?.count ?? 1)}% - 2px)`,
                    right: 'auto',
                  } : { top: `calc(${top}% + 1px)`, height: `calc(${height}% - 2px)`, background: colorOf(block.name) }}
                  onClick={() => { setActiveBlock(block); setActiveBlockWeek(week) }}
                >
                  <b>{block.name}</b>
                  {block.room && to > from && <small>@{block.room}</small>}
                </button>
              })}
              {spot && <button type="button"
                className="tt-add-slot"
                aria-label={`在周${WEEKDAY_LABELS[index]}第 ${spot.startSlot} 节添课`}
                style={{
                  top: `calc(${((spot.startSlot - 1) / TOTAL_ROWS) * 100}% + 2px)`,
                  height: `calc(${((spot.endSlot - spot.startSlot + 1) / TOTAL_ROWS) * 100}% - 4px)`,
                }}
                onClick={event => { event.stopPropagation(); setRangeSheet(true) }}
              >
                <Plus size={20} />
              </button>}
            </div>
          })}
        </div>
      </div>
      {isBase && focusWeekday > 0 && <div className="tt-focus-column" aria-hidden="true">
        <i style={{ gridColumn: focusWeekday + 1 }} />
      </div>}
    </>
  }

  return <section className="tt">
    <header className="tt-head">
      <div className="tt-week-nav">
        <button type="button" aria-label="上一周" onClick={() => goToWeek(safeWeek - 1, true)} disabled={safeWeek <= 1}>
          <ChevronLeft size={20} />
        </button>
        <label className="tt-week-number" aria-label="跳到第几周">
          <span>第</span>
          <input
            type="number"
            min={1}
            max={maxWeek}
            inputMode="numeric"
            aria-label="周数"
            value={weekDraft}
            onChange={event => {
              const raw = event.target.value.replace(/[^\d]/g, '')
              setWeekDraft(raw)
              const next = Number(raw)
              if (raw !== '' && Number.isFinite(next) && next >= 1) {
                setPreview(null)
                goToWeek(Math.trunc(next))
              }
            }}
            onBlur={() => setWeekDraft(String(safeWeek))}
          />
          <span>周</span>
        </label>
        <div className="tt-week-title">
          <button type="button" className="tt-week-title-btn" onClick={openJump} aria-label="改日期">
            <b>{focusDate ? formatDayTitle(focusDate) : `第 ${safeWeek} 周`}</b>
            <small>{focusDate
              ? formatWeekLabel(safeWeek, currentWeek, dayCount)
              : ''}</small>
          </button>
        </div>
        <button type="button" aria-label="下一周" onClick={() => goToWeek(safeWeek + 1, true)} disabled={safeWeek >= maxWeek}>
          <ChevronRight size={20} />
        </button>
      </div>
      <div className="tt-head-tools">
        <button type="button" className="icon-button" aria-label="导入课表" onClick={() => setImportGuide(true)}><Upload size={19} /></button>
        <input ref={fileRef} className="tt-file" type="file" accept={IS_ANDROID ? '*/*' : ICS_ACCEPT}
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            setImportGuide(false)
            if (file) void importIcs(file)
          }} />
        <input ref={jsonFileRef} className="tt-file" type="file" accept="application/json,.json"
          aria-label="选择课表 JSON 文件"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            setImportGuide(false)
            if (!file) return
            if (file.size > 1024 * 1024) { reportImportFailure('课表 JSON 文件超过 1MB，不像正常的课表文件。'); return }
            void file.text().then(text => applyJsonText(text, file.name)).catch(() => reportImportFailure('读取课表 JSON 文件失败，请重试。'))
          }} />
        <input ref={tableFileRef} className="tt-file" type="file"
          accept={IS_ANDROID ? '*/*' : '.csv,.tsv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'}
          aria-label="选择课表表格文件"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ''
            setImportGuide(false)
            if (file) void applyTableFile(file)
          }} />
        <button type="button" className="icon-button" aria-label="按日期查课表" onClick={openJump}><CalendarDays size={19} /></button>
        <button type="button" className="icon-button" aria-label="添加课程" onClick={() => openAddPage({ weekday: today, startSlot: 1, endSlot: 2 }, '')}><Plus size={19} /></button>
      </div>
    </header>

    {importNote && <p className="tt-import-note">{importNote}</p>}
    {saveHint && <p className="tt-import-note" role="alert">{saveHint}</p>}
    {importToast && <div className="tt-import-toast" role="status" aria-live="polite">{importToast}</div>}

    {importFailure && createPortal(<div className="modal-backdrop" onMouseDown={event => {
      if (event.target === event.currentTarget) setImportFailure(null)
    }}>
      <div className="modal confirm-modal tt-import-failure" role="dialog" aria-modal="true" aria-labelledby="tt-import-failure-title">
        <div className="modal-heading">
          <div>
            <h2 id="tt-import-failure-title">{importFailure.title}</h2>
            <p>{importFailure.message}</p>
          </div>
        </div>
        {!!importFailure.details.length && <ul className="tt-import-failure-list">
          {importFailure.details.map((detail, index) => <li key={`${index}-${detail}`}>{detail}</li>)}
        </ul>}
        <div className="confirm-actions">
          <button type="button" className="button button-primary" onClick={() => setImportFailure(null)}>知道了</button>
        </div>
      </div>
    </div>, document.body)}

    {importGuide && createPortal(<div className="tt-import-layer">
      <button type="button" className="tt-import-mask" aria-label="关闭" onClick={() => setImportGuide(false)} />
      <section className="tt-import-guide" role="dialog" aria-modal="true" aria-label="导入课表">
        <header>
          <div><b>导入课表</b></div>
          <button type="button" className="tt-range-close" aria-label="关闭" onClick={() => setImportGuide(false)}>×</button>
        </header>
        <div className="tt-import-paste">
          <textarea
            value={icsPaste}
            maxLength={200000}
            aria-label="粘贴 ICS 日历内容"
            onChange={event => setIcsPaste(event.target.value)}
            placeholder="BEGIN:VCALENDAR ... END:VCALENDAR"
            rows={3}
          />
          <button type="button" disabled={!icsPaste.trim()} onClick={() => { applyIcsText(icsPaste); setIcsPaste(''); setImportGuide(false) }}>粘贴文本导入</button>
        </div>
        <div className="tt-json-box">
          <div>
            <b>课表 JSON</b>
            <small>U资料自己的格式，可备份、换机、发给同学</small>
          </div>
          <div className="tt-json-actions">
            <button type="button" className="button button-secondary" data-tt-export-ics onClick={() => void exportIcs()}><Download size={15} />导出 ICS</button>
            <button type="button" className="button button-secondary" onClick={() => void exportJson()}><Download size={15} />导出 JSON</button>
            <button type="button" className="button button-secondary" onClick={() => { setImportGuide(false); jsonFileRef.current?.click() }}><FileJson size={15} />导入 JSON</button>
          </div>
        </div>
        <div className="tt-json-box" data-tt-table-box>
          <div>
            <b>表格 / Excel 导入</b>
            <small>首行表头：课程名、星期、开始节、结束节、周次、教室、老师；支持 CSV / TSV / xlsx</small>
          </div>
          <div className="tt-json-actions">
            <button type="button" className="button button-secondary" onClick={() => void downloadTableTemplate()}><Download size={15} />下载模板</button>
            <button type="button" className="button button-secondary" data-tt-import-table onClick={() => { setImportGuide(false); tableFileRef.current?.click() }}><Upload size={15} />导入表格</button>
          </div>
        </div>
        <div className="tt-json-box" data-tt-hzau-box>
          <div>
            <b>华农教务自动导入</b>
            <small>学号密码登录一次，本学期课表直接进来；以后再点一次就是同步</small>
          </div>
          <div className="tt-json-actions">
            <button type="button" className="button button-secondary" onClick={() => { setImportGuide(false); setCampusOpen(true) }}><KeyRound size={15} />学号密码导入</button>
          </div>
        </div>
        {wechatHint && <p className="tt-import-note" role="alert">{wechatHint}</p>}
        <footer>
          <button type="button" className="button button-secondary" onClick={openWeChat}>从微信找</button>
          <button type="button" className="button button-primary" onClick={() => fileRef.current?.click()}>选择 ICS 文件</button>
        </footer>
      </section>
    </div>, document.body)}

    {campusOpen && <CampusAccountPanel onClose={() => setCampusOpen(false)} onImported={applyLionImport} />}

    {jumpOpen && createPortal(<div className="tt-range-layer">
      <button type="button" className="tt-range-mask" aria-label="关闭查日期" onClick={() => setJumpOpen(false)} />
      <section className="tt-range-sheet tt-jump-sheet" role="dialog" aria-modal="true" aria-label="按日期查课表">
        <header>
          <div><b>查某一天</b></div>
          <button type="button" className="tt-range-close" aria-label="关闭" onClick={() => setJumpOpen(false)}>×</button>
        </header>
        {/* 年/月/日各自可点、可改：点 2026 改成 2027 就是 27 年，改月份时日子不动 */}
        <div className="tt-jump-date" role="group" aria-label="按年月日修改日期" onKeyDown={event => { if (event.key === 'Enter') confirmJump() }}>
          <input className="tt-jump-year" aria-label="年" inputMode="numeric" maxLength={4} value={draftDate.y}
            onChange={event => changeDate('y', event.target.value)} />
          <i>/</i>
          <input aria-label="月" inputMode="numeric" maxLength={2} value={draftDate.m}
            onChange={event => changeDate('m', event.target.value)} />
          <i>/</i>
          <input aria-label="日" inputMode="numeric" maxLength={2} value={draftDate.d}
            onChange={event => changeDate('d', event.target.value)} />
        </div>
        {draftDateValue && term.startDate && (jumpedWeekInTerm
          ? <p className="tt-jump-target">{formatWeekLabel(jumpedWeek, currentWeek)}</p>
          : <p className="tt-jump-target tt-jump-target-bad">这个日期不在本学期</p>)}
        {pickedWeekday > 0 && <button
          type="button"
          className="tt-jump-clear"
          onClick={() => { setPickedDate(''); setJumpOpen(false) }}
        >取消标记</button>}
        <footer>
          <button type="button" className="button button-primary" disabled={!canJumpDate} onClick={confirmJump}>确认</button>
        </footer>
      </section>
    </div>, document.body)}

    {blocks.length === 0 && !adding
      ? <div className="tt-empty">
        <p>课表还是空的</p>
        <div className="tt-empty-actions">
          <button type="button" className="button button-primary" onClick={() => setImportGuide(true)}>导入课表</button>
          <button type="button" className="button button-secondary" onClick={() => openAddPage({ weekday: today, startSlot: 1, endSlot: 2 }, '')}>手动加课</button>
        </div>
      </div>
      : <>
        <div className="tt-swipe-viewport" ref={viewportRef}
          onScroll={handleViewportScroll}
          onPointerDown={() => { scrollLockRef.current = null }}
          onTouchStart={() => { scrollLockRef.current = null }}
          onClickCapture={event => {
            // 刚刚横滑，别再把这个 click 当成点课程/点空白
            if (Date.now() < suppressTapRef.current) { event.preventDefault(); event.stopPropagation() }
          }}
        >
          {Array.from({ length: maxWeek }, (_, index) => index + 1).map(week =>
            <div className={`tt-week${week === safeWeek ? ' is-current' : ''}`} key={week}>
              {renderWeekPanel(week)}
            </div>)}
        </div>

        {dayCount === 0 && blocks.length > 0 &&
          <p className="tt-hint">这周没课，检查课程周次。</p>}
        {/* 正常有课时不占底部一行：周数 + 节数已经写在标题下面，网格要一直铺到 tabbar */}
      </>
    }

    {/* 右下角浮动回本周：挂到 body，避免页面换场动画的 transform 把 fixed 拽走 */}
    {Boolean(currentWeek) && safeWeek !== currentWeek && createPortal(<button
      type="button"
      className="tt-back-float"
      onClick={() => goToWeek(currentWeek, true)}
    >切回本周</button>, document.body)}

    {rangeSheet && previewRun && preview && (() => {
      const maxCount = previewRun.high - previewRun.low + 1
      const adjust = (delta: number) => {
        const nextCount = Math.min(maxCount, Math.max(1, previewCount + delta))
        setPreviewCount(nextCount)
        setPreview(rangeForCount(previewRun, nextCount))
      }
      return createPortal(<div className="tt-range-layer">
        <button type="button" className="tt-range-mask" aria-label="取消添课" onClick={() => setRangeSheet(false)} />
        <section className="tt-range-sheet" role="dialog" aria-modal="true" aria-label="选择添课节数">
          <header>
            <div><b>添几节？</b><small>周{WEEKDAY_LABELS[previewRun.weekday - 1]} · 第 {preview.startSlot}{preview.endSlot > preview.startSlot ? `–${preview.endSlot}` : ''} 节</small></div>
            <button type="button" className="tt-range-close" aria-label="关闭" onClick={() => setRangeSheet(false)}>×</button>
          </header>
          <div className="tt-range-stepper">
            <button type="button" aria-label="减少一节" disabled={previewCount <= 1} onClick={() => adjust(-1)}><Minus size={18} /></button>
            <div><b>{previewCount}</b><small>节</small></div>
            <button type="button" aria-label="增加一节" disabled={previewCount >= maxCount} onClick={() => adjust(1)}><Plus size={18} /></button>
          </div>
          <div className="tt-range-shortcuts">
            {[1, 2, 3].filter(value => value <= maxCount).map(value =>
              <button type="button" key={value} className={previewCount === value ? 'is-on' : ''} onClick={() => {
                setPreviewCount(value); setPreview(rangeForCount(previewRun, value))
              }}>{value} 节</button>)}
            <button type="button" className={previewCount === maxCount ? 'is-on' : ''} onClick={() => {
              setPreviewCount(maxCount); setPreview(rangeForCount(previewRun, maxCount))
            }}>全部 {maxCount} 节</button>
          </div>
          <footer>
            <button type="button" className="button button-secondary" onClick={() => setRangeSheet(false)}>取消</button>
            <button type="button" className="button button-primary" onClick={() => openAddPage(preview)}>下一步</button>
          </footer>
        </section>
      </div>, document.body)
    })()}

    {activeBlock && activeSession && <CourseDetail
      block={activeBlock}
      sessionKey={activeSession.key}
      sessionLabel={activeSession.label}
      documents={documents}
      onClose={() => { setActiveBlock(null); setActiveBlockWeek(null) }}
      onSave={next => {
        // 只改被编辑的这一块。以前按 courseKey 模糊匹配批量改名，
        // 「高数(上)」「高数(下)」会被一起改，而资料只搬了其中一块，其它块课件变孤儿。
        persist(blocks.map(item => (item.id === next.id ? next : item)))
        setActiveBlock(next)
      }}
      onDelete={id => { remove(id); setActiveBlock(null); setActiveBlockWeek(null) }}
      onOpenDocument={onOpenDocument}
      onOpenRecording={onOpenRecording}
      onImport={(files, options) => onImport(files, activeBlock.name, options)}
    />}

    {adding && <AddCoursePage
      initial={adding}
      week={safeWeek}
      defaultWeeks={addWeeksText}
      onBack={() => setAdding(null)}
      onSave={saveCourse}
    />}
  </section>
}
