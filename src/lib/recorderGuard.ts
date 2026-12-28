/**
 * 录音落库守卫与录音前检查清单的纯逻辑：Recorder / RecordReady 共用，由属性测试固定不变量。
 */

export type ReadyItemLike = 'ok' | 'denied' | 'off' | 'missing' | 'unknown' | 'none'

export type ReadyStatusLike = {
  mic: ReadyItemLike
  battery: ReadyItemLike
  notify: ReadyItemLike
  model: ReadyItemLike
}

export const READY_KEYS = ['mic', 'battery', 'notify', 'model'] as const

/**
 * 这次录音是否值得落库。
 * 必须至少满足一个：MediaRecorder 分片字节 > 0、原生 pcm 路径非空、有一行非空文字。
 * 三者都为空（权限被拒、起录失败、0 分片、秒停）绝不落库，避免列表里出现 00:00 空白录音。
 */
export function hasRecordableContent(input: {
  blobSize?: number | null
  pcmPath?: string | null
  lines?: ReadonlyArray<{ text?: string | null }> | null
}): boolean {
  const size = input.blobSize
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) return true
  const pcm = input.pcmPath
  if (typeof pcm === 'string' && pcm.trim().length > 0) return true
  for (const line of input.lines ?? []) {
    if (line && typeof line.text === 'string' && line.text.trim().length > 0) return true
  }
  return false
}

/**
 * 清单里可见的项：只隐藏平台不适用（none）；unknown 也要列出来（按「待确认」显示并给申请按钮），
 * 不能过滤成「先过 0 项」。
 */
export function visibleReadyKeys(status: ReadyStatusLike): Array<keyof ReadyStatusLike> {
  return READY_KEYS.filter(key => status[key] !== 'none')
}

/**
 * 「开始录音」按钮是否禁用 / 是否还不该开录。
 * 以下情况不允许直接开录：麦克风被系统永久拒绝（denied）、模型下载中、离线语音模型缺失（missing）。
 * 模型缺失时用户口径是「先去下载模型」，不能静默退化成只录音频；电池优化、通知只是提醒项，不拦开录。
 */
export function readyStartBlocked(status: ReadyStatusLike, downloadingModel: boolean): boolean {
  return downloadingModel || status.mic === 'denied' || status.model === 'missing'
}

export type RecorderBackState = { recording: boolean; active: boolean; readyOpen: boolean; aiOpen: boolean; selectMode: boolean; openId: string }
export type RecorderBackAction = 'ignore' | 'minimize' | 'hint-recording' | 'close-ready' | 'close-ai' | 'exit-select' | 'close-detail' | 'pass'

/**
 * 录音页里安卓返回键怎么退（分层，最上层先退）：
 * 不在录音页且没在录 → 不管；录音中（在录音页）→ 收起成小条；
 * 否则按叠放顺序：检查清单 → AI 课堂整理 → 多选 → 录音详情 → 交给 App 退上一页。
 */
export function recorderBackAction(state: RecorderBackState): RecorderBackAction {
  if (state.recording) {
    if (!state.active) return 'ignore'
    return 'minimize'
  }
  if (!state.active) return 'ignore'
  if (state.readyOpen) return 'close-ready'
  if (state.aiOpen) return 'close-ai'
  if (state.selectMode) return 'exit-select'
  if (state.openId) return 'close-detail'
  return 'pass'
}

/**
 * 点「开始录音」时要不要把检查清单摆出来：
 * - 模型缺失/下载中、麦克风被拒：每次都拦，跟确认过没有无关；
 * - 用户点过清单里的「开始录音」= 确认过一次（持久化，重启 App 也算）：之后电池优化、通知这类
 *   非阻塞提醒不再每次启动都弹；
 * - 首次：只要清单里有可见项就展示一次。
 */
export function shouldShowReadyChecklist(input: {
  status: ReadyStatusLike
  downloadingModel: boolean
  acked: boolean
}): boolean {
  if (readyStartBlocked(input.status, input.downloadingModel)) return true
  if (input.acked) return false
  return visibleReadyKeys(input.status).length > 0
}

/**
 * 模型下载启动失败时统一转成 error 态。
 * 任何异常（reject/字符串/空消息）都不能把状态留在 downloading，否则开始录音按钮会永久卡在「正在下载中」。
 */
export function modelDownloadError(cause: unknown): { phase: 'error'; percent: 0; message: string } {
  let raw = ''
  if (cause instanceof Error) raw = cause.message
  else if (typeof cause === 'string') raw = cause
  const message = raw.trim() || '模型下载启动失败'
  return { phase: 'error', percent: 0, message }
}