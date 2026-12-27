# U资料

面向华农学生的课程学习应用。课表是入口，课程页承载录音、文字稿、笔记和资料。

## 工程

- Tauri 2、React、TypeScript、Rust
- Windows 与 Android 先行验证，iOS/iPadOS 保留应用内字幕显示
- AI 不预置共享 API Key。用户自行填写服务地址和 Key
- 新安装使用独立应用标识和本地数据库，不导入资料哭的用户数据

## 本地开发

```powershell
npm ci
npm run build
npm run test:unit
npm run tauri dev
```

Android 工程位于 `src-tauri/gen/android`。生成安装包前应先通过 Android 真机录音、断网转写和系统悬浮字幕验收。
