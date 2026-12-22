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

function normalizeMatchText(value?: string | null): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function hasNonEmptyText(value?: string | null): boolean {
  return Boolean(value && value.trim().length > 0);
}

function countTranslatedChapters(novel: Novel): number {
  if (!Array.isArray(novel.chapters)) return 0;
  let count = 0;
  for (const ch of novel.chapters) {
    if (hasNonEmptyText(ch?.translatedText)) count += 1;
  }
  return count;
}

export function areNovelsSameWork(a: Novel, b: Novel): boolean {
  if (!a || !b) return false;
  if (a.id && b.id && a.id === b.id) return true;

  const slugA = normalizeMatchText(a.novelSlug);
  const slugB = normalizeMatchText(b.novelSlug);
  if (slugA && slugB && slugA === slugB) return true;

  const titleA = normalizeMatchText(a.title);
  const titleB = normalizeMatchText(b.title);
  if (!titleA || !titleB || titleA !== titleB) return false;

  const zhA = normalizeMatchText(a.chineseTitle);
  const zhB = normalizeMatchText(b.chineseTitle);
  if (zhA && zhB && zhA === zhB) return true;

  const authorA = normalizeMatchText(a.author);
  const authorB = normalizeMatchText(b.author);
  if (authorA && authorB && authorA === authorB) return true;

  const coverA = (a.coverImage || '').trim();
  const coverB = (b.coverImage || '').trim();
  if (coverA && coverB && coverA === coverB) return true;

  const chsA = Array.isArray(a.chapters) ? a.chapters : [];
  const chsB = Array.isArray(b.chapters) ? b.chapters : [];

  // Header-only preview matching a full novel with the same exact title and non-contradicting metadata
  if (chsA.length === 0 || chsB.length === 0) {
    const zhConflict = zhA && zhB && zhA !== zhB;
    const authorConflict = authorA && authorB && authorA !== authorB;
    return !zhConflict && !authorConflict;
  }

  // Check overlapping rawChapterId
  const rawIdsA = new Set<number>();
  for (const ch of chsA) {
    if (typeof ch.rawChapterId === 'number') rawIdsA.add(ch.rawChapterId);
  }
  if (rawIdsA.size > 0) {
    for (const ch of chsB) {
      if (typeof ch.rawChapterId === 'number' && rawIdsA.has(ch.rawChapterId)) {
        return true;
      }
    }
  }

  // Check matching Chapter 1 title
  const ch1A = chsA.find((c) => c.number === 1) || chsA[0];
  const ch1B = chsB.find((c) => c.number === 1) || chsB[0];
  const ch1TitleA = normalizeMatchText(ch1A?.title);
  const ch1TitleB = normalizeMatchText(ch1B?.title);
  if (ch1TitleA && ch1TitleB && ch1TitleA === ch1TitleB) return true;

  return false;
}

function mergeChapterEntry(
  primary: Novel['chapters'][number],
  secondary: Novel['chapters'][number],
  primaryWinsTies: boolean
): Novel['chapters'][number] {
  const pHasTrans = hasNonEmptyText(primary.translatedText);
  const sHasTrans = hasNonEmptyText(secondary.translatedText);
  const pHasRaw = hasNonEmptyText(primary.rawText);
  const sHasRaw = hasNonEmptyText(secondary.rawText);
  const pTs = Number(primary.updatedAt) || 0;
  const sTs = Number(secondary.updatedAt) || 0;
  const secondaryIsNewer = !primaryWinsTies && sTs > pTs;

  const translatedText =
    pHasTrans && !sHasTrans
      ? primary.translatedText
      : !pHasTrans && sHasTrans
      ? secondary.translatedText
      : secondaryIsNewer
      ? secondary.translatedText
      : primary.translatedText;

  const rawText =
    pHasRaw && !sHasRaw
      ? primary.rawText
      : !pHasRaw && sHasRaw
      ? secondary.rawText
      : secondaryIsNewer
      ? secondary.rawText
      : primary.rawText;

  const title = secondaryIsNewer
    ? secondary.title || primary.title
    : primary.title || secondary.title;

  const rawChapterId =
    typeof primary.rawChapterId === 'number'
      ? primary.rawChapterId
      : typeof secondary.rawChapterId === 'number'
      ? secondary.rawChapterId
      : undefined;

  const sourceUrl = primary.sourceUrl || secondary.sourceUrl;

  return {
    ...primary,
    title,
    rawText,
    translatedText,
    ...(typeof rawChapterId === 'number' ? { rawChapterId } : {}),
    ...(sourceUrl ? { sourceUrl } : {}),
    updatedAt: Math.max(pTs, sTs),
  };
}

function mergeNovelChapters(
  primaryChapters: Novel['chapters'],
  secondaryChapters: Novel['chapters'],
  options: { primaryWinsTies: boolean; matchByNumberFallback: boolean }
): Novel['chapters'] {
  const result = (Array.isArray(primaryChapters) ? primaryChapters : []).map((c) => c);
  const byId = new Map<string, number>();
  const byRawId = new Map<number, number>();
  const byNumber = new Map<number, number[]>();

  const indexChapter = (ch: Novel['chapters'][number], idx: number) => {
    if (ch.id && !byId.has(ch.id)) byId.set(ch.id, idx);
    if (typeof ch.rawChapterId === 'number' && !byRawId.has(ch.rawChapterId)) {
      byRawId.set(ch.rawChapterId, idx);
    }
    const list = byNumber.get(ch.number) || [];
    list.push(idx);
    byNumber.set(ch.number, list);
  };

  result.forEach((ch, idx) => indexChapter(ch, idx));

  for (const ch of Array.isArray(secondaryChapters) ? secondaryChapters : []) {
    if (!ch || !ch.id) continue;

    let matchIdx = byId.get(ch.id);
    if (matchIdx === undefined && typeof ch.rawChapterId === 'number') {
      matchIdx = byRawId.get(ch.rawChapterId);
    }
    if (matchIdx === undefined && options.matchByNumberFallback) {
      const candidates = byNumber.get(ch.number);
      if (candidates && candidates.length > 0) {
        const chTitle = normalizeMatchText(ch.title);
        const exactTitleMatch = candidates.find(
          (idx) => normalizeMatchText(result[idx]?.title) === chTitle
        );
        matchIdx = exactTitleMatch ?? (candidates.length === 1 ? candidates[0] : undefined);
      }
    }

    if (matchIdx !== undefined) {
      result[matchIdx] = mergeChapterEntry(result[matchIdx], ch, options.primaryWinsTies);
    } else {
      const nextIdx = result.length;
      result.push(ch);
      indexChapter(ch, nextIdx);
    }
  }

  result.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
  return result;
}

function isDirtyStatus(status?: Novel['syncStatus']): boolean {
  return status === 'local_only' || status === 'dirty';
}

function pickCanonicalOrder(a: Novel, b: Novel): { primary: Novel; secondary: Novel } {
  const lenA = Array.isArray(a.chapters) ? a.chapters.length : 0;
  const lenB = Array.isArray(b.chapters) ? b.chapters.length : 0;
  if (lenB > lenA) return { primary: b, secondary: a };
  if (lenA > lenB) return { primary: a, secondary: b };

  const transA = countTranslatedChapters(a);
  const transB = countTranslatedChapters(b);
  if (transB > transA) return { primary: b, secondary: a };
  if (transA > transB) return { primary: a, secondary: b };

  const syncedA = (a.syncStatus ?? 'synced') === 'synced';
  const syncedB = (b.syncStatus ?? 'synced') === 'synced';
  if (syncedB && !syncedA) return { primary: b, secondary: a };
  if (syncedA && !syncedB) return { primary: a, secondary: b };

  const tsA = Number(a.updatedAt) || 0;
  const tsB = Number(b.updatedAt) || 0;
  if (tsB > tsA) return { primary: b, secondary: a };
  return { primary: a, secondary: b };
}

function mergeTwoDuplicateNovels(a: Novel, b: Novel): Novel {
  const { primary, secondary } = pickCanonicalOrder(a, b);
  const sameId = Boolean(a.id && b.id && a.id === b.id);
  const primaryDirty = isDirtyStatus(primary.syncStatus);
  const secondaryDirty = isDirtyStatus(secondary.syncStatus);
  const primaryWinsTies = primaryDirty && !secondaryDirty
    ? true
    : !primaryDirty && secondaryDirty
    ? false
    : (Number(primary.updatedAt) || 0) >= (Number(secondary.updatedAt) || 0);

  const mergedChapters = mergeNovelChapters(primary.chapters, secondary.chapters, {
    primaryWinsTies,
    matchByNumberFallback: !sameId,
  });

  const nextSyncStatus: Novel['syncStatus'] =
    primaryDirty || secondaryDirty
      ? primary.syncStatus === 'local_only' && secondary.syncStatus === 'local_only'
        ? 'local_only'
        : primary.syncStatus === 'local_only' && (secondary.syncStatus ?? 'synced') === 'synced'
        ? 'dirty'
        : secondary.syncStatus === 'local_only' && (primary.syncStatus ?? 'synced') === 'synced'
        ? 'dirty'
        : 'dirty'
      : primary.syncStatus ?? secondary.syncStatus ?? 'synced';

  const secondaryIsNewer =
    !primaryWinsTies && (Number(secondary.updatedAt) || 0) > (Number(primary.updatedAt) || 0);

  const coverImage = secondaryIsNewer
    ? secondary.coverImage || primary.coverImage
    : primary.coverImage || secondary.coverImage;
  const media =
    primary.media && primary.media.length > 0
      ? primary.media
      : secondary.media && secondary.media.length > 0
      ? secondary.media
      : undefined;

  return {
    ...primary,
    title: secondaryIsNewer ? secondary.title || primary.title : primary.title || secondary.title,
    chineseTitle: primary.chineseTitle || secondary.chineseTitle || '',
    author: primary.author || secondary.author || '',
    realmTag: primary.realmTag || secondary.realmTag || 'Tiên Hiệp',
    synopsis:
      primary.synopsis && primary.synopsis.trim().length > 0
        ? primary.synopsis
        : secondary.synopsis || '',
    ...(coverImage ? { coverImage } : {}),
    ...(typeof primary.coverWidth === 'number'
      ? { coverWidth: primary.coverWidth }
      : typeof secondary.coverWidth === 'number'
      ? { coverWidth: secondary.coverWidth }
      : {}),
    ...(typeof primary.coverHeight === 'number'
      ? { coverHeight: primary.coverHeight }
      : typeof secondary.coverHeight === 'number'
      ? { coverHeight: secondary.coverHeight }
      : {}),
    ...(media ? { media } : {}),
    ...(primary.novelSlug || secondary.novelSlug
      ? { novelSlug: primary.novelSlug || secondary.novelSlug }
      : {}),
    ...(primary.sourceUrl || secondary.sourceUrl
      ? { sourceUrl: primary.sourceUrl || secondary.sourceUrl }
      : {}),
    chapters: mergedChapters,
    syncStatus: nextSyncStatus,
    updatedAt: Math.max(Number(primary.updatedAt) || 0, Number(secondary.updatedAt) || 0),
    ...(primary.lastSyncedAt || secondary.lastSyncedAt
      ? { lastSyncedAt: Math.max(Number(primary.lastSyncedAt) || 0, Number(secondary.lastSyncedAt) || 0) }
      : {}),
  };
}

export function deduplicateWorkspaceNovels(novels: Novel[]): Novel[] {
  const result: Novel[] = [];
  for (const item of novels) {
    if (!item || typeof item !== 'object' || !item.id) continue;
    const matchIdx = result.findIndex((existing) => areNovelsSameWork(existing, item));
    if (matchIdx === -1) {
      result.push(item);
    } else {
      result[matchIdx] = mergeTwoDuplicateNovels(result[matchIdx], item);
    }
  }
  return result;
}

export function mergeWorkspaceNovels(existing: Novel[], incoming: Novel[]): Novel[] {
  const result = deduplicateWorkspaceNovels(existing);

  for (const inc of incoming) {
    if (!inc || typeof inc !== 'object' || !inc.id) continue;
    const idIdx = result.findIndex((n) => n.id === inc.id);
    const matchIdx =
      idIdx >= 0 ? idIdx : result.findIndex((n) => areNovelsSameWork(n, inc));

    if (matchIdx === -1) {
      result.push({
        ...inc,
        chapters: Array.isArray(inc.chapters)
          ? [...inc.chapters].sort((a, b) => a.number - b.number || a.id.localeCompare(b.id))
          : [],
        syncStatus: inc.syncStatus ?? 'synced',
        lastSyncedAt: inc.lastSyncedAt ?? inc.updatedAt,
      });
      continue;
    }

    const prev = result[matchIdx];
    const sameId = prev.id === inc.id;

    // Strictly preserve local drafts / edits / deletions for the SAME novel ID until explicit user sync
    if (sameId && isDirtyStatus(prev.syncStatus)) {
      continue;
    }

    if (sameId) {
      const prevTs = Number(prev.updatedAt) || 0;
      const incTs = Number(inc.updatedAt) || 0;
      const incIsNewer = incTs > prevTs;
      const mergedChapters = mergeNovelChapters(prev.chapters, inc.chapters, {
        primaryWinsTies: !incIsNewer,
        matchByNumberFallback: false,
      });
      const updatedNovel: Novel = {
        ...prev,
        ...(incIsNewer
          ? {
              title: inc.title || prev.title,
              chineseTitle: inc.chineseTitle || prev.chineseTitle,
              author: inc.author || prev.author,
              realmTag: inc.realmTag || prev.realmTag,
              synopsis: inc.synopsis || prev.synopsis,
              ...(inc.coverImage ? { coverImage: inc.coverImage } : {}),
              ...(typeof inc.coverWidth === 'number' ? { coverWidth: inc.coverWidth } : {}),
              ...(typeof inc.coverHeight === 'number' ? { coverHeight: inc.coverHeight } : {}),
              ...(inc.media && inc.media.length > 0 ? { media: inc.media } : {}),
            }
          : {
              ...(!prev.coverImage && inc.coverImage ? { coverImage: inc.coverImage } : {}),
              ...(!prev.media?.length && inc.media?.length ? { media: inc.media } : {}),
            }),
        ...(prev.novelSlug || inc.novelSlug ? { novelSlug: prev.novelSlug || inc.novelSlug } : {}),
        ...(prev.sourceUrl || inc.sourceUrl ? { sourceUrl: prev.sourceUrl || inc.sourceUrl } : {}),
        chapters: mergedChapters,
        syncStatus: prev.syncStatus ?? 'synced',
        updatedAt: Math.max(prevTs, incTs),
        ...(prev.lastSyncedAt || inc.lastSyncedAt
          ? { lastSyncedAt: Math.max(Number(prev.lastSyncedAt) || 0, Number(inc.lastSyncedAt) || 0) }
          : {}),
      };
      result[matchIdx] = updatedNovel;
    } else {
      // Different IDs representing the exact same work: merge cleanly without dropping translations or creating duplicates
      result[matchIdx] = mergeTwoDuplicateNovels(prev, inc);
    }
  }

  return deduplicateWorkspaceNovels(result);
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
