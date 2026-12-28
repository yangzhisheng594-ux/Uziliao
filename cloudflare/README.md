# U资料 免费云后端（Cloudflare Workers + D1）

部署地址：`https://api.aijiayouzhan.com`

## 能力

- 邮箱 + 密码注册/登录（PBKDF2 加盐，登录态 180 天；登录完全可选）
- 账号级云同步：`todos` / `exams` / `ledger` / `custom_deadlines` / `notes`
- 崩溃上报：写入 D1 `crashes`，同时转发企业微信群机器人
- 上传内容先审后发：`POST /api/uploads` → 后台审核 `approve` 才通过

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
- `GET /api/uploads/mine`（用户 Bearer token）