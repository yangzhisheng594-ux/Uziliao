/**
 * 离线真题题库。
 *
 * 1.0 的边界（见 docs/CURRENT_REQUIREMENTS.md 2.3）：
 * - 套题、计时、整套交卷后统一出答案、错题本、收藏、本机评论
 * - 不做投稿 / 审核 / 点赞 / 社区排序（2.0）
 *
 * 数据全在本机 IndexedDB：questions（题目）、attempts（作答记录）、reviews（错题与收藏）。
 * 交卷前不给任何对错反馈——这是需求里写死的，考场感就靠这一点。
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import {
  getAll, put, correctIndexes,
  type QuizQuestion, type ReviewItem,
} from './lib/localStore'
import { EMPTY_SCHEDULE, dueScore, nextSchedule, type Grade } from './lib/spacedRepetition'
import { PaperLibrary } from './PaperLibrary'
import { ShelfTabs } from './ShelfTabs'
import './Quiz.css'

const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F']

export function QuizPage() {
  const [questions, setQuestions] = useState<QuizQuestion[]>([])
  const [reviews, setReviews] = useState<ReviewItem[]>([])
  const [tab, setTab] = useState<'sets' | 'due' | 'wrong' | 'star'>('sets')
  // 搜索框跟书架一样放页面最顶端，输入直接筛真题资料
  const [query, setQuery] = useState('')
  const [paperOpen, setPaperOpen] = useState(false)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    const [nextQuestions, nextReviews] = await Promise.all([
      getAll<QuizQuestion>('questions'),
      getAll<ReviewItem>('reviews'),
    ])
    setQuestions(nextQuestions)
    setReviews(nextReviews)
    setLoading(false)
  }, [])

  useEffect(() => { void load().catch(() => setLoading(false)) }, [load])

  const reviewOf = (questionId: string) => reviews.find(item => item.questionId === questionId)

  const wrongList = questions.filter(question => (reviewOf(question.id)?.wrongCount ?? 0) > 0)
  const starList = questions.filter(question => reviewOf(question.id)?.favorite)

  /** 今日该复习的题：没排期的新错题 + 到期题，错得多的排前面 */
  const dueList = useMemo(() => {
    const now = Date.now()
    return questions
      .filter(question => {
        const item = reviews.find(entry => entry.questionId === question.id)
        if (!item) return false
        // 只收藏、从没排过期的新题不该自动进「今日复习」；有错题记录的照旧进
        if (!item.dueAt) return item.wrongCount > 0
        return item.dueAt <= now
      })
      .sort((a, b) => {
        const left = reviews.find(item => item.questionId === a.id) ?? EMPTY_SCHEDULE
        const right = reviews.find(item => item.questionId === b.id) ?? EMPTY_SCHEDULE
        return dueScore({ ...EMPTY_SCHEDULE, ...right }, now) - dueScore({ ...EMPTY_SCHEDULE, ...left }, now)
      })
  }, [questions, reviews])

  /** 三档自评：只改排期，不动对错统计（对错已经被交卷那一刻定了） */
  const gradeReview = async (questionId: string, grade: Grade) => {
    const current = reviews.find(item => item.questionId === questionId)
    const schedule = nextSchedule({ ...EMPTY_SCHEDULE, ...current }, grade, Date.now())
    const next: ReviewItem = {
      questionId,
      wrongCount: current?.wrongCount ?? 0,
      favorite: current?.favorite ?? 0,
      updatedAt: Date.now(),
      reps: schedule.reps,
      intervalDays: schedule.intervalDays,
      ease: schedule.ease,
      dueAt: schedule.dueAt,
      lapses: schedule.lapses,
    }
    await put('reviews', next)
    setReviews(previous => previous.some(item => item.questionId === questionId)
      ? previous.map(item => (item.questionId === questionId ? next : item))
      : [...previous, next])
  }

  /* 真题做题统一走 PaperLibrary 的 PaperPractice（带收藏/左右滑），这里不再保留永远不会进入的 QuizRunner 分支 */

  /* ───── 列表 ───── */
  const list = tab === 'wrong' ? wrongList : tab === 'star' ? starList : null
  return <section className={`quiz${!paperOpen ? ' quiz-home' : ''}`}>
    {!paperOpen && <>
    {tab === 'sets' && <div className="mobile-home-search"><Search size={18} /><input value={query} maxLength={100} onChange={event => setQuery(event.target.value)} placeholder="搜真题、题干" aria-label="搜索真题" /></div>}
    {tab === 'sets' && <ShelfTabs current="quiz" />}
    <div className="quiz-tabs-row">
      <div className="quiz-tabs" role="tablist">
        {([['sets', '资料'], ['due', '今日'], ['wrong', '错题本'], ['star', '收藏']] as const).map(([id, label]) =>
          <button type="button" key={id} role="tab" aria-selected={tab === id} className={tab === id ? 'active' : ''} onClick={() => setTab(id)}>{label}</button>)}
      </div>
      <div id="quiz-tools-slot" className="quiz-tools-slot" />
    </div>
    </>}

    {loading ? <div className="quiz-empty">正在读取题库…</div> : tab === 'sets' ? (
      <PaperLibrary onActiveChange={setPaperOpen} query={query} onQuery={setQuery} />
    ) : tab === 'due' ? <div className="quiz-bank">
      {dueList.length ? <>
        <p className="quiz-hint">答不上来点「忘了」，明天再来；答得顺点「会了」，下次隔更久。</p>
        {dueList.map(question => <article className="quiz-bank-item" key={question.id}>
          <p>{question.stem}</p>
          <small>{question.course} · 已连对 {reviewOf(question.id)?.reps ?? 0} 次 · 错过 {reviewOf(question.id)?.lapses ?? 0} 次</small>
          <details><summary>看答案与解析</summary>
            <p className="quiz-bank-answer">{correctIndexes(question).map(index => `${LETTERS[index] ?? index}. ${question.options[index] ?? ''}`).join('；') || '暂无答案'}</p>
            <p>{question.analysis || '暂无解析。'}</p>
          </details>
          <div className="quiz-grade">
            {([['again', '忘了'], ['good', '一般'], ['easy', '会了']] as const).map(([grade, label]) =>
              <button type="button" key={grade} className={`quiz-grade-${grade}`} onClick={() => void gradeReview(question.id, grade)}>{label}</button>)}
          </div>
        </article>)}
      </> : <div className="quiz-empty">今天没有要复习的题</div>}
    </div> : <div className="quiz-bank">
      {list?.length ? list.map(question => <article className="quiz-bank-item" key={question.id}>
        <p>{question.stem}</p>
        <small>{question.course} · {reviewOf(question.id)?.wrongCount ? `错 ${reviewOf(question.id)?.wrongCount ?? 0} 次` : '收藏'}</small>
        <details><summary>看答案与解析</summary>
          <p className="quiz-bank-answer">{correctIndexes(question).map(index => `${LETTERS[index] ?? index}. ${question.options[index] ?? ''}`).join('；') || '暂无答案'}</p>
          <p>{question.analysis || '暂无解析。'}</p>
        </details>
      </article>) : <div className="quiz-empty">{tab === 'wrong' ? '还没有错题，做完一套就有了' : '还没有收藏的题'}</div>}
    </div>}
  </section>
}
