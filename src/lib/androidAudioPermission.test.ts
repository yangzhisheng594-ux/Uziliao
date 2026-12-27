import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

/**
 * WebView 兜底录音（MediaRecorder）走 Chromium 音频采集：Android 侧必须同时声明
 * RECORD_AUDIO 和 MODIFY_AUDIO_SETTINGS，否则 Chromium 直接报
 * “Requires MODIFY_AUDIO_SETTINGS and RECORD_AUDIO. No audio device will be available for recording”，
 * 点开始录音后 getUserMedia 立刻失败，界面闪一下又退回录音页。
 */
const manifest = readFileSync('src-tauri/gen/android/app/src/main/AndroidManifest.xml', 'utf8')

describe('Android 录音权限清单', () => {
  it('声明 RECORD_AUDIO', () => {
    expect(manifest).toContain('android.permission.RECORD_AUDIO')
  })

  it('声明 MODIFY_AUDIO_SETTINGS（WebView 音频采集必需）', () => {
    expect(manifest).toMatch(/uses-permission[^>]*android:name="android\.permission\.MODIFY_AUDIO_SETTINGS"/)
  })
})