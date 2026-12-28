import { useEffect, useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import { createViewer, fallbackPlugin, officePlugin } from '@open-file-viewer/core'
import '@open-file-viewer/core/style.css'
import { OpeningOverlay } from './Loading'

type XlsxModule = typeof import('xlsx')

type SheetData = {
  rows: string[][]
  totalRows: number
  totalCols: number
  colWidths: number[]
  merges: Map<string, { rowSpan: number; colSpan: number }>
  skipped: Set<string>
  truncated: boolean
}

const XLS_MAX_ROWS = 400
const XLS_MAX_COLS = 80

/** 以字符宽度粗算列宽：中文按 2 个字符算，避免两列挤成一条缝。 */
function textWeight(value: string): number {
  let weight = 0
  for (const char of value) weight += char.charCodeAt(0) > 255 ? 2 : 1
  return weight
}

/** 把一张工作表转成可横向滚动、列宽合理的二维表；过大时只取前 400 行 × 80 列。 */
export function buildSheetData(XLSX: XlsxModule, workbook: import('xlsx').WorkBook, name: string): SheetData {
  const sheet = workbook.Sheets[name]
  if (!sheet || !sheet['!ref']) {
    return { rows: [], totalRows: 0, totalCols: 0, colWidths: [], merges: new Map(), skipped: new Set(), truncated: false }
  }
  const range = XLSX.utils.decode_range(sheet['!ref'])
  const totalRows = range.e.r - range.s.r + 1
  const totalCols = range.e.c - range.s.c + 1
  const rowLimit = Math.min(totalRows, XLS_MAX_ROWS)
  const colLimit = Math.min(totalCols, XLS_MAX_COLS)
  const raw = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1, raw: false, defval: '', blankrows: true,
    range: { s: { r: range.s.r, c: range.s.c }, e: { r: range.s.r + rowLimit - 1, c: range.s.c + colLimit - 1 } },
  })
  const rows = raw.slice(0, rowLimit).map(row => Array.from({ length: colLimit }, (_, index) => {
    const value = row?.[index]
    return value == null ? '' : String(value)
  }))
  while (rows.length > 1 && rows[rows.length - 1].every(cell => !cell)) rows.pop()

  const colWidths = Array.from({ length: colLimit }, (_, col) => {
    let widest = 0
    for (const row of rows) widest = Math.max(widest, textWeight(row[col] ?? ''))
    return Math.max(72, Math.min(300, widest * 7 + 22))
  })

  const merges = new Map<string, { rowSpan: number; colSpan: number }>()
  const skipped = new Set<string>()
  for (const merge of sheet['!merges'] ?? []) {
    const r1 = Math.max(0, merge.s.r - range.s.r)
    const c1 = Math.max(0, merge.s.c - range.s.c)
    if (r1 >= rows.length || c1 >= colLimit) continue
    const r2 = Math.min(rows.length - 1, merge.e.r - range.s.r)
    const c2 = Math.min(colLimit - 1, merge.e.c - range.s.c)
    if (r2 <= r1 && c2 <= c1) continue
    merges.set(`${r1}-${c1}`, { rowSpan: r2 - r1 + 1, colSpan: c2 - c1 + 1 })
    for (let r = r1; r <= r2; r += 1) {
      for (let c = c1; c <= c2; c += 1) {
        if (r !== r1 || c !== c1) skipped.add(`${r}-${c}`)
      }
    }
  }

  return {
    rows, totalRows, totalCols, colWidths, merges, skipped,
    truncated: totalRows > rowLimit || totalCols > colLimit,
  }
}

function ExcelReader({ file, extension, onExternal }: { file: Blob; extension: string; onExternal?: () => void }) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')
  const [names, setNames] = useState<string[]>([])
  const [active, setActive] = useState(0)
  const [data, setData] = useState<SheetData | null>(null)
  const workbookRef = useRef<{ XLSX: XlsxModule; workbook: import('xlsx').WorkBook } | null>(null)

  useEffect(() => {
    let alive = true
    workbookRef.current = null
    setPhase('loading')
    setMessage('')
    setNames([])
    setActive(0)
    setData(null)
    void (async () => {
      try {
        const XLSX = await import('xlsx')
        const buffer = await file.arrayBuffer()
        if (!alive) return
        const workbook = XLSX.read(buffer, { type: 'array', cellDates: true })
        if (!workbook.SheetNames.length) throw new Error('这个表格里没有工作表')
        workbookRef.current = { XLSX, workbook }
        setNames(workbook.SheetNames)
        setData(buildSheetData(XLSX, workbook, workbook.SheetNames[0]))
        setActive(0)
        setPhase('ready')
      } catch (error) {
        if (!alive) return
        setPhase('failed')
        setMessage(error instanceof Error ? error.message : String(error))
      }
    })()
    return () => { alive = false }
  }, [file])

  const switchSheet = (index: number) => {
    const cached = workbookRef.current
    const name = names[index]
    if (!cached || !name || index === active) return
    setActive(index)
    setData(buildSheetData(cached.XLSX, cached.workbook, name))
  }

  if (phase === 'loading') return <div className="office-reader xls-reader"><OpeningOverlay /></div>
  if (phase === 'failed' || !data) {
    return <div className="office-reader xls-reader">
      <div className="format-external-card">
        <FileText size={30} />
        <b>{extension.toUpperCase()} 文件</b>
        <p>{message || '这个表格暂时解析不了，用 WPS 打开更稳。'}</p>
        {onExternal && <button type="button" className="button" onClick={onExternal}>用 WPS / 其他应用打开</button>}
      </div>
    </div>
  }

  return <div className="office-reader xls-reader">
    {names.length > 1 && <div className="xls-tabs" role="tablist" aria-label="工作表">
      {names.map((name, index) => <button type="button" key={name} role="tab" aria-selected={index === active} className={index === active ? 'is-active' : ''} onClick={() => switchSheet(index)}>{name}</button>)}
    </div>}
    <div className="xls-scroll">
      <table className="xls-table" style={{ width: 44 + data.colWidths.reduce((sum, width) => sum + width, 0) }}>
        <colgroup>
          <col style={{ width: 44 }} />
          {data.colWidths.map((width, col) => <col key={col} style={{ width }} />)}
        </colgroup>
        <tbody>
          {data.rows.map((row, rowIndex) => <tr key={rowIndex} className={rowIndex === 0 ? 'is-first-row' : ''}>
            <th className="xls-rownum" scope="row">{rowIndex + 1}</th>
            {row.map((cell, col) => {
              const key = `${rowIndex}-${col}`
              if (data.skipped.has(key)) return null
              const merge = data.merges.get(key)
              return <td key={col} rowSpan={merge?.rowSpan} colSpan={merge?.colSpan} title={cell}>{cell}</td>
            })}
          </tr>)}
        </tbody>
      </table>
    </div>
    {data.truncated && <p className="xls-truncated">表格较大，仅显示前 {XLS_MAX_ROWS} 行、{XLS_MAX_COLS} 列（共 {data.totalRows} 行、{data.totalCols} 列），完整内容用 WPS 打开。</p>}
  </div>
}

/**
 * Word / PPT / Excel 内置预览。
 *
 * 走 @open-file-viewer 的 officePlugin：
 * - docx / docm  → docx-preview（页边距、表格、图片、分页都按原样还原）
 * - pptx / pptm  → @aiden0z/pptx-renderer（逐页还原版式）
 * - xlsx / xlsm  → SheetJS（多工作表、单元格样式）
 *
 * 老二进制格式（doc / ppt / xls）浏览器解不了，不接进来，仍旧走 WPS。
 */
const officePlugins = () => [officePlugin(), fallbackPlugin()]

/** 超过这个体积就别在手机上硬解析了，容易把 WebView 撑死 */
const MAX_INLINE_BYTES = 60 * 1024 * 1024

const PPT_EXTENSIONS = new Set(['pptx', 'pptm', 'ppsx', 'ppsm', 'potx', 'potm'])
const EXCEL_EXTENSIONS = new Set(['xlsx', 'xlsm', 'xls'])

/** 插件是异步渲染的：只有 DOM 里真的出现了内容，才允许撤加载遮罩。 */
function hasOfficePaint(el: HTMLElement): boolean {
  const hasText = (node: Element | null) => Boolean(node && (node.textContent || '').trim().length > 8)
  const docPage = el.querySelector('.ofv-docx-page-frame')
  if (docPage && (docPage.querySelector('canvas, img, table') || hasText(docPage))) return true
  const sheet = el.querySelector('.ofv-sheet')
  if (sheet && (sheet.querySelector('table, canvas, img') || hasText(sheet))) return true
  return hasPptPaint(el)
}

function hasPptPaint(el: HTMLElement): boolean {
  const container = el.querySelector('.ofv-pptx-viewer')
  if (!container) return false
  // 容器是 open() 一开始就插进去的，不能拿它当“画好了”。
  if (container.querySelector('canvas, img')) return true
  return [...container.querySelectorAll('[data-slide-index]')].some(slide => (slide.textContent || '').trim().length > 8)
}

/**
 * PPT 单独走渲染器的窗口化列表：先画前 3 页，滚到哪画到哪。
 * core 的 officePlugin 会先把整份 PPT 全量解析+全量渲染，几十页的课件在手机上要等很久；
 * 这里直接用 PptxViewer，lazyMedia/lazySlides 按需解码，打开速度只跟前几页有关。
 */
async function renderPptWindowed(el: HTMLElement, file: Blob, onReady: () => void) {
  const container = document.createElement('div')
  container.className = 'ofv-pptx-viewer'
  el.append(container)
  const { PptxViewer } = await import('@aiden0z/pptx-renderer')
  const buffer = await file.arrayBuffer()
  const scroller = el.closest('.reader-zoom-viewport') as HTMLElement | null
  const viewer = await PptxViewer.open(buffer, container, {
    fitMode: 'none',
    lazyMedia: true,
    lazySlides: true,
    scrollContainer: scroller ?? undefined,
    renderMode: 'list',
    listOptions: { windowed: true, initialSlides: 3, batchSize: 4, overscanViewport: 4 },
    onRenderComplete: onReady,
  })
  return () => { try { viewer.destroy() } catch { /* 已卸载 */ } }
}

export function OfficeReader({ file, extension, onExternal }: { file: Blob; extension: string; onExternal?: () => void }) {
  const isExcel = EXCEL_EXTENSIONS.has(extension)
  const host = useRef<HTMLDivElement>(null)
  const [phase, setPhase] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [message, setMessage] = useState('')

  useEffect(() => {
    if (isExcel) return
    const el = host.current
    if (!el) return
    el.replaceChildren()
    if (file.size > MAX_INLINE_BYTES) {
      setPhase('failed')
      setMessage('这件文件超过 60 MB，App 内解析会卡住手机，用 WPS 打开更稳。')
      return
    }
    setPhase('loading')
    setMessage('')
    let alive = true
    let viewer: ReturnType<typeof createViewer> | null = null
    let destroyPpt: (() => void) | null = null
    const timers: number[] = []
    const clearTimers = () => { while (timers.length) { const timer = timers.pop(); if (timer === undefined) break; window.clearTimeout(timer) } }
    if (PPT_EXTENSIONS.has(extension)) {
      // 3 秒不是“打开完成”，只是检查一次有没有内容。没内容就继续等，
      // 旧代码无条件 ready，大 PPT 会先撤遮罩再露出半张白页。
      timers.push(window.setTimeout(() => {
        if (!alive) return
        if (hasPptPaint(el)) setPhase('ready')
        else setMessage('大文件还在渲染，先别退出…')
      }, 3000))
      // 25 秒还没有任何内容，才认定这条渲染路径失败，给 WPS 兜底。
      timers.push(window.setTimeout(() => {
        if (alive && !hasPptPaint(el)) {
          setPhase('failed')
          setMessage('这个 PPT 在 App 内一直没渲染出来，用 WPS 打开更稳。')
        }
      }, 25000))
      void renderPptWindowed(
        el,
        file,
        () => { if (alive) setPhase('ready') },
      ).then(destroy => {
        if (!alive) { destroy(); return }
        destroyPpt = destroy
      }).catch(error => {
        if (alive) { setPhase('failed'); setMessage(error instanceof Error ? error.message : String(error)) }
      })
      return () => {
        alive = false
        clearTimers()
        destroyPpt?.()
        el.replaceChildren()
      }
    }
    let observer: MutationObserver | null = null
    try {
      viewer = createViewer({
        container: el,
        file,
        fileName: `文档.${extension}`,
        width: '100%',
        height: '100%',
        // Word 不能按「原始尺寸」渲染：docx 页宽固定 794px，手机 390 宽只会把右边切掉（用户实测被裁）。
        // 参考 vue-office/docx-preview 的做法：页面按容器宽度等比缩放，再用阅读器自己的 50–400% 缩放看细节。
        fit: extension === 'docx' || extension === 'docm' || EXCEL_EXTENSIONS.has(extension) ? 'width' : 'contain',
        toolbar: true,
        theme: 'light',
        locale: 'zh-CN',
        plugins: officePlugins(),
        onUnsupported: () => {
          if (!alive) return
          el.replaceChildren()
          setPhase('failed')
          setMessage('这个文件内部结构不标准，App 内还原不了版式。')
        },
        onError: (error) => {
          if (!alive) return
          el.replaceChildren()
          setPhase('failed')
          setMessage(error.message || '解析时出错')
        },
      })
      // 用 MutationObserver 盯首帧节点，别每 120ms 轮询整棵 host 抢主线程。
      const done = () => {
        if (!alive) return
        setPhase('ready')
        observer?.disconnect()
        observer = null
      }
      const checkPaint = () => { if (alive && hasOfficePaint(el)) done() }
      observer = new MutationObserver(checkPaint)
      observer.observe(el, { childList: true, subtree: true })
      timers.push(window.setTimeout(checkPaint, 0))
      timers.push(window.setTimeout(() => {
        if (alive && !hasOfficePaint(el)) {
          // 先销毁再报失败，否则正文可能在失败卡片背后继续长出来，用户看到两套东西
          try { viewer?.destroy() } catch { /* 忽略 */ }
          el.replaceChildren()
          observer?.disconnect()
          observer = null
          setPhase('failed')
          setMessage('这个文件在 App 内一直没渲染出来，用 WPS 打开更稳。')
        }
      }, 20000))
    } catch (error) {
      setPhase('failed')
      setMessage(error instanceof Error ? error.message : String(error))
    }
    return () => {
      alive = false
      clearTimers()
      observer?.disconnect()
      try { viewer?.destroy() } catch { /* 已卸载，忽略 */ }
      el.replaceChildren()
    }
  }, [file, extension, isExcel])

  if (isExcel) return <ExcelReader file={file} extension={extension} onExternal={onExternal} />

  return <div className="office-reader">
    {phase === 'loading' && <OpeningOverlay />}
    <div ref={host} className="office-host" />
    {phase === 'failed' && <div className="format-external-card">
      <FileText size={30} />
      <b>{extension.toUpperCase()} 文件</b>
      <p>{message || '手机 App 内没有能稳定还原它的引擎，交给 WPS 打开最可靠。'}</p>
      {onExternal && <button type="button" className="button" onClick={onExternal}>用 WPS / 其他应用打开</button>}
    </div>}
  </div>
}
