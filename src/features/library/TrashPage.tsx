import { ChevronLeft, RotateCcw, Trash2 } from 'lucide-react'
import type { DocumentRecord } from '../../lib/storage'
import { PageHeading } from './PageHeading'
import { formatDate, formatSize } from './libraryUtils'

export function TrashPage({ documents, onRestore, onPurge, onBack }: { documents: DocumentRecord[]; onRestore: (document: DocumentRecord) => void; onPurge: (document: DocumentRecord) => void; onBack: () => void }) {
  return <section className="trash-page">
    <button type="button" className="back-link" onClick={onBack}><ChevronLeft size={17} />返回</button>
    <PageHeading title="最近删除" subtitle={documents.length ? `${documents.length} 份资料` : undefined} />
    {documents.length ? <div className="trash-list">{documents.map(document => <div className="trash-row" key={document.id}>
      <span className="file-type-icon">{document.extension.toUpperCase().slice(0, 4)}</span>
      <span className="trash-info"><b>{document.name}</b><small>{formatSize(document.size)} · 删除于 {formatDate(document.deletedAt)}</small></span>
      <button type="button" className="button button-secondary" onClick={() => onRestore(document)}><RotateCcw size={15} />恢复</button>
      <button type="button" className="button button-danger" onClick={() => onPurge(document)}><Trash2 size={15} />彻底删除</button>
    </div>)}</div> : <div className="empty-state"><span className="empty-icon"><Trash2 size={23} /></span><b>最近删除是空的</b><button type="button" className="button button-secondary" onClick={onBack}><ChevronLeft size={15} />返回</button></div>}
  </section>
}
