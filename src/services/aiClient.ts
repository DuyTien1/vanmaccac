import type {
  AIConfig,
  AIModelSlot,
  AIProviderType,
  CharacterPairRule,
  FreeOpenAIConfig,
  GeminiKeyItem,
  GlossaryEntry,
  HanVietLevel,
  HanziGroup,
  IndexTranslateConfig,
  PacingMode,
  PronounMode,
  TranslationStyle,
  XingchiConfig,
} from '../types/xianxia';
import {
  buildNonSecretFreeOpenAISettings,
  DEFAULT_FREE_OPENAI_BASE_URL,
  DEFAULT_FREE_OPENAI_MODEL,
  getFreeOpenAIPreset,
} from '../utils/freeOpenAIPresets';
import {
  clearKeyCooldown,
  getActiveCooldownUntil,
  isKeyIsolatedLocal,
  recordKeyCallStat,
  recordKeyCooldown,
  recordModelCallStat,
} from '../utils/keyStats';

export interface KeyAttemptLog {
  keyId?: string;
  provider?: 'gemini' | 'xingchi' | 'free_openai';
  index: number;
  maskedKey: string;
  source: 'db' | 'vault' | 'server_env';
  status: 'success' | 'quota_exhausted' | 'invalid' | 'error';
  message?: string;
  latencyMs?: number;
  rateLimited?: boolean;
  retryDelayMs?: number;
}

export interface DbKeyVaultState {
  configured: boolean;
  redacted?: boolean;
  availableProviders?: {
    gemini: boolean;
    xingchi: boolean;
  };
  mode?: 'service_role' | 'postgres' | 'none';
  encryptionReady: boolean;
  missingTable: boolean;
  hasSupabaseUrl?: boolean;
  hasServiceRoleKey?: boolean;
  hasDatabaseUrl?: boolean;
  hasSupabaseServiceRole: boolean;
  hasDedicatedEncryptionSecret: boolean;
  geminiKeys: GeminiKeyItem[];
  xingchiKeys: GeminiKeyItem[];
  settings: {
    activeProvider: AIProviderType;
    autoFallback: boolean;
    primarySlot: AIModelSlot;
    secondarySlot: AIModelSlot | null;
    geminiModel: string;
    xingchi: Partial<XingchiConfig>;
    indexTranslate?: Partial<IndexTranslateConfig>;
    freeOpenAI?: Partial<FreeOpenAIConfig>;
  } | null;
}

export const DEFAULT_XINGCHI_MODELS = ['gpt-6.1-sol'] as const;
export const DEFAULT_INDEX_TRANSLATE_BASE_URL = 'https://index-translate.bilibili.com/v1';
export const DEFAULT_INDEX_TRANSLATE_MODEL = 'Index-Translate-35B-A3B';
export const DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS = 350;
export const INDEX_TRANSLATE_PUBLIC_MAX_CHUNK_CHARS = 450;
export const INDEX_TRANSLATE_PRESET_MODELS = [
  { id: 'Index-Translate-35B-A3B', label: 'Index-Translate-35B-A3B (Khuyên dùng · Song song 3 luồng)' },
  { id: 'Index-Translate-2B', label: 'Index-Translate-2B (Nhanh ở mảnh ngắn <500 chữ)' },
  { id: 'Index-Translate-9B', label: 'Index-Translate-9B (Cân bằng / Tự host)' },
] as const;

export type IndexTranslatePresetId = 'balanced' | 'speed' | 'literary' | 'self_host';

export interface IndexTranslatePreset {
  id: IndexTranslatePresetId;
  label: string;
  badge: string;
  description: string;
  config: Partial<IndexTranslateConfig>;
}

export const INDEX_TRANSLATE_PRESETS: IndexTranslatePreset[] = [
  {
    id: 'balanced',
    label: 'Cân bằng',
    badge: 'Khuyên dùng',
    description: '350 chữ · 3 luồng · temp 0.20 · tự hạ luồng khi nghẽn. Ổn định nhất cho Bilibili public.',
    config: {
      model: 'Index-Translate-35B-A3B',
      chunkChars: 350,
      unlockSafetyCap: false,
      maxLeftoverHanzi: 0,
      contextChars: 320,
      promptFormat: 'standard',
      maxConcurrency: 3,
      adaptiveThrottle: true,
      timeoutSec: 38,
      maxSplitDepth: 1,
      temperature: 0.2,
      topP: 0.9,
      repetitionPenalty: 1.05,
      maxTokensFactor: 1.8,
      disableThinking: true,
    },
  },
  {
    id: 'speed',
    label: 'Siêu tốc',
    badge: '2B nhanh',
    description: '300 chữ · 4 luồng · Index-Translate-2B + phạt lặp 1.08 để chặn lặp chữ.',
    config: {
      model: 'Index-Translate-2B',
      chunkChars: 300,
      unlockSafetyCap: false,
      maxLeftoverHanzi: 3,
      contextChars: 160,
      promptFormat: 'inst_trans',
      maxConcurrency: 4,
      adaptiveThrottle: true,
      timeoutSec: 30,
      maxSplitDepth: 1,
      temperature: 0.15,
      topP: 0.88,
      repetitionPenalty: 1.08,
      maxTokensFactor: 1.65,
      disableThinking: true,
    },
  },
  {
    id: 'literary',
    label: 'Văn phong mượt',
    badge: 'Chất lượng',
    description: '400 chữ · 2 luồng · temp 0.30 · nối ngữ cảnh 450 chữ giúp xưng hô liền mạch.',
    config: {
      model: 'Index-Translate-35B-A3B',
      chunkChars: 400,
      unlockSafetyCap: false,
      maxLeftoverHanzi: 0,
      contextChars: 450,
      promptFormat: 'standard',
      maxConcurrency: 2,
      adaptiveThrottle: true,
      timeoutSec: 42,
      maxSplitDepth: 1,
      temperature: 0.3,
      topP: 0.92,
      repetitionPenalty: 1.04,
      maxTokensFactor: 2.0,
      disableThinking: true,
    },
  },
  {
    id: 'self_host',
    label: 'Tự host GPU',
    badge: 'Mở khóa',
    description: '1.800 chữ · 6 luồng · bỏ giới hạn Bilibili public khi dùng vLLM/SGLang riêng.',
    config: {
      model: 'Index-Translate-35B-A3B',
      chunkChars: 1800,
      unlockSafetyCap: true,
      maxLeftoverHanzi: 0,
      contextChars: 500,
      promptFormat: 'inst_trans',
      maxConcurrency: 6,
      adaptiveThrottle: true,
      timeoutSec: 48,
      maxSplitDepth: 2,
      temperature: 0.2,
      topP: 0.9,
      repetitionPenalty: 1.04,
      maxTokensFactor: 2.0,
      disableThinking: true,
    },
  },
];

export function isBilibiliPublicIndexTranslate(baseUrl?: string): boolean {
  const clean = (baseUrl || DEFAULT_INDEX_TRANSLATE_BASE_URL).trim().toLowerCase();
  return clean.includes('index-translate.bilibili.com');
}

export function normalizeIndexTranslateConfig(
  raw?: Partial<IndexTranslateConfig> | null
): IndexTranslateConfig {
  const src = raw || {};
  const clampNum = (val: unknown, min: number, max: number, fallback: number): number => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  const rawSplit = Number(src.maxSplitDepth);
  const maxSplitDepth: 0 | 1 | 2 = rawSplit === 0 ? 0 : rawSplit === 2 ? 2 : 1;
  return {
    baseUrl:
      typeof src.baseUrl === 'string' && src.baseUrl.trim()
        ? src.baseUrl.trim()
        : DEFAULT_INDEX_TRANSLATE_BASE_URL,
    model:
      typeof src.model === 'string' && src.model.trim()
        ? src.model.trim()
        : DEFAULT_INDEX_TRANSLATE_MODEL,
    apiKey: typeof src.apiKey === 'string' ? src.apiKey : '',
    temperature: Number(clampNum(src.temperature, 0, 1.2, 0.25).toFixed(2)),
    chunkChars: Math.round(clampNum(src.chunkChars, 180, 6000, DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS)),
    unlockSafetyCap: Boolean(src.unlockSafetyCap),
    maxLeftoverHanzi: Math.round(clampNum(src.maxLeftoverHanzi, 0, 50, 0)),
    contextChars: Math.round(clampNum(src.contextChars, 0, 800, 320)),
    promptFormat: src.promptFormat === 'inst_trans' ? 'inst_trans' : 'standard',
    maxConcurrency: Math.round(clampNum(src.maxConcurrency, 1, 8, 3)),
    adaptiveThrottle: typeof src.adaptiveThrottle === 'boolean' ? src.adaptiveThrottle : true,
    timeoutSec: Math.round(clampNum(src.timeoutSec, 15, 55, 38)),
    maxSplitDepth,
    maxTokensFactor: Number(clampNum(src.maxTokensFactor, 1.2, 3.0, 1.8).toFixed(2)),
    topP: Number(clampNum(src.topP, 0.5, 1.0, 0.9).toFixed(2)),
    repetitionPenalty: Number(clampNum(src.repetitionPenalty, 1.0, 1.3, 1.05).toFixed(2)),
    disableThinking: typeof src.disableThinking === 'boolean' ? src.disableThinking : true,
  };
}

export function resolveEffectiveIndexTranslateChunkChars(
  baseUrl?: string,
  configuredChunkChars?: number,
  unlockSafetyCap?: boolean
): number {
  const raw =
    typeof configuredChunkChars === 'number' && Number.isFinite(configuredChunkChars)
      ? Math.round(configuredChunkChars)
      : DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS;
  const clampedMin = Math.max(180, raw);
  if (isBilibiliPublicIndexTranslate(baseUrl) && !unlockSafetyCap) {
    return Math.min(INDEX_TRANSLATE_PUBLIC_MAX_CHUNK_CHARS, clampedMin);
  }
  return Math.min(6000, clampedMin);
}

/**
 * Wraps the Chinese source + glossary + constraints in Bilibili's official instTrans
 * slot template (【源文】 / 【约束要求】) which Index-Translate models are specifically tuned for.
 */
export function buildInstTransTranslationPrompt(params: {
  rawText: string;
  glossary: GlossaryEntry[];
  previousContext?: string;
  chapterTitle?: string;
  chapterNumber?: number;
  translateChapterTitle?: boolean;
  hanVietLevel?: HanVietLevel;
  pronounMode?: PronounMode;
  maxLeftoverHanzi?: number;
}): { systemInstruction: string; prompt: string } {
  const glossaryLines: string[] = [];
  for (const g of params.glossary) {
    const h = g.hanzi.trim();
    const v = g.vietnamese.trim();
    if (!h || !v) continue;
    if (params.rawText.includes(h)) {
      glossaryLines.push(`- ${h} => ${v}`);
    }
  }

  const constraints: string[] = [
    '1. 【硬性要求】将全部内容完整翻译为自然流畅的越南语（纯越南语小说文风，避免生硬直译），保留原有分段。',
    params.maxLeftoverHanzi === 0
      ? '2. 【硬性要求】严禁残留任何汉字，严禁添加括号汉字注释或任何解释说明。'
      : `2. 【硬性要求】尽量不残留汉字（最多允许 ${params.maxLeftoverHanzi ?? 0} 字），不添加任何解释。`,
    `3. 【硬性要求】人名、宗门、境界、法宝统一使用标准汉越音；${
      params.hanVietLevel === 'dam_han_viet'
        ? '保持较浓厚的古风汉越词韵味。'
        : params.hanVietLevel === 'thuan_viet'
        ? '除专有名词外尽量意译为现代易懂越南语。'
        : '平衡古风汉越词与自然越南语表达。'
    }`,
    `4. 【硬性要求】${
      params.pronounMode === 'co_trang'
        ? '使用古风仙侠称谓（ta/ngươi, hắn/nàng, sư huynh/đệ, tiền bối/vãn bối）。'
        : params.pronounMode === 'kiem_hiep'
        ? '使用古典武侠称谓（tại hạ/các hạ, huynh/đệ, tiền bối/vãn bối）。'
        : params.pronounMode === 'do_thi'
        ? '使用自然现代都市称谓（tôi/cậu, anh/em, ông/bà）。'
        : '根据上下文角色关系保持称谓前后一致。'
    }`,
    '5. 【硬性要求】将中文标点（。、「」『』《》：；！？）转换为标准越南语标点。',
  ];

  if (params.translateChapterTitle && params.chapterTitle?.trim()) {
    constraints.push(
      `6. 【硬性要求】第一行必须输出翻译后的章节标题，格式严格为：[TIÊU ĐỀ]: Chương ${params.chapterNumber ?? ''}: <越南语标题>，空一行后再输出正文译文。`
    );
  }
  if (glossaryLines.length > 0) {
    constraints.push(`【术语表（必须严格遵守）】\n${glossaryLines.slice(0, 60).join('\n')}`);
  }
  if (params.previousContext?.trim()) {
    constraints.push(
      `【上文参考（仅用于保持人称与语气一致，不要重复翻译）】\n${params.previousContext.trim()}`
    );
  }

  const titleLine =
    params.translateChapterTitle && params.chapterTitle?.trim()
      ? `${params.chapterTitle.trim()}\n\n`
      : '';

  const prompt = `请将以下中文仙侠小说翻译成越南语，并且严格遵循所有约束要求，只输出译文。\n【源文】\n${titleLine}${params.rawText}\n【约束要求】\n${constraints.join('\n')}`;

  return {
    systemInstruction:
      '你是专业的中文—越南语仙侠小说翻译引擎。严格遵循【约束要求】与【术语表】，只输出越南语译文。',
    prompt,
  };
}

const ADMIN_TOKEN_STORAGE_KEY = 'vanmaccac_admin_token_v1';

let adminBearerToken: string | null = null;
let adminUnauthorizedHandler: (() => void) | null = null;
let adminPermissionChangedHandler: (() => void) | null = null;

function readSessionToken(): string | null {
  try {
    const val = sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function getAdminAuthToken(): string | null {
  if (adminBearerToken && adminBearerToken.trim()) {
    return adminBearerToken.trim();
  }
  const stored = readSessionToken();
  if (stored) {
    adminBearerToken = stored;
  }
  return stored;
}

export function setAdminAuthToken(token: string | null): void {
  const normalized = token && token.trim() ? token.trim() : null;
  adminBearerToken = normalized;
  try {
    if (normalized) {
      sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, normalized);
    } else {
      sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore sessionStorage restrictions
  }
}

export function setAdminUnauthorizedHandler(handler: (() => void) | null): void {
  adminUnauthorizedHandler = handler;
}

export function setAdminPermissionChangedHandler(handler: (() => void) | null): void {
  adminPermissionChangedHandler = handler;
}

function handleIfAdminAuthFailure(status: number, data?: { code?: unknown }): void {
  if (status === 401) {
    if (data?.code === 'ADMIN_AUTH_REQUIRED' || data?.code === 'ADMIN_NOT_CONFIGURED') {
      adminUnauthorizedHandler?.();
    }
    return;
  }
  if (status === 403) {
    if (
      data?.code === 'PERMISSION_DENIED' ||
      data?.code === 'OWNER_ONLY' ||
      data?.code === 'PERMISSION_CHANGED'
    ) {
      adminPermissionChangedHandler?.();
    }
  }
}

export function buildAdminJsonHeaders(): Record<string, string> {
  const token = getAdminAuthToken();
  return {
    'Content-Type': 'application/json',
    ...(token
      ? {
          Authorization: `Bearer ${token}`,
          'X-Admin-Token': token,
        }
      : {}),
  };
}

export const LOCAL_KEY_CACHE_STORAGE_KEY = 'vanmaccac_local_key_cache_v1';

export interface LocalCachedApiKey {
  id: string;
  key: string;
  masked: string;
  status: GeminiKeyItem['status'];
  usageCount: number;
  lastError?: string;
}

export interface LocalKeyCacheState {
  geminiKeys: LocalCachedApiKey[];
  xingchiKeys: LocalCachedApiKey[];
  syncedAt: number;
}

export function getLocalKeyCache(): LocalKeyCacheState | null {
  try {
    // Security hardening (Phase 1.3): auto-purge any legacy plaintext API key cache from browser storage.
    if (localStorage.getItem(LOCAL_KEY_CACHE_STORAGE_KEY)) {
      localStorage.removeItem(LOCAL_KEY_CACHE_STORAGE_KEY);
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

export function saveLocalKeyCache(_cache: LocalKeyCacheState): void {
  clearLocalKeyCache();
}

export function clearLocalKeyCache(): void {
  try {
    localStorage.removeItem(LOCAL_KEY_CACHE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

function updateLocalCacheFromAttempts(
  provider: 'gemini' | 'xingchi',
  attempts?: KeyAttemptLog[]
): void {
  if (!attempts || attempts.length === 0) return;
  const newlyAutoIsolated = new Map<string, string>();
  for (const a of attempts) {
    if (a.status === 'success') {
      clearKeyCooldown(provider, a.maskedKey);
    } else if (a.rateLimited) {
      recordKeyCooldown(provider, a.maskedKey, a.retryDelayMs || 35_000);
    } else if (a.status === 'quota_exhausted') {
      recordKeyCooldown(provider, a.maskedKey, 6 * 3600_000);
    }
    const stat = recordKeyCallStat({
      provider,
      maskedKey: a.maskedKey,
      status: a.status,
      rateLimited: a.rateLimited,
      message: a.message,
    });
    if (stat?.isolated && stat.isolatedReason && a.maskedKey) {
      newlyAutoIsolated.set(a.maskedKey, stat.isolatedReason);
    }
  }
  const cache = getLocalKeyCache();
  if (!cache) return;
  const list = provider === 'gemini' ? cache.geminiKeys : cache.xingchiKeys;
  let changed = false;
  for (const a of attempts) {
    if (a.source !== 'vault') continue;
    const target = list.find((k) => k.masked === a.maskedKey);
    if (!target) continue;
    if (a.status === 'success') {
      if (target.status !== 'isolated') target.status = 'active';
      target.usageCount = (target.usageCount || 0) + 1;
      target.lastError = undefined;
      changed = true;
    } else if (newlyAutoIsolated.has(a.maskedKey)) {
      target.status = 'isolated';
      target.lastError = a.message;
      changed = true;
    } else if (a.status === 'quota_exhausted') {
      if (target.status !== 'isolated') target.status = 'quota_exhausted';
      target.lastError = a.message;
      changed = true;
    } else if (a.status === 'invalid') {
      target.status = 'invalid';
      target.lastError = a.message;
      changed = true;
    }
  }
  if (changed) {
    saveLocalKeyCache(cache);
  }
}

async function safeReadJson<T extends { error?: string }>(
  res: Response,
  contextLabel: string
): Promise<T> {
  const raw = await res.text();
  if (!raw.trim()) {
    if (!res.ok) {
      throw new Error(`${contextLabel} (HTTP ${res.status}: máy chủ không trả dữ liệu).`);
    }
    return {} as T;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    const preview = raw.replace(/\s+/g, ' ').trim().slice(0, 180);
    if (res.status === 504 || /timeout|timed out/i.test(preview)) {
      throw new Error(
        `${contextLabel} — Hết thời gian chờ máy chủ (HTTP ${res.status}). Hãy thử lại hoặc chia nhỏ đoạn văn.`
      );
    }
    throw new Error(
      `${contextLabel} — Máy chủ trả phản hồi không phải JSON (HTTP ${res.status}): ${preview}`
    );
  }
}

export async function fetchDbKeyVault(): Promise<DbKeyVaultState> {
  const res = await fetch('/api/ai/keys', {
    method: 'GET',
    headers: buildAdminJsonHeaders(),
  });
  const data = await safeReadJson<DbKeyVaultState & { error?: string; code?: string }>(
    res,
    'Không thể tải Kho Key Database'
  );
  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || `Không thể tải Kho Key Database (HTTP ${res.status}).`);
  }
  return data;
}

export async function importKeysToDbVault(
  provider: 'gemini' | 'xingchi',
  keys: string[],
  options?: { label?: string; activateFirst?: boolean }
): Promise<{ addedCount: number; skippedCount: number; keys: GeminiKeyItem[] }> {
  const res = await fetch('/api/ai/keys', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      action: 'import',
      provider,
      keys,
      label: options?.label,
      activateFirst: options?.activateFirst,
    }),
  });
  const data = await safeReadJson<{
    addedCount?: number;
    skippedCount?: number;
    keys?: GeminiKeyItem[];
    error?: string;
    code?: string;
  }>(res, 'Không thể lưu API Key lên Database');
  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || `Không thể lưu API Key lên Database (HTTP ${res.status}).`);
  }
  return {
    addedCount: Number(data.addedCount ?? 0),
    skippedCount: Number(data.skippedCount ?? 0),
    keys: data.keys || [],
  };
}

export async function updateDbKeyStatus(
  provider: 'gemini' | 'xingchi',
  id: string,
  status: GeminiKeyItem['status'],
  reason?: string
): Promise<GeminiKeyItem[]> {
  const res = await fetch('/api/ai/keys', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      action: 'set_status',
      provider,
      id,
      status,
      reason,
    }),
  });
  const data = await safeReadJson<{ keys?: GeminiKeyItem[]; error?: string; code?: string }>(
    res,
    'Không thể cập nhật trạng thái Key'
  );
  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || `Không thể cập nhật trạng thái Key (HTTP ${res.status}).`);
  }
  return data.keys || [];
}

export async function updateDbKey(
  provider: 'gemini' | 'xingchi',
  payload: {
    id: string;
    label?: string;
    newKey?: string;
    status?: GeminiKeyItem['status'];
    reason?: string;
    resetStats?: boolean;
  }
): Promise<GeminiKeyItem[]> {
  const res = await fetch('/api/ai/keys', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      action: 'update_key',
      provider,
      ...payload,
    }),
  });
  const data = await safeReadJson<{ keys?: GeminiKeyItem[]; error?: string; code?: string }>(
    res,
    'Không thể cập nhật API Key'
  );
  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || `Không thể cập nhật API Key (HTTP ${res.status}).`);
  }
  return data.keys || [];
}

export async function isolateErroredDbKeys(
  provider: 'gemini' | 'xingchi',
  ids?: string[],
  reason?: string
): Promise<GeminiKeyItem[]> {
  const res = await fetch('/api/ai/keys', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      action: 'isolate_errored',
      provider,
      ids,
      reason,
    }),
  });
  const data = await safeReadJson<{ keys?: GeminiKeyItem[]; error?: string; code?: string }>(
    res,
    'Không thể cô lập key báo lỗi'
  );
  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || `Không thể cô lập key báo lỗi (HTTP ${res.status}).`);
  }
  return data.keys || [];
}

export async function resetDbKeyStats(
  provider: 'gemini' | 'xingchi',
  id?: string
): Promise<GeminiKeyItem[]> {
  const res = await fetch('/api/ai/keys', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      action: 'reset_stats',
      provider,
      id,
    }),
  });
  const data = await safeReadJson<{ keys?: GeminiKeyItem[]; error?: string; code?: string }>(
    res,
    'Không thể đặt lại thống kê lỗi Key'
  );
  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || `Không thể đặt lại thống kê lỗi Key (HTTP ${res.status}).`);
  }
  return data.keys || [];
}

export async function resetAllDbKeys(provider: 'gemini' | 'xingchi'): Promise<GeminiKeyItem[]> {
  const res = await fetch('/api/ai/keys', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      action: 'reset_all',
      provider,
    }),
  });
  const data = await safeReadJson<{ keys?: GeminiKeyItem[]; error?: string; code?: string }>(
    res,
    'Không thể khôi phục kho Key'
  );
  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || `Không thể khôi phục kho Key (HTTP ${res.status}).`);
  }
  return data.keys || [];
}

export async function deleteDbKeys(
  provider: 'gemini' | 'xingchi',
  mode: 'single' | 'exhausted' | 'isolated' | 'all',
  id?: string,
  ids?: string[]
): Promise<GeminiKeyItem[]> {
  const res = await fetch('/api/ai/keys', {
    method: 'DELETE',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      mode,
      provider,
      id,
      ids,
    }),
  });
  const data = await safeReadJson<{ keys?: GeminiKeyItem[]; error?: string; code?: string }>(
    res,
    'Không thể xóa Key trong Database'
  );
  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || `Không thể xóa Key trong Database (HTTP ${res.status}).`);
  }
  return data.keys || [];
}

export async function exportDbKeysToLocalCache(): Promise<LocalKeyCacheState> {
  clearLocalKeyCache();
  throw new Error(
    'Tính năng kéo API Key về localStorage đã bị tắt để đảm bảo bảo mật. Mọi API Key chỉ được lưu mã hóa trên máy chủ.'
  );
}

export interface ApiKeyTestResult {
  provider: 'gemini' | 'xingchi';
  id: string;
  masked: string;
  status: 'ok' | 'quota_exhausted' | 'invalid' | 'unavailable_503' | 'timeout' | 'error';
  latencyMs: number;
  message: string;
}

export async function testAllApiKeys(options?: {
  geminiModel?: string;
  xingchiBaseUrl?: string;
  xingchiModel?: string;
  useLocalCache?: boolean;
}): Promise<{ testedAt: number; source: 'local_cache' | 'db'; results: ApiKeyTestResult[] }> {
  const localCache = options?.useLocalCache !== false ? getLocalKeyCache() : null;
  const hasLocal =
    Boolean(localCache) &&
    ((localCache?.geminiKeys.length || 0) > 0 || (localCache?.xingchiKeys.length || 0) > 0);

  const res = await fetch('/api/ai/keys', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      action: 'test_keys',
      geminiModel: options?.geminiModel,
      xingchiBaseUrl: options?.xingchiBaseUrl,
      xingchiModel: options?.xingchiModel,
      ...(hasLocal && localCache
        ? {
            geminiKeys: localCache.geminiKeys.map((k) => ({
              id: k.id,
              key: k.key,
              masked: k.masked,
            })),
            xingchiKeys: localCache.xingchiKeys.map((k) => ({
              id: k.id,
              key: k.key,
              masked: k.masked,
            })),
          }
        : {}),
    }),
  });

  const data = await safeReadJson<{
    testedAt?: number;
    source?: 'local_cache' | 'db';
    results?: ApiKeyTestResult[];
    error?: string;
    code?: string;
  }>(res, 'Không thể kiểm tra sống/chết API Key');

  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || `Không thể kiểm tra API Key (HTTP ${res.status}).`);
  }

  return {
    testedAt: typeof data.testedAt === 'number' ? data.testedAt : Date.now(),
    source: data.source === 'local_cache' ? 'local_cache' : 'db',
    results: Array.isArray(data.results) ? data.results : [],
  };
}

export async function saveDbAiSettings(config: AIConfig): Promise<void> {
  const res = await fetch('/api/ai/keys', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      action: 'save_settings',
      settings: {
        activeProvider: config.activeProvider,
        autoFallback: config.autoFallback,
        primarySlot: config.primarySlot,
        secondarySlot: config.secondarySlot,
        geminiModel: config.geminiModel,
        xingchi: {
          baseUrl: config.xingchi.baseUrl,
          modelCatalogUrl: config.xingchi.modelCatalogUrl,
          model: config.xingchi.model,
          wireApi: config.xingchi.wireApi,
          httpHeaders: config.xingchi.httpHeaders,
          discoveredModels: config.xingchi.discoveredModels,
          stream: config.xingchi.stream ?? true,
          reasoningEffort: config.xingchi.reasoningEffort ?? 'auto',
        },
        indexTranslate: normalizeIndexTranslateConfig(config.indexTranslate),
        freeOpenAI: buildNonSecretFreeOpenAISettings(config.freeOpenAI),
      },
    }),
  });
  if (!res.ok && res.status === 401) {
    const errData = await res
      .json()
      .catch(() => ({} as { code?: unknown }));
    handleIfAdminAuthFailure(res.status, errData as { code?: unknown });
  }
}

export interface AICompletionResult {
  text: string;
  provider: AIProviderType;
  model: string;
  usedKeyIndex?: number;
  keyAttempts?: KeyAttemptLog[];
  usedFallback?: boolean;
  fallbackReason?: string;
}

export const DEFAULT_XIANXIA_MASTER_RULES = `1. VĂN PHONG & NHỊP ĐIỆU:
- Lời văn mượt mà, giàu hình ảnh, uyển chuyển thuần Việt nhưng vẫn giữ trọn khí vận của tác phẩm.
- Tuyệt đối tránh lối dịch word-by-word kiểu convert thô (không dùng "cái kia", "đem", "chi", "tại... phía dưới", "tiến hành...", "một phen").

2. XƯNG HÔ & ĐẠI TỪ NHÂN XƯNG:
- Xưng hô nhất quán theo thứ bậc, quan hệ nhân vật và bối cảnh truyện (điều chỉnh theo cấu hình xưng hô được cung cấp).
- Giữ mạch xưng hô liên tục giữa các đoạn hội thoại và độc thoại nội tâm.

3. THUẬT NGỮ TU TIÊN & TÊN RIÊNG:
- Tên nhân vật, tông môn, địa danh, cảnh giới (Luyện Khí, Trúc Cơ, Kim Đan, Nguyên Anh, Hóa Thần...), công pháp, pháp bảo phải chuyển âm Hán-Việt chuẩn xác và viết hoa đúng quy tắc tên riêng.
- Tuân thủ nghiêm ngặt Từ điển thuật ngữ được cung cấp bên dưới (nếu có).

4. CHẤT LƯỢNG & ĐỘ SẠCH VĂN BẢN (BẮT BUỘC):
- Dịch đầy đủ 100% nội dung gốc, không tóm tắt, không cắt xén, không thêm bình luận hay lời mở đầu/kết thúc của AI.
- Tuyệt đối KHÔNG để sót bất kỳ chữ Hán (漢字) nào trong bản dịch.
- Tuyệt đối KHÔNG chèn ngoặc đơn chú thích chữ Hán kiểu "Trúc Cơ (筑基)" hay giải thích thừa.
- Chuyển đổi toàn bộ dấu câu Trung Quốc (。 ， 、 「 」 『 』 《 》 ： ； ！ ？) sang dấu câu chuẩn tiếng Việt (“...”, ., ,, :, ;, !, ?).
- Giữ nguyên phân đoạn mạch lạc giống bản gốc để người đọc dễ theo dõi.`;

export const TRANSLATION_STYLE_META: Array<{
  id: Exclude<TranslationStyle, 'literary'>;
  label: string;
  shortDesc: string;
  promptGuide: string;
}> = [
  {
    id: 'chinh_van',
    label: 'Chính văn (Cổ điển)',
    shortDesc: 'Trang nhã, hàm súc, chuẩn mực tiên hiệp truyền thống',
    promptGuide:
      'Phong cách chủ đạo: CHÍNH VĂN Tiên Hiệp cổ điển — lời văn trang nhã, hàm súc, chín chắn, giữ trọn phong vị cổ phong và chiều sâu tâm lý nhân vật.',
  },
  {
    id: 'hai_huoc',
    label: 'Hài hước / Dí dỏm',
    shortDesc: 'Linh hoạt, trào phúng duyên dáng, bắt đúng nhịp tấu hài',
    promptGuide:
      'Phong cách chủ đạo: HÀI HƯỚC / KHÔI HÀI — câu chữ lém lỉnh, duyên dáng, truyền tải trọn vẹn nét trào phúng, cà khịa hoặc nghịch lý hài hước của bản gốc bằng tiếng Việt tự nhiên, không cứng nhắc.',
  },
  {
    id: 'sat_khi',
    label: 'Sát phạt / Nhiệt huyết',
    shortDesc: 'Nhịp dồn dập, dứt khoát, hào sảng khi chiến đấu',
    promptGuide:
      'Phong cách chủ đạo: SẢNG VĂN / SÁT PHẠT NHIỆT HUYẾT — nhịp văn gọn, mạnh mẽ, khí thế hào sảng, tả chiêu thức và đối đầu kịch tính đầy uy lực.',
  },
  {
    id: 'uyen_chuyen',
    label: 'Trữ tình / Phiêu miểu',
    shortDesc: 'Mềm mại, giàu chất thơ, tinh tế cảnh sắc & nội tâm',
    promptGuide:
      'Phong cách chủ đạo: TRỮ TÌNH / PHIÊU MIỂU — câu văn mềm mại, bay bổng, giàu chất thơ trong miêu tả phong cảnh tiên cảnh, tâm cảnh và tình cảm tinh tế.',
  },
  {
    id: 'hanviet',
    label: 'Đậm Hán-Việt cổ phong',
    shortDesc: 'Trang trọng, giữ dày sắc thái Hán-Việt kinh điển',
    promptGuide:
      'Phong cách chủ đạo: CỔ PHONG ĐẬM HÁN-VIỆT — sử dụng từ Hán-Việt chọn lọc mang sắc thái trang nghiêm, cổ kính ở các đoạn tự sự, tuyên ngôn, công pháp và danh hiệu.',
  },
  {
    id: 'concise',
    label: 'Biên tập súc tích',
    shortDesc: 'Trong sáng, gọn gàng, bám sát cấu trúc nguyên tác',
    promptGuide:
      'Phong cách chủ đạo: BIÊN TẬP SÚC TÍCH — câu văn ngắn gọn, trong sáng, bám sát cấu trúc ý của nguyên tác nhưng diễn đạt thuần Việt mượt mà, dễ đọc.',
  },
];

function resolveStyleGuide(style: TranslationStyle): string {
  const normalized = style === 'literary' ? 'chinh_van' : style;
  return (
    TRANSLATION_STYLE_META.find((s) => s.id === normalized)?.promptGuide ||
    TRANSLATION_STYLE_META[0].promptGuide
  );
}

function resolvePronounGuide(mode?: PronounMode): string {
  switch (mode) {
    case 'kiem_hiep':
      return 'Xưng hô kiểu GIANG HỒ / KIẾM HIỆP: ưu tiên ta / ngươi, huynh đài / các hạ, tiểu tử / lão phu, tiền bối / vãn bối.';
    case 'linh_hoat':
      return 'Xưng hô LINH HOẠT / ĐỜI THƯỜNG HÓA: vẫn giữ ngôi kể cổ trang (hắn / nàng / y / ta / ngươi) nhưng cho phép khẩu ngữ đối đáp tự nhiên, dí dỏm theo tình huống.';
    case 'do_thi':
      return 'Xưng hô ĐÔ THỊ / HIỆN ĐẠI: sử dụng đại từ hiện đại tự nhiên (tôi, anh, em, cậu, cô ấy, ông ta) phù hợp bối cảnh thành thị/hiện đại tu chân.';
    case 'co_trang':
    default:
      return 'Xưng hô CỔ TRANG TU TIÊN CHUẨN: ta / ngươi, tại hạ / các hạ, huynh / đệ, tỷ / muội, sư tôn / đồ nhi, tiền bối / vãn bối, bản tọa, lão phu, hắn / nàng / y; tránh dùng tôi/cậu/tớ.';
  }
}

function resolveHanVietGuide(level?: HanVietLevel): string {
  switch (level) {
    case 'thuan_viet':
      return 'Mức độ Việt hóa: THUẦN VIỆT TỐI ĐA — ưu tiên dùng từ thuần Việt dễ hiểu cho động từ, tính từ và mô tả thường ngày; chỉ giữ Hán-Việt cho tên riêng, cảnh giới, tông môn, chiêu thức.';
    case 'dam_han_viet':
      return 'Mức độ Việt hóa: ĐẬM HÁN-VIỆT — tăng tỷ lệ từ Hán-Việt chọn lọc để tạo cảm giác cổ kính, uy nghiêm, nhưng vẫn phải trôi chảy đúng ngữ pháp tiếng Việt.';
    case 'can_bang':
    default:
      return 'Mức độ Việt hóa: CÂN BẰNG — kết hợp hài hòa từ thuần Việt mượt mà với thuật ngữ Hán-Việt cổ điển.';
  }
}

function resolvePacingGuide(pacing?: PacingMode): string {
  switch (pacing) {
    case 'cham_rai':
      return 'Nhịp văn: CHẬM RÃI & SÂU LẮNG — trau chuốt câu ghép uyển chuyển, khắc họa rõ không khí và nhịp thở cảnh sắc.';
    case 'nhanh_gon':
      return 'Nhịp văn: NHANH GỌN & DỨT KHOÁT — tách câu hợp lý, động từ mạnh mẽ, giữ nhịp đọc cuốn hút.';
    case 'mac_dinh':
    default:
      return 'Nhịp văn: BÁM THEO NHỊP BẢN GỐC — điều chỉnh linh hoạt giữa đoạn tự sự lắng đọng và đoạn hành động.';
  }
}

export function buildXianxiaTranslationPrompt(
  rawText: string,
  glossary: GlossaryEntry[],
  style: TranslationStyle = 'chinh_van',
  options?: {
    customRules?: string;
    previousContext?: string;
    chapterTitle?: string;
    chapterNumber?: number;
    translateChapterTitle?: boolean;
    pronounMode?: PronounMode;
    hanVietLevel?: HanVietLevel;
    pacingMode?: PacingMode;
    characterVoices?: string;
    characterPairs?: CharacterPairRule[];
    storyBible?: string;
    referenceNovelTitle?: string;
    referenceTranslatedSample?: string;
    referenceRawSample?: string;
    compactMode?: boolean;
  }
): { systemInstruction: string; prompt: string } {
  const isCompact = Boolean(options?.compactMode);
  const hasRaw = rawText.trim().length > 0;
  const mandatoryLines: string[] = [];
  const contextualLines: string[] = [];

  for (const g of glossary) {
    if (g.status === 'pending' || g.status === 'ignored') continue;
    const h = g.hanzi.trim();
    const v = g.vietnamese.trim();
    if (!h || !v) continue;
    const mode = g.mode || 'exact';
    const aliases = (g.aliases || []).map((a) => a.trim()).filter(Boolean);
    const matchesRaw =
      !hasRaw || rawText.includes(h) || aliases.some((alias) => rawText.includes(alias));

    const hintParts: string[] = [];
    if (g.category === 'Nhân Vật' && g.gender === 'nam') hintParts.push('nam');
    else if (g.category === 'Nhân Vật' && g.gender === 'nu') hintParts.push('nữ');
    if (aliases.length > 0 && aliases.some((alias) => rawText.includes(alias))) {
      hintParts.push(`bí danh: ${aliases.filter((a) => rawText.includes(a)).slice(0, 2).join('/')}`);
    }
    if (!isCompact && g.note?.trim()) hintParts.push(g.note.trim().slice(0, 60));
    const suffix = hintParts.length > 0 ? ` (${hintParts.join('; ')})` : '';

    if (isCompact) {
      if (hasRaw && matchesRaw) {
        if (mode === 'contextual') {
          contextualLines.push(`- ${h} ≈ ${v}${suffix}`);
        } else {
          mandatoryLines.push(`- ${h} => ${v}${suffix}`);
        }
      }
      continue;
    }
    if (mode === 'pinned') {
      mandatoryLines.push(`- ${h} => ${v}${suffix}`);
    } else if (matchesRaw) {
      if (mode === 'contextual') {
        contextualLines.push(`- ${h} ≈ ${v} (linh hoạt theo ngữ cảnh)${suffix}`);
      } else {
        mandatoryLines.push(`- ${h} => ${v}${suffix}`);
      }
    }
  }

  const styleGuide = resolveStyleGuide(style);
  const tuningSection = [
    resolvePronounGuide(options?.pronounMode),
    resolveHanVietGuide(options?.hanVietLevel),
    resolvePacingGuide(options?.pacingMode),
  ]
    .map((line) => `- ${line}`)
    .join('\n');

  const validPairs = (options?.characterPairs || []).filter(
    (p) => p.charA.trim() && p.charB.trim() && (p.aToB.trim() || p.bToA.trim())
  );
  const pairsBlock =
    validPairs.length > 0
      ? `\n\nMA TRẬN XƯNG HÔ CẶP NHÂN VẬT:\n${validPairs
          .map((p) => {
            const parts: string[] = [];
            if (p.aToB.trim()) parts.push(`${p.charA} gọi ${p.charB}: ${p.aToB.trim()}`);
            if (p.bToA.trim()) parts.push(`${p.charB} gọi ${p.charA}: ${p.bToA.trim()}`);
            const note = p.note?.trim() ? ` (${p.note.trim()})` : '';
            return `- ${parts.join(' | ')}${note}`;
          })
          .join('\n')}`
      : '';

  const rawVoices = options?.characterVoices?.trim() || '';
  const characterSection = rawVoices
    ? `\n\nQUY ƯỚC NHÂN VẬT & XƯNG HÔ${isCompact ? '' : ' RIÊNG CỦA TRUYỆN NÀY'}:\n${
        isCompact ? rawVoices.slice(0, 1200) : rawVoices
      }`
    : '';

  const rawBible = options?.storyBible?.trim() || '';
  const storyBibleSection = rawBible
    ? isCompact
      ? `\n\nBỐI CẢNH NGẮN (chỉ tham khảo, KHÔNG dịch lại):\n${rawBible.slice(0, 1000)}`
      : `\n\nSTORY BIBLE (TÓM TẮT BỐI CẢNH & DIỄN BIẾN GẦN NHẤT — dùng để giữ mạch truyện nhất quán, KHÔNG dịch lại):\n${rawBible}`
    : '';

  const rawCustom = options?.customRules?.trim() || '';
  const customSection = rawCustom
    ? `\n\nYÊU CẦU BỔ SUNG:\n${isCompact ? rawCustom.slice(0, 1800) : rawCustom}`
    : '';

  const glossarySection =
    mandatoryLines.length > 0
      ? `\n\nTỪ ĐIỂN BẮT BUỘC:\n${mandatoryLines.join('\n')}`
      : '';

  const contextualGlossarySection =
    contextualLines.length > 0
      ? `\n\nTỪ ĐIỂN THAM CHIẾU:\n${contextualLines.join('\n')}`
      : '';

  let referenceStyleSection = '';
  if (!isCompact && options?.referenceTranslatedSample?.trim()) {
    const refTitle = options.referenceNovelTitle?.trim() || 'Truyện mẫu';
    const rawSampleBlock = options.referenceRawSample?.trim()
      ? `[Đoạn gốc tiếng Trung của mẫu]:\n${options.referenceRawSample.trim()}\n\n`
      : '';
    referenceStyleSection = `\n\nVĂN PHONG MẪU THAM CHIẾU (từ truyện "${refTitle}"):
Hãy mô phỏng CHÍNH XÁC giọng văn, cách lựa chọn từ ngữ, độ dài câu, nhịp ngắt đoạn và khẩu khí diễn đạt của bản dịch mẫu dưới đây.
CẢNH BÁO QUAN TRỌNG: Chỉ học VĂN PHONG & KỸ THUẬT DIỄN ĐẠT; TUYỆT ĐỐI KHÔNG lấy tên nhân vật, địa danh hay tình tiết từ văn bản mẫu đưa vào bản dịch mới.
---
${rawSampleBlock}[Bản dịch mẫu cần học theo văn phong]:
${options.referenceTranslatedSample.trim()}
---`;
  }

  const compactRules = `- Dịch đầy đủ 100% sang tiếng Việt mượt mà, thuần Việt (tránh convert thô).
- Xưng hô nhất quán theo ngữ cảnh và quy ước bên dưới.
- Tuân thủ đúng từ điển thuật ngữ; tên riêng, tông môn, cảnh giới dùng âm Hán-Việt chuẩn.
- KHÔNG sót chữ Hán, KHÔNG chèn ngoặc chú thích chữ Hán, KHÔNG thêm bình luận.
- Đổi dấu câu Trung Quốc (。、「」『』《》：；！？) sang dấu câu tiếng Việt chuẩn; giữ phân đoạn gốc.`;

  const systemInstruction = isCompact
    ? `Dịch giả tiểu thuyết Trung–Việt chuyên nghiệp.
${styleGuide}
${tuningSection}
${compactRules}${storyBibleSection}${characterSection}${pairsBlock}${customSection}${glossarySection}${contextualGlossarySection}`
    : `Bạn là bậc thầy dịch giả tiểu thuyết Trung văn sang tiếng Việt.
${styleGuide}

TINH CHỈNH DIỄN ĐẠT:
${tuningSection}

QUY TẮC DỊCH THUẬT CHUYÊN NGHIỆP:
${DEFAULT_XIANXIA_MASTER_RULES}${storyBibleSection}${characterSection}${pairsBlock}${customSection}${glossarySection}${contextualGlossarySection}${referenceStyleSection}`;

  const rawPrevCtx = options?.previousContext?.trim() || '';
  const trimmedPrevCtx =
    isCompact && rawPrevCtx.length > 650
      ? (() => {
          const tail = rawPrevCtx.slice(-650);
          const breakIdx = tail.search(/[。.!?\n]/);
          return breakIdx > 0 && breakIdx < tail.length - 40 ? tail.slice(breakIdx + 1).trim() : tail.trim();
        })()
      : rawPrevCtx;

  const prevCtx = trimmedPrevCtx
    ? `[NGỮ CẢNH ĐOẠN TRƯỚC — Chỉ tham khảo xưng hô & mạch truyện, KHÔNG dịch lại]:\n${trimmedPrevCtx}\n\n`
    : '';

  const shouldTranslateTitle =
    Boolean(options?.translateChapterTitle) && Boolean(options?.chapterTitle?.trim());

  const titleHint = shouldTranslateTitle
    ? `[TIÊU ĐỀ CHƯƠNG CẦN DỊCH SANG TIẾNG VIỆT]: ${options!.chapterTitle!.trim()}
YÊU CẦU ĐỊNH DẠNG ĐẦU RA:
- Dòng đầu tiên BẮT BUỘC ghi đúng mẫu:
[TIÊU ĐỀ]: Chương ${options?.chapterNumber ?? ''}: <tên chương tiếng Việt chuẩn Hán-Việt/thuần Việt, không sót chữ Hán>
- Sau đó để 1 dòng trống rồi mới dịch phần nội dung bên dưới.\n\n`
    : options?.chapterTitle?.trim()
    ? `[TIÊU ĐỀ CHƯƠNG THAM CHIẾU]: ${options.chapterTitle.trim()}\n\n`
    : '';

  const prompt = `${prevCtx}${titleHint}[NỘI DUNG CẦN DỊCH SANG TIẾNG VIỆT]:\n${rawText}`;
  return { systemInstruction, prompt };
}

export function buildChapterTitleTranslationPrompt(params: {
  chapterNumber: number;
  rawTitle: string;
  glossary?: GlossaryEntry[];
}): { systemInstruction: string; prompt: string } {
  const glossaryLines = (params.glossary || [])
    .filter((g) => g.hanzi.trim() && g.vietnamese.trim() && params.rawTitle.includes(g.hanzi.trim()))
    .slice(0, 20)
    .map((g) => `- ${g.hanzi.trim()} => ${g.vietnamese.trim()}`);
  const glossaryHint =
    glossaryLines.length > 0 ? `\nTừ điển tham chiếu:\n${glossaryLines.join('\n')}` : '';

  const systemInstruction = `Bạn là dịch giả tiểu thuyết Tiên Hiệp chuyên nghiệp.
Nhiệm vụ: Dịch tiêu đề chương từ tiếng Trung sang tiếng Việt ngắn gọn, tự nhiên, đậm chất tiểu thuyết.
Quy tắc bắt buộc:
- Tuyệt đối không để sót chữ Hán hay ký hiệu "第...章".
- CHỈ xuất duy nhất 1 dòng theo mẫu: Chương ${params.chapterNumber}: <tên chương tiếng Việt>
- Không giải thích, không đặt trong dấu ngoặc kép.${glossaryHint}`;

  const prompt = `Tiêu đề gốc cần dịch: ${params.rawTitle.trim()}`;
  return { systemInstruction, prompt };
}

export function buildNovelTitleTranslationPrompt(params: {
  chineseTitle: string;
  currentTitle?: string;
  novelSlug?: string;
  synopsis?: string;
  glossary?: GlossaryEntry[];
}): { systemInstruction: string; prompt: string } {
  const isChapterHeading = (s?: string) =>
    /^(?:第\s*[0-9零一二三四五六七八九十百千万两]+\s*[章回节卷部篇]|(?:chương|hồi|tiết|quyển|chapter)\s*\d+)/i.test(
      (s || '').trim()
    );
  const cleanZh = params.chineseTitle.trim();
  const validZh = cleanZh && !isChapterHeading(cleanZh) ? cleanZh : '';
  const cleanCurrent = (params.currentTitle || '').trim();
  const validCurrent = cleanCurrent && !isChapterHeading(cleanCurrent) ? cleanCurrent : '';
  const slugLabel = (params.novelSlug || '')
    .trim()
    .replace(/-[0-9a-f]{4,8}$/i, '')
    .split(/[-_]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
  const source = validZh || slugLabel || validCurrent;
  const glossaryLines = (params.glossary || [])
    .filter((g) => g.hanzi.trim() && g.vietnamese.trim() && source.includes(g.hanzi.trim()))
    .slice(0, 15)
    .map((g) => `- ${g.hanzi.trim()} => ${g.vietnamese.trim()}`);
  const glossaryHint =
    glossaryLines.length > 0 ? `\nTừ điển tham chiếu:\n${glossaryLines.join('\n')}` : '';

  const systemInstruction = `Bạn là dịch giả tiểu thuyết Tiên Hiệp/Huyền Huyễn chuyên nghiệp.
Nhiệm vụ: Chuyển tên truyện tiếng Trung hoặc Pinyin không dấu sang tên truyện tiếng Việt chuẩn Hán-Việt quen thuộc, hoa mỹ và dễ nhớ (ví dụ: "荒古武神" => "Hoang Cổ Võ Thần", "Huang Gu Wu Shen" => "Hoang Cổ Võ Thần", "凡人修仙传" => "Phàm Nhân Tu Tiên Truyện").
Quy tắc bắt buộc:
- Viết hoa chữ cái đầu mỗi tiếng của tên truyện.
- Tuyệt đối không để sót chữ Hán.
- Tuyệt đối không trả về tên chương (không bắt đầu bằng "Chương ...", "Hồi ...", "Chapter ...").
- CHỈ xuất duy nhất tên truyện tiếng Việt, không kèm lời dẫn hay dấu ngoặc kép.${glossaryHint}`;

  const synopsisClean = (params.synopsis || '').trim();
  const synopsisHint =
    synopsisClean && !synopsisClean.startsWith('Nhập từ bảng chapter_raw')
      ? `\nNgữ cảnh/tóm tắt: ${synopsisClean.slice(0, 350)}`
      : '';
  const prompt = `Tên gốc cần dịch: ${source}${
    validCurrent && validCurrent !== source ? `\nTên hiện tại (tham khảo): ${validCurrent}` : ''
  }${synopsisHint}`;
  return { systemInstruction, prompt };
}

export function buildStoryBibleUpdatePrompt(params: {
  novelTitle: string;
  previousBible: string;
  chapterTitle: string;
  chapterExcerpt: string;
}): { systemInstruction: string; prompt: string } {
  const systemInstruction = `Bạn là biên tập viên quản lý hồ sơ cốt truyện (Story Bible) cho tiểu thuyết Tiên Hiệp.
Nhiệm vụ: Dựa trên Story Bible cũ và nội dung chương mới dịch, hãy viết lại một bản Story Bible cô đọng tối đa 5–7 câu tiếng Việt gồm:
- Nhân vật chính đang ở đâu, cảnh giới hiện tại và mục tiêu gần nhất.
- Các mối quan hệ, mâu thuẫn hoặc đồng minh mới xuất hiện.
- Chi tiết quan trọng cần nhớ để dịch nhất quán các chương tiếp theo.
CHỈ xuất nội dung tóm tắt thuần văn bản, không tiêu đề thừa hay markdown.`;

  const prompt = `Truyện: ${params.novelTitle}
Story Bible hiện tại:
${params.previousBible.trim() || '(Chưa có)'}

Chương mới (${params.chapterTitle}):
${params.chapterExcerpt.slice(0, 4500)}`;

  return { systemInstruction, prompt };
}

export type InlinePolishTone = 'smooth' | 'classical' | 'concise';

export function buildInlinePolishPrompt(params: {
  selectedText: string;
  tone: InlinePolishTone;
  rawReference?: string;
}): { systemInstruction: string; prompt: string } {
  const toneGuide =
    params.tone === 'classical'
      ? 'Trau chuốt đậm chất cổ phong tiên hiệp, trang nhã, hàm súc, giàu khí vận Hán-Việt.'
      : params.tone === 'concise'
      ? 'Rút gọn câu rườm rà, làm nhịp văn súc tích, gọn gàng, dứt khoát và dễ đọc.'
      : 'Chuốt lại lời văn mượt mà, tự nhiên thuần Việt, loại bỏ dấu vết dịch convert cứng nhắc nhưng giữ nguyên 100% ý nghĩa.';

  const systemInstruction = `Bạn là tổng biên tập tiểu thuyết Tiên Hiệp tiếng Việt.
Nhiệm vụ: Hiệu đính và viết mượt [ĐOẠN CẦN CHỈNH] theo hướng: ${toneGuide}
Quy tắc bắt buộc:
- Giữ nguyên tên riêng, xưng hô và sự kiện gốc; không thêm/bớt tình tiết.
- Tuyệt đối không để sót chữ Hán hay dấu câu Trung Quốc.
- CHỈ xuất duy nhất đoạn văn đã chỉnh sửa, không kèm lời dẫn, giải thích hay dấu ngoặc kép bao ngoài.`;

  const rawBlock = params.rawReference?.trim()
    ? `[NGUYÊN TÁC THAM CHIẾU NẾU CẦN]:\n${params.rawReference.trim().slice(0, 1200)}\n\n`
    : '';
  const prompt = `${rawBlock}[ĐOẠN CẦN CHỈNH]:\n${params.selectedText.trim()}`;
  return { systemInstruction, prompt };
}

/**
 * Split long raw Chinese chapter into balanced chunks by paragraph boundaries
 * so local/cloud models maintain quality without truncation.
 */
export function splitRawIntoChunks(rawText: string, maxCharsPerChunk = 3200): string[] {
  const cleaned = rawText.trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxCharsPerChunk) return [cleaned];

  const paragraphs = cleaned.split(/\n+/);
  const chunks: string[] = [];
  let current: string[] = [];
  let currentLen = 0;

  for (const para of paragraphs) {
    const pLen = para.length + 1;
    if (currentLen + pLen > maxCharsPerChunk && current.length > 0) {
      chunks.push(current.join('\n\n'));
      current = [para];
      currentLen = pLen;
    } else {
      current.push(para);
      currentLen += pLen;
    }
  }
  if (current.length > 0) {
    chunks.push(current.join('\n\n'));
  }
  return chunks;
}

export function isTimeoutError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b504\b|timeout|timed out|hết thời gian chờ|etimedout|gateway timeout|stream idle/i.test(
    msg
  );
}

/**
 * Split a chunk into two balanced halves along paragraph or sentence boundaries
 * when an upstream translation call times out. Returns null if the chunk is
 * already too short to safely subdivide further.
 */
export function splitTextForAdaptiveRetry(text: string): string[] | null {
  const cleaned = text.trim();
  if (cleaned.length <= 420) return null;

  const targetHalf = Math.max(250, Math.floor(cleaned.length * 0.52));
  let parts = splitRawIntoChunks(cleaned, targetHalf).filter((p) => p.trim().length > 0);

  if (parts.length < 2) {
    const sentences = cleaned
      .split(/(?<=[。！？；.!?;])\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentences.length >= 2) {
      const mid = Math.floor(cleaned.length / 2);
      let bestIdx = 1;
      let acc = sentences[0].length;
      let bestDist = Math.abs(acc - mid);
      for (let idx = 1; idx < sentences.length; idx++) {
        acc += sentences[idx].length;
        const dist = Math.abs(acc - mid);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = idx + 1;
        }
      }
      const left = sentences.slice(0, bestIdx).join('').trim();
      const right = sentences.slice(bestIdx).join('').trim();
      if (left && right) {
        parts = [left, right];
      }
    }
  }

  if (parts.length < 2) {
    const mid = Math.floor(cleaned.length / 2);
    const left = cleaned.slice(0, mid).trim();
    const right = cleaned.slice(mid).trim();
    if (!left || !right) return null;
    parts = [left, right];
  }

  if (parts.length > 2) {
    const midChar = cleaned.length / 2;
    let acc = 0;
    const leftGroup: string[] = [];
    const rightGroup: string[] = [];
    for (const part of parts) {
      if (leftGroup.length === 0 || acc + part.length / 2 < midChar) {
        leftGroup.push(part);
        acc += part.length;
      } else {
        rightGroup.push(part);
      }
    }
    if (leftGroup.length > 0 && rightGroup.length > 0) {
      parts = [leftGroup.join('\n\n'), rightGroup.join('\n\n')];
    }
  }

  if (parts.length < 2 || parts.some((p) => p.length >= cleaned.length)) {
    return null;
  }
  return parts;
}

export function buildHanziPatchPrompt(
  fullText: string,
  groups: HanziGroup[],
  glossary: GlossaryEntry[]
): { systemInstruction: string; prompt: string } {
  const glossaryLines = glossary
    .filter((g) => g.hanzi.trim() && g.vietnamese.trim())
    .map((g) => `- ${g.hanzi} => ${g.vietnamese}`)
    .join('\n');

  const hanziItems = groups
    .filter((g) => g.kind === 'hanzi')
    .slice(0, 60)
    .map(
      (g, i) =>
        `${i + 1}. "${g.text}" (Ngữ cảnh: "...${g.sampleBefore}[${g.text}]${g.sampleAfter}...")`
    )
    .join('\n');

  const systemInstruction = `Bạn là biên tập viên rà soát lỗi sót chữ Hán trong bản dịch truyện Tiên Hiệp tiếng Việt.
Nhiệm vụ: Với mỗi cụm chữ Hán bị sót được liệt kê kèm ngữ cảnh câu tiếng Việt, hãy trả về đúng phần dịch tiếng Việt tự nhiên nhất (đúng viết hoa nếu là tên riêng/đầu câu, đúng văn phong tu tiên) để thay thế trực tiếp vào vị trí ngoặc vuông [ ] sao cho câu văn trôi chảy hoàn hảo.
CHỈ trả về JSON hợp lệ dạng mảng:
[{"hanzi": "cụm chữ gốc", "vietnamese": "từ thay thế tiếng Việt"}]
Không kèm markdown backticks hay giải thích ngoài JSON.${
    glossaryLines ? `\n\nTham khảo từ điển hiện có:\n${glossaryLines}` : ''
  }`;

  const prompt = `Đoạn văn tham chiếu:\n${fullText.slice(0, 3000)}\n\nDanh sách cụm chữ Hán còn sót cần dịch thay thế:\n${hanziItems}`;
  return { systemInstruction, prompt };
}

export function buildContextualParagraphRepairPrompt(params: {
  prevParagraph: string;
  targetParagraph: string;
  nextParagraph: string;
  glossary: GlossaryEntry[];
}): { systemInstruction: string; prompt: string } {
  const { prevParagraph, targetParagraph, nextParagraph, glossary } = params;
  const glossaryLines = glossary
    .filter((g) => g.hanzi.trim() && g.vietnamese.trim())
    .map((g) => `- ${g.hanzi} => ${g.vietnamese}`)
    .join('\n');

  const systemInstruction = `Bạn là tổng biên tập chuyên hiệu đính bản dịch tiểu thuyết Tiên Hiệp tiếng Việt.
Nhiệm vụ của bạn:
1. Đọc kỹ [ĐOẠN TRƯỚC] và [ĐOẠN SAU] để nắm chính xác mạch truyện, ngữ cảnh, xưng hô và văn phong.
2. Dựa trên ngữ cảnh đó, dịch lại và hiệu đính toàn bộ [ĐOẠN CẦN SỬA] sang tiếng Việt Tiên Hiệp tự nhiên, mượt mà, đảm bảo dịch sạch 100% mọi chữ Trung Quốc và chuyển đổi toàn bộ dấu câu Trung Quốc (。、「」『』) còn sót lại.
3. QUY TẮC NGOẶC CHÚ THÍCH: Nếu trong [ĐOẠN CẦN SỬA] có chữ Hán kèm ngoặc tròn giải thích phía sau (ví dụ: "韩松剑 ( Kiếm Hàn Sương )"), hãy bỏ hoàn toàn phần ngoặc tròn đó, chỉ dịch phần chữ Hán tương ứng sang tiếng Việt sao cho câu văn liền mạch tự nhiên, tuyệt đối không lặp lại hay giữ nguyên ngoặc chú thích.
4. CHỈ xuất duy nhất nội dung [ĐOẠN CẦN SỬA] sau khi đã dịch hoàn chỉnh. KHÔNG in lại [ĐOẠN TRƯỚC], KHÔNG in lại [ĐOẠN SAU], KHÔNG thêm tiêu đề, nhãn hay giải thích.${
    glossaryLines
      ? `\n\nTừ điển thuật ngữ ưu tiên:\n${glossaryLines}`
      : ''
  }`;

  const prompt = `[ĐOẠN TRƯỚC]
${prevParagraph || '(Không có — đây là đoạn đầu chương)'}

[ĐOẠN CẦN SỬA]
${targetParagraph}

[ĐOẠN SAU]
${nextParagraph || '(Không có — đây là đoạn cuối chương)'}`;

  return { systemInstruction, prompt };
}

export interface BatchedRepairItem {
  paragraphIndex: number;
  prevParagraph: string;
  targetParagraph: string;
  nextParagraph: string;
}

/**
 * Pack all paragraphs with leftover Hanzi in a chapter into ONE AI call to avoid up to 12x RPD drain.
 */
export function buildBatchedParagraphRepairPrompt(params: {
  items: BatchedRepairItem[];
  glossary: GlossaryEntry[];
}): { systemInstruction: string; prompt: string } {
  const { items, glossary } = params;
  const combinedTarget = items.map((it) => it.targetParagraph).join('\n');
  const glossaryLines = glossary
    .filter((g) => g.hanzi.trim() && g.vietnamese.trim() && combinedTarget.includes(g.hanzi.trim()))
    .slice(0, 80)
    .map((g) => `- ${g.hanzi} => ${g.vietnamese}`)
    .join('\n');

  const systemInstruction = `Bạn là tổng biên tập hiệu đính tiểu thuyết Tiên Hiệp tiếng Việt.
Nhiệm vụ: Dịch lại & hiệu đính sạch 100% chữ Hán / dấu câu Trung Quốc (。、「」『』) cho từng đoạn [CẦN SỬA] bên dưới.
Quy tắc bắt buộc:
- Nếu có chữ Hán kèm ngoặc tròn giải thích phía sau, hãy bỏ ngoặc tròn và dịch mượt tự nhiên.
- Giữ nguyên giọng văn, xưng hô theo [TRƯỚC]/[SAU] (chỉ đọc tham khảo, KHÔNG in lại).
- BẮT BUỘC trả về đúng thẻ phân tách cho từng mục theo thứ tự:
<<<SEG_0>>>
(bản sửa của đoạn 0)
<<<END_0>>>
<<<SEG_1>>>
...
- KHÔNG thêm bình luận, KHÔNG bọc markdown backticks.${
    glossaryLines ? `\n\nTừ điển ưu tiên:\n${glossaryLines}` : ''
  }`;

  const prompt = items
    .map((it, idx) => {
      const prevShort = it.prevParagraph ? it.prevParagraph.slice(-220) : '(đầu chương)';
      const nextShort = it.nextParagraph ? it.nextParagraph.slice(0, 220) : '(cuối chương)';
      return `=== MỤC ${idx} ===\n[TRƯỚC]: ${prevShort}\n[CẦN SỬA]: ${it.targetParagraph}\n[SAU]: ${nextShort}`;
    })
    .join('\n\n');

  return { systemInstruction, prompt };
}

export function parseBatchedParagraphRepairResponse(
  rawText: string,
  expectedCount: number
): Map<number, string> {
  const out = new Map<number, string>();
  const cleaned = (rawText || '')
    .replace(/^```[\w]*\n?/i, '')
    .replace(/\n?```$/i, '')
    .trim();
  for (let i = 0; i < expectedCount; i++) {
    const re = new RegExp(`<<<\\s*SEG_${i}\\s*>>>([\\s\\S]*?)<<<\\s*END_${i}\\s*>>>`, 'i');
    const m = cleaned.match(re);
    if (m && m[1].trim()) {
      out.set(i, m[1].replace(/^\[CẦN SỬA\]\s*:?\s*/i, '').trim());
    }
  }
  return out;
}

export interface PackedChapterInput {
  id: string;
  number: number;
  title: string;
  rawText: string;
  translateTitle: boolean;
}

/**
 * Pack 2–3 short consecutive chapters into ONE request using explicit delimiters to cut RPD by 2–3x.
 */
export function buildPackedChaptersPrompt(
  chapters: PackedChapterInput[],
  glossary: GlossaryEntry[],
  style: TranslationStyle,
  options?: {
    customRules?: string;
    characterVoices?: string;
    characterPairs?: CharacterPairRule[];
    storyBible?: string;
    pronounMode?: PronounMode;
    hanVietLevel?: HanVietLevel;
    pacingMode?: PacingMode;
    previousContext?: string;
    compactMode?: boolean;
  }
): { systemInstruction: string; prompt: string } {
  const combinedRaw = chapters.map((c) => `${c.title}\n${c.rawText}`).join('\n\n');
  const base = buildXianxiaTranslationPrompt(combinedRaw, glossary, style, {
    ...options,
    translateChapterTitle: false,
    chapterTitle: undefined,
    chapterNumber: undefined,
    compactMode: options?.compactMode ?? true,
  });

  const formatSpec = chapters
    .map((c, idx) => {
      const n = idx + 1;
      const titleLine = c.translateTitle
        ? `[TIÊU ĐỀ]: Chương ${c.number}: <tên chương tiếng Việt không sót chữ Hán>\n\n`
        : '';
      return `<<<CHUONG_${n}>>>\n${titleLine}<bản dịch đầy đủ chương ${c.number}>\n<<<HET_CHUONG_${n}>>>`;
    })
    .join('\n\n');

  const systemInstruction = `${base.systemInstruction}

CHẾ ĐỘ GỘP CHƯƠNG (BATCH PACK — ${chapters.length} CHƯƠNG):
Bạn PHẢI dịch đầy đủ 100% cả ${chapters.length} chương theo đúng thứ tự, KHÔNG rút gọn, KHÔNG bỏ sót đoạn nào.
Giữ mạch xưng hô và bối cảnh nhất quán liền mạch từ chương đầu đến chương cuối.
Định dạng đầu ra BẮT BUỘC đúng các thẻ phân tách sau (không thêm lời dẫn ngoài thẻ):
${formatSpec}`;

  const prevCtx = options?.previousContext?.trim()
    ? `[NGỮ CẢNH CHƯƠNG TRƯỚC — Chỉ tham khảo, KHÔNG dịch lại]:\n${options.previousContext.trim().slice(-650)}\n\n`
    : '';

  const body = chapters
    .map(
      (c, idx) =>
        `<<<CHUONG_${idx + 1}>>>\n[TIÊU ĐỀ GỐC CHƯƠNG ${c.number}]: ${c.title}\n[NỘI DUNG]:\n${c.rawText.trim()}\n<<<HET_CHUONG_${idx + 1}>>>`
    )
    .join('\n\n');

  return { systemInstruction, prompt: `${prevCtx}${body}` };
}

export function parsePackedChaptersResponse(
  rawText: string,
  expectedCount: number
): Array<string | null> {
  const cleaned = (rawText || '')
    .replace(/^```[\w]*\n?/i, '')
    .replace(/\n?```$/i, '')
    .trim();
  const results: Array<string | null> = new Array(expectedCount).fill(null);

  for (let i = 0; i < expectedCount; i++) {
    const n = i + 1;
    const exactRe = new RegExp(
      `<<<\\s*(?:CHUONG|CHƯƠNG)_${n}\\s*>>>([\\s\\S]*?)<<<\\s*(?:HET|HẾT)_(?:CHUONG|CHƯƠNG)_${n}\\s*>>>`,
      'i'
    );
    const match = cleaned.match(exactRe);
    if (match && match[1].trim()) {
      results[i] = match[1].trim();
      continue;
    }
    // Slight fallback if closing tag was omitted before the next opening tag
    if (i < expectedCount - 1) {
      const nextRe = new RegExp(
        `<<<\\s*(?:CHUONG|CHƯƠNG)_${n}\\s*>>>([\\s\\S]*?)<<<\\s*(?:CHUONG|CHƯƠNG)_${n + 1}\\s*>>>`,
        'i'
      );
      const nextMatch = cleaned.match(nextRe);
      if (nextMatch && nextMatch[1].trim()) {
        results[i] = nextMatch[1].replace(/<<<\s*(?:HET|HẾT)_[^>]+>>>\s*$/i, '').trim();
      }
    }
  }
  return results;
}

export function buildGlossarySuggestionPrompt(
  terms: Array<{ term: string; hanzi?: string; groupLabel: string }>,
  novelTitle?: string
): { systemInstruction: string; prompt: string } {
  const listText = terms
    .slice(0, 15)
    .map(
      (t, i) =>
        `${i + 1}. term="${t.term}"${t.hanzi ? `, hanzi="${t.hanzi}"` : ''} (Loại gợi ý: ${t.groupLabel})`
    )
    .join('\n');

  const systemInstruction = `Bạn là chuyên gia từ điển Hán-Việt và biên tập tiểu thuyết Tiên Hiệp / Huyền Huyễn.
Nhiệm vụ: Với mỗi mục thuật ngữ / tên riêng / cảnh giới được liệt kê, hãy trả về đúng cặp:
- "term": giữ nguyên chuỗi "term" đầu vào để đối chiếu
- "hanzi": chữ Hán giản thể tương ứng chuẩn xác nhất (nếu đầu vào đã có chữ Hán thì giữ nguyên hoặc chuẩn hóa)
- "vietnamese": tên/thuật ngữ tiếng Việt Hán-Việt chuẩn xác, viết hoa đúng quy tắc tên riêng
- "category": chọn đúng 1 trong 5 giá trị: "Cảnh Giới", "Nhân Vật", "Tông Môn", "Công Pháp", "Khác"

CHỈ trả về mảng JSON hợp lệ (không kèm markdown backticks hay văn bản thừa):
[{"term": "...", "hanzi": "...", "vietnamese": "...", "category": "..."}]`;

  const prompt = `${
    novelTitle ? `Ngữ cảnh tác phẩm: "${novelTitle}"\n\n` : ''
  }Danh sách cần gợi ý từ điển:\n${listText}`;

  return { systemInstruction, prompt };
}

export interface RawExtractedTerm {
  hanzi: string;
  vietnamese: string;
  category: GlossaryEntry['category'];
  note?: string;
}

export function buildRawTermExtractionPrompt(
  rawExcerpt: string,
  existingGlossary: GlossaryEntry[],
  novelTitle?: string
): { systemInstruction: string; prompt: string } {
  const existingHanziList = existingGlossary
    .map((g) => g.hanzi.trim())
    .filter(Boolean)
    .slice(0, 120)
    .join(', ');

  const systemInstruction = `Bạn là chuyên gia biên tập và dịch giả tiểu thuyết Tiên Hiệp / Huyền Huyễn Trung - Việt.
Nhiệm vụ: Đọc đoạn văn bản tiếng Trung gốc (Raw) bên dưới và rút trích các TÊN RIÊNG & THUẬT NGỮ quan trọng cần cố định trước khi dịch hàng loạt (nhân vật, cảnh giới tu luyện, tông môn/thế lực, công pháp/chiêu thức, địa danh/pháp bảo nổi bật).

Quy tắc bắt buộc:
- Chỉ lấy các từ xuất hiện rõ ràng trong đoạn Raw bên dưới.
- Bỏ qua các từ đã có trong danh sách từ điển hiện tại (nếu có).
- Tối đa 25 mục quan trọng nhất.
- "hanzi": giữ đúng chữ Hán gốc.
- "vietnamese": chuyển âm Hán-Việt chuẩn xác, viết hoa đúng quy tắc tên riêng.
- "category": chọn đúng 1 trong 5 giá trị: "Nhân Vật", "Cảnh Giới", "Tông Môn", "Công Pháp", "Khác".
- "note": ghi chú ngắn 3-6 từ (ví dụ "đệ tử ngoại môn", "tầng 3").

CHỈ trả về mảng JSON hợp lệ (không kèm markdown backticks hay văn bản thừa):
[{"hanzi": "...", "vietnamese": "...", "category": "Nhân Vật", "note": "..."}]`;

  const prompt = `${novelTitle ? `Tác phẩm: "${novelTitle}"\n` : ''}${
    existingHanziList ? `Đã có sẵn trong từ điển (bỏ qua): ${existingHanziList}\n` : ''
  }\nVăn bản Raw cần rút trích:\n${rawExcerpt.slice(0, 9000)}`;

  return { systemInstruction, prompt };
}

export function parseRawTermExtractionResponse(text: string): RawExtractedTerm[] {
  const cleaned = text
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start < 0 || end <= start) {
    throw new Error('AI không trả về danh sách JSON hợp lệ. Hãy thử lại.');
  }
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error('Định dạng JSON trả về không phải danh sách.');
  }
  const validCategories = new Set<GlossaryEntry['category']>([
    'Nhân Vật',
    'Cảnh Giới',
    'Tông Môn',
    'Công Pháp',
    'Khác',
  ]);
  const seen = new Set<string>();
  const out: RawExtractedTerm[] = [];
  for (const row of parsed) {
    if (!row || typeof row !== 'object') continue;
    const obj = row as Record<string, unknown>;
    const hanzi = typeof obj.hanzi === 'string' ? obj.hanzi.trim() : '';
    const vietnamese = typeof obj.vietnamese === 'string' ? obj.vietnamese.trim() : '';
    if (!hanzi || !vietnamese || seen.has(hanzi)) continue;
    seen.add(hanzi);
    const rawCat = typeof obj.category === 'string' ? obj.category.trim() : 'Khác';
    const category: GlossaryEntry['category'] = validCategories.has(
      rawCat as GlossaryEntry['category']
    )
      ? (rawCat as GlossaryEntry['category'])
      : 'Khác';
    const note = typeof obj.note === 'string' ? obj.note.trim().slice(0, 60) : undefined;
    out.push({ hanzi, vietnamese, category, note });
    if (out.length >= 30) break;
  }
  return out;
}

const roundRobinCursor: Record<'gemini' | 'xingchi', number> = {
  gemini: 0,
  xingchi: 0,
};

function pickRoundRobinStartIndex(
  list: Array<{ status: GeminiKeyItem['status']; masked: string }>,
  provider: 'gemini' | 'xingchi',
  explicitOffset?: number
): number {
  if (list.length <= 1) return 0;
  const now = Date.now();
  const healthyIndices: number[] = [];
  const readyIndices: number[] = [];
  list.forEach((k, idx) => {
    if (k.status === 'active' || k.status === 'ready') {
      readyIndices.push(idx);
      if (getActiveCooldownUntil(provider, k.masked) <= now) {
        healthyIndices.push(idx);
      }
    }
  });
  const pool = healthyIndices.length > 0 ? healthyIndices : readyIndices;
  if (pool.length === 0) return 0;
  const seq =
    typeof explicitOffset === 'number' && Number.isFinite(explicitOffset)
      ? Math.max(0, Math.floor(explicitOffset))
      : roundRobinCursor[provider]++;
  return pool[seq % pool.length];
}

function prepareVaultDispatch(
  items: GeminiKeyItem[],
  provider: 'gemini' | 'xingchi',
  startIndexOffset?: number
): {
  keys: string[];
  startIndex: number;
  mapAttempts: (attempts?: KeyAttemptLog[]) => KeyAttemptLog[] | undefined;
} {
  // Only include legacy unmigrated local keys that still hold a plaintext key in browser.
  // DB-stored keys (source === 'db') have no plaintext on client and are loaded directly by server.
  const filtered = items
    .map((item, origIndex) => ({ item, origIndex }))
    .filter(
      ({ item }) =>
        item.source !== 'db' &&
        item.status !== 'invalid' &&
        item.status !== 'isolated' &&
        !isKeyIsolatedLocal(provider, item.masked) &&
        typeof item.key === 'string' &&
        item.key.trim().length > 0
    );

  // If keys are stored strictly in DB vault, rotate across non-invalid/non-isolated DB entries by startIndex.
  const dbCount = items.filter(
    (item) =>
      item.source === 'db' &&
      item.status !== 'invalid' &&
      item.status !== 'isolated' &&
      !isKeyIsolatedLocal(provider, item.masked)
  ).length;
  const startIndex =
    filtered.length > 0
      ? pickRoundRobinStartIndex(
          filtered.map(({ item }) => item),
          provider,
          startIndexOffset
        )
      : dbCount > 1
      ? (typeof startIndexOffset === 'number' && Number.isFinite(startIndexOffset)
          ? Math.max(0, Math.floor(startIndexOffset))
          : roundRobinCursor[provider]++) % dbCount
      : 0;

  return {
    keys: filtered.map(({ item }) => (item.key || '').trim()),
    startIndex,
    mapAttempts: (attempts?: KeyAttemptLog[]) => {
      if (!attempts) return undefined;
      return attempts.map((a) => ({
        ...a,
        provider: a.provider || provider,
        index:
          a.source === 'vault' && a.index >= 0 && a.index < filtered.length
            ? filtered[a.index].origIndex
            : a.index,
      }));
    },
  };
}

export interface AICompletionOptions {
  preferredSlot?: AIModelSlot;
  startIndexOffset?: number;
  skipFallback?: boolean;
  signal?: AbortSignal;
}

async function callGeminiWithModel(
  prompt: string,
  systemInstruction: string,
  config: AIConfig,
  modelName: string,
  startIndexOffset?: number
): Promise<AICompletionResult> {
  const localCache = getLocalKeyCache();
  const cachedGemini = (localCache?.geminiKeys || []).filter(
    (k) =>
      k.status !== 'invalid' &&
      k.status !== 'isolated' &&
      !isKeyIsolatedLocal('gemini', k.masked) &&
      k.key.trim().length > 0
  );
  const useLocalFastPath = cachedGemini.length > 0;
  const dispatch = useLocalFastPath
    ? {
        keys: cachedGemini.map((k) => k.key.trim()),
        startIndex: pickRoundRobinStartIndex(cachedGemini, 'gemini', startIndexOffset),
        mapAttempts: (attempts?: KeyAttemptLog[]) => attempts,
      }
    : prepareVaultDispatch(config.geminiKeys, 'gemini', startIndexOffset);

  const reqStart = Date.now();
  const res = await fetch('/api/ai/gemini', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      prompt,
      systemInstruction,
      model: modelName,
      apiKeys: dispatch.keys,
      startIndex: dispatch.startIndex,
      skipDbVault: useLocalFastPath,
    }),
  });

  const data = await safeReadJson<{
    text?: string;
    error?: string;
    code?: string;
    errorCode?: string;
    model?: string;
    latencyMs?: number;
    usedKeyIndex?: number;
    keyAttempts?: KeyAttemptLog[];
  }>(res, `Gemini (${modelName})`);

  const elapsed = typeof data.latencyMs === 'number' ? data.latencyMs : Date.now() - reqStart;
  const mappedAttempts = dispatch.mapAttempts(data.keyAttempts);
  updateLocalCacheFromAttempts('gemini', useLocalFastPath ? data.keyAttempts : mappedAttempts);

  if (!res.ok) {
    recordModelCallStat({
      provider: 'gemini',
      model: modelName,
      ok: false,
      latencyMs: elapsed,
      rateLimited:
        res.status === 429 ||
        data.errorCode === 'QUOTA_EXHAUSTED' ||
        data.errorCode === 'RATE_LIMITED_RPM',
    });
    handleIfAdminAuthFailure(res.status, data);
    const err = new Error(data.error || `Gemini lỗi HTTP ${res.status}`) as Error & {
      keyAttempts?: KeyAttemptLog[];
    };
    err.keyAttempts = mappedAttempts;
    throw err;
  }

  recordModelCallStat({
    provider: 'gemini',
    model: data.model || modelName,
    ok: true,
    latencyMs: elapsed,
  });

  return {
    text: data.text ?? '',
    provider: 'gemini',
    model: data.model || modelName,
    usedKeyIndex: data.usedKeyIndex,
    keyAttempts: mappedAttempts,
  };
}

async function callXingchiWithModel(
  prompt: string,
  systemInstruction: string,
  config: AIConfig,
  modelName: string,
  startIndexOffset?: number
): Promise<AICompletionResult> {
  const localCache = getLocalKeyCache();
  const cachedXingchi = (localCache?.xingchiKeys || []).filter(
    (k) =>
      k.status !== 'invalid' &&
      k.status !== 'isolated' &&
      !isKeyIsolatedLocal('xingchi', k.masked) &&
      k.key.trim().length > 0
  );
  const useLocalFastPath = cachedXingchi.length > 0;
  const dispatch = useLocalFastPath
    ? {
        keys: cachedXingchi.map((k) => k.key.trim()),
        startIndex: pickRoundRobinStartIndex(cachedXingchi, 'xingchi', startIndexOffset),
        mapAttempts: (attempts?: KeyAttemptLog[]) => attempts,
      }
    : prepareVaultDispatch(config.xingchi.apiKeys || [], 'xingchi', startIndexOffset);

  const hasDbXingchiKeys =
    !useLocalFastPath && (config.xingchi.apiKeys || []).some((k) => k.source === 'db');

  const reqStart = Date.now();
  const res = await fetch('/api/ai/xingchi', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      prompt,
      systemInstruction,
      baseUrl: config.xingchi.baseUrl,
      model: modelName,
      wireApi: config.xingchi.wireApi,
      stream: config.xingchi.stream ?? true,
      reasoningEffort: config.xingchi.reasoningEffort ?? 'auto',
      bearerToken:
        !useLocalFastPath && !hasDbXingchiKeys && dispatch.keys.length === 0
          ? config.xingchi.bearerToken
          : '',
      apiKeys: dispatch.keys,
      startIndex: dispatch.startIndex,
      httpHeaders: config.xingchi.httpHeaders,
      skipDbVault: useLocalFastPath,
    }),
  });

  const data = await safeReadJson<{
    text?: string;
    error?: string;
    code?: string;
    errorCode?: string;
    model?: string;
    latencyMs?: number;
    usedKeyIndex?: number;
    keyAttempts?: KeyAttemptLog[];
  }>(res, `XingchiAPI (${modelName})`);

  const elapsed = typeof data.latencyMs === 'number' ? data.latencyMs : Date.now() - reqStart;
  const mappedAttempts = dispatch.mapAttempts(data.keyAttempts);
  updateLocalCacheFromAttempts('xingchi', useLocalFastPath ? data.keyAttempts : mappedAttempts);

  if (!res.ok) {
    recordModelCallStat({
      provider: 'xingchi',
      model: modelName,
      ok: false,
      latencyMs: elapsed,
      rateLimited:
        res.status === 429 ||
        data.errorCode === 'QUOTA_EXHAUSTED' ||
        data.errorCode === 'RATE_LIMITED_RPM',
    });
    handleIfAdminAuthFailure(res.status, data);
    const err = new Error(data.error || `XingchiAPI lỗi HTTP ${res.status}`) as Error & {
      keyAttempts?: KeyAttemptLog[];
    };
    err.keyAttempts = mappedAttempts;
    throw err;
  }

  recordModelCallStat({
    provider: 'xingchi',
    model: data.model || modelName,
    ok: true,
    latencyMs: elapsed,
  });

  return {
    text: data.text ?? '',
    provider: 'xingchi',
    model: data.model || modelName,
    usedKeyIndex: data.usedKeyIndex,
    keyAttempts: mappedAttempts,
  };
}

const indexTranslateLimiter = {
  active: 0,
  limit: 3,
  configuredMax: 3,
  adaptive: true,
  consecutiveOk: 0,
  queue: [] as Array<() => void>,
};

function configureIndexTranslateLimiter(cfg: IndexTranslateConfig): void {
  const desired = Math.min(8, Math.max(1, Math.round(cfg.maxConcurrency ?? 3)));
  const adaptive = cfg.adaptiveThrottle !== false;
  if (desired !== indexTranslateLimiter.configuredMax || adaptive !== indexTranslateLimiter.adaptive) {
    indexTranslateLimiter.configuredMax = desired;
    indexTranslateLimiter.adaptive = adaptive;
    indexTranslateLimiter.limit = desired;
    indexTranslateLimiter.consecutiveOk = 0;
  } else if (!adaptive) {
    indexTranslateLimiter.limit = desired;
  }
}

function acquireIndexTranslateSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Đã hủy dịch.', 'AbortError'));
  }
  if (indexTranslateLimiter.active < indexTranslateLimiter.limit) {
    indexTranslateLimiter.active++;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const start = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      indexTranslateLimiter.active++;
      resolve();
    };
    const onAbort = () => {
      const idx = indexTranslateLimiter.queue.indexOf(start);
      if (idx >= 0) indexTranslateLimiter.queue.splice(idx, 1);
      reject(new DOMException('Đã hủy dịch.', 'AbortError'));
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    indexTranslateLimiter.queue.push(start);
  });
}

function drainIndexTranslateQueue(): void {
  while (
    indexTranslateLimiter.active < indexTranslateLimiter.limit &&
    indexTranslateLimiter.queue.length > 0
  ) {
    const next = indexTranslateLimiter.queue.shift();
    next?.();
  }
}

function releaseIndexTranslateSlot(outcome: 'ok' | 'backpressure' | 'error'): void {
  indexTranslateLimiter.active = Math.max(0, indexTranslateLimiter.active - 1);
  if (indexTranslateLimiter.adaptive) {
    if (outcome === 'backpressure') {
      indexTranslateLimiter.consecutiveOk = 0;
      if (indexTranslateLimiter.limit > 1) {
        indexTranslateLimiter.limit -= 1;
      }
    } else if (outcome === 'ok') {
      indexTranslateLimiter.consecutiveOk += 1;
      if (
        indexTranslateLimiter.consecutiveOk >= 4 &&
        indexTranslateLimiter.limit < indexTranslateLimiter.configuredMax
      ) {
        indexTranslateLimiter.limit += 1;
        indexTranslateLimiter.consecutiveOk = 0;
      }
    }
  } else {
    indexTranslateLimiter.limit = indexTranslateLimiter.configuredMax;
  }
  drainIndexTranslateQueue();
}

export function isAbortError(err: unknown): boolean {
  if (err instanceof DOMException && err.name === 'AbortError') return true;
  if (err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError') return true;
  return false;
}

export interface IndexTranslateBenchmarkResult {
  testedAt: number;
  model: string;
  singleLatencyMs: number;
  singleTokPerSec: number;
  parallelWallMs: number;
  parallelOkCount: number;
  parallelTotal: number;
  speedupRatio: number;
  recommendedPresetId: IndexTranslatePresetId;
  summary: string;
}

export async function runIndexTranslateBenchmark(
  config: AIConfig
): Promise<IndexTranslateBenchmarkResult> {
  const norm = normalizeIndexTranslateConfig(config.indexTranslate);
  const sampleText =
    '林玄回到洞府後，立刻取出方才從執事堂領取的靈石。只見十塊晶瑩剔透的玉石靜靜躺在掌心之中，內部靈光流轉，隱隱透出一股精純至極的靈氣。他輕聲自語，眼中閃過一抹喜色。一塊中品靈石相當於一百塊下品靈石，對於如今剛突破至煉氣九層的他而言，簡直是雪中送炭。他盤膝坐下，雙手各握一塊靈石，緩緩運轉體內功法，靈氣湧入丹田，修為穩步攀升。';
  const prompt = `[NỘI DUNG CẦN DỊCH SANG TIẾNG VIỆT]:\n${sampleText}`;
  const sys = 'Dịch giả tiểu thuyết Trung–Việt chuyên nghiệp. Chỉ xuất bản dịch tiếng Việt mượt mà.';

  const singleStart = Date.now();
  const singleRes = await fetch('/api/ai/index-translate', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      prompt,
      systemInstruction: sys,
      baseUrl: norm.baseUrl,
      model: norm.model,
      apiKey: norm.apiKey.trim(),
      temperature: norm.temperature,
      maxTokensFactor: norm.maxTokensFactor,
      topP: norm.topP,
      repetitionPenalty: norm.repetitionPenalty,
      disableThinking: norm.disableThinking,
      timeoutSec: norm.timeoutSec,
    }),
  });
  const singleData = await safeReadJson<{
    text?: string;
    error?: string;
    latencyMs?: number;
    estimatedTokPerSec?: number;
  }>(singleRes, 'Benchmark Index-Translate');
  if (!singleRes.ok) {
    throw new Error(singleData.error || `Lỗi benchmark HTTP ${singleRes.status}`);
  }
  const singleLatencyMs =
    typeof singleData.latencyMs === 'number' ? singleData.latencyMs : Date.now() - singleStart;
  const approxTok = Math.max(1, Math.round((singleData.text || '').length / 3.6));
  const singleTokPerSec =
    typeof singleData.estimatedTokPerSec === 'number' && singleData.estimatedTokPerSec > 0
      ? singleData.estimatedTokPerSec
      : Number(((approxTok * 1000) / Math.max(1, singleLatencyMs)).toFixed(1));

  // Run 3 parallel samples to check real vLLM batching headroom
  const parallelTotal = 3;
  const pStart = Date.now();
  const pResults = await Promise.allSettled(
    Array.from({ length: parallelTotal }, () =>
      fetch('/api/ai/index-translate', {
        method: 'POST',
        headers: buildAdminJsonHeaders(),
        body: JSON.stringify({
          prompt,
          systemInstruction: sys,
          baseUrl: norm.baseUrl,
          model: norm.model,
          apiKey: norm.apiKey.trim(),
          temperature: norm.temperature,
          maxTokensFactor: norm.maxTokensFactor,
          topP: norm.topP,
          repetitionPenalty: norm.repetitionPenalty,
          disableThinking: norm.disableThinking,
          timeoutSec: norm.timeoutSec,
        }),
      }).then((r) => r.ok)
    )
  );
  const parallelWallMs = Date.now() - pStart;
  const parallelOkCount = pResults.filter((r) => r.status === 'fulfilled' && r.value).length;
  const speedupRatio = Number(
    ((singleLatencyMs * Math.max(1, parallelOkCount)) / Math.max(1, parallelWallMs)).toFixed(2)
  );

  const isPublic = isBilibiliPublicIndexTranslate(norm.baseUrl);
  let recommendedPresetId: IndexTranslatePresetId = 'balanced';
  let summary = '';
  if (!isPublic) {
    recommendedPresetId = 'self_host';
    summary = `Server tự host phản hồi ${(singleLatencyMs / 1000).toFixed(1)}s (~${singleTokPerSec} tok/s), batch song song ${parallelOkCount}/${parallelTotal} thành công — khuyên dùng preset "Tự host GPU".`;
  } else if (parallelOkCount === parallelTotal && singleLatencyMs <= 9000) {
    recommendedPresetId = 'literary';
    summary = `Server Bilibili đang rất thoáng (${(singleLatencyMs / 1000).toFixed(1)}s/mảnh, ~${singleTokPerSec} tok/s, tăng tốc batch ${speedupRatio}×) — có thể dùng "Văn phong mượt" hoặc "Cân bằng".`;
  } else if (parallelOkCount === parallelTotal && singleLatencyMs <= 19000) {
    recommendedPresetId = 'balanced';
    summary = `Tốc độ ổn định (${(singleLatencyMs / 1000).toFixed(1)}s/mảnh, ~${singleTokPerSec} tok/s, tăng tốc song song ${speedupRatio}×) — khuyên dùng preset "Cân bằng" (350 chữ · 3 luồng).`;
  } else {
    recommendedPresetId = 'speed';
    summary = `Server đang hơi chậm/nghẽn (${(singleLatencyMs / 1000).toFixed(1)}s/mảnh, song song ${parallelOkCount}/${parallelTotal} OK) — nên chuyển sang "Siêu tốc" (Index-Translate-2B, 300 chữ) hoặc bật Model Phụ Gemini.`;
  }

  return {
    testedAt: Date.now(),
    model: norm.model,
    singleLatencyMs,
    singleTokPerSec,
    parallelWallMs,
    parallelOkCount,
    parallelTotal,
    speedupRatio,
    recommendedPresetId,
    summary,
  };
}

async function callIndexTranslateWithModel(
  prompt: string,
  systemInstruction: string,
  config: AIConfig,
  modelName: string,
  signal?: AbortSignal
): Promise<AICompletionResult> {
  const norm = normalizeIndexTranslateConfig(config.indexTranslate);
  configureIndexTranslateLimiter(norm);
  await acquireIndexTranslateSlot(signal);
  let slotOutcome: 'ok' | 'backpressure' | 'error' = 'error';
  const controller = new AbortController();
  let timedOut = false;
  const serverTimeoutSec = norm.timeoutSec ?? 38;
  const timeoutMs = Math.min(56000, (serverTimeoutSec + 12) * 1000);
  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) {
      globalThis.clearTimeout(timer);
      releaseIndexTranslateSlot('error');
      throw new DOMException('Đã hủy dịch.', 'AbortError');
    }
    signal.addEventListener('abort', onOuterAbort, { once: true });
  }
  try {
    const reqStart = Date.now();
    const res = await fetch('/api/ai/index-translate', {
      method: 'POST',
      headers: buildAdminJsonHeaders(),
      signal: controller.signal,
      body: JSON.stringify({
        prompt,
        systemInstruction,
        baseUrl: norm.baseUrl,
        model: modelName || norm.model || DEFAULT_INDEX_TRANSLATE_MODEL,
        apiKey: norm.apiKey.trim(),
        temperature: norm.temperature,
        maxTokensFactor: norm.maxTokensFactor,
        topP: norm.topP,
        repetitionPenalty: norm.repetitionPenalty,
        disableThinking: norm.disableThinking,
        timeoutSec: serverTimeoutSec,
      }),
    });

    const data = await safeReadJson<{
      text?: string;
      error?: string;
      code?: string;
      errorCode?: string;
      model?: string;
      latencyMs?: number;
    }>(res, `Index-Translate (${modelName})`);

    const elapsed = typeof data.latencyMs === 'number' ? data.latencyMs : Date.now() - reqStart;

    if (!res.ok) {
      const isBackpressure =
        res.status === 429 ||
        res.status === 504 ||
        data.errorCode === 'QUOTA_EXHAUSTED' ||
        isTimeoutError(data.error);
      slotOutcome = isBackpressure ? 'backpressure' : 'error';
      recordModelCallStat({
        provider: 'index_translate',
        model: modelName,
        ok: false,
        latencyMs: elapsed,
        rateLimited: res.status === 429 || data.errorCode === 'QUOTA_EXHAUSTED',
      });
      handleIfAdminAuthFailure(res.status, data);
      throw new Error(data.error || `Index-Translate lỗi HTTP ${res.status}`);
    }

    slotOutcome = 'ok';
    recordModelCallStat({
      provider: 'index_translate',
      model: data.model || modelName,
      ok: true,
      latencyMs: elapsed,
    });

    return {
      text: data.text ?? '',
      provider: 'index_translate',
      model: data.model || modelName,
    };
  } catch (err) {
    if (timedOut) {
      slotOutcome = 'backpressure';
      throw new Error(
        `[INDEX_TRANSLATE · TIMEOUT] Quá thời gian chờ (${Math.round(timeoutMs / 1000)}s) khi gọi ${modelName}. Hãy giảm "Ký tự tối đa / mảnh" xuống 250–350 hoặc chuyển sang Index-Translate-2B.`
      );
    }
    if (signal?.aborted || isAbortError(err)) {
      throw new DOMException('Đã hủy dịch.', 'AbortError');
    }
    if (slotOutcome === 'error' && isTimeoutError(err)) {
      slotOutcome = 'backpressure';
    }
    throw err;
  } finally {
    globalThis.clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onOuterAbort);
    releaseIndexTranslateSlot(slotOutcome);
  }
}

let freeOpenAIRoundRobinCursor = 0;

async function callSingleFreeOpenAIPreset(
  prompt: string,
  systemInstruction: string,
  presetId: FreeOpenAIConfig['presetId'],
  profile: {
    baseUrl?: string;
    model?: string;
    apiKeys?: GeminiKeyItem[];
    temperature?: number;
  },
  startIndexOffset?: number
): Promise<AICompletionResult> {
  const preset = getFreeOpenAIPreset(presetId);
  const effectiveModel = (profile.model || preset.defaultModel || DEFAULT_FREE_OPENAI_MODEL).trim();
  const rawKeys = (profile.apiKeys || []).filter(
    (k) => k && typeof k.key === 'string' && k.key.trim().length > 0 && k.status !== 'invalid'
  );
  const activeOrReady = rawKeys.filter((k) => {
    if (k.status === 'quota_exhausted') return false;
    return getActiveCooldownUntil('free_openai', k.masked) === 0;
  });
  const orderedKeys =
    activeOrReady.length > 0 ? activeOrReady : rawKeys.length > 0 ? rawKeys : [];

  if (preset.requiresKey && orderedKeys.length === 0) {
    throw new Error(
      `Chưa có API key hợp lệ cho ${preset.name}. Vui lòng mở Cài đặt AI → API Miễn Phí để thêm key.`
    );
  }

  const effectiveOffset =
    typeof startIndexOffset === 'number'
      ? startIndexOffset
      : orderedKeys.length > 0
      ? freeOpenAIRoundRobinCursor++ % orderedKeys.length
      : 0;

  const reqStart = Date.now();
  const res = await fetch('/api/ai/free-openai', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      prompt,
      systemInstruction,
      presetId: preset.id,
      baseUrl: profile.baseUrl?.trim() || preset.baseUrl || DEFAULT_FREE_OPENAI_BASE_URL,
      model: effectiveModel,
      apiKeys: orderedKeys.map((k) => k.key!.trim()),
      temperature:
        typeof profile.temperature === 'number'
          ? profile.temperature
          : preset.recommendedTemperature,
      startIndexOffset: effectiveOffset,
    }),
  });

  const data = await safeReadJson<{
    text?: string;
    error?: string;
    code?: string;
    errorCode?: string;
    model?: string;
    usedKeyIndex?: number;
    attempts?: Array<{
      index: number;
      maskedKey: string;
      status: 'success' | 'quota_exhausted' | 'invalid' | 'error';
      message?: string;
      latencyMs?: number;
      rateLimited?: boolean;
      retryDelayMs?: number;
    }>;
    latencyMs?: number;
  }>(res, `${preset.shortName} (${effectiveModel})`);

  const elapsed = typeof data.latencyMs === 'number' ? data.latencyMs : Date.now() - reqStart;
  const mappedAttempts: KeyAttemptLog[] = (data.attempts || []).map((a) => {
    const matched = orderedKeys[a.index];
    if (a.status === 'success' && a.maskedKey && a.maskedKey !== 'no-key') {
      clearKeyCooldown('free_openai', a.maskedKey);
    } else if (a.rateLimited && a.maskedKey && a.maskedKey !== 'no-key') {
      recordKeyCooldown('free_openai', a.maskedKey, a.retryDelayMs || 35_000);
    } else if (a.status === 'quota_exhausted' && a.maskedKey && a.maskedKey !== 'no-key') {
      recordKeyCooldown('free_openai', a.maskedKey, 6 * 3600_000);
    }
    return {
      keyId: matched?.id,
      provider: 'free_openai',
      index: a.index,
      maskedKey: a.maskedKey,
      source: 'vault',
      status: a.status,
      message: a.message,
      latencyMs: a.latencyMs,
      rateLimited: a.rateLimited,
      retryDelayMs: a.retryDelayMs,
    };
  });

  if (!res.ok) {
    recordModelCallStat({
      provider: 'free_openai',
      model: effectiveModel,
      ok: false,
      latencyMs: elapsed,
      rateLimited:
        res.status === 429 ||
        data.errorCode === 'QUOTA_EXHAUSTED' ||
        data.errorCode === 'RATE_LIMITED_RPM',
    });
    handleIfAdminAuthFailure(res.status, data);
    const err = new Error(data.error || `${preset.shortName} lỗi HTTP ${res.status}`) as Error & {
      keyAttempts?: KeyAttemptLog[];
    };
    err.keyAttempts = mappedAttempts;
    throw err;
  }

  recordModelCallStat({
    provider: 'free_openai',
    model: data.model || effectiveModel,
    ok: true,
    latencyMs: elapsed,
  });

  return {
    text: data.text ?? '',
    provider: 'free_openai',
    model: data.model || effectiveModel,
    usedKeyIndex: data.usedKeyIndex,
    keyAttempts: mappedAttempts,
  };
}

function shouldRotateFreePreset(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b(401|402|403|429|500|502|503|504)\b|quota|rate|timeout|timed out|hết thời gian|chưa có api key|không hợp lệ|overloaded|fetch/i.test(
    msg
  );
}

async function callFreeOpenAIWithModel(
  prompt: string,
  systemInstruction: string,
  config: AIConfig,
  modelName: string,
  startIndexOffset?: number
): Promise<AICompletionResult> {
  const freeCfg = config.freeOpenAI;
  const primaryPresetId = freeCfg?.presetId || 'siliconflow';
  const primaryPresetMeta = getFreeOpenAIPreset(primaryPresetId);
  const allAttempts: KeyAttemptLog[] = [];

  try {
    return await callSingleFreeOpenAIPreset(
      prompt,
      systemInstruction,
      primaryPresetId,
      {
        baseUrl: freeCfg?.baseUrl,
        model: modelName || freeCfg?.model,
        apiKeys: freeCfg?.apiKeys,
        temperature: freeCfg?.temperature,
      },
      startIndexOffset
    );
  } catch (primaryErr) {
    const primErrWithAttempts = primaryErr as Error & { keyAttempts?: KeyAttemptLog[] };
    if (primErrWithAttempts.keyAttempts) {
      allAttempts.push(...primErrWithAttempts.keyAttempts);
    }

    const canRotate = freeCfg?.autoRotatePresets !== false && shouldRotateFreePreset(primaryErr);
    if (!canRotate) {
      throw primaryErr;
    }

    const profiles = freeCfg?.profiles || {};
    const candidates = Object.entries(profiles)
      .filter(([id, prof]) => {
        if (id === primaryPresetId || !prof) return false;
        const validKeys = (prof.apiKeys || []).filter(
          (k) => k && typeof k.key === 'string' && k.key.trim().length > 0 && k.status !== 'invalid'
        );
        return validKeys.length > 0;
      })
      .map(([id, prof]) => {
        const validKeys = (prof!.apiKeys || []).filter(
          (k) => k && typeof k.key === 'string' && k.key.trim().length > 0 && k.status !== 'invalid'
        );
        const hasReadyNoCooldown = validKeys.some(
          (k) => k.status !== 'quota_exhausted' && getActiveCooldownUntil('free_openai', k.masked) === 0
        );
        return {
          presetId: id as FreeOpenAIConfig['presetId'],
          profile: prof!,
          hasReadyNoCooldown,
        };
      })
      .sort((a, b) => Number(b.hasReadyNoCooldown) - Number(a.hasReadyNoCooldown));

    if (candidates.length === 0) {
      throw primaryErr;
    }

    const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
    const errorsSummary = [`${primaryPresetMeta.shortName}: ${primaryMsg}`];

    for (const candidate of candidates) {
      const backupMeta = getFreeOpenAIPreset(candidate.presetId);
      try {
        const res = await callSingleFreeOpenAIPreset(
          prompt,
          systemInstruction,
          candidate.presetId,
          {
            baseUrl: candidate.profile.baseUrl || backupMeta.baseUrl,
            model: candidate.profile.model || backupMeta.defaultModel,
            apiKeys: candidate.profile.apiKeys,
            temperature: candidate.profile.temperature,
          },
          startIndexOffset
        );
        return {
          ...res,
          usedFallback: true,
          fallbackReason: `Tự xoay từ ${primaryPresetMeta.shortName} → ${backupMeta.shortName}`,
          keyAttempts: [...allAttempts, ...(res.keyAttempts || [])],
        };
      } catch (backupErr) {
        const bErrWithAttempts = backupErr as Error & { keyAttempts?: KeyAttemptLog[] };
        if (bErrWithAttempts.keyAttempts) {
          allAttempts.push(...bErrWithAttempts.keyAttempts);
        }
        errorsSummary.push(
          `${backupMeta.shortName}: ${backupErr instanceof Error ? backupErr.message : String(backupErr)}`
        );
      }
    }

    const combined = new Error(
      `Đã tự xoay qua ${candidates.length + 1} API miễn phí nhưng đều lỗi:\n${errorsSummary.join('\n')}`
    ) as Error & { keyAttempts?: KeyAttemptLog[] };
    combined.keyAttempts = allAttempts;
    throw combined;
  }
}

function getSlotDefaultModel(config: AIConfig, provider: AIProviderType): string {
  if (provider === 'gemini') return config.geminiModel || 'gemini-4-hydrogen';
  if (provider === 'index_translate') {
    return config.indexTranslate?.model || DEFAULT_INDEX_TRANSLATE_MODEL;
  }
  if (provider === 'free_openai') {
    return config.freeOpenAI?.model || DEFAULT_FREE_OPENAI_MODEL;
  }
  return config.xingchi.model || 'gpt-6.1-sol';
}

export async function runSlotCompletion(
  slot: AIModelSlot,
  prompt: string,
  systemInstruction: string,
  config: AIConfig,
  onKeyAttempts?: (attempts: KeyAttemptLog[]) => void,
  startIndexOffset?: number,
  signal?: AbortSignal
): Promise<AICompletionResult> {
  const modelName = (slot.model || getSlotDefaultModel(config, slot.provider)).trim();
  try {
    if (slot.provider === 'gemini') {
      const res = await callGeminiWithModel(
        prompt,
        systemInstruction,
        config,
        modelName,
        startIndexOffset
      );
      if (res.keyAttempts && onKeyAttempts) {
        onKeyAttempts(res.keyAttempts);
      }
      return res;
    }
    if (slot.provider === 'index_translate') {
      return await callIndexTranslateWithModel(prompt, systemInstruction, config, modelName, signal);
    }
    if (slot.provider === 'free_openai') {
      const res = await callFreeOpenAIWithModel(
        prompt,
        systemInstruction,
        config,
        modelName,
        startIndexOffset
      );
      if (res.keyAttempts && onKeyAttempts) {
        onKeyAttempts(res.keyAttempts);
      }
      return res;
    }
    const res = await callXingchiWithModel(
      prompt,
      systemInstruction,
      config,
      modelName,
      startIndexOffset
    );
    if (res.keyAttempts && onKeyAttempts) {
      onKeyAttempts(res.keyAttempts);
    }
    return res;
  } catch (err) {
    const attemptErr = err as Error & { keyAttempts?: KeyAttemptLog[] };
    if (attemptErr.keyAttempts && onKeyAttempts) {
      onKeyAttempts(attemptErr.keyAttempts);
    }
    throw err;
  }
}

export async function runAICompletion(
  prompt: string,
  systemInstruction: string,
  config: AIConfig,
  onKeyAttempts?: (attempts: KeyAttemptLog[]) => void,
  options?: AICompletionOptions
): Promise<AICompletionResult> {
  const defaultPrimary: AIModelSlot = config.primarySlot?.provider
    ? {
        provider: config.primarySlot.provider,
        model: (config.primarySlot.model || getSlotDefaultModel(config, config.primarySlot.provider)).trim(),
      }
    : {
        provider: config.activeProvider,
        model: getSlotDefaultModel(config, config.activeProvider).trim(),
      };

  const primarySlot: AIModelSlot = options?.preferredSlot
    ? {
        provider: options.preferredSlot.provider,
        model: (
          options.preferredSlot.model || getSlotDefaultModel(config, options.preferredSlot.provider)
        ).trim(),
      }
    : defaultPrimary;

  try {
    return await runSlotCompletion(
      primarySlot,
      prompt,
      systemInstruction,
      config,
      onKeyAttempts,
      options?.startIndexOffset,
      options?.signal
    );
  } catch (primaryErr) {
    if (options?.skipFallback || options?.signal?.aborted || isAbortError(primaryErr)) {
      throw primaryErr;
    }
    const primaryMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
    const fallbackCandidate: AIModelSlot | null =
      options?.preferredSlot &&
      (defaultPrimary.provider !== primarySlot.provider || defaultPrimary.model !== primarySlot.model)
        ? defaultPrimary
        : config.secondarySlot
        ? {
            provider: config.secondarySlot.provider,
            model: (config.secondarySlot.model || '').trim(),
          }
        : null;
    const secondaryModel = fallbackCandidate?.model?.trim() || '';
    const isSameSlot =
      fallbackCandidate &&
      fallbackCandidate.provider === primarySlot.provider &&
      secondaryModel === primarySlot.model;

    if (!config.autoFallback || !fallbackCandidate || !secondaryModel || isSameSlot) {
      throw primaryErr;
    }

    try {
      const fallbackRes = await runSlotCompletion(
        { provider: fallbackCandidate.provider, model: secondaryModel },
        prompt,
        systemInstruction,
        config,
        onKeyAttempts,
        options?.startIndexOffset,
        options?.signal
      );
      return {
        ...fallbackRes,
        usedFallback: true,
        fallbackReason: `${primarySlot.provider.toUpperCase()} (${primarySlot.model}): ${primaryMsg}`,
      };
    } catch (secondaryErr) {
      const secMsg = secondaryErr instanceof Error ? secondaryErr.message : String(secondaryErr);
      const primaryFormatted = primaryMsg.startsWith('[')
        ? `• Model chính: ${primaryMsg}`
        : `• Model chính ${primarySlot.provider.toUpperCase()} (${primarySlot.model}): ${primaryMsg}`;
      const secondaryFormatted = secMsg.startsWith('[')
        ? `• Model phụ: ${secMsg}`
        : `• Model phụ ${fallbackCandidate.provider.toUpperCase()} (${secondaryModel}): ${secMsg}`;
      throw new Error(`${primaryFormatted}\n${secondaryFormatted}`);
    }
  }
}

export async function discoverXingchiModels(config: XingchiConfig): Promise<string[]> {
  const localCache = getLocalKeyCache();
  const cachedXingchi = (localCache?.xingchiKeys || []).filter(
    (k) =>
      k.status !== 'invalid' &&
      k.status !== 'isolated' &&
      !isKeyIsolatedLocal('xingchi', k.masked) &&
      k.key.trim().length > 0
  );
  const useLocalFastPath = cachedXingchi.length > 0;
  const dispatch = useLocalFastPath
    ? {
        keys: cachedXingchi.map((k) => k.key.trim()),
        startIndex: Math.max(
          0,
          cachedXingchi.findIndex((k) => k.status === 'active' || k.status === 'ready')
        ),
      }
    : prepareVaultDispatch(config.apiKeys || [], 'xingchi');
  const hasDbXingchiKeys =
    !useLocalFastPath && (config.apiKeys || []).some((k) => k.source === 'db');
  const res = await fetch('/api/ai/xingchi/models', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify({
      modelCatalogUrl: config.modelCatalogUrl,
      bearerToken:
        !useLocalFastPath && !hasDbXingchiKeys && dispatch.keys.length === 0
          ? config.bearerToken
          : '',
      apiKeys: dispatch.keys,
      startIndex: dispatch.startIndex,
      httpHeaders: config.httpHeaders,
      skipDbVault: useLocalFastPath,
    }),
  });
  const data = await safeReadJson<{ models?: string[]; error?: string; code?: string }>(
    res,
    'Không thể tải danh mục model từ XingchiAPI'
  );
  if (!res.ok) {
    handleIfAdminAuthFailure(res.status, data);
    throw new Error(data.error || 'Không thể tải danh mục model từ XingchiAPI.');
  }
  return data.models || [];
}
