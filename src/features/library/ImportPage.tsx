import { ChevronLeft, ChevronRight, FolderOpen, Upload } from 'lucide-react'
import { PageHeading } from './PageHeading'

export function ImportPage({ busy, onBack, onLocalImport, onScanDevice, canScanDevice }: { busy: boolean; onBack: () => void; onLocalImport: () => void; onScanDevice: () => void; canScanDevice: boolean }) {
  return <section className="import-page"><button type="button" className="back-link" onClick={onBack}><ChevronLeft size={17} />返回书架</button><PageHeading title="导入资料" /><div className="import-options">
    {canScanDevice && <button type="button" className="import-option" onClick={onScanDevice} disabled={busy}><span className="import-option-icon blue"><FolderOpen size={22} /></span><span><b>手机里的文档</b></span><ChevronRight size={19} /></button>}
    <button type="button" className="import-option" onClick={onLocalImport} disabled={busy}><span className="import-option-icon blue"><Upload size={22} /></span><span><b>从设备选择</b>{busy && <small>正在导入…</small>}</span><ChevronRight size={19} /></button>
  </div></section>
}
