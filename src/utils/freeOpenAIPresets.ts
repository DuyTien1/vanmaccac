import type { FreeOpenAIConfig, FreeOpenAIPresetId, FreeOpenAIProfile } from '../types/xianxia';

export interface FreeOpenAIPresetGuide {
  keyPrefix?: string;
  quotaHint: string;
  quickLinks?: Array<{ label: string; url: string; note?: string }>;
  altEndpoints?: Array<{ label: string; url: string; hint: string }>;
  steps: string[];
  modelTips?: Array<{ id: string; desc: string }>;
  warnings?: string[];
  troubleshooting?: Array<{ code: string; fix: string }>;
}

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
  guide: FreeOpenAIPresetGuide;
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
    guide: {
      keyPrefix: 'sk-...',
      quotaHint: 'Miễn phí $0 trên bản .cn cho các model 7B–9B (tùy chính sách từng thời điểm).',
      quickLinks: [
        {
          label: 'Trang API Keys (bản Trung .cn)',
          url: 'https://cloud.siliconflow.cn/account/ak',
          note: 'Có gói model 0đ, cần SĐT +86',
        },
        {
          label: 'Trang chủ bản Quốc tế (.com)',
          url: 'https://cloud.siliconflow.com',
          note: 'Đăng ký Google / GitHub / email',
        },
        {
          label: 'Danh sách Model & Giá (.cn)',
          url: 'https://cloud.siliconflow.cn/models',
          note: 'Lọc các model nhãn Free / 免费',
        },
      ],
      altEndpoints: [
        {
          label: 'Bản Trung (.cn)',
          url: 'https://api.siliconflow.cn/v1',
          hint: 'Dùng với key tạo tại cloud.siliconflow.cn (khuyên dùng nếu có tài khoản .cn).',
        },
        {
          label: 'Bản Quốc tế (.com)',
          url: 'https://api.siliconflow.com/v1',
          hint: 'Dùng với key tạo tại cloud.siliconflow.com (đăng ký bằng Google/email).',
        },
      ],
      steps: [
        'Chọn đúng cổng trước khi tạo tài khoản: Bản Trung (cloud.siliconflow.cn) có nhiều model miễn phí 0đ nhưng thường yêu cầu số điện thoại Trung Quốc (+86) và xác minh danh tính; Bản Quốc tế (cloud.siliconflow.com) đăng ký dễ bằng Google, GitHub hoặc email Việt Nam.',
        'Đăng nhập vào trang quản trị (Console). Nếu giao diện là tiếng Trung, nhấn vào avatar hoặc menu bên trái tìm mục “API 密钥” (API Keys).',
        'Bấm nút “新建 API 密钥” / “Create API Key” → đặt tên dễ nhớ (ví dụ: VanMacCac) → bấm Xác nhận.',
        'Nhấn Copy ngay chuỗi key bắt đầu bằng sk-... (lưu ý chỉ dán phần key, KHÔNG kèm chữ “Bearer ”).',
        'Quay lại khung cấu hình bên dưới: đảm bảo Base URL khớp đúng cổng bạn vừa tạo key (.cn đi với api.siliconflow.cn/v1, .com đi với api.siliconflow.com/v1).',
        'Dán key vào ô “Danh sách API Key” → bấm “Thêm key” → bấm “Thử dịch nhanh Trung → Việt” ở góc trên để kiểm tra.',
      ],
      modelTips: [
        {
          id: 'tencent/Hunyuan-MT-7B',
          desc: 'Model chuyên dịch của Tencent — bám sát nghĩa, ít bịa chữ, phù hợp làm model dịch chính.',
        },
        {
          id: 'Qwen/Qwen2.5-7B-Instruct',
          desc: 'Ổn định, câu tiếng Việt khá mượt, xử lý hội thoại và xưng hô cổ trang tốt.',
        },
        {
          id: 'THUDM/GLM-4-9B-0414',
          desc: 'Hiểu văn phong tiên hiệp/huyền huyễn Trung Quốc tốt, dịch tự nhiên.',
        },
        {
          id: 'Qwen/Qwen3-8B',
          desc: 'Thế hệ mới của Qwen, diễn đạt mạch lạc hơn ở các đoạn miêu tả dài.',
        },
      ],
      warnings: [
        'Key của bản .cn và .com KHÔNG dùng chéo cho nhau — dán nhầm cổng sẽ báo lỗi 401 Invalid API Key.',
        'Trên bản Quốc tế (.com), một số model miễn phí ở .cn (như Hunyuan-MT-7B) có thể tính phí hoặc khác danh mục — hãy kiểm tra bảng giá trên trang Models trước khi dịch hàng loạt.',
        'Mỗi tài khoản nên bật chế độ chỉ chọn đúng các model nhãn Free / 免费 để tránh hết credit ngoài ý muốn.',
      ],
      troubleshooting: [
        {
          code: '401',
          fix: 'Kiểm tra lại bạn đang dùng đúng Base URL (.cn hay .com) khớp với nơi tạo key, và đảm bảo không copy dư dấu cách hay chữ “Bearer”.',
        },
        {
          code: '403',
          fix: 'Model bạn chọn có thể yêu cầu xác minh danh tính (实名认证) hoặc không nằm trong gói miễn phí của tài khoản.',
        },
        {
          code: '429',
          fix: 'Chạm giới hạn tốc độ RPM/TPM của gói free — hãy thêm nhiều key để xoay vòng hoặc giảm số luồng dịch hàng loạt.',
        },
      ],
    },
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
    signupUrl: 'https://z.ai',
    note: 'Hiểu ngữ cảnh tiên hiệp/cổ trang rất tốt, có gói Flash miễn phí lâu dài.',
    recommendedChunkChars: 2800,
    recommendedTemperature: 0.3,
    requiresKey: true,
    guide: {
      keyPrefix: 'id.secret',
      quotaHint: 'Dòng GLM Flash miễn phí lâu dài, giới hạn tốc độ đồng thời thấp (nên chạy 1–2 luồng).',
      quickLinks: [
        {
          label: 'Cổng Quốc tế Z.ai (Khuyên dùng VN)',
          url: 'https://z.ai',
          note: 'Đăng ký nhanh bằng email',
        },
        {
          label: 'Cổng Trung BigModel (.cn)',
          url: 'https://open.bigmodel.cn',
          note: 'Yêu cầu SĐT / xác minh khu vực',
        },
      ],
      altEndpoints: [
        {
          label: 'Quốc tế (api.z.ai)',
          url: 'https://api.z.ai/api/paas/v4',
          hint: 'Dùng với key tạo tại z.ai (dễ đăng ký bằng email Việt Nam).',
        },
        {
          label: 'Bản Trung (bigmodel.cn)',
          url: 'https://open.bigmodel.cn/api/paas/v4',
          hint: 'Dùng với key tạo tại open.bigmodel.cn.',
        },
      ],
      steps: [
        'Người dùng ở Việt Nam nên mở cổng Quốc tế https://z.ai → đăng ký/đăng nhập bằng email.',
        'Vào trang quản lý tài khoản / Console → chọn mục “API Keys” (trên bản Trung là “API 密钥”).',
        'Bấm tạo API key mới → copy ngay chuỗi key (thường có dạng id.secret).',
        'Chọn đúng Base URL tương ứng bằng 2 nút chuyển nhanh bên dưới (api.z.ai cho Z.ai, open.bigmodel.cn cho BigModel).',
        'Chọn một trong các model dòng Flash (glm-4-flash, glm-4.5-flash hoặc glm-4.7-flash) → bấm “Thêm key” → thử dịch nhanh.',
      ],
      modelTips: [
        { id: 'glm-4-flash', desc: 'Tốc độ nhanh, ổn định, miễn phí lâu dài.' },
        { id: 'glm-4.5-flash', desc: 'Cân bằng tốt giữa chất lượng dịch mượt và tốc độ.' },
        { id: 'glm-4.7-flash', desc: 'Phiên bản mới hơn (nếu cổng bạn chọn có hỗ trợ).' },
      ],
      warnings: [
        'Tài khoản và API key giữa z.ai và open.bigmodel.cn tách biệt hoàn toàn — không dùng chung.',
      ],
    },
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
    guide: {
      keyPrefix: 'sk-or-v1-...',
      quotaHint: 'Không cần thẻ tín dụng; giới hạn khoảng 20 req/phút & 50 req/ngày cho model :free.',
      quickLinks: [
        { label: 'Trang tạo API Key OpenRouter', url: 'https://openrouter.ai/keys' },
        { label: 'Danh sách model miễn phí', url: 'https://openrouter.ai/models?max_price=0' },
      ],
      steps: [
        'Mở https://openrouter.ai/keys → đăng nhập bằng Google, GitHub hoặc email (không cần thêm thẻ thanh toán).',
        'Bấm “Create Key” → đặt tên (ví dụ: VanMacCac) → có thể để Credit limit trống nếu chỉ dùng model :free.',
        'Copy ngay key bắt đầu bằng sk-or-v1-... (chỉ hiển thị 1 lần).',
        'Dán key vào đây, giữ nguyên Base URL https://openrouter.ai/api/v1.',
        'Chọn model openrouter/free (tự định tuyến sang model free rảnh) hoặc model có đuôi :free → bấm thử dịch nhanh.',
      ],
      warnings: [
        'Bắt buộc giữ hậu tố :free ở cuối tên model (hoặc dùng openrouter/free) để không phát sinh lỗi thiếu credit (402).',
      ],
    },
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
    guide: {
      keyPrefix: 'ms-... / SDK Token',
      quotaHint: 'Tối đa ~2.000 lượt gọi/ngày toàn tài khoản (mỗi model có hạn mức riêng khoảng 200 lượt/ngày).',
      quickLinks: [
        { label: 'Trang lấy Access Token', url: 'https://modelscope.cn/my/myaccesstoken' },
      ],
      steps: [
        'Đăng nhập https://www.modelscope.cn (có thể đăng ký/đăng nhập qua tài khoản Alibaba Cloud / Aliyun).',
        'Vào Cài đặt tài khoản (Account Settings) → liên kết với tài khoản Alibaba Cloud và hoàn tất xác minh danh tính (实名认证).',
        'Mở trang Access Token (https://modelscope.cn/my/myaccesstoken) → tạo/copy chuỗi SDK Token.',
        'Dán token vào ô “Danh sách API Key” và giữ Base URL https://api-inference.modelscope.cn/v1.',
        'Chọn model Qwen (ví dụ Qwen/Qwen2.5-7B-Instruct hoặc Qwen/Qwen2.5-72B-Instruct) → bấm thử dịch nhanh.',
      ],
      warnings: [
        'Nếu chưa liên kết tài khoản Alibaba Cloud hoặc chưa xác minh danh tính, API sẽ từ chối gọi hoặc báo lỗi quyền.',
        'Không nên chạy quá nhiều luồng song song vì giới hạn theo từng model sẽ dễ báo 429.',
      ],
    },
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
    guide: {
      keyPrefix: 'nvapi-...',
      quotaHint: 'Tài khoản NVIDIA Developer mới được cấp endpoint/credit miễn phí để thử nghiệm.',
      quickLinks: [
        { label: 'Mở NVIDIA Build Catalog', url: 'https://build.nvidia.com' },
      ],
      steps: [
        'Truy cập https://build.nvidia.com → bấm “Sign In” / “Get Started” để tạo tài khoản NVIDIA Developer miễn phí.',
        'Hoàn tất xác minh email (và số điện thoại nếu hệ thống yêu cầu).',
        'Chọn một model bất kỳ có nhãn “Free Endpoint” (ví dụ meta/llama-3.3-70b-instruct hoặc qwen/qwen2.5-72b-instruct).',
        'Trên trang model, bấm nút “Get API Key” → “Generate Key”.',
        'Copy ngay key bắt đầu bằng nvapi-... (chỉ hiển thị một lần) rồi dán vào khung bên dưới.',
      ],
      warnings: [
        'Một key nvapi-... dùng chung được cho hầu hết model trong catalog NVIDIA NIM.',
      ],
    },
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
    guide: {
      keyPrefix: 'UUID / string key',
      quotaHint: 'Có gói developer miễn phí không cần thẻ tín dụng; tốc độ token rất cao.',
      quickLinks: [
        { label: 'Mở SambaNova Cloud', url: 'https://cloud.sambanova.ai' },
      ],
      steps: [
        'Mở https://cloud.sambanova.ai → bấm “Sign Up” và đăng ký bằng email (không cần thẻ tín dụng).',
        'Xác nhận email đăng ký để vào dashboard SambaCloud.',
        'Chọn mục “API Keys” ở menu trái → bấm “Generate New API Key”.',
        'Copy lưu lại ngay vì key không hiển thị lại sau khi đóng hộp thoại.',
        'Dán key vào ô bên dưới, giữ Base URL https://api.sambanova.ai/v1 và thử dịch nhanh.',
      ],
    },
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
    guide: {
      quotaHint: 'Tùy thuộc vào nhà cung cấp hoặc máy chủ tự host bạn sử dụng.',
      steps: [
        'Nhập Base URL kết thúc bằng /v1 (bắt buộc HTTPS, ví dụ: https://api.groq.com/openai/v1 hoặc https://api.cerebras.ai/v1).',
        'Nhập đúng tên model (Model ID) mà nhà cung cấp yêu cầu.',
        'Nếu dịch vụ yêu cầu xác thực, dán API key vào khung “Danh sách API Key”; nếu server không cần key thì có thể để trống.',
        'Bấm “Thử dịch nhanh Trung → Việt” để kiểm tra kết nối.',
      ],
    },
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
    autoRotatePresets: current.autoRotatePresets !== false,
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
  autoRotatePresets: boolean;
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
    autoRotatePresets: cfg.autoRotatePresets !== false,
    profiles,
  };
}
