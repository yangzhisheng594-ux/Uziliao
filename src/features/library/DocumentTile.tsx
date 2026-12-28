import { useEffect, useRef, useState } from 'react'
import { Check, FileImage, FileText, MoreHorizontal, Star } from 'lucide-react'
import type { DocumentRecord } from '../../lib/storage'
import { loadDocumentBlob, replaceDocumentCover } from '../../lib/storage'
import { useCoverPreload } from '../../lib/coverPrefs'
import { createCourseDocumentCover, createDocumentCover } from '../../lib/covers'
import { isImageFile } from '../../lib/filetypes'
import { coverColors, courseCoverMeta, documentCoverJobs, formatDate, scheduleDocumentCover } from './libraryUtils'

const STAR_POP_FRAMES: Keyframe[] = [
  { offset: 0, transform: 'scale(.82) rotate(-10deg)' },
  { offset: .10, transform: 'scale(1.08) rotate(-7deg)' },
  { offset: .22, transform: 'scale(1.24) rotate(-2deg)' },
  { offset: .34, transform: 'scale(1.3) rotate(3deg)' },
  { offset: .46, transform: 'scale(1.18) rotate(6deg)' },
  { offset: .58, transform: 'scale(.97) rotate(3deg)' },
  { offset: .70, transform: 'scale(1.06) rotate(-1.5deg)' },
  { offset: .82, transform: 'scale(.99) rotate(.8deg)' },
  { offset: .91, transform: 'scale(1.015) rotate(-.3deg)' },
  { offset: 1, transform: 'scale(1) rotate(0deg)' },
]

export function DocumentTile({ document, index, onOpen, onToggleStar, onLongPress, selectMode, selected, dragManaged, isDragging }: { document: DocumentRecord; index: number; onOpen: (document: DocumentRecord) => void; onToggleStar?: (document: DocumentRecord) => void; onLongPress?: (document: DocumentRecord, x: number, y: number) => void; selectMode?: boolean; selected?: boolean; dragManaged?: boolean; isDragging?: boolean }) {
  const preloadCovers = useCoverPreload()
  const [coverUrl, setCoverUrl] = useState(() => document.cover ? URL.createObjectURL(document.cover) : '')
  // 收藏的「弹一下 + 甩一颗小星」：星形节点不重挂载，直接在当前合成层上重播，避免点下去先掉一帧
  const [starBurst, setStarBurst] = useState(0)
  const starGlyph = useRef<HTMLSpanElement | null>(null)
  const playStarBurst = () => {
    const glyph = starGlyph.current
    if (!glyph || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    glyph.getAnimations().forEach(animation => animation.cancel())
    glyph.animate(STAR_POP_FRAMES, { duration: 560, easing: 'linear', fill: 'both' })
  }
  const coursePdf = Boolean(document.course) && document.extension.toLowerCase() === 'pdf'
  const courseMeta = courseCoverMeta(document.name, document.course)
  const pressTimer = useRef(0)
  const pressStart = useRef({ x: 0, y: 0 })
  const startPress = (x: number, y: number) => {
    if (!onLongPress || dragManaged) return
    pressStart.current = { x, y }
    window.clearTimeout(pressTimer.current)
    pressTimer.current = window.setTimeout(() => {
      ;(navigator as unknown as { vibrate?: (ms: number) => void }).vibrate?.(12)
      onLongPress(document, x, y)
    }, 480)
  }
  const cancelPress = (x: number, y: number) => {
    if (Math.abs(x - pressStart.current.x) > 12 || Math.abs(y - pressStart.current.y) > 12) window.clearTimeout(pressTimer.current)
  }
  useEffect(() => () => { window.clearTimeout(pressTimer.current) }, [])
  const colorClass = coverColors[index % coverColors.length]
  const icon = isImageFile(document.name, document.blob?.type) ? <FileImage /> : <FileText />
  useEffect(() => () => { if (coverUrl) URL.revokeObjectURL(coverUrl) }, [coverUrl])
  useEffect(() => {
    if (!coursePdf || !preloadCovers) return
    let cancelled = false
    const currentUrl = coverUrl
    void (async () => {
      let needsRefresh = !document.cover
      if (document.cover) {
        try {
          const bitmap = await createImageBitmap(document.cover)
          needsRefresh = bitmap.width < bitmap.height
          bitmap.close()
        } catch { needsRefresh = true }
      }
      if (!needsRefresh) return
      if (cancelled) return
      const source = await loadDocumentBlob(document)
      const cover = await createCourseDocumentCover(source) ?? await createDocumentCover(source, document.name, document.course)
      if (!cover || cancelled) return
      await replaceDocumentCover(document, cover)
      if (cancelled) return
      const nextUrl = URL.createObjectURL(cover)
      setCoverUrl(nextUrl)
      if (currentUrl) URL.revokeObjectURL(currentUrl)
    })().catch(() => undefined)
    return () => { cancelled = true }
  }, [coursePdf, preloadCovers, document.id])
  // 老资料/Word/PPT/Excel/文本没有封面时补一张：能解析就画第一页/第一段真实内容，
  // 实在解析不了（压缩包、旧版 Office）也画一张有类型、有标题的设计封面，不再只剩白卡。
  useEffect(() => {
    if (!preloadCovers || coursePdf || coverUrl || !document.id) return
    let cancelled = false
    const showCover = (cover: Blob | null) => {
      if (!cover || cancelled) return
      const nextUrl = URL.createObjectURL(cover)
      setCoverUrl(previous => {
        if (previous) URL.revokeObjectURL(previous)
        return nextUrl
      })
    }
    // 首页和资料库可能同时挂同一份资料；共用一条生成任务，
    // 后挂载的卡片直接等结果，不会因为「已经生成过」而一直白着。
    const existing = documentCoverJobs.get(document.id)
    if (existing) {
      void existing.then(showCover).catch(() => undefined)
      return () => { cancelled = true }
    }
    const job = scheduleDocumentCover(async () => {
      const source = await loadDocumentBlob(document)
      const cover = await createDocumentCover(source, document.name, document.course)
      if (!cover) return null
      await replaceDocumentCover(document, cover)
      return cover
    })
    documentCoverJobs.set(document.id, job)
    void job.then(showCover).catch(() => undefined).finally(() => {
      if (documentCoverJobs.get(document.id) === job) documentCoverJobs.delete(document.id)
    })
    return () => { cancelled = true }
  }, [coursePdf, coverUrl, preloadCovers, document.id, document.name, document.course])
  const showRealCover = preloadCovers && Boolean(coverUrl)
  return <div className={`document-tile-wrap${coursePdf ? ' course-pdf-tile' : ''}${selectMode ? ' is-selecting' : ''}${selected ? ' is-selected' : ''}${isDragging ? ' is-dragging' : ''}`} data-doc-id={document.id}>{selectMode && <span className="tile-check" aria-hidden="true">{selected ? <Check size={14} /> : null}</span>}<button type="button" className="document-tile" onClick={() => onOpen(document)}
    onPointerDown={event => startPress(event.clientX, event.clientY)}
    onPointerMove={event => cancelPress(event.clientX, event.clientY)}
    onPointerUp={() => window.clearTimeout(pressTimer.current)}
    onPointerCancel={() => window.clearTimeout(pressTimer.current)}
    onContextMenu={event => { event.preventDefault(); if (dragManaged) return; onLongPress?.(document, event.clientX, event.clientY) }}
    onDragStart={event => event.preventDefault()}><div className={`document-cover ${colorClass} ${showRealCover ? 'has-real-cover' : ''}`}>{showRealCover ? <><img className="real-document-cover" src={coverUrl} alt="" />{coursePdf && <div className="course-cover-title"><span>{courseMeta.chapter || '课件'}</span><strong>{courseMeta.title}</strong></div>}</> : <><div className="cover-topline"><span>{document.extension.toUpperCase()}</span></div><div className="cover-decoration">{icon}</div><div className="designed-cover-mark">{Array.from(document.name.trim().replace(/\.[^.]+$/, ''))[0] || document.extension.slice(0, 1).toUpperCase()}</div><div className="cover-title">{document.name.replace(/\.[^.]+$/, '').slice(0, 30)}</div><div className="cover-footer"><span>{document.course || '个人资料'}</span><span className="cover-rule" /></div></>}{document.progress > 0 && <div className="reading-progress"><i style={{ width: `${document.progress}%` }} /></div>}</div><div className="document-info"><b title={document.name}>{coursePdf ? courseMeta.title : document.name.replace(/\.[^.]+$/, '')}</b><span>{coursePdf ? `${courseMeta.chapter || '课件'} · ${document.course}` : document.course || formatDate(document.lastReadAt ?? document.importedAt)}</span></div></button>{onToggleStar && <button type="button" className={`document-star${document.starredAt ? ' is-starred' : ''}`} aria-label={document.starredAt ? `取消收藏${document.name}` : `收藏${document.name}`} aria-pressed={Boolean(document.starredAt)} title={document.starredAt ? '取消收藏' : '收藏'} onClick={event => { event.stopPropagation(); if (!document.starredAt) { setStarBurst(value => value + 1); playStarBurst() } onToggleStar(document) }}><span ref={starGlyph} className="star-glyph"><Star size={18} fill={document.starredAt ? 'currentColor' : 'none'} /></span>{starBurst > 0 && <span key={`spark-${starBurst}`} className="star-spark" aria-hidden="true"><Star size={6} fill="currentColor" strokeWidth={1.4} /></span>}</button>}{onLongPress && !selectMode && <button type="button" className="tile-more" aria-label={`${document.name} 更多操作`} title="更多" onClick={event => { event.stopPropagation(); const rect = event.currentTarget.getBoundingClientRect(); onLongPress(document, rect.left + rect.width / 2, rect.top + rect.height / 2) }}><MoreHorizontal size={18} /></button>}</div>
}
