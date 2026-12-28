import { FilePlus2, Folder, Upload } from 'lucide-react'

export function EmptyState({ title, action, label = '导入资料', icon = 'upload', hint }: { title: string; action: () => void; label?: string; icon?: 'upload' | 'note'; hint?: string }) {
  return <div className="empty-state"><span className="empty-icon"><Folder size={23} /></span><b>{title}</b>{hint && <p>{hint}</p>}<button type="button" className="button button-secondary" onClick={action}>{icon === 'upload' ? <Upload size={15} /> : <FilePlus2 size={15} />}{label}</button></div>
}
