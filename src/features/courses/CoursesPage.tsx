import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { BookOpen, ChevronLeft, ChevronRight, FileText, GraduationCap, Plus, Power, QrCode, Upload } from 'lucide-react'
import type { DocumentRecord } from '../../lib/storage'
import { describeYuketangError, yuketang, YuketangError, type RainCardDeck, type RainExam, type RainExamPayload, type RainLesson, type RainState } from '../../services/yuketang'
import { nextRainState, type RainEvent } from '../../lib/yuketangState'
import { RainProgress } from '../../RainProgress'
import { Loading } from '../../Loading'
import { PageHeading } from '../library/PageHeading'
import { formatDate, formatSize } from '../library/libraryUtils'

/**
 * 本学期课表占位。
 *
 * 教务系统的课表接口还没接通（各校用强智/青果/正方，一家一套加密），
 * 与其空着，不如把接上之后能给什么写清楚：用户看到的是路线图，不是一个「暂无数据」。
 * 真实课表上线后整块替换成周视图，别在这个组件里堆逻辑。
 */
function TimetablePreview() {
  return <section className="timetable-soon">
    <div className="timetable-soon-head">
      <span className="timetable-soon-tag">敬请期待</span>
      <h3>本学期课表</h3>
      <p>课表还没接进来。接上后，这一周的课会按天排在这里。</p>
    </div>
    <ul className="timetable-soon-list">
      <li><b>课前提醒</b><span>第几节、哪个教室，到点前提醒一次</span></li>
      <li><b>到点开录</b><span>点一下就录，录完自动挂到这门课，不用每次手选课程</span></li>
      <li><b>缺勤自己算</b><span>请假、调课记一笔，期末直接看还差几次</span></li>
    </ul>
  </section>
}

export function CoursesPage({ courses, documents, onBack, onCreate, onSelect, selectedCourse, onImport, onOpen, onRainImport }: { courses: string[]; documents: DocumentRecord[]; onBack: () => void; onCreate: () => void; onSelect: (course: string) => void; selectedCourse: string; onImport: () => void; onOpen: (document: DocumentRecord) => void; onRainImport: (file: File, course: string) => Promise<void> }) {
  const [supported, setSupported] = useState<boolean | null>(null)
  const [connectionState, setConnectionState] = useState<RainState>('checking')
  const [profileName, setProfileName] = useState('')
  const [rainCourses, setRainCourses] = useState<{ classroom_id: string; course_name: string; classroom_name: string; semester_label?: string; teacher_name?: string; presentation_count?: number; courseware_count?: number; exam_count?: number; resolution_pending?: boolean; university_id?: string | number }[]>([])
  const [selectedClassroom, setSelectedClassroom] = useState('')
  const [lessons, setLessons] = useState<RainLesson[]>([])
  const [exams, setExams] = useState<RainExam[]>([])
  const [cards, setCards] = useState<RainCardDeck[]>([])
  const [selectedCards, setSelectedCards] = useState<string[]>([])
  const [cardStates, setCardStates] = useState<Record<string, string>>({})
  const [examBusy, setExamBusy] = useState('')
  const [directLesson, setDirectLesson] = useState<RainLesson | null>(null)
  const [urlInput, setUrlInput] = useState('')
  const [urlBusy, setUrlBusy] = useState(false)
  const [questionBusy, setQuestionBusy] = useState('')
  const [busyItem, setBusyItem] = useState('')
  const [selectedPpts, setSelectedPpts] = useState<string[]>([])
  const [pptStates, setPptStates] = useState<Record<string, string>>({})
  const [batchRunning, setBatchRunning] = useState(false)
  const batchLock = useRef(false)
  const [batchSummary, setBatchSummary] = useState('')
  const [plan, setPlan] = useState<Record<string, { page_count: number; duplicate_of?: string; reason?: string }>>({})
  const [checkingVersions, setCheckingVersions] = useState(false)
  const courseRequest = useRef(0)
  const [loadingCourses, setLoadingCourses] = useState(false)
  const [loadSeconds, setLoadSeconds] = useState(0)
  const [jobSeconds, setJobSeconds] = useState(0)
  const [batchDetail, setBatchDetail] = useState('')
  const lastPaint = useRef(0)
  const [connectorError, setConnectorError] = useState('')
  const [engineAlive, setEngineAlive] = useState<boolean | null>(null)
  const loginStartedAt = useRef(0)
  const courseDocs = documents.filter(document => document.course)

  const loadRainCourses = async (refresh = false) => {
    setLoadingCourses(true)
    setConnectorError('')
    const startedAt = Date.now()
    const timer = window.setInterval(() => setLoadSeconds(Math.floor((Date.now() - startedAt) / 1000)), 500)
    try {
      const result = await yuketang.courses(refresh)
      if (result.state === 'disconnected') {
        setConnectionState('disconnected')
        setProfileName('')
        setRainCourses([])
        setSelectedClassroom('')
        setLessons([])
        setExams([])
        setDirectLesson(null)
        setUrlInput('')
        setQuestionBusy('')
        setExamBusy('')
        setConnectorError(result.error || '雨课堂登录已失效，请重新扫码登录')
      } else if (result.error) setConnectorError(result.error)
      else {
        setRainCourses(result.courses ?? [])
        setConnectorError(result.errors?.[0]?.error ?? '')
      }
    } catch (error) {
      if (error instanceof YuketangError && error.kind === 'unauthorized') {
        setConnectionState('disconnected')
        setProfileName('')
        setRainCourses([])
        setSelectedClassroom('')
        setLessons([])
        setExams([])
        setDirectLesson(null)
        setUrlInput('')
        setQuestionBusy('')
        setExamBusy('')
      }
      setConnectorError(describeYuketangError(error, '课程课件没取到'))
    }
    finally { window.clearInterval(timer); setLoadSeconds(Math.floor((Date.now() - startedAt) / 1000)); setLoadingCourses(false) }
  }

  useEffect(() => { void invoke<boolean>('rain_import_supported').then(setSupported).catch(() => setSupported(false)) }, [])
  useEffect(() => {
    if (!supported) return
    let live = true
    let didLoadCourses = false
    const dispatch = (event: RainEvent) => setConnectionState(current => nextRainState(current, event, loginStartedAt.current))
    const updateStatus = async () => {
      try {
        const data = await yuketang.status()
        if (!live) return
        setEngineAlive(true)
        dispatch({ type: 'probe', state: data.state })
        if (data.name) setProfileName(data.name)
        if (data.message) setConnectorError(data.message)
        if (data.state === 'connected' && !didLoadCourses) {
          didLoadCourses = true
          await loadRainCourses()
        }
      } catch {
        if (!live) return
        const alive = await invoke<boolean>('rain_connector_alive').catch(() => false)
        if (!live) return
        setEngineAlive(alive)
        dispatch({ type: 'probe_failed' })
      }
    }
    void updateStatus()
    const timer = window.setInterval(() => void updateStatus(), 450)
    return () => { live = false; window.clearInterval(timer) }
  }, [supported])

  const startLogin = async (force = false) => {
    setConnectorError('')
    loginStartedAt.current = Date.now()
    setConnectionState('connecting')
    try {
      // force：二维码过期或看不清时重开一轮，不受"正在等待扫码"限制
      await yuketang.login(force)
    } catch (error) {
      setConnectorError(describeYuketangError(error, '雨课堂连不上'))
      setConnectionState(current => nextRainState(current, { type: 'probe_failed' }))
    }
  }

  const restartEngine = async () => {
    setBusyItem('engine')
    setConnectorError('')
    try {
      const ok = await invoke<boolean>('rain_connector_restart')
      if (ok) {
        setEngineAlive(true)
        loginStartedAt.current = 0
        setConnectionState('checking')
      } else {
        setEngineAlive(false)
        setConnectorError('引擎没起来，再点一次；还不行就重启应用')
      }
    } catch (error) {
      setConnectorError(describeYuketangError(error, '引擎没起来'))
    } finally {
      setBusyItem('')
    }
  }

  const switchAccount = async () => {
    setBusyItem('account')
    setConnectorError('')
    try {
      await yuketang.logout()
      loginStartedAt.current = 0
      setConnectionState('disconnected')
      setProfileName('')
      setRainCourses([])
      setSelectedClassroom('')
      setLessons([])
      setExams([])
      setDirectLesson(null)
      setUrlInput('')
      setQuestionBusy('')
      setExamBusy('')
      courseRequest.current++
    } catch (error) { setConnectorError(describeYuketangError(error, '切换账号失败')) }
    finally { setBusyItem('') }
  }

  const selectCourse = async (classroomId: string) => {
    if (batchLock.current) return
    const requestId = ++courseRequest.current
    setSelectedClassroom(classroomId)
    setDirectLesson(null)
    setSelectedPpts([]); setPptStates({}); setPlan({}); setBatchSummary('')
    setLessons([])
    setExams([])
    setCards([])
    setSelectedCards([])
    setCardStates({})
    setConnectorError('')
    setBusyItem(`course:${classroomId}`)
    try {
      const result = await yuketang.lessons(classroomId)
      if (requestId !== courseRequest.current) return
      if (result.error) setConnectorError(result.error)
      else {
        setLessons(result.lessons ?? [])
        setExams(result.exams ?? [])
        setCards(result.cards ?? [])
      }
    } catch (error) { setConnectorError(describeYuketangError(error, '课堂课件没取到')) }
    finally { if (requestId === courseRequest.current) setBusyItem('') }
  }

  const checkVersions = async () => {
    const classroom = selectedClassroom
    const requestId = courseRequest.current
    setCheckingVersions(true); setConnectorError('')
    try {
      const result = await yuketang.plan(classroom)
      if (requestId !== courseRequest.current) return
      const next = Object.fromEntries((result.items || []).map(item => [`${item.lesson_id}:${item.presentation_id}`, item]))
      setPlan(next)
      setSelectedPpts(ids => ids.filter(id => !next[id]?.duplicate_of))
      return next
    } catch (error) { if (requestId === courseRequest.current) setConnectorError(describeYuketangError(error, '版本暂时核对不上')) }
    finally { setCheckingVersions(false) }
  }

  const pptItems = lessons.flatMap(lesson => lesson.presentation_ids.map(presentationId => ({ lesson, presentationId, id: `${lesson.lesson_id}:${presentationId}` })))
  const alreadySaved = (lesson: typeof lessons[number], pid: string) => documents.some(document => document.course === (lesson.classroom.course_name || lesson.classroom.classroom_name) && document.name.endsWith(`_${pid}.pdf`))
  const selectableItems = pptItems.filter(item => !plan[item.id]?.duplicate_of && pptStates[item.id] !== '已保存' && !alreadySaved(item.lesson, item.presentationId))
  const runDownloads = async (ids: string[]) => {
    if (batchLock.current || !ids.length) return
    batchLock.current = true; setBatchRunning(true); setConnectorError(''); setBatchSummary(''); setBatchDetail('')
    const jobStartedAt = Date.now()
    const jobTimer = window.setInterval(() => setJobSeconds(Math.floor((Date.now() - jobStartedAt) / 1000)), 500)
    const classroomId = selectedClassroom
    // checkVersions 会走网络，可能 reject。以前它写在这个 try 之外，
    // 一旦失败 batchLock 就永久为 true，「保存所选」按钮从此点不动，只能杀进程。
    let latestPlan: typeof plan | undefined = plan
    try {
      if (!directLesson && ids.length > 1) latestPlan = await checkVersions()
    } catch (error) {
      setConnectorError(error instanceof Error ? error.message : '对比课件版本失败，请重试')
      window.clearInterval(jobTimer); batchLock.current = false; setBatchRunning(false)
      return
    }
    if (ids.length > 1 && !latestPlan) { window.clearInterval(jobTimer); batchLock.current = false; setBatchRunning(false); return }
    const requested = new Set(ids)
    for (const id of ids) {
      let replacement = latestPlan?.[id]?.duplicate_of
      const visited = new Set<string>()
      while (replacement && !visited.has(replacement)) {
        visited.add(replacement); requested.add(replacement)
        replacement = latestPlan?.[replacement]?.duplicate_of
      }
    }
    const jobs = pptItems.filter(item => requested.has(item.id) && !latestPlan?.[item.id]?.duplicate_of && pptStates[item.id] !== '已保存' && !alreadySaved(item.lesson, item.presentationId))
    let cursor = 0, completed = 0, failed = 0
    let saveQueue: Promise<void> = Promise.resolve()
    const update = (id: string, status: string) => setPptStates(previous => ({ ...previous, [id]: status }))
    jobs.forEach(item => update(item.id, '等待下载'))
    const worker = async () => {
      while (cursor < jobs.length) {
        const { lesson, presentationId, id } = jobs[cursor++]
        try {
          update(id, '下载中…')
      const response = directLesson
        ? await yuketang.downloadDirect({
          ...lesson.classroom,
          lesson_id: lesson.lesson_id,
          lesson_name: lesson.lesson_name,
          presentation_id: presentationId,
          activity_id: lesson.activity_id,
        })
        : await yuketang.download({ classroom_id: classroomId, lesson_id: lesson.lesson_id, presentation_id: presentationId })
      if (!response.ok) {
        const errorBody = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(errorBody?.error || `下载失败（HTTP ${response.status}）`)
      }
      setBatchDetail(`已完成 ${completed} / ${jobs.length} 份 · ${lesson.lesson_name}`)
      const blob = await readWithProgress(response, bytes => {
        const nowMs = Date.now()
        if (nowMs - lastPaint.current < 160) return
        lastPaint.current = nowMs
        setBatchDetail(`已完成 ${completed} / ${jobs.length} 份 · ${lesson.lesson_name} ${(bytes / 1048576).toFixed(1)} MB`)
      })
      const disposition = response.headers.get('Content-Disposition') ?? ''
      const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
      const filename = encodedName ? decodeURIComponent(encodedName) : `${lesson.lesson_name}.pdf`
      const course = lesson.classroom.course_name || lesson.classroom.classroom_name
      update(id, '等待保存…')
      const saving = saveQueue.then(() => onRainImport(new File([blob], filename, { type: 'application/pdf' }), course))
      saveQueue = saving.catch(() => undefined)
      await saving
      update(id, '已保存'); completed++
      setSelectedPpts(previous => previous.filter(value => value !== id))
        } catch (error) { failed++; update(id, `失败：${error instanceof Error ? error.message : '下载失败'}`) }
        setBatchSummary(`已保存 ${completed} / ${jobs.length} 份，失败 ${failed} 份`)
      }
    }
    try { await Promise.all([worker(), worker()]) }
    finally { window.clearInterval(jobTimer); setBatchRunning(false); setJobSeconds(Math.floor((Date.now() - jobStartedAt) / 1000)); batchLock.current = false }
  }

  const cardAlreadySaved = (card: RainCardDeck) => {
    const courseName = rainCourses.find(item => item.classroom_id === selectedClassroom)?.course_name || rainCourses.find(item => item.classroom_id === selectedClassroom)?.classroom_name || ''
    return documents.some(document => (!courseName || document.course === courseName) && document.name.endsWith(`_${card.courseware_id}.pdf`))
  }

  const runCardDownloads = async (ids: string[]) => {
    const targets = cards.filter(card => ids.includes(card.courseware_id) && cardStates[card.courseware_id] !== '已保存' && !cardAlreadySaved(card))
    if (batchLock.current || !targets.length || !selectedClassroom) return
    batchLock.current = true
    setBatchRunning(true); setConnectorError(''); setBatchSummary(''); setBatchDetail('')
    const jobStartedAt = Date.now()
    const jobTimer = window.setInterval(() => setJobSeconds(Math.floor((Date.now() - jobStartedAt) / 1000)), 500)
    const course = rainCourses.find(item => item.classroom_id === selectedClassroom)
    const courseName = course?.course_name || course?.classroom_name || '雨课堂'
    let completed = 0, failed = 0
    try {
      // 串行导出：后端共用一台隐藏渲染浏览器，串行最稳也最快
      for (const card of targets) {
        try {
          setCardStates(previous => ({ ...previous, [card.courseware_id]: '正在准备' }))
          const response = await yuketang.downloadCard({
            classroom_id: selectedClassroom,
            courseware_id: card.courseware_id,
            title: card.title,
            course_name: courseName,
            university_id: course?.university_id ? String(course.university_id) : undefined,
          })
          if (!response.ok) {
            const errorBody = await response.json().catch(() => null) as { error?: string } | null
            throw new Error(errorBody?.error || `导出失败（HTTP ${response.status}）`)
          }
          const blob = await readWithProgress(response, bytes => {
            setCardStates(previous => ({ ...previous, [card.courseware_id]: `下载中 ${(bytes / 1048576).toFixed(1)}MB` }))
          })
          setCardStates(previous => ({ ...previous, [card.courseware_id]: '导出完成，正在渲染校验…' }))
          const disposition = response.headers.get('Content-Disposition') ?? ''
          const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
          const filename = encodedName ? decodeURIComponent(encodedName) : `${card.title}_${card.courseware_id}.pdf`
          await onRainImport(new File([blob], filename, { type: 'application/pdf' }), courseName)
          setCardStates(previous => ({ ...previous, [card.courseware_id]: '已保存' }))
          setSelectedCards(previous => previous.filter(value => value !== card.courseware_id))
          completed++
        } catch (error) {
          failed++
          setCardStates(previous => ({ ...previous, [card.courseware_id]: `失败：${error instanceof Error ? error.message : '导出失败'}` }))
        }
        setBatchDetail(`正在导出雨课堂课件 ${completed + failed} / ${targets.length} · ${card.title}`)
        setBatchSummary(`已保存 ${completed} / ${targets.length} 份课件，失败 ${failed} 份`)
      }
    } finally {
      window.clearInterval(jobTimer)
      setBatchRunning(false)
      setJobSeconds(Math.floor((Date.now() - jobStartedAt) / 1000))
      batchLock.current = false
    }
  }

  const resetLessonSelection = () => {
    setSelectedPpts([])
    setPptStates({})
    setPlan({})
    setBatchSummary('')
    setBatchDetail('')
  }

  const exportExamQuestions = async (payload: RainExamPayload) => {
    if (examBusy || batchRunning) return
    setExamBusy(payload.exam_id)
    setConnectorError('')
    try {
      const response = await yuketang.examQuestions(payload)
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(body?.error || `试卷导出失败（HTTP ${response.status}）`)
      }
      const blob = await response.blob()
      const disposition = response.headers.get('Content-Disposition') ?? ''
      const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
      const filename = encodedName ? decodeURIComponent(encodedName) : `${payload.title || '测验试卷'}_试卷.md`
      await onRainImport(new File([blob], filename, { type: 'text/markdown' }), payload.course_name || '雨课堂')
      setBatchSummary(`试卷已保存：${payload.title || '测验/试卷'}`)
    } catch (error) {
      setConnectorError(describeYuketangError(error, '试卷导出失败'))
    } finally {
      setExamBusy('')
    }
  }

  const resolveLessonUrl = async () => {
    if (urlBusy || batchRunning) return
    const url = urlInput.trim()
    if (!url) {
      setConnectorError('请粘贴浏览器地址栏里的课堂报告、课件或试卷结果链接')
      return
    }
    const requestId = ++courseRequest.current
    setUrlBusy(true)
    setConnectorError('')
    try {
      const result = await yuketang.resolveUrl(url)
      if (requestId !== courseRequest.current) return
      if (result.error) throw new Error(result.error)
      if (result.exam) {
        const exam = result.exam
        setSelectedClassroom('')
        setDirectLesson(null)
        setLessons([])
        setExams([])
        resetLessonSelection()
        if (!exam.available) {
          setConnectorError(exam.reason || '老师没有开放这份试卷的回顾')
          return
        }
        await exportExamQuestions({
          exam_id: exam.exam_id,
          classroom_id: exam.classroom_id,
          title: exam.title,
          course_name: exam.course_name || '雨课堂',
          source_url: url,
        })
        return
      }
      if (!result.lesson) throw new Error('没有读取到课件')
      const lesson = result.lesson
      setSelectedClassroom('')
      setDirectLesson(lesson)
      setLessons([lesson])
      setExams([])
      resetLessonSelection()
      setBatchSummary(`链接读取成功：${lesson.lesson_name}`)
    } catch (error) {
      if (requestId === courseRequest.current) setConnectorError(describeYuketangError(error, '链接读取失败'))
    } finally {
      if (requestId === courseRequest.current) setUrlBusy(false)
    }
  }

  const exitDirectLesson = () => {
    courseRequest.current++
    setDirectLesson(null)
    setUrlInput('')
    setLessons([])
    setExams([])
    setSelectedClassroom('')
    resetLessonSelection()
  }

  const exportQuestions = async (lesson: RainLesson) => {
    if (questionBusy || batchRunning) return
    setQuestionBusy(lesson.lesson_id)
    setConnectorError('')
    try {
      const response = await yuketang.questions({
        ...lesson.classroom,
        lesson_id: lesson.lesson_id,
        lesson_name: lesson.lesson_name,
        source_url: directLesson?.lesson_id === lesson.lesson_id ? urlInput.trim() : '',
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null
        throw new Error(body?.error || `习题导出失败（HTTP ${response.status}）`)
      }
      const blob = await response.blob()
      const disposition = response.headers.get('Content-Disposition') ?? ''
      const encodedName = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1]
      const filename = encodedName ? decodeURIComponent(encodedName) : `${lesson.lesson_name}_习题.md`
      const course = lesson.classroom.course_name || lesson.classroom.classroom_name
      await onRainImport(new File([blob], filename, { type: 'text/markdown' }), course)
      setBatchSummary(`习题已保存：${lesson.lesson_name}`)
    } catch (error) {
      setConnectorError(describeYuketangError(error, '习题导出失败'))
    } finally {
      setQuestionBusy('')
    }
  }

  const semesterGroups = rainCourses.reduce<Record<string, typeof rainCourses>>((groups, course) => { const key = course.semester_label || '未注明学期'; (groups[key] ??= []).push(course); return groups }, {})
  return <section><button type="button" className="back-link" onClick={onBack}><ChevronLeft size={17} />返回导入</button><PageHeading title="课程中心" actions={<button type="button" className="button button-secondary" onClick={onImport}><Upload size={16} />导入本地课件</button>} />
    <TimetablePreview />
    <div className="rain-panel">
      <div className="rain-panel-head"><div className="rain-brand"><span className="rain-brand-icon"><GraduationCap size={19} /></span><span><b>长江雨课堂</b><small>微信确认即完成电脑端授权</small></span></div>{supported === false ? <span className="rain-status">Windows 桌面端</span> : connectionState === 'connected' ? <span className="rain-account-actions"><span className="rain-status online">已连接{profileName ? ` · ${profileName}` : ''}</span><button type="button" className="text-button" onClick={() => void switchAccount()} disabled={busyItem === 'account' || batchRunning || checkingVersions}>{busyItem === 'account' ? '切换中…' : '切换账号'}</button></span> : <span className={`rain-status ${connectionState === 'offline' ? 'offline' : ''}`}>{connectionState === 'waiting_scan' ? '等待微信确认' : connectionState === 'connecting' ? '正在获取二维码' : connectionState === 'error' ? '连接失败' : connectionState === 'offline' ? '雨课堂未连接' : connectionState === 'disconnected' ? '未登录' : '检查连接中'}</span>}</div>
      {supported === false ? <div className="rain-unavailable"><QrCode size={22} /><span><b>扫码导入在电脑版可用</b><small>电脑上存好的课件，手机也能接着读。</small></span></div> : supported === null ? <RainProgress stage={0} detail="正在唤醒雨课堂连接" /> : connectionState === 'connected' ? <div className="rain-picker">
        <div className="rain-course-list"><div className="rain-list-title">有课件或测验的课程 {rainCourses.length > 0 && <span>{rainCourses.length}</span>}{loadingCourses && <small> · 已用时 {loadSeconds} 秒</small>}<button type="button" className="text-button" onClick={() => void loadRainCourses(true)} disabled={loadingCourses}>刷新</button></div>{loadingCourses ? <RainProgress stage={1} seconds={loadSeconds} detail={rainCourses.length ? `已读到 ${rainCourses.length} 门课，还在往后翻` : '正在按学期拉取课堂和课件'} /> : rainCourses.length ? Object.entries(semesterGroups).map(([semester, group]) => <div className="rain-semester-group" key={semester}><div className="rain-semester-label">{semester}</div>{group.map(course => <button type="button" key={course.classroom_id} className={`rain-course ${selectedClassroom === course.classroom_id ? 'active' : ''}`} disabled={batchRunning || checkingVersions} onClick={() => void selectCourse(course.classroom_id)}><span><b>{course.course_name || course.classroom_name}</b><small>{course.presentation_count ?? 0} 份课件{course.exam_count ? ` · ${course.exam_count} 份测验/试卷` : ''} · {course.classroom_name}{course.teacher_name ? ` · ${course.teacher_name}` : ''}</small></span>{busyItem === `course:${course.classroom_id}` ? <Loading size="sm" /> : <ChevronRight size={16} />}</button>)}</div>) : connectorError ? <p className="rain-error">{connectorError}</p> : <div className="rain-empty">没找到有课件或测验的课程</div>}</div>
        <div className="rain-lesson-list">
          <div className="rain-url-import">
            <input value={urlInput} onChange={event => setUrlInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') void resolveLessonUrl() }} placeholder="重修课/找不到？粘贴课堂报告、课件或试卷结果链接" aria-label="粘贴雨课堂课件链接" disabled={urlBusy || batchRunning} />
            <button type="button" className="button button-secondary" onClick={() => void resolveLessonUrl()} disabled={urlBusy || batchRunning}>{urlBusy ? '读取中…' : '按链接读取'}</button>
          </div>
          {directLesson && <div className="rain-direct-tip"><span>链接直连：{directLesson.lesson_name}</span><button type="button" className="text-button" onClick={exitDirectLesson} disabled={batchRunning}>返回课程列表</button></div>}
          <div className="rain-list-title">{selectedClassroom ? '本课程课件' : directLesson ? '链接中的课件' : '课程课件'}</div>
          {lessons.length > 0 && <div className="rain-batch-toolbar">
            <label><input type="checkbox" aria-label="全选可下载课件" checked={selectableItems.length > 0 && selectableItems.every(item => selectedPpts.includes(item.id))} disabled={batchRunning || checkingVersions || !selectableItems.length} onChange={event => setSelectedPpts(event.target.checked ? selectableItems.map(item => item.id) : [])} />全选</label>
            <span>已选 {selectedPpts.length} / {selectableItems.length} 份</span>
            <button type="button" className="button button-secondary" disabled={batchRunning || checkingVersions} onClick={() => void checkVersions()}>{checkingVersions ? '正在对比课件页…' : '检查重复版本'}</button>
            <button type="button" className="button button-primary" disabled={batchRunning || checkingVersions || !selectedPpts.length} onClick={() => void runDownloads(selectedPpts)}>{batchRunning ? '批量保存中…' : `保存所选（${selectedPpts.length}）`}</button>
          </div>}
          {batchRunning && <RainProgress stage={3} detail={batchDetail || '正在准备下载'} seconds={jobSeconds} />}
          {batchSummary && <p role="status" className="rain-batch-summary">{batchSummary}</p>}
          {selectedClassroom && cards.length > 0 && <div className="rain-card-list" style={{ marginBottom: 14 }}>
            <div className="rain-batch-toolbar">
              <label><input type="checkbox" aria-label="全选雨课堂课件" checked={cards.filter(card => !cardAlreadySaved(card)).every(card => selectedCards.includes(card.courseware_id)) && cards.some(card => !cardAlreadySaved(card))} disabled={batchRunning} onChange={event => setSelectedCards(event.target.checked ? cards.filter(card => !cardAlreadySaved(card)).map(card => card.courseware_id) : [])} />全选</label>
              <span>雨课堂课件 {cards.length} 份</span>
              <button type="button" className="button button-primary" disabled={batchRunning || !selectedCards.length} onClick={() => void runCardDownloads(selectedCards)}>保存所选课件（{selectedCards.length}）</button>
            </div>
            <div className="rain-lesson" style={{ paddingTop: 4 }}>
              {cards.map(card => {
                const saved = cardStates[card.courseware_id] === '已保存' || cardAlreadySaved(card)
                const status = cardStates[card.courseware_id] || (saved ? '已保存' : '')
                return <div key={card.courseware_id} className="rain-presentation-row">
                  <label className="rain-presentation-select"><input type="checkbox" aria-label={`选择 ${card.title}`} checked={selectedCards.includes(card.courseware_id)} disabled={batchRunning || saved} onChange={event => setSelectedCards(previous => event.target.checked ? [...previous, card.courseware_id] : previous.filter(id => id !== card.courseware_id))} /><FileText size={15} /><span>{card.title}<small>{card.pages} 页</small></span></label>
                  <button type="button" className="text-button" disabled={batchRunning || saved} onClick={() => void runCardDownloads([card.courseware_id])}>{status || '下载保存'}</button>
                  {status?.startsWith('失败') && <small className="rain-error">{status}</small>}
                </div>
              })}
            </div>
          </div>}
          {busyItem.startsWith('course:') ? <RainProgress stage={2} detail={lessons.length ? `已找到 ${lessons.length} 节课的课件` : '正在读取这节课的课件'} /> : lessons.length ? lessons.map(lesson => <article key={lesson.lesson_id} className="rain-lesson">
            <div className="rain-lesson-title"><b>{lesson.lesson_name}</b><span className="rain-lesson-actions"><small>{lesson.presentation_ids.length} 个 PPT 课件</small><button type="button" className="text-button" disabled={batchRunning || !!questionBusy} onClick={() => void exportQuestions(lesson)}>{questionBusy === lesson.lesson_id ? '导出中…' : '导出习题'}</button></span></div>
            {lesson.presentation_ids.map((presentationId, index) => {
              const itemId = `${lesson.lesson_id}:${presentationId}`
              const info = plan[itemId]
              const duplicate = info?.duplicate_of
              const source = duplicate && pptItems.find(item => item.id === duplicate)
              const status = pptStates[itemId] || (alreadySaved(lesson, presentationId) ? '已保存' : '')
              return <div key={presentationId} className={`rain-presentation-row ${duplicate ? 'rain-duplicate' : ''}`}>
                <label className="rain-presentation-select"><input type="checkbox" aria-label={`选择 ${lesson.lesson_name} 第 ${index + 1} 份`} checked={selectedPpts.includes(itemId)} disabled={batchRunning || checkingVersions || !!duplicate || status === '已保存'} onChange={event => setSelectedPpts(previous => event.target.checked ? [...previous, itemId] : previous.filter(id => id !== itemId))} /><FileText size={15} /><span>{lesson.lesson_name}{lesson.presentation_ids.length > 1 ? ` · 第 ${index + 1} 份` : ''}{info && <small>{info.page_count ? `${info.page_count} 页` : '页数暂时无法确认，不自动排除'}</small>}</span></label>
                <button type="button" className="text-button" disabled={batchRunning || checkingVersions || !!duplicate || status === '已保存'} onClick={() => void runDownloads([itemId])}>{status || (duplicate ? '批量保存时跳过' : '下载保存')}</button>
                {status?.startsWith('失败') && <small className="rain-error">{status}</small>}
                {duplicate && <small className="rain-duplicate-reason">{info.reason}，保留「{source ? source.lesson.lesson_name : duplicate}」（编号 {duplicate.split(':').pop()}）。</small>}
              </div>
            })}
          </article>) : connectorError ? <p className="rain-error">{connectorError}</p> : cards.length === 0 ? <div className="rain-empty">{selectedClassroom ? (exams.length ? '这门课没有课件，下面的测验/试卷可以导出' : '这门课没有课件') : directLesson ? '' : '未选课程'}</div> : null}
          {exams.length > 0 && <div className="rain-exam-list">
            <div className="rain-list-title">测验与试卷</div>
            {exams.map(exam => {
              const course = rainCourses.find(item => item.classroom_id === selectedClassroom)
              return <div className="rain-exam-row" key={exam.leaf_id || exam.exam_id}>
                <span><b>{exam.title}</b><small>{exam.reason}</small></span>
                <button type="button" className="text-button" disabled={batchRunning || !!examBusy || !exam.available || !exam.exam_id} onClick={() => void exportExamQuestions({
                  exam_id: exam.exam_id,
                  classroom_id: selectedClassroom,
                  title: exam.title,
                  course_name: course?.course_name || course?.classroom_name || '雨课堂',
                })}>{examBusy === exam.exam_id ? '导出中…' : exam.available ? '导出题目' : '未开放'}</button>
              </div>
            })}
          </div>}
        </div>
      </div> : <div className="rain-connect-body">{connectionState === 'waiting_scan' ? <div className="rain-qr"><img src={yuketang.qrUrl(connectionState)} alt="长江雨课堂微信登录二维码" /><span>使用微信扫一扫并确认登录</span></div> : <div className="rain-qr-placeholder"><QrCode size={35} /><span>{connectionState === 'connecting' ? '正在连接雨课堂并获取实时二维码…' : connectionState === 'offline' ? (engineAlive === false ? '雨课堂引擎没在运行' : '雨课堂引擎没响应') : connectionState === 'error' ? '二维码已过期，点下面按钮重新获取' : '使用微信扫码登录雨课堂'}</span></div>}<div className="rain-connect-copy"><b>{connectionState === 'waiting_scan' ? '微信扫码以读取你的课堂' : connectionState === 'offline' ? '雨课堂引擎没连上' : '连接你的雨课堂账号'}</b><p>仅保存在本机</p>{connectorError && <p className="rain-error">{connectorError}</p>}{connectionState === 'offline' && engineAlive !== true ? <button type="button" className="button button-primary" onClick={() => void restartEngine()} disabled={busyItem === 'engine'}><Power size={16} />{busyItem === 'engine' ? '正在启动引擎…' : '启动雨课堂引擎'}</button> : <button type="button" className="button button-primary" onClick={() => void startLogin(connectionState === 'waiting_scan' || connectionState === 'error')} disabled={connectionState === 'connecting'}><QrCode size={16} />{connectionState === 'waiting_scan' ? '刷新二维码' : connectionState === 'connecting' ? '正在连接…' : connectionState === 'error' ? '重新获取二维码' : '微信扫码登录'}</button>}</div></div>}
      {supported && connectorError && connectionState === 'connected' && <p className="rain-error rain-error-bottom">{connectorError}</p>}
    </div>
    <div className="course-saved-heading"><div><h2>已保存的课程资料</h2></div><button type="button" className="text-button" onClick={onCreate}><Plus size={15} />添加课程</button></div>
    <div className="course-layout"><div className="course-list">{courses.length ? courses.map((course, index) => <button type="button" key={course} className={`course-row ${selectedCourse === course ? 'active' : ''}`} onClick={() => onSelect(selectedCourse === course ? '' : course)}><span className={`course-avatar course-avatar-${index % 4}`}><GraduationCap size={19} /></span><span><b>{course}</b><small>{courseDocs.filter(document => document.course === course).length} 份资料</small></span><ChevronRight size={16} /></button>) : <button type="button" className="create-shelf-link" onClick={onCreate}><Plus size={16} />添加课程分类</button>}</div><div className="course-content"><div className="course-content-head"><div><h2>{selectedCourse || '全部课程'}</h2></div></div>{courseDocs.filter(document => !selectedCourse || document.course === selectedCourse).length ? courseDocs.filter(document => !selectedCourse || document.course === selectedCourse).map(document => <button type="button" key={document.id} className="course-doc-row" onClick={() => onOpen(document)}><span className="file-type-icon">{document.extension.toUpperCase().slice(0, 4)}</span><span><b>{document.name}</b><small>{formatSize(document.size)} · {formatDate(document.importedAt)}</small></span><ChevronRight size={16} /></button>) : <div className="course-empty"><BookOpen size={24} /><b>还没有课件</b></div>}</div></div>
  </section>
}

/** 边下边报字节，供雨课堂批量下载显示真实进度。 */
async function readWithProgress(response: Response, onBytes: (bytes: number) => void) {
  if (!response.body) {
    const whole = await response.blob()
    onBytes(whole.size)
    return whole
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let received = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (value) {
      chunks.push(value)
      received += value.byteLength
      onBytes(received)
    }
  }
  return new Blob(chunks as unknown as BlobPart[], { type: 'application/pdf' })
}
