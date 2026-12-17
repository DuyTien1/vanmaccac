import type {
  AIConfig,
  BatchCheckpoint,
  GlossaryEntry,
  Novel,
  NovelReadingProgress,
  NovelTranslationProfile,
  ReaderSettings,
} from '../types/xianxia';
import { STORAGE_NOVEL_PROFILES_KEY } from './translationProfiles';

export const STORAGE_NOVELS_KEY = 'vanmaccac_novels_v1';
export const STORAGE_GLOSSARY_KEY = 'vanmaccac_glossary_v1';
export const STORAGE_AI_KEY = 'vanmaccac_ai_config_v1';
export const STORAGE_THEME_KEY = 'vanmaccac_theme_v1';
export const STORAGE_READER_SETTINGS_KEY = 'vanmaccac_reader_settings_v1';
export const STORAGE_READING_PROGRESS_KEY = 'vanmaccac_reading_progress_v1';
export const STORAGE_BATCH_CHECKPOINT_KEY = 'vanmaccac_batch_checkpoint_v1';

export interface WorkspaceBackupFile {
  app: 'vanmaccac';
  version: 1;
  exportedAt: string;
  includeApiKeys: boolean;
  data: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    novelProfiles: Record<string, NovelTranslationProfile>;
    readerSettings?: ReaderSettings | null;
    readingProgress: Record<string, NovelReadingProgress>;
    batchCheckpoint?: BatchCheckpoint | null;
    aiConfig?: AIConfig | null;
    isDark?: boolean;
  };
}

export interface ParsedBackupPreview {
  payload: WorkspaceBackupFile;
  novelCount: number;
  chapterCount: number;
  glossaryCount: number;
  profileCount: number;
  hasApiKeys: boolean;
  exportedAtLabel: string;
}

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function sanitizeAIConfigForBackup(config: AIConfig, includeApiKeys: boolean): AIConfig {
  if (includeApiKeys) {
    return {
      ...config,
      geminiKeys: config.geminiKeys.filter((k) => k.source !== 'db' && Boolean(k.key?.trim())),
      xingchi: {
        ...config.xingchi,
        apiKeys: (config.xingchi.apiKeys || []).filter(
          (k) => k.source !== 'db' && Boolean(k.key?.trim())
        ),
      },
    };
  }
  return {
    ...config,
    geminiKeys: [],
    xingchi: {
      ...config.xingchi,
      bearerToken: '',
      apiKeys: [],
    },
  };
}

export function createWorkspaceBackupPayload(params: {
  novels: Novel[];
  glossary: GlossaryEntry[];
  aiConfig: AIConfig;
  isDark: boolean;
  includeApiKeys: boolean;
}): WorkspaceBackupFile {
  const novelProfiles = safeReadJson<Record<string, NovelTranslationProfile>>(
    STORAGE_NOVEL_PROFILES_KEY,
    {}
  );
  const readerSettings = safeReadJson<ReaderSettings | null>(STORAGE_READER_SETTINGS_KEY, null);
  const readingProgress = safeReadJson<Record<string, NovelReadingProgress>>(
    STORAGE_READING_PROGRESS_KEY,
    {}
  );
  const batchCheckpoint = safeReadJson<BatchCheckpoint | null>(STORAGE_BATCH_CHECKPOINT_KEY, null);

  return {
    app: 'vanmaccac',
    version: 1,
    exportedAt: new Date().toISOString(),
    includeApiKeys: params.includeApiKeys,
    data: {
      novels: params.novels,
      glossary: params.glossary,
      novelProfiles,
      readerSettings,
      readingProgress,
      batchCheckpoint,
      aiConfig: sanitizeAIConfigForBackup(params.aiConfig, params.includeApiKeys),
      isDark: params.isDark,
    },
  };
}

export function parseWorkspaceBackupJson(rawText: string): ParsedBackupPreview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Tệp không phải định dạng JSON hợp lệ.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Cấu trúc tệp sao lưu không hợp lệ.');
  }

  const obj = parsed as Partial<WorkspaceBackupFile>;
  if (obj.app !== 'vanmaccac' || !obj.data || typeof obj.data !== 'object') {
    throw new Error('Đây không phải tệp sao lưu của Vân Mặc Các.');
  }

  const data = obj.data;
  const novels = Array.isArray(data.novels) ? data.novels : [];
  const glossary = Array.isArray(data.glossary) ? data.glossary : [];
  const novelProfiles =
    data.novelProfiles && typeof data.novelProfiles === 'object' ? data.novelProfiles : {};
  const readingProgress =
    data.readingProgress && typeof data.readingProgress === 'object' ? data.readingProgress : {};

  const chapterCount = novels.reduce(
    (sum, n) => sum + (Array.isArray(n?.chapters) ? n.chapters.length : 0),
    0
  );

  const hasApiKeys = Boolean(
    obj.includeApiKeys ||
      (data.aiConfig?.geminiKeys && data.aiConfig.geminiKeys.some((k) => Boolean(k?.key?.trim()))) ||
      (data.aiConfig?.xingchi?.apiKeys &&
        data.aiConfig.xingchi.apiKeys.some((k) => Boolean(k?.key?.trim()))) ||
      data.aiConfig?.xingchi?.bearerToken
  );

  let exportedAtLabel = 'Không rõ thời gian';
  if (obj.exportedAt) {
    const dt = new Date(obj.exportedAt);
    if (!Number.isNaN(dt.getTime())) {
      exportedAtLabel = dt.toLocaleString('vi-VN');
    }
  }

  return {
    payload: {
      app: 'vanmaccac',
      version: 1,
      exportedAt: obj.exportedAt || new Date().toISOString(),
      includeApiKeys: hasApiKeys,
      data: {
        novels,
        glossary,
        novelProfiles,
        readerSettings: data.readerSettings ?? null,
        readingProgress,
        batchCheckpoint: data.batchCheckpoint ?? null,
        aiConfig: data.aiConfig ?? null,
        isDark: typeof data.isDark === 'boolean' ? data.isDark : undefined,
      },
    },
    novelCount: novels.length,
    chapterCount,
    glossaryCount: glossary.length,
    profileCount: Object.keys(novelProfiles).length,
    hasApiKeys,
    exportedAtLabel,
  };
}

export function mergeWorkspaceNovels(existing: Novel[], incoming: Novel[]): Novel[] {
  const byId = new Map<string, Novel>(existing.map((n) => [n.id, n]));
  const result = [...existing];

  for (const inc of incoming) {
    if (!inc || typeof inc !== 'object' || !inc.id) continue;
    const prev = byId.get(inc.id);
    if (!prev) {
      const normalizedInc: Novel = {
        ...inc,
        syncStatus: inc.syncStatus ?? 'synced',
        lastSyncedAt: inc.lastSyncedAt ?? inc.updatedAt,
      };
      result.push(normalizedInc);
      byId.set(inc.id, normalizedInc);
    } else if (prev.syncStatus === 'local_only' || prev.syncStatus === 'dirty') {
      // Strictly preserve local drafts / edits / deletions on reload until explicit user sync
      continue;
    } else {
      const existingChapterIds = new Set(prev.chapters.map((c) => c.id));
      const mergedChapters = [...prev.chapters];
      for (const ch of inc.chapters || []) {
        if (!existingChapterIds.has(ch.id)) {
          mergedChapters.push(ch);
        }
      }
      const updatedNovel: Novel = {
        ...prev,
        chapters: mergedChapters,
        syncStatus: prev.syncStatus ?? 'synced',
        updatedAt: Math.max(prev.updatedAt || 0, inc.updatedAt || 0),
      };
      const idx = result.findIndex((n) => n.id === inc.id);
      if (idx >= 0) result[idx] = updatedNovel;
    }
  }

  return result;
}

export function mergeWorkspaceGlossary(
  existing: GlossaryEntry[],
  incoming: GlossaryEntry[]
): GlossaryEntry[] {
  const keyOf = (g: GlossaryEntry) => `${g.novelId || ''}::${g.hanzi.trim()}`;
  const map = new Map<string, GlossaryEntry>();
  for (const g of existing) {
    map.set(keyOf(g), g);
  }
  for (const g of incoming) {
    if (!g || !g.hanzi?.trim() || !g.vietnamese?.trim()) continue;
    const key = keyOf(g);
    if (!map.has(key)) {
      map.set(key, g);
    }
  }
  return Array.from(map.values());
}

export function applyWorkspaceBackupToStorage(
  backup: WorkspaceBackupFile,
  mode: 'overwrite' | 'merge',
  current: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    aiConfig: AIConfig;
    isDark: boolean;
  }
): {
  novels: Novel[];
  glossary: GlossaryEntry[];
  aiConfig: AIConfig;
  isDark: boolean;
} {
  const { data } = backup;

  const nextNovels =
    mode === 'overwrite'
      ? data.novels
      : mergeWorkspaceNovels(current.novels, data.novels);

  const nextGlossary =
    mode === 'overwrite'
      ? data.glossary
      : mergeWorkspaceGlossary(current.glossary, data.glossary);

  const prevProfiles = safeReadJson<Record<string, NovelTranslationProfile>>(
    STORAGE_NOVEL_PROFILES_KEY,
    {}
  );
  const nextProfiles =
    mode === 'overwrite'
      ? data.novelProfiles
      : { ...data.novelProfiles, ...prevProfiles };
  try {
    localStorage.setItem(STORAGE_NOVEL_PROFILES_KEY, JSON.stringify(nextProfiles));
  } catch {
    // ignore
  }

  const prevProgress = safeReadJson<Record<string, NovelReadingProgress>>(
    STORAGE_READING_PROGRESS_KEY,
    {}
  );
  const nextProgress =
    mode === 'overwrite'
      ? data.readingProgress
      : { ...data.readingProgress, ...prevProgress };
  try {
    localStorage.setItem(STORAGE_READING_PROGRESS_KEY, JSON.stringify(nextProgress));
  } catch {
    // ignore
  }

  if (mode === 'overwrite' && data.readerSettings) {
    try {
      localStorage.setItem(STORAGE_READER_SETTINGS_KEY, JSON.stringify(data.readerSettings));
    } catch {
      // ignore
    }
  }

  if (mode === 'overwrite') {
    try {
      if (data.batchCheckpoint) {
        localStorage.setItem(STORAGE_BATCH_CHECKPOINT_KEY, JSON.stringify(data.batchCheckpoint));
      } else {
        localStorage.removeItem(STORAGE_BATCH_CHECKPOINT_KEY);
      }
    } catch {
      // ignore
    }
  }

  let nextAiConfig = current.aiConfig;
  if (data.aiConfig) {
    if (mode === 'overwrite') {
      if (backup.includeApiKeys) {
        nextAiConfig = data.aiConfig;
      } else {
        // Keep current keys if backup excluded secrets
        nextAiConfig = {
          ...data.aiConfig,
          geminiKeys: current.aiConfig.geminiKeys,
          xingchi: {
            ...data.aiConfig.xingchi,
            apiKeys: current.aiConfig.xingchi.apiKeys,
            bearerToken: current.aiConfig.xingchi.bearerToken,
          },
        };
      }
    } else if (backup.includeApiKeys) {
      // Merge mode: only adopt keys if current config has none
      nextAiConfig = {
        ...current.aiConfig,
        geminiKeys:
          current.aiConfig.geminiKeys.length > 0
            ? current.aiConfig.geminiKeys
            : data.aiConfig.geminiKeys || [],
        xingchi: {
          ...current.aiConfig.xingchi,
          apiKeys:
            (current.aiConfig.xingchi.apiKeys || []).length > 0
              ? current.aiConfig.xingchi.apiKeys
              : data.aiConfig.xingchi?.apiKeys || [],
          bearerToken:
            current.aiConfig.xingchi.bearerToken || data.aiConfig.xingchi?.bearerToken || '',
        },
      };
    }
  }

  const nextIsDark =
    mode === 'overwrite' && typeof data.isDark === 'boolean' ? data.isDark : current.isDark;

  return {
    novels: nextNovels,
    glossary: nextGlossary,
    aiConfig: nextAiConfig,
    isDark: nextIsDark,
  };
}
