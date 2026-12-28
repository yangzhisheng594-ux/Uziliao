import type { DocumentRecord } from '../../lib/storage'
import { localDocFamily } from '../../lib/localDocs'

export type ViewMode = 'cover' | 'grid' | 'list'

export const coverColors = ['cover-blue', 'cover-green', 'cover-rose', 'cover-ink', 'cover-lilac', 'cover-mint']

export const documentCoverJobs = new Map<string, Promise<Blob | null>>()
const coverTasks: Array<() => Promise<unknown>> = []
let coverRunning = 0

/** 封面生成会读文件、解析 Office，不能一屏十几张一起上；最多两张并行，空闲时再跑。 */
function pumpCoverQueue() {
  while (coverRunning < 2 && coverTasks.length) {
    const task = coverTasks.shift()!
    coverRunning += 1
    const start = () => {
      task().finally(() => {
        coverRunning -= 1
        pumpCoverQueue()
      })
    }
    const idle = (window as unknown as { requestIdleCallback?: (callback: () => void) => number }).requestIdleCallback
    if (idle) idle(start)
    else window.setTimeout(start, 240)
  }
}

export function scheduleDocumentCover<T>(task: () => Promise<T>) {
  return new Promise<T>((resolve, reject) => {
    coverTasks.push(() => task().then(resolve, reject))
    pumpCoverQueue()
  })
}

export function courseCoverMeta(name: string, course: string) {
  let title = name.replace(/\.[^.]+$/, '').replace(/^\s*课件\s*[-_：:]?\s*/i, '').trim()
  if (course && title.startsWith(course)) title = title.slice(course.length).replace(/^\s*[-_：:]\s*/, '').trim()
  title = title.replace(/[_\s-]*\d{15,}\s*$/, '').replace(/[_\s-]+$/, '').trim()
  const chapter = title.match(/第\s*[0-9一二三四五六七八九十百]+\s*[章节讲]/)?.[0]?.replace(/\s+/g, '') ?? ''
  title = title.replace(/第\s*[0-9一二三四五六七八九十百]+\s*[章节讲]/, '').replace(/^\s*[-_：:、.]\s*/, '').trim()
  return { title: title || '课程课件', chapter }
}

export function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

export function formatDate(timestamp: number | null) {
  if (!timestamp) return '尚未阅读'
  return new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' }).format(timestamp)
}

/** 排序权重只看置顶。收藏是「标记」，不是「排序」，点了不搬家。 */
export function flagOrder(document: DocumentRecord) { return document.pinnedAt ? 1 : 0 }

/** 文件类型归类，用于「手机里的文档」列表的彩色类型图标。 */
export function docKind(ext: string): string {
  // 和「手机里的文档」筛选共用一份归类表，别再维护两套漂移的扩展名清单
  const family = localDocFamily(ext)
  return family === 'ppt' ? 'slide' : family
}

export function humanSize(bytes: number) {
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}
