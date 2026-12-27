/**
 * U资料前端产物固定写入当前工程的 dist，避免触碰其他工程的构建目录。
 */
import { spawnSync } from 'node:child_process'

// B100：先过发版门禁（更新说明齐全、发布状态不是手写常量）
const releaseCheck = spawnSync(process.execPath, ['scripts/check-release.mjs'], { stdio: 'inherit', env: process.env })
if (releaseCheck.error || releaseCheck.status !== 0) process.exit(releaseCheck.status || 1)
const result = spawnSync('npx', ['vite', 'build', '--outDir', 'dist', '--emptyOutDir'], {
  stdio: 'inherit',
  shell: true,
  env: process.env,
})
if (result.error || result.status !== 0) {
  console.error(`[build-web] vite build 失败：${result.error?.message || `exit ${result.status}`}`)
  process.exit(result.status || 1)
}
