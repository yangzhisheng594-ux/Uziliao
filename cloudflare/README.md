# U资料 免费云后端（Cloudflare Workers + D1）

部署地址：`https://api.aijiayouzhan.com`

## 能力

- 邮箱 + 密码注册/登录（PBKDF2 加盐，登录态 180 天；登录完全可选）
- 邮箱验证码与找回密码：`POST /api/auth/send-code`（purpose=`verify`/`reset`，6 位码 10 分钟有效，经 QQ 邮箱 SMTP 465 SSL 发送，按邮箱和 IP 限流）、`POST /api/auth/verify-email`、`POST /api/auth/reset-password`（支持 `{email, code, newPassword}` 或恢复码）
- 账号恢复与安全：注册/重置密码发放 16 位一次性恢复码；`POST /api/auth/reset-password`；`POST /api/auth/logout-all`；`DELETE /api/account` 注销并删除云端数据；登录/注册/重置按 IP 限流（表 `auth_rate`）
- 账号级云同步：`todos` / `exams` / `ledger` / `custom_deadlines` / `notes`
- 崩溃上报：写入 D1 `crashes`，同一错误 10 分钟内去重；首次写入同时转发企业微信群机器人
- 轻量资料共享：`POST /api/uploads` 支持 550KB 内文件（base64）→ 管理员审核 `approve` 后通过 `GET /api/uploads/public` 与 `GET /api/uploads/public/:id` 公开展示/下载；`GET /api/uploads/mine` 查看自己的上传状态
- 每日备份：Cron `30 19 * * *`（北京时间 03:30）触发 `scheduled`，把 D1 JSON 备份到 GitHub 私有仓库 `yangzhisheng594-ux/Uziliao-backup` 的 `backups/uziliao-YYYY-MM-DD.json`；也可在后台点「立即备份」或 `POST /api/admin/backup`
- 管理员网页后台：浏览器打开 `https://api.aijiayouzhan.com/admin`，填管理员密钥后可审核上传、下载查看待审核文件、查看最近 100 条崩溃、导出 D1 JSON、立即备份到 GitHub

## 密钥（不入库）

- `CRASH_WEBHOOK`：企业微信群机器人 webhook
- `ADMIN_KEY`：后台审核密钥（请求头 `X-Admin-Key`）
- `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM`：QQ 邮箱账号、SMTP 授权码、发件地址（默认 `smtp.qq.com:465` SSL）
- `BACKUP_GITHUB_TOKEN`：GitHub 私有仓库备份令牌（`BACKUP_GITHUB_REPO` 在 `wrangler.toml` 的 `[vars]` 配置）

## 重新部署

```powershell
$env:CLOUDFLARE_API_TOKEN = '...'
$env:CLOUDFLARE_ACCOUNT_ID = '0738a0bbe1bec0cf9cabb787a1aebff7'
Set-Location cloudflare
wrangler d1 execute uziliao-db --file schema.sql --remote --yes
wrangler deploy
```

## 审核接口

- `GET /api/admin/uploads?status=pending`（Header `X-Admin-Key`）
- `POST /api/admin/uploads/:id/approve` / `.../reject`（Header `X-Admin-Key`，body `{ "note": "..." }`）
- `GET /api/admin/crashes` / `GET /api/admin/export`（Header `X-Admin-Key`）
- `POST /api/admin/backup`（Header `X-Admin-Key`，立即备份到 GitHub 私有仓库）
- `GET /api/admin/uploads/:id/download`（Header `X-Admin-Key`，下载查看上传文件）
- `POST /api/auth/send-code`、`POST /api/auth/verify-email`、`POST /api/auth/reset-password`（支持邮箱验证码或恢复码）
- `GET /api/uploads/public`、`GET /api/uploads/public/:id`（公开，只返回审核通过的资料）
- `GET /admin` 管理员后台网页（审核 + 下载查看 + 崩溃查看 + JSON 备份 + 立即备份到 GitHub）
- `GET /api/uploads/mine`（用户 Bearer token）