import type { DocumentRecord } from '../../lib/storage'
import type { ViewMode } from './libraryUtils'
import { DocumentSelectionBar } from './DocumentSelectionBar'
import { DocumentTile } from './DocumentTile'
import { EmptyState } from './EmptyState'
import { useDocumentSelection } from './useDocumentSelection'

export function DocumentCollection({ documents, mode, onMode, onOpen, onToggleStar, onLongPress, emptyTitle, emptyHint, emptyAction, onBatchTrash, selectRequest, onSelectRequestDone }: { documents: DocumentRecord[]; mode: ViewMode; onMode: (mode: ViewMode) => void; onOpen: (document: DocumentRecord) => void; onToggleStar: (document: DocumentRecord) => void; onLongPress: (document: DocumentRecord, x: number, y: number) => void; emptyTitle: string; emptyHint?: string; emptyAction: () => void; onBatchTrash: (documents: DocumentRecord[]) => Promise<void>; selectRequest?: string | null; onSelectRequestDone?: () => void }) {
  const selection = useDocumentSelection({ onBatchTrash, selectRequest, onSelectRequestDone })
  return <div className={`document-collection${selection.selectMode ? ' is-selecting' : ''}`}>
    <div className="collection-toolbar"><span>{documents.length ? `${documents.length} 份资料` : '资料列表'}</span><div className="view-switch" role="group" aria-label="排列与选择"><button type="button" className={mode === 'cover' ? 'active' : ''} onClick={() => onMode('cover')}>封面</button><button type="button" className={mode === 'grid' ? 'active' : ''} onClick={() => onMode('grid')}>网格</button><button type="button" className={mode === 'list' ? 'active' : ''} onClick={() => onMode('list')}>列表</button><button type="button" onClick={() => selection.setSelectMode(true)}>选择</button></div></div>
    {selection.selectMode && <DocumentSelectionBar visible={documents} selection={selection} />}
    {documents.length ? <div className={`document-grid mode-${mode}`}>{documents.map((document, index) => <DocumentTile key={document.id} document={document} index={index} onOpen={selection.selectMode ? selection.togglePick : onOpen} onToggleStar={onToggleStar} onLongPress={selection.selectMode ? undefined : onLongPress} selectMode={selection.selectMode} selected={selection.picked.includes(document.id)} dragManaged={selection.selectMode} />)}</div> : <EmptyState title={emptyTitle} hint={emptyHint} action={emptyAction} />}
  </div>
}
