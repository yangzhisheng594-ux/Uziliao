/**
 * 关窗前收尾钩子：Rust 在用户点主窗口关闭时先 prevent_close 并发 `app-close-requested`，
 * App 收到后先问这里「有没有正在进行、丢了会心疼的事」，有就先落盘，再让用户确认。
 * 现在只有录音器注册：录音中关窗先落一次草稿（下次打开自动找回）并弹确认。
 */
export type ExitGuard = {
  /** 现在关窗会不会丢东西（比如录音进行中） */
  active: () => boolean
  /** 退出前要做的落盘；自己吞掉异常，不能拦住退出 */
  flush: () => Promise<void>
}

const guards = new Set<ExitGuard>()

export function registerExitGuard(guard: ExitGuard): () => void {
  guards.add(guard)
  return () => { guards.delete(guard) }
}

export function exitGuardActive(): boolean {
  for (const guard of guards) {
    try { if (guard.active()) return true } catch { /* 单个钩子坏了不拖累关窗 */ }
  }
  return false
}

export async function runExitGuards(): Promise<void> {
  await Promise.allSettled([...guards].map(guard => guard.flush()))
}