# U资料 版本记录

版本号规则：`主.次.修订`；Android `versionCode = 主×1000 + 次×100 + 修订`（0.1.0 → 100，0.1.1 → 101，0.1.2 → 102）。

## 0.1.29 — 2026-12-31

### 课表
- 「华农教务」面板已登录时，在「刷新」下方新增「退出登录」：清掉本机保存的学号密码和登录态，回到空白登录表单，方便换号；已导入的课表条目不动。

### 版本
- 版本号 0.1.29，Android versionCode 129。

## 0.1.28 — 2026-12-31

### 更新
- 更新弹层重做成小U 那种一屏卡：左上「必须更新 / 新版本」标签 + 右上安装包大小、标题「发现新版本」、`v当前 → v新`、灰底圆点更新说明、一个主按钮（下载并安装 / 正在下载 47% / 继续安装）；原来说明文字、GitHub 最新行、footer、退出应用双按钮等全部删掉，非强更状态只留一个「稍后」。
- 启动时接上强更检查：Release 正文写了「最低支持版本」且当前版本低于它，直接弹不可关闭的「必须更新」（离线/请求失败不拦）。
- 新增 `update-panel` 相关样式全部走 theme.css token。

### 版本
- 版本号 0.1.28，Android versionCode 128。

## 0.1.27 — 2026-12-31

### 课表
- 「我」页头像恢复为原来的行为：点头像进「我的资料」页。
- 「我的资料」页新增一栏「账号」：点进去填学号密码，按钮是「登录」（登录过显示「刷新」），登录成功即把本学期课表导入。

### 版本
- 版本号 0.1.27，Android versionCode 127。

## 0.1.26 — 2026-12-31

### 课表
- 教务登录面板改成小U 那种：只有学号、密码和一个按钮，没登录写「登录」，登录过写「刷新」；说明文字和「编辑头像与资料」第二个按钮全部去掉（改资料仍点名字）。
- 课表页导入弹层里的入口同步精简为「华农教务 · 学号密码」。

### 版本
- 版本号 0.1.26，Android versionCode 126。

## 0.1.25 — 2026-12-31

### 课表
- 新增「华农教务自动导入」：在「我」页点头像（或课表页「导入课表」里的「学号密码导入」）填华农学号和教务密码，登录一次就把本学期课表直接写进课表；课表形态、原有 ICS / JSON / 表格 / 微信导入和其余页面一律未改。
- 账密只存本机，下次点开面板自动预填、一次点击即同步；校外需先连 aTrust，账号若要求短信验证按提示在「狮山有你」App 先登录一次。
- 新增 `src/lib/hzauCampus.ts`、`src/CampusAccountPanel.tsx`、`src/CampusAccount.css` 与 `src/lib/hzauCampus.test.ts`（16 项：RSA 加密格式与随机性、周次压缩、学期推断、合并落库）。

### 版本
- 版本号 0.1.25，Android versionCode 125。

## 0.1.24 — 2026-12-29

### 交互动效
- 新增返回动效：页面级返回、子页面/设置二级页/阅读器返回时旧页右滑退场、新页从左侧滑入；顶栏与底栏保持静止。
- 补齐点击反馈：按钮、图标按钮、底部导航、课表格按下收紧、松手回弹；支持系统「减少动态效果」自动关闭。
- 版本号 0.1.24，Android versionCode 124。

## 0.1.23 — 2026-12-29

### 录音
- 修复录音前检查弹窗主按钮在禁用/按压态显示为绿色的问题：补齐全局按压态和浅色强调底为微信读书蓝，其余界面与逻辑未改动。
- 版本号 0.1.23，Android versionCode 123。

## 0.1.22 — 2026-12-29

### 课表
- 手机端隐藏顶部「第 N 周」周数胶囊，保留日期、周次副标题和其它控件，其余页面与功能未改动。
- 版本号 0.1.22，Android versionCode 122（高于回滚包占用的 121，可直接覆盖安装并保留数据）。

## 0.1.19 — 2026-12-29

### 真题
- 真题列表新增「按热度排序」：点击顶部排序标签在「按拼音 A–Z 排序」与「按热度排序」之间切换；热度按华农各课程修课人数权重从多到少排（微积分第一档，依次为中国近现代史纲要、线性代数、概率论与数理统计、高等数学/大学数学、大学物理、毛概、习概、马原、军事理论、化学、经济学等，未知专业课沉底），同一门课的多份真题保持相邻和原顺序；热度模式隐藏字母分组头和右侧字母条。
- 新增 `src/lib/paperHeat.ts` 与 `src/lib/paperHeat.test.ts`（3 项测试）。

### 资料集与 Excel 预览
- 资料集支持从手机直接导入新资料：空资料集「导入资料」和「添加资料」弹层顶部「从手机导入新资料」直接拉起系统文件选择器，选完自动归入当前资料集；已在资料库的文件自动挂进当前资料集，避免重复入库。
- Excel `.xlsx/.xlsm/.xls` 改为原生解析预览：表头、列宽自适应、行号、合并单元格、多工作表切换、横向滚动、超 400 行×80 列截断提示，解析失败时 WPS 兜底；新增 `src/OfficeReader.excel.test.ts`（3 项测试）。

### 课表
- 课表改为横向自由滚动，可停在任意跨周位置不回弹；表头以左侧露出周次为准，程序切周平滑定位到目标周，表头按压有反馈。

### 版本
- 版本号 0.1.19，Android versionCode 119。

## 0.1.18 — 2026-12-28

### 真题浏览

- 真题列表顶部右侧与列表底部显示资料数量；筛选/搜索时显示当前命中数量与总数（如 `显示 12 / 共 78 份`）。
- 真题按课程名称拼音首字母 A–Z 分组（跳过 I/U/V，首字母 A 开头、Z 结尾），组内按课程拼音排序。
- 新增右侧固定字母索引条：点按或上下拖动跳到对应字母分组，拖动时屏幕中间显示当前字母气泡；无资料的字母置灰。
- 新增 `src/lib/pinyinIndex.ts` 与单元测试（4 项）；版本号 0.1.18，Android versionCode 118。

## 0.1.17 — 2026-12-28

### 资料

- 真题网盘索引新增 54 条（共 78 条）：来源 61 个百度网盘分享链接全部验证有效，7 个同名重复分享合并；按课程/年份/类型整理，覆盖微观经济学、宏观经济学、中国近现代史纲要、概率论与数理统计、微积分 A/B/B2/C、有机化学、无机及分析化学、毛概、马原、军事理论、线性代数、植物学、大学物理 A 等。
- 远端索引 `zlk-assets/index.json` 已同步更新为 1.1.40（78 条）；内置 `src/data/index.builtin.json` 同步更新。
- 版本号 0.1.17，Android versionCode 117。

## 0.1.16 — 2026-12-28

### 清理与修复

- 删除已下线功能的死代码：Agent `publish_cloud_post` 工具及调用（旧 `/api/posts` 已下线，调用会 404）；`CloudHubPage.tsx` 旧页面；`cloudClient.ts` 旧社区/评论/云盘/解锁/雨课堂/模型额度/云端声纹接口；`RadarPage.tsx`「云端声纹服务（2.0 云中转）」卡片。
- 云同步：`cloudAccount.ts` 的 `useCloudBase` 重命名为 `ensureCloudBase` 并拆分 `enableCloudAutoSync`（修复 ESLint 6 个 Hook 误报）；登录/注册成功后立即触发一次云同步；`cloudLogoutAll` 仅在服务端成功或 401 时清本地登录态，网络失败保留登录态并向用户报错。
- 后端安全加固：邮箱验证码改用 `crypto.getRandomValues` 生成；找回密码对未注册邮箱统一返回 ok 不再返回 `not_registered`；验证邮箱对未注册邮箱统一返回 `invalid_code` 并加 IP 限流；崩溃上报增加每 IP 每 10 分钟 20 次限流与 10 分钟全局最多推送 30 条到企业微信群；归档时间改用服务端时间防伪造；注销账号一并删除 `email_codes`。
- 版本号 0.1.16，Android versionCode 116。

## 0.1.15 — 2026-12-28

### 修复

- Android 主界面固定竖屏（Manifest screenOrientation=portrait，MainActivity 在创建与切回前台时都锁定 SCREEN_ORIENTATION_PORTRAIT），手机轻微倾斜不再自动旋转成横屏。
- 版本号 0.1.15，Android versionCode 115。
## 0.1.14 — 2026-12-28

### 商用化收尾（邮箱验证 / 轻量资料共享 / 每日备份）

- 邮箱验证码：`POST /api/auth/send-code`（purpose=`verify`/`reset`，6 位码 10 分钟有效、按邮箱/IP 限流，经 QQ 邮箱 SMTP SSL 发送），`POST /api/auth/verify-email` 标记 `users.email_verified`；`/api/auth/me` 返回 `emailVerified`。
- 邮箱找回密码：`POST /api/auth/reset-password` 支持 `{email, code, newPassword}`，保留恢复码重置并继续换发新恢复码；前端「云同步」面板新增邮箱验证区与忘记密码邮箱验证码输入。
- 轻量资料共享：`POST /api/uploads` 支持结构化文件（`fileName/mime/dataBase64/note`，单文件 ≤550KB）；`GET /api/uploads/public` 与 `GET /api/uploads/public/:id` 只返回审核通过资料；管理后台可下载待审核文件；设置页新增「资料共享（轻量上传）」面板，未登录可浏览公开资料，上传需登录，审核通过后才公开。
- 每日备份：Worker 新增 `scheduled`（cron `30 19 * * *` 即北京时间每日 03:30）把 D1 导出 JSON 备份到 GitHub 私有仓库 `yangzhisheng594-ux/Uziliao-backup` 的 `backups/uziliao-YYYY-MM-DD.json`；`POST /api/admin/backup` 与后台按钮支持手动备份。
- D1 迁移：`users` 新增 `email_verified` 列，新增 `email_codes` 表；隐私政策更新邮箱验证码、轻量上传与私有备份说明。
- 版本号 0.1.14，Android versionCode 114。

## 0.1.13 — 2026-12-28

### 商用化剩余项

- 云同步自动开启：登录云账号后，启动、切回前台、联网恢复、每 5 分钟自动同步；可手动同步、退出登录、退出所有设备、注销云账号。
- 账号恢复闭环：注册即生成 16 位恢复码（只显示一次），忘记密码可用恢复码重置并换发新恢复码；登录/注册/重置加入按 IP 频率限制。
- 隐私合规：隐私政策更新到 2026-12-28（可选云账号、自动同步、崩溃上报与第三方 Cloudflare）；诊断日志页新增「崩溃日志自动上报」开关；后端支持注销账号并删除云端数据。
- 运维能力：`/admin` 管理员后台（待审核上传通过/驳回、最近崩溃、D1 JSON 导出）、`/api/admin/crashes`、`/api/admin/export`；崩溃群机器人报警 10 分钟去重；D1 新增 `auth_rate`、`recovery_codes` 表。
- 正式签名：Android release 构建配置正式签名（密钥放仓库外 `D:\uziliao-keys`，环境变量注入），包名 `com.udata.study`，versionName 0.1.13，versionCode 113。
- 旧云端中心入口改为迁移提示并跳到「设置 → 云同步」，避免旧社区路由在免费后端报错。

## 0.1.12 — 2026-12-28

### 免费云端（可选登录 + 真云同步 + 崩溃报警）

- 新增免费云后端 `cloudflare/`（Cloudflare Workers + D1），已部署到 `https://api.aijiayouzhan.com`：邮箱 + 密码注册/登录（PBKDF2 加盐存储，不收验证码）、账号级增量云同步（待办/考试/记账/截止日/笔记）、崩溃上报、上传内容先审后发接口。
- 设置页新增「云同步（可选登录）」：不登录也能用全部本地功能，只有主动登录后才显示「立即同步 / 退出登录」；启动不弹登录框。
- 前端 JS 报错、未处理 Promise、ErrorBoundary 和原生异常退出会自动上报到免费后端，再由服务端转发企业微信群机器人；本地诊断日志与复制功能保留。
- 同步客户端改用服务端游标推进（推送返回的 `serverTime` 也参与推进），避免首次推送后重复拉取自己的数据。

## 0.1.11 — 2026-12-28

### 工程减负

- `App.tsx` 从 2786 行降到 1268 行，只保留应用壳、导航与状态编排；页面按领域拆到 `src/features/`：
  - `features/library/`：`HomePage`、`DocumentsShelf`、`DocumentCollection`、`DocumentTile`、`TrashPage`、`LocalDocsDialog`、`ImportPage`、`EmptyState`、`PageHeading`、`useDocumentSelection`、`DocumentSelectionBar`、`useGridReorder`、`libraryUtils`。
  - `features/courses/CoursesPage.tsx`（含雨课堂导入与课表占位）、`features/notes/NotesPage.tsx`、`features/reader/Reader.tsx`。
- 公共提示 `showComingSoon` 提到 `src/lib/comingSoon.ts`；封面任务队列/格式化工具收进 `features/library/libraryUtils.ts`。
- 删除从未被引用的旧答题组件 `QuizRunner.tsx` 及其 smoke test；交互契约测试改为按拆分后的文件校验。

## 0.1.10 — 2026-12-28

### 构建优化

- 安装包瘦身：`Cargo.toml` 新增 `[profile.dev]`（`debug = 0`、`strip = "symbols"`、`opt-level = "s"`），Gradle debug 构建关闭 `isJniDebuggable` 并移除 `keepDebugSymbols`，去掉 `libapp_lib.so` 里上百 MB 的调试信息与符号；包名 `com.udata.study.debug` 和签名不变，可直接覆盖安装。

## 0.1.9 — 2026-12-28

### Bug 修复

- 新增顶层返回栈（`src/lib/backLayer.ts` + `useBackLayer`，含单测）：`window.libraryBack` 在派发 `library-back` 前先按打开顺序倒序消费全屏弹层，解决嵌套弹层被父页面抢先消费的问题。
- 接入返回栈：全局确认框 `ConfirmSheet`（返回=取消）、`UpdatePanel`、`PkgGate`、`PaperImport`、网盘来源页 `SourceSheet`、`ImportCenter`（先退微信/QQ 帮助再关导入）、小组件工坊 `CustomWidgetsSection`、阅读器 `confirmTrash`/`inspectorOpen`。
- 修 `PaperLibrary`：资料页筛选抽屉与导入弹层未拦返回（直接退出列表页）；`PaperLibrary` 返回处理新增 `defaultPrevented` 判断。
- 修资料库/书架/首页列表多选（`useDocumentSelection` 与 `DocumentsShelf.selectMode`）：按返回先退出多选，不直接离开当前页。

## 0.1.8 — 2026-12-28

### Bug 修复

- 录音页安卓返回键分层退回（`recorderGuard.recorderBackAction`）：录音中 → 收起小条；检查清单 → 关清单；AI 课堂整理 → 关 AI 面板（以前没拦 `library-back`，手势返回直接一路退回课表首页）；多选 → 退多选；录音详情 → 收起详情；都没有才交给 App 退上一页。
- 录音前检查清单确认状态持久化（`ziliaoku-record-ready-acked-v1`）：在清单点过一次「开始录音」后重启 App 不再重复弹四项；仅麦克风被拒 / 语音模型缺失 / 下载中这类硬阻塞仍每次拦截（`shouldShowReadyChecklist` + 属性测试）。

## 0.1.7 — 2026-12-28

### 新功能

- **多设备同步（局域网，无需云服务器）**：桌面端 U资料 启动即内置同步 HTTP 服务（`src-tauri/src/lan_sync.rs`，端口 39745 起，占用则顺延 39746–39754；数据存 `app_local_data_dir/lan-sync/store.json`，tmp+rename 原子写）；接口 `/api/health`、`/api/sync/pair`（6 位一次性配对码，5 分钟有效，换设备 Bearer token）、`/api/sync/push`（LWW 按 clientStamp 裁决，钳制超前时钟到 now+60s，返回 acceptedIds/rejectedIds 供客户端对账）、`/api/sync/pull`（(updatedAt, seq) 复合游标分页）；全响应带 CORS 头。
- 设置页新增「多设备同步（局域网）」面板（`src/components/DeviceSyncPanel.tsx` + `src/lib/lanSync.ts`）：电脑端显示局域网地址、生成配对码、绑定本机并同步；手机端填电脑地址 + 配对码配对并同步，可随时立即同步或解除配对。同步算法复用现有 `cloudSyncRunner.runCloudSyncNow` 及 `cloudClient`。

### Bug 修复

- 云同步评审 #3：远端普通更新到达时若本地自上次对齐后有未同步修改（或本地已删除），保留本地并随后推送，不再被远端静默覆盖；新增 2 条用例覆盖本地脏与本地删除。
- 云同步评审 #4：删除墓碑时间戳按 `max(prev+1, nowMs)` 单调化，设备时钟落后也不会被服务端 LWW 拒绝导致条目复活；新增用例。
- 云同步评审 #7：账本 `LedgerEntry` 增加可选 `updatedAt` 并在 sanitize 中保留，写回时透传不再强转；笔记写回判断补上 anchor 比较；`writeSyncMeta` 失败写入 `report.metaSaveFailed` 并在云端中心/面板提示。
- 云同步评审 #11：`zlk.cloud.sync-meta.v1` 移出 `BACKUP_LOCAL_KEYS`，备份包不再携带设备本地同步游标/哈希/墓碑。

### 安全加固（评审 P0）

- 资料包下载校验 SHA-256；清场残留引擎先核对 PID 映像名；录音中关窗先确认并落草稿；AI 工具调用中止/循环守卫时补全未执行工具消息。

## 0.1.6 — 2026-12-28

### 改进

- 录音页「开始录音」按钮由固定红色（#e5484d）改为跟随主题强调色 `--wr-accent`（微信读书蓝 #2e7be9），悬停不再变红，与蓝白主题一致；录音页白底不变。

## 0.1.5 — 2026-12-28

### 改进

- 课表翻周支持多指按住定住：一根手指拖动切周时，第二根手指按下只冻结当前位移，不再把起点和位移清零导致页面弹走；第二根手指抬起后从冻结位置接着滑；主手指抬起时把跟手权交给剩下的手指并保留已拖位移；所有手指都抬起才按原阈值结算切周/回弹。
- 抽出纯状态机 `src/lib/timetableSwipe.ts`，新增属性测试 `timetableSwipe.property.test.ts`（冻结不动、抬起后续滑位移连续、换手不跳、全抬才结算）。

## 0.1.4 — 2026-12-28

### 改进

- 课表左上角（节次列头那块空白格）显示当前周次「第 N 周」，竖排三行，随左右滑周实时变化；滑动时隔壁周预览面板显示的是对应那一周的周数。

## 0.1.3 — 2026-12-28

### Bug 修复

- 语音模型缺失时点「开始录音」不再静默走纯音频录音：每次点击都弹检查清单，清单主按钮变成「下载语音模型」（约 121MB），模型下完前不允许开始录音；从自动开始等入口也会被同一守卫拦住。
- 安卓离线语音模型下载支持断点续传：`LocalAsr.downloadModel` 用 HTTP Range 从 `asr-model.zip.part` 已有字节继续下载（上次中断在 87MB，重试只需补剩余约 39MB）；失败保留 `.part`，不再每次从 0 开始；`HTTP 416` 或解压失败才丢弃重下；读取超时放宽到 60 秒。
- 属性测试更新：`readyStartBlocked` 在模型缺失时也必须为 true；`RecordReady` 新增「模型缺失主按钮是下载语音模型」回归用例。

## 0.1.2 — 2026-12-28

### Bug 修复

- 点「开始录音」闪一下又退回录音页（顶部报「麦克风未允许」）：安卓清单补上 WebView 录音必需的 `MODIFY_AUDIO_SETTINGS` 权限；Chromium 缺这条会报 “Requires MODIFY_AUDIO_SETTINGS and RECORD_AUDIO. No audio device will be available for recording”，导致 `getUserMedia` 立即失败。
- 纯音频兜底路径改为先拿到麦克风并启动 MediaRecorder 再切到录音中界面；启动失败不再先闪一下录音界面。
- 新增回归测试 `src/lib/androidAudioPermission.test.ts`，锁住清单里的录音权限声明。

## 0.1.1 — 2026-12-28

录音与验收回归修复版。

### Bug 修复

- 录音秒停/失败仍写入一条 00:00 空白录音：新增录音落库守卫（`src/lib/recorderGuard.ts` `hasRecordableContent`），没有音频字节、没有 pcm 文件、没有任何非空文字时不落库，清掉本次草稿并提示「这次没录到声音或文字，没有保存」。桌面 250ms 内结束、安卓 30 秒封包超时、零分片三条路径共用同一守卫。
- 录音前检查清单（`RecordReady` / `Recorder`）：
  - 首次点开始录音一律弹出清单，四项（麦克风、锁屏继续录、录音状态通知、语音转文字）全部列出，不再因「麦克风已允许+模型已就绪」直接跳过。
  - 权限状态 `unknown` 不再被过滤，按「待确认」显示并保留申请按钮，不会出现「开始录音前，先过这 0 项」。
  - 无原生桥时直接提示「手机版录音需要在安卓 App 内打开」，不再弹空清单。
  - 麦克风被永久拒绝时清单提供「去系统设置」，权限报错路径改为「设置 → 应用 → U资料 → 权限 → 麦克风」。
- 模型下载（`startModelDownload`）：整个流程 try/catch，任何异常转 `phase: 'error'` 并给出可读原因，开始按钮不会永久卡在「正在下载中」；点「下载模型」不再关闭清单，进度/失败原因/「重试」在清单行内常驻显示。
- 返回链路：资料库/真题分区切换改为压栈（`setPage`），从资料库、真题返回回到上一分区；资料集与选集弹层按返回先关弹层→退回全部资料→再离开。
- 真题做题页新增「收藏」按钮：只切换当前题的 `reviews.favorite`，不跳转整屏收藏页、不触发左右滑题；删除 `QuizPage` 中不可达的 `QuizRunner` 分支及连带死代码。
- 移动端底部导航第二项文案由「书架」改为「资料」；「我的 → 设置 → 隐私政策/最近删除」返回后回到设置页。
- 课表周数输入框改本地草稿：允许清空重输，输入合法数字立即跳周，不再清空回填第 1 周。
- 录音页固定白底、红色开始录音按钮（`src/UData.css`，覆盖纸感/夜间主题）。
- 名称统一为「U资料」：源码中旧名称全部替换（含提示词、权限报错、隐私政策、无障碍服务名、备份/导出文件名）；仓库地址统一到 `https://github.com/yangzhisheng594-ux/Uziliao`（消息分享、更新检查、关于页、隐私政策、下载二维码脚本、package.json）。

### 测试

- 新增属性测试 `src/lib/recorderGuard.property.test.ts`（8 组）：空内容绝不落库、任一有效内容即落库、清单只隐藏 `none`、开始按钮仅在 mic 永久拒绝/模型下载中禁用、模型下载任意异常都落 error 且文案非空。
- 全量单测 95 文件 749 用例通过；`npx tsc -b`、`npm run build` 通过。

### 已知限制 / 待真机确认

- 安卓返回键链路、录音全流程不卡死、权限四态、模型下载不冻结、课表滑动手感、布局遮挡、KeyStore/keyring、分享面板、PkgGate 语音包下载仍需真机逐项验证。
- 内录两步授权 45 秒等待仍无可视倒计时/取消按钮。
- 新仓库尚无 Release，分享/更新链接暂指仓库主页，发版后切 `releases/latest`。

## 0.1.0 — 2026-12-27

- 建立 U资料独立工程（`com.udata.study`），使用新应用标识和本地数据库，不导入旧项目用户数据。
- AI 不再预置共享 API Key，用户自行配置服务地址和密钥。
- 移除旧项目的崩溃上报凭据和自动上报逻辑。