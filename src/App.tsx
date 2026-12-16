import React, { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { Lock, Moon, ShieldCheck, Sun } from 'lucide-react';
import { INITIAL_GLOSSARY, SAMPLE_NOVELS } from './data/sampleNovels';
import type {
  AIConfig,
  AIProviderType,
  AppView,
  GeminiKeyItem,
  GlossaryEntry,
  Novel,
  NovelMediaItem,
} from './types/xianxia';
import {
  DEFAULT_XINGCHI_MODELS,
  type KeyAttemptLog,
  setAdminAuthToken,
  setAdminUnauthorizedHandler,
} from './services/aiClient';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  deleteGlossaryEntryFromCloud,
  deleteNovelFromCloud,
  fetchPublishedPublicNovels,
  syncGlossaryEntriesToCloud,
} from './services/supabaseSync';
import { LibraryView } from './components/LibraryView';
import { ReaderView } from './components/ReaderView';
import { BatchTranslateView } from './components/BatchTranslateView';
import { HanziAuditorView } from './components/HanziAuditorView';
import { GlossaryView } from './components/GlossaryView';
import { AISettingsView } from './components/AISettingsView';
import { type ImportChaptersPayload, NewStoryModal } from './components/NewStoryModal';
import {
  ChapterRawSourceModal,
  type ImportRawChaptersPayload,
} from './components/ChapterRawSourceModal';
import { ExportModal } from './components/ExportModal';
import { WorkspaceBackupModal } from './components/WorkspaceBackupModal';
import { CloudSyncModal } from './components/CloudSyncModal';
import { NovelSyncConfirmModal } from './components/NovelSyncConfirmModal';
import { NovelMediaModal } from './components/NovelMediaModal';
import { AdminLoginModal, type AdminSession } from './components/AdminLoginModal';
import { BrandMark } from './components/BrandMark';
import { mergeWorkspaceNovels } from './utils/workspaceBackup';
import { splitTextIntoChapters } from './utils/chapterImporter';
import { maskKeyString, parseBulkApiKeys } from './utils/hanziScanner';
import {
  flushLatestNovelsNow,
  loadLegacyNovelsSync,
  loadNovelsFromIndexedDB,
  persistNovelsToLocalStore,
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
  },
};

function sanitizeProvider(raw: unknown): AIProviderType {
  return raw === 'xingchi' ? 'xingchi' : 'gemini';
}

function getDefaultModelForProvider(cfg: AIConfig, provider: AIProviderType): string {
  if (provider === 'gemini') return cfg.geminiModel || 'gemini-4-hydrogen';
  return cfg.xingchi.model || 'gpt-6.1-sol';
}

function mergeSavedAIConfig(saved: Partial<AIConfig> | null | undefined): AIConfig {
  if (!saved || typeof saved !== 'object') return DEFAULT_AI_CONFIG;
  const savedXingchiKeys = Array.isArray(saved.xingchi?.apiKeys) ? saved.xingchi.apiKeys : [];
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
        }))
      : [];

  const base: AIConfig = {
    ...DEFAULT_AI_CONFIG,
    ...saved,
    geminiKeys: Array.isArray(saved.geminiKeys) ? saved.geminiKeys : DEFAULT_AI_CONFIG.geminiKeys,
    xingchi: {
      ...DEFAULT_AI_CONFIG.xingchi,
      ...(saved.xingchi || {}),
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
    },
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

export default function App() {
  const [view, setView] = useState<AppView>('library');
  const [novels, setNovels] = useState<Novel[]>(() => loadLegacyNovelsSync(SAMPLE_NOVELS));
  const [novelsHydrated, setNovelsHydrated] = useState(false);
  const [glossary, setGlossary] = useState<GlossaryEntry[]>(() =>
    loadSaved(STORAGE_GLOSSARY_KEY, INITIAL_GLOSSARY)
  );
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
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [modalDefaultNovelId, setModalDefaultNovelId] = useState<string | undefined>(undefined);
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
        return { token: parsed.token, username: parsed.username };
      }
      return null;
    } catch {
      return null;
    }
  });
  const [isAdminLoginOpen, setIsAdminLoginOpen] = useState(false);

  const isAdmin = Boolean(adminSession?.token);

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

  useEffect(() => {
    setAdminUnauthorizedHandler(() => {
      setAdminAuthToken(null);
      setAdminSession(null);
      setIsAdminLoginOpen(true);
    });
    return () => {
      setAdminUnauthorizedHandler(null);
    };
  }, []);

  useEffect(() => {
    const initialToken = adminSession?.token;
    if (!initialToken) return;
    let active = true;
    fetch('/api/admin/status', {
      headers: {
        Authorization: `Bearer ${initialToken}`,
        'X-Admin-Token': initialToken,
      },
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { authenticated?: boolean } | null) => {
        if (!active || !data) return;
        if (data.authenticated === false) {
          setAdminSession((curr) => (curr?.token === initialToken ? null : curr));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  function STORAGE_AI_CONFIG_KEY_SAFE() {
    return STORAGE_AI_KEY;
  }

  useEffect(() => {
    let active = true;
    let authUnsub: (() => void) | null = null;

    if (isSupabaseConfigured && supabase) {
      void supabase.auth.getSession().then(({ data }) => {
        if (active) setSupabaseUser(data.session?.user ?? null);
      });
      const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
        if (active) setSupabaseUser(session?.user ?? null);
      });
      authUnsub = () => sub.subscription.unsubscribe();
    }

    // Hydrate IndexedDB local drafts FIRST so published DB novels never overwrite local_only / dirty drafts on F5
    void loadNovelsFromIndexedDB(SAMPLE_NOVELS).then(({ novels: storedNovels, source }) => {
      if (!active) return;
      if (source !== 'fallback') {
        setNovels(storedNovels);
        setActiveNovelId((curr) =>
          storedNovels.some((n) => n.id === curr) ? curr : storedNovels[0]?.id || ''
        );
        setActiveChapterId((curr) => {
          const owner = storedNovels.find((n) => n.chapters.some((c) => c.id === curr));
          return owner ? curr : storedNovels[0]?.chapters[0]?.id || '';
        });
      }
      setNovelsHydrated(true);

      if (isSupabaseConfigured && supabase) {
        void fetchPublishedPublicNovels()
          .then((publishedNovels) => {
            if (!active || publishedNovels.length === 0) return;
            setNovels((prev) => mergeWorkspaceNovels(prev, publishedNovels));
          })
          .catch(() => {});
      }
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
    try {
      localStorage.setItem(STORAGE_THEME_KEY, isDark ? 'dark' : 'light');
    } catch {
      // ignore
    }
  }, [isDark]);

  useEffect(() => {
    if (!novelsHydrated) return;
    void persistNovelsToLocalStore(novels);
  }, [novels, novelsHydrated]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_GLOSSARY_KEY, JSON.stringify(glossary));
    } catch {
      // ignore
    }
  }, [glossary]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_AI_KEY, JSON.stringify(aiConfig));
    } catch {
      // ignore
    }
  }, [aiConfig]);

  // Synchronize Gemini & XingchiAPI key queue statuses from backend key-rotation attempts
  const handleKeyAttempts = (attempts: KeyAttemptLog[]) => {
    if (!attempts || attempts.length === 0) return;

    const applyVaultAttempts = (
      vault: GeminiKeyItem[],
      providerAttempts: KeyAttemptLog[]
    ): GeminiKeyItem[] => {
      if (providerAttempts.length === 0) return vault;
      return vault.map((k, idx) => {
        const match = providerAttempts.find((a) => a.source === 'vault' && a.index === idx);
        if (!match) {
          const succeededOther = providerAttempts.some(
            (a) => a.source === 'vault' && a.status === 'success' && a.index !== idx
          );
          if (succeededOther && k.status === 'active') {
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
    };

    const geminiAttempts = attempts.filter((a) => !a.provider || a.provider === 'gemini');
    const xingchiAttempts = attempts.filter((a) => a.provider === 'xingchi');

    setAiConfig((prev) => {
      const nextGeminiKeys = applyVaultAttempts(prev.geminiKeys, geminiAttempts);
      const nextXingchiKeys = applyVaultAttempts(prev.xingchi.apiKeys || [], xingchiAttempts);
      const activeXingchiKey =
        nextXingchiKeys.find((k) => k.status === 'active')?.key ||
        nextXingchiKeys.find((k) => k.status === 'ready')?.key ||
        prev.xingchi.bearerToken;

      return {
        ...prev,
        geminiKeys: nextGeminiKeys,
        xingchi: {
          ...prev.xingchi,
          apiKeys: nextXingchiKeys,
          bearerToken: activeXingchiKey,
        },
      };
    });
  };

  const navigateToView = (targetView: AppView) => {
    if (!isAdmin && targetView !== 'library' && targetView !== 'reader') {
      setIsAdminLoginOpen(true);
      return;
    }
    setView(targetView);
  };

  const handleAdminLogout = () => {
    setAdminSession(null);
    setAdminAuthToken(null);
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
      if (targetView === 'auditor' && !isAdmin) {
        setIsAdminLoginOpen(true);
        return;
      }
      setView(targetView);
    }
  };

  const handleUpdateChapterText = (
    novelId: string,
    chapterId: string,
    target: 'translated' | 'raw',
    newText: string
  ) => {
    if (!isAdmin) return;
    const now = Date.now();

    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== novelId) return n;
        const nextNovel: Novel = {
          ...n,
          updatedAt: now,
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          chapters: n.chapters.map((c) => {
            if (c.id !== chapterId) return c;
            return target === 'translated'
              ? { ...c, translatedText: newText, updatedAt: now }
              : { ...c, rawText: newText, updatedAt: now };
          }),
        };
        return nextNovel;
      })
    );
  };

  const handleAddGlossaryEntry = (
    hanzi: string,
    vietnamese: string,
    category: GlossaryEntry['category'] = 'Khác',
    novelId?: string
  ) => {
    if (!isAdmin) return;
    const cleanHanzi = hanzi.trim();
    const cleanViet = vietnamese.trim();
    const scope = novelId || undefined;
    if (!cleanHanzi || !cleanViet) return;
    let syncedEntry: GlossaryEntry | null = null;
    setGlossary((prev) => {
      const existing = prev.find(
        (g) => (g.novelId || undefined) === scope && g.hanzi.trim() === cleanHanzi
      );
      if (existing) {
        syncedEntry = { ...existing, vietnamese: cleanViet, category };
        return prev.map((g) => (g.id === existing.id ? syncedEntry! : g));
      }
      syncedEntry = {
        id: `g-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        hanzi: cleanHanzi,
        vietnamese: cleanViet,
        category,
        ...(scope ? { novelId: scope } : {}),
      };
      return [syncedEntry, ...prev];
    });

    if (autoCloudSync && supabaseUser && syncedEntry) {
      void syncGlossaryEntriesToCloud(supabaseUser.id, [syncedEntry]).catch(() => {});
    }
  };

  const handleImportChapters = (payload: ImportChaptersPayload) => {
    if (!isAdmin) return;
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

        return {
          ...n,
          updatedAt: now,
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          chapters: nextChapters,
        };
      })
    );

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

    setActiveNovelId(payload.existingNovelId);
    setActiveChapterId(firstTargetChapterId);
    if (payload.openTarget !== 'library') {
      setView(payload.openTarget);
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
    if (!isAdmin) return;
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
  };

  const handleDeleteNovel = (novelId: string) => {
    if (!isAdmin) return;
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

    if (autoCloudSync && supabaseUser && deletedTarget && deletedTarget.syncStatus !== 'local_only') {
      void deleteNovelFromCloud(supabaseUser.id, novelId).catch(() => {});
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

  const handleDeleteChapter = (novelId: string, chapterId: string) => {
    if (!isAdmin) return;
    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== novelId) return n;
        const remainingChapters = n.chapters.filter((c) => c.id !== chapterId);
        if (activeNovelId === novelId && activeChapterId === chapterId) {
          setActiveChapterId(remainingChapters[0]?.id || '');
        }
        return {
          ...n,
          updatedAt: Date.now(),
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          chapters: remainingChapters,
        };
      })
    );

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
          if (entry.lastChapterId === chapterId) entry.lastChapterId = '';
          if (Array.isArray(entry.readChapterIds)) {
            entry.readChapterIds = entry.readChapterIds.filter((id) => id !== chapterId);
          }
          if (entry.scrollByChapter && chapterId in entry.scrollByChapter) {
            delete entry.scrollByChapter[chapterId];
          }
          if (Array.isArray(entry.bookmarks)) {
            entry.bookmarks = entry.bookmarks.filter((b) => b.chapterId !== chapterId);
          }
          localStorage.setItem('vanmaccac_reading_progress_v1', JSON.stringify(parsed));
        }
      }
    } catch {
      // ignore storage cleanup errors
    }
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
    }

    return { added: addedCount, total: expandedChapters.length };
  };

  const handleAppendBulkChapters = (
    novelId: string,
    newChapters: Array<{ number: number; title: string; rawText: string }>
  ) => {
    if (!isAdmin) return;
    setNovels((prev) =>
      prev.map((n) => {
        if (n.id !== novelId) return n;
        const now = Date.now();
        const appended = newChapters.map((ch, idx) => ({
          id: `ch-${now}-${idx}`,
          number: ch.number,
          title: ch.title,
          rawText: ch.rawText,
          translatedText: '',
          updatedAt: now,
        }));
        return {
          ...n,
          updatedAt: now,
          syncStatus: n.syncStatus === 'local_only' ? 'local_only' : 'dirty',
          chapters: [...n.chapters, ...appended],
        };
      })
    );
  };

  const allNavLinks: Array<{ id: AppView; label: string }> = [
    { id: 'library', label: 'Tàng Kinh Các' },
    { id: 'reader', label: 'Đọc Truyện' },
    { id: 'batch', label: 'Dịch Hàng Loạt' },
    { id: 'auditor', label: 'Rà Soát Hán Tự' },
    { id: 'settings', label: 'Cấu Hình AI' },
  ];

  const navLinks = isAdmin
    ? allNavLinks
    : allNavLinks.filter((item) => item.id === 'library' || item.id === 'reader');

  const totalChaptersCount = novels.reduce((acc, n) => acc + n.chapters.length, 0);
  const primaryProviderLabel =
    aiConfig.primarySlot.provider === 'gemini' ? 'Gemini' : 'XingchiAPI';
  const cloudStatusText = !isSupabaseConfigured
    ? 'Chưa cấu hình'
    : supabaseUser
    ? supabaseUser.email || 'Đã kết nối'
    : 'Chưa đăng nhập';

  return (
    <div className="min-h-screen flex flex-col bg-[#FBF9F5] dark:bg-[#0D0F0E] xianxia-mist-canvas text-[#1C1917] dark:text-[#EAE6DF] transition-colors">
      {/* Strict 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-40 border-b border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5]/95 dark:bg-[#0D0F0E]/95 backdrop-blur-md">
        <div className="mx-auto max-w-[1360px] px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => setView('library')}
            className="inline-flex items-center gap-2.5 font-display text-2xl font-semibold tracking-tight text-[#1C1917] dark:text-[#EAE6DF] whitespace-nowrap shrink-0 cursor-pointer"
          >
            <BrandMark className="w-8 h-8 shrink-0" />
            <span>Vân Mặc Các</span>
          </button>

          {/* Zone 2: Concise single-line text links */}
          <nav className="hidden md:flex items-center gap-7 text-[13.5px] font-medium">
            {navLinks.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateToView(item.id)}
                  className={`py-1.5 border-b-2 transition-colors duration-200 whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'border-[#2C5E4F] dark:border-[#5B9A84] text-[#1C1917] dark:text-[#EAE6DF] font-semibold'
                      : 'border-transparent text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] hover:border-[#D6CFC2] dark:hover:border-[#343A37]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Admin Auth Trigger + Light/Dark Theme Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            {isAdmin ? (
              <button
                type="button"
                onClick={handleAdminLogout}
                title={`Đang mở khóa Admin (${adminSession?.username}) — Nhấn để đăng xuất`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#2C5E4F]/40 dark:border-[#5B9A84]/40 bg-[#2C5E4F]/10 dark:bg-[#5B9A84]/15 text-[#2C5E4F] dark:text-[#6EE7B7] hover:bg-[#9A3412]/10 hover:border-[#9A3412]/40 hover:text-[#9A3412] dark:hover:text-[#FCA5A5] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Thoát Admin</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setIsAdminLoginOpen(true)}
                title="Đăng nhập tài khoản Admin để mở khóa chức năng dịch và quản lý"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                <span>Admin</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setIsDark((d) => !d)}
              title={
                isDark
                  ? 'Chuyển sang Giao diện Tuyên Chỉ (Sáng)'
                  : 'Chuyển sang Giao diện Mặc Thạch (Tối)'
              }
              aria-label={
                isDark
                  ? 'Chuyển sang giao diện sáng'
                  : 'Chuyển sang giao diện tối'
              }
              className="inline-flex items-center justify-center w-9 h-9 rounded-md border border-[#E3DDD1] dark:border-[#232725] text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] transition-colors duration-200 cursor-pointer"
            >
              {isDark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Secondary Nav Row */}
        <nav className="flex md:hidden items-center gap-4 px-6 pb-2.5 overflow-x-auto text-xs font-medium">
          {navLinks.map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateToView(item.id)}
                className={`py-1 border-b-2 whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-[#2C5E4F] dark:border-[#5B9A84] text-[#1C1917] dark:text-[#EAE6DF]'
                    : 'border-transparent text-[#666058] dark:text-[#9D978E]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="flex-1">
        {view === 'library' && (
          <LibraryView
            isAdmin={isAdmin}
            onOpenAdminLogin={() => setIsAdminLoginOpen(true)}
            novels={novels}
            activeNovelId={activeNovelId}
            activeChapterId={activeChapterId}
            glossaryCount={glossary.length}
            aiSummary={`${primaryProviderLabel} · ${aiConfig.primarySlot.model || 'Chưa chọn model'}`}
            cloudStatusText={cloudStatusText}
            onNavigateView={(targetView) => navigateToView(targetView)}
            onSelectChapter={(nId, cId, target) => handleSelectChapter(nId, cId, target)}
            onOpenNewModal={(targetNovelId) => {
              if (!isAdmin) {
                setIsAdminLoginOpen(true);
                return;
              }
              setModalDefaultNovelId(targetNovelId);
              setIsNewModalOpen(true);
            }}
            onOpenRawSource={
              isSupabaseConfigured
                ? () => {
                    if (!isAdmin) {
                      setIsAdminLoginOpen(true);
                      return;
                    }
                    setIsRawSourceOpen(true);
                  }
                : undefined
            }
            onOpenBackup={() => {
              if (!isAdmin) {
                setIsAdminLoginOpen(true);
                return;
              }
              setIsBackupOpen(true);
            }}
            onOpenCloudSync={() => {
              if (!isAdmin) {
                setIsAdminLoginOpen(true);
                return;
              }
              setIsCloudOpen(true);
            }}
            onExportNovel={(nId) => {
              if (!isAdmin) {
                setIsAdminLoginOpen(true);
                return;
              }
              setExportTarget({ novelId: nId });
            }}
            onSyncNovel={(nId) => {
              if (!isAdmin) {
                setIsAdminLoginOpen(true);
                return;
              }
              setSyncTargetNovelId(nId);
            }}
            onManageMedia={(nId) => {
              if (!isAdmin) {
                setIsAdminLoginOpen(true);
                return;
              }
              setMediaTargetNovelId(nId);
            }}
            onDeleteNovel={handleDeleteNovel}
            onDeleteChapter={handleDeleteChapter}
            onResplitNovel={handleResplitNovel}
          />
        )}

        {view === 'reader' && (
          <ReaderView
            key={`reader-${workspaceRevision}`}
            isAdmin={isAdmin}
            novels={novels}
            activeNovelId={activeNovelId}
            activeChapterId={activeChapterId}
            isDark={isDark}
            onToggleDark={() => setIsDark((d) => !d)}
            onSelectChapter={(nId, cId) => handleSelectChapter(nId, cId)}
            onUpdateChapterTranslation={(nId, cId, text) =>
              handleUpdateChapterText(nId, cId, 'translated', text)
            }
            onOpenAuditor={() => navigateToView('auditor')}
            onExportNovel={(nId, cId) => {
              if (!isAdmin) {
                setIsAdminLoginOpen(true);
                return;
              }
              setExportTarget({ novelId: nId, chapterId: cId });
            }}
            aiConfig={aiConfig}
            glossary={glossary}
            onKeyAttempts={handleKeyAttempts}
          />
        )}

        {isAdmin && view === 'batch' && (
          <BatchTranslateView
            key={`batch-${workspaceRevision}`}
            novels={novels}
            activeNovelId={activeNovelId}
            aiConfig={aiConfig}
            glossary={glossary}
            onChangeAIConfig={setAiConfig}
            onUpdateChapterTranslation={(nId, cId, text) =>
              handleUpdateChapterText(nId, cId, 'translated', text)
            }
            onAppendBulkChapters={handleAppendBulkChapters}
            onOpenChapter={(nId, cId, target) => handleSelectChapter(nId, cId, target)}
            onOpenGlossary={() => navigateToView('glossary')}
            onExportNovel={(nId) => setExportTarget({ novelId: nId })}
            onSyncNovel={(nId) => setSyncTargetNovelId(nId)}
            onKeyAttempts={handleKeyAttempts}
          />
        )}

        {isAdmin && view === 'auditor' && (
          <HanziAuditorView
            novels={novels}
            activeNovelId={activeNovelId}
            activeChapterId={activeChapterId}
            onSelectChapter={(nId, cId) => handleSelectChapter(nId, cId)}
            onUpdateChapterText={handleUpdateChapterText}
            glossary={glossary}
            onAddGlossaryEntry={(h, v) => handleAddGlossaryEntry(h, v, 'Khác', activeNovelId || undefined)}
            aiConfig={aiConfig}
            onKeyAttempts={handleKeyAttempts}
            onSyncNovel={(nId) => setSyncTargetNovelId(nId)}
          />
        )}

        {isAdmin && view === 'glossary' && (
          <GlossaryView
            glossary={glossary}
            novels={novels}
            activeNovelId={activeNovelId}
            aiConfig={aiConfig}
            onKeyAttempts={handleKeyAttempts}
            onAddEntry={handleAddGlossaryEntry}
            onUpdateEntry={(id, hanzi, vietnamese, category, novelId) => {
              let updatedEntry: GlossaryEntry | null = null;
              setGlossary((prev) =>
                prev.map((g) => {
                  if (g.id !== id) return g;
                  const next: GlossaryEntry = {
                    id: g.id,
                    hanzi,
                    vietnamese,
                    category,
                  };
                  if (novelId) next.novelId = novelId;
                  updatedEntry = next;
                  return next;
                })
              );
              if (autoCloudSync && supabaseUser && updatedEntry) {
                void syncGlossaryEntriesToCloud(supabaseUser.id, [updatedEntry]).catch(() => {});
              }
            }}
            onDeleteEntry={(id) => {
              setGlossary((prev) => prev.filter((g) => g.id !== id));
              if (autoCloudSync && supabaseUser) {
                void deleteGlossaryEntryFromCloud(supabaseUser.id, id).catch(() => {});
              }
            }}
            onBulkImport={(entries) => {
              const touchedEntries: GlossaryEntry[] = [];
              setGlossary((prev) => {
                const map = new Map(
                  prev.map((g) => [`${g.novelId || ''}::${g.hanzi.trim()}`, g])
                );
                entries.forEach((e, idx) => {
                  const scope = e.novelId || '';
                  const key = `${scope}::${e.hanzi.trim()}`;
                  const existing = map.get(key);
                  if (existing) {
                    const updated: GlossaryEntry = {
                      ...existing,
                      vietnamese: e.vietnamese,
                      ...(e.category ? { category: e.category } : {}),
                    };
                    map.set(key, updated);
                    touchedEntries.push(updated);
                  } else {
                    const created: GlossaryEntry = {
                      id: `gb-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
                      hanzi: e.hanzi.trim(),
                      vietnamese: e.vietnamese.trim(),
                      category: e.category || 'Khác',
                      ...(scope ? { novelId: scope } : {}),
                    };
                    map.set(key, created);
                    touchedEntries.push(created);
                  }
                });
                return Array.from(map.values());
              });
              if (autoCloudSync && supabaseUser && touchedEntries.length > 0) {
                void syncGlossaryEntriesToCloud(supabaseUser.id, touchedEntries).catch(() => {});
              }
            }}
          />
        )}

        {isAdmin && view === 'settings' && (
          <AISettingsView
            aiConfig={aiConfig}
            onChangeConfig={setAiConfig}
            onKeyAttempts={handleKeyAttempts}
          />
        )}

        {!isAdmin && view !== 'library' && view !== 'reader' && (
          <div className="mx-auto max-w-xl px-6 py-20 text-center space-y-5">
            <div className="inline-flex items-center justify-center w-12 h-12 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8] dark:bg-[#141715] text-[#2C5E4F] dark:text-[#5B9A84]">
              <Lock className="w-5 h-5" />
            </div>
            <div className="space-y-2">
              <h2 className="font-display text-3xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Khu vực dành riêng cho Quản trị viên
              </h2>
              <p className="text-sm text-[#57524C] dark:text-[#A8A29B]">
                Khi chưa đăng nhập Admin, bạn chỉ có thể truy cập Tàng Kinh Các để chọn truyện và trang Đọc Truyện.
              </p>
            </div>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setView('library')}
                className="px-4 py-2 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#F3EFE6] dark:hover:bg-[#171B19] cursor-pointer"
              >
                Về Tàng Kinh Các
              </button>
              <button
                type="button"
                onClick={() => setIsAdminLoginOpen(true)}
                className="px-4 py-2 text-xs font-medium rounded-md bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] dark:bg-[#5B9A84] dark:text-[#0D0F0E] cursor-pointer"
              >
                Đăng nhập Admin
              </button>
            </div>
          </div>
        )}
      </main>

      {/* Compact Classical Editorial Footer */}
      <footer className="border-t border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/60 dark:bg-[#111412] mt-8">
        <div className="mx-auto max-w-[1360px] px-6 py-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <button
              type="button"
              onClick={() => setView('library')}
              className="inline-flex items-center gap-2 font-display text-lg font-semibold text-[#1C1917] dark:text-[#EAE6DF] cursor-pointer shrink-0"
            >
              <BrandMark className="w-5 h-5 shrink-0" />
              <span>Vân Mặc Các</span>
            </button>
            <span className="text-xs text-[#666058] dark:text-[#9D978E] tabular-nums">
              {isAdmin
                ? `${novels.length} tác phẩm · ${totalChaptersCount} chương · ${primaryProviderLabel}`
                : `${novels.length} tác phẩm · ${totalChaptersCount} chương`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#666058] dark:text-[#9D978E]">
            <button type="button" onClick={() => navigateToView('library')} className="hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer whitespace-nowrap">
              Tàng Kinh Các
            </button>
            <button type="button" onClick={() => navigateToView('reader')} className="hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer whitespace-nowrap">
              Đọc Truyện
            </button>
            {isAdmin ? (
              <>
                <button type="button" onClick={() => navigateToView('batch')} className="hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer whitespace-nowrap">
                  Dịch Hàng Loạt
                </button>
                <button type="button" onClick={() => navigateToView('auditor')} className="hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer whitespace-nowrap">
                  Rà Soát Hán Tự
                </button>
                <button type="button" onClick={() => navigateToView('glossary')} className="hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer whitespace-nowrap">
                  Từ Điển ({glossary.length})
                </button>
                <button type="button" onClick={() => navigateToView('settings')} className="hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer whitespace-nowrap">
                  Cấu Hình AI
                </button>
              </>
            ) : (
              <button type="button" onClick={() => setIsAdminLoginOpen(true)} className="hover:text-[#2C5E4F] dark:hover:text-[#5B9A84] cursor-pointer whitespace-nowrap">
                Đăng nhập Admin
              </button>
            )}
          </div>
        </div>
      </footer>

      {isAdmin && (
        <>
          <NewStoryModal
            isOpen={isNewModalOpen}
            novels={novels}
            defaultNovelId={modalDefaultNovelId}
            onClose={() => setIsNewModalOpen(false)}
            onImportChapters={handleImportChapters}
          />

          <ChapterRawSourceModal
            isOpen={isRawSourceOpen}
            novels={novels}
            onClose={() => setIsRawSourceOpen(false)}
            onImportFromRaw={handleImportFromChapterRaw}
          />

          <ExportModal
            isOpen={Boolean(exportTarget)}
            novel={exportTarget ? novels.find((n) => n.id === exportTarget.novelId) || null : null}
            activeChapterId={exportTarget?.chapterId}
            onClose={() => setExportTarget(null)}
          />

          <WorkspaceBackupModal
            isOpen={isBackupOpen}
            onClose={() => setIsBackupOpen(false)}
            novels={novels}
            glossary={glossary}
            aiConfig={aiConfig}
            isDark={isDark}
            onRestoreWorkspace={(nextState) => {
              setNovels(nextState.novels);
              setGlossary(nextState.glossary);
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

          <CloudSyncModal
            isOpen={isCloudOpen}
            onClose={() => setIsCloudOpen(false)}
            user={supabaseUser}
            autoSyncEnabled={autoCloudSync}
            onToggleAutoSync={setAutoCloudSync}
            novels={novels}
            glossary={glossary}
            isDark={isDark}
            onApplyWorkspace={(nextState) => {
              setNovels(nextState.novels);
              setGlossary(nextState.glossary);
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
              );
              if (activeNovelId === localNovelId && result.targetNovelId !== localNovelId) {
                setActiveNovelId(result.targetNovelId);
              }
            }}
          />

          <NovelMediaModal
            isOpen={Boolean(mediaTargetNovelId)}
            novel={
              mediaTargetNovelId ? novels.find((n) => n.id === mediaTargetNovelId) || null : null
            }
            onClose={() => setMediaTargetNovelId(null)}
            onSaveMedia={handleUpdateNovelMedia}
          />
        </>
      )}

      <AdminLoginModal
        isOpen={isAdminLoginOpen}
        onClose={() => setIsAdminLoginOpen(false)}
        onAuthenticated={(session) => {
          setAdminAuthToken(session.token);
          setAdminSession(session);
        }}
      />
    </div>
  );
}
