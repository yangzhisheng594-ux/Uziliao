import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// MiSans：小米发布、免费商用，字面圆润。必须本地内嵌，
// 否则 Windows 上会一路回退到微软雅黑，界面质感全丢。
import 'misans/lib/Normal/MiSans-Regular.min.css'
import 'misans/lib/Normal/MiSans-Medium.min.css'
import 'misans/lib/Normal/MiSans-Semibold.min.css'
import './theme.css'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './ErrorBoundary'
import { SubtitleOverlay } from './SubtitleOverlay.tsx'
// 手机端专用层：必须最后加载，前面十几个历史样式文件一律不动
import './Mobile.css'
// 1.0.59 覆盖层：列数密度、顶部留白、三段切换，必须压在 Mobile.css 之后
import './Zlk1059.css'
// 资料库总目录 / 资料集：压在历史覆盖层之后，避免被旧的资料库网格规则压回文件夹感
import './Collections.css'
import './ReaderCompact.css'
import './CoverPolish.css'
// 1.0.97 审计收口：必须最后加载，覆盖上面的历史样式
import './Audit11.css'
// 主题层：必须在所有历史样式之后，用旧 token 重映射覆盖全 App
import './themes.css'
import './UData.css'
// 交互动效层：点击反馈 + 返回转场，必须在所有样式之后
import './AppMotion.css'
import { applyStoredTheme } from './lib/theme'
import { applyStoredGeekAppearance } from './lib/geek/customization'
import { clearWebCache, nativeBuildInfo } from './lib/buildInfo'
import { readText, writeText } from './lib/safeStorage'
import { installDiagnostics } from './lib/diagnostics'
import { currentWindowLabel } from './lib/subtitleBridge'

// 安卓原生把系统栏高度（dp）通过这个钩子传进来；浏览器里没有桥时用 theme.css 的兜底值。
window.__safeInsets = (top: number, bottom: number) => {
  const root = document.documentElement
  if (top > 0) root.style.setProperty('--safe-top', `${top}px`)
  if (bottom > 0) root.style.setProperty('--safe-bottom', `${bottom}px`)
}

// 键盘弹出时把被遮住的高度告诉 CSS：底部弹窗和悬浮提示据此上移，输入框不被盖。
// 安卓 WebView 不给 env(keyboard)，只能用 visualViewport 自己量。
const syncKeyboardInset = () => {
  const viewport = window.visualViewport
  if (!viewport) return
  const covered = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
  document.documentElement.style.setProperty('--kb-inset', `${Math.round(covered)}px`)
}
// UX-0040/0043：键盘遮挡重算合并到下一帧，滚动监听用 passive，避免滚动掉帧
let keyboardFrame = 0
const scheduleKeyboardInset = () => {
  if (keyboardFrame) return
  keyboardFrame = requestAnimationFrame(() => { keyboardFrame = 0; syncKeyboardInset() })
}
window.visualViewport?.addEventListener('resize', scheduleKeyboardInset, { passive: true })
window.visualViewport?.addEventListener('scroll', scheduleKeyboardInset, { passive: true })
syncKeyboardInset()

// 悬浮字幕是同一份前端资源的第二个窗口。它不是「又一个主界面」：
// 不初始化数据库、不加载整套 App，只画一条字幕，省显存也省启动时间。
const windowLabel = currentWindowLabel()
const overlayOnly = windowLabel === 'subtitle'

// 覆盖安装后的自检：安装包已经是新版，但界面还停在旧版本 = WebView 缓存了旧 index.html。
// 只自动清一次（带 localStorage 标记），清完重载即恢复；仍不一致就由「我」页的诊断行暴露。
const installed = nativeBuildInfo()
if (!overlayOnly && installed && installed.versionName && installed.versionName !== __APP_VERSION__) {
  const key = `zlk-cache-reset-${installed.versionName}-${__APP_VERSION__}`
  if (!readText(key)) {
    writeText(key, '1')
    clearWebCache()
  }
}

// 诊断记录要在任何业务代码之前装好，否则启动阶段的白屏抓不到。
if (!overlayOnly) installDiagnostics()
// 崩溃报警只在主窗口装：悬浮字幕/悬浮球窗口不重复上报

// 先套主题再渲染，避免夜间模式启动时闪白
applyStoredTheme()
// 极客外观（主题色/字号/圆角/背景图/自定义 CSS）紧跟着套，避免闪一下默认样式
if (!overlayOnly) applyStoredGeekAppearance()

const rootElement = document.getElementById('root'); if (!rootElement) throw new Error('找不到根节点'); createRoot(rootElement).render(
  <StrictMode>
    {overlayOnly ? <SubtitleOverlay /> : <ErrorBoundary label="U资料"><App /></ErrorBoundary>}
  </StrictMode>,
)

// React 真正把节点挂进 #root 之后再撤启动兜底布；只等一帧会在低端机上闪白
const dropBootFallback = () => {
  const root = document.getElementById('root')
  if (root && root.childElementCount > 0) {
    document.getElementById('boot-fallback')?.remove()
    return
  }
  window.setTimeout(dropBootFallback, 60)
}
dropBootFallback()
