import { useEffect, useState } from 'react'
import type { DocumentRecord } from '../../lib/storage'
import { askConfirm } from '../../lib/uiConfirm'

export function useDocumentSelection({ onBatchTrash, selectRequest, onSelectRequestDone }: {
  onBatchTrash: (documents: DocumentRecord[]) => Promise<void>
  selectRequest?: string | null
  onSelectRequestDone?: () => void
}) {
  const [selectMode, setSelectMode] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [batchBusy, setBatchBusy] = useState(false)
  // 长按菜单里的「多选」只把目标 id 交给当前页，不再跨页跳转
  useEffect(() => {
    if (!selectRequest) return
    setSelectMode(true)
    setPicked([selectRequest])
    onSelectRequestDone?.()
  }, [selectRequest, onSelectRequestDone])
  // 多选时按返回先退出多选，不直接离开当前页
  useEffect(() => {
    if (!selectMode) return
    const onBack = (event: Event) => { event.preventDefault(); setSelectMode(false); setPicked([]) }
    window.addEventListener('library-back', onBack)
    return () => window.removeEventListener('library-back', onBack)
  }, [selectMode])
  const exitSelect = () => { setSelectMode(false); setPicked([]) }
  const togglePick = (document: DocumentRecord) => setPicked(previous => previous.includes(document.id) ? previous.filter(id => id !== document.id) : [...previous, document.id])
  const runBatchTrash = async (targets: DocumentRecord[]) => {
    if (!targets.length || batchBusy) return
    if (!(await askConfirm('移入最近删除', `选中的 ${targets.length} 份资料会移入最近删除，可以在那里恢复。`))) return
    setBatchBusy(true)
    try { await onBatchTrash(targets); exitSelect() } finally { setBatchBusy(false) }
  }
  return { selectMode, setSelectMode, picked, setPicked, batchBusy, exitSelect, togglePick, runBatchTrash }
}
