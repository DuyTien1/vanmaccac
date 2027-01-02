import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import {
  Bell,
  ChevronRight,
  Clock,
  Cloud,
  HardDriveDownload,
  Lock,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  Smartphone,
  Sun,
  X,
} from 'lucide-react';
import type {
  AIConfig,
  AIProviderType,
  AppView,
  Chapter,
  ChapterDeleteMode,
  GeminiKeyItem,
  GlossaryEntry,
  Novel,
  NovelMediaItem,
  NovelReadingProgress,
} from './types/xianxia';
import {
  buildNonSecretFreeOpenAISettings,
  createDefaultFreeOpenAIConfig,
  DEFAULT_FREE_OPENAI_MODEL,
  FREE_OPENAI_PRESETS,
  sanitizeFreeOpenAIPresetId,
} from './utils/freeOpenAIPresets';
import {
  type DbKeyVaultState,
  DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS,
  DEFAULT_XINGCHI_MODELS,
  fetchDbKeyVault,
  type KeyAttemptLog,
  normalizeIndexTranslateConfig,
  saveDbAiSettings,
  setAdminAuthToken,
  setAdminPermissionChangedHandler,
  setAdminUnauthorizedHandler,
} from './services/aiClient';
import {
  type AdminPermission,
  ALL_ADMIN_PERMISSIONS,
  formatPermissionSummary,
  hasAdminPermission,
  sanitizeAdminPermissions,
} from './types/permissions';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  clearChaptersFieldUnified,
  DEFAULT_WORKSPACE_USER_ID,
  deleteChaptersUnified,
  deleteGlossaryEntryUnified,
  deleteNovelUnified,
  ensureNovelOnCloud,
  fetchChapterContentFast,
  fetchFullNovelChaptersFast,
  fetchNovelTocFast,
  fetchPublicCatalogFast,
  fetchReadingProgressFromCloud,
  mergeReadingProgressMaps,
  syncChapterDeltasToCloud,
  syncGlossaryEntriesUnified,
  syncNovelMediaUnified,
  updateChapterTitlesUnified,
  updateNovelTitleUnified,
  upsertReadingProgressToCloud,
} from './services/supabaseSync';
import { getCachedChapter, putCachedChapter, putCachedChapters } from './utils/chapterCache';
import {
  enqueueGlossaryBatchOp,
  enqueueOutboxChapters,
  enqueueOutboxOp,
  flushOutbox,
  getOutboxSnapshot,
  hydrateOutbox,
  loadPendingDeleteUndoMeta,
  type OutboxOpExecutors,
  type OutboxSnapshot,
  removeOutboxChaptersForIds,
  removeOutboxEntriesForNovel,
  removeOutboxEntry,
  resetOutboxRetryTimers,
  savePendingDeleteUndoMeta,
  setOutboxAutoFlushHandler,
  subscribeOutbox,
} from './utils/syncOutbox';
import { AutoSaveIndicator } from './components/AutoSaveIndicator';
import { ReaderSyncCodeModal } from './components/ReaderSyncCodeModal';
import {
  clearDirtyProgressIds,
  getOrCreateReaderId,
  getSavedProgressOwner,
  getSavedSyncCode,
  markDirtyProgressId,
  normalizeSyncCode,
  pullAdminAccountProgress,
  pullGuestSyncProgress,
  pushAdminAccountProgressBatch,
  pushGuestSyncProgressBatch,
  pushSingleAdminAccountProgress,
  pushSingleGuestSyncProgress,
  readActiveProgressMap,
  readDirtyProgressIds,
  readGuestBackupProgressMap,
  saveSyncCode,
  setSavedProgressOwner,
  writeActiveProgressMap,
  writeGuestBackupProgressMap,
  type ProgressPushOptions,
} from './utils/readerIdentity';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import type { ImportChaptersPayload } from './components/NewStoryModal';
import type { ImportRawChaptersPayload } from './components/ChapterRawSourceModal';
import {
  fetchChapterRawUpdateMap,
  fetchNewChaptersForNovel,
  type RawNovelUpdateInfo,
} from './services/chapterRawSource';
import { AdminLoginModal, type AdminSession } from './components/AdminLoginModal';
import { BrandMark } from './components/BrandMark';
import { IconsaxIcon, type IconsaxName } from './components/IconsaxIcon';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';
import { lazyWithRetry } from './utils/lazyWithRetry';
import {
  applyPageSeoMeta,
  buildChapterPath,
  buildNovelPath,
  DEFAULT_SEO_DESCRIPTION,
  DEFAULT_SEO_TITLE,
  matchNovelBySlug,
  parseAppRoute,
} from './utils/seoUrls';
import {
  addReadingSeconds,
  clearNotifications,
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  recordReadingHistoryEntry,
  syncNewChapterNotifications,
  type ReaderNotification,
} from './utils/readerActivity';
import { installOpsMonitoring } from './utils/opsMonitor';

const STORAGE_AUTO_NIGHT_KEY = 'vanmaccac_auto_night_mode_v1';

const StatsView = lazyWithRetry(() =>
  import('./components/StatsView').then((m) => ({ default: m.StatsView }))
);
const BatchTranslateView = lazyWithRetry(() =>
  import('./components/BatchTranslateView').then((m) => ({ default: m.BatchTranslateView }))
);
const HanziAuditorView = lazyWithRetry(() =>
  import('./components/HanziAuditorView').then((m) => ({ default: m.HanziAuditorView }))
);
import type { GlossaryEntryExtra } from './components/GlossaryView';
import {
  hydrateGlossaryEntries,
  loadLocalInboxEntries,
  removeGlossaryEntryMeta,
  saveGlossaryBatchMeta,
  saveGlossaryEntryMeta,
  saveLocalInboxEntries,
} from './utils/glossaryMeta';

const GlossaryView = lazyWithRetry(() =>
  import('./components/GlossaryView').then((m) => ({ default: m.GlossaryView }))
);
const AISettingsView = lazyWithRetry(() =>
  import('./components/AISettingsView').then((m) => ({ default: m.AISettingsView }))
);
const NewStoryModal = lazyWithRetry(() =>
  import('./components/NewStoryModal').then((m) => ({ default: m.NewStoryModal }))
);
const ChapterRawSourceModal = lazyWithRetry(() =>
  import('./components/ChapterRawSourceModal').then((m) => ({ default: m.ChapterRawSourceModal }))
);
const ExportModal = lazyWithRetry(() =>
  import('./components/ExportModal').then((m) => ({ default: m.ExportModal }))
);
const WorkspaceBackupModal = lazyWithRetry(() =>
  import('./components/WorkspaceBackupModal').then((m) => ({ default: m.WorkspaceBackupModal }))
);
const CloudSyncModal = lazyWithRetry(() =>
  import('./components/CloudSyncModal').then((m) => ({ default: m.CloudSyncModal }))
);
const NovelSyncConfirmModal = lazyWithRetry(() =>
  import('./components/NovelSyncConfirmModal').then((m) => ({ default: m.NovelSyncConfirmModal }))
);
const NovelMediaModal = lazyWithRetry(() =>
  import('./components/NovelMediaModal').then((m) => ({ default: m.NovelMediaModal }))
);

const LazyViewFallback: React.FC = () => (
  <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-16 flex flex-col items-center justify-center gap-3 text-[var(--muted)]">
    <div className="w-7 h-7 rounded-full border-2 border-[var(--line-2)] border-t-[var(--accent)] animate-spin" />
    <span className="text-xs font-medium">Đang mở không gian làm việc…</span>
  </div>
);
import { deduplicateWorkspaceNovels, mergeWorkspaceNovels } from './utils/workspaceBackup';
import { loadAllOfflineNovels } from './utils/offlineNovelCache';
import { computeLibraryMetrics } from './utils/novelMetrics';
import { moveChaptersToTrash } from './utils/chapterTrash';
import { evaluateChapterQA } from './utils/qaScanner';
import { splitTextIntoChapters } from './utils/chapterImporter';
import { detectCorruptedChapterAsNovelTitle } from './utils/titleTranslator';
import { maskKeyString, parseBulkApiKeys } from './utils/hanziScanner';
import {
  flushLatestNovelsNow,
  loadLegacyNovelsSync,
  loadNovelsCatalogCache,
  loadNovelsFromIndexedDB,
  persistNovelsToLocalStore,
  saveNovelsCatalogCache,
  setMemoryLatestNovels,
} from './utils/novelStorage';
import {
  STORAGE_AI_KEY,
  STORAGE_GLOSSARY_KEY,
  STORAGE_THEME_KEY,
} from './utils/workspaceBackup';

const DEFAULT_AI_CONFIG: AIConfig = {
  activeProvider: 'gemini',
  autoFallback: true,
  primarySlot: {
    provider: 'gemini',
    model: 'gemini-4-hydrogen',
  },
  secondarySlot: {
    provider: 'gemini',
    model: 'gemini-3.5-flash-lite',
  },
  geminiModel: 'gemini-4-hydrogen',
  geminiKeys: [],
  xingchi: {
    baseUrl: 'https://api.xingchiapi.com/v1',
    modelCatalogUrl: 'https://api.xingchiapi.com/v1/models',
    model: 'gpt-6.1-sol',
    wireApi: 'responses',
    bearerToken: '',
    apiKeys: [],
    httpHeaders: {
      'x-openai-actor-authorization': 'local-image-extension',
    },
    discoveredModels: [...DEFAULT_XINGCHI_MODELS],
    stream: true,
    reasoningEffort: 'auto',
  },
  indexTranslate: normalizeIndexTranslateConfig({
    baseUrl: 'https://index-translate.bilibili.com/v1',
    model: 'Index-Translate-35B-A3B',
    apiKey: '',
    temperature: 0.25,
    chunkChars: DEFAULT_INDEX_TRANSLATE_CHUNK_CHARS,
  }),
  freeOpenAI: createDefaultFreeOpenAIConfig(),
};

function sanitizeProvider(raw: unknown): AIProviderType {
  if (raw === 'xingchi') return 'xingchi';
  if (raw === 'index_translate') return 'index_translate';
  if (raw === 'free_openai') return 'free_openai';
  return 'gemini';
}

function getDefaultModelForProvider(cfg: AIConfig, provider: AIProviderType): string {
  if (provider === 'gemini') return cfg.geminiModel || 'gemini-4-hydrogen';
  if (provider === 'index_translate') {
    return cfg.indexTranslate?.model || 'Index-Translate-35B-A3B';
  }
  if (provider === 'free_openai') {
    return cfg.freeOpenAI?.model || DEFAULT_FREE_OPENAI_MODEL;
  }
  return cfg.xingchi.model || 'gpt-6.1-sol';
}

function mergeSavedAIConfig(saved: Partial<AIConfig> | null | undefined): AIConfig {
  if (!saved || typeof saved !== 'object') return DEFAULT_AI_CONFIG;
  const savedGeminiKeys: GeminiKeyItem[] = Array.isArray(saved.geminiKeys)
    ? saved.geminiKeys
        .filter((k) => k && k.source !== 'db' && typeof k.key === 'string' && k.key.trim().length > 0)
        .map((k) => ({ ...k, source: 'local' as const }))
    : DEFAULT_AI_CONFIG.geminiKeys;

  const savedXingchiKeys = Array.isArray(saved.xingchi?.apiKeys)
    ? saved.xingchi.apiKeys
        .filter((k) => k && k.source !== 'db' && typeof k.key === 'string' && k.key.trim().length > 0)
        .map((k) => ({ ...k, source: 'local' as const }))
    : [];
  const legacyBearer = (saved.xingchi?.bearerToken || '').trim();
  const migratedXingchiKeys: GeminiKeyItem[] =
    savedXingchiKeys.length > 0
      ? savedXingchiKeys
      : legacyBearer
      ? parseBulkApiKeys(legacyBearer).map((k, idx) => ({
          id: `xk-migrated-${idx}`,
          key: k,
          masked: maskKeyString(k),
          status: idx === 0 ? 'active' : 'ready',
          usageCount: 0,
          source: 'local' as const,
        }))
      : [];

  const base: AIConfig = {
    ...DEFAULT_AI_CONFIG,
    ...saved,
    geminiKeys: savedGeminiKeys,
    xingchi: {
      ...DEFAULT_AI_CONFIG.xingchi,
      ...(saved.xingchi || {}),
      bearerToken: migratedXingchiKeys.length > 0 ? legacyBearer : '',
      wireApi:
        (saved.xingchi?.baseUrl || DEFAULT_AI_CONFIG.xingchi.baseUrl).toLowerCase().includes('xingchiapi.com')
          ? 'responses'
          : saved.xingchi?.wireApi === 'chat'
          ? 'chat'
          : 'responses',
      apiKeys: migratedXingchiKeys,
      httpHeaders: {
        ...DEFAULT_AI_CONFIG.xingchi.httpHeaders,
        ...(saved.xingchi?.httpHeaders || {}),
      },
      discoveredModels: Array.from(
        new Set([
          ...(Array.isArray(saved.xingchi?.discoveredModels)
            ? saved.xingchi.discoveredModels.filter(
                (m): m is string => typeof m === 'string' && m.trim().length > 0
              )
            : []),
          ...DEFAULT_XINGCHI_MODELS,
        ])
      ),
      stream: typeof saved.xingchi?.stream === 'boolean' ? saved.xingchi.stream : true,
      reasoningEffort:
        saved.xingchi?.reasoningEffort === 'none' ||
        saved.xingchi?.reasoningEffort === 'minimal' ||
        saved.xingchi?.reasoningEffort === 'low' ||
        saved.xingchi?.reasoningEffort === 'medium'
          ? saved.xingchi.reasoningEffort
          : 'auto',
    },
    indexTranslate: normalizeIndexTranslateConfig({
      ...DEFAULT_AI_CONFIG.indexTranslate,
      ...(saved.indexTranslate || {}),
    }),
    freeOpenAI: (() => {
      const def = createDefaultFreeOpenAIConfig();
      const raw = saved.freeOpenAI;
      if (!raw || typeof raw !== 'object') return def;
      const presetId = sanitizeFreeOpenAIPresetId(raw.presetId);
      const presetMeta = FREE_OPENAI_PRESETS.find((p) => p.id === presetId) || FREE_OPENAI_PRESETS[0];
      const filterKeys = (list: unknown): GeminiKeyItem[] =>
        Array.isArray(list)
          ? (list as GeminiKeyItem[])
              .filter((k) => k && typeof k.key === 'string' && k.key.trim().length > 0)
              .map((k) => ({ ...k, source: 'local' as const }))
          : [];
      const profiles: NonNullable<AIConfig['freeOpenAI']['profiles']> = {};
      if (raw.profiles && typeof raw.profiles === 'object') {
        for (const p of FREE_OPENAI_PRESETS) {
          const item = raw.profiles[p.id];
          if (!item || typeof item !== 'object') continue;
          profiles[p.id] = {
            baseUrl: typeof item.baseUrl === 'string' ? item.baseUrl.trim() : p.baseUrl,
            model: typeof item.model === 'string' ? item.model.trim() : p.defaultModel,
            apiKeys: filterKeys(item.apiKeys),
            temperature: Number.isFinite(Number(item.temperature))
              ? Math.min(1.5, Math.max(0, Number(item.temperature)))
              : p.recommendedTemperature,
            chunkChars: Number.isFinite(Number(item.chunkChars))
              ? Math.min(8000, Math.max(600, Math.round(Number(item.chunkChars))))
              : p.recommendedChunkChars,
          };
        }
      }
      return {
        presetId,
        baseUrl:
          typeof raw.baseUrl === 'string' && (raw.baseUrl.trim() || presetId === 'custom')
            ? raw.baseUrl.trim()
            : presetMeta.baseUrl,
        model:
          typeof raw.model === 'string' && (raw.model.trim() || presetId === 'custom')
            ? raw.model.trim()
            : presetMeta.defaultModel,
        apiKeys: filterKeys(raw.apiKeys),
        temperature: Number.isFinite(Number(raw.temperature))
          ? Math.min(1.5, Math.max(0, Number(raw.temperature)))
          : presetMeta.recommendedTemperature,
        chunkChars: Number.isFinite(Number(raw.chunkChars))
          ? Math.min(8000, Math.max(600, Math.round(Number(raw.chunkChars))))
          : presetMeta.recommendedChunkChars,
        profiles,
      };
    })(),
  };

  const primaryProvider = sanitizeProvider(saved.primarySlot?.provider || base.activeProvider);
  const primaryModel =
    (saved.primarySlot?.provider === primaryProvider ? saved.primarySlot?.model?.trim() : '') ||
    getDefaultModelForProvider(base, primaryProvider);

  const rawSecondaryProvider = saved.secondarySlot?.provider as string | undefined;
  const secondarySlot =
    saved.secondarySlot === null || rawSecondaryProvider === 'ollama'
      ? null
      : rawSecondaryProvider
      ? (() => {
          const secProvider = sanitizeProvider(rawSecondaryProvider);
          return {
            provider: secProvider,
            model: saved.secondarySlot?.model || getDefaultModelForProvider(base, secProvider),
          };
        })()
      : DEFAULT_AI_CONFIG.secondarySlot;

  return {
    ...base,
    activeProvider: primaryProvider,
    primarySlot: { provider: primaryProvider, model: primaryModel },
    secondarySlot,
  };
}

function loadSaved<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const LEGACY_SAMPLE_IDS = new Set(['novel-thanh-van', 'novel-bach-lien']);

export default function App() {
  const [view, setView] = useState<AppView>('library');
  const [novels, setNovels] = useState<Novel[]>(() =>
    deduplicateWorkspaceNovels(
      loadLegacyNovelsSync([]).filter((n) => !LEGACY_SAMPLE_IDS.has(n.id))
    )
  );
  const [catalogFallbackNovels, setCatalogFallbackNovels] = useState<Novel[]>(() =>
    deduplicateWorkspaceNovels(
      loadNovelsCatalogCache().filter((n) => !LEGACY_SAMPLE_IDS.has(n.id))
    )
  );
  const [novelsHydrated, setNovelsHydrated] = useState(false);
  const [isCloudLibraryLoading, setIsCloudLibraryLoading] = useState<boolean>(
    () => Boolean(isSupabaseConfigured && supabase)
  );
  const [isChaptersHydrating, setIsChaptersHydrating] = useState<boolean>(false);
  const [loadingChapterKey, setLoadingChapterKey] = useState<string | null>(null);
  const [loadingTocNovelId, setLoadingTocNovelId] = useState<string | null>(null);
  const [hydratingNovelId, setHydratingNovelId] = useState<string | null>(null);
  const [hydratingNovelProgress, setHydratingNovelProgress] = useState<{
    loaded: number;
    total: number;
  } | null>(null);
  const tocInFlightRef = useRef<Map<string, Promise<Chapter[]>>>(new Map());
  const chapterInFlightRef = useRef<Map<string, Promise<Chapter | null>>>(new Map());
  const fullNovelInFlightRef = useRef<Map<string, Promise<Chapter[]>>>(new Map());

  useEffect(() => {
    if (!novelsHydrated) return;
    let active = true;
    void loadAllOfflineNovels().then((offlineNovels) => {
      if (!active || offlineNovels.length === 0) return;
      const cleanOffline = offlineNovels.filter((n) => !LEGACY_SAMPLE_IDS.has(n.id));
      if (cleanOffline.length === 0) return;
      setNovels((prev) => mergeWorkspaceNovels(prev, cleanOffline));
    });
    return () => {
      active = false;
    };
  }, [novelsHydrated]);
  const [glossary, setGlossary] = useState<GlossaryEntry[]>(() => {
    const saved = loadSaved<GlossaryEntry[]>(STORAGE_GLOSSARY_KEY, []);
    const hydrated = hydrateGlossaryEntries(saved);
    const inbox = loadLocalInboxEntries();
    if (inbox.length === 0) return hydrated;
    const keys = new Set(hydrated.map((g) => `${g.novelId || ''}::${g.hanzi.trim()}`));
    const missingInbox = inbox.filter((g) => !keys.has(`${g.novelId || ''}::${g.hanzi.trim()}`));
    return [...missingInbox, ...hydrated];
  });
  const glossaryRef = useRef<GlossaryEntry[]>(glossary);
  glossaryRef.current = glossary;
  const [aiConfig, setAiConfig] = useState<AIConfig>(() =>
    mergeSavedAIConfig(loadSaved<Partial<AIConfig> | null>(STORAGE_AI_CONFIG_KEY_SAFE(), null))
  );
  const [isDark, setIsDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_THEME_KEY) === 'dark';
    } catch {
      return false;
    }
  });
  const [autoNightMode, setAutoNightMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(STORAGE_AUTO_NIGHT_KEY) === 'true';
    } catch {
      return false;
    }
  });

  const initialUrlParamsRef = useRef<{
    view?: string | null;
    novelId?: string | null;
    chapterId?: string | null;
    slug?: string | null;
    chapterNumber?: number | null;
    openDetail?: boolean;
    resolved: boolean;
  }>(
    (() => {
      try {
        const parsed = parseAppRoute(window.location.pathname, window.location.search);
        return {
          view: parsed.view || null,
          novelId: parsed.legacyNovelId || null,
          chapterId: parsed.legacyChapterId || null,
          slug: parsed.slug || null,
          chapterNumber: parsed.chapterNumber ?? null,
          openDetail: parsed.kind === 'novel',
          resolved: false,
        };
      } catch {
        return { resolved: true };
      }
    })()
  );
  const [externalOpenNovelId, setExternalOpenNovelId] = useState<string | null>(null);
  const [activeDetailNovel, setActiveDetailNovel] = useState<Novel | null>(null);
  const [notifications, setNotifications] = useState<ReaderNotification[]>(() => getNotifications());
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const notifMenuRef = useRef<HTMLDivElement>(null);

  const [pendingBatchQueue, setPendingBatchQueue] = useState<{
    novelId: string;
    chapterIds: string[];
    nonce: number;
  } | null>(null);
  const [focusBatchNovel, setFocusBatchNovel] = useState<{
    novelId: string;
    nonce: number;
  } | null>(null);

  const [activeNovelId, setActiveNovelId] = useState<string>(novels[0]?.id || '');
  const [activeChapterId, setActiveChapterId] = useState<string>(
    novels[0]?.chapters[0]?.id || ''
  );
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [isRawSourceOpen, setIsRawSourceOpen] = useState(false);
  const [isBackupOpen, setIsBackupOpen] = useState(false);
  const [isCloudOpen, setIsCloudOpen] = useState(false);
  const [syncTargetNovelId, setSyncTargetNovelId] = useState<string | null>(null);
  const [mediaTargetNovelId, setMediaTargetNovelId] = useState<string | null>(null);
  const [supabaseUser, setSupabaseUser] = useState<User | null>(null);
  const [autoCloudSync, setAutoCloudSync] = useState<boolean>(() => {
    try {
      return localStorage.getItem('vanmaccac_auto_cloud_sync_v1') !== 'false';
    } catch {
      return true;
    }
  });
  const [outboxSnap, setOutboxSnap] = useState<OutboxSnapshot>(() => getOutboxSnapshot());
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [modalDefaultNovelId, setModalDefaultNovelId] = useState<string | undefined>(undefined);
  const [modalDefaultTab, setModalDefaultTab] = useState<'bulk' | 'single' | undefined>(undefined);
  const [modalDefaultChapterNumber, setModalDefaultChapterNumber] = useState<number | undefined>(
    undefined
  );
  const [deletedChapterUndo, setDeletedChapterUndo] = useState<{
    novelId: string;
    novelTitle: string;
    syncToCloud: boolean;
    mode: ChapterDeleteMode;
    entries: Array<{ chapter: Novel['chapters'][number]; index: number }>;
  } | null>(null);
  const pendingDeleteUndoRef = useRef<{
    novelId: string;
    novelTitle: string;
    syncToCloud: boolean;
    mode: ChapterDeleteMode;
    entries: Array<{ chapter: Novel['chapters'][number]; index: number }>;
  } | null>(null);
  const undoDeleteTimerRef = useRef<number | null>(null);
  const [exportTarget, setExportTarget] = useState<{ novelId: string; chapterId?: string } | null>(
    null
  );
  const [adminSession, setAdminSession] = useState<AdminSession | null>(() => {
    try {
      const raw = sessionStorage.getItem('vanmaccac_admin_session_v1');
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<AdminSession>;
      if (typeof parsed.token === 'string' && parsed.token && typeof parsed.username === 'string') {
        setAdminAuthToken(parsed.token);
        const isOwner = Boolean(parsed.isOwner);
        const permissions = isOwner
          ? [...ALL_ADMIN_PERMISSIONS]
          : sanitizeAdminPermissions(parsed.permissions);
        return {
          token: parsed.token,
          username: parsed.username,
          isOwner,
          permissions,
        };
      }
      return null;
    } catch {
      return null;
    }
  });
  const [isAdminLoginOpen, setIsAdminLoginOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('vanmaccac_sidebar_rail_v1') === 'true';
    } catch {
      return false;
    }
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [dbVaultInfo, setDbVaultInfo] = useState<DbKeyVaultState | null>(null);
  const [dbVaultError, setDbVaultError] = useState<string | null>(null);
  const [dbVaultLoading, setDbVaultLoading] = useState(false);
  const [rawUpdateMap, setRawUpdateMap] = useState<Record<string, RawNovelUpdateInfo>>({});
  const [checkingRawUpdates, setCheckingRawUpdates] = useState(false);
  const [pullingRawNovelId, setPullingRawNovelId] = useState<string | null>(null);
  const [rawPullFeedback, setRawPullFeedback] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);
  const rawAutoCheckedRef = useRef(false);
  const [serverDbMode, setServerDbMode] = useState<'postgres' | 'service_role' | 'none'>('none');
  const lastSavedDbSettingsSigRef = useRef<string>('');

  const isAdmin = Boolean(adminSession?.token);
  const isOwner = Boolean(adminSession?.token && adminSession.isOwner);
  const canEdit = isAdmin && hasAdminPermission(adminSession, 'editor');
  const canTranslate = isAdmin && hasAdminPermission(adminSession, 'translator');
  const canConfigApi = isAdmin && hasAdminPermission(adminSession, 'api');
  const canManageUsers = isOwner;
  const canOpenSettingsTab = canConfigApi;
  const canOpenGlossaryTab = canEdit || canTranslate;
  const permissionSummaryText = formatPermissionSummary(adminSession);
  const [visitedAdminTabs, setVisitedAdminTabs] = useState<Set<AppView>>(() => new Set());
  const [visitedStats, setVisitedStats] = useState<boolean>(false);

  useEffect(() => {
    if (view === 'stats') {
      setVisitedStats(true);
    }
  }, [view]);

  useEffect(() => {
    if (!isAdmin) {
      setVisitedAdminTabs((prev) => (prev.size === 0 ? prev : new Set()));
      return;
    }
    if (
      (view === 'batch' && canTranslate) ||
      (view === 'auditor' && canTranslate) ||
      (view === 'glossary' && canOpenGlossaryTab) ||
      (view === 'settings' && canOpenSettingsTab)
    ) {
      setVisitedAdminTabs((prev) => {
        if (prev.has(view)) return prev;
        const next = new Set(prev);
        next.add(view);
        return next;
      });
    }
  }, [isAdmin, view, canTranslate, canOpenGlossaryTab, canOpenSettingsTab]);

  // Redirect safely if the current tab's permission is revoked in real time
  useEffect(() => {
    if (view === 'batch' && !canTranslate) setView('library');
    else if (view === 'auditor' && !canTranslate) setView('library');
    else if (view === 'glossary' && !canOpenGlossaryTab) setView('library');
    else if (view === 'settings' && !canOpenSettingsTab) setView('library');
  }, [view, canTranslate, canOpenGlossaryTab, canOpenSettingsTab]);

  const buildNonSecretSettingsSig = (cfg: AIConfig): string =>
    JSON.stringify({
      activeProvider: cfg.activeProvider,
      autoFallback: cfg.autoFallback,
      primarySlot: cfg.primarySlot,
      secondarySlot: cfg.secondarySlot,
      geminiModel: cfg.geminiModel,
      xingchi: {
        baseUrl: cfg.xingchi.baseUrl,
        modelCatalogUrl: cfg.xingchi.modelCatalogUrl,
        model: cfg.xingchi.model,
        wireApi: cfg.xingchi.wireApi,
        httpHeaders: cfg.xingchi.httpHeaders,
        discoveredModels: cfg.xingchi.discoveredModels,
        stream: cfg.xingchi.stream ?? true,
        reasoningEffort: cfg.xingchi.reasoningEffort ?? 'auto',
      },
      indexTranslate: normalizeIndexTranslateConfig(cfg.indexTranslate),
      freeOpenAI: buildNonSecretFreeOpenAISettings(cfg.freeOpenAI),
    });

  const refreshDbKeyVault = useCallback(async () => {
    if (!adminSession?.token) return;
    setDbVaultLoading(true);
    setDbVaultError(null);
    try {
      const vault = await fetchDbKeyVault();
      setDbVaultInfo(vault);

      setAiConfig((prev) => {
        const localGemini = prev.geminiKeys.filter(
          (k) => k.source !== 'db' && typeof k.key === 'string' && k.key.trim().length > 0
        );
        const localXingchi = (prev.xingchi.apiKeys || []).filter(
          (k) => k.source !== 'db' && typeof k.key === 'string' && k.key.trim().length > 0
        );

        const nextGeminiKeys = vault.configured && !vault.missingTable
          ? [...vault.geminiKeys, ...localGemini]
          : prev.geminiKeys;

        const nextXingchiKeys = vault.configured && !vault.missingTable
          ? [...vault.xingchiKeys, ...localXingchi]
          : prev.xingchi.apiKeys;

        const mergedSettings = vault.settings;
        const nextConfig: AIConfig = {
          ...prev,
          ...(mergedSettings
            ? {
                activeProvider: mergedSettings.activeProvider,
                autoFallback: mergedSettings.autoFallback,
                primarySlot: mergedSettings.primarySlot,
                secondarySlot: mergedSettings.secondarySlot,
                geminiModel: mergedSettings.geminiModel,
              }
            : {}),
          geminiKeys: nextGeminiKeys,
          xingchi: {
            ...prev.xingchi,
            ...(mergedSettings?.xingchi || {}),
            apiKeys: nextXingchiKeys,
            bearerToken: localXingchi.length > 0 ? prev.xingchi.bearerToken : '',
            discoveredModels: Array.from(
              new Set([
                ...(mergedSettings?.xingchi?.discoveredModels || prev.xingchi.discoveredModels || []),
                ...DEFAULT_XINGCHI_MODELS,
              ])
            ),
            stream:
              typeof mergedSettings?.xingchi?.stream === 'boolean'
                ? mergedSettings.xingchi.stream
                : prev.xingchi.stream ?? true,
            reasoningEffort:
              mergedSettings?.xingchi?.reasoningEffort === 'none' ||
              mergedSettings?.xingchi?.reasoningEffort === 'minimal' ||
              mergedSettings?.xingchi?.reasoningEffort === 'low' ||
              mergedSettings?.xingchi?.reasoningEffort === 'medium'
                ? mergedSettings.xingchi.reasoningEffort
                : prev.xingchi.reasoningEffort ?? 'auto',
          },
          indexTranslate: normalizeIndexTranslateConfig({
            ...prev.indexTranslate,
            ...(mergedSettings?.indexTranslate || {}),
            // Keep any optional self-hosted apiKey entered locally; never pulled from ai_settings
            apiKey: prev.indexTranslate?.apiKey || '',
          }),
          freeOpenAI: (() => {
            const remote = mergedSettings?.freeOpenAI;
            if (!remote) return prev.freeOpenAI;
            const mergedProfiles: NonNullable<AIConfig['freeOpenAI']['profiles']> = {
              ...(prev.freeOpenAI.profiles || {}),
            };
            if (remote.profiles && typeof remote.profiles === 'object') {
              for (const p of FREE_OPENAI_PRESETS) {
                const rp = remote.profiles[p.id];
                if (!rp) continue;
                const localProfile = mergedProfiles[p.id];
                mergedProfiles[p.id] = {
                  baseUrl: rp.baseUrl ?? localProfile?.baseUrl ?? p.baseUrl,
                  model: rp.model ?? localProfile?.model ?? p.defaultModel,
                  apiKeys: localProfile?.apiKeys || [],
                  temperature: rp.temperature ?? localProfile?.temperature ?? p.recommendedTemperature,
                  chunkChars: rp.chunkChars ?? localProfile?.chunkChars ?? p.recommendedChunkChars,
                };
              }
            }
            const nextPresetId = sanitizeFreeOpenAIPresetId(
              remote.presetId || prev.freeOpenAI.presetId
            );
            const activeKeys =
              nextPresetId === prev.freeOpenAI.presetId
                ? prev.freeOpenAI.apiKeys || []
                : mergedProfiles[nextPresetId]?.apiKeys || [];
            return {
              ...prev.freeOpenAI,
              presetId: nextPresetId,
              baseUrl: remote.baseUrl ?? prev.freeOpenAI.baseUrl,
              model: remote.model ?? prev.freeOpenAI.model,
              temperature: remote.temperature ?? prev.freeOpenAI.temperature,
              chunkChars: remote.chunkChars ?? prev.freeOpenAI.chunkChars,
              apiKeys: activeKeys,
              profiles: mergedProfiles,
            };
          })(),
        };

        lastSavedDbSettingsSigRef.current = buildNonSecretSettingsSig(nextConfig);
        return nextConfig;
      });
    } catch (err) {
      setDbVaultError(
        err instanceof Error ? err.message : 'Không thể kết nối tới /api/ai/keys.'
      );
    } finally {
      setDbVaultLoading(false);
    }
  }, [adminSession?.token]);

  useEffect(() => {
    try {
      localStorage.setItem('vanmaccac_sidebar_rail_v1', sidebarCollapsed ? 'true' : 'false');
    } catch {
      // ignore
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    setAdminAuthToken(adminSession?.token ?? null);
    try {
      if (adminSession?.token) {
        sessionStorage.setItem('vanmaccac_admin_session_v1', JSON.stringify(adminSession));
      } else {
        sessionStorage.removeItem('vanmaccac_admin_session_v1');
      }
    } catch {
      // ignore storage errors
    }
  }, [adminSession]);

  const syncAdminSessionPermissions = useCallback(async (tokenOverride?: string) => {
    const token = tokenOverride || adminSession?.token;
    if (!token) return;
    try {
      const res = await fetch('/api/admin/status', {
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Admin-Token': token,
        },
      });
      if (!res.ok) return;
      const data = (await res.json()) as {
        authenticated?: boolean;
        username?: string | null;
        isOwner?: boolean;
        permissions?: unknown;
      };
      if (data.authenticated === false) {
        setAdminSession((curr) => (curr?.token === token ? null : curr));
        return;
      }
      const nextOwner = Boolean(data.isOwner);
      const nextPerms: AdminPermission[] = nextOwner
        ? [...ALL_ADMIN_PERMISSIONS]
        : sanitizeAdminPermissions(data.permissions);
      setAdminSession((curr) => {
        if (!curr || curr.token !== token) return curr;
        const sameOwner = Boolean(curr.isOwner) === nextOwner;
        const currPerms = curr.permissions || [];
        const samePerms =
          currPerms.length === nextPerms.length &&
          currPerms.every((p, idx) => p === nextPerms[idx]);
        if (sameOwner && samePerms) return curr;
        return {
          ...curr,
          isOwner: nextOwner,
          permissions: nextPerms,
        };
      });
    } catch {
      // ignore transient network check failure
    }
  }, [adminSession?.token]);

  useEffect(() => {
    setAdminUnauthorizedHandler(() => {
      setAdminAuthToken(null);
      setAdminSession(null);
      setIsAdminLoginOpen(true);
    });
    setAdminPermissionChangedHandler(() => {
      void syncAdminSessionPermissions();
    });
    return () => {
      setAdminUnauthorizedHandler(null);
      setAdminPermissionChangedHandler(null);
    };
  }, [syncAdminSessionPermissions]);

  useEffect(() => {
    const initialToken = adminSession?.token;
    if (!initialToken) return;
    void syncAdminSessionPermissions(initialToken);
  }, []);

  useEffect(() => {
    if (adminSession?.token && (canConfigApi || canTranslate)) {
      void refreshDbKeyVault();
    } else {
      setDbVaultInfo(null);
      setDbVaultError(null);
      lastSavedDbSettingsSigRef.current = '';
    }
  }, [adminSession?.token, canConfigApi, canTranslate, refreshDbKeyVault]);

  function STORAGE_AI_CONFIG_KEY_SAFE() {
    return STORAGE_AI_KEY;
  }

  useEffect(() => {
    let active = true;
    let authUnsub: (() => void) | null = null;

    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then((h: { hasDatabaseUrl?: boolean; hasSupabaseServiceRole?: boolean } | null) => {
        if (!active || !h) return;
        if (h.hasDatabaseUrl) setServerDbMode('postgres');
        else if (h.hasSupabaseServiceRole) setServerDbMode('service_role');
        else setServerDbMode('none');
      })
      .catch(() => {});

    if (isSupabaseConfigured && supabase) {
      void supabase.auth.getSession().then(({ data }) => {
        if (active) setSupabaseUser(data.session?.user ?? null);
      });
      const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
        if (active) setSupabaseUser(session?.user ?? null);
      });
      authUnsub = () => sub.subscription.unsubscribe();
    }

    // Fire IndexedDB hydration AND Supabase published library fetch IN PARALLEL (no waterfall!)
    void loadNovelsFromIndexedDB([]).then(({ novels: storedNovels, source }) => {
      if (!active) return;
      if (source !== 'fallback') {
        const cleaned = deduplicateWorkspaceNovels(
          storedNovels.filter((n) => !LEGACY_SAMPLE_IDS.has(n.id))
        );
        if (cleaned.length !== storedNovels.length) {
          LEGACY_SAMPLE_IDS.forEach((id) => {
            void removeOutboxEntriesForNovel(id);
          });
        }
        // Preserve any cloud novels that may have arrived first while keeping local drafts authoritative
        setNovels((prev) => (prev.length > 0 ? mergeWorkspaceNovels(cleaned, prev) : cleaned));
        setActiveNovelId((curr) =>
          cleaned.some((n) => n.id === curr) ? curr : cleaned[0]?.id || ''
        );
        setActiveChapterId((curr) => {
          const owner = cleaned.find((n) => n.chapters.some((c) => c.id === curr));
          return owner ? curr : cleaned[0]?.chapters[0]?.id || '';
        });
        if (cleaned.length > 0) {
          setIsCloudLibraryLoading(false);
        }
      }
      setNovelsHydrated(true);
    });

    // Tier 1: Fetch ultra-lightweight catalog metadata + SQL counts ONLY (0 bytes of chapter text!)
    void fetchPublicCatalogFast()
      .then((catalogNovels) => {
        if (!active) return;
        const cleanedCatalog = deduplicateWorkspaceNovels(
          catalogNovels.filter((n) => !LEGACY_SAMPLE_IDS.has(n.id))
        );
        if (cleanedCatalog.length > 0) {
          setCatalogFallbackNovels(cleanedCatalog);
          saveNovelsCatalogCache(cleanedCatalog);
          setNovels((prev) => mergeWorkspaceNovels(prev, cleanedCatalog));
          setActiveNovelId((curr) =>
            curr && cleanedCatalog.some((n) => n.id === curr)
              ? curr
              : curr || cleanedCatalog[0]?.id || ''
          );
          setIsCloudLibraryLoading(false);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!active) return;
        setIsCloudLibraryLoading(false);
        setIsChaptersHydrating(false);
      });

    const handleBeforeUnload = () => {
      flushLatestNovelsNow();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushLatestNovelsNow();
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    window.addEventListener('pagehide', handleBeforeUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      active = false;
      authUnsub?.();
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('pagehide', handleBeforeUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, []);

  const [progressSyncRevision, setProgressSyncRevision] = useState(0);
  const [readerSyncCode, setReaderSyncCode] = useState<string | null>(() => getSavedSyncCode());
  const [isSyncCodeModalOpen, setIsSyncCodeModalOpen] = useState(false);
  const progressPushTimersRef = useRef<Map<string, number>>(new Map());
  const pendingProgressRef = useRef<Map<string, NovelReadingProgress>>(new Map());
  const progressOwnerReadyRef = useRef<string | null>(null);
  const prevProgressOwnerRef = useRef<string | null>(getSavedProgressOwner());

  const readLocalProgressMap = readActiveProgressMap;
  const writeLocalProgressMap = writeActiveProgressMap;

  const currentProgressOwner = useMemo(() => {
    if (supabaseUser?.id && isSupabaseConfigured && supabase) {
      return {
        kind: 'supabase' as const,
        ownerKey: `sb:${supabaseUser.id}`,
        userId: supabaseUser.id,
      };
    }
    if (adminSession?.token) {
      return {
        kind: 'admin' as const,
        ownerKey: `adm:${(adminSession.username || 'owner').trim().toLowerCase()}`,
        token: adminSession.token,
      };
    }
    if (readerSyncCode) {
      return {
        kind: 'code' as const,
        ownerKey: `code:${readerSyncCode}`,
        code: readerSyncCode,
      };
    }
    return {
      kind: 'guest' as const,
      ownerKey: 'guest',
    };
  }, [supabaseUser?.id, adminSession?.token, adminSession?.username, readerSyncCode]);

  const currentProgressOwnerRef = useRef(currentProgressOwner);
  currentProgressOwnerRef.current = currentProgressOwner;

  const pushProgressMapForOwner = useCallback(
    async (
      owner: typeof currentProgressOwner,
      payloadMap: Record<string, NovelReadingProgress>,
      options?: ProgressPushOptions
    ): Promise<void> => {
      const entries = Object.entries(payloadMap);
      if (entries.length === 0 || owner.kind === 'guest') return;
      if (owner.kind === 'supabase') {
        await Promise.all(
          entries.map(([nId, prog]) => upsertReadingProgressToCloud(owner.userId, nId, prog))
        );
      } else if (owner.kind === 'admin') {
        await pushAdminAccountProgressBatch(owner.token, payloadMap, options);
      } else if (owner.kind === 'code') {
        await pushGuestSyncProgressBatch(owner.code, payloadMap, options);
      }
    },
    []
  );

  const flushPendingProgress = useCallback(
    (ownerOverride?: typeof currentProgressOwner, options?: ProgressPushOptions) => {
      const owner = ownerOverride || currentProgressOwnerRef.current;
      if (owner.kind === 'guest') return;
      const localMap = readLocalProgressMap();
      const dirtyIds = new Set<string>([
        ...readDirtyProgressIds(owner.ownerKey),
        ...Array.from(pendingProgressRef.current.keys()),
      ]);
      if (dirtyIds.size === 0) return;

      const batch: Record<string, NovelReadingProgress> = {};
      dirtyIds.forEach((nId) => {
        const timerId = progressPushTimersRef.current.get(nId);
        if (timerId) {
          window.clearTimeout(timerId);
          progressPushTimersRef.current.delete(nId);
        }
        const prog = pendingProgressRef.current.get(nId) || localMap[nId];
        if (prog) batch[nId] = prog;
      });
      const pushedIds = Object.keys(batch);
      if (pushedIds.length === 0) return;
      pendingProgressRef.current.clear();

      void pushProgressMapForOwner(owner, batch, options)
        .then(() => {
          clearDirtyProgressIds(owner.ownerKey, pushedIds);
        })
        .catch(() => {
          pushedIds.forEach((id) => markDirtyProgressId(owner.ownerKey, id));
        });
    },
    [pushProgressMapForOwner]
  );

  const mergeAndSyncGuestCode = useCallback(
    async (code: string, isNew: boolean): Promise<{ mergedCount: number }> => {
      const normalized = normalizeSyncCode(code);
      if (!normalized) {
        throw new Error('Mã đồng bộ không hợp lệ (định dạng: VMC-XXXX-XXXX).');
      }
      const localMap = readLocalProgressMap();
      const remoteMap = isNew ? {} : await pullGuestSyncProgress(normalized);
      const { merged, changed, localNewerIds } = mergeReadingProgressMaps(localMap, remoteMap);
      if (changed) {
        writeLocalProgressMap(merged);
        setProgressSyncRevision((r) => r + 1);
      }
      const pushTargets = isNew ? merged : Object.fromEntries(localNewerIds.filter((id) => merged[id]).map((id) => [id, merged[id]]));
      if (Object.keys(pushTargets).length > 0) {
        await pushGuestSyncProgressBatch(normalized, pushTargets);
      }
      saveSyncCode(normalized);
      setReaderSyncCode(normalized);
      return { mergedCount: Object.keys(merged).length };
    },
    []
  );

  // Ensure unique per-browser reader ID & handle optional ?sync=VMC-XXXX-XXXX share links
  useEffect(() => {
    getOrCreateReaderId();
    try {
      const url = new URL(window.location.href);
      const syncParam = url.searchParams.get('sync');
      if (!syncParam) return;
      const normalized = normalizeSyncCode(syncParam);
      url.searchParams.delete('sync');
      window.history.replaceState({}, '', url.toString());
      if (normalized) {
        void mergeAndSyncGuestCode(normalized, false).catch(() => {
          saveSyncCode(normalized);
          setReaderSyncCode(normalized);
        });
      }
    } catch {
      // ignore invalid URL
    }
  }, [mergeAndSyncGuestCode]);

  const handleSyncReadingProgress = useCallback(
    (novelId: string, progress: NovelReadingProgress, options?: { immediate?: boolean; keepalive?: boolean }) => {
      if (!novelId) return;
      const owner = currentProgressOwnerRef.current;
      // Plain anonymous guests stay 100% isolated in localStorage (never DEFAULT_WORKSPACE_USER_ID).
      if (owner.kind === 'guest') return;

      pendingProgressRef.current.set(novelId, progress);
      markDirtyProgressId(owner.ownerKey, novelId);

      // Avoid overwriting cloud progress with an early incognito Ch.1 state before initial pull completes
      if (progressOwnerReadyRef.current !== owner.ownerKey) {
        return;
      }

      const sendNow = (useKeepalive: boolean) => {
        const latest = pendingProgressRef.current.get(novelId) || progress;
        pendingProgressRef.current.delete(novelId);
        const pushPromise =
          owner.kind === 'supabase'
            ? upsertReadingProgressToCloud(owner.userId, novelId, latest)
            : owner.kind === 'admin'
              ? pushSingleAdminAccountProgress(owner.token, novelId, latest, { keepalive: useKeepalive })
              : pushSingleGuestSyncProgress(owner.code, novelId, latest, { keepalive: useKeepalive });

        void pushPromise
          .then(() => {
            clearDirtyProgressIds(owner.ownerKey, [novelId]);
          })
          .catch(() => {
            markDirtyProgressId(owner.ownerKey, novelId);
          });
      };

      const prevTimer = progressPushTimersRef.current.get(novelId);
      if (prevTimer) {
        window.clearTimeout(prevTimer);
        progressPushTimersRef.current.delete(novelId);
      }

      if (options?.immediate) {
        sendNow(options.keepalive ?? true);
        return;
      }

      const timer = window.setTimeout(() => {
        progressPushTimersRef.current.delete(novelId);
        sendNow(false);
      }, 1400);
      progressPushTimersRef.current.set(novelId, timer);
    },
    []
  );

  // Flush queued progress automatically when coming back online
  useEffect(() => {
    const onOnline = () => {
      flushPendingProgress();
    };
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('online', onOnline);
    };
  }, [flushPendingProgress]);

  useEffect(() => {
    const timersMap = progressPushTimersRef.current;
    return () => {
      timersMap.forEach((timerId) => window.clearTimeout(timerId));
      timersMap.clear();
    };
  }, []);

  // 2-way Smart Merge on login/account switch + strict guest/account isolation on logout
  useEffect(() => {
    const owner = currentProgressOwner;
    const prevOwnerKey = prevProgressOwnerRef.current;
    prevProgressOwnerRef.current = owner.ownerKey;

    if (owner.kind === 'guest') {
      progressOwnerReadyRef.current = null;
      if (prevOwnerKey && prevOwnerKey !== 'guest') {
        // Restore guest snapshot when logging out so account reading history never leaks
        writeLocalProgressMap(readGuestBackupProgressMap());
        setSavedProgressOwner(null);
        setProgressSyncRevision((r) => r + 1);
      }
      return;
    }

    // Isolate switching between two different accounts or transitioning from guest -> account
    if (!prevOwnerKey || prevOwnerKey === 'guest') {
      writeGuestBackupProgressMap(readLocalProgressMap());
    } else if (prevOwnerKey !== owner.ownerKey) {
      writeLocalProgressMap({});
      setProgressSyncRevision((r) => r + 1);
    }
    setSavedProgressOwner(owner.ownerKey);
    progressOwnerReadyRef.current = null;

    let active = true;
    const loader =
      owner.kind === 'supabase'
        ? fetchReadingProgressFromCloud(owner.userId)
        : owner.kind === 'admin'
          ? pullAdminAccountProgress(owner.token)
          : pullGuestSyncProgress(owner.code);

    void loader
      .then((remoteMap) => {
        if (!active) return;
        const localMap = readLocalProgressMap();
        // Overlay any progress written locally while the pull was in flight
        pendingProgressRef.current.forEach((prog, nId) => {
          const prev = localMap[nId];
          if (!prev || (Number(prog.updatedAt) || 0) >= (Number(prev.updatedAt) || 0)) {
            localMap[nId] = prog;
          }
        });
        const { merged, changed, localNewerIds } = mergeReadingProgressMaps(localMap, remoteMap);
        if (changed) {
          writeLocalProgressMap(merged);
          setProgressSyncRevision((r) => r + 1);
        }
        progressOwnerReadyRef.current = owner.ownerKey;

        const dirtySet = new Set<string>([
          ...localNewerIds,
          ...readDirtyProgressIds(owner.ownerKey),
          ...Array.from(pendingProgressRef.current.keys()),
        ]);
        const pushBatch: Record<string, NovelReadingProgress> = {};
        dirtySet.forEach((nId) => {
          if (merged[nId]) pushBatch[nId] = merged[nId];
        });
        const pushIds = Object.keys(pushBatch);
        pendingProgressRef.current.clear();

        if (pushIds.length > 0) {
          void pushProgressMapForOwner(owner, pushBatch)
            .then(() => {
              clearDirtyProgressIds(owner.ownerKey, pushIds);
            })
            .catch(() => {
              pushIds.forEach((id) => markDirtyProgressId(owner.ownerKey, id));
            });
        }
      })
      .catch(() => {
        if (!active) return;
        // Allow local writes to proceed/queue offline even if initial pull failed
        progressOwnerReadyRef.current = owner.ownerKey;
      });
    return () => {
      active = false;
    };
  }, [currentProgressOwner, pushProgressMapForOwner]);

  useEffect(() => {
    try {
      localStorage.setItem('vanmaccac_auto_cloud_sync_v1', autoCloudSync ? 'true' : 'false');
    } catch {
      // ignore
    }
  }, [autoCloudSync]);

  useEffect(() => {
    const root = document.documentElement;
    if (isDark) root.classList.add('dark');
    else root.classList.remove('dark');
    // Sync browser / PWA status bar theme-color dynamically
    let metaTheme = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
    if (!metaTheme) {
      metaTheme = document.createElement('meta');
      metaTheme.setAttribute('name', 'theme-color');
      document.head.appendChild(metaTheme);
    }
    metaTheme.setAttribute('content', isDark ? '#0E1110' : '#FAF7F2');
    try {
      localStorage.setItem(STORAGE_THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [isDark]);

  // Install lightweight Web Vitals & runtime error capture for Admin ops panel (3.4)
  useEffect(() => {
    installOpsMonitoring();
  }, []);

  // Auto night mode by hour (21:00–05:59) when user opts in (3.3)
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_AUTO_NIGHT_KEY, autoNightMode ? 'true' : 'false');
    } catch {
      // ignore
    }
    if (!autoNightMode) return;
    const applyByHour = () => {
      const hour = new Date().getHours();
      const shouldBeDark = hour >= 21 || hour < 6;
      setIsDark((prev) => (prev === shouldBeDark ? prev : shouldBeDark));
    };
    applyByHour();
    const id = window.setInterval(applyByHour, 5 * 60 * 1000);
    return () => window.clearInterval(id);
  }, [autoNightMode]);

  // Sync in-app notifications when followed novels gain newly translated chapters
  useEffect(() => {
    if (novels.length === 0) return;
    setNotifications(syncNewChapterNotifications(novels));
  }, [novels]);

  // Close notification dropdown on outside click
  useEffect(() => {
    if (!notifMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (notifMenuRef.current && !notifMenuRef.current.contains(e.target as Node)) {
        setNotifMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [notifMenuOpen]);

  // Record reading history entry when entering or switching chapters in Reader
  useEffect(() => {
    if (view !== 'reader' || !activeNovelId || !activeChapterId) return;
    const n = novels.find((x) => x.id === activeNovelId);
    const ch = n?.chapters.find((c) => c.id === activeChapterId);
    if (!n || !ch) return;
    recordReadingHistoryEntry({
      novelId: n.id,
      novelTitle: n.title,
      chapterId: ch.id,
      chapterNumber: ch.number,
      chapterTitle: ch.title,
    });
  }, [view, activeNovelId, activeChapterId, novels]);

  // Track active reading time every 30s only while visible inside Reader
  useEffect(() => {
    if (view !== 'reader' || !activeNovelId) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        addReadingSeconds(activeNovelId, 30);
      }
    }, 30_000);
    return () => window.clearInterval(timer);
  }, [view, activeNovelId]);

  const persistNovelsTimerRef = useRef<number | null>(null);
  const pendingOutboxMapRef = useRef<
    Map<
      string,
      {
        timerId: number;
        payload: Parameters<typeof enqueueOutboxChapters>[0][number];
      }
    >
  >(new Map());

  const flushPendingOutboxRef = useRef<(kickFlush?: boolean) => void>(() => {});
  flushPendingOutboxRef.current = (kickFlush = false) => {
    const entries: Parameters<typeof enqueueOutboxChapters>[0] = [];
    pendingOutboxMapRef.current.forEach((entry) => {
      window.clearTimeout(entry.timerId);
      entries.push(entry.payload);
    });
    pendingOutboxMapRef.current.clear();
    if (entries.length > 0 && isSupabaseConfigured) {
      void enqueueOutboxChapters(entries, { autoFlush: !kickFlush }).then(() => {
        if (kickFlush && (canEdit || canTranslate) && autoCloudSync) {
          void runOutboxFlushRef.current();
        }
      });
      return;
    }
    if (kickFlush && (canEdit || canTranslate) && autoCloudSync && getOutboxSnapshot().pendingCount > 0) {
      void runOutboxFlushRef.current();
    }
  };

  useEffect(() => {
    const onUnloadFlush = () => {
      flushPendingOutboxRef.current(true);
      flushLatestNovelsNow();
    };
    const onVisFlush = () => {
      if (document.visibilityState === 'hidden') {
        flushPendingOutboxRef.current(true);
      }
    };
    window.addEventListener('beforeunload', onUnloadFlush);
    window.addEventListener('pagehide', onUnloadFlush);
    document.addEventListener('visibilitychange', onVisFlush);
    return () => {
      window.removeEventListener('beforeunload', onUnloadFlush);
      window.removeEventListener('pagehide', onUnloadFlush);
      document.removeEventListener('visibilitychange', onVisFlush);
      flushPendingOutboxRef.current();
      if (persistNovelsTimerRef.current !== null) {
        window.clearTimeout(persistNovelsTimerRef.current);
        persistNovelsTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (!novelsHydrated) return;
    // Keep memory pointer fresh immediately for safe beforeunload flushing
    setMemoryLatestNovels(novels);
    if (persistNovelsTimerRef.current !== null) {
      window.clearTimeout(persistNovelsTimerRef.current);
    }
    persistNovelsTimerRef.current = window.setTimeout(() => {
      persistNovelsTimerRef.current = null;
      void persistNovelsToLocalStore(novels);
      if (novels.length > 0) {
        saveNovelsCatalogCache(novels);
      }
    }, 1200);
    return () => {
      if (persistNovelsTimerRef.current !== null) {
        window.clearTimeout(persistNovelsTimerRef.current);
        persistNovelsTimerRef.current = null;
      }
    };
  }, [novels, novelsHydrated]);

  // Apply URL deep-link (/truyen/:slug, /truyen/:slug/chuong-:n, or legacy ?view=...) once novels load
  useEffect(() => {
    if (!novelsHydrated) return;
    const req = initialUrlParamsRef.current;
    if (req.resolved) return;

    const targetNovel = req.slug
      ? matchNovelBySlug(novels, req.slug)
      : req.novelId
      ? matchNovelBySlug(novels, req.novelId)
      : undefined;

    if ((req.novelId || req.slug) && !targetNovel) {
      const timer = window.setTimeout(() => {
        initialUrlParamsRef.current.resolved = true;
      }, 2500);
      return () => window.clearTimeout(timer);
    }

    req.resolved = true;
    if (targetNovel) {
      setActiveNovelId(targetNovel.id);
      if (req.openDetail && req.view !== 'reader') {
        setView('library');
        setExternalOpenNovelId(targetNovel.id);
        return;
      }
      const targetChapter =
        typeof req.chapterNumber === 'number' && req.chapterNumber > 0
          ? targetNovel.chapters.find((c) => c.number === req.chapterNumber)
          : req.chapterId
          ? targetNovel.chapters.find(
              (c) => c.id === req.chapterId || String(c.number) === req.chapterId
            )
          : targetNovel.chapters[0];
      if (targetChapter) {
        setActiveChapterId(targetChapter.id);
      } else if (req.chapterId) {
        setActiveChapterId(req.chapterId);
      }
      if (req.view === 'reader' || (!req.view && (req.chapterId || req.chapterNumber))) {
        setView('reader');
      }
    } else if (req.view === 'reader') {
      setView('reader');
    } else if (req.view === 'stats') {
      setView('stats');
    }
  }, [novels, novelsHydrated]);

  // Keep clean browser URLs & dynamic SEO/OG/canonical tags synced with current view / novel / chapter
  useEffect(() => {
    if (!novelsHydrated || !initialUrlParamsRef.current.resolved) return;
    try {
      let nextUrl = '/';
      if (view === 'reader' && activeNovelId) {
        const n = novels.find((x) => x.id === activeNovelId);
        const ch = n?.chapters.find((c) => c.id === activeChapterId);
        if (n) {
          nextUrl = buildChapterPath(n, ch?.number ?? 1);
          applyPageSeoMeta({
            title: ch
              ? `Chương ${ch.number}: ${ch.title} — ${n.title} | Vân Mặc Các`
              : `${n.title} | Vân Mặc Các`,
            description: n.synopsis || `Đọc ${n.title} (${n.author || 'Khuyết danh'}) tại Vân Mặc Các.`,
            canonicalPath: nextUrl,
            image: n.coverImage,
            type: 'article',
          });
        }
      } else if (view === 'library' && activeDetailNovel) {
        nextUrl = buildNovelPath(activeDetailNovel);
        applyPageSeoMeta({
          title: `${activeDetailNovel.title} — Vân Mặc Các`,
          description:
            activeDetailNovel.synopsis ||
            `Đọc truyện ${activeDetailNovel.title} tác giả ${activeDetailNovel.author || 'Khuyết danh'} tại Vân Mặc Các.`,
          canonicalPath: nextUrl,
          image: activeDetailNovel.coverImage,
          type: 'book',
        });
      } else if (view !== 'library') {
        const params = new URLSearchParams();
        params.set('view', view);
        if (activeNovelId) params.set('novel', activeNovelId);
        nextUrl = `/?${params.toString()}`;
        applyPageSeoMeta({
          title: DEFAULT_SEO_TITLE,
          description: DEFAULT_SEO_DESCRIPTION,
          canonicalPath: nextUrl,
          type: 'website',
        });
      } else {
        nextUrl = '/';
        applyPageSeoMeta({
          title: DEFAULT_SEO_TITLE,
          description: DEFAULT_SEO_DESCRIPTION,
          canonicalPath: '/',
          type: 'website',
        });
      }

      if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
        window.history.replaceState(null, '', nextUrl);
      }
    } catch {
      // ignore history errors
    }
  }, [view, activeNovelId, activeChapterId, activeDetailNovel, novels, novelsHydrated]);

  // Support browser back/forward button for clean URLs & legacy queries
  useEffect(() => {
    const onPopState = () => {
      try {
        const parsed = parseAppRoute(window.location.pathname, window.location.search);
        if (parsed.kind === 'chapter') {
          const found = parsed.slug
            ? matchNovelBySlug(novels, parsed.slug)
            : parsed.legacyNovelId
            ? matchNovelBySlug(novels, parsed.legacyNovelId)
            : undefined;
          if (found) {
            setActiveNovelId(found.id);
            const ch =
              typeof parsed.chapterNumber === 'number'
                ? found.chapters.find((c) => c.number === parsed.chapterNumber)
                : parsed.legacyChapterId
                ? found.chapters.find(
                    (c) =>
                      c.id === parsed.legacyChapterId ||
                      String(c.number) === parsed.legacyChapterId
                  )
                : undefined;
            if (ch) setActiveChapterId(ch.id);
          }
          setView('reader');
        } else if (parsed.kind === 'novel') {
          const found = parsed.slug
            ? matchNovelBySlug(novels, parsed.slug)
            : parsed.legacyNovelId
            ? matchNovelBySlug(novels, parsed.legacyNovelId)
            : undefined;
          setView('library');
          if (found) setExternalOpenNovelId(found.id);
        } else if (parsed.view === 'stats') {
          setView('stats');
        } else {
          setView('library');
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [novels]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_GLOSSARY_KEY, JSON.stringify(glossary));
    } catch {
      // ignore
    }
    saveLocalInboxEntries(glossary);
  }, [glossary]);

  useEffect(() => {
    // NEVER store DB-backed API key metadata or DB keys in browser localStorage.
    // Only non-secret preferences and unmigrated legacy local keys (if any) stay in localStorage.
    try {
      const localGemini = aiConfig.geminiKeys.filter(
        (k) => k.source !== 'db' && typeof k.key === 'string' && k.key.trim().length > 0
      );
      const localXingchi = (aiConfig.xingchi.apiKeys || []).filter(
        (k) => k.source !== 'db' && typeof k.key === 'string' && k.key.trim().length > 0
      );
      const safeForLocalStorage: AIConfig = {
        ...aiConfig,
        geminiKeys: localGemini,
        xingchi: {
          ...aiConfig.xingchi,
          apiKeys: localXingchi,
          bearerToken: localXingchi.length > 0 ? aiConfig.xingchi.bearerToken : '',
        },
      };
      localStorage.setItem(STORAGE_AI_KEY, JSON.stringify(safeForLocalStorage));
    } catch {
      // ignore
    }

    if (!canConfigApi || !dbVaultInfo?.configured || dbVaultInfo.missingTable || dbVaultInfo.redacted) return;
    const sig = buildNonSecretSettingsSig(aiConfig);
    if (sig === lastSavedDbSettingsSigRef.current) return;

    const timer = setTimeout(() => {
      lastSavedDbSettingsSigRef.current = sig;
      void saveDbAiSettings(aiConfig).catch(() => {});
    }, 550);
    return () => clearTimeout(timer);
  }, [aiConfig, canConfigApi, dbVaultInfo?.configured, dbVaultInfo?.missingTable, dbVaultInfo?.redacted]);

  // Synchronize Gemini & XingchiAPI key queue statuses from backend key-rotation attempts
  const handleKeyAttempts = (attempts: KeyAttemptLog[]) => {
    if (!attempts || attempts.length === 0) return;

    const applyVaultAttempts = (
      vault: GeminiKeyItem[],
      providerAttempts: KeyAttemptLog[]
    ): GeminiKeyItem[] => {
      if (providerAttempts.length === 0) return vault;
      const succeededOtherKeyId = providerAttempts.find((a) => a.status === 'success')?.keyId;
      const succeededOtherLegacy = providerAttempts.some(
        (a) => a.source === 'vault' && a.status === 'success'
      );

      const now = Date.now();
      return vault.map((k, idx) => {
        const match =
          (k.source === 'db'
            ? providerAttempts.find((a) => a.source === 'db' && a.keyId === k.id)
            : providerAttempts.find((a) => a.source === 'vault' && a.index === idx)) || undefined;

        if (!match) {
          const anotherSucceeded =
            (succeededOtherKeyId && k.id !== succeededOtherKeyId) || succeededOtherLegacy;
          if (anotherSucceeded && k.status === 'active') {
            return { ...k, status: 'ready' as const };
          }
          return k;
        }
        const prevErrCount = k.errorCount ?? 0;
        if (match.status === 'success') {
          const nextUsage = k.usageCount + 1;
          return {
            ...k,
            status: k.status === 'isolated' ? ('isolated' as const) : ('active' as const),
            usageCount: nextUsage,
            totalCalls: nextUsage + prevErrCount,
            lastUsedAt: now,
            lastError: undefined,
          };
        }
        const nextErrCount = prevErrCount + 1;
        return {
          ...k,
          status:
            k.status === 'isolated'
              ? ('isolated' as const)
              : match.status === 'quota_exhausted'
              ? ('quota_exhausted' as const)
              : match.status === 'invalid'
              ? ('invalid' as const)
              : k.status,
          errorCount: nextErrCount,
          totalCalls: k.usageCount + nextErrCount,
          lastError: match.message,
          lastErrorAt: now,
        };
      });
    };

    const geminiAttempts = attempts.filter((a) => !a.provider || a.provider === 'gemini');
    const xingchiAttempts = attempts.filter((a) => a.provider === 'xingchi');
    const freeOpenAIAttempts = attempts.filter((a) => a.provider === 'free_openai');

    setAiConfig((prev) => {
      const nextGeminiKeys = applyVaultAttempts(prev.geminiKeys, geminiAttempts);
      const nextXingchiKeys = applyVaultAttempts(prev.xingchi.apiKeys || [], xingchiAttempts);
      const activeLocalXingchiKey =
        nextXingchiKeys.find((k) => k.source !== 'db' && k.status === 'active')?.key ||
        nextXingchiKeys.find((k) => k.source !== 'db' && k.status === 'ready')?.key ||
        '';

      let nextFreeOpenAI = prev.freeOpenAI;
      if (freeOpenAIAttempts.length > 0) {
        const succeededFreeKeyId = freeOpenAIAttempts.find((a) => a.status === 'success')?.keyId;
        const nextFreeKeys = (prev.freeOpenAI.apiKeys || []).map((k, idx) => {
          const match =
            freeOpenAIAttempts.find((a) => (a.keyId ? a.keyId === k.id : a.index === idx)) ||
            undefined;
          if (!match) {
            if (succeededFreeKeyId && k.id !== succeededFreeKeyId && k.status === 'active') {
              return { ...k, status: 'ready' as const };
            }
            return k;
          }
          if (match.status === 'success') {
            return {
              ...k,
              status: 'active' as const,
              usageCount: k.usageCount + 1,
              lastUsedAt: Date.now(),
              lastError: undefined,
            };
          }
          return {
            ...k,
            status:
              match.status === 'quota_exhausted'
                ? ('quota_exhausted' as const)
                : match.status === 'invalid'
                ? ('invalid' as const)
                : k.status,
            lastError: match.message,
          };
        });
        nextFreeOpenAI = {
          ...prev.freeOpenAI,
          apiKeys: nextFreeKeys,
        };
      }

      return {
        ...prev,
        geminiKeys: nextGeminiKeys,
        xingchi: {
          ...prev.xingchi,
          apiKeys: nextXingchiKeys,
          bearerToken: activeLocalXingchiKey || (nextXingchiKeys.some((k) => k.source === 'db') ? '' : prev.xingchi.bearerToken),
        },
        freeOpenAI: nextFreeOpenAI,
      };
    });
  };

  const isViewAllowed = (targetView: AppView): boolean => {
    if (targetView === 'library' || targetView === 'reader' || targetView === 'stats') return true;
    if (targetView === 'batch' || targetView === 'auditor') return canTranslate;
    if (targetView === 'glossary') return canOpenGlossaryTab;
    if (targetView === 'settings') return canOpenSettingsTab;
    return false;
  };

  const navigateToView = (targetView: AppView) => {
    if (!isViewAllowed(targetView)) {
      if (!isAdmin) setIsAdminLoginOpen(true);
      return;
    }
    if (
      targetView === 'batch' ||
      targetView === 'auditor' ||
      targetView === 'glossary' ||
      targetView === 'settings'
    ) {
      setVisitedAdminTabs((prev) => {
        if (prev.has(targetView)) return prev;
        const next = new Set(prev);
        next.add(targetView);
        return next;
      });
    }
    setView(targetView);
  };

  const handleAdminLogout = () => {
    if (adminSession?.token) {
      flushPendingProgress(
        {
          kind: 'admin',
          ownerKey: `adm:${(adminSession.username || 'owner').trim().toLowerCase()}`,
          token: adminSession.token,
        },
        { keepalive: true }
      );
    }
    setAdminSession(null);
    setAdminAuthToken(null);
    setDbVaultInfo(null);
    setDbVaultError(null);
    setAiConfig((prev) => ({
      ...prev,
      geminiKeys: prev.geminiKeys.filter((k) => k.source !== 'db'),
      xingchi: {
        ...prev.xingchi,
        apiKeys: (prev.xingchi.apiKeys || []).filter((k) => k.source !== 'db'),
      },
    }));
    try {
      sessionStorage.removeItem('vanmaccac_admin_session_v1');
    } catch {
      // ignore
    }
    setIsNewModalOpen(false);
    setIsRawSourceOpen(false);
    setIsBackupOpen(false);
    setIsCloudOpen(false);
    setSyncTargetNovelId(null);
    setMediaTargetNovelId(null);
    setExportTarget(null);
    if (view !== 'library' && view !== 'reader') {
      setView('library');
    }
  };

  const handleSelectChapter = (
    novelId: string,
    chapterId: string,
    targetView?: 'reader' | 'auditor'
  ) => {
    setActiveNovelId(novelId);
    setActiveChapterId(chapterId);
    if (targetView) {
      if (targetView === 'auditor' && !canTranslate) {
        if (!isAdmin) setIsAdminLoginOpen(true);
        return;
      }
      if (targetView === 'auditor' && canTranslate) {
        setVisitedAdminTabs((prev) => {
          if (prev.has('auditor')) return prev;
          const next = new Set(prev);
          next.add('auditor');
          return next;
        });
      }
      setView(targetView);
    }
  };

  const handleOpenBatchForNovel = (novelId: string) => {
    if (!canTranslate) {
      if (!isAdmin) setIsAdminLoginOpen(true);
      return;
    }
    setActiveNovelId(novelId);
    const targetNovel = novels.find((n) => n.id === novelId);
    if (targetNovel?.chapters[0]) {
      setActiveChapterId(targetNovel.chapters[0].id);
    }
    setVisitedAdminTabs((prev) => {
      if (prev.has('batch')) return prev;
      const next = new Set(prev);
      next.add('batch');
      return next;
    });
    setFocusBatchNovel({ novelId, nonce: Date.now() });
    setView('batch');
  };

  const novelsRef = useRef<Novel[]>(novels);
  useEffect(() => {
    novelsRef.current = novels;
  }, [novels]);

  const mergeFetchedChapterIntoNovel = useCallback(
    (novelId: string, incoming: Chapter) => {
      setNovels((prev) =>
        prev.map((n) => {
          if (n.id !== novelId) return n;
          const idx = n.chapters.findIndex((c) => c.id === incoming.id);
          if (idx === -1) {
            const nextChapters = [...n.chapters, incoming].sort(
              (a, b) => a.number - b.number || a.id.localeCompare(b.id)
            );
            return { ...n, chapters: nextChapters };
          }
          const existing = n.chapters[idx];
          const nextRawText = incoming.rawLoaded
            ? incoming.rawText || existing.rawText
            : existing.rawText;
          const nextTransText = incoming.translatedLoaded
            ? incoming.translatedText || existing.translatedText
            : existing.translatedText;
          const merged: Chapter = {
            ...existing,
            title: incoming.title || existing.title,
            rawText: nextRawText,
            translatedText: nextTransText,
            rawLoaded: Boolean(
              existing.rawLoaded ||
                incoming.rawLoaded ||
                (nextRawText && nextRawText.trim().length > 0)
            ),
            translatedLoaded: Boolean(
              existing.translatedLoaded ||
                incoming.translatedLoaded ||
                (nextTransText && nextTransText.trim().length > 0)
            ),
            hasRaw: Boolean(
              existing.hasRaw ||
                incoming.hasRaw ||
                (nextRawText && nextRawText.trim().length > 0)
            ),
            hasTranslated: Boolean(
              existing.hasTranslated ||
                incoming.hasTranslated ||
                (nextTransText && nextTransText.trim().length > 0)
            ),
            updatedAt: Math.max(existing.updatedAt || 0, incoming.updatedAt || 0),
          };
          const nextChapters = n.chapters.slice();
          nextChapters[idx] = merged;
          return { ...n, chapters: nextChapters };
        })
      );
    },
    []
  );

  const ensureNovelTocLoaded = useCallback(async (novelId: string): Promise<Chapter[]> => {
    if (!novelId) return [];
    const current = novelsRef.current.find((n) => n.id === novelId);
    if (
      current &&
      (current.tocLoaded ||
        current.chaptersHydrated ||
        (current.chapters.length > 0 && current.chapters.length >= (current.chapterCount ?? 0)))
    ) {
      return current.chapters;
    }
    // Skip remote TOC fetch for purely local unsynced novels
    if (current?.syncStatus === 'local_only') {
      return current.chapters;
    }

    const existingPromise = tocInFlightRef.current.get(novelId);
    if (existingPromise) return existingPromise;

    setLoadingTocNovelId(novelId);
    const task = fetchNovelTocFast(novelId)
      .then((tocChapters) => {
        if (tocChapters.length === 0) return current?.chapters || [];
        setNovels((prev) =>
          prev.map((n) => {
            if (n.id !== novelId) return n;
            const existingById = new Map(n.chapters.map((c) => [c.id, c]));
            const mergedMap = new Map<string, Chapter>();
            for (const t of tocChapters) {
              const ex = existingById.get(t.id);
              if (ex) {
                const exHasRaw = Boolean(ex.rawText && ex.rawText.trim().length > 0);
                const exHasTrans = Boolean(
                  ex.translatedText && ex.translatedText.trim().length > 0
                );
                mergedMap.set(t.id, {
                  ...t,
                  ...ex,
                  title: ex.title || t.title,
                  hasRaw: Boolean(t.hasRaw || ex.hasRaw || exHasRaw),
                  hasTranslated: Boolean(t.hasTranslated || ex.hasTranslated || exHasTrans),
                  rawLoaded: Boolean(ex.rawLoaded || exHasRaw),
                  translatedLoaded: Boolean(ex.translatedLoaded || exHasTrans),
                });
              } else {
                mergedMap.set(t.id, t);
              }
            }
            for (const ex of n.chapters) {
              if (!mergedMap.has(ex.id)) mergedMap.set(ex.id, ex);
            }
            const nextChapters = Array.from(mergedMap.values()).sort(
              (a, b) => a.number - b.number || a.id.localeCompare(b.id)
            );
            const translatedCount = nextChapters.reduce(
              (acc, c) =>
                acc +
                (c.hasTranslated || (c.translatedText && c.translatedText.trim().length > 0)
                  ? 1
                  : 0),
              0
            );
            const rawCount = nextChapters.reduce(
              (acc, c) =>
                acc + (c.hasRaw || (c.rawText && c.rawText.trim().length > 0) ? 1 : 0),
              0
            );
            return {
              ...n,
              chapters: nextChapters,
              chapterCount: nextChapters.length,
              translatedCount,
              rawCount,
              latestChapterNumber: nextChapters[nextChapters.length - 1]?.number ?? 0,
              tocLoaded: true,
            };
          })
        );
        return tocChapters;
      })
      .finally(() => {
        tocInFlightRef.current.delete(novelId);
        setLoadingTocNovelId((curr) => (curr === novelId ? null : curr));
      });

    tocInFlightRef.current.set(novelId, task);
    return task;
  }, []);

  const ensureChapterContentLoaded = useCallback(
    async (
      novelId: string,
      chapterId: string,
      options?: { includeRaw?: boolean; silent?: boolean }
    ): Promise<Chapter | null> => {
      if (!novelId || !chapterId) return null;
      const includeRaw = Boolean(options?.includeRaw);
      const silent = Boolean(options?.silent);
      const novel = novelsRef.current.find((n) => n.id === novelId);
      const ch = novel?.chapters.find((c) => c.id === chapterId);

      // Purely local draft never needs remote fetch
      if (novel?.syncStatus === 'local_only') return ch ?? null;

      const hasTransContent = Boolean(
        ch?.translatedLoaded || (ch?.translatedText && ch.translatedText.trim().length > 0)
      );
      const hasRawContent = Boolean(
        ch?.rawLoaded || (ch?.rawText && ch.rawText.trim().length > 0)
      );
      const needsTrans = !hasTransContent && ch?.hasTranslated !== false;
      const needsRaw = includeRaw && !hasRawContent && ch?.hasRaw !== false;

      if (ch && !needsTrans && !needsRaw) {
        return ch;
      }

      const flightKey = `${novelId}::${chapterId}::${includeRaw ? 'raw' : 'trans'}`;
      const existingFlight = chapterInFlightRef.current.get(flightKey);
      if (existingFlight) return existingFlight;

      const task = (async () => {
        // 1. Check 0ms per-chapter IndexedDB cache first
        const cached = await getCachedChapter(novelId, chapterId);
        if (cached) {
          const cachedSatisfiesTrans =
            cached.translatedLoaded || Boolean(cached.translatedText.trim());
          const cachedSatisfiesRaw =
            !includeRaw || cached.rawLoaded || Boolean(cached.rawText.trim());
          if (cachedSatisfiesTrans && cachedSatisfiesRaw) {
            const hydrated: Chapter = {
              id: cached.chapterId,
              number: cached.number,
              title: cached.title,
              rawText: cached.rawText,
              translatedText: cached.translatedText,
              rawLoaded: cached.rawLoaded,
              translatedLoaded: cached.translatedLoaded,
              hasRaw: cached.hasRaw,
              hasTranslated: cached.hasTranslated,
              ...(typeof cached.rawChapterId === 'number'
                ? { rawChapterId: cached.rawChapterId }
                : {}),
              ...(cached.sourceUrl ? { sourceUrl: cached.sourceUrl } : {}),
              updatedAt: cached.updatedAt,
            };
            mergeFetchedChapterIntoNovel(novelId, hydrated);
            return hydrated;
          }
        }

        // 2. Fetch single chapter from fast server endpoint (or direct Supabase fallback)
        if (!silent) {
          setLoadingChapterKey(`${novelId}::${chapterId}`);
        }
        try {
          const fetched = await fetchChapterContentFast(novelId, chapterId, { includeRaw });
          if (fetched) {
            mergeFetchedChapterIntoNovel(novelId, fetched);
            void putCachedChapter(novelId, fetched);
            return fetched;
          }
          return null;
        } finally {
          if (!silent) {
            setLoadingChapterKey((curr) =>
              curr === `${novelId}::${chapterId}` ? null : curr
            );
          }
        }
      })().finally(() => {
        chapterInFlightRef.current.delete(flightKey);
      });

      chapterInFlightRef.current.set(flightKey, task);
      return task;
    },
    [mergeFetchedChapterIntoNovel]
  );

  const ensureFullNovelLoaded = useCallback(
    async (novelId: string): Promise<Chapter[]> => {
      if (!novelId) return [];
      const current = novelsRef.current.find((n) => n.id === novelId);
      if (current?.syncStatus === 'local_only') {
        return current.chapters;
      }
      if (
        current?.chaptersHydrated &&
        current.chapters.length > 0 &&
        current.chapters.every(
          (c) =>
            (c.translatedLoaded || (c.translatedText && c.translatedText.trim().length > 0)) &&
            (c.rawLoaded || (c.rawText && c.rawText.trim().length > 0))
        )
      ) {
        return current.chapters;
      }

      const existing = fullNovelInFlightRef.current.get(novelId);
      if (existing) return existing;

      setHydratingNovelId(novelId);
      setHydratingNovelProgress({
        loaded: 0,
        total: current?.chapterCount ?? current?.chapters.length ?? 0,
      });

      const task = fetchFullNovelChaptersFast(novelId, {
        onProgress: (loaded, total) => {
          setHydratingNovelProgress({ loaded, total });
        },
      })
        .then((fetchedChapters) => {
          if (fetchedChapters.length === 0) return current?.chapters || [];
          const targetNovel = novelsRef.current.find((n) => n.id === novelId) || current;
          const mergeChaptersForNovel = (n: Novel): Novel => {
            const existingById = new Map(n.chapters.map((c) => [c.id, c]));
            const mergedMap = new Map<string, Chapter>();
            for (const inc of fetchedChapters) {
              const ex = existingById.get(inc.id);
              if (ex && (ex.updatedAt || 0) > (inc.updatedAt || 0)) {
                const keepRaw = ex.rawLoaded || (ex.rawText && ex.rawText.trim().length > 0);
                const keepTrans =
                  ex.translatedLoaded ||
                  (ex.translatedText && ex.translatedText.trim().length > 0);
                mergedMap.set(inc.id, {
                  ...inc,
                  title: ex.title || inc.title,
                  rawText: keepRaw ? ex.rawText : inc.rawText,
                  translatedText: keepTrans ? ex.translatedText : inc.translatedText,
                  rawLoaded: true,
                  translatedLoaded: true,
                  hasRaw: Boolean(keepRaw ? ex.rawText.trim() : inc.rawText.trim()),
                  hasTranslated: Boolean(
                    keepTrans ? ex.translatedText.trim() : inc.translatedText.trim()
                  ),
                  updatedAt: ex.updatedAt,
                });
              } else {
                mergedMap.set(inc.id, inc);
              }
            }
            for (const ex of n.chapters) {
              if (!mergedMap.has(ex.id)) mergedMap.set(ex.id, ex);
            }
            const nextChapters = Array.from(mergedMap.values()).sort(
              (a, b) => a.number - b.number || a.id.localeCompare(b.id)
            );
            const expectedTotal = Math.max(n.chapterCount ?? 0, n.chapters.length);
            const isFullyHydrated =
              expectedTotal === 0 || fetchedChapters.length >= expectedTotal;
            const translatedCount = nextChapters.reduce(
              (acc, c) =>
                acc + (c.translatedText && c.translatedText.trim().length > 0 ? 1 : 0),
              0
            );
            const rawCount = nextChapters.reduce(
              (acc, c) => acc + (c.rawText && c.rawText.trim().length > 0 ? 1 : 0),
              0
            );
            return {
              ...n,
              chapters: nextChapters,
              chapterCount: nextChapters.length,
              translatedCount,
              rawCount,
              latestChapterNumber: nextChapters[nextChapters.length - 1]?.number ?? 0,
              tocLoaded: true,
              chaptersHydrated: isFullyHydrated,
            };
          };

          const mergedPreview = targetNovel ? mergeChaptersForNovel(targetNovel) : null;
          setNovels((prev) =>
            prev.map((n) => (n.id === novelId ? mergeChaptersForNovel(n) : n))
          );
          if (mergedPreview) {
            novelsRef.current = novelsRef.current.map((n) =>
              n.id === novelId ? mergedPreview : n
            );
          }
          void putCachedChapters(novelId, fetchedChapters);
          return mergedPreview ? mergedPreview.chapters : fetchedChapters;
        })
        .finally(() => {
          fullNovelInFlightRef.current.delete(novelId);
          setHydratingNovelId((curr) => (curr === novelId ? null : curr));
          setHydratingNovelProgress(null);
        });

      fullNovelInFlightRef.current.set(novelId, task);
      return task;
    },
    []
  );

  // When entering Reader view, make sure the active novel's TOC is loaded so deep-links & prev/next work immediately
  useEffect(() => {
    if (view !== 'reader' || !activeNovelId) return;
    void ensureNovelTocLoaded(activeNovelId).then((toc) => {
      if (toc.length > 0) {
        setActiveChapterId((curr) => {
          if (curr && toc.some((c) => c.id === curr)) return curr;
          const byNum = curr ? toc.find((c) => String(c.number) === curr) : undefined;
          return byNum?.id || toc[0].id;
        });
      }
    });
  }, [view, activeNovelId, ensureNovelTocLoaded]);

  // Auto-hydrate the active novel on demand when authorized user opens heavy bulk tools
  useEffect(() => {
    if (!canTranslate || !activeNovelId) return;
    if (view === 'batch' || view === 'auditor') {
      void ensureFullNovelLoaded(activeNovelId);
    }
  }, [canTranslate, view, activeNovelId, ensureFullNovelLoaded]);

  const opExecutorsRef = useRef<OutboxOpExecutors>({
    updateNovelTitle: async () => {},
    updateChapterTitles: async () => {},
    syncGlossaryBatch: async () => {},
    deleteGlossaryEntry: async () => {},
    syncNovelMedia: async () => {},
    deleteChapters: async () => {},
    deleteNovel: async () => {},
  });
  opExecutorsRef.current = {
    updateNovelTitle: async (payload) => {
      const ok = await updateNovelTitleUnified(
        supabaseUser?.id,
        payload.novelId,
        payload.title,
        payload.chineseTitle
      );
      if (!ok) throw new Error('Không thể cập nhật tên truyện lên database.');
    },
    updateChapterTitles: async (payload) => {
      const list = Object.entries(payload.titles).map(([id, title]) => ({ id, title }));
      const ok = await updateChapterTitlesUnified(supabaseUser?.id, payload.novelId, list);
      if (!ok) throw new Error('Không thể cập nhật tiêu đề chương lên database.');
    },
    syncGlossaryBatch: async (entries) => {
      await syncGlossaryEntriesUnified(supabaseUser?.id, entries);
    },
    deleteGlossaryEntry: async (entryId) => {
      await deleteGlossaryEntryUnified(supabaseUser?.id, entryId);
    },
    syncNovelMedia: async (payload) => {
      const ok = await syncNovelMediaUnified(supabaseUser?.id, payload);
      if (!ok) throw new Error('Không thể đồng bộ ảnh bìa/minh họa lên database.');
    },
    deleteChapters: async (payload) => {
      const ok =
        payload.mode === 'chapter'
          ? await deleteChaptersUnified(supabaseUser?.id, payload.novelId, payload.chapterIds)
          : await clearChaptersFieldUnified(
              supabaseUser?.id,
              payload.novelId,
              payload.chapterIds,
              payload.mode
            );
      if (!ok) throw new Error('Không thể đồng bộ thao tác xóa chương lên database.');
    },
    deleteNovel: async (novelId) => {
      await deleteNovelUnified(supabaseUser?.id, novelId);
    },
  };

  const runOutboxFlush = useCallback(
    async (options?: {
      novelId?: string;
      forceAll?: boolean;
      forceOverwrite?: boolean;
      skipConflicts?: boolean;
    }) => {
      if (!isSupabaseConfigured) {
        return {
          syncedCount: 0,
          conflictCount: 0,
          failedCount: 0,
          remainingCount: getOutboxSnapshot().pendingCount,
          error: 'Chưa cấu hình Supabase trên bản triển khai này.',
        };
      }
      const userId = supabaseUser?.id || DEFAULT_WORKSPACE_USER_ID;
      const result = await flushOutbox(
        async (nId, batch) => {
          const targetNovel = novelsRef.current.find((n) => n.id === nId);
          const meta = {
            id: nId,
            title: targetNovel?.title || batch[0]?.novelTitle || nId,
            chineseTitle: targetNovel?.chineseTitle || '',
            author: targetNovel?.author || '',
            realmTag: targetNovel?.realmTag || 'Tiên Hiệp',
            synopsis: targetNovel?.synopsis || '',
            novelSlug: targetNovel?.novelSlug || batch[0]?.novelSlug,
            sourceUrl: targetNovel?.sourceUrl,
            isPublished: targetNovel?.isPublished ?? true,
            updatedAt: targetNovel?.updatedAt,
          };
          return syncChapterDeltasToCloud(userId, meta, batch, {
            forceOverwrite: options?.forceOverwrite,
          });
        },
        {
          ...options,
          opExecutors: opExecutorsRef.current,
        }
      );

      if (result.syncedCount > 0) {
        const syncedAt = Date.now();
        const snap = getOutboxSnapshot();
        const stillDirtyNovelIds = new Set<string>();
        for (const e of snap.entries) stillDirtyNovelIds.add(e.novelId);
        for (const op of snap.ops) {
          if (op.novelId) stillDirtyNovelIds.add(op.novelId);
        }
        setNovels((prev) =>
          prev.map((n) => {
            if (options?.novelId && n.id !== options.novelId) return n;
            if (stillDirtyNovelIds.has(n.id)) return n;
            if (n.syncStatus === 'dirty' || n.syncStatus === 'local_only') {
              return { ...n, syncStatus: 'synced' as const, lastSyncedAt: syncedAt };
            }
            return n;
          })
        );
      }

      return result;
    },
    [supabaseUser?.id]
  );

  const runOutboxFlushRef = useRef(runOutboxFlush);
  runOutboxFlushRef.current = runOutboxFlush;

  // Keep UI indicator in sync with unified outbox snapshot
  useEffect(() => subscribeOutbox(setOutboxSnap), []);

  // Hydrate durable IndexedDB outbox, recover any interrupted pending deletes,
  // wire instant debounced auto-flush, and keep a 20s retry heartbeat when online
  useEffect(() => {
    if ((!canEdit && !canTranslate) || !isSupabaseConfigured) {
      setOutboxAutoFlushHandler(null);
      return;
    }

    setOutboxAutoFlushHandler(() => {
      if (autoCloudSync) {
        void runOutboxFlushRef.current();
      }
    });

    const staleDelete = loadPendingDeleteUndoMeta();
    if (staleDelete) {
      savePendingDeleteUndoMeta(null);
      if (staleDelete.syncToCloud && staleDelete.chapterIds.length > 0) {
        void enqueueOutboxOp(
          'delete_chapters',
          {
            novelId: staleDelete.novelId,
            mode: staleDelete.mode,
            chapterIds: staleDelete.chapterIds,
          },
          { autoFlush: autoCloudSync, delayMs: 250 }
        );
      }
    }

    void hydrateOutbox().then((snap) => {
      if (snap.pendingCount > 0 && autoCloudSync) {
        void runOutboxFlush();
      }
    });

    const handleOnline = () => {
      if (!autoCloudSync) return;
      if (getOutboxSnapshot().pendingCount > 0) {
        void runOutboxFlush();
      }
    };

    const timer = window.setInterval(() => {
      if (!autoCloudSync) return;
      if (getOutboxSnapshot().dueCount > 0) {
        void runOutboxFlush();
      }
    }, 20_000);

    window.addEventListener('online', handleOnline);
    return () => {
      setOutboxAutoFlushHandler(null);
      window.clearInterval(timer);
      window.removeEventListener('online', handleOnline);
    };
  }, [canEdit, canTranslate, autoCloudSync, runOutboxFlush]);

  const handleUpdateChapterText = (
    novelId: string,
    chapterId: string,
    target: 'translated' | 'raw',
    newText: string,
    nextTitle?: string
  ) => {
    if (!canEdit && !canTranslate) return;
    const now = Date.now();
    const cleanNextTitle =
      typeof nextTitle === 'string' && nextTitle.trim() ? nextTitle.trim() : undefined;
    const sourceNovel = novelsRef.current.find((n) => n.id === novelId);
    const sourceChapter = sourceNovel?.chapters.find((c) => c.id === chapterId);

    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== novelId) return n;
        const nextNovel: Novel = {
          ...n,
          updatedAt: now,
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          chapters: n.chapters.map((c) => {
            if (c.id !== chapterId) return c;
            const titlePatch = cleanNextTitle ? { title: cleanNextTitle } : {};
            if (target === 'translated') {
              const updatedBase = { ...c, ...titlePatch, translatedText: newText, updatedAt: now };
              if (newText.trim()) {
                const novelGlossary = glossary.filter(
                  (g) => !g.novelId || g.novelId === n.id
                );
                const qa = evaluateChapterQA(updatedBase, novelGlossary);
                const nextStatus =
                  c.status === 'reviewed' || c.status === 'approved'
                    ? c.status
                    : 'translated';
                return {
                  ...updatedBase,
                  status: nextStatus,
                  qaFlags: qa.qaFlags,
                  qaSeverity: qa.qaSeverity,
                  qaScannedAt: qa.qaScannedAt,
                };
              }
              return {
                ...updatedBase,
                status: 'raw' as const,
                qaFlags: [],
                qaSeverity: 'none' as const,
                qaScannedAt: now,
              };
            }
            return { ...c, ...titlePatch, rawText: newText, updatedAt: now };
          }),
        };
        return nextNovel;
      })
    );

    if (isSupabaseConfigured && sourceNovel && sourceChapter) {
      const outboxKey = `${sourceNovel.id}::${sourceChapter.id}::${target}`;
      const prevPending = pendingOutboxMapRef.current.get(outboxKey);
      if (prevPending) {
        window.clearTimeout(prevPending.timerId);
      }
      const includeRawForNewNovel =
        target === 'translated' && sourceNovel.syncStatus === 'local_only';
      const payload: Parameters<typeof enqueueOutboxChapters>[0][number] = includeRawForNewNovel
        ? {
            novelId: sourceNovel.id,
            novelTitle: sourceNovel.title,
            novelSlug: sourceNovel.novelSlug,
            chapterId: sourceChapter.id,
            number: sourceChapter.number,
            title: cleanNextTitle || sourceChapter.title,
            field: 'both',
            rawText: sourceChapter.rawText,
            translatedText: newText,
            rawChapterId: sourceChapter.rawChapterId,
            sourceUrl: sourceChapter.sourceUrl,
            updatedAt: now,
            baseUpdatedAt: prevPending ? prevPending.payload.baseUpdatedAt : sourceChapter.updatedAt,
          }
        : {
            novelId: sourceNovel.id,
            novelTitle: sourceNovel.title,
            novelSlug: sourceNovel.novelSlug,
            chapterId: sourceChapter.id,
            number: sourceChapter.number,
            title: cleanNextTitle || sourceChapter.title,
            field: target,
            text: newText,
            rawChapterId: sourceChapter.rawChapterId,
            sourceUrl: sourceChapter.sourceUrl,
            updatedAt: now,
            baseUpdatedAt: prevPending ? prevPending.payload.baseUpdatedAt : sourceChapter.updatedAt,
          };
      const timerId = window.setTimeout(() => {
        pendingOutboxMapRef.current.delete(outboxKey);
        void enqueueOutboxChapters([payload], { autoFlush: autoCloudSync, delayMs: 400 });
      }, 650);
      pendingOutboxMapRef.current.set(outboxKey, { timerId, payload });
    }
  };

  const handleUpdateNovelTitle = useCallback(
    (novelId: string, nextTitle: string, preservedChineseTitle?: string) => {
      if (!canEdit && !canTranslate) return;
      const cleanTitle = nextTitle.trim();
      if (!novelId || !cleanTitle) return;
      const now = Date.now();
      const sourceNovel = novelsRef.current.find((n) => n.id === novelId);
      const nextChinese =
        typeof preservedChineseTitle === 'string'
          ? preservedChineseTitle.trim()
          : sourceNovel?.chineseTitle;

      setNovels((prev) =>
        prev.map((n) => {
          if (n.id !== novelId) return n;
          return {
            ...n,
            title: cleanTitle,
            ...(nextChinese !== undefined ? { chineseTitle: nextChinese } : {}),
            updatedAt: now,
            syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          };
        })
      );

      if (isSupabaseConfigured && sourceNovel?.syncStatus !== 'local_only') {
        void enqueueOutboxOp(
          'update_novel_title',
          {
            novelId,
            title: cleanTitle,
            ...(nextChinese !== undefined ? { chineseTitle: nextChinese } : {}),
          },
          { autoFlush: autoCloudSync }
        );
      }
    },
    [canEdit, canTranslate, autoCloudSync]
  );

  // Auto-heal novels imported before the chapter_raw fix where Chapter 1's title
  // leaked into `novel.chineseTitle` (and/or got translated into `novel.title`).
  const healedNovelTitleKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!canEdit || novels.length === 0) return;
    for (const n of novels) {
      const check = detectCorruptedChapterAsNovelTitle(n);
      if (!check.isCorrupted) continue;
      const key = `${n.id}|${n.title}|${n.chineseTitle}`;
      if (healedNovelTitleKeysRef.current.has(key)) continue;
      healedNovelTitleKeysRef.current.add(key);
      if (check.repairedTitle !== n.title || check.repairedChineseTitle !== (n.chineseTitle || '')) {
        handleUpdateNovelTitle(n.id, check.repairedTitle, check.repairedChineseTitle);
      }
    }
  }, [canEdit, novels, handleUpdateNovelTitle]);

  const handleUpdateChapterTitles = useCallback(
    (novelId: string, updates: Array<{ id: string; title: string }>) => {
      if (!canEdit && !canTranslate) return;
      const cleaned = updates
        .map((u) => ({ id: u.id.trim(), title: u.title.trim() }))
        .filter((u) => u.id && u.title);
      if (!novelId || cleaned.length === 0) return;
      const updateMap = new Map(cleaned.map((u) => [u.id, u.title]));
      const now = Date.now();
      const sourceNovel = novelsRef.current.find((n) => n.id === novelId);

      setNovels((prev) =>
        prev.map((n) => {
          if (n.id !== novelId) return n;
          let changed = false;
          const nextChapters = n.chapters.map((c) => {
            const nextTitle = updateMap.get(c.id);
            if (!nextTitle || nextTitle === c.title) return c;
            changed = true;
            return { ...c, title: nextTitle, updatedAt: now };
          });
          if (!changed) return n;
          return {
            ...n,
            updatedAt: now,
            syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
            chapters: nextChapters,
          };
        })
      );

      if (isSupabaseConfigured && sourceNovel?.syncStatus !== 'local_only') {
        const titlesMap: Record<string, string> = {};
        cleaned.forEach((item) => {
          titlesMap[item.id] = item.title;
        });
        void enqueueOutboxOp(
          'update_chapter_titles',
          { novelId, titles: titlesMap },
          { autoFlush: autoCloudSync }
        );
      }
    },
    [canEdit, canTranslate, autoCloudSync]
  );

  const handleBatchUpdateChapters = useCallback(
    (
      novelId: string,
      target: 'translated' | 'raw',
      updates: Record<string, string>,
      baseChapters?: Chapter[]
    ) => {
      if (!canEdit && !canTranslate) return;
      const updateIds = Object.keys(updates);
      if (updateIds.length === 0) return;
      const now = Date.now();
      const sourceNovel = novelsRef.current.find((n) => n.id === novelId);
      const effectiveSourceChapters =
        baseChapters && baseChapters.length > 0 ? baseChapters : sourceNovel?.chapters || [];

      setNovels((prev) =>
        prev.map((n) => {
          if (n.id !== novelId) return n;
          let changed = false;
          const chapterBase =
            baseChapters && baseChapters.length > 0 && n.chapters.length <= baseChapters.length
              ? baseChapters
              : n.chapters;
          const nextChapters = chapterBase.map((c) => {
            if (!Object.prototype.hasOwnProperty.call(updates, c.id)) return c;
            const nextText = updates[c.id];
            const prevText = target === 'translated' ? c.translatedText : c.rawText;
            if (nextText === prevText) return c;
            changed = true;
            return target === 'translated'
              ? { ...c, translatedText: nextText, translatedLoaded: true, updatedAt: now }
              : { ...c, rawText: nextText, rawLoaded: true, updatedAt: now };
          });
          if (!changed) return n;
          return {
            ...n,
            updatedAt: now,
            syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
            chapters: nextChapters,
          };
        })
      );

      if (isSupabaseConfigured && sourceNovel && (sourceNovel.syncStatus !== 'local_only' || autoCloudSync)) {
        const sendBoth = target === 'translated' && sourceNovel.syncStatus === 'local_only';
        const items = effectiveSourceChapters
          .filter((c) => Object.prototype.hasOwnProperty.call(updates, c.id))
          .filter((c) => updates[c.id] !== (target === 'translated' ? c.translatedText : c.rawText))
          .map((c) =>
            sendBoth
              ? {
                  novelId: sourceNovel.id,
                  novelTitle: sourceNovel.title,
                  novelSlug: sourceNovel.novelSlug,
                  chapterId: c.id,
                  number: c.number,
                  title: c.title,
                  field: 'both' as const,
                  rawText: c.rawText,
                  translatedText: updates[c.id],
                  rawChapterId: c.rawChapterId,
                  sourceUrl: c.sourceUrl,
                  updatedAt: now,
                  baseUpdatedAt: c.updatedAt,
                }
              : {
                  novelId: sourceNovel.id,
                  novelTitle: sourceNovel.title,
                  novelSlug: sourceNovel.novelSlug,
                  chapterId: c.id,
                  number: c.number,
                  title: c.title,
                  field: target,
                  text: updates[c.id],
                  rawChapterId: c.rawChapterId,
                  sourceUrl: c.sourceUrl,
                  updatedAt: now,
                  baseUpdatedAt: c.updatedAt,
                }
          );
        if (items.length > 0) {
          void enqueueOutboxChapters(items, {
            autoFlush: autoCloudSync,
            delayMs: items.length >= 10 ? 900 : 500,
          });
        }
      }
    },
    [canEdit, canTranslate, autoCloudSync]
  );

  const handleAutoSyncNovel = useCallback(
    async (
      novelId: string,
      updatedNovelSnapshot?: Novel
    ): Promise<{ ok: boolean; message: string }> => {
      if (!isSupabaseConfigured) {
        return { ok: false, message: 'Chưa cấu hình Supabase trên bản triển khai này.' };
      }
      const target = updatedNovelSnapshot || novelsRef.current.find((n) => n.id === novelId);
      if (!target) {
        return { ok: false, message: 'Không tìm thấy truyện để đồng bộ.' };
      }

      const wasLocalOnly =
        target.syncStatus === 'local_only' ||
        novelsRef.current.find((n) => n.id === novelId)?.syncStatus === 'local_only';

      try {
        // Ensure any freshly translated chapters inside snapshot are queued in the durable outbox.
        // For local_only novels, include rawText (field: 'both') so newly inserted DB rows keep both raw and translation.
        if (updatedNovelSnapshot) {
          const prevNovel = novelsRef.current.find((n) => n.id === novelId);
          const prevById = new Map(prevNovel?.chapters.map((c) => [c.id, c]) || []);
          const now = Date.now();
          const deltaItems = updatedNovelSnapshot.chapters
            .filter((c) => {
              const prev = prevById.get(c.id);
              if (wasLocalOnly && c.translatedText.trim().length > 0) {
                return true;
              }
              return prev
                ? c.translatedText !== prev.translatedText || c.title !== prev.title
                : c.translatedText.trim().length > 0;
            })
            .map((c) =>
              wasLocalOnly
                ? {
                    novelId: target.id,
                    novelTitle: target.title,
                    novelSlug: target.novelSlug,
                    chapterId: c.id,
                    number: c.number,
                    title: c.title,
                    field: 'both' as const,
                    rawText: c.rawText,
                    translatedText: c.translatedText,
                    rawChapterId: c.rawChapterId,
                    sourceUrl: c.sourceUrl,
                    updatedAt: c.updatedAt || now,
                    baseUpdatedAt: prevById.get(c.id)?.updatedAt,
                  }
                : {
                    novelId: target.id,
                    novelTitle: target.title,
                    novelSlug: target.novelSlug,
                    chapterId: c.id,
                    number: c.number,
                    title: c.title,
                    field: 'translated' as const,
                    text: c.translatedText,
                    rawChapterId: c.rawChapterId,
                    sourceUrl: c.sourceUrl,
                    updatedAt: c.updatedAt || now,
                    baseUpdatedAt: prevById.get(c.id)?.updatedAt,
                  }
            );
          if (deltaItems.length > 0) {
            await enqueueOutboxChapters(deltaItems);
          }
        }

        await resetOutboxRetryTimers(novelId);
        const res = await runOutboxFlush({ novelId, forceAll: true });

        if (res.failedCount > 0 || res.conflictCount > 0) {
          return {
            ok: false,
            message:
              res.conflictCount > 0
                ? `Đã lưu ${res.syncedCount} chương; ${res.conflictCount} chương bị xung đột phiên bản mới hơn trên DB.`
                : `Đồng bộ thất bại (${res.failedCount} chương vẫn giữ an toàn trong hàng đợi tự thử lại): ${
                    res.error || 'Lỗi kết nối.'
                  }`,
          };
        }

        if (res.syncedCount === 0) {
          return {
            ok: true,
            message: `"${target.title}" không có chương thay đổi nào cần đồng bộ thêm.`,
          };
        }

        const autoInitialized = Boolean(
          wasLocalOnly || (res.createdNovelIds && res.createdNovelIds.includes(novelId))
        );
        return {
          ok: true,
          message: autoInitialized
            ? `Đã tự khởi tạo truyện trên DB & đồng bộ ${res.syncedCount} chương của "${target.title}".`
            : `Đã đồng bộ delta ${res.syncedCount} chương của "${target.title}" lên Supabase.`,
        };
      } catch (err) {
        return {
          ok: false,
          message:
            err instanceof Error
              ? `Đồng bộ nền thất bại: ${err.message}`
              : 'Đồng bộ nền lên Supabase thất bại.',
        };
      }
    },
    [runOutboxFlush]
  );

  const handleAddGlossaryEntry = (
    hanzi: string,
    vietnamese: string,
    category: GlossaryEntry['category'] = 'Khác',
    novelId?: string,
    mode?: GlossaryEntry['mode'],
    extra?: GlossaryEntryExtra
  ) => {
    if (!canEdit && !canTranslate) return;
    const cleanHanzi = hanzi.trim();
    const cleanViet = vietnamese.trim();
    const scope = novelId || undefined;
    if (!cleanHanzi || !cleanViet) return;
    const nextStatus = extra?.status || 'approved';
    const existing = glossaryRef.current.find(
      (g) => (g.novelId || undefined) === scope && g.hanzi.trim() === cleanHanzi
    );
    const now = Date.now();
    const syncedEntry: GlossaryEntry = existing
      ? {
          ...existing,
          vietnamese: cleanViet,
          category,
          ...(mode ? { mode } : {}),
          status: nextStatus,
          ...(extra?.gender !== undefined ? { gender: extra.gender || undefined } : {}),
          ...(extra?.aliases !== undefined ? { aliases: extra.aliases } : {}),
          ...(extra?.note !== undefined ? { note: extra.note.trim() || undefined } : {}),
          ...(extra?.source ? { source: extra.source } : {}),
          ...(typeof extra?.confidence === 'number' ? { confidence: extra.confidence } : {}),
          ...(typeof extra?.occurrences === 'number' ? { occurrences: extra.occurrences } : {}),
          ...(typeof extra?.chapterCount === 'number' ? { chapterCount: extra.chapterCount } : {}),
          ...(extra?.sampleContext !== undefined ? { sampleContext: extra.sampleContext } : {}),
          updatedAt: now,
        }
      : {
          id: `g-${now}-${Math.random().toString(36).slice(2, 6)}`,
          hanzi: cleanHanzi,
          vietnamese: cleanViet,
          category,
          ...(scope ? { novelId: scope } : {}),
          ...(mode && mode !== 'exact' ? { mode } : {}),
          ...(nextStatus !== 'approved' ? { status: nextStatus } : {}),
          ...(extra?.gender ? { gender: extra.gender } : {}),
          ...(extra?.aliases && extra.aliases.length > 0 ? { aliases: extra.aliases } : {}),
          ...(extra?.note?.trim() ? { note: extra.note.trim() } : {}),
          ...(extra?.source ? { source: extra.source } : {}),
          ...(typeof extra?.confidence === 'number' ? { confidence: extra.confidence } : {}),
          ...(typeof extra?.occurrences === 'number' ? { occurrences: extra.occurrences } : {}),
          ...(typeof extra?.chapterCount === 'number' ? { chapterCount: extra.chapterCount } : {}),
          ...(extra?.sampleContext ? { sampleContext: extra.sampleContext } : {}),
          updatedAt: now,
        };

    saveGlossaryEntryMeta(syncedEntry);
    setGlossary((prev) =>
      existing
        ? prev.map((g) => (g.id === existing.id ? syncedEntry : g))
        : [syncedEntry, ...prev]
    );

    if (isSupabaseConfigured) {
      if (nextStatus === 'approved') {
        void enqueueOutboxOp('sync_glossary', { entry: syncedEntry }, { autoFlush: autoCloudSync });
      } else if (existing && (existing.status || 'approved') === 'approved') {
        void enqueueOutboxOp('delete_glossary', { entryId: existing.id }, { autoFlush: autoCloudSync });
      }
    }
  };

  const handleImportChapters = (payload: ImportChaptersPayload) => {
    if (!canEdit) return;
    const now = Date.now();
    const mappedChapters = payload.chapters.map((ch, idx) => ({
      id: `ch-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      number: ch.number,
      title: ch.title,
      rawText: ch.rawText,
      translatedText: ch.translatedText,
      updatedAt: now,
    }));

    if (mappedChapters.length === 0) return;

    if (payload.mode === 'new_novel' || novels.length === 0) {
      const newNovelId = `nv-${now}`;
      const created: Novel = {
        id: newNovelId,
        title: payload.novelTitle,
        chineseTitle: payload.chineseTitle,
        author: payload.author,
        realmTag: payload.realmTag,
        synopsis: payload.synopsis || 'Tác phẩm mới nhập vào Tàng Kinh Các.',
        ...(payload.coverImage ? { coverImage: payload.coverImage } : {}),
        ...(typeof payload.coverWidth === 'number' ? { coverWidth: payload.coverWidth } : {}),
        ...(typeof payload.coverHeight === 'number' ? { coverHeight: payload.coverHeight } : {}),
        ...(payload.media && payload.media.length > 0 ? { media: payload.media } : {}),
        updatedAt: now,
        syncStatus: 'local_only',
        chapters: mappedChapters,
      };
      setNovels((prev) => [created, ...prev]);
      setActiveNovelId(newNovelId);
      setActiveChapterId(mappedChapters[0].id);
      if (payload.openTarget !== 'stay') {
        setView(payload.openTarget);
      }
      return;
    }

    let firstTargetChapterId = mappedChapters[0].id;
    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== payload.existingNovelId) return n;

        let nextChapters = [...n.chapters];

        if (payload.duplicateStrategy === 'skip_duplicates') {
          const existingNums = new Set(nextChapters.map((c) => c.number));
          const filtered = mappedChapters.filter((c) => !existingNums.has(c.number));
          if (filtered.length > 0) {
            firstTargetChapterId = filtered[0].id;
            nextChapters = [...nextChapters, ...filtered];
          } else if (nextChapters.length > 0) {
            firstTargetChapterId = nextChapters[0].id;
          }
        } else if (payload.duplicateStrategy === 'overwrite_duplicates') {
          const incomingByNum = new Map(mappedChapters.map((c) => [c.number, c]));
          const replacedNums = new Set<number>();
          nextChapters = nextChapters.map((existing) => {
            const match = incomingByNum.get(existing.number);
            if (!match) return existing;
            replacedNums.add(existing.number);
            return {
              ...existing,
              title: match.title,
              rawText: match.rawText || existing.rawText,
              translatedText: match.translatedText || existing.translatedText,
              updatedAt: now,
            };
          });
          const brandNew = mappedChapters.filter((c) => !replacedNums.has(c.number));
          nextChapters = [...nextChapters, ...brandNew];
        } else {
          // append
          nextChapters = [...nextChapters, ...mappedChapters];
        }

        // Always keep chapters ordered ascending by chapter number (stable for ties)
        nextChapters = nextChapters
          .map((ch, idx) => ({ ch, idx }))
          .sort((a, b) => a.ch.number - b.ch.number || a.idx - b.idx)
          .map((x) => x.ch);

        return {
          ...n,
          updatedAt: now,
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          chapters: nextChapters,
        };
      })
    );

    if (isSupabaseConfigured && payload.existingNovelId) {
      const targetNovel = novelsRef.current.find((n) => n.id === payload.existingNovelId);
      if (targetNovel && targetNovel.syncStatus !== 'local_only') {
        const outboxItems: Parameters<typeof enqueueOutboxChapters>[0] = [];
        if (payload.duplicateStrategy === 'skip_duplicates') {
          const existingNums = new Set(targetNovel.chapters.map((c) => c.number));
          for (const ch of mappedChapters) {
            if (existingNums.has(ch.number)) continue;
            outboxItems.push({
              novelId: targetNovel.id,
              novelTitle: targetNovel.title,
              novelSlug: targetNovel.novelSlug,
              chapterId: ch.id,
              number: ch.number,
              title: ch.title,
              field: ch.translatedText.trim() && ch.rawText.trim() ? 'both' : ch.translatedText.trim() ? 'translated' : 'raw',
              translatedText: ch.translatedText,
              rawText: ch.rawText,
              updatedAt: now,
            });
          }
        } else if (payload.duplicateStrategy === 'overwrite_duplicates') {
          const existingByNum = new Map(targetNovel.chapters.map((c) => [c.number, c]));
          for (const ch of mappedChapters) {
            const match = existingByNum.get(ch.number);
            const targetId = match ? match.id : ch.id;
            const nextRaw = ch.rawText || match?.rawText || '';
            const nextTrans = ch.translatedText || match?.translatedText || '';
            outboxItems.push({
              novelId: targetNovel.id,
              novelTitle: targetNovel.title,
              novelSlug: targetNovel.novelSlug,
              chapterId: targetId,
              number: ch.number,
              title: ch.title,
              field: nextTrans.trim() ? 'both' : 'raw',
              translatedText: nextTrans,
              rawText: nextRaw,
              updatedAt: now,
            });
          }
        } else {
          for (const ch of mappedChapters) {
            outboxItems.push({
              novelId: targetNovel.id,
              novelTitle: targetNovel.title,
              novelSlug: targetNovel.novelSlug,
              chapterId: ch.id,
              number: ch.number,
              title: ch.title,
              field: ch.translatedText.trim() ? 'both' : 'raw',
              translatedText: ch.translatedText,
              rawText: ch.rawText,
              updatedAt: now,
            });
          }
        }
        if (outboxItems.length > 0) {
          void enqueueOutboxChapters(outboxItems, { autoFlush: autoCloudSync });
        }
      }
    }

    setActiveNovelId(payload.existingNovelId);
    setActiveChapterId(firstTargetChapterId);
    if (payload.openTarget !== 'stay') {
      setView(payload.openTarget);
    }
  };

  const handleImportFromChapterRaw = (payload: ImportRawChaptersPayload) => {
    if (!isAdmin) return;
    const now = Date.now();
    const mappedChapters = payload.chapters.map((ch, idx) => ({
      id: `ch-raw-${ch.id}-${idx}`,
      number: ch.chapterIndex,
      title: `Chương ${ch.chapterIndex}: ${ch.titleZh}`,
      rawText: ch.contentZh,
      translatedText: '',
      rawChapterId: ch.id,
      ...(ch.sourceUrl ? { sourceUrl: ch.sourceUrl } : {}),
      updatedAt: now,
    }));

    if (mappedChapters.length === 0) return;

    if (payload.mode === 'new_novel' || novels.length === 0) {
      const safeSlug = payload.novelSlug.replace(/[^a-z0-9-_]/gi, '').slice(0, 48);
      const newNovelId = `nv-raw-${safeSlug || now}`;
      const created: Novel = {
        id: newNovelId,
        title: payload.novelTitle,
        chineseTitle: payload.chineseTitle,
        author: payload.author,
        realmTag: payload.realmTag,
        synopsis: payload.synopsis || `Nhập từ bảng chapter_raw (${payload.novelSlug}).`,
        novelSlug: payload.novelSlug,
        ...(payload.sourceUrl ? { sourceUrl: payload.sourceUrl } : {}),
        isPublished: true,
        updatedAt: now,
        syncStatus: 'local_only',
        chapters: mappedChapters,
      };
      setNovels((prev) => [created, ...prev]);
      setActiveNovelId(newNovelId);
      setActiveChapterId(mappedChapters[0].id);
      if (payload.openTarget !== 'library') {
        setView(payload.openTarget);
      }
      // Non-blocking background creation of parent `public.novels` row (metadata only, ~300B)
      // so subsequent batch auto-sync works immediately without requiring a manual full sync first.
      if (isSupabaseConfigured && (canEdit || canTranslate)) {
        const userId = supabaseUser?.id || DEFAULT_WORKSPACE_USER_ID;
        void ensureNovelOnCloud(userId, {
          id: created.id,
          title: created.title,
          chineseTitle: created.chineseTitle,
          author: created.author,
          realmTag: created.realmTag,
          synopsis: created.synopsis,
          novelSlug: created.novelSlug,
          sourceUrl: created.sourceUrl,
          isPublished: created.isPublished,
          updatedAt: created.updatedAt,
        })
          .then((res) => {
            const hasExistingLocalConflict =
              res.targetNovelId !== newNovelId &&
              novelsRef.current.some((n) => n.id === res.targetNovelId);
            setNovels((prev) =>
              prev.map((n) => {
                if (n.id !== newNovelId) return n;
                return {
                  ...n,
                  ...(!hasExistingLocalConflict ? { id: res.targetNovelId } : {}),
                  syncStatus: n.syncStatus === 'local_only' ? 'synced' : n.syncStatus,
                  lastSyncedAt: res.syncedAt,
                };
              })
            );
            if (res.targetNovelId !== newNovelId && !hasExistingLocalConflict) {
              setActiveNovelId((curr) => (curr === newNovelId ? res.targetNovelId : curr));
            }
          })
          .catch(() => {
            // Safe to ignore: upsert_chapters will also auto-ensure the parent novel on first sync.
          });
      }
      return;
    }

    let firstTargetChapterId = mappedChapters[0].id;

    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== payload.existingNovelId) return n;

        let nextChapters = [...n.chapters];
        if (payload.duplicateStrategy === 'skip_duplicates') {
          const existingRawIds = new Set(
            nextChapters.map((c) => c.rawChapterId).filter((id): id is number => typeof id === 'number')
          );
          const existingNums = new Set(nextChapters.map((c) => c.number));
          const filtered = mappedChapters.filter(
            (c) =>
              !(typeof c.rawChapterId === 'number' && existingRawIds.has(c.rawChapterId)) &&
              !existingNums.has(c.number)
          );
          if (filtered.length > 0) {
            firstTargetChapterId = filtered[0].id;
            nextChapters = [...nextChapters, ...filtered];
          } else if (nextChapters.length > 0) {
            firstTargetChapterId = nextChapters[0].id;
          }
        } else if (payload.duplicateStrategy === 'overwrite_raw_keep_translation') {
          const incomingByNum = new Map(mappedChapters.map((c) => [c.number, c]));
          const replacedNums = new Set<number>();
          nextChapters = nextChapters.map((existing) => {
            const match = incomingByNum.get(existing.number);
            if (!match) return existing;
            replacedNums.add(existing.number);
            return {
              ...existing,
              rawText: match.rawText,
              rawChapterId: match.rawChapterId,
              ...(match.sourceUrl ? { sourceUrl: match.sourceUrl } : {}),
              updatedAt: now,
            };
          });
          const brandNew = mappedChapters.filter((c) => !replacedNums.has(c.number));
          nextChapters = [...nextChapters, ...brandNew];
        } else {
          nextChapters = [...nextChapters, ...mappedChapters];
        }

        nextChapters.sort((a, b) => a.number - b.number);

        return {
          ...n,
          novelSlug: n.novelSlug || payload.novelSlug,
          ...(payload.sourceUrl && !n.sourceUrl ? { sourceUrl: payload.sourceUrl } : {}),
          updatedAt: now,
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          chapters: nextChapters,
        };
      })
    );

    if (isSupabaseConfigured && payload.existingNovelId) {
      const targetNovel = novelsRef.current.find((n) => n.id === payload.existingNovelId);
      if (targetNovel && targetNovel.syncStatus !== 'local_only') {
        const outboxItems: Parameters<typeof enqueueOutboxChapters>[0] = [];
        if (payload.duplicateStrategy === 'skip_duplicates') {
          const existingRawIds = new Set(
            targetNovel.chapters
              .map((c) => c.rawChapterId)
              .filter((id): id is number => typeof id === 'number')
          );
          const existingNums = new Set(targetNovel.chapters.map((c) => c.number));
          for (const ch of mappedChapters) {
            if (typeof ch.rawChapterId === 'number' && existingRawIds.has(ch.rawChapterId)) continue;
            if (existingNums.has(ch.number)) continue;
            outboxItems.push({
              novelId: targetNovel.id,
              novelTitle: targetNovel.title,
              novelSlug: targetNovel.novelSlug || payload.novelSlug,
              chapterId: ch.id,
              number: ch.number,
              title: ch.title,
              field: 'raw',
              rawText: ch.rawText,
              rawChapterId: ch.rawChapterId,
              sourceUrl: ch.sourceUrl,
              updatedAt: now,
            });
          }
        } else if (payload.duplicateStrategy === 'overwrite_raw_keep_translation') {
          const existingByNum = new Map(targetNovel.chapters.map((c) => [c.number, c]));
          for (const ch of mappedChapters) {
            const match = existingByNum.get(ch.number);
            outboxItems.push({
              novelId: targetNovel.id,
              novelTitle: targetNovel.title,
              novelSlug: targetNovel.novelSlug || payload.novelSlug,
              chapterId: match ? match.id : ch.id,
              number: ch.number,
              title: match ? match.title : ch.title,
              field: 'raw',
              rawText: ch.rawText,
              rawChapterId: ch.rawChapterId,
              sourceUrl: ch.sourceUrl,
              updatedAt: now,
            });
          }
        } else {
          for (const ch of mappedChapters) {
            outboxItems.push({
              novelId: targetNovel.id,
              novelTitle: targetNovel.title,
              novelSlug: targetNovel.novelSlug || payload.novelSlug,
              chapterId: ch.id,
              number: ch.number,
              title: ch.title,
              field: 'raw',
              rawText: ch.rawText,
              rawChapterId: ch.rawChapterId,
              sourceUrl: ch.sourceUrl,
              updatedAt: now,
            });
          }
        }
        if (outboxItems.length > 0) {
          void enqueueOutboxChapters(outboxItems, { autoFlush: autoCloudSync });
        }
      }
    }

    setActiveNovelId(payload.existingNovelId);
    setActiveChapterId(firstTargetChapterId);
    if (payload.openTarget !== 'library') {
      setView(payload.openTarget);
    }
  };

  const handleCheckRawUpdates = useCallback(async (manual = false) => {
    if (!isSupabaseConfigured || !isAdmin) return;
    const linked = novels.filter((n) => Boolean(n.novelSlug?.trim()));
    if (linked.length === 0) {
      if (manual) {
        setRawPullFeedback({
          kind: 'error',
          text: 'Chưa có bộ truyện nào liên kết với bảng chapter_raw (novel_slug).',
        });
      }
      return;
    }
    setCheckingRawUpdates(true);
    if (manual) setRawPullFeedback(null);
    try {
      const map = await fetchChapterRawUpdateMap(linked);
      setRawUpdateMap(map);
      if (manual) {
        const totalNew = Object.values(map).reduce((sum, info) => sum + info.newCount, 0);
        const novelsWithNew = Object.values(map).filter((info) => info.newCount > 0).length;
        setRawPullFeedback({
          kind: 'success',
          text:
            totalNew > 0
              ? `Phát hiện ${totalNew} chương mới ở ${novelsWithNew} bộ truyện từ chapter_raw.`
              : `Tất cả ${linked.length} bộ truyện đã khớp mới nhất với chapter_raw.`,
        });
      }
    } catch (err) {
      if (manual) {
        setRawPullFeedback({
          kind: 'error',
          text:
            err instanceof Error
              ? err.message
              : 'Không thể kiểm tra chương mới từ chapter_raw.',
        });
      }
    } finally {
      setCheckingRawUpdates(false);
    }
  }, [isAdmin, novels]);

  useEffect(() => {
    if (!isAdmin || !isSupabaseConfigured || rawAutoCheckedRef.current) return;
    if (!novels.some((n) => Boolean(n.novelSlug?.trim()))) return;
    rawAutoCheckedRef.current = true;
    void handleCheckRawUpdates(false);
  }, [isAdmin, novels, handleCheckRawUpdates]);

  const handlePullNewRawChapters = async (novelId: string, queueForBatch = false) => {
    if (!isAdmin || !isSupabaseConfigured) return;
    const targetNovel = novels.find((n) => n.id === novelId);
    if (!targetNovel || !targetNovel.novelSlug) return;

    setPullingRawNovelId(novelId);
    setRawPullFeedback(null);
    try {
      const incoming = await fetchNewChaptersForNovel(targetNovel);
      if (incoming.length === 0) {
        setRawUpdateMap((prev) => {
          const cur = prev[novelId];
          if (!cur) return prev;
          return { ...prev, [novelId]: { ...cur, newCount: 0 } };
        });
        setRawPullFeedback({
          kind: 'success',
          text: `"${targetNovel.title}" đã có đủ chương mới nhất từ chapter_raw.`,
        });
        if (queueForBatch) {
          const untranslatedIds = targetNovel.chapters
            .filter((c) => c.rawText.trim() && !c.translatedText.trim())
            .map((c) => c.id);
          setActiveNovelId(novelId);
          setPendingBatchQueue({
            novelId,
            chapterIds: untranslatedIds,
            nonce: Date.now(),
          });
          setView('batch');
        }
        return;
      }

      const now = Date.now();
      const addedChapters = incoming.map((ch, idx) => ({
        id: `ch-raw-${ch.id}-${idx}`,
        number: ch.chapterIndex,
        title: `Chương ${ch.chapterIndex}: ${ch.titleZh}`,
        rawText: ch.contentZh,
        translatedText: '',
        rawChapterId: ch.id,
        ...(ch.sourceUrl ? { sourceUrl: ch.sourceUrl } : {}),
        updatedAt: now,
      }));

      const targetExistingRawIds = new Set(
        targetNovel.chapters
          .map((c) => c.rawChapterId)
          .filter((id): id is number => typeof id === 'number')
      );
      const targetExistingNums = new Set(targetNovel.chapters.map((c) => c.number));
      const newChapterIds = addedChapters
        .filter(
          (c) =>
            !(typeof c.rawChapterId === 'number' && targetExistingRawIds.has(c.rawChapterId)) &&
            !targetExistingNums.has(c.number)
        )
        .map((c) => c.id);

      setNovels((prev) =>
        prev.map((n) => {
          if (n.id !== novelId) return n;
          const existingRawIds = new Set(
            n.chapters.map((c) => c.rawChapterId).filter((id): id is number => typeof id === 'number')
          );
          const existingNums = new Set(n.chapters.map((c) => c.number));
          const uniqueAdded = addedChapters.filter(
            (c) =>
              !(typeof c.rawChapterId === 'number' && existingRawIds.has(c.rawChapterId)) &&
              !existingNums.has(c.number)
          );
          if (uniqueAdded.length === 0) return n;
          const nextChapters = [...n.chapters, ...uniqueAdded].sort((a, b) => a.number - b.number);
          return {
            ...n,
            updatedAt: now,
            syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
            chapters: nextChapters,
          };
        })
      );

      if (isSupabaseConfigured && targetNovel.syncStatus !== 'local_only') {
        const existingRawIds = new Set(
          targetNovel.chapters
            .map((c) => c.rawChapterId)
            .filter((id): id is number => typeof id === 'number')
        );
        const existingNums = new Set(targetNovel.chapters.map((c) => c.number));
        const pulledOutbox = addedChapters
          .filter(
            (c) =>
              !(typeof c.rawChapterId === 'number' && existingRawIds.has(c.rawChapterId)) &&
              !existingNums.has(c.number)
          )
          .map((c) => ({
            novelId: targetNovel.id,
            novelTitle: targetNovel.title,
            novelSlug: targetNovel.novelSlug,
            chapterId: c.id,
            number: c.number,
            title: c.title,
            field: 'raw' as const,
            rawText: c.rawText,
            rawChapterId: c.rawChapterId,
            sourceUrl: c.sourceUrl,
            updatedAt: now,
          }));
        if (pulledOutbox.length > 0) {
          void enqueueOutboxChapters(pulledOutbox, { autoFlush: autoCloudSync });
        }
      }

      setRawUpdateMap((prev) => {
        const cur = prev[novelId];
        if (!cur) return prev;
        const maxAdded = incoming.reduce((m, c) => Math.max(m, c.chapterIndex), cur.localMaxIndex);
        return {
          ...prev,
          [novelId]: {
            ...cur,
            localChapterCount: cur.localChapterCount + incoming.length,
            localMaxIndex: Math.max(cur.localMaxIndex, maxAdded),
            newCount: 0,
          },
        };
      });

      setRawPullFeedback({
        kind: 'success',
        text: queueForBatch
          ? `Đã kéo ${incoming.length} chương mới cho "${targetNovel.title}" và đưa thẳng vào hàng đợi Dịch Hàng Loạt.`
          : `Đã kéo thêm ${incoming.length} chương mới cho "${targetNovel.title}".`,
      });

      if (queueForBatch && newChapterIds.length > 0) {
        setActiveNovelId(novelId);
        setPendingBatchQueue({
          novelId,
          chapterIds: newChapterIds,
          nonce: Date.now(),
        });
        setView('batch');
      }
    } catch (err) {
      setRawPullFeedback({
        kind: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Không thể kéo chương mới từ chapter_raw.',
      });
    } finally {
      setPullingRawNovelId(null);
    }
  };

  const handleUpdateNovelMedia = (
    novelId: string,
    payload: {
      coverImage?: string;
      coverWidth?: number;
      coverHeight?: number;
      media: NovelMediaItem[];
    }
  ) => {
    if (!canEdit) return;
    const now = Date.now();
    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== novelId) return n;
        const next: Novel = {
          ...n,
          updatedAt: now,
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          media: payload.media,
        };
        if (payload.coverImage) {
          next.coverImage = payload.coverImage;
          if (typeof payload.coverWidth === 'number') next.coverWidth = payload.coverWidth;
          else delete next.coverWidth;
          if (typeof payload.coverHeight === 'number') next.coverHeight = payload.coverHeight;
          else delete next.coverHeight;
        } else {
          delete next.coverImage;
          delete next.coverWidth;
          delete next.coverHeight;
        }
        return next;
      })
    );
    const targetNovel = novelsRef.current.find((n) => n.id === novelId);
    if (isSupabaseConfigured && targetNovel && targetNovel.syncStatus !== 'local_only') {
      void enqueueOutboxOp(
        'sync_novel_media',
        {
          novelId,
          novelTitle: targetNovel.title,
          coverImage: payload.coverImage,
          coverWidth: payload.coverWidth,
          coverHeight: payload.coverHeight,
          media: payload.media,
        },
        { autoFlush: autoCloudSync, delayMs: 500 }
      );
    }
  };

  const handleDeleteNovel = (novelId: string) => {
    if (!canEdit) return;
    const deletedTarget = novels.find((n) => n.id === novelId);
    setNovels((prev) => {
      const remaining = prev.filter((n) => n.id !== novelId);
      if (activeNovelId === novelId) {
        const nextNovel = remaining[0];
        setActiveNovelId(nextNovel?.id || '');
        setActiveChapterId(nextNovel?.chapters[0]?.id || '');
      }
      return remaining;
    });

    if (isSupabaseConfigured && deletedTarget && deletedTarget.syncStatus !== 'local_only') {
      void enqueueOutboxOp('delete_novel', { novelId }, { autoFlush: autoCloudSync, delayMs: 300 });
    } else {
      void removeOutboxEntriesForNovel(novelId);
    }

    try {
      const rawProgress = localStorage.getItem('vanmaccac_reading_progress_v1');
      if (rawProgress) {
        const parsed = JSON.parse(rawProgress) as Record<string, unknown>;
        if (parsed && typeof parsed === 'object' && novelId in parsed) {
          delete parsed[novelId];
          localStorage.setItem('vanmaccac_reading_progress_v1', JSON.stringify(parsed));
        }
      }
    } catch {
      // ignore storage cleanup errors
    }
  };

  const commitPendingChapterDelete = useCallback(
    (
      snap: {
        novelId: string;
        syncToCloud: boolean;
        mode: ChapterDeleteMode;
        entries: Array<{ chapter: Novel['chapters'][number]; index: number }>;
      } | null
    ) => {
      if (!snap || snap.entries.length === 0) return;
      if (!snap.syncToCloud || !isSupabaseConfigured) return;
      const ids = snap.entries.map((e) => e.chapter.id);
      void enqueueOutboxOp(
        'delete_chapters',
        {
          novelId: snap.novelId,
          mode: snap.mode,
          chapterIds: ids,
        },
        { autoFlush: autoCloudSync, delayMs: 300 }
      );
    },
    [autoCloudSync]
  );

  const handleDeleteChapters = (
    novelId: string,
    chapterIds: string[],
    mode: ChapterDeleteMode = 'chapter'
  ) => {
    if (!canEdit) return;
    const idSet = new Set(chapterIds.map((id) => id.trim()).filter(Boolean));
    if (idSet.size === 0) return;

    const sourceNovel = novels.find((n) => n.id === novelId);
    if (!sourceNovel) return;

    // Flush any previous pending delete to cloud before starting a new undo window
    if (undoDeleteTimerRef.current !== null) {
      window.clearTimeout(undoDeleteTimerRef.current);
      undoDeleteTimerRef.current = null;
    }
    if (pendingDeleteUndoRef.current) {
      commitPendingChapterDelete(pendingDeleteUndoRef.current);
      pendingDeleteUndoRef.current = null;
    }

    const entries: Array<{ chapter: Novel['chapters'][number]; index: number }> = [];
    sourceNovel.chapters.forEach((ch, idx) => {
      if (!idSet.has(ch.id)) return;
      if (mode === 'translated' && !ch.translatedText.trim()) return;
      if (mode === 'raw' && !ch.rawText.trim()) return;
      entries.push({ chapter: ch, index: idx });
    });
    if (entries.length === 0) return;

    const affectedIds = new Set(entries.map((e) => e.chapter.id));
    const undoPayload = {
      novelId: sourceNovel.id,
      novelTitle: sourceNovel.title,
      syncToCloud: sourceNovel.syncStatus !== 'local_only',
      mode,
      entries,
    };
    pendingDeleteUndoRef.current = undoPayload;
    setDeletedChapterUndo(undoPayload);
    savePendingDeleteUndoMeta({
      novelId: sourceNovel.id,
      mode,
      chapterIds: entries.map((e) => e.chapter.id),
      commitAt: Date.now() + 20000,
      syncToCloud: sourceNovel.syncStatus !== 'local_only',
    });
    undoDeleteTimerRef.current = window.setTimeout(() => {
      const toCommit = pendingDeleteUndoRef.current;
      pendingDeleteUndoRef.current = null;
      undoDeleteTimerRef.current = null;
      savePendingDeleteUndoMeta(null);
      setDeletedChapterUndo(null);
      commitPendingChapterDelete(toCommit);
    }, 20000);

    if (mode === 'chapter') {
      moveChaptersToTrash(
        sourceNovel.id,
        sourceNovel.title,
        entries.map((e) => e.chapter)
      );
      affectedIds.forEach((cId) => {
        void removeOutboxEntry(novelId, cId);
      });
    }

    const now = Date.now();
    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== novelId) return n;
        if (mode === 'chapter') {
          const remainingChapters = n.chapters.filter((c) => !affectedIds.has(c.id));
          if (activeNovelId === novelId && affectedIds.has(activeChapterId)) {
            const firstRemovedIdx = entries[0]?.index ?? 0;
            const fallbackChapter =
              remainingChapters[Math.min(firstRemovedIdx, remainingChapters.length - 1)] ||
              remainingChapters[0];
            setActiveChapterId(fallbackChapter?.id || '');
          }
          return {
            ...n,
            updatedAt: now,
            syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
            chapters: remainingChapters,
          };
        }
        const nextChapters = n.chapters.map((c) => {
          if (!affectedIds.has(c.id)) return c;
          return mode === 'translated'
            ? { ...c, translatedText: '', updatedAt: now }
            : { ...c, rawText: '', updatedAt: now };
        });
        return {
          ...n,
          updatedAt: now,
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          chapters: nextChapters,
        };
      })
    );

    if (mode === 'chapter') {
      try {
        const rawProgress = localStorage.getItem('vanmaccac_reading_progress_v1');
        if (rawProgress) {
          const parsed = JSON.parse(rawProgress) as Record<
            string,
            {
              lastChapterId?: string;
              readChapterIds?: string[];
              scrollByChapter?: Record<string, number>;
              bookmarks?: Array<{ chapterId: string }>;
            }
          >;
          const entry = parsed?.[novelId];
          if (entry) {
            if (entry.lastChapterId && affectedIds.has(entry.lastChapterId)) {
              entry.lastChapterId = '';
            }
            if (Array.isArray(entry.readChapterIds)) {
              entry.readChapterIds = entry.readChapterIds.filter((id) => !affectedIds.has(id));
            }
            if (entry.scrollByChapter) {
              affectedIds.forEach((id) => {
                if (entry.scrollByChapter && id in entry.scrollByChapter) {
                  delete entry.scrollByChapter[id];
                }
              });
            }
            if (Array.isArray(entry.bookmarks)) {
              entry.bookmarks = entry.bookmarks.filter((b) => !affectedIds.has(b.chapterId));
            }
            localStorage.setItem('vanmaccac_reading_progress_v1', JSON.stringify(parsed));
          }
        }
      } catch {
        // ignore storage cleanup errors
      }
    }
  };

  const handleDeleteChapter = (
    novelId: string,
    chapterId: string,
    mode: ChapterDeleteMode = 'chapter'
  ) => {
    handleDeleteChapters(novelId, [chapterId], mode);
  };

  const handleResplitNovel = (novelId: string): { added: number; total: number } => {
    if (!isAdmin) return { added: 0, total: 0 };
    const targetNovel = novels.find((n) => n.id === novelId);
    if (!targetNovel) return { added: 0, total: 0 };

    const now = Date.now();
    const expandedChapters: typeof targetNovel.chapters = [];
    let addedCount = 0;

    for (const ch of targetNovel.chapters) {
      const checkTranslated = Boolean(ch.translatedText.trim());
      const sourceText = checkTranslated ? ch.translatedText : ch.rawText;
      if (!sourceText.trim()) {
        expandedChapters.push(ch);
        continue;
      }

      const splitRes = splitTextIntoChapters(sourceText, {
        presetId: 'auto',
        startingNumber: ch.number,
        preserveDetectedNumbers: true,
        keepPreamble: true,
        skipEmptyChapters: true,
        trimLines: false,
        stripWatermarks: false,
      });

      if (splitRes.matchCount === 0 || splitRes.chapters.length === 0) {
        expandedChapters.push(ch);
        continue;
      }

      const firstPiece = splitRes.chapters[0];
      const remainingPieces = splitRes.chapters.slice(1);

      if (firstPiece.isPreamble || firstPiece.number === ch.number) {
        if (remainingPieces.length === 0) {
          expandedChapters.push(ch);
          continue;
        }
        expandedChapters.push({
          ...ch,
          translatedText: checkTranslated ? firstPiece.content : ch.translatedText,
          rawText: checkTranslated ? ch.rawText : firstPiece.content,
          updatedAt: now,
        });
        remainingPieces.forEach((piece, idx) => {
          addedCount += 1;
          expandedChapters.push({
            id: `ch-${now}-${ch.number}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            number: piece.number,
            title: piece.title,
            rawText: checkTranslated ? '' : piece.content,
            translatedText: checkTranslated ? piece.content : '',
            updatedAt: now,
          });
        });
      } else if (firstPiece.number > ch.number) {
        // Embedded chapter appeared right after a very short (<25 chars) or empty body of `ch`
        expandedChapters.push({
          ...ch,
          translatedText: checkTranslated ? '' : ch.translatedText,
          rawText: checkTranslated ? ch.rawText : '',
          updatedAt: now,
        });
        splitRes.chapters.forEach((piece, idx) => {
          addedCount += 1;
          expandedChapters.push({
            id: `ch-${now}-${ch.number}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            number: piece.number,
            title: piece.title,
            rawText: checkTranslated ? '' : piece.content,
            translatedText: checkTranslated ? piece.content : '',
            updatedAt: now,
          });
        });
      } else {
        expandedChapters.push(ch);
      }
    }

    if (addedCount > 0) {
      setNovels((prev) =>
        prev.map((n) =>
          n.id === novelId
            ? {
                ...n,
                updatedAt: now,
                syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
                chapters: expandedChapters,
              }
            : n
        )
      );
      if (isSupabaseConfigured && targetNovel.syncStatus !== 'local_only') {
        const origById = new Map(targetNovel.chapters.map((c) => [c.id, c]));
        const outboxItems = expandedChapters
          .filter((ch) => {
            const orig = origById.get(ch.id);
            if (!orig) return true;
            return (
              orig.translatedText !== ch.translatedText ||
              orig.rawText !== ch.rawText ||
              orig.title !== ch.title
            );
          })
          .map((ch) => ({
            novelId: targetNovel.id,
            novelTitle: targetNovel.title,
            novelSlug: targetNovel.novelSlug,
            chapterId: ch.id,
            number: ch.number,
            title: ch.title,
            field: (ch.translatedText.trim() && ch.rawText.trim()
              ? 'both'
              : ch.translatedText.trim()
              ? 'translated'
              : 'raw') as 'translated' | 'raw' | 'both',
            translatedText: ch.translatedText,
            rawText: ch.rawText,
            rawChapterId: ch.rawChapterId,
            sourceUrl: ch.sourceUrl,
            updatedAt: now,
          }));
        if (outboxItems.length > 0) {
          void enqueueOutboxChapters(outboxItems, { autoFlush: autoCloudSync });
        }
      }
    }

    return { added: addedCount, total: expandedChapters.length };
  };

  const handleAppendBulkChapters = (
    novelId: string,
    newChapters: Array<{ number: number; title: string; rawText: string }>
  ) => {
    if (!isAdmin) return;
    const targetNovel = novelsRef.current.find((n) => n.id === novelId);
    const now = Date.now();
    const appended = newChapters.map((ch, idx) => ({
      id: `ch-${now}-${idx}`,
      number: ch.number,
      title: ch.title,
      rawText: ch.rawText,
      translatedText: '',
      updatedAt: now,
    }));
    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== novelId) return n;
        return {
          ...n,
          updatedAt: now,
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          chapters: [...n.chapters, ...appended],
        };
      })
    );
    if (
      isSupabaseConfigured &&
      targetNovel &&
      targetNovel.syncStatus !== 'local_only' &&
      appended.length > 0
    ) {
      void enqueueOutboxChapters(
        appended.map((ch) => ({
          novelId: targetNovel.id,
          novelTitle: targetNovel.title,
          novelSlug: targetNovel.novelSlug,
          chapterId: ch.id,
          number: ch.number,
          title: ch.title,
          field: 'raw',
          rawText: ch.rawText,
          updatedAt: now,
        })),
        { autoFlush: autoCloudSync }
      );
    }
  };

  const allNavLinks: Array<{
    id: AppView;
    label: string;
    group: 'read' | 'studio';
    icon: IconsaxName;
    badge?: string | number;
    badgeHot?: boolean;
  }> = [
    {
      id: 'library',
      label: 'Tàng Kinh Các',
      group: 'read',
      icon: 'archive-book',
      badge: novels.length > 0 ? novels.length : undefined,
    },
    {
      id: 'reader',
      label: 'Đọc Truyện',
      group: 'read',
      icon: 'book-open',
    },
    {
      id: 'stats',
      label: 'Thống Kê & Quản Lý',
      group: 'read',
      icon: 'chart-2',
    },
    {
      id: 'batch',
      label: 'Dịch Hàng Loạt',
      group: 'studio',
      icon: 'translate',
      badge: (() => {
        const untranslated = novels.reduce(
          (acc, n) => acc + n.chapters.filter((c) => !c.translatedText.trim()).length,
          0
        );
        return untranslated > 0 ? untranslated : undefined;
      })(),
      badgeHot: true,
    },
    {
      id: 'auditor',
      label: 'Rà Soát Hán Tự',
      group: 'studio',
      icon: 'search-status',
    },
    {
      id: 'glossary',
      label: 'Từ Điển Thuật Ngữ',
      group: 'studio',
      icon: 'book-saved',
      badge: glossary.length > 0 ? glossary.length : undefined,
    },
    {
      id: 'settings',
      label: 'Cấu Hình AI',
      group: 'studio',
      icon: 'setting-4',
    },
  ];

  const navLinks = allNavLinks.filter((item) => {
    if (item.id === 'library' || item.id === 'reader' || item.id === 'stats') return true;
    if (item.id === 'batch' || item.id === 'auditor') return canTranslate;
    if (item.id === 'glossary') return canOpenGlossaryTab;
    if (item.id === 'settings') return canOpenSettingsTab;
    return false;
  });

  const readGroupLinks = navLinks.filter((item) => item.group === 'read');
  const studioGroupLinks = navLinks.filter((item) => item.group === 'studio');

  const libraryMetrics = useMemo(() => computeLibraryMetrics(novels), [novels]);
  const totalChaptersCount = libraryMetrics.totalChapters;
  const primaryProviderLabel =
    aiConfig.primarySlot.provider === 'gemini' ? 'Gemini' : 'XingchiAPI';
  const cloudStatusText =
    serverDbMode === 'postgres'
      ? 'PostgreSQL Server'
      : serverDbMode === 'service_role'
      ? 'Supabase Server'
      : isSupabaseConfigured
      ? 'Sẵn sàng đồng bộ'
      : 'Chưa cấu hình';

  const activeNovelObj = novels.find((n) => n.id === activeNovelId) || novels[0];
  const explicitActiveNovel = activeNovelId
    ? novels.find((n) => n.id === activeNovelId) || null
    : null;
  const activeChapterObj =
    activeNovelObj?.chapters.find((c) => c.id === activeChapterId) || activeNovelObj?.chapters[0];
  const explicitActiveChapter =
    explicitActiveNovel && activeChapterId
      ? explicitActiveNovel.chapters.find((c) => c.id === activeChapterId) || null
      : null;
  const currentViewLabel =
    allNavLinks.find((item) => item.id === view)?.label || 'Tàng Kinh Các';

  const breadcrumbItems: Array<{ label: string; onClick?: () => void }> = [];
  if (view === 'reader' && explicitActiveNovel) {
    breadcrumbItems.push({
      label: explicitActiveNovel.title,
      onClick: () => {
        setExternalOpenNovelId(explicitActiveNovel.id);
        navigateToView('library');
      },
    });
    if (explicitActiveChapter) {
      breadcrumbItems.push({ label: `Chương ${explicitActiveChapter.number}` });
    }
  } else if (view === 'library') {
    breadcrumbItems.push({
      label: currentViewLabel,
      onClick: activeDetailNovel ? () => setActiveDetailNovel(null) : undefined,
    });
    if (activeDetailNovel) {
      breadcrumbItems.push({ label: activeDetailNovel.title });
    }
  } else if (view === 'batch' || view === 'auditor') {
    breadcrumbItems.push({ label: currentViewLabel });
    if (explicitActiveNovel) {
      breadcrumbItems.push({ label: explicitActiveNovel.title });
    }
  } else {
    // Global views (stats, glossary, settings) never leak a novel name
    breadcrumbItems.push({ label: currentViewLabel });
  }

  const handleNavClick = (targetView: AppView) => {
    setMobileMenuOpen(false);
    navigateToView(targetView);
  };

  return (
    <div className="min-h-screen flex bg-[var(--page)] xianxia-mist-canvas text-[var(--ink)] transition-colors">
      {/* Mobile Drawer Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/45 backdrop-blur-[2px] lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Tendly Forest Green Navigation Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 lg:sticky lg:top-0 lg:h-screen shrink-0 bg-[var(--side)] text-[var(--side-ink)] flex flex-col transition-all duration-200 ease-out border-r border-white/[0.07] ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        } ${sidebarCollapsed ? 'lg:w-[82px]' : 'w-[252px]'}`}
      >
        <div className="flex flex-col h-full px-3.5 py-5 overflow-y-auto">
          {/* Brand Header + Collapse Rail Toggle */}
          <div
            className={`flex items-center gap-2.5 pb-6 ${
              sidebarCollapsed ? 'lg:flex-col lg:justify-center lg:px-0' : 'justify-between px-1.5'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setView('library');
              }}
              className="flex items-center gap-2.5 text-left min-w-0 cursor-pointer group"
            >
              <div className="w-10 h-10 rounded-[12px] bg-white/[0.09] ring-1 ring-white/15 flex items-center justify-center shrink-0 group-hover:bg-white/[0.14] transition-colors">
                <BrandMark className="w-7 h-7" />
              </div>
              <div className={`min-w-0 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                <span className="font-display text-[21px] font-semibold tracking-tight text-[var(--side-ink)] leading-none block truncate">
                  Vân Mặc Các
                </span>
                <span className="text-[11px] font-medium text-[var(--side-muted)] mt-1 block truncate">
                  Tiên Hiệp Văn Khố
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setSidebarCollapsed((c) => !c)}
              title={sidebarCollapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
              aria-label={sidebarCollapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
              className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-[10px] bg-white/[0.06] ring-1 ring-white/12 text-[var(--side-ink)] hover:bg-white/[0.12] transition-colors shrink-0 cursor-pointer"
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              aria-label="Đóng menu"
              className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-[10px] bg-white/[0.08] text-[var(--side-ink)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Grouped Navigation Links */}
          <nav className="flex-1 flex flex-col gap-5" aria-label="Điều hướng chính">
            {/* Group 1: Reading Space */}
            <div className="space-y-1">
              {!sidebarCollapsed && (
                <div className="px-3 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--side-muted)]">
                  Không Gian Đọc
                </div>
              )}
              {readGroupLinks.map((item) => {
                const active = view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    title={sidebarCollapsed ? item.label : undefined}
                    className={`relative w-full h-11 rounded-[11px] flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--side-pill)]/70 ${
                      sidebarCollapsed ? 'lg:justify-center lg:px-0 px-3' : 'px-3'
                    } ${
                      active
                        ? 'bg-[var(--side-pill)] text-[var(--side-pill-ink)] font-semibold shadow-sm'
                        : 'text-[var(--side-ink)]/90 hover:bg-[var(--side-hover)] font-medium'
                    }`}
                  >
                    <IconsaxIcon
                      name={item.icon}
                      variant={active ? 'bold' : 'linear'}
                      className="w-[18px] h-[18px] shrink-0"
                    />
                    <span
                      className={`flex-1 text-left text-[13.5px] truncate ${
                        sidebarCollapsed ? 'lg:hidden' : ''
                      }`}
                    >
                      {item.label}
                    </span>
                    {item.badge !== undefined && (
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums ${
                          sidebarCollapsed ? 'lg:hidden' : ''
                        } ${
                          active
                            ? 'bg-[var(--side-pill-ink)]/12 text-[var(--side-pill-ink)]'
                            : 'bg-white/[0.14] text-[var(--side-ink)]'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* Group 2: Translation Studio (Admin) */}
            {studioGroupLinks.length > 0 && (
              <div className="space-y-1">
                {sidebarCollapsed ? (
                  <div className="hidden lg:block h-px mx-3 my-1 bg-white/12" />
                ) : (
                  <div className="px-3 pb-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--side-muted)]">
                    Công Xưởng Biên Dịch
                  </div>
                )}
                {studioGroupLinks.map((item) => {
                  const active = view === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleNavClick(item.id)}
                      title={sidebarCollapsed ? item.label : undefined}
                      className={`relative w-full h-11 rounded-[11px] flex items-center gap-3 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--side-pill)]/70 ${
                        sidebarCollapsed ? 'lg:justify-center lg:px-0 px-3' : 'px-3'
                      } ${
                        active
                          ? 'bg-[var(--side-pill)] text-[var(--side-pill-ink)] font-semibold shadow-sm'
                          : 'text-[var(--side-ink)]/90 hover:bg-[var(--side-hover)] font-medium'
                      }`}
                    >
                      <IconsaxIcon
                        name={item.icon}
                        variant={active ? 'bold' : 'linear'}
                        className="w-[18px] h-[18px] shrink-0"
                      />
                      <span
                        className={`flex-1 text-left text-[13.5px] truncate ${
                          sidebarCollapsed ? 'lg:hidden' : ''
                        }`}
                      >
                        {item.label}
                      </span>
                      {item.badge !== undefined && (
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-full tabular-nums ${
                            sidebarCollapsed ? 'lg:hidden' : ''
                          } ${
                            active
                              ? 'bg-[var(--side-pill-ink)]/12 text-[var(--side-pill-ink)]'
                              : item.badgeHot
                              ? 'bg-[var(--side-pill)] text-[var(--side-pill-ink)]'
                              : 'bg-white/[0.14] text-[var(--side-ink)]'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Quick Studio Utilities in Sidebar Footer */}
            <div className="mt-auto space-y-2.5 pt-3">
              {!sidebarCollapsed && <PWAInstallButton />}
              {canEdit && !sidebarCollapsed && (
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setIsCloudOpen(true);
                    }}
                    className="h-9 px-2.5 rounded-[10px] bg-white/[0.06] hover:bg-white/[0.12] text-[12px] font-medium text-[var(--side-ink)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Cloud className="w-3.5 h-3.5 text-[#b9cf9a]" />
                    <span>Đám mây</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setIsBackupOpen(true);
                    }}
                    className="h-9 px-2.5 rounded-[10px] bg-white/[0.06] hover:bg-white/[0.12] text-[12px] font-medium text-[var(--side-ink)] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <HardDriveDownload className="w-3.5 h-3.5 text-[#b9cf9a]" />
                    <span>Sao lưu</span>
                  </button>
                </div>
              )}

              {/* Account / Admin Status Card (Tendly side__me) */}
              {isAdmin ? (
                <button
                  type="button"
                  onClick={handleAdminLogout}
                  title={`Đang đăng nhập Admin (${adminSession?.username}) — Nhấn để thoát`}
                  className={`w-full rounded-[14px] bg-white/[0.07] hover:bg-white/[0.13] ring-1 ring-white/10 p-2.5 flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                    sidebarCollapsed ? 'lg:justify-center' : ''
                  }`}
                >
                  <div className="w-9 h-9 rounded-full bg-[#e8e5d4] text-[#203924] flex items-center justify-center shrink-0 font-semibold text-xs">
                    <ShieldCheck className="w-4 h-4" />
                  </div>
                  <div className={`min-w-0 flex-1 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                    <div className="text-[13px] font-semibold text-[var(--side-ink)] truncate">
                      {adminSession?.username || 'Quản trị viên'}
                    </div>
                    <div className="text-[11px] text-[var(--side-muted)] truncate">
                      {permissionSummaryText}
                    </div>
                  </div>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    setIsAdminLoginOpen(true);
                  }}
                  title="Đăng nhập Admin để mở khóa công cụ biên dịch"
                  className={`w-full rounded-[14px] bg-white/[0.07] hover:bg-white/[0.13] ring-1 ring-white/10 p-2.5 flex items-center gap-2.5 text-left transition-colors cursor-pointer ${
                    sidebarCollapsed ? 'lg:justify-center' : ''
                  }`}
                >
                  <div className="w-9 h-9 rounded-full bg-white/[0.12] text-[#e8e5d4] flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div className={`min-w-0 flex-1 ${sidebarCollapsed ? 'lg:hidden' : ''}`}>
                    <div className="text-[13px] font-semibold text-[var(--side-ink)] truncate">
                      Chế độ Đọc giả
                    </div>
                    <div className="text-[11px] text-[var(--side-muted)] truncate">
                      Đăng nhập Admin
                    </div>
                  </div>
                </button>
              )}
            </div>
          </nav>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Tendly Sticky Top Utility Bar */}
        <header className="sticky top-0 z-30 bg-[var(--page)]/90 backdrop-blur-md border-b border-[var(--line)]">
          <div className="mx-auto max-w-[1440px] px-4 sm:px-7 h-16 flex items-center justify-between gap-4">
            {/* Left: Mobile Drawer Trigger + Breadcrumbs */}
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Mở thanh điều hướng"
                className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-full bg-[var(--card)] border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer shrink-0"
              >
                <Menu className="w-4 h-4" />
              </button>

              <nav
                aria-label="Đường dẫn"
                className="flex items-center gap-1.5 text-[13px] font-medium text-[var(--muted)] min-w-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    setActiveDetailNovel(null);
                    navigateToView('library');
                  }}
                  className="hover:text-[var(--ink)] transition-colors whitespace-nowrap cursor-pointer hidden sm:inline shrink-0"
                >
                  Vân Mặc Các
                </button>
                {breadcrumbItems.map((item, idx) => {
                  const isLast = idx === breadcrumbItems.length - 1;
                  return (
                    <React.Fragment key={`${item.label}-${idx}`}>
                      <ChevronRight
                        aria-hidden="true"
                        className={`w-3.5 h-3.5 shrink-0 opacity-60 ${
                          idx === 0 ? 'hidden sm:inline' : 'hidden md:inline'
                        }`}
                      />
                      {isLast || !item.onClick ? (
                        <span
                          aria-current={isLast ? 'page' : undefined}
                          className={`truncate ${
                            isLast ? 'font-semibold text-[var(--ink)]' : 'hidden md:inline text-[var(--muted)]'
                          }`}
                        >
                          {item.label}
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={item.onClick}
                          className="truncate hover:text-[var(--ink)] transition-colors cursor-pointer hidden md:inline max-w-[260px]"
                        >
                          {item.label}
                        </button>
                      )}
                    </React.Fragment>
                  );
                })}
              </nav>
            </div>

            {/* Right: Sync Status, Reader Tools & Theme Controls */}
            <div className="flex items-center gap-2.5 shrink-0">

              {(canEdit || canTranslate) && isSupabaseConfigured && (
                <AutoSaveIndicator
                  snapshot={outboxSnap}
                  enabled={autoCloudSync}
                  onRetryNow={() => {
                    void resetOutboxRetryTimers().then(() => runOutboxFlush({ forceAll: true }));
                  }}
                  onOpenCloudSync={canEdit ? () => setIsCloudOpen(true) : () => {}}
                />
              )}

              {!supabaseUser?.id && (
                <button
                  type="button"
                  onClick={() => setIsSyncCodeModalOpen(true)}
                  title={
                    readerSyncCode
                      ? `Đang đồng bộ tiến độ đọc theo mã ${readerSyncCode}`
                      : 'Mã đồng bộ tiến độ đọc đa thiết bị (không cần đăng nhập)'
                  }
                  aria-label="Mã đồng bộ tiến độ đọc"
                  className="relative inline-flex items-center justify-center w-10 h-10 rounded-full bg-[var(--card)] border border-[var(--line)] hover:border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors cursor-pointer shrink-0"
                >
                  <Smartphone className="w-4 h-4" />
                  {readerSyncCode && (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 right-2 w-2 h-2 rounded-full bg-emerald-500 ring-2 ring-[var(--card)]"
                    />
                  )}
                </button>
              )}

              {/* In-app notifications for followed novels with new translated chapters */}
              <div className="relative" ref={notifMenuRef}>
                <button
                  type="button"
                  onClick={() => setNotifMenuOpen((v) => !v)}
                  title="Thông báo chương mới của truyện đang theo dõi"
                  aria-label="Thông báo chương mới"
                  className="relative inline-flex items-center justify-center w-10 h-10 rounded-full bg-[var(--card)] border border-[var(--line)] hover:border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors cursor-pointer shrink-0"
                >
                  <Bell className="w-4 h-4" />
                  {notifications.some((n) => !n.read) && (
                    <span
                      aria-hidden="true"
                      className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[var(--accent)] ring-2 ring-[var(--card)]"
                    />
                  )}
                </button>

                {notifMenuOpen && (
                  <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-2xl border border-[var(--line-2)] bg-[var(--raised)] shadow-2xl overflow-hidden z-40">
                    <div className="px-4 py-3 border-b border-[var(--line)] flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--ink)]">
                        Thông báo chương mới
                      </span>
                      {notifications.length > 0 && (
                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setNotifications(markAllNotificationsRead())}
                            className="text-[var(--accent-text)] hover:underline cursor-pointer"
                          >
                            Đã đọc hết
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              clearNotifications();
                              setNotifications([]);
                            }}
                            className="text-[var(--muted)] hover:text-[var(--bad)] cursor-pointer"
                          >
                            Xóa
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-[var(--line)]">
                      {notifications.length === 0 ? (
                        <p className="px-4 py-6 text-center text-xs text-[var(--muted)]">
                          Chưa có thông báo mới. Hãy nhấn <strong>Theo dõi truyện</strong> để nhận cập nhật khi có chương dịch mới.
                        </p>
                      ) : (
                        notifications.slice(0, 20).map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => {
                              setNotifications(markNotificationRead(n.id));
                              setNotifMenuOpen(false);
                              setView('library');
                              setExternalOpenNovelId(n.novelId);
                            }}
                            className={`w-full px-4 py-3 text-left hover:bg-[var(--card-2)] cursor-pointer transition-colors space-y-0.5 ${
                              n.read ? 'opacity-70' : 'bg-[var(--accent-soft)]/25'
                            }`}
                          >
                            <p className="text-xs font-semibold text-[var(--ink)] truncate">
                              {n.novelTitle}
                            </p>
                            <p className="text-[11px] text-[var(--ink-2)]">{n.message}</p>
                            <p className="text-[10px] text-[var(--muted)] tabular-nums">
                              {new Date(n.createdAt).toLocaleString('vi-VN')}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <PWAInstallButton compact />

              <button
                type="button"
                onClick={() => setAutoNightMode((v) => !v)}
                aria-pressed={autoNightMode}
                title={
                  autoNightMode
                    ? 'Đang bật tự động chế độ đêm (21:00–06:00) · Nhấn để tắt'
                    : 'Bật tự động chế độ đêm theo giờ (21:00–06:00)'
                }
                aria-label="Tự động chế độ đêm theo giờ"
                className={`hidden sm:inline-flex items-center justify-center w-9 h-9 rounded-full border transition-colors cursor-pointer shrink-0 ${
                  autoNightMode
                    ? 'bg-[var(--accent-soft)] border-[var(--accent)]/50 text-[var(--accent-text)]'
                    : 'bg-[var(--card)] border-[var(--line)] hover:border-[var(--line-2)] text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
              >
                <Clock className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setAutoNightMode(false);
                  setIsDark((d) => !d);
                }}
                title={
                  isDark
                    ? 'Chuyển sang Giao diện Giấy Kem (Sáng)'
                    : 'Chuyển sang Giao diện Rừng Đêm (Tối)'
                }
                aria-label={isDark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
                className="inline-flex items-center justify-center w-10 h-10 rounded-full bg-[var(--card)] border border-[var(--line)] hover:border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] transition-colors cursor-pointer shrink-0"
              >
                {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </header>

        <main className="flex-1">
        <div className={view === 'library' ? '[contain:style]' : 'hidden'}>
          <LibraryView
            isActive={view === 'library'}
            progressRevision={progressSyncRevision}
            isAdmin={canEdit}
            canTranslate={canTranslate}
            canConfigApi={canConfigApi}
            onOpenAdminLogin={() => setIsAdminLoginOpen(true)}
            novels={novels}
            catalogNovels={catalogFallbackNovels}
            isLibraryLoading={isCloudLibraryLoading}
            isChaptersLoading={isChaptersHydrating}
            loadingTocNovelId={loadingTocNovelId}
            onEnsureNovelToc={ensureNovelTocLoaded}
            externalOpenNovelId={externalOpenNovelId}
            onClearExternalOpenNovel={() => setExternalOpenNovelId(null)}
            onNovelDetailChange={(n) => setActiveDetailNovel(n)}
            activeNovelId={activeNovelId}
            activeChapterId={activeChapterId}
            glossaryCount={glossary.length}
            aiSummary={`${primaryProviderLabel} · ${aiConfig.primarySlot.model || 'Chưa chọn model'}`}
            cloudStatusText={cloudStatusText}
            onNavigateView={(targetView) => navigateToView(targetView)}
            onSelectChapter={(nId, cId, target) => handleSelectChapter(nId, cId, target)}
            onOpenBatchNovel={canTranslate ? handleOpenBatchForNovel : undefined}
            onOpenNewModal={(targetNovelId, opts) => {
              if (!canEdit) {
                if (!isAdmin) setIsAdminLoginOpen(true);
                return;
              }
              setModalDefaultNovelId(targetNovelId);
              setModalDefaultTab(opts?.tab);
              setModalDefaultChapterNumber(opts?.chapterNumber);
              setIsNewModalOpen(true);
            }}
            onOpenRawSource={
              isSupabaseConfigured
                ? () => {
                    if (!canEdit) {
                      if (!isAdmin) setIsAdminLoginOpen(true);
                      return;
                    }
                    setIsRawSourceOpen(true);
                  }
                : undefined
            }
            rawUpdateMap={rawUpdateMap}
            checkingRawUpdates={checkingRawUpdates}
            pullingRawNovelId={pullingRawNovelId}
            rawPullFeedback={rawPullFeedback}
            onDismissRawPullFeedback={() => setRawPullFeedback(null)}
            onCheckRawUpdates={
              isSupabaseConfigured ? () => void handleCheckRawUpdates(true) : undefined
            }
            onPullNewRawChapters={
              isSupabaseConfigured ? (nId) => void handlePullNewRawChapters(nId, false) : undefined
            }
            onPullAndQueueRawChapters={
              isSupabaseConfigured ? (nId) => void handlePullNewRawChapters(nId, true) : undefined
            }
            onOpenBackup={() => {
              if (!canEdit) {
                if (!isAdmin) setIsAdminLoginOpen(true);
                return;
              }
              setIsBackupOpen(true);
            }}
            onOpenCloudSync={() => {
              if (!canEdit) {
                if (!isAdmin) setIsAdminLoginOpen(true);
                return;
              }
              setIsCloudOpen(true);
            }}
            onExportNovel={(nId) => {
              if (!canEdit) {
                if (!isAdmin) setIsAdminLoginOpen(true);
                return;
              }
              setExportTarget({ novelId: nId });
            }}
            onSyncNovel={(nId) => {
              if (!canEdit) {
                if (!isAdmin) setIsAdminLoginOpen(true);
                return;
              }
              setSyncTargetNovelId(nId);
            }}
            onManageMedia={(nId) => {
              if (!canEdit) {
                if (!isAdmin) setIsAdminLoginOpen(true);
                return;
              }
              setMediaTargetNovelId(nId);
            }}
            onDeleteNovel={handleDeleteNovel}
            onDeleteChapter={handleDeleteChapter}
            onDeleteChapters={handleDeleteChapters}
            onResplitNovel={handleResplitNovel}
            aiConfig={aiConfig}
            glossary={glossary}
            onKeyAttempts={handleKeyAttempts}
            onUpdateNovelTitle={handleUpdateNovelTitle}
            onUpdateChapterTitles={handleUpdateChapterTitles}
          />
        </div>

        {view === 'reader' && (
          <AppErrorBoundary scopeLabel="trang đọc truyện" onGoHome={() => setView('library')}>
            <ReaderView
            key={`reader-${workspaceRevision}`}
            isAdmin={canEdit}
            canTranslate={canTranslate}
            novels={novels}
            activeNovelId={activeNovelId}
            activeChapterId={activeChapterId}
            isDark={isDark}
            onToggleDark={() => {
              setAutoNightMode(false);
              setIsDark((d) => !d);
            }}
            autoNightMode={autoNightMode}
            onToggleAutoNightMode={() => setAutoNightMode((v) => !v)}
            onSelectChapter={(nId, cId) => handleSelectChapter(nId, cId)}
            onUpdateChapterTranslation={(nId, cId, text, nextTitle) =>
              handleUpdateChapterText(nId, cId, 'translated', text, nextTitle)
            }
            onUpdateNovelTitle={handleUpdateNovelTitle}
            onBatchUpdateChapters={handleBatchUpdateChapters}
            onOpenAuditor={() => navigateToView('auditor')}
            onExportNovel={(nId, cId) => {
              if (!canEdit) {
                if (!isAdmin) setIsAdminLoginOpen(true);
                return;
              }
              setExportTarget({ novelId: nId, chapterId: cId });
            }}
            aiConfig={aiConfig}
            glossary={glossary}
            onAddGlossaryEntry={handleAddGlossaryEntry}
            onKeyAttempts={handleKeyAttempts}
            onSyncProgress={handleSyncReadingProgress}
            externalProgressRevision={progressSyncRevision}
            onDeleteChapter={canEdit ? handleDeleteChapter : undefined}
            loadingChapterKey={loadingChapterKey}
            onEnsureChapterContent={ensureChapterContentLoaded}
            onEnsureFullNovelLoaded={ensureFullNovelLoaded}
            isHydratingNovel={hydratingNovelId === activeNovelId}
            hydratingNovelProgress={
              hydratingNovelId === activeNovelId ? hydratingNovelProgress : null
            }
            />
          </AppErrorBoundary>
        )}

        {(view === 'stats' || visitedStats) && (
          <div className={view === 'stats' ? '[contain:style]' : 'hidden'}>
          <AppErrorBoundary scopeLabel="trang thống kê và quản lý" onGoHome={() => setView('library')}>
            <React.Suspense fallback={<LazyViewFallback />}>
              <StatsView
                isActive={view === 'stats'}
                novels={novels}
                glossaryCount={glossary.length}
                isAdmin={canEdit}
                canTranslate={canTranslate}
                canConfigApi={canConfigApi}
                canManageUsers={canManageUsers}
                isSupabaseConfigured={isSupabaseConfigured}
                cloudStatusText={cloudStatusText}
                aiSummary={`${primaryProviderLabel} · ${aiConfig.primarySlot.model || 'Chưa chọn model'}`}
                rawUpdateMap={rawUpdateMap}
                onNavigateView={(targetView) => navigateToView(targetView)}
                onSelectNovelToRead={(nId) => {
                  const n = novels.find((x) => x.id === nId);
                  const cid = n?.chapters[0]?.id || '';
                  if (!cid) {
                    void ensureNovelTocLoaded(nId);
                  }
                  handleSelectChapter(nId, cid, 'reader');
                }}
                onOpenBatchNovel={canTranslate ? handleOpenBatchForNovel : undefined}
                onOpenAddChapter={
                  canEdit
                    ? (nId) => {
                        setModalDefaultNovelId(nId);
                        setModalDefaultTab('bulk');
                        setIsNewModalOpen(true);
                      }
                    : undefined
                }
                onOpenNewNovel={
                  canEdit
                    ? () => {
                        setModalDefaultNovelId(undefined);
                        setModalDefaultTab(undefined);
                        setIsNewModalOpen(true);
                      }
                    : undefined
                }
                onOpenCloudSync={canEdit ? () => setIsCloudOpen(true) : undefined}
                onOpenBackup={canEdit ? () => setIsBackupOpen(true) : undefined}
                onOpenRawSource={
                  canEdit && isSupabaseConfigured ? () => setIsRawSourceOpen(true) : undefined
                }
                onCheckRawUpdates={
                  isSupabaseConfigured ? () => void handleCheckRawUpdates(true) : undefined
                }
                checkingRawUpdates={checkingRawUpdates}
                onOpenChapter={(nId, cId, target) => handleSelectChapter(nId, cId, target)}
                onRestoreTrashedChapter={(nId, chapter) => {
                  setNovels((prev) =>
                    prev.map((n) => {
                      if (n.id !== nId) return n;
                      if (n.chapters.some((c) => c.id === chapter.id)) return n;
                      const next = [...n.chapters, chapter].sort((a, b) => a.number - b.number);
                      return {
                        ...n,
                        chapters: next,
                        updatedAt: Date.now(),
                        syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
                      };
                    })
                  );
                }}
              />
            </React.Suspense>
          </AppErrorBoundary>
          </div>
        )}

        {canTranslate && (view === 'batch' || visitedAdminTabs.has('batch')) && (
          <div className={view === 'batch' ? '[contain:style]' : 'hidden'}>
            <AppErrorBoundary scopeLabel="Xưởng dịch hàng loạt" onGoHome={() => setView('library')}>
              <React.Suspense fallback={<LazyViewFallback />}>
                <BatchTranslateView
              key={`batch-${workspaceRevision}`}
              isActive={view === 'batch'}
              novels={novels}
              activeNovelId={activeNovelId}
              aiConfig={aiConfig}
              glossary={glossary}
              onChangeAIConfig={setAiConfig}
              onUpdateChapterTranslation={(nId, cId, text, nextTitle) =>
                handleUpdateChapterText(nId, cId, 'translated', text, nextTitle)
              }
              onUpdateNovelTitle={handleUpdateNovelTitle}
              onAppendBulkChapters={handleAppendBulkChapters}
              onOpenChapter={(nId, cId, target) => handleSelectChapter(nId, cId, target)}
              onOpenGlossary={() => navigateToView('glossary')}
              onAddGlossaryEntry={handleAddGlossaryEntry}
              onExportNovel={(nId) => setExportTarget({ novelId: nId })}
              onSyncNovel={(nId) => setSyncTargetNovelId(nId)}
              onAutoSyncNovel={isSupabaseConfigured ? handleAutoSyncNovel : undefined}
              onKeyAttempts={handleKeyAttempts}
              pendingBatchQueue={pendingBatchQueue}
              onConsumePendingBatchQueue={() => setPendingBatchQueue(null)}
              focusNovelRequest={focusBatchNovel}
              onConsumeFocusNovelRequest={() => setFocusBatchNovel(null)}
              hydratingNovelId={hydratingNovelId}
              hydratingNovelProgress={hydratingNovelProgress}
              onEnsureFullNovelLoaded={ensureFullNovelLoaded}
                />
              </React.Suspense>
            </AppErrorBoundary>
          </div>
        )}

        {canTranslate && (view === 'auditor' || visitedAdminTabs.has('auditor')) && (
          <div className={view === 'auditor' ? '[contain:style]' : 'hidden'}>
            <AppErrorBoundary scopeLabel="Phòng rà soát Hán tự" onGoHome={() => setView('library')}>
              <React.Suspense fallback={<LazyViewFallback />}>
                <HanziAuditorView
              novels={novels}
              activeNovelId={activeNovelId}
              activeChapterId={activeChapterId}
              onSelectChapter={(nId, cId) => handleSelectChapter(nId, cId)}
              onUpdateChapterText={handleUpdateChapterText}
              onBatchUpdateChapters={handleBatchUpdateChapters}
              glossary={glossary}
              onAddGlossaryEntry={(h, v) => handleAddGlossaryEntry(h, v, 'Khác', activeNovelId || undefined)}
              aiConfig={aiConfig}
              onKeyAttempts={handleKeyAttempts}
              onSyncNovel={(nId) => setSyncTargetNovelId(nId)}
              isActive={view === 'auditor'}
              hydratingNovelId={hydratingNovelId}
              hydratingNovelProgress={hydratingNovelProgress}
              onEnsureFullNovelLoaded={ensureFullNovelLoaded}
                />
              </React.Suspense>
            </AppErrorBoundary>
          </div>
        )}

        {canOpenGlossaryTab && (view === 'glossary' || visitedAdminTabs.has('glossary')) && (
          <div className={view === 'glossary' ? '[contain:style]' : 'hidden'}>
            <AppErrorBoundary scopeLabel="Từ điển thuật ngữ" onGoHome={() => setView('library')}>
              <React.Suspense fallback={<LazyViewFallback />}>
                <GlossaryView
            isActive={view === 'glossary'}
            glossary={glossary}
            novels={novels}
            activeNovelId={activeNovelId}
            aiConfig={aiConfig}
            onKeyAttempts={handleKeyAttempts}
            onAddEntry={handleAddGlossaryEntry}
            onEnsureFullNovelLoaded={ensureFullNovelLoaded}
            onUpdateEntry={(id, hanzi, vietnamese, category, novelId, mode, extra) => {
              const prevEntry = glossaryRef.current.find((g) => g.id === id);
              if (!prevEntry) return;
              const wasApproved = (prevEntry.status || 'approved') === 'approved';
              const nextStatus = extra?.status ?? prevEntry.status ?? 'approved';
              const next: GlossaryEntry = {
                ...prevEntry,
                id,
                hanzi,
                vietnamese,
                category,
                novelId: novelId || undefined,
                mode: mode && mode !== 'exact' ? mode : undefined,
                status: nextStatus !== 'approved' ? nextStatus : undefined,
                ...(extra?.gender !== undefined ? { gender: extra.gender || undefined } : {}),
                ...(extra?.aliases !== undefined ? { aliases: extra.aliases } : {}),
                ...(extra?.note !== undefined ? { note: extra.note.trim() || undefined } : {}),
                ...(extra?.source ? { source: extra.source } : {}),
                ...(typeof extra?.confidence === 'number' ? { confidence: extra.confidence } : {}),
                ...(typeof extra?.occurrences === 'number' ? { occurrences: extra.occurrences } : {}),
                ...(typeof extra?.chapterCount === 'number' ? { chapterCount: extra.chapterCount } : {}),
                ...(extra?.sampleContext !== undefined ? { sampleContext: extra.sampleContext } : {}),
                updatedAt: Date.now(),
              };
              if (!next.novelId) delete next.novelId;
              if (!next.mode) delete next.mode;
              if (!next.status) delete next.status;
              if (prevEntry.hanzi.trim() !== hanzi.trim() || (prevEntry.novelId || '') !== (novelId || '')) {
                removeGlossaryEntryMeta(id, prevEntry.novelId, prevEntry.hanzi);
              }
              saveGlossaryEntryMeta(next);
              setGlossary((prev) => prev.map((g) => (g.id === id ? next : g)));
              if (isSupabaseConfigured) {
                if (nextStatus === 'approved') {
                  void enqueueOutboxOp(
                    'sync_glossary',
                    { entry: next },
                    { autoFlush: autoCloudSync }
                  );
                } else if (wasApproved) {
                  void enqueueOutboxOp(
                    'delete_glossary',
                    { entryId: id },
                    { autoFlush: autoCloudSync }
                  );
                }
              }
            }}
            onUpdateEntryStatus={(id, status) => {
              const prevEntry = glossaryRef.current.find((g) => g.id === id);
              if (!prevEntry) return;
              const wasApproved = (prevEntry.status || 'approved') === 'approved';
              const next: GlossaryEntry = {
                ...prevEntry,
                status: status !== 'approved' ? status : undefined,
                updatedAt: Date.now(),
              };
              if (!next.status) delete next.status;
              saveGlossaryEntryMeta(next);
              setGlossary((prev) => prev.map((g) => (g.id === id ? next : g)));
              if (isSupabaseConfigured) {
                if (status === 'approved') {
                  void enqueueOutboxOp(
                    'sync_glossary',
                    { entry: next },
                    { autoFlush: autoCloudSync }
                  );
                } else if (wasApproved) {
                  void enqueueOutboxOp(
                    'delete_glossary',
                    { entryId: id },
                    { autoFlush: autoCloudSync }
                  );
                }
              }
            }}
            onBatchUpdateEntryStatus={(ids, status) => {
              if (ids.length === 0) return;
              const idSet = new Set(ids);
              const now = Date.now();
              const touched: GlossaryEntry[] = [];
              const deleteIds: string[] = [];
              for (const g of glossaryRef.current) {
                if (!idSet.has(g.id)) continue;
                const wasApproved = (g.status || 'approved') === 'approved';
                const next: GlossaryEntry = {
                  ...g,
                  status: status !== 'approved' ? status : undefined,
                  updatedAt: now,
                };
                if (!next.status) delete next.status;
                touched.push(next);
                if (status !== 'approved' && wasApproved) {
                  deleteIds.push(g.id);
                }
              }
              if (touched.length === 0) return;
              saveGlossaryBatchMeta(touched);
              const touchedMap = new Map(touched.map((g) => [g.id, g]));
              setGlossary((prev) => prev.map((g) => touchedMap.get(g.id) || g));
              if (isSupabaseConfigured) {
                if (status === 'approved') {
                  void enqueueGlossaryBatchOp(touched, { autoFlush: autoCloudSync });
                } else {
                  deleteIds.forEach((entryId) => {
                    void enqueueOutboxOp(
                      'delete_glossary',
                      { entryId },
                      { autoFlush: autoCloudSync }
                    );
                  });
                }
              }
            }}
            onBatchUpdateChapters={handleBatchUpdateChapters}
            onDeleteEntry={(id) => {
              const target = glossaryRef.current.find((g) => g.id === id);
              removeGlossaryEntryMeta(id, target?.novelId, target?.hanzi);
              setGlossary((prev) => prev.filter((g) => g.id !== id));
              if (isSupabaseConfigured && (!target || (target.status || 'approved') === 'approved')) {
                void enqueueOutboxOp(
                  'delete_glossary',
                  { entryId: id },
                  { autoFlush: autoCloudSync }
                );
              }
            }}
            onBulkImport={(entries) => {
              const now = Date.now();
              const map = new Map(
                glossaryRef.current.map((g) => [`${g.novelId || ''}::${g.hanzi.trim()}`, g])
              );
              const touchedEntries: GlossaryEntry[] = [];
              entries.forEach((e, idx) => {
                const cleanHanzi = e.hanzi.trim();
                const cleanViet = e.vietnamese.trim();
                if (!cleanHanzi || !cleanViet) return;
                const scope = e.novelId || '';
                const key = `${scope}::${cleanHanzi}`;
                const existing = map.get(key);
                if (existing) {
                  const nextStatus = e.status ?? existing.status ?? 'approved';
                  const updated: GlossaryEntry = {
                    ...existing,
                    vietnamese: cleanViet,
                    ...(e.category ? { category: e.category } : {}),
                    ...(e.mode ? { mode: e.mode === 'exact' ? undefined : e.mode } : {}),
                    status: nextStatus !== 'approved' ? nextStatus : undefined,
                    ...(e.gender !== undefined ? { gender: e.gender || undefined } : {}),
                    ...(e.aliases !== undefined ? { aliases: e.aliases } : {}),
                    ...(e.note !== undefined ? { note: e.note.trim() || undefined } : {}),
                    ...(e.source ? { source: e.source } : {}),
                    ...(typeof e.confidence === 'number' ? { confidence: e.confidence } : {}),
                    ...(typeof e.occurrences === 'number' ? { occurrences: e.occurrences } : {}),
                    ...(typeof e.chapterCount === 'number' ? { chapterCount: e.chapterCount } : {}),
                    ...(e.sampleContext !== undefined ? { sampleContext: e.sampleContext } : {}),
                    updatedAt: now,
                  };
                  if (!updated.mode) delete updated.mode;
                  if (!updated.status) delete updated.status;
                  map.set(key, updated);
                  touchedEntries.push(updated);
                } else {
                  const nextStatus = e.status || 'approved';
                  const created: GlossaryEntry = {
                    id: `gb-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
                    hanzi: cleanHanzi,
                    vietnamese: cleanViet,
                    category: e.category || 'Khác',
                    ...(scope ? { novelId: scope } : {}),
                    ...(e.mode && e.mode !== 'exact' ? { mode: e.mode } : {}),
                    ...(nextStatus !== 'approved' ? { status: nextStatus } : {}),
                    ...(e.gender ? { gender: e.gender } : {}),
                    ...(e.aliases && e.aliases.length > 0 ? { aliases: e.aliases } : {}),
                    ...(e.note?.trim() ? { note: e.note.trim() } : {}),
                    ...(e.source ? { source: e.source } : {}),
                    ...(typeof e.confidence === 'number' ? { confidence: e.confidence } : {}),
                    ...(typeof e.occurrences === 'number' ? { occurrences: e.occurrences } : {}),
                    ...(typeof e.chapterCount === 'number' ? { chapterCount: e.chapterCount } : {}),
                    ...(e.sampleContext ? { sampleContext: e.sampleContext } : {}),
                    updatedAt: now,
                  };
                  map.set(key, created);
                  touchedEntries.push(created);
                }
              });
              if (touchedEntries.length === 0) return;
              saveGlossaryBatchMeta(touchedEntries);
              setGlossary(Array.from(map.values()));
              if (isSupabaseConfigured) {
                const approvedOnly = touchedEntries.filter(
                  (g) => (g.status || 'approved') === 'approved'
                );
                if (approvedOnly.length > 0) {
                  void enqueueGlossaryBatchOp(approvedOnly, { autoFlush: autoCloudSync });
                }
              }
            }}
            onBulkRenameInNovel={(targetNovelId, oldTerm, newTerm, options) => {
              const cleanOld = oldTerm;
              const cleanNew = newTerm;
              if (!cleanOld) return { replacedCount: 0, affectedChapters: 0 };
              const escaped = cleanOld.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const regex = new RegExp(escaped, options.caseSensitive ? 'g' : 'gi');
              const targetNovel = novels.find((n) => n.id === targetNovelId);
              if (!targetNovel) return { replacedCount: 0, affectedChapters: 0 };

              let replacedCount = 0;
              let affectedChapters = 0;
              const updatedByChapter = new Map<string, string>();
              for (const ch of targetNovel.chapters) {
                if (!ch.translatedText) continue;
                let chHits = 0;
                const updated = ch.translatedText.replace(regex, () => {
                  chHits++;
                  return cleanNew;
                });
                if (chHits > 0) {
                  replacedCount += chHits;
                  affectedChapters++;
                  updatedByChapter.set(ch.id, updated);
                }
              }

              if (affectedChapters > 0) {
                const now = Date.now();
                setNovels((prev) =>
                  prev.map((n) => {
                    if (n.id !== targetNovelId) return n;
                    return {
                      ...n,
                      chapters: n.chapters.map((ch) => {
                        const nextText = updatedByChapter.get(ch.id);
                        return nextText !== undefined
                          ? { ...ch, translatedText: nextText, updatedAt: now }
                          : ch;
                      }),
                      syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
                      updatedAt: now,
                    };
                  })
                );
                if (isSupabaseConfigured && targetNovel.syncStatus !== 'local_only') {
                  const items = targetNovel.chapters
                    .filter((ch) => updatedByChapter.has(ch.id))
                    .map((ch) => ({
                      novelId: targetNovel.id,
                      novelTitle: targetNovel.title,
                      novelSlug: targetNovel.novelSlug,
                      chapterId: ch.id,
                      number: ch.number,
                      title: ch.title,
                      field: 'translated' as const,
                      text: updatedByChapter.get(ch.id)!,
                      rawChapterId: ch.rawChapterId,
                      sourceUrl: ch.sourceUrl,
                      updatedAt: now,
                      baseUpdatedAt: ch.updatedAt,
                    }));
                  if (items.length > 0) {
                    void enqueueOutboxChapters(items, { autoFlush: autoCloudSync });
                  }
                }
              }

              if (options.updateGlossary) {
                const touched: GlossaryEntry[] = [];
                setGlossary((prev) =>
                  prev.map((g) => {
                    const inScope = !g.novelId || g.novelId === targetNovelId;
                    const matches = options.caseSensitive
                      ? g.vietnamese === cleanOld
                      : g.vietnamese.toLowerCase() === cleanOld.toLowerCase();
                    if (inScope && matches) {
                      const updated = { ...g, vietnamese: cleanNew };
                      touched.push(updated);
                      return updated;
                    }
                    return g;
                  })
                );
                if (isSupabaseConfigured && touched.length > 0) {
                  void enqueueGlossaryBatchOp(touched, { autoFlush: autoCloudSync });
                }
              }

              return { replacedCount, affectedChapters };
            }}
            onMergeDuplicates={(keepEntries, removeIds) => {
              if (removeIds.length === 0) return;
              const removeSet = new Set(removeIds);
              setGlossary((prev) => prev.filter((g) => !removeSet.has(g.id)));
              if (isSupabaseConfigured) {
                if (keepEntries.length > 0) {
                  void enqueueGlossaryBatchOp(keepEntries, { autoFlush: autoCloudSync });
                }
                removeIds.forEach((entryId) => {
                  void enqueueOutboxOp(
                    'delete_glossary',
                    { entryId },
                    { autoFlush: autoCloudSync }
                  );
                });
              }
            }}
                />
              </React.Suspense>
            </AppErrorBoundary>
          </div>
        )}

        {canOpenSettingsTab && (view === 'settings' || visitedAdminTabs.has('settings')) && (
          <div className={view === 'settings' ? '[contain:style]' : 'hidden'}>
            <AppErrorBoundary scopeLabel="Cấu hình AI" onGoHome={() => setView('library')}>
              <React.Suspense fallback={<LazyViewFallback />}>
                <AISettingsView
              isActive={view === 'settings'}
              aiConfig={aiConfig}
              onChangeConfig={setAiConfig}
              onKeyAttempts={handleKeyAttempts}
              dbVaultInfo={dbVaultInfo}
              dbVaultError={dbVaultError}
              dbVaultLoading={dbVaultLoading}
              onRefreshDbVault={refreshDbKeyVault}
              canConfigApi={canConfigApi}
                />
              </React.Suspense>
            </AppErrorBoundary>
          </div>
        )}

        {!isAdmin && view !== 'library' && view !== 'reader' && view !== 'stats' && (
          <div className="mx-auto max-w-xl px-6 py-20 text-center space-y-5">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--accent-text)]">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-2">
              <h2 className="font-display text-3xl font-semibold text-[var(--ink)] text-balance">
                Khu vực dành riêng cho Quản trị viên
              </h2>
              <p className="text-sm text-[var(--muted)]">
                Khi chưa đăng nhập Admin, bạn chỉ có thể truy cập Tàng Kinh Các để chọn truyện và trang Đọc Truyện.
              </p>
            </div>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setView('library')}
                className="px-4 py-2 text-xs font-semibold rounded-lg border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] hover:bg-[var(--card-2)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] transition-colors cursor-pointer"
              >
                Về Tàng Kinh Các
              </button>
              <button
                type="button"
                onClick={() => setIsAdminLoginOpen(true)}
                className="px-4 py-2 text-xs font-semibold rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--page)] transition-colors cursor-pointer"
              >
                Đăng nhập Admin
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Compact Tendly Editorial Footer */}
      <footer className="border-t border-[var(--line)] bg-[var(--card)]/70 mt-8">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <button
              type="button"
              onClick={() => setView('library')}
              className="inline-flex items-center gap-2 font-display text-lg font-semibold text-[var(--ink)] cursor-pointer shrink-0"
            >
              <BrandMark className="w-5 h-5 shrink-0" />
              <span>Vân Mặc Các</span>
            </button>
            <span className="text-xs text-[var(--muted)] tabular-nums">
              {isCloudLibraryLoading && novels.length === 0
                ? 'Đang tải thư viện & metadata chương…'
                : isAdmin
                ? `${libraryMetrics.novelCount} tác phẩm · ${totalChaptersCount} chương · ${libraryMetrics.totalTranslated} đã dịch · ${primaryProviderLabel}`
                : `${libraryMetrics.novelCount} tác phẩm · ${totalChaptersCount} chương`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[var(--muted)]">
            <button type="button" onClick={() => navigateToView('library')} className="hover:text-[var(--accent-text)] cursor-pointer whitespace-nowrap">
              Tàng Kinh Các
            </button>
            <button type="button" onClick={() => navigateToView('reader')} className="hover:text-[var(--accent-text)] cursor-pointer whitespace-nowrap">
              Đọc Truyện
            </button>
            {isAdmin ? (
              <>
                <button type="button" onClick={() => navigateToView('batch')} className="hover:text-[var(--accent-text)] cursor-pointer whitespace-nowrap">
                  Dịch Hàng Loạt
                </button>
                <button type="button" onClick={() => navigateToView('auditor')} className="hover:text-[var(--accent-text)] cursor-pointer whitespace-nowrap">
                  Rà Soát Hán Tự
                </button>
                <button type="button" onClick={() => navigateToView('glossary')} className="hover:text-[var(--accent-text)] cursor-pointer whitespace-nowrap">
                  Từ Điển ({glossary.length})
                </button>
                <button type="button" onClick={() => navigateToView('settings')} className="hover:text-[var(--accent-text)] cursor-pointer whitespace-nowrap">
                  Cấu Hình AI
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setIsAdminLoginOpen(true)} className="hover:text-[var(--accent-text)] cursor-pointer whitespace-nowrap">
                Đăng nhập Admin
              </button>
            )}
          </div>
        </div>
      </footer>
      </div>

      {isAdmin && (
        <React.Suspense fallback={null}>
          {isNewModalOpen && (
            <NewStoryModal
            isOpen={isNewModalOpen}
            novels={novels}
            defaultNovelId={modalDefaultNovelId}
            defaultTab={modalDefaultTab}
            defaultChapterNumber={modalDefaultChapterNumber}
            onClose={() => {
              setIsNewModalOpen(false);
              setModalDefaultTab(undefined);
              setModalDefaultChapterNumber(undefined);
            }}
            onImportChapters={handleImportChapters}
            />
          )}

          {deletedChapterUndo && (
            <div className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[60] flex flex-wrap items-center gap-3 px-4 py-2.5 rounded-xl border border-[#2C5E4F]/40 bg-[#141715] text-[#EAE6DF] shadow-xl text-xs">
              <span>
                {deletedChapterUndo.mode === 'translated'
                  ? 'Đã xóa bản dịch của '
                  : deletedChapterUndo.mode === 'raw'
                  ? 'Đã xóa bản Raw của '
                  : 'Đã xóa '}
                <strong>
                  {deletedChapterUndo.entries.length === 1
                    ? deletedChapterUndo.entries[0].chapter.title
                    : `${deletedChapterUndo.entries.length} chương`}
                </strong>{' '}
                ({deletedChapterUndo.novelTitle})
              </span>
              <button
                type="button"
                onClick={() => {
                  const snap = deletedChapterUndo;
                  if (undoDeleteTimerRef.current !== null) {
                    window.clearTimeout(undoDeleteTimerRef.current);
                    undoDeleteTimerRef.current = null;
                  }
                  pendingDeleteUndoRef.current = null;
                  savePendingDeleteUndoMeta(null);
                  setNovels((prev) =>
                    prev.map((n) => {
                      if (n.id !== snap.novelId) return n;
                      if (snap.mode === 'chapter') {
                        const existingIds = new Set(n.chapters.map((c) => c.id));
                        const nextChapters = [...n.chapters];
                        const sortedEntries = [...snap.entries].sort((a, b) => a.index - b.index);
                        for (const entry of sortedEntries) {
                          if (existingIds.has(entry.chapter.id)) continue;
                          const insertAt = Math.min(Math.max(0, entry.index), nextChapters.length);
                          nextChapters.splice(insertAt, 0, entry.chapter);
                          existingIds.add(entry.chapter.id);
                        }
                        nextChapters.sort((a, b) => a.number - b.number);
                        return {
                          ...n,
                          updatedAt: Date.now(),
                          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
                          chapters: nextChapters,
                        };
                      }
                      const snapMap = new Map(snap.entries.map((e) => [e.chapter.id, e.chapter]));
                      const nextChapters = n.chapters.map((c) => {
                        const orig = snapMap.get(c.id);
                        if (!orig) return c;
                        return snap.mode === 'translated'
                          ? { ...c, translatedText: orig.translatedText, updatedAt: Date.now() }
                          : { ...c, rawText: orig.rawText, updatedAt: Date.now() };
                      });
                      return {
                        ...n,
                        updatedAt: Date.now(),
                        syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
                        chapters: nextChapters,
                      };
                    })
                  );
                  setDeletedChapterUndo(null);
                }}
                className="px-3 py-1 rounded-md bg-[#2C5E4F] hover:bg-[#3A7563] text-[#FBF9F5] font-semibold cursor-pointer"
              >
                Hoàn tác
              </button>
              <button
                type="button"
                onClick={() => {
                  if (undoDeleteTimerRef.current !== null) {
                    window.clearTimeout(undoDeleteTimerRef.current);
                    undoDeleteTimerRef.current = null;
                  }
                  const toCommit = pendingDeleteUndoRef.current;
                  pendingDeleteUndoRef.current = null;
                  savePendingDeleteUndoMeta(null);
                  setDeletedChapterUndo(null);
                  commitPendingChapterDelete(toCommit);
                }}
                aria-label="Đóng và xác nhận xóa"
                className="text-[#9D978E] hover:text-white cursor-pointer px-1"
              >
                ×
              </button>
            </div>
          )}

          {isRawSourceOpen && (
            <ChapterRawSourceModal
              isOpen={isRawSourceOpen}
              novels={novels}
              onClose={() => setIsRawSourceOpen(false)}
              onImportFromRaw={handleImportFromChapterRaw}
            />
          )}

          {Boolean(exportTarget) && (
            <ExportModal
              isOpen={Boolean(exportTarget)}
              novel={exportTarget ? novels.find((n) => n.id === exportTarget.novelId) || null : null}
              activeChapterId={exportTarget?.chapterId}
              onClose={() => setExportTarget(null)}
            />
          )}

          {isBackupOpen && (
            <WorkspaceBackupModal
              isOpen={isBackupOpen}
            onClose={() => setIsBackupOpen(false)}
            novels={novels}
            glossary={glossary}
            aiConfig={aiConfig}
            isDark={isDark}
            onRestoreWorkspace={(nextState) => {
              setNovels(nextState.novels);
              const hydrated = hydrateGlossaryEntries(nextState.glossary);
              saveGlossaryBatchMeta(hydrated);
              const localInbox = loadLocalInboxEntries();
              const existingKeys = new Set(
                hydrated.map((g) => `${g.novelId || ''}::${g.hanzi.trim()}`)
              );
              const missingInbox = localInbox.filter(
                (g) => !existingKeys.has(`${g.novelId || ''}::${g.hanzi.trim()}`)
              );
              setGlossary([...missingInbox, ...hydrated]);
              setAiConfig(mergeSavedAIConfig(nextState.aiConfig));
              setIsDark(nextState.isDark);
              const stillActiveNovel = nextState.novels.find((n) => n.id === activeNovelId) || nextState.novels[0];
              if (stillActiveNovel) {
                setActiveNovelId(stillActiveNovel.id);
                const stillActiveChapter =
                  stillActiveNovel.chapters.find((c) => c.id === activeChapterId) ||
                  stillActiveNovel.chapters[0];
                setActiveChapterId(stillActiveChapter?.id || '');
              } else {
                setActiveNovelId('');
                setActiveChapterId('');
              }
              setWorkspaceRevision((rev) => rev + 1);
            }}
            />
          )}

          {isCloudOpen && (
            <CloudSyncModal
              isOpen={isCloudOpen}
            onClose={() => setIsCloudOpen(false)}
            user={supabaseUser}
            autoSyncEnabled={autoCloudSync}
            onToggleAutoSync={setAutoCloudSync}
            novels={novels}
            activeNovelId={activeNovelId}
            glossary={glossary}
            isDark={isDark}
            onFlushDeltaOutbox={(opts) => runOutboxFlush({ forceAll: true, ...opts })}
            onApplyWorkspace={(nextState) => {
              setNovels(nextState.novels);
              const hydrated = hydrateGlossaryEntries(nextState.glossary);
              const localInbox = loadLocalInboxEntries();
              const cloudKeys = new Set(
                hydrated.map((g) => `${g.novelId || ''}::${g.hanzi.trim()}`)
              );
              const preservedInbox = localInbox.filter(
                (g) => !cloudKeys.has(`${g.novelId || ''}::${g.hanzi.trim()}`)
              );
              setGlossary([...preservedInbox, ...hydrated]);
              setIsDark(nextState.isDark);
              const stillActiveNovel = nextState.novels.find((n) => n.id === activeNovelId) || nextState.novels[0];
              if (stillActiveNovel) {
                setActiveNovelId(stillActiveNovel.id);
                const stillActiveChapter =
                  stillActiveNovel.chapters.find((c) => c.id === activeChapterId) ||
                  stillActiveNovel.chapters[0];
                setActiveChapterId(stillActiveChapter?.id || '');
              } else {
                setActiveNovelId('');
                setActiveChapterId('');
              }
              setWorkspaceRevision((rev) => rev + 1);
            }}
            />
          )}

          {Boolean(syncTargetNovelId) && (
            <NovelSyncConfirmModal
              isOpen={Boolean(syncTargetNovelId)}
            novel={
              syncTargetNovelId ? novels.find((n) => n.id === syncTargetNovelId) || null : null
            }
            supabaseUser={supabaseUser}
            onClose={() => setSyncTargetNovelId(null)}
            onOpenCloudSync={() => setIsCloudOpen(true)}
            onSynced={(localNovelId, result) => {
              setNovels((prev) =>
                deduplicateWorkspaceNovels(
                  prev.map((n) => {
                    if (n.id !== localNovelId) return n;
                    const synced = result.syncedNovel;
                    return {
                      ...n,
                      id: result.targetNovelId,
                      ...(synced?.coverImage !== undefined
                        ? { coverImage: synced.coverImage }
                        : {}),
                      ...(synced?.coverWidth !== undefined
                        ? { coverWidth: synced.coverWidth }
                        : {}),
                      ...(synced?.coverHeight !== undefined
                        ? { coverHeight: synced.coverHeight }
                        : {}),
                      ...(synced?.media !== undefined ? { media: synced.media } : {}),
                      syncStatus: 'synced' as const,
                      lastSyncedAt: result.syncedAt,
                      updatedAt: result.syncedAt,
                    };
                  })
                )
              );
              if (activeNovelId === localNovelId && result.targetNovelId !== localNovelId) {
                setActiveNovelId(result.targetNovelId);
              }
              if (Array.isArray(result.syncedChapterIds)) {
                void removeOutboxChaptersForIds(
                  localNovelId,
                  result.syncedChapterIds,
                  result.syncedAt
                );
              } else {
                void removeOutboxEntriesForNovel(localNovelId);
              }
            }}
            />
          )}

          {Boolean(mediaTargetNovelId) && (
            <NovelMediaModal
              isOpen={Boolean(mediaTargetNovelId)}
              novel={
                mediaTargetNovelId ? novels.find((n) => n.id === mediaTargetNovelId) || null : null
              }
              onClose={() => setMediaTargetNovelId(null)}
              onSaveMedia={handleUpdateNovelMedia}
            />
          )}
        </React.Suspense>
      )}

      <ReaderSyncCodeModal
        isOpen={isSyncCodeModalOpen}
        activeSyncCode={readerSyncCode}
        onClose={() => setIsSyncCodeModalOpen(false)}
        onLinkSyncCode={mergeAndSyncGuestCode}
        onSyncNow={() => {
          if (!readerSyncCode) return Promise.resolve({ mergedCount: 0 });
          return mergeAndSyncGuestCode(readerSyncCode, false);
        }}
        onUnlink={() => {
          saveSyncCode(null);
          setReaderSyncCode(null);
        }}
      />

      <AdminLoginModal
        isOpen={isAdminLoginOpen}
        onClose={() => setIsAdminLoginOpen(false)}
        onAuthenticated={(session) => {
          setAdminAuthToken(session.token);
          setAdminSession(session);
        }}
      />
      <OfflineIndicator />
    </div>
  );
}
