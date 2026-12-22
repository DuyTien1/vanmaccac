import type { FreeOpenAIConfig, FreeOpenAIPresetId, FreeOpenAIProfile } from '../types/xianxia';

export interface FreeOpenAIPresetMeta {
  id: FreeOpenAIPresetId;
  name: string;
  shortName: string;
  badge: string;
  baseUrl: string;
  defaultModel: string;
  suggestedModels: Array<{ id: string; label: string }>;
  signupUrl: string;
  note: string;
  recommendedChunkChars: number;
  recommendedTemperature: number;
  requiresKey: boolean;
}

export const FREE_OPENAI_PRESETS: FreeOpenAIPresetMeta[] = [
  {
    id: 'siliconflow',
    name: 'SiliconFlow (Hunyuan-MT)',
    shortName: 'SiliconFlow',
    badge: 'Khuyên dùng ZH→VI',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'tencent/Hunyuan-MT-7B',
    suggestedModels: [
      { id: 'tencent/Hunyuan-MT-7B', label: 'tencent/Hunyuan-MT-7B (Chuyên dịch · Miễn phí)' },
      { id: 'Qwen/Qwen2.5-7B-Instruct', label: 'Qwen/Qwen2.5-7B-Instruct (Miễn phí)' },
      { id: 'THUDM/GLM-4-9B-0414', label: 'THUDM/GLM-4-9B-0414 (Miễn phí)' },
      { id: 'Qwen/Qwen3-8B', label: 'Qwen/Qwen3-8B (Miễn phí)' },
    ],
    signupUrl: 'https://cloud.siliconflow.cn',
    note: 'Tối ưu nhất cho dịch Trung → Việt với model chuyên dịch Tencent Hunyuan-MT-7B miễn phí.',
    recommendedChunkChars: 2400,
    recommendedTemperature: 0.25,
    requiresKey: true,
  },
  {
    id: 'zhipu',
    name: 'Zhipu AI / Z.ai (GLM Flash)',
    shortName: 'Z.ai GLM',
    badge: 'Free lâu dài',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    suggestedModels: [
      { id: 'glm-4-flash', label: 'glm-4-flash (Nhanh · Miễn phí)' },
      { id: 'glm-4.5-flash', label: 'glm-4.5-flash (Cân bằng · Miễn phí)' },
      { id: 'glm-4.7-flash', label: 'glm-4.7-flash (Mới nhất · Miễn phí)' },
    ],
    signupUrl: 'https://open.bigmodel.cn',
    note: 'Hiểu ngữ cảnh tiên hiệp/cổ trang rất tốt, có gói Flash miễn phí lâu dài.',
    recommendedChunkChars: 2800,
    recommendedTemperature: 0.3,
    requiresKey: true,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter (:free)',
    shortName: 'OpenRouter',
    badge: 'Nhiều model free',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openrouter/free',
    suggestedModels: [
      { id: 'openrouter/free', label: 'openrouter/free (Tự chọn model free)' },
      { id: 'qwen/qwen3-235b-a22b:free', label: 'qwen/qwen3-235b-a22b:free' },
      { id: 'google/gemma-3-27b-it:free', label: 'google/gemma-3-27b-it:free' },
      { id: 'meta-llama/llama-3.3-70b-instruct:free', label: 'meta-llama/llama-3.3-70b-instruct:free' },
    ],
    signupUrl: 'https://openrouter.ai/keys',
    note: 'Chỉ cần 1 key OpenRouter là xoay được nhiều model miễn phí có hậu tố :free.',
    recommendedChunkChars: 2600,
    recommendedTemperature: 0.3,
    requiresKey: true,
  },
  {
    id: 'modelscope',
    name: 'ModelScope Inference',
    shortName: 'ModelScope',
    badge: '2.000 req/ngày',
    baseUrl: 'https://api-inference.modelscope.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    suggestedModels: [
      { id: 'Qwen/Qwen2.5-7B-Instruct', label: 'Qwen/Qwen2.5-7B-Instruct' },
      { id: 'Qwen/Qwen2.5-72B-Instruct', label: 'Qwen/Qwen2.5-72B-Instruct' },
      { id: 'Qwen/Qwen3-32B', label: 'Qwen/Qwen3-32B' },
    ],
    signupUrl: 'https://modelscope.cn/my/myaccesstoken',
    note: 'Nền tảng Alibaba ModelScope cấp hạn mức suy luận miễn phí mỗi ngày cho dòng Qwen.',
    recommendedChunkChars: 2600,
    recommendedTemperature: 0.3,
    requiresKey: true,
  },
  {
    id: 'nvidia',
    name: 'NVIDIA NIM',
    shortName: 'NVIDIA NIM',
    badge: 'Credits free',
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    defaultModel: 'meta/llama-3.3-70b-instruct',
    suggestedModels: [
      { id: 'meta/llama-3.3-70b-instruct', label: 'meta/llama-3.3-70b-instruct' },
      { id: 'qwen/qwen2.5-72b-instruct', label: 'qwen/qwen2.5-72b-instruct' },
      { id: 'deepseek-ai/deepseek-r1', label: 'deepseek-ai/deepseek-r1' },
    ],
    signupUrl: 'https://build.nvidia.com',
    note: 'Tốc độ nhanh, độ ổn định cao, có credit dùng thử miễn phí khi tạo tài khoản NVIDIA.',
    recommendedChunkChars: 3000,
    recommendedTemperature: 0.3,
    requiresKey: true,
  },
  {
    id: 'sambanova',
    name: 'SambaNova Cloud',
    shortName: 'SambaNova',
    badge: 'Siêu nhanh',
    baseUrl: 'https://api.sambanova.ai/v1',
    defaultModel: 'Meta-Llama-3.3-70B-Instruct',
    suggestedModels: [
      { id: 'Meta-Llama-3.3-70B-Instruct', label: 'Meta-Llama-3.3-70B-Instruct' },
      { id: 'Meta-Llama-3.1-8B-Instruct', label: 'Meta-Llama-3.1-8B-Instruct' },
      { id: 'Qwen2.5-72B-Instruct', label: 'Qwen2.5-72B-Instruct' },
    ],
    signupUrl: 'https://cloud.sambanova.ai',
    note: 'Phần cứng suy luận rất nhanh, phù hợp khi dịch chương dài hoặc chạy song song.',
    recommendedChunkChars: 2800,
    recommendedTemperature: 0.3,
    requiresKey: true,
  },
  {
    id: 'custom',
    name: 'Tùy chỉnh (OpenAI-Compatible)',
    shortName: 'Tùy chỉnh',
    badge: 'Mọi URL /v1',
    baseUrl: '',
    defaultModel: '',
    suggestedModels: [],
    signupUrl: '',
    note: 'Nhập bất kỳ endpoint HTTPS chuẩn OpenAI Chat Completions (/v1/chat/completions).',
    recommendedChunkChars: 2400,
    recommendedTemperature: 0.3,
    requiresKey: false,
  },
];

export const DEFAULT_FREE_OPENAI_PRESET_ID: FreeOpenAIPresetId = 'siliconflow';
export const DEFAULT_FREE_OPENAI_BASE_URL = 'https://api.siliconflow.cn/v1';
export const DEFAULT_FREE_OPENAI_MODEL = 'tencent/Hunyuan-MT-7B';

export function getFreeOpenAIPreset(presetId: string | undefined): FreeOpenAIPresetMeta {
  return (
    FREE_OPENAI_PRESETS.find((p) => p.id === presetId) || FREE_OPENAI_PRESETS[0]
  );
}

export function createDefaultFreeOpenAIConfig(): FreeOpenAIConfig {
  const defaultPreset = FREE_OPENAI_PRESETS[0];
  return {
    presetId: defaultPreset.id,
    baseUrl: defaultPreset.baseUrl,
    model: defaultPreset.defaultModel,
    apiKeys: [],
    temperature: defaultPreset.recommendedTemperature,
    chunkChars: defaultPreset.recommendedChunkChars,
    profiles: {},
  };
}

export function sanitizeFreeOpenAIPresetId(raw: unknown): FreeOpenAIPresetId {
  const found = FREE_OPENAI_PRESETS.find((p) => p.id === raw);
  return found ? found.id : DEFAULT_FREE_OPENAI_PRESET_ID;
}

/**
 * Snapshot the current active preset settings into `profiles[presetId]`
 * and load the target preset's saved settings (or defaults if none saved).
 */
export function switchFreeOpenAIPreset(
  current: FreeOpenAIConfig,
  nextPresetId: FreeOpenAIPresetId
): FreeOpenAIConfig {
  const currentId = sanitizeFreeOpenAIPresetId(current.presetId);
  const nextMeta = getFreeOpenAIPreset(nextPresetId);
  const nextProfiles: Partial<Record<FreeOpenAIPresetId, FreeOpenAIProfile>> = {
    ...(current.profiles || {}),
    [currentId]: {
      baseUrl: current.baseUrl,
      model: current.model,
      apiKeys: current.apiKeys || [],
      temperature: current.temperature,
      chunkChars: current.chunkChars,
    },
  };

  if (currentId === nextPresetId) {
    return {
      ...current,
      profiles: nextProfiles,
    };
  }

  const savedTarget = nextProfiles[nextPresetId];
  return {
    presetId: nextPresetId,
    baseUrl: savedTarget?.baseUrl ?? nextMeta.baseUrl,
    model: savedTarget?.model ?? nextMeta.defaultModel,
    apiKeys: Array.isArray(savedTarget?.apiKeys) ? savedTarget.apiKeys : [],
    temperature:
      typeof savedTarget?.temperature === 'number'
        ? savedTarget.temperature
        : nextMeta.recommendedTemperature,
    chunkChars:
      typeof savedTarget?.chunkChars === 'number'
        ? savedTarget.chunkChars
        : nextMeta.recommendedChunkChars,
    profiles: nextProfiles,
  };
}

/**
 * Build non-secret summary safe to persist in `ai_settings` (strips all API keys).
 */
export function buildNonSecretFreeOpenAISettings(cfg: FreeOpenAIConfig): {
  presetId: FreeOpenAIPresetId;
  baseUrl: string;
  model: string;
  temperature: number;
  chunkChars: number;
  profiles: Partial<
    Record<
      FreeOpenAIPresetId,
      { baseUrl: string; model: string; temperature: number; chunkChars: number }
    >
  >;
} {
  const profiles: Partial<
    Record<
      FreeOpenAIPresetId,
      { baseUrl: string; model: string; temperature: number; chunkChars: number }
    >
  > = {};
  if (cfg.profiles && typeof cfg.profiles === 'object') {
    for (const preset of FREE_OPENAI_PRESETS) {
      const p = cfg.profiles[preset.id];
      if (!p) continue;
      profiles[preset.id] = {
        baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : preset.baseUrl,
        model: typeof p.model === 'string' ? p.model : preset.defaultModel,
        temperature:
          typeof p.temperature === 'number' && Number.isFinite(p.temperature)
            ? Math.min(1.5, Math.max(0, p.temperature))
            : preset.recommendedTemperature,
        chunkChars:
          typeof p.chunkChars === 'number' && Number.isFinite(p.chunkChars)
            ? Math.min(8000, Math.max(600, Math.round(p.chunkChars)))
            : preset.recommendedChunkChars,
      };
    }
  }
  return {
    presetId: sanitizeFreeOpenAIPresetId(cfg.presetId),
    baseUrl: typeof cfg.baseUrl === 'string' ? cfg.baseUrl.trim() : DEFAULT_FREE_OPENAI_BASE_URL,
    model: typeof cfg.model === 'string' ? cfg.model.trim() : DEFAULT_FREE_OPENAI_MODEL,
    temperature: Number.isFinite(Number(cfg.temperature))
      ? Math.min(1.5, Math.max(0, Number(cfg.temperature)))
      : 0.25,
    chunkChars: Number.isFinite(Number(cfg.chunkChars))
      ? Math.min(8000, Math.max(600, Math.round(Number(cfg.chunkChars))))
      : 2400,
    profiles,
  };
}
