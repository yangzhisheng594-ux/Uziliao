# U资料 免费云后端（Cloudflare Workers + D1）

部署地址：`https://api.aijiayouzhan.com`

## 能力

- 邮箱 + 密码注册/登录（PBKDF2 加盐，登录态 180 天；登录完全可选）
- 账号恢复与安全：注册/重置密码发放 16 位一次性恢复码；`POST /api/auth/reset-password`；`POST /api/auth/logout-all`；`DELETE /api/account` 注销并删除云端数据；登录/注册/重置按 IP 限流（表 `auth_rate`）
- 账号级云同步：`todos` / `exams` / `ledger` / `custom_deadlines` / `notes`
- 崩溃上报：写入 D1 `crashes`，同一错误 10 分钟内去重；首次写入同时转发企业微信群机器人
- 上传内容先审后发：`POST /api/uploads` → 后台审核 `approve` 才通过
- 管理员网页后台：浏览器打开 `https://api.aijiayouzhan.com/admin`，填管理员密钥后可审核上传、查看最近 100 条崩溃、导出 D1 JSON 备份

## 密钥（不入库）

- `CRASH_WEBHOOK`：企业微信群机器人 webhook
- `ADMIN_KEY`：后台审核密钥（请求头 `X-Admin-Key`）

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
- `GET /admin` 管理员后台网页（审核 + 崩溃查看 + JSON 备份）
- `GET /api/uploads/mine`（用户 Bearer token）