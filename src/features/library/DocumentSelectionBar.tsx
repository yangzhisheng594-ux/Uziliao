import { createPortal } from 'react-dom'
import { Trash2 } from 'lucide-react'
import type { DocumentRecord } from '../../lib/storage'
import type { useDocumentSelection } from './useDocumentSelection'

export function DocumentSelectionBar({ visible, selection }: { visible: DocumentRecord[]; selection: ReturnType<typeof useDocumentSelection> }) {
  return createPortal(<div className="select-action-bar">
    <button type="button" className="text-button" onClick={() => selection.setPicked(selection.picked.length === visible.length ? [] : visible.map(document => document.id))}>{selection.picked.length === visible.length ? '取消全选' : '全选'}</button>
    <span>已选 {selection.picked.length} 份</span>
    <button type="button" className="button button-secondary" onClick={selection.exitSelect}>退出</button>
    <button type="button" className="button button-danger" disabled={!selection.picked.length || selection.batchBusy} onClick={() => void selection.runBatchTrash(visible.filter(document => selection.picked.includes(document.id)))}><Trash2 size={15} />{selection.batchBusy ? '处理中…' : '删除'}</button>
  </div>, document.body)
}
