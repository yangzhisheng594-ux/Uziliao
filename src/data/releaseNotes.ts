/** U资料当前版本更新说明。 */
export const RELEASE_NOTES: Record<string, string[]> = {
  '0.1.0': [
    '建立 U资料独立工程，使用新的应用标识和本地数据库，不导入旧项目用户数据。',
    'AI 不再预置共享 API Key，用户可自行配置服务地址和密钥。',
    '移除旧项目的崩溃上报凭据和自动上报逻辑。',
  ],
}

export function releaseNotesFor(version: string): string[] {
  return RELEASE_NOTES[version] ?? []
}
