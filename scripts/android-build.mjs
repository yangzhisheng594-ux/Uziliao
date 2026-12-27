import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

// Android 的 Windows 链接器不能稳定处理中文 target 目录，默认放到 ASCII 临时目录。
process.env.CARGO_TARGET_DIR ||= path.join(os.tmpdir(), 'udata-student-cargo-target')

const tauriCli = fileURLToPath(new URL('../node_modules/@tauri-apps/cli/tauri.js', import.meta.url))
const result = spawnSync(process.execPath, [tauriCli, 'android', 'build', ...process.argv.slice(2)], {
  cwd: fileURLToPath(new URL('..', import.meta.url)),
  env: process.env,
  stdio: 'inherit',
})

if (result.error) throw result.error
process.exit(result.status ?? 1)
