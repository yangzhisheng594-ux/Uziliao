/** 本机模型网关预设，选择后保存端点与模型，并保留用户当前 Key。 */
import { readClassAiConfig, writeClassAiConfig, type ClassAiConfig } from '../classAi'
import { isAndroidUA } from '../floatingBall'
import {
  LOCAL_GATEWAY_DESKTOP_ENDPOINT, LOCAL_GATEWAY_LAN_ENDPOINT,
  LOCAL_GATEWAY_MODELS, LOCAL_GATEWAY_PUBLIC_ENDPOINT, isLocalGatewayEndpoint,
} from './localGateway'

export const QWEN35_MODEL = LOCAL_GATEWAY_MODELS[0].id
export const QWEN35_DESKTOP_ENDPOINT = LOCAL_GATEWAY_DESKTOP_ENDPOINT
export const QWEN35_LAN_ENDPOINT = LOCAL_GATEWAY_LAN_ENDPOINT
export const LOCAL_GATEWAY_TUNNEL_ENDPOINT = LOCAL_GATEWAY_PUBLIC_ENDPOINT

const LOCAL_MODEL_IDS = new Set<string>(LOCAL_GATEWAY_MODELS.map(item => item.id))

export function qwen35Endpoint(): string {
  return isAndroidUA() ? QWEN35_LAN_ENDPOINT : QWEN35_DESKTOP_ENDPOINT
}

export function isQwen35Config(cfg: ClassAiConfig): boolean {
  return cfg.model === QWEN35_MODEL && isLocalGatewayEndpoint(cfg.endpoint)
}

/** 写入本机模型配置（保留已配对的令牌）；modelId 只能是网关支持的三个模型之一。 */
export async function applyLocalModelPreset(modelId: string = QWEN35_MODEL): Promise<ClassAiConfig> {
  const model = LOCAL_MODEL_IDS.has(modelId) ? modelId : QWEN35_MODEL
  const current = readClassAiConfig()
  return writeClassAiConfig({ endpoint: qwen35Endpoint(), model, apiKey: current.apiKey })
}

export function applyQwen35Preset(): Promise<ClassAiConfig> {
  return applyLocalModelPreset(QWEN35_MODEL)
}

export function currentModelSummary(): { configured: boolean; label: string; endpoint: string; model: string } {
  const cfg = readClassAiConfig()
  const configured = Boolean(cfg.endpoint && cfg.model && cfg.apiKey)
  const host = cfg.endpoint.replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
  return {
    configured,
    label: configured ? (isLocalGatewayEndpoint(cfg.endpoint) ? '本机模型' : cfg.model) : '未配置模型',
    endpoint: host,
    model: cfg.model,
  }
}
