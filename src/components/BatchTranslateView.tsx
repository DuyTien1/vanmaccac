import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BookCopy,
  BookOpen,
  CheckCircle2,
  Clock,
  CloudUpload,
  Download,
  Eye,
  Hash,
  Loader2,
  PauseCircle,
  Play,
  RotateCcw,
  Search,
  SearchCheck,
  SlidersHorizontal,
  Sparkles,
  Square,
  Upload,
  Users,
  X,
} from 'lucide-react';
import type {
  AIConfig,
  AIModelSlot,
  AIProviderType,
  BatchCheckpoint,
  Chapter,
  CharacterPairRule,
  GlossaryEntry,
  HanVietLevel,
  Novel,
  NovelTranslationProfile,
  PacingMode,
  PronounMode,
  TranslationStyle,
} from '../types/xianxia';
import {
  buildBatchedParagraphRepairPrompt,
  buildChapterTitleTranslationPrompt,
  buildContextualParagraphRepairPrompt,
  buildInstTransTranslationPrompt,
  buildNovelTitleTranslationPrompt,
  buildPackedChaptersPrompt,
  buildRawTermExtractionPrompt,
  buildStoryBibleUpdatePrompt,
  buildXianxiaTranslationPrompt,
  type AICompletionOptions,
  DEFAULT_INDEX_TRANSLATE_MODEL,
  DEFAULT_XIANXIA_MASTER_RULES,
  type KeyAttemptLog,
  isTimeoutError,
  normalizeIndexTranslateConfig,
  type PackedChapterInput,
  parseBatchedParagraphRepairResponse,
  parsePackedChaptersResponse,
  parseRawTermExtractionResponse,
  type RawExtractedTerm,
  resolveEffectiveIndexTranslateChunkChars,
  runAICompletion,
  splitRawIntoChunks,
  splitTextForAdaptiveRetry,
  TRANSLATION_STYLE_META,
} from '../services/aiClient';
import {
  extractTranslatedChapterTitle,
  hasCjkChars,
  hasNonVietnameseChapterTitle,
  isChapterTitleLike,
  needsNovelTitleTranslation,
  normalizeTranslatedChapterTitle,
  normalizeTranslatedNovelTitle,
} from '../utils/titleTranslator';
import {
  countQuickHanziOccurrences,
  hasAnyHanziChar,
  normalizeCjkPunctuation,
  replaceParagraphAtLine,
  scanLeftoverHanzi,
  splitMultiChapterRawText,
  stripParentheticalHanziNotes,
} from '../utils/hanziScanner';
import { getEffectiveGlossaryForNovel } from '../utils/novelFrequency';
import { cleanRawNovelText } from '../utils/chapterImporter';
import { STORAGE_BATCH_CHECKPOINT_KEY } from '../utils/workspaceBackup';
import {
  createDefaultNovelProfile,
  getNovelProfile,
  loadAllNovelProfiles,
  resolveReferenceStyleSample,
  saveAllNovelProfiles,
} from '../utils/translationProfiles';
import {
  CHAPTER_FILTER_OPTIONS,
  CHAPTER_SORT_OPTIONS,
  type ChapterFilterStatus,
  type ChapterSortMode,
  filterChaptersForQueue,
  findChronologicalPredecessorContext,
  findChronologicalPredecessorRawTail,
  matchChaptersByRange,
  resolveEffectiveChapterNumber,
  sortChaptersForQueue,
} from '../utils/chapterQueue';
import { countCooldownKeys } from '../utils/keyStats';

interface BatchTranslateViewProps {
  novels: Novel[];
  activeNovelId: string;
  aiConfig: AIConfig;
  glossary: GlossaryEntry[];
  onChangeAIConfig: (updater: (prev: AIConfig) => AIConfig) => void;
  onUpdateChapterTranslation: (
    novelId: string,
    chapterId: string,
    translatedText: string,
    nextTitle?: string
  ) => void;
  onUpdateNovelTitle?: (novelId: string, nextTitle: string, preservedChineseTitle?: string) => void;
  onAppendBulkChapters: (
    novelId: string,
    chapters: Array<{ number: number; title: string; rawText: string }>
  ) => void;
  onOpenChapter: (novelId: string, chapterId: string, target: 'reader' | 'auditor') => void;
  onOpenGlossary: () => void;
  onAddGlossaryEntry?: (
    hanzi: string,
    vietnamese: string,
    category: GlossaryEntry['category'],
    novelId?: string
  ) => void;
  onExportNovel: (novelId: string) => void;
  onSyncNovel?: (novelId: string) => void;
  onAutoSyncNovel?: (
    novelId: string,
    updatedNovelSnapshot?: Novel
  ) => Promise<{ ok: boolean; message: string }>;
  onKeyAttempts: (attempts: KeyAttemptLog[]) => void;
  pendingBatchQueue?: {
    novelId: string;
    chapterIds: string[];
    nonce: number;
  } | null;
  onConsumePendingBatchQueue?: () => void;
  focusNovelRequest?: {
    novelId: string;
    nonce: number;
  } | null;
  onConsumeFocusNovelRequest?: () => void;
  isActive?: boolean;
  hydratingNovelId?: string | null;
  hydratingNovelProgress?: { loaded: number; total: number } | null;
  onEnsureFullNovelLoaded?: (novelId: string) => Promise<Chapter[]>;
}

type StudioTab = 'reference' | 'characters' | 'pipeline';

const NON_WHITESPACE_RE = /\S/;
const INITIAL_VISIBLE_QUEUE = 40;
const otherNovelTransCache = new WeakMap<Chapter, boolean>();

function hasNonEmptyTextCached(ch: Chapter, field: 'translatedText' | 'rawText'): boolean {
  if (field === 'translatedText') {
    const cached = otherNovelTransCache.get(ch);
    if (cached !== undefined) return cached;
    const val = NON_WHITESPACE_RE.test(ch.translatedText);
    otherNovelTransCache.set(ch, val);
    return val;
  }
  return NON_WHITESPACE_RE.test(ch.rawText);
}

const BatchTranslateViewInner: React.FC<BatchTranslateViewProps> = ({
  novels,
  activeNovelId,
  aiConfig,
  glossary,
  onChangeAIConfig,
  onUpdateChapterTranslation,
  onUpdateNovelTitle,
  onAppendBulkChapters,
  onOpenChapter,
  onOpenGlossary,
  onAddGlossaryEntry,
  onExportNovel,
  onSyncNovel,
  onAutoSyncNovel,
  onKeyAttempts,
  pendingBatchQueue,
  onConsumePendingBatchQueue,
  focusNovelRequest,
  onConsumeFocusNovelRequest,
  isActive = true,
  hydratingNovelId = null,
  hydratingNovelProgress = null,
  onEnsureFullNovelLoaded,
}) => {
  const [selectedNovelId, setSelectedNovelId] = useState<string>(
    activeNovelId || novels[0]?.id || ''
  );
  const novel = novels.find((n) => n.id === selectedNovelId) || novels[0];

  useEffect(() => {
    if (!isActive || !novel?.id || !onEnsureFullNovelLoaded) return;
    void onEnsureFullNovelLoaded(novel.id);
  }, [isActive, novel?.id, onEnsureFullNovelLoaded]);

  const [profiles, setProfiles] = useState<Record<string, NovelTranslationProfile>>(
    loadAllNovelProfiles
  );

  const currentProfile: NovelTranslationProfile = useMemo(() => {
    if (!novel) return createDefaultNovelProfile('');
    return getNovelProfile(profiles, novel.id);
  }, [profiles, novel]);

  const profileSaveTimerRef = useRef<number | null>(null);
  const scheduleSaveProfiles = (next: Record<string, NovelTranslationProfile>) => {
    if (profileSaveTimerRef.current !== null) {
      window.clearTimeout(profileSaveTimerRef.current);
    }
    profileSaveTimerRef.current = window.setTimeout(() => {
      profileSaveTimerRef.current = null;
      saveAllNovelProfiles(next);
    }, 280);
  };

  useEffect(() => {
    return () => {
      if (profileSaveTimerRef.current !== null) {
        window.clearTimeout(profileSaveTimerRef.current);
      }
    };
  }, []);

  const updateCurrentProfile = (patch: Partial<NovelTranslationProfile>) => {
    if (!novel) return;
    setProfiles((prev) => {
      const base = getNovelProfile(prev, novel.id);
      const next = {
        ...prev,
        [novel.id]: {
          ...base,
          ...patch,
          novelId: novel.id,
        },
      };
      scheduleSaveProfiles(next);
      return next;
    });
  };

  const resetCurrentProfile = () => {
    if (!novel) return;
    setProfiles((prev) => {
      const next = {
        ...prev,
        [novel.id]: createDefaultNovelProfile(novel.id),
      };
      saveAllNovelProfiles(next);
      return next;
    });
    setNotice(`Đã khôi phục cấu hình văn phong mặc định cho "${novel.title}".`);
  };

  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    if (novel) {
      for (const c of novel.chapters) {
        if (NON_WHITESPACE_RE.test(c.rawText) && !hasNonEmptyTextCached(c, 'translatedText')) {
          initial.add(c.id);
        }
      }
    }
    return initial;
  });

  const [activeStudioTab, setActiveStudioTab] = useState<StudioTab>('reference');
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  const consumedQueueNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!pendingBatchQueue || pendingBatchQueue.chapterIds.length === 0) return;
    if (consumedQueueNonceRef.current === pendingBatchQueue.nonce) return;
    consumedQueueNonceRef.current = pendingBatchQueue.nonce;
    setSelectedNovelId(pendingBatchQueue.novelId);
    setSelectedChapterIds(new Set(pendingBatchQueue.chapterIds));
    setActiveStudioTab('pipeline');
    setNotice(
      `Đã xếp sẵn ${pendingBatchQueue.chapterIds.length} chương mới vừa kéo từ chapter_raw vào hàng đợi. Nhấn "Dịch Hàng Loạt" để bắt đầu.`
    );
    onConsumePendingBatchQueue?.();
  }, [pendingBatchQueue, onConsumePendingBatchQueue]);
  const [useContinuity, setUseContinuity] = useState(true);
  const [autoPostClean, setAutoPostClean] = useState(true);
  const [chunkLongChapters, setChunkLongChapters] = useState(true);
  const [preCleanRaw, setPreCleanRaw] = useState(true);
  const [autoSyncAfterBatch, setAutoSyncAfterBatch] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('vanmaccac_auto_sync_after_batch_v1');
      if (saved === null) return true;
      return saved === '1' || saved === 'true';
    } catch {
      return true;
    }
  });
  const [continueOnError, setContinueOnError] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('vanmaccac_batch_continue_on_error_v1');
      if (saved === null) return true;
      return saved === '1' || saved === 'true';
    } catch {
      return true;
    }
  });
  const [concurrency, setConcurrency] = useState<number>(() => {
    try {
      const raw = Number(localStorage.getItem('vanmaccac_batch_concurrency_v1') || '1');
      if (Number.isFinite(raw) && raw >= 1 && raw <= 6) return Math.floor(raw);
      return 1;
    } catch {
      return 1;
    }
  });
  const updateConcurrency = (nextVal: number) => {
    const clamped = Math.max(1, Math.min(6, Math.floor(nextVal) || 1));
    setConcurrency(clamped);
    try {
      localStorage.setItem('vanmaccac_batch_concurrency_v1', String(clamped));
    } catch {
      // ignore storage errors
    }
  };
  const readBoolPref = (key: string, fallback: boolean): boolean => {
    try {
      const saved = localStorage.getItem(key);
      if (saved === null) return fallback;
      return saved === '1' || saved === 'true';
    } catch {
      return fallback;
    }
  };
  const writeBoolPref = (key: string, val: boolean) => {
    try {
      localStorage.setItem(key, val ? '1' : '0');
    } catch {
      // ignore storage errors
    }
  };
  const [preScanTermsBeforeBatch, setPreScanTermsBeforeBatch] = useState<boolean>(() =>
    readBoolPref('vanmaccac_batch_prescan_v1', false)
  );
  const [smartCompactPrompt, setSmartCompactPrompt] = useState<boolean>(() =>
    readBoolPref('vanmaccac_batch_smart_compact_v1', true)
  );
  const [batchPackEnabled, setBatchPackEnabled] = useState<boolean>(() =>
    readBoolPref('vanmaccac_batch_pack_v1', true)
  );
  const [parallelChunksEnabled, setParallelChunksEnabled] = useState<boolean>(() =>
    readBoolPref('vanmaccac_batch_parallel_chunks_v1', true)
  );
  const [asyncRepairQueueEnabled, setAsyncRepairQueueEnabled] = useState<boolean>(() =>
    readBoolPref('vanmaccac_batch_async_repair_v1', true)
  );
  const [adaptiveThrottleEnabled, setAdaptiveThrottleEnabled] = useState<boolean>(() =>
    readBoolPref('vanmaccac_batch_aimd_v1', true)
  );
  const [hybridPoolEnabled, setHybridPoolEnabled] = useState<boolean>(() =>
    readBoolPref('vanmaccac_batch_hybrid_pool_v1', false)
  );
  const healthyGeminiKeyCount = useMemo(
    () =>
      (aiConfig.geminiKeys || []).filter(
        (k) => k.status === 'active' || k.status === 'ready'
      ).length,
    [aiConfig.geminiKeys]
  );
  const exhaustedGeminiKeyCount = useMemo(
    () =>
      (aiConfig.geminiKeys || []).filter(
        (k) => k.status === 'quota_exhausted' || k.status === 'isolated' || k.status === 'invalid'
      ).length,
    [aiConfig.geminiKeys]
  );
  const geminiMaskedKeys = useMemo(
    () => (aiConfig.geminiKeys || []).map((k) => k.masked).filter(Boolean),
    [aiConfig.geminiKeys]
  );
  const healthyXingchiKeyCount = useMemo(
    () =>
      (aiConfig.xingchi.apiKeys || []).filter(
        (k) => k.status === 'active' || k.status === 'ready'
      ).length,
    [aiConfig.xingchi.apiKeys]
  );
  const healthyFreeOpenAIKeyCount = useMemo(
    () =>
      (aiConfig.freeOpenAI?.apiKeys || []).filter(
        (k) => k.status === 'active' || k.status === 'ready'
      ).length,
    [aiConfig.freeOpenAI?.apiKeys]
  );
  const canUseHybridPool =
    healthyGeminiKeyCount > 0 &&
    (aiConfig.primarySlot.provider === 'index_translate' ||
      aiConfig.secondarySlot?.provider === 'index_translate');
  const recommendedConcurrency = useMemo(() => {
    if (hybridPoolEnabled && canUseHybridPool) {
      return Math.min(6, 2 + Math.max(1, Math.min(3, healthyGeminiKeyCount)));
    }
    if (aiConfig.primarySlot.provider === 'gemini') {
      return Math.max(1, Math.min(6, healthyGeminiKeyCount || 1));
    }
    if (aiConfig.primarySlot.provider === 'xingchi') {
      // XingchiAPI enforces anti-batch/streaming rules; keep recommended concurrency gentle (1–2)
      return Math.max(1, Math.min(2, healthyXingchiKeyCount || 1));
    }
    if (aiConfig.primarySlot.provider === 'free_openai') {
      return Math.max(1, Math.min(6, healthyFreeOpenAIKeyCount || 2));
    }
    return 2;
  }, [
    hybridPoolEnabled,
    canUseHybridPool,
    aiConfig.primarySlot.provider,
    healthyGeminiKeyCount,
    healthyXingchiKeyCount,
    healthyFreeOpenAIKeyCount,
  ]);
  const [notifyOnComplete, setNotifyOnComplete] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('vanmaccac_batch_notify_v1');
      if (saved === null) return true;
      return saved === '1' || saved === 'true';
    } catch {
      return true;
    }
  });
  const toggleNotifyOnComplete = (checked: boolean) => {
    setNotifyOnComplete(checked);
    try {
      localStorage.setItem('vanmaccac_batch_notify_v1', checked ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    if (checked && typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'default') {
        void Notification.requestPermission().catch(() => {});
      }
    }
  };
  const triggerBatchDoneAlert = (title: string, body: string) => {
    if (!notifyOnComplete) return;
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        const now = ctx.currentTime;
        const notes = [523.25, 659.25, 783.99];
        notes.forEach((freq, idx) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq, now + idx * 0.12);
          gain.gain.setValueAtTime(0.001, now + idx * 0.12);
          gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.12 + 0.03);
          gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.12 + 0.38);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + idx * 0.12);
          osc.stop(now + idx * 0.12 + 0.4);
        });
        window.setTimeout(() => void ctx.close().catch(() => {}), 1200);
      }
    } catch {
      // ignore autoplay / audio context restrictions
    }
    try {
      if (
        typeof window !== 'undefined' &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        new Notification(title, {
          body,
          icon: '/pwa-192x192.png',
        });
      }
    } catch {
      // ignore notification errors
    }
  };
  const [extractingTerms, setExtractingTerms] = useState(false);
  const [extractedTerms, setExtractedTerms] = useState<
    Array<RawExtractedTerm & { selected: boolean }>
  >([]);
  const [showExtractedPanel, setShowExtractedPanel] = useState(false);
  const [autoSyncBanner, setAutoSyncBanner] = useState<{
    status: 'syncing' | 'ok' | 'error';
    message: string;
  } | null>(null);
  const [delayBetweenChaptersMs, setDelayBetweenChaptersMs] = useState<number>(800);
  const [checkpoint, setCheckpoint] = useState<BatchCheckpoint | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_BATCH_CHECKPOINT_KEY);
      if (!raw) return null;
      return JSON.parse(raw) as BatchCheckpoint;
    } catch {
      return null;
    }
  });

  const saveCheckpoint = (nextCp: BatchCheckpoint | null) => {
    setCheckpoint(nextCp);
    try {
      if (nextCp) {
        localStorage.setItem(STORAGE_BATCH_CHECKPOINT_KEY, JSON.stringify(nextCp));
      } else {
        localStorage.removeItem(STORAGE_BATCH_CHECKPOINT_KEY);
      }
    } catch {
      // ignore storage errors
    }
  };

  // Queue sorting, filtering, search, and quick range selection
  const [sortMode, setSortMode] = useState<ChapterSortMode>('number_asc');
  const [filterStatus, setFilterStatus] = useState<ChapterFilterStatus>('all');
  const [queueSearch, setQueueSearch] = useState('');
  const [rangeInput, setRangeInput] = useState('');
  const [rangeOnlyUntranslated, setRangeOnlyUntranslated] = useState(false);
  const lastClickedChapterIdRef = useRef<string | null>(null);
  const shiftHeldRef = useRef(false);

  // Bulk raw chapter import panel
  const [showBulkImporter, setShowBulkImporter] = useState(false);
  const [bulkRawText, setBulkRawText] = useState('');

  // Preview pane mode
  const [previewMode, setPreviewMode] = useState<'translated' | 'compare'>('translated');

  // Batch runtime state
  type BatchPhase = 'prescan' | 'translating' | 'cleaning' | 'completed' | 'paused' | 'error';
  type ChapterBatchStepStatus = 'pending' | 'running' | 'cleaning' | 'done' | 'error' | 'cancelled';
  type ActiveWorkerSnapshot = {
    workerId: number;
    chapterId: string;
    chapterTitle: string;
    providerLabel: string;
    chunk: number;
    totalChunks: number;
    stage: 'translating' | 'cleaning' | 'retrying' | 'repairing';
    note?: string;
  };

  const [batchProgress, setBatchProgress] = useState<{
    phase: BatchPhase;
    done: number;
    failed: number;
    total: number;
    currentChapterIndex: number;
    currentChapterId: string;
    currentChapterTitle: string;
    currentChunk: number;
    totalChunks: number;
    statusDetail?: string;
    providerLabel: string;
    startedAt: number;
    finishedAt?: number;
    activeWorkers: ActiveWorkerSnapshot[];
    effectiveWorkers: number;
    targetWorkers: number;
    adaptiveNote?: string;
    repairPending: number;
    preScannedCount?: number;
    bibleWavesUpdated?: number;
    steps: Array<{
      id: string;
      title: string;
      status: ChapterBatchStepStatus;
      error?: string;
      durationMs?: number;
    }>;
  } | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [chapterErrors, setChapterErrors] = useState<Record<string, string>>({});
  const [lastPreview, setLastPreview] = useState<{
    chapterId?: string;
    title: string;
    rawText: string;
    translatedText: string;
    leftoverCount: number;
  } | null>(null);
  const [batchTokenStats, setBatchTokenStats] = useState<{
    inputTokens: number;
    outputTokens: number;
    calls: number;
  }>({ inputTokens: 0, outputTokens: 0, calls: 0 });
  const [keyRotationLogs, setKeyRotationLogs] = useState<KeyAttemptLog[]>([]);
  const [suggestingTerms, setSuggestingTerms] = useState(false);
  const [suggestedTerms, setSuggestedTerms] = useState<
    Array<{
      hanzi: string;
      vietnamese: string;
      category: GlossaryEntry['category'];
      added?: boolean;
    }>
  >([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const cancelRef = useRef(false);

  const forwardKeyAttempts = (attempts: KeyAttemptLog[]) => {
    onKeyAttempts(attempts);
    if (attempts.length > 0) {
      setKeyRotationLogs((prev) => [...attempts, ...prev].slice(0, 14));
    }
  };

  const estimateTokens = (text: string, isSource = false): number => {
    const clean = text.trim();
    if (!clean) return 0;
    return Math.max(1, Math.round(clean.length / (isSource ? 1.55 : 3.2)));
  };

  const handleSuggestGlossaryTerms = async () => {
    if (!lastPreview || !novel) return;
    setSuggestingTerms(true);
    setErrorMsg(null);
    setSuggestedTerms([]);
    try {
      const existingHanzi = new Set(scopedGlossary.map((g) => g.hanzi.trim()));
      const sysPrompt =
        'Bạn là biên tập viên thuật ngữ truyện tiên hiệp/huyền huyễn Trung-Việt. Chỉ trả về đúng mảng JSON hợp lệ, không giải thích thêm.';
      const usrPrompt = `Hãy trích xuất tối đa 10 danh từ riêng hoặc thuật ngữ quan trọng (Nhân Vật, Cảnh Giới, Tông Môn, Công Pháp, Khác) xuất hiện trong cặp gốc/bản dịch sau để giữ nhất quán xưng hô & thuật ngữ cho các chương sau. Bỏ qua các từ đã có.\n\nĐã có (bỏ qua): ${Array.from(existingHanzi).slice(0, 80).join(', ')}\n\nFormat JSON bắt buộc:\n[{"hanzi":"林尘","vietnamese":"Lâm Trần","category":"Nhân Vật"}]\n\n[BẢN GỐC]:\n${lastPreview.rawText.slice(0, 2600)}\n\n[BẢN DỊCH]:\n${lastPreview.translatedText.slice(0, 3200)}`;
      const res = await runAICompletion(usrPrompt, sysPrompt, aiConfig, forwardKeyAttempts);
      setBatchTokenStats((prev) => ({
        inputTokens: prev.inputTokens + estimateTokens(usrPrompt + sysPrompt, true),
        outputTokens: prev.outputTokens + estimateTokens(res.text, false),
        calls: prev.calls + 1,
      }));
      const match = res.text.match(/\[[\s\S]*\]/);
      if (!match) {
        throw new Error('AI không trả về danh sách JSON hợp lệ.');
      }
      const parsed = JSON.parse(match[0]) as Array<{
        hanzi?: string;
        vietnamese?: string;
        category?: string;
      }>;
      const validCategories: GlossaryEntry['category'][] = [
        'Cảnh Giới',
        'Nhân Vật',
        'Tông Môn',
        'Công Pháp',
        'Khác',
      ];
      const cleaned = parsed
        .filter((item) => item?.hanzi?.trim() && item?.vietnamese?.trim())
        .filter((item) => !existingHanzi.has(item.hanzi!.trim()))
        .slice(0, 12)
        .map((item) => ({
          hanzi: item.hanzi!.trim(),
          vietnamese: item.vietnamese!.trim(),
          category: validCategories.includes(item.category as GlossaryEntry['category'])
            ? (item.category as GlossaryEntry['category'])
            : 'Khác',
        }));
      setSuggestedTerms(cleaned);
      if (cleaned.length === 0) {
        setNotice('Không tìm thấy thuật ngữ mới nổi bật nào ngoài từ điển hiện có.');
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Không thể gợi ý thuật ngữ từ chương này.'
      );
    } finally {
      setSuggestingTerms(false);
    }
  };

  const handleQuickStripHanziPreview = () => {
    if (!lastPreview?.chapterId || !novel) return;
    const cleaned = normalizeCjkPunctuation(stripParentheticalHanziNotes(lastPreview.translatedText));
    const nextLeftover = scanLeftoverHanzi(cleaned, false).stats.hanziOccurrences;
    onUpdateChapterTranslation(novel.id, lastPreview.chapterId, cleaned);
    setLastPreview((prev) =>
      prev ? { ...prev, translatedText: cleaned, leftoverCount: nextLeftover } : prev
    );
    setNotice(
      nextLeftover === 0
        ? `Đã lọc sạch Hán tự trong ngoặc cho "${lastPreview.title}".`
        : `Đã lọc ngoặc Hán tự (còn lại ${nextLeftover} Hán tự ngoài ngoặc).`
    );
  };

  const isBatchRunning =
    batchProgress?.phase === 'prescan' ||
    batchProgress?.phase === 'translating' ||
    batchProgress?.phase === 'cleaning';

  const consumedFocusNonceRef = useRef<number | null>(null);
  useEffect(() => {
    if (!focusNovelRequest) return;
    if (consumedFocusNonceRef.current === focusNovelRequest.nonce) return;
    consumedFocusNonceRef.current = focusNovelRequest.nonce;
    const target = novels.find((n) => n.id === focusNovelRequest.novelId);
    if (!target) {
      onConsumeFocusNovelRequest?.();
      return;
    }
    if (isBatchRunning) {
      setNotice(
        `Đang chạy tiến trình dịch khác — hãy chờ xong hoặc dừng trước khi chuyển sang "${target.title}".`
      );
      onConsumeFocusNovelRequest?.();
      return;
    }
    setSelectedNovelId(target.id);
    lastClickedChapterIdRef.current = null;
    setRangeInput('');
    setQueueSearch('');
    const nextSet = new Set<string>();
    for (const c of target.chapters) {
      if (NON_WHITESPACE_RE.test(c.rawText) && !hasNonEmptyTextCached(c, 'translatedText')) {
        nextSet.add(c.id);
      }
    }
    setSelectedChapterIds(nextSet);
    onConsumeFocusNovelRequest?.();
  }, [focusNovelRequest, novels, isBatchRunning, onConsumeFocusNovelRequest]);

  useEffect(() => {
    if (!batchProgress) {
      setElapsedMs(0);
      return;
    }
    if (batchProgress.finishedAt) {
      setElapsedMs(Math.max(0, batchProgress.finishedAt - batchProgress.startedAt));
      return;
    }
    setElapsedMs(Math.max(0, Date.now() - batchProgress.startedAt));
    const timer = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - batchProgress.startedAt));
    }, 500);
    return () => window.clearInterval(timer);
  }, [batchProgress?.startedAt, batchProgress?.finishedAt]);

  const batchMetricCacheRef = useRef(
    new WeakMap<Chapter, { leftoverCount: number; hasTrans: boolean }>()
  );
  const lastChapterMetricsRef = useRef(new Map<string, { leftoverCount: number; hasTrans: boolean }>());

  const chapterMetrics = useMemo(() => {
    if (!novel) return new Map<string, { leftoverCount: number; hasTrans: boolean }>();
    if (!isActive) return lastChapterMetricsRef.current;
    const map = new Map<string, { leftoverCount: number; hasTrans: boolean }>();
    const cache = batchMetricCacheRef.current;
    for (const ch of novel.chapters) {
      let cached = cache.get(ch);
      if (!cached) {
        const hasTrans = hasNonEmptyTextCached(ch, 'translatedText');
        const leftoverCount =
          hasTrans && hasAnyHanziChar(ch.translatedText)
            ? countQuickHanziOccurrences(ch.translatedText)
            : 0;
        cached = { leftoverCount, hasTrans };
        cache.set(ch, cached);
      }
      map.set(ch.id, cached);
    }
    lastChapterMetricsRef.current = map;
    return map;
  }, [novel, isActive]);

  const otherNovels = useMemo(() => {
    if (!novel) return [];
    return novels.filter((n) => n.id !== novel.id);
  }, [novels, novel]);

  const lastOtherNovelStatsRef = useRef(new Map<string, number>());
  const otherNovelTransCounts = useMemo(() => {
    if (!isActive) return lastOtherNovelStatsRef.current;
    const map = new Map<string, number>();
    for (const n of otherNovels) {
      let count = 0;
      for (const c of n.chapters) {
        if (hasNonEmptyTextCached(c, 'translatedText')) count += 1;
      }
      map.set(n.id, count);
    }
    lastOtherNovelStatsRef.current = map;
    return map;
  }, [otherNovels, isActive]);

  const selectedRefNovel = useMemo(() => {
    return otherNovels.find((n) => n.id === currentProfile.referenceNovelId) || null;
  }, [otherNovels, currentProfile.referenceNovelId]);

  const refTranslatedChapters = useMemo(() => {
    if (!selectedRefNovel || !isActive) return [];
    return selectedRefNovel.chapters.filter((c) => hasNonEmptyTextCached(c, 'translatedText'));
  }, [selectedRefNovel, isActive]);

  const lastRefSampleRef = useRef<ReturnType<typeof resolveReferenceStyleSample>>(null);
  const resolvedReferenceSample = useMemo(() => {
    if (!isActive) return lastRefSampleRef.current;
    if (!currentProfile.referenceNovelId) {
      lastRefSampleRef.current = null;
      return null;
    }
    const next = resolveReferenceStyleSample(novels, currentProfile);
    lastRefSampleRef.current = next;
    return next;
  }, [novels, currentProfile, isActive]);

  const lastSortedRef = useRef<Chapter[]>([]);
  const sortedChapters = useMemo(() => {
    if (!novel) return [];
    if (!isActive) return lastSortedRef.current;
    const next = sortChaptersForQueue(novel.chapters, sortMode, chapterMetrics);
    lastSortedRef.current = next;
    return next;
  }, [novel, sortMode, chapterMetrics, isActive]);

  const lastDisplayedRef = useRef<Chapter[]>([]);
  const displayedChapters = useMemo(() => {
    if (!isActive) return lastDisplayedRef.current;
    const next = filterChaptersForQueue(
      sortedChapters,
      filterStatus,
      queueSearch,
      selectedChapterIds,
      chapterMetrics
    );
    lastDisplayedRef.current = next;
    return next;
  }, [sortedChapters, filterStatus, queueSearch, selectedChapterIds, chapterMetrics, isActive]);

  const [visibleQueueLimit, setVisibleQueueLimit] = useState(INITIAL_VISIBLE_QUEUE);
  useEffect(() => {
    setVisibleQueueLimit(INITIAL_VISIBLE_QUEUE);
  }, [novel?.id, filterStatus, queueSearch, sortMode]);
  const renderedChapters = useMemo(
    () => displayedChapters.slice(0, visibleQueueLimit),
    [displayedChapters, visibleQueueLimit]
  );
  const remainingQueueCount = Math.max(0, displayedChapters.length - renderedChapters.length);

  const rangePreview = useMemo(() => {
    if (!isActive || !novel || !rangeInput.trim()) return null;
    return matchChaptersByRange(novel.chapters, rangeInput, {
      onlyWithRaw: true,
      onlyUntranslated: rangeOnlyUntranslated,
    });
  }, [isActive, novel, rangeInput, rangeOnlyUntranslated]);

  const scopedGlossary = useMemo(
    () => getEffectiveGlossaryForNovel(glossary, novel?.id),
    [glossary, novel?.id]
  );

  const livePromptPreview = useMemo(() => {
    if (!isActive || !showPromptPreview) {
      return { systemInstruction: '', prompt: '' };
    }
    return buildXianxiaTranslationPrompt('林尘立于断崖之前...', scopedGlossary, currentProfile.style, {
      customRules: currentProfile.customRules,
      characterVoices: currentProfile.characterVoices,
      characterPairs: currentProfile.characterPairs,
      storyBible: currentProfile.storyBible,
      pronounMode: currentProfile.pronounMode,
      hanVietLevel: currentProfile.hanVietLevel,
      pacingMode: currentProfile.pacingMode,
      referenceNovelTitle: resolvedReferenceSample?.novelTitle,
      referenceTranslatedSample: resolvedReferenceSample?.translatedSample,
      referenceRawSample: resolvedReferenceSample?.rawSample,
    });
  }, [isActive, showPromptPreview, scopedGlossary, currentProfile, resolvedReferenceSample]);

  const [updatingBible, setUpdatingBible] = useState(false);
  const rollingBibleRef = useRef<string>('');
  rollingBibleRef.current = currentProfile.storyBible || '';

  const handleManualUpdateStoryBible = async () => {
    if (!novel || updatingBible) return;
    const latestTranslated = [...novel.chapters]
      .filter((c) => c.translatedText.trim().length > 80)
      .sort((a, b) => b.number - a.number)[0];
    if (!latestTranslated) {
      setNotice('Cần ít nhất 1 chương đã dịch để AI tạo Story Bible.');
      return;
    }
    setUpdatingBible(true);
    setErrorMsg(null);
    try {
      const { systemInstruction, prompt } = buildStoryBibleUpdatePrompt({
        novelTitle: novel.title,
        previousBible: currentProfile.storyBible || '',
        chapterTitle: latestTranslated.title,
        chapterExcerpt: latestTranslated.translatedText,
      });
      const res = await runAICompletion(prompt, systemInstruction, aiConfig, forwardKeyAttempts);
      const nextBible = res.text.trim();
      if (nextBible) {
        updateCurrentProfile({ storyBible: nextBible });
        setNotice(`Đã cập nhật Story Bible từ ${latestTranslated.title}.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Không thể cập nhật Story Bible.');
    } finally {
      setUpdatingBible(false);
    }
  };

  const handleAddCharacterPair = () => {
    const nextPair: CharacterPairRule = {
      id: `pair-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      charA: '',
      charB: '',
      aToB: '',
      bToA: '',
    };
    updateCurrentProfile({
      characterPairs: [...(currentProfile.characterPairs || []), nextPair],
    });
  };

  const handleUpdateCharacterPair = (id: string, patch: Partial<CharacterPairRule>) => {
    updateCurrentProfile({
      characterPairs: (currentProfile.characterPairs || []).map((p) =>
        p.id === id ? { ...p, ...patch } : p
      ),
    });
  };

  const handleDeleteCharacterPair = (id: string) => {
    updateCurrentProfile({
      characterPairs: (currentProfile.characterPairs || []).filter((p) => p.id !== id),
    });
  };

  if (!novel) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-20 text-center">
        <p className="font-display text-2xl text-[var(--ink)]">
          Chưa có truyện nào trong Tàng Kinh Các.
        </p>
      </div>
    );
  }

  const selectUntranslated = () => {
    const next = new Set<string>();
    for (const ch of displayedChapters) {
      if (ch.rawText.trim() && !ch.translatedText.trim()) next.add(ch.id);
    }
    setSelectedChapterIds(next);
  };

  const selectWithLeftover = () => {
    const next = new Set<string>();
    for (const ch of displayedChapters) {
      const m = chapterMetrics.get(ch.id);
      if (ch.rawText.trim() && m && m.leftoverCount > 0) next.add(ch.id);
    }
    setSelectedChapterIds(next);
  };

  const selectAllWithRaw = () => {
    const next = new Set<string>();
    for (const ch of displayedChapters) {
      if (ch.rawText.trim()) next.add(ch.id);
    }
    setSelectedChapterIds(next);
  };

  const invertVisibleSelection = () => {
    setSelectedChapterIds((prev) => {
      const next = new Set(prev);
      for (const ch of displayedChapters) {
        if (!ch.rawText.trim()) continue;
        if (next.has(ch.id)) next.delete(ch.id);
        else next.add(ch.id);
      }
      return next;
    });
  };

  const applyRangeSelection = (mode: 'replace' | 'add' | 'remove') => {
    setErrorMsg(null);
    const res = matchChaptersByRange(novel.chapters, rangeInput, {
      onlyWithRaw: true,
      onlyUntranslated: rangeOnlyUntranslated,
    });
    if (!res.valid) {
      setErrorMsg(res.error || 'Khoảng chương chưa hợp lệ.');
      return;
    }
    if (res.matchedIds.length === 0) {
      setNotice('Không có chương nào có bản Raw phù hợp với khoảng vừa nhập.');
      return;
    }

    setSelectedChapterIds((prev) => {
      const next = mode === 'replace' ? new Set<string>() : new Set(prev);
      if (mode === 'remove') {
        for (const id of res.matchedIds) next.delete(id);
      } else {
        for (const id of res.matchedIds) next.add(id);
      }
      return next;
    });

    const actionText =
      mode === 'replace'
        ? `Đã chọn ${res.matchedIds.length} chương`
        : mode === 'add'
        ? `Đã chọn thêm ${res.matchedIds.length} chương`
        : `Đã bỏ chọn ${res.matchedIds.length} chương`;
    setNotice(`${actionText} theo khoảng "${rangeInput.trim()}".`);
  };

  const handleToggleSortDirection = () => {
    setSortMode((prev) => {
      switch (prev) {
        case 'number_asc':
          return 'number_desc';
        case 'number_desc':
          return 'number_asc';
        case 'title_asc':
          return 'title_desc';
        case 'title_desc':
          return 'title_asc';
        case 'raw_desc':
          return 'raw_asc';
        case 'raw_asc':
          return 'raw_desc';
        default:
          return 'number_desc';
      }
    });
  };

  const handleToggleChapterClick = (id: string, shiftKey: boolean) => {
    if (shiftKey && lastClickedChapterIdRef.current) {
      const anchorIdx = displayedChapters.findIndex((c) => c.id === lastClickedChapterIdRef.current);
      const currentIdx = displayedChapters.findIndex((c) => c.id === id);
      if (anchorIdx >= 0 && currentIdx >= 0) {
        const [lo, hi] = anchorIdx <= currentIdx ? [anchorIdx, currentIdx] : [currentIdx, anchorIdx];
        setSelectedChapterIds((prev) => {
          const next = new Set(prev);
          const shouldSelect = !prev.has(id);
          for (let i = lo; i <= hi; i++) {
            const target = displayedChapters[i];
            if (!target.rawText.trim()) continue;
            if (shouldSelect) next.add(target.id);
            else next.delete(target.id);
          }
          return next;
        });
        lastClickedChapterIdRef.current = id;
        return;
      }
    }

    lastClickedChapterIdRef.current = id;
    setSelectedChapterIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBulkFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const pieces: string[] = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const text = await f.text();
      const hasHeader =
        /^(第[0-9一二三四五六七八九十百千万零两]+[章回节卷]|Chương\s+\d+|Chapter\s+\d+)/im.test(
          text
        );
      if (!hasHeader) {
        const cleanName = f.name.replace(/\.[^.]+$/, '');
        pieces.push(`Chương ${novel.chapters.length + i + 1}: ${cleanName}\n${text}`);
      } else {
        pieces.push(text);
      }
    }
    setBulkRawText((prev) => (prev ? `${prev}\n\n${pieces.join('\n\n')}` : pieces.join('\n\n')));
  };

  const parsedBulkChapters = useMemo(() => {
    if (!bulkRawText.trim()) return [];
    const maxNum = novel.chapters.reduce((m, c) => Math.max(m, c.number), 0);
    return splitMultiChapterRawText(bulkRawText, maxNum + 1);
  }, [bulkRawText, novel.chapters]);

  const handleConfirmBulkImport = () => {
    if (parsedBulkChapters.length === 0) return;
    onAppendBulkChapters(novel.id, parsedBulkChapters);
    setBulkRawText('');
    setShowBulkImporter(false);
    setNotice(`Đã nhập thêm ${parsedBulkChapters.length} chương Raw vào "${novel.title}".`);
  };

  const repairLeftoverParagraphs = async (
    translatedText: string,
    opts?: {
      glossaryOverride?: GlossaryEntry[];
      preferredSlot?: AIModelSlot;
      startIndexOffset?: number;
    }
  ): Promise<string> => {
    const activeGlossary = opts?.glossaryOverride || scopedGlossary;
    const scan = scanLeftoverHanzi(translatedText, false, activeGlossary);
    if (scan.stats.hanziOccurrences === 0) return translatedText;

    const affectedLines = Array.from(
      new Set(scan.matches.filter((m) => m.kind !== 'punctuation').map((m) => m.paragraphIndex))
    ).slice(0, 15);
    if (affectedLines.length === 0) return translatedText;

    let working = translatedText;
    const initialLines = working.split('\n');
    const findNearestIn = (lines: string[], pIdx: number, dir: -1 | 1): string => {
      let j = pIdx + dir;
      while (j >= 0 && j < lines.length) {
        if (lines[j].trim()) return lines[j].trim();
        j += dir;
      }
      return '';
    };

    const batchItems = affectedLines
      .map((pIdx) => {
        const target = initialLines[pIdx] ?? '';
        if (!target.trim()) return null;
        if (scanLeftoverHanzi(target, false).stats.hanziOccurrences === 0) return null;
        return {
          paragraphIndex: pIdx,
          prevParagraph: findNearestIn(initialLines, pIdx, -1),
          targetParagraph: stripParentheticalHanziNotes(target),
          nextParagraph: findNearestIn(initialLines, pIdx, 1),
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    if (batchItems.length === 0) return translatedText;

    const fallbackPending: typeof batchItems = [];

    // Primary path: pack ALL leftover paragraphs of this chapter into 1 single AI request!
    if (batchItems.length >= 2 && !cancelRef.current) {
      try {
        const { systemInstruction, prompt } = buildBatchedParagraphRepairPrompt({
          items: batchItems,
          glossary: activeGlossary,
        });
        const res = await runAICompletion(prompt, systemInstruction, aiConfig, forwardKeyAttempts, {
          preferredSlot: opts?.preferredSlot,
          startIndexOffset: opts?.startIndexOffset,
        });
        setBatchTokenStats((prev) => ({
          inputTokens: prev.inputTokens + estimateTokens(prompt + systemInstruction, true),
          outputTokens: prev.outputTokens + estimateTokens(res.text, false),
          calls: prev.calls + 1,
        }));
        const parsedMap = parseBatchedParagraphRepairResponse(res.text, batchItems.length);
        batchItems.forEach((item, idx) => {
          const rawFixed = parsedMap.get(idx);
          if (!rawFixed) {
            fallbackPending.push(item);
            return;
          }
          const cleanedPara = normalizeCjkPunctuation(stripParentheticalHanziNotes(rawFixed));
          if (cleanedPara) {
            working = replaceParagraphAtLine(working, item.paragraphIndex, cleanedPara);
          } else {
            fallbackPending.push(item);
          }
        });
      } catch {
        fallbackPending.push(...batchItems);
      }
    } else {
      fallbackPending.push(...batchItems);
    }

    // Fallback: only repair paragraphs missed by the batched request (max 6 extra calls).
    for (const item of fallbackPending.slice(0, 6)) {
      if (cancelRef.current) break;
      const lines = working.split('\n');
      const target = lines[item.paragraphIndex] ?? '';
      if (!target.trim()) continue;
      if (scanLeftoverHanzi(target, false).stats.hanziOccurrences === 0) continue;

      const { systemInstruction, prompt } = buildContextualParagraphRepairPrompt({
        prevParagraph: findNearestIn(lines, item.paragraphIndex, -1),
        targetParagraph: stripParentheticalHanziNotes(target),
        nextParagraph: findNearestIn(lines, item.paragraphIndex, 1),
        glossary: activeGlossary,
      });

      const res = await runAICompletion(prompt, systemInstruction, aiConfig, forwardKeyAttempts, {
        preferredSlot: opts?.preferredSlot,
        startIndexOffset: opts?.startIndexOffset,
      });
      setBatchTokenStats((prev) => ({
        inputTokens: prev.inputTokens + estimateTokens(prompt + systemInstruction, true),
        outputTokens: prev.outputTokens + estimateTokens(res.text, false),
        calls: prev.calls + 1,
      }));
      let cleanedPara = res.text
        .trim()
        .replace(/^\[ĐOẠN CẦN SỬA\]\s*/i, '')
        .replace(/^```[\w]*\n?/i, '')
        .replace(/\n?```$/i, '')
        .trim();
      cleanedPara = normalizeCjkPunctuation(stripParentheticalHanziNotes(cleanedPara));
      if (cleanedPara) {
        working = replaceParagraphAtLine(working, item.paragraphIndex, cleanedPara);
      }
    }

    return working;
  };

  const handleStartBatchTranslation = async (overrideChapterIds?: string[]) => {
    const targetIdSet = overrideChapterIds ? new Set(overrideChapterIds) : selectedChapterIds;
    const queue = sortedChapters.filter(
      (c) => targetIdSet.has(c.id) && c.rawText.trim().length > 0
    );
    if (queue.length === 0) {
      setErrorMsg('Hãy tick chọn ít nhất một chương có bản gốc tiếng Trung (Raw) để dịch.');
      return;
    }

    cancelRef.current = false;
    setErrorMsg(null);
    setNotice(null);
    setChapterErrors({});
    setBatchTokenStats({ inputTokens: 0, outputTokens: 0, calls: 0 });
    setKeyRotationLogs([]);

    const startedAt = Date.now();
    let successCount = 0;
    let failedCount = 0;
    let stoppedByError = false;
    const contextLen = currentProfile.contextChars || 800;
    const latestTranslatedMap = new Map<string, string>(
      novel.chapters.map((c) => [c.id, c.translatedText])
    );
    const latestTitleMap = new Map<string, string>(
      novel.chapters.map((c) => [c.id, c.title])
    );
    let workingNovelTitle = novel.title;
    let workingNovelChineseTitle = novel.chineseTitle;
    let pendingFlushCount = 0;
    let syncInFlight = false;
    let bibleWavesUpdated = 0;
    const activeWorkersMap = new Map<number, ActiveWorkerSnapshot>();

    const useHybridNow = hybridPoolEnabled && canUseHybridPool;
    const indexSlot: AIModelSlot = {
      provider: 'index_translate',
      model:
        aiConfig.primarySlot.provider === 'index_translate'
          ? aiConfig.primarySlot.model
          : aiConfig.secondarySlot?.provider === 'index_translate'
          ? aiConfig.secondarySlot.model
          : aiConfig.indexTranslate?.model || DEFAULT_INDEX_TRANSLATE_MODEL,
    };
    const geminiSlot: AIModelSlot = {
      provider: 'gemini',
      model:
        aiConfig.primarySlot.provider === 'gemini'
          ? aiConfig.primarySlot.model
          : aiConfig.secondarySlot?.provider === 'gemini'
          ? aiConfig.secondarySlot.model
          : aiConfig.geminiModel || 'gemini-4-hydrogen',
    };

    const targetWorkerCount = Math.max(1, Math.min(6, concurrency, queue.length));
    let effectiveWorkerLimit = targetWorkerCount;
    let consecutiveTransient = 0;
    let consecutiveClean = 0;
    let adaptiveNote: string | undefined;
    let preScannedCount = 0;
    let repairPendingCount = 0;

    const activeRefSample = resolveReferenceStyleSample(novels, currentProfile);

    let cpPending = queue.map((c) => c.id);
    const cpCompleted: string[] = [];
    const cpFailed: string[] = [];
    saveCheckpoint({
      novelId: novel.id,
      novelTitle: novel.title,
      pendingChapterIds: cpPending,
      completedChapterIds: cpCompleted,
      failedChapterIds: cpFailed,
      totalCount: queue.length,
      delayMs: delayBetweenChaptersMs,
      updatedAt: startedAt,
    });

    const initialSteps = queue.map((ch) => ({
      id: ch.id,
      title: ch.title,
      status: 'pending' as const,
    }));

    const syncProgressWorkers = () => {
      setBatchProgress((prev) =>
        prev
          ? {
              ...prev,
              activeWorkers: Array.from(activeWorkersMap.values()).sort(
                (a, b) => a.workerId - b.workerId
              ),
              effectiveWorkers: effectiveWorkerLimit,
              targetWorkers: targetWorkerCount,
              adaptiveNote,
              repairPending: repairPendingCount,
              preScannedCount,
              bibleWavesUpdated,
            }
          : prev
      );
    };

    const flushAutoSync = (force = false) => {
      if (!autoSyncAfterBatch || !onAutoSyncNovel || syncInFlight) return;
      if (!force && pendingFlushCount < 4) return;
      if (pendingFlushCount === 0) return;
      const flushed = pendingFlushCount;
      pendingFlushCount = 0;
      syncInFlight = true;
      const snapshot: Novel = {
        ...novel,
        title: workingNovelTitle,
        chineseTitle: workingNovelChineseTitle,
        updatedAt: Date.now(),
        chapters: novel.chapters.map((c) => {
          const nextText = latestTranslatedMap.get(c.id);
          const nextTitle = latestTitleMap.get(c.id);
          if (nextText === undefined && nextTitle === undefined) return c;
          return {
            ...c,
            ...(nextText !== undefined ? { translatedText: nextText } : {}),
            ...(nextTitle !== undefined ? { title: nextTitle } : {}),
          };
        }),
      };
      setAutoSyncBanner({
        status: 'syncing',
        message: force
          ? `Đang đồng bộ delta ${flushed} chương cuối lên Supabase ở nền...`
          : `Đang gom & đồng bộ nền (${successCount}/${queue.length} chương đã xong)...`,
      });
      void onAutoSyncNovel(novel.id, snapshot)
        .then((res) => {
          setAutoSyncBanner({
            status: res.ok ? 'ok' : 'error',
            message: res.message,
          });
        })
        .catch(() => {})
        .finally(() => {
          syncInFlight = false;
        });
    };

    const providerBanner = useHybridNow
      ? `LAI: INDEX-TRANSLATE + GEMINI (${geminiSlot.model})`
      : `${aiConfig.primarySlot.provider.toUpperCase()} (${aiConfig.primarySlot.model})`;

    setBatchProgress({
      phase: preScanTermsBeforeBatch && queue.length >= 2 ? 'prescan' : 'translating',
      done: 0,
      failed: 0,
      total: queue.length,
      currentChapterIndex: 0,
      currentChapterId: queue[0].id,
      currentChapterTitle: queue[0].title,
      currentChunk: 1,
      totalChunks: 1,
      statusDetail:
        preScanTermsBeforeBatch && queue.length >= 2
          ? 'Đang quét nhanh thuật ngữ & tên riêng của cụm chương đầu...'
          : undefined,
      providerLabel: providerBanner,
      startedAt,
      activeWorkers: [],
      effectiveWorkers: effectiveWorkerLimit,
      targetWorkers: targetWorkerCount,
      repairPending: 0,
      preScannedCount: 0,
      bibleWavesUpdated: 0,
      steps: initialSteps,
    });

    // Phase 0: Auto-translate novel title if still Chinese / Pinyin from raw warehouse
    if (needsNovelTitleTranslation(novel) && !cancelRef.current) {
      try {
        const validZh =
          novel.chineseTitle && hasCjkChars(novel.chineseTitle) && !isChapterTitleLike(novel.chineseTitle)
            ? novel.chineseTitle.trim()
            : '';
        const sourceZh =
          validZh || (hasCjkChars(novel.title) && !isChapterTitleLike(novel.title) ? novel.title : '');
        const ntPrompt = buildNovelTitleTranslationPrompt({
          chineseTitle: sourceZh,
          currentTitle: novel.title,
          novelSlug: novel.novelSlug,
          synopsis: novel.synopsis,
          glossary: scopedGlossary,
        });
        const ntRes = await runAICompletion(
          ntPrompt.prompt,
          ntPrompt.systemInstruction,
          aiConfig,
          forwardKeyAttempts,
          useHybridNow ? { preferredSlot: geminiSlot } : undefined
        );
        const cleanedNovelTitle = normalizeTranslatedNovelTitle(ntRes.text);
        if (cleanedNovelTitle && !hasCjkChars(cleanedNovelTitle) && !isChapterTitleLike(cleanedNovelTitle)) {
          const preservedZh = validZh
            ? validZh
            : hasCjkChars(novel.title) && !isChapterTitleLike(novel.title)
            ? novel.title
            : '';
          workingNovelTitle = cleanedNovelTitle;
          workingNovelChineseTitle = preservedZh;
          onUpdateNovelTitle?.(novel.id, cleanedNovelTitle, preservedZh);
          setNotice(`Đã dịch tên truyện: "${novel.title}" → "${cleanedNovelTitle}"`);
        }
      } catch {
        // Non-fatal: continue translating chapters even if novel title call fails
      }
    }

    // Phase 1: Batch Glossary Pre-scan (locks terminology before parallel workers fan out)
    let batchGlossary: GlossaryEntry[] = scopedGlossary;
    if (preScanTermsBeforeBatch && queue.length >= 2 && !cancelRef.current) {
      try {
        const sampleChapters = queue.slice(0, Math.min(6, queue.length));
        const perChapterBudget = Math.max(900, Math.floor(7500 / sampleChapters.length));
        const rawExcerpt = sampleChapters
          .map((c) => `### ${c.title}\n${c.rawText.trim().slice(0, perChapterBudget)}`)
          .join('\n\n');
        const { systemInstruction, prompt } = buildRawTermExtractionPrompt(
          rawExcerpt,
          scopedGlossary,
          novel.title
        );
        const scanSlot = useHybridNow ? geminiSlot : undefined;
        const scanRes = await runAICompletion(
          prompt,
          systemInstruction,
          aiConfig,
          forwardKeyAttempts,
          scanSlot ? { preferredSlot: scanSlot } : undefined
        );
        setBatchTokenStats((prev) => ({
          inputTokens: prev.inputTokens + estimateTokens(prompt + systemInstruction, true),
          outputTokens: prev.outputTokens + estimateTokens(scanRes.text, false),
          calls: prev.calls + 1,
        }));
        const parsedTerms = parseRawTermExtractionResponse(scanRes.text);
        if (parsedTerms.length > 0) {
          const existingSet = new Set(scopedGlossary.map((g) => g.hanzi.trim()));
          const tempEntries: GlossaryEntry[] = [];
          for (const t of parsedTerms) {
            const h = t.hanzi.trim();
            const v = t.vietnamese.trim();
            if (!h || !v || existingSet.has(h)) continue;
            existingSet.add(h);
            tempEntries.push({
              id: `prescan-${Date.now()}-${tempEntries.length}`,
              hanzi: h,
              vietnamese: v,
              category: t.category,
              novelId: novel.id,
            });
          }
          if (tempEntries.length > 0) {
            preScannedCount = tempEntries.length;
            batchGlossary = [...scopedGlossary, ...tempEntries];
            setExtractedTerms(parsedTerms.map((item) => ({ ...item, selected: true })));
            setShowExtractedPanel(true);
          }
        }
      } catch {
        // Non-fatal: continue parallel translation with existing glossary
      }
    }

    const isTransientError = (err: unknown): boolean => {
      const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
      return (
        msg.includes('429') ||
        msg.includes('503') ||
        msg.includes('502') ||
        msg.includes('504') ||
        msg.includes('quota') ||
        msg.includes('rate limit') ||
        msg.includes('temporarily unavailable') ||
        msg.includes('overloaded') ||
        msg.includes('timeout') ||
        msg.includes('quá thời gian') ||
        msg.includes('failed to fetch') ||
        msg.includes('network')
      );
    };

    const callWithRetry = async (
      prompt: string,
      systemInstruction: string,
      aiOpts: AICompletionOptions,
      onRetryNotice?: (msg: string) => void,
      retryOpts?: { breakOnTimeout?: boolean }
    ) => {
      let lastErr: unknown = null;
      for (let attempt = 0; attempt <= 2; attempt++) {
        if (cancelRef.current) return null;
        try {
          const out = await runAICompletion(
            prompt,
            systemInstruction,
            aiConfig,
            forwardKeyAttempts,
            aiOpts
          );
          consecutiveTransient = 0;
          consecutiveClean++;
          if (
            adaptiveThrottleEnabled &&
            effectiveWorkerLimit < targetWorkerCount &&
            consecutiveClean >= 4
          ) {
            effectiveWorkerLimit = Math.min(targetWorkerCount, effectiveWorkerLimit + 1);
            consecutiveClean = 0;
            adaptiveNote =
              effectiveWorkerLimit < targetWorkerCount
                ? `Đang tăng nhịp: ${effectiveWorkerLimit}/${targetWorkerCount} luồng`
                : undefined;
            syncProgressWorkers();
          }
          return out;
        } catch (err) {
          lastErr = err;
          if (isTransientError(err)) {
            consecutiveClean = 0;
            consecutiveTransient++;
            if (adaptiveThrottleEnabled && effectiveWorkerLimit > 1 && consecutiveTransient >= 2) {
              effectiveWorkerLimit = Math.max(1, Math.floor(effectiveWorkerLimit / 2));
              consecutiveTransient = 0;
              adaptiveNote = `Gặp 429/503 — tự hạ còn ${effectiveWorkerLimit}/${targetWorkerCount} luồng`;
              syncProgressWorkers();
            }
          }
          if (retryOpts?.breakOnTimeout && isTimeoutError(err)) {
            throw err;
          }
          if (attempt < 2 && isTransientError(err) && !cancelRef.current) {
            const waitMs = attempt === 0 ? 3000 : 6000;
            onRetryNotice?.(`Lỗi tạm thời, thử lại ${attempt + 1}/2 (${waitMs / 1000}s)...`);
            let waited = 0;
            while (waited < waitMs && !cancelRef.current) {
              await new Promise((resolve) => window.setTimeout(resolve, 200));
              waited += 200;
            }
            continue;
          }
          throw err;
        }
      }
      throw lastErr instanceof Error ? lastErr : new Error('Không thể gọi AI cho đoạn này.');
    };

    const pickWorkerSlot = (workerId: number): AIModelSlot | undefined => {
      if (!useHybridNow) return undefined;
      // Assign up to 2 lanes to Index-Translate (vLLM continuous batching handles parallel short chunks well)
      const indexCap = Math.min(2, Math.max(1, Math.floor(targetWorkerCount / 2)));
      return workerId <= indexCap ? indexSlot : geminiSlot;
    };

    // Wave-based Story Bible queue (non-blocking, runs 1 update every 5 completed chapters)
    const waveBibleExcerpts: Array<{ title: string; text: string }> = [];
    let bibleUpdatePromise: Promise<void> | null = null;
    const triggerWaveStoryBible = (force = false) => {
      if (!currentProfile.autoUpdateStoryBible || cancelRef.current) return;
      if (bibleUpdatePromise) return;
      if (!force && waveBibleExcerpts.length < 5) return;
      if (waveBibleExcerpts.length === 0) return;

      const batchItems = waveBibleExcerpts.splice(0, waveBibleExcerpts.length);
      const latestItem = batchItems[batchItems.length - 1];
      const combinedExcerpt = batchItems
        .map((it) => `--- ${it.title} ---\n${it.text.slice(0, 1200)}`)
        .join('\n\n')
        .slice(0, 5200);

      bibleUpdatePromise = (async () => {
        try {
          const biblePrompt = buildStoryBibleUpdatePrompt({
            novelTitle: novel.title,
            previousBible: rollingBibleRef.current || currentProfile.storyBible || '',
            chapterTitle:
              batchItems.length > 1
                ? `${batchItems[0].title} → ${latestItem.title}`
                : latestItem.title,
            chapterExcerpt: combinedExcerpt,
          });
          const bibleRes = await runAICompletion(
            biblePrompt.prompt,
            biblePrompt.systemInstruction,
            aiConfig,
            forwardKeyAttempts,
            useHybridNow ? { preferredSlot: geminiSlot } : undefined
          );
          const nextBible = bibleRes.text.trim();
          if (nextBible) {
            rollingBibleRef.current = nextBible;
            updateCurrentProfile({ storyBible: nextBible });
            bibleWavesUpdated++;
            syncProgressWorkers();
          }
        } catch {
          // ignore non-fatal Story Bible update errors so batch keeps running
        } finally {
          bibleUpdatePromise = null;
        }
      })();
    };

    // Decoupled background leftover-Hanzi repair queue
    type RepairTask = { ch: Chapter; text: string; startedAt: number; translatedTitle?: string };
    const repairQueue: RepairTask[] = [];
    let allTranslationWorkersDone = false;

    const finalizeChapterResult = (
      ch: Chapter,
      finalText: string,
      chStartedAt: number,
      translatedTitle?: string
    ) => {
      const effectiveTitle = translatedTitle || ch.title;
      const finalLeftover = scanLeftoverHanzi(finalText, false).stats.hanziOccurrences;
      onUpdateChapterTranslation(novel.id, ch.id, finalText, translatedTitle);
      latestTranslatedMap.set(ch.id, finalText);
      if (translatedTitle) {
        latestTitleMap.set(ch.id, translatedTitle);
      }
      pendingFlushCount++;
      flushAutoSync(false);

      setLastPreview({
        chapterId: ch.id,
        title: effectiveTitle,
        rawText: ch.rawText,
        translatedText: finalText,
        leftoverCount: finalLeftover,
      });
      setSuggestedTerms([]);
      successCount++;
      cpPending = cpPending.filter((id) => id !== ch.id);
      if (!cpCompleted.includes(ch.id)) cpCompleted.push(ch.id);
      saveCheckpoint({
        novelId: novel.id,
        novelTitle: workingNovelTitle,
        pendingChapterIds: cpPending,
        completedChapterIds: cpCompleted,
        failedChapterIds: cpFailed,
        totalCount: queue.length,
        delayMs: delayBetweenChaptersMs,
        updatedAt: Date.now(),
      });

      const chDuration = Date.now() - chStartedAt;
      setBatchProgress((prev) =>
        prev
          ? {
              ...prev,
              done: successCount,
              repairPending: repairPendingCount,
              steps: prev.steps.map((s) =>
                s.id === ch.id
                  ? { ...s, title: effectiveTitle, status: 'done', durationMs: chDuration }
                  : s
              ),
            }
          : prev
      );

      waveBibleExcerpts.push({ title: effectiveTitle, text: finalText });
      triggerWaveStoryBible(false);
    };

    const runRepairWorker = async (repairWorkerId: number) => {
      while (!cancelRef.current) {
        const task = repairQueue.shift();
        if (!task) {
          if (allTranslationWorkersDone) break;
          await new Promise((resolve) => window.setTimeout(resolve, 180));
          continue;
        }
        const workerKey = 100 + repairWorkerId;
        activeWorkersMap.set(workerKey, {
          workerId: workerKey,
          chapterId: task.ch.id,
          chapterTitle: task.ch.title,
          providerLabel: useHybridNow ? `GEMINI (Vá Hán)` : 'Vá Hán',
          chunk: 1,
          totalChunks: 1,
          stage: 'repairing',
        });
        syncProgressWorkers();
        try {
          const repaired = await repairLeftoverParagraphs(task.text, {
            glossaryOverride: batchGlossary,
            preferredSlot: useHybridNow ? geminiSlot : undefined,
            startIndexOffset: repairWorkerId,
          });
          finalizeChapterResult(task.ch, repaired, task.startedAt, task.translatedTitle);
        } catch {
          // Keep draft translation if background repair encounters an error
          finalizeChapterResult(task.ch, task.text, task.startedAt, task.translatedTitle);
        } finally {
          repairPendingCount = Math.max(0, repairPendingCount - 1);
          activeWorkersMap.delete(workerKey);
          syncProgressWorkers();
        }
      }
    };

    const useAsyncRepair =
      Boolean(currentProfile.autoRepairLeftover) && asyncRepairQueueEnabled && queue.length >= 2;
    const repairWorkerPromises = useAsyncRepair
      ? Array.from({ length: Math.min(2, Math.max(1, targetWorkerCount)) }, (_, idx) =>
          runRepairWorker(idx + 1)
        )
      : [];

    setBatchProgress((prev) =>
      prev
        ? {
            ...prev,
            phase: 'translating',
            statusDetail:
              preScannedCount > 0
                ? `Đã khóa tạm ${preScannedCount} thuật ngữ mới trước khi dịch song song`
                : undefined,
            preScannedCount,
          }
        : prev
    );

    let nextCursor = 0;
    let activeTranslationCount = 0;
    const retrySingleQueue: Array<{ ch: Chapter; idx: number }> = [];
    const MAX_PACK_CHAPTERS = 3;
    const MAX_PACK_RAW_CHARS = 7500;
    const MAX_SINGLE_PACK_CHAPTER_CHARS = 4500;

    const cleanChapterRaw = (chapterItem: Chapter) =>
      preCleanRaw
        ? cleanRawNovelText(chapterItem.rawText, {
            stripAds: true,
            removeDuplicateTitle: chapterItem.title,
            fixSpacing: true,
          }).cleanedText || chapterItem.rawText
        : chapterItem.rawText;

    const runWorker = async (workerId: number) => {
      while (true) {
        if (cancelRef.current || stoppedByError) break;

        // Respect AIMD dynamic concurrency ceiling (always allow at least 1 worker to proceed)
        if (activeTranslationCount >= effectiveWorkerLimit && activeTranslationCount > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 160));
          continue;
        }

        const workerSlot = pickWorkerSlot(workerId);
        const workerProviderLabel = workerSlot
          ? `${workerSlot.provider.toUpperCase()} (${workerSlot.model})`
          : `${aiConfig.primarySlot.provider.toUpperCase()} (${aiConfig.primarySlot.model})`;
        const activeProviderForWorker = workerSlot?.provider || aiConfig.primarySlot.provider;

        let retryEntry: { ch: Chapter; idx: number } | undefined;
        let i = -1;
        let packEntries: Array<{ ch: Chapter; idx: number; preparedRaw: string }> = [];

        if (retrySingleQueue.length > 0) {
          retryEntry = retrySingleQueue.shift()!;
          i = retryEntry.idx;
        } else {
          i = nextCursor++;
          if (i >= queue.length) break;

          // Optional Batch Pack for short consecutive chapters on Gemini (3 ch / 7.5k) and Xingchi (2 ch / 5.2k).
          if (
            batchPackEnabled &&
            (activeProviderForWorker === 'gemini' || activeProviderForWorker === 'xingchi')
          ) {
            const isXingchiPack = activeProviderForWorker === 'xingchi';
            const packMaxChapters = isXingchiPack ? 2 : MAX_PACK_CHAPTERS;
            const packMaxRawChars = isXingchiPack ? 5200 : MAX_PACK_RAW_CHARS;
            const packSingleMaxChars = isXingchiPack ? 3200 : MAX_SINGLE_PACK_CHAPTER_CHARS;
            const firstCh = queue[i];
            const firstRaw = cleanChapterRaw(firstCh);
            if (firstRaw.length <= packSingleMaxChars && nextCursor < queue.length) {
              packEntries = [{ ch: firstCh, idx: i, preparedRaw: firstRaw }];
              let totalChars = firstRaw.length;
              while (packEntries.length < packMaxChapters && nextCursor < queue.length) {
                const candidateCh = queue[nextCursor];
                const candidateRaw = cleanChapterRaw(candidateCh);
                if (
                  candidateRaw.length > packSingleMaxChars ||
                  totalChars + candidateRaw.length > packMaxRawChars
                ) {
                  break;
                }
                const claimedIdx = nextCursor++;
                packEntries.push({ ch: candidateCh, idx: claimedIdx, preparedRaw: candidateRaw });
                totalChars += candidateRaw.length;
              }
            }
          }
        }

        activeTranslationCount++;

        // Execute Batch Pack if 2–3 short chapters were grouped together
        if (packEntries.length >= 2) {
          const packStartedAt = Date.now();
          const packLabel = `Gộp ${packEntries.length} chương (#${packEntries[0].ch.number}–${packEntries[packEntries.length - 1].ch.number})`;
          try {
            const packInputs: PackedChapterInput[] = packEntries.map((entry) => ({
              id: entry.ch.id,
              number: entry.ch.number,
              title: entry.ch.title,
              rawText: entry.preparedRaw,
              translateTitle: hasNonVietnameseChapterTitle(entry.ch.title),
            }));

            let predecessorContext = '';
            if (useContinuity) {
              predecessorContext =
                findChronologicalPredecessorContext(
                  novel.chapters,
                  packEntries[0].ch.id,
                  latestTranslatedMap,
                  contextLen
                ) ||
                findChronologicalPredecessorRawTail(
                  novel.chapters,
                  packEntries[0].ch.id,
                  Math.min(600, contextLen)
                );
            }

            const { systemInstruction, prompt } = buildPackedChaptersPrompt(
              packInputs,
              batchGlossary,
              currentProfile.style,
              {
                customRules: currentProfile.customRules,
                characterVoices: currentProfile.characterVoices,
                characterPairs: currentProfile.characterPairs,
                storyBible: rollingBibleRef.current || currentProfile.storyBible,
                pronounMode: currentProfile.pronounMode,
                hanVietLevel: currentProfile.hanVietLevel,
                pacingMode: currentProfile.pacingMode,
                previousContext: useContinuity ? predecessorContext : undefined,
                compactMode: smartCompactPrompt,
              }
            );

            activeWorkersMap.set(workerId, {
              workerId,
              chapterId: packEntries[0].ch.id,
              chapterTitle: packLabel,
              providerLabel: workerProviderLabel,
              chunk: 1,
              totalChunks: 1,
              stage: 'translating',
              note: `Batch Pack ×${packEntries.length}`,
            });
            const packIdSet = new Set(packEntries.map((e) => e.ch.id));
            setBatchProgress((prev) =>
              prev
                ? {
                    ...prev,
                    phase: 'translating',
                    done: successCount,
                    failed: failedCount,
                    currentChapterIndex: packEntries[0].idx,
                    currentChapterId: packEntries[0].ch.id,
                    currentChapterTitle: packLabel,
                    currentChunk: 1,
                    totalChunks: 1,
                    activeWorkers: Array.from(activeWorkersMap.values()).sort(
                      (a, b) => a.workerId - b.workerId
                    ),
                    effectiveWorkers: effectiveWorkerLimit,
                    targetWorkers: targetWorkerCount,
                    adaptiveNote,
                    steps: prev.steps.map((s) =>
                      packIdSet.has(s.id) ? { ...s, status: 'running' } : s
                    ),
                  }
                : prev
            );

            const res = await callWithRetry(
              prompt,
              systemInstruction,
              {
                preferredSlot: workerSlot,
                startIndexOffset: workerId - 1,
              },
              (retryMsg) => {
                activeWorkersMap.set(workerId, {
                  workerId,
                  chapterId: packEntries[0].ch.id,
                  chapterTitle: packLabel,
                  providerLabel: workerProviderLabel,
                  chunk: 1,
                  totalChunks: 1,
                  stage: 'retrying',
                  note: retryMsg,
                });
                syncProgressWorkers();
              },
              { breakOnTimeout: true }
            );

            if (!res) {
              // Cancelled or aborted — exit cleanly
              break;
            }

            setBatchTokenStats((prev) => ({
              inputTokens: prev.inputTokens + estimateTokens(prompt + systemInstruction, true),
              outputTokens: prev.outputTokens + estimateTokens(res.text, false),
              calls: prev.calls + 1,
            }));

            const parsedBlocks = parsePackedChaptersResponse(res.text, packEntries.length);
            const usedLabel = `${res.provider.toUpperCase()} (${res.model}${
              res.usedFallback ? ' · dự phòng' : ''
            })`;
            setBatchProgress((prev) => (prev ? { ...prev, providerLabel: usedLabel } : prev));

            for (let pIdx = 0; pIdx < packEntries.length; pIdx++) {
              const entry = packEntries[pIdx];
              const block = parsedBlocks[pIdx];
              // Safety check: if a chapter block is missing or suspiciously truncated (<35% of raw length),
              // re-queue it for standard single-chapter translation so quality never drops!
              if (!block || block.trim().length < Math.max(80, Math.floor(entry.preparedRaw.length * 0.35))) {
                retrySingleQueue.push({ ch: entry.ch, idx: entry.idx });
                continue;
              }
              let body = block.trim();
              let translatedTitle: string | undefined;
              const shouldTranslateTitle = hasNonVietnameseChapterTitle(entry.ch.title);
              if (shouldTranslateTitle) {
                const extracted = extractTranslatedChapterTitle(body, entry.ch.number);
                body = extracted.body;
                if (extracted.title) translatedTitle = extracted.title;
              }
              if (autoPostClean) {
                body = normalizeCjkPunctuation(stripParentheticalHanziNotes(body));
              }
              if (shouldTranslateTitle && !translatedTitle && !cancelRef.current) {
                try {
                  const ctPrompt = buildChapterTitleTranslationPrompt({
                    chapterNumber: entry.ch.number,
                    rawTitle: entry.ch.title,
                    glossary: batchGlossary,
                  });
                  const ctRes = await callWithRetry(ctPrompt.prompt, ctPrompt.systemInstruction, {
                    preferredSlot: workerSlot,
                    startIndexOffset: workerId - 1,
                  });
                  if (ctRes?.text) {
                    setBatchTokenStats((prev) => ({
                      inputTokens: prev.inputTokens + estimateTokens(ctPrompt.prompt + ctPrompt.systemInstruction, true),
                      outputTokens: prev.outputTokens + estimateTokens(ctRes.text, false),
                      calls: prev.calls + 1,
                    }));
                    const fallbackTitle = normalizeTranslatedChapterTitle(ctRes.text, entry.ch.number);
                    if (fallbackTitle && !hasCjkChars(fallbackTitle)) {
                      translatedTitle = fallbackTitle;
                    }
                  }
                } catch {
                  // non-fatal title fallback
                }
              }

              const initialLeftover = currentProfile.autoRepairLeftover
                ? scanLeftoverHanzi(body, false).stats.hanziOccurrences
                : 0;
              if (currentProfile.autoRepairLeftover && initialLeftover > 0) {
                if (useAsyncRepair) {
                  onUpdateChapterTranslation(novel.id, entry.ch.id, body, translatedTitle);
                  latestTranslatedMap.set(entry.ch.id, body);
                  if (translatedTitle) latestTitleMap.set(entry.ch.id, translatedTitle);
                  repairPendingCount++;
                  repairQueue.push({
                    ch: entry.ch,
                    text: body,
                    startedAt: packStartedAt,
                    translatedTitle,
                  });
                  continue;
                }
                body = await repairLeftoverParagraphs(body, {
                  glossaryOverride: batchGlossary,
                  preferredSlot: useHybridNow ? geminiSlot : undefined,
                  startIndexOffset: workerId - 1,
                });
              }

              finalizeChapterResult(entry.ch, body, packStartedAt, translatedTitle);
            }
            if (
              activeProviderForWorker === 'xingchi' &&
              nextCursor < queue.length &&
              !cancelRef.current &&
              !stoppedByError
            ) {
              const packCooldownMs = Math.max(delayBetweenChaptersMs, 800 + Math.floor(Math.random() * 600));
              let waited = 0;
              while (waited < packCooldownMs && !cancelRef.current && !stoppedByError) {
                const stepMs = Math.min(120, packCooldownMs - waited);
                await new Promise((resolve) => window.setTimeout(resolve, stepMs));
                waited += stepMs;
              }
            }
          } catch {
            // If pack call fails or times out, transparently re-queue all chapters for single-chapter mode!
            for (const entry of packEntries) {
              retrySingleQueue.push({ ch: entry.ch, idx: entry.idx });
            }
          } finally {
            activeTranslationCount = Math.max(0, activeTranslationCount - 1);
            activeWorkersMap.delete(workerId);
            syncProgressWorkers();
          }
          continue;
        }

        const ch = retryEntry ? retryEntry.ch : packEntries[0]?.ch || queue[i];
        const chStartedAt = Date.now();

        try {
          const preparedRaw = packEntries[0]?.preparedRaw || cleanChapterRaw(ch);
          const activeProviderForChunk = activeProviderForWorker;
          const idxCfg = normalizeIndexTranslateConfig(aiConfig.indexTranslate);
          const configuredChunkMax = currentProfile.chunkMaxChars;
          const rawChunkLimit =
            configuredChunkMax === 0 ? Number.MAX_SAFE_INTEGER : configuredChunkMax || 6000;
          const effectiveIndexChunkChars = resolveEffectiveIndexTranslateChunkChars(
            idxCfg.baseUrl,
            idxCfg.chunkChars,
            idxCfg.unlockSafetyCap
          );
          const chunkSize =
            activeProviderForChunk === 'index_translate'
              ? Math.min(rawChunkLimit, effectiveIndexChunkChars)
              : activeProviderForChunk === 'free_openai'
              ? Math.min(rawChunkLimit, aiConfig.freeOpenAI?.chunkChars || 2400)
              : rawChunkLimit;
          const chunks =
            chunkLongChapters && configuredChunkMax !== 0
              ? splitRawIntoChunks(preparedRaw, chunkSize)
              : [preparedRaw.trim()];

          // Phase 2: Instant continuity — prefer translated predecessor, fallback to raw tail
          let predecessorContext = '';
          let predecessorIsRaw = false;
          if (useContinuity) {
            const translatedTail = findChronologicalPredecessorContext(
              novel.chapters,
              ch.id,
              latestTranslatedMap,
              contextLen
            );
            if (translatedTail) {
              predecessorContext = translatedTail;
            } else {
              const rawTail = findChronologicalPredecessorRawTail(
                novel.chapters,
                ch.id,
                Math.min(600, contextLen)
              );
              if (rawTail) {
                predecessorContext = `[Đoạn cuối bản gốc chương trước để giữ ngữ cảnh/xưng hô]:\n${rawTail}`;
                predecessorIsRaw = true;
              }
            }
          }

          activeWorkersMap.set(workerId, {
            workerId,
            chapterId: ch.id,
            chapterTitle: ch.title,
            providerLabel: workerProviderLabel,
            chunk: 1,
            totalChunks: chunks.length,
            stage: 'translating',
            note: predecessorIsRaw ? 'ngữ cảnh Raw' : undefined,
          });
          setBatchProgress((prev) =>
            prev
              ? {
                  ...prev,
                  phase: 'translating',
                  done: successCount,
                  failed: failedCount,
                  currentChapterIndex: i,
                  currentChapterId: ch.id,
                  currentChapterTitle: ch.title,
                  currentChunk: 1,
                  totalChunks: chunks.length,
                  statusDetail: undefined,
                  activeWorkers: Array.from(activeWorkersMap.values()).sort(
                    (a, b) => a.workerId - b.workerId
                  ),
                  effectiveWorkers: effectiveWorkerLimit,
                  targetWorkers: targetWorkerCount,
                  adaptiveNote,
                  steps: prev.steps.map((s) =>
                    s.id === ch.id ? { ...s, status: 'running' } : s
                  ),
                }
              : prev
          );

          const remainingItems = queue.length - nextCursor + retrySingleQueue.length;
          const hasEnoughGeminiKeysForParallel =
            activeProviderForChunk !== 'gemini' || healthyGeminiKeyCount >= chunks.length;
          const allowParallelChunks =
            (activeProviderForChunk === 'index_translate' && chunks.length > 1) ||
            (parallelChunksEnabled &&
              chunks.length > 1 &&
              hasEnoughGeminiKeysForParallel &&
              (remainingItems <= 0 || targetWorkerCount === 1));

          const translatedParts = new Array<string>(chunks.length).fill('');
          const shouldTranslateChapterTitle = hasNonVietnameseChapterTitle(ch.title);
          let translatedChapterTitle: string | undefined;

          const translateChunkAdaptive = async (params: {
            text: string;
            context: string;
            isFirstChunk: boolean;
            startIndexOffset: number;
            displayChunk: number;
            depth?: number;
          }): Promise<{
            output: string;
            provider: AIProviderType;
            model: string;
            usedFallback?: boolean;
            title?: string;
          } | null> => {
            const depth = params.depth ?? 0;
            const useCompact =
              activeProviderForChunk === 'index_translate' ||
              depth > 0 ||
              (smartCompactPrompt && activeProviderForChunk === 'gemini');
            const maxAdaptiveDepth =
              activeProviderForChunk === 'index_translate' ? (idxCfg.maxSplitDepth ?? 1) : 2;
            const halvesCandidate =
              depth < maxAdaptiveDepth ? splitTextForAdaptiveRetry(params.text) : null;
            const indexCtxLimit = idxCfg.contextChars ?? 320;
            const effectiveContext =
              activeProviderForChunk === 'index_translate'
                ? indexCtxLimit <= 0
                  ? ''
                  : params.context.length > indexCtxLimit
                  ? params.context.slice(-indexCtxLimit)
                  : params.context
                : useCompact && params.context.length > 650
                ? params.context.slice(-650)
                : params.context;
            const { systemInstruction, prompt } =
              activeProviderForChunk === 'index_translate' && idxCfg.promptFormat === 'inst_trans'
                ? buildInstTransTranslationPrompt({
                    rawText: params.text,
                    glossary: batchGlossary,
                    previousContext: useContinuity ? effectiveContext : undefined,
                    chapterTitle: params.isFirstChunk ? ch.title : undefined,
                    chapterNumber: params.isFirstChunk ? ch.number : undefined,
                    translateChapterTitle: params.isFirstChunk && shouldTranslateChapterTitle,
                    hanVietLevel: currentProfile.hanVietLevel,
                    pronounMode: currentProfile.pronounMode,
                    maxLeftoverHanzi: idxCfg.maxLeftoverHanzi ?? 0,
                  })
                : buildXianxiaTranslationPrompt(
                    params.text,
                    batchGlossary,
                    currentProfile.style,
                    {
                      customRules: currentProfile.customRules,
                      characterVoices: currentProfile.characterVoices,
                      characterPairs: currentProfile.characterPairs,
                      storyBible: rollingBibleRef.current || currentProfile.storyBible,
                      pronounMode: currentProfile.pronounMode,
                      hanVietLevel: currentProfile.hanVietLevel,
                      pacingMode: currentProfile.pacingMode,
                      previousContext: useContinuity ? effectiveContext : undefined,
                      chapterTitle: params.isFirstChunk ? ch.title : undefined,
                      chapterNumber: params.isFirstChunk ? ch.number : undefined,
                      translateChapterTitle: params.isFirstChunk && shouldTranslateChapterTitle,
                      referenceNovelTitle: activeRefSample?.novelTitle,
                      referenceTranslatedSample: activeRefSample?.translatedSample,
                      referenceRawSample: activeRefSample?.rawSample,
                      compactMode: useCompact,
                    }
                  );

            try {
              const res = await callWithRetry(
                prompt,
                systemInstruction,
                {
                  preferredSlot: workerSlot,
                  startIndexOffset: params.startIndexOffset,
                },
                (retryMsg) => {
                  activeWorkersMap.set(workerId, {
                    workerId,
                    chapterId: ch.id,
                    chapterTitle: translatedChapterTitle || ch.title,
                    providerLabel: workerProviderLabel,
                    chunk: params.displayChunk,
                    totalChunks: chunks.length,
                    stage: 'retrying',
                    note: retryMsg,
                  });
                  syncProgressWorkers();
                },
                { breakOnTimeout: Boolean(halvesCandidate) }
              );
              if (!res) return null;
              setBatchTokenStats((prev) => ({
                inputTokens: prev.inputTokens + estimateTokens(prompt + systemInstruction, true),
                outputTokens: prev.outputTokens + estimateTokens(res.text, false),
                calls: prev.calls + 1,
              }));
              let output = res.text.trim();
              let extractedTitle: string | undefined;
              if (params.isFirstChunk && shouldTranslateChapterTitle) {
                const extracted = extractTranslatedChapterTitle(output, ch.number);
                output = extracted.body;
                if (extracted.title) {
                  extractedTitle = extracted.title;
                }
              }
              return {
                output,
                provider: res.provider,
                model: res.model,
                usedFallback: res.usedFallback,
                title: extractedTitle,
              };
            } catch (err) {
              if (!cancelRef.current && halvesCandidate && isTimeoutError(err)) {
                const splitLabel = depth === 0 ? '504 · tự chẻ 2 mảnh' : '504 · chẻ sâu 4 mảnh';
                activeWorkersMap.set(workerId, {
                  workerId,
                  chapterId: ch.id,
                  chapterTitle: translatedChapterTitle || ch.title,
                  providerLabel: workerProviderLabel,
                  chunk: params.displayChunk,
                  totalChunks: chunks.length,
                  stage: 'retrying',
                  note: splitLabel,
                });
                syncProgressWorkers();

                const subOutputs: string[] = [];
                let subContext = effectiveContext;
                let lastMeta = {
                  provider: activeProviderForChunk,
                  model: workerSlot?.model || aiConfig.primarySlot.model,
                  usedFallback: false as boolean | undefined,
                };
                let firstTitle: string | undefined;
                for (let sIdx = 0; sIdx < halvesCandidate.length; sIdx++) {
                  if (cancelRef.current) return null;
                  const subRes = await translateChunkAdaptive({
                    text: halvesCandidate[sIdx],
                    context: subContext,
                    isFirstChunk: params.isFirstChunk && sIdx === 0,
                    startIndexOffset: params.startIndexOffset,
                    displayChunk: params.displayChunk,
                    depth: depth + 1,
                  });
                  if (!subRes) return null;
                  if (subRes.title && !firstTitle) {
                    firstTitle = subRes.title;
                  }
                  if (subRes.output.trim()) {
                    subOutputs.push(subRes.output.trim());
                    subContext = subRes.output.trim().slice(-320);
                  }
                  lastMeta = {
                    provider: subRes.provider,
                    model: subRes.model,
                    usedFallback: subRes.usedFallback,
                  };
                }
                return {
                  output: subOutputs.join('\n\n'),
                  provider: lastMeta.provider,
                  model: lastMeta.model,
                  usedFallback: lastMeta.usedFallback,
                  title: firstTitle,
                };
              }
              throw err;
            }
          };

          if (allowParallelChunks) {
            let chunkCursor = 0;
            let doneChunks = 0;
            const chunkLaneCount =
              activeProviderForChunk === 'index_translate'
                ? Math.min(chunks.length, Math.max(1, idxCfg.maxConcurrency ?? 3))
                : Math.min(3, chunks.length, Math.max(2, effectiveWorkerLimit));
            const runChunkLane = async (laneIdx: number) => {
              while (!cancelRef.current) {
                const cIdx = chunkCursor++;
                if (cIdx >= chunks.length) break;
                const chunkContext =
                  cIdx === 0
                    ? predecessorContext
                    : `[Cuối đoạn trước để nối mạch câu]:\n${chunks[cIdx - 1].slice(
                        -Math.min(450, contextLen)
                      )}`;
                const res = await translateChunkAdaptive({
                  text: chunks[cIdx],
                  context: chunkContext,
                  isFirstChunk: cIdx === 0,
                  startIndexOffset: workerId - 1 + laneIdx,
                  displayChunk: doneChunks + 1,
                });
                if (!res) break;
                let output = res.output;
                if (cIdx === 0 && res.title) {
                  translatedChapterTitle = res.title;
                }
                if (autoPostClean) {
                  output = normalizeCjkPunctuation(stripParentheticalHanziNotes(output));
                }
                if (!output) {
                  throw new Error('Model AI trả về nội dung rỗng.');
                }
                translatedParts[cIdx] = output;
                doneChunks++;
                activeWorkersMap.set(workerId, {
                  workerId,
                  chapterId: ch.id,
                  chapterTitle: ch.title,
                  providerLabel: `${res.provider.toUpperCase()} (${res.model}${
                    res.usedFallback ? ' · dự phòng' : ''
                  })`,
                  chunk: Math.min(chunks.length, doneChunks),
                  totalChunks: chunks.length,
                  stage: 'translating',
                  note: 'chunk song song',
                });
                syncProgressWorkers();
              }
            };
            await Promise.all(Array.from({ length: chunkLaneCount }, (_, idx) => runChunkLane(idx)));
          } else {
            let localTail = predecessorContext;
            for (let partIdx = 0; partIdx < chunks.length; partIdx++) {
              if (cancelRef.current) break;

              activeWorkersMap.set(workerId, {
                workerId,
                chapterId: ch.id,
                chapterTitle: ch.title,
                providerLabel: workerProviderLabel,
                chunk: partIdx + 1,
                totalChunks: chunks.length,
                stage: 'translating',
                note: predecessorIsRaw && partIdx === 0 ? 'ngữ cảnh Raw' : undefined,
              });
              setBatchProgress((prev) =>
                prev
                  ? {
                      ...prev,
                      phase: 'translating',
                      currentChapterIndex: i,
                      currentChapterId: ch.id,
                      currentChapterTitle: ch.title,
                      currentChunk: partIdx + 1,
                      totalChunks: chunks.length,
                      activeWorkers: Array.from(activeWorkersMap.values()).sort(
                        (a, b) => a.workerId - b.workerId
                      ),
                    }
                  : prev
              );

              const res = await translateChunkAdaptive({
                text: chunks[partIdx],
                context: localTail,
                isFirstChunk: partIdx === 0,
                startIndexOffset: workerId - 1,
                displayChunk: partIdx + 1,
              });
              if (!res) break;
              let output = res.output;
              if (partIdx === 0 && res.title) {
                translatedChapterTitle = res.title;
              }
              const usedLabel = `${res.provider.toUpperCase()} (${res.model}${
                res.usedFallback ? ' · dự phòng' : ''
              })`;

              if (autoPostClean) {
                activeWorkersMap.set(workerId, {
                  workerId,
                  chapterId: ch.id,
                  chapterTitle: ch.title,
                  providerLabel: usedLabel,
                  chunk: partIdx + 1,
                  totalChunks: chunks.length,
                  stage: 'cleaning',
                });
                syncProgressWorkers();
                output = normalizeCjkPunctuation(stripParentheticalHanziNotes(output));
              }

              if (!output) {
                throw new Error('Model AI trả về nội dung rỗng.');
              }

              translatedParts[partIdx] = output;
              localTail = output.slice(-contextLen);
              setBatchProgress((prev) => (prev ? { ...prev, providerLabel: usedLabel } : prev));
            }
          }

          if (cancelRef.current) {
            break;
          }

          if (shouldTranslateChapterTitle && !translatedChapterTitle && !cancelRef.current) {
            try {
              const ctPrompt = buildChapterTitleTranslationPrompt({
                chapterNumber: ch.number,
                rawTitle: ch.title,
                glossary: batchGlossary,
              });
              const ctRes = await callWithRetry(ctPrompt.prompt, ctPrompt.systemInstruction, {
                preferredSlot: workerSlot,
                startIndexOffset: workerId - 1,
              });
              if (ctRes?.text) {
                setBatchTokenStats((prev) => ({
                  inputTokens: prev.inputTokens + estimateTokens(ctPrompt.prompt + ctPrompt.systemInstruction, true),
                  outputTokens: prev.outputTokens + estimateTokens(ctRes.text, false),
                  calls: prev.calls + 1,
                }));
                const fallbackTitle = normalizeTranslatedChapterTitle(ctRes.text, ch.number);
                if (fallbackTitle && !hasCjkChars(fallbackTitle)) {
                  translatedChapterTitle = fallbackTitle;
                }
              }
            } catch {
              // Non-fatal fallback
            }
          }

          let fullTranslated = translatedParts.filter(Boolean).join('\n\n');
          const initialLeftover = currentProfile.autoRepairLeftover
            ? scanLeftoverHanzi(fullTranslated, false).stats.hanziOccurrences
            : 0;
          const leftoverThreshold =
            activeProviderForChunk === 'index_translate' ? (idxCfg.maxLeftoverHanzi ?? 0) : 0;

          if (currentProfile.autoRepairLeftover && initialLeftover > leftoverThreshold) {
            if (useAsyncRepair) {
              // Save draft immediately and hand leftover repair to background queue so worker grabs next chapter!
              onUpdateChapterTranslation(novel.id, ch.id, fullTranslated, translatedChapterTitle);
              latestTranslatedMap.set(ch.id, fullTranslated);
              if (translatedChapterTitle) {
                latestTitleMap.set(ch.id, translatedChapterTitle);
              }
              repairPendingCount++;
              repairQueue.push({
                ch,
                text: fullTranslated,
                startedAt: chStartedAt,
                translatedTitle: translatedChapterTitle,
              });
              setBatchProgress((prev) =>
                prev
                  ? {
                      ...prev,
                      repairPending: repairPendingCount,
                      steps: prev.steps.map((s) =>
                        s.id === ch.id
                          ? {
                              ...s,
                              title: translatedChapterTitle || s.title,
                              status: 'cleaning',
                            }
                          : s
                      ),
                    }
                  : prev
              );
              continue;
            }
            activeWorkersMap.set(workerId, {
              workerId,
              chapterId: ch.id,
              chapterTitle: translatedChapterTitle || ch.title,
              providerLabel: useHybridNow ? 'GEMINI (Vá Hán)' : workerProviderLabel,
              chunk: chunks.length,
              totalChunks: chunks.length,
              stage: 'repairing',
              note: `Vá ${initialLeftover} Hán tự`,
            });
            setBatchProgress((prev) =>
              prev
                ? {
                    ...prev,
                    phase: 'cleaning',
                    statusDetail: `Tự động vá ${initialLeftover} Hán tự còn sót`,
                    activeWorkers: Array.from(activeWorkersMap.values()).sort(
                      (a, b) => a.workerId - b.workerId
                    ),
                    steps: prev.steps.map((s) =>
                      s.id === ch.id
                        ? {
                            ...s,
                            title: translatedChapterTitle || s.title,
                            status: 'cleaning',
                          }
                        : s
                    ),
                  }
                : prev
            );
            fullTranslated = await repairLeftoverParagraphs(fullTranslated, {
              glossaryOverride: batchGlossary,
              preferredSlot: useHybridNow ? geminiSlot : undefined,
              startIndexOffset: workerId - 1,
            });
          }

          finalizeChapterResult(ch, fullTranslated, chStartedAt, translatedChapterTitle);

          const isXingchiActive = activeProviderForWorker === 'xingchi';
          const xingchiGentleFloorMs = isXingchiActive
            ? 700 + Math.floor(Math.random() * 600)
            : 0;
          const targetDelayMs = Math.max(delayBetweenChaptersMs, xingchiGentleFloorMs);
          if (
            nextCursor < queue.length &&
            targetDelayMs > 0 &&
            !cancelRef.current &&
            !stoppedByError
          ) {
            // Scale sleep lightly when multiple distinct Gemini keys share load; preserve gentle pacing for Xingchi
            const effectiveDelay =
              !isXingchiActive &&
              targetWorkerCount > 1 &&
              healthyGeminiKeyCount >= targetWorkerCount &&
              !useHybridNow
                ? Math.min(targetDelayMs, 500)
                : targetDelayMs;
            let waited = 0;
            while (waited < effectiveDelay && !cancelRef.current && !stoppedByError) {
              const stepMs = Math.min(120, effectiveDelay - waited);
              await new Promise((resolve) => window.setTimeout(resolve, stepMs));
              waited += stepMs;
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Lỗi không xác định';
          failedCount++;
          cpPending = cpPending.filter((id) => id !== ch.id);
          if (!cpFailed.includes(ch.id)) cpFailed.push(ch.id);
          saveCheckpoint({
            novelId: novel.id,
            novelTitle: novel.title,
            pendingChapterIds: cpPending,
            completedChapterIds: cpCompleted,
            failedChapterIds: cpFailed,
            totalCount: queue.length,
            delayMs: delayBetweenChaptersMs,
            updatedAt: Date.now(),
          });
          setChapterErrors((prev) => ({ ...prev, [ch.id]: msg }));

          if (continueOnError && !cancelRef.current) {
            setErrorMsg(
              `Chương "${ch.title}" gặp lỗi (${msg}) — đã đánh dấu lỗi và bỏ qua để chạy tiếp.`
            );
            setBatchProgress((prev) =>
              prev
                ? {
                    ...prev,
                    done: successCount,
                    failed: failedCount,
                    steps: prev.steps.map((s) =>
                      s.id === ch.id ? { ...s, status: 'error', error: msg } : s
                    ),
                  }
                : prev
            );
            continue;
          }

          stoppedByError = !continueOnError;
          setErrorMsg(`Chương "${ch.title}" gặp lỗi: ${msg}`);
          setBatchProgress((prev) =>
            prev
              ? {
                  ...prev,
                  phase: continueOnError ? 'completed' : 'error',
                  done: successCount,
                  failed: failedCount,
                  finishedAt: Date.now(),
                  activeWorkers: [],
                  steps: prev.steps.map((s) =>
                    s.id === ch.id
                      ? { ...s, status: 'error', error: msg }
                      : s.status === 'pending' && !continueOnError
                      ? { ...s, status: 'cancelled' }
                      : s
                  ),
                }
              : prev
          );
          if (!continueOnError) {
            break;
          }
        } finally {
          activeTranslationCount = Math.max(0, activeTranslationCount - 1);
          activeWorkersMap.delete(workerId);
          syncProgressWorkers();
        }
      }
    };

    await Promise.all(
      Array.from({ length: targetWorkerCount }, (_, idx) => runWorker(idx + 1))
    );
    allTranslationWorkersDone = true;

    if (repairWorkerPromises.length > 0) {
      await Promise.all(repairWorkerPromises);
    }

    // Flush final Story Bible wave if any completed chapters remain
    if (!cancelRef.current && waveBibleExcerpts.length > 0) {
      triggerWaveStoryBible(true);
    }
    if (bibleUpdatePromise) {
      await bibleUpdatePromise;
    }

    if (cancelRef.current && !stoppedByError) {
      flushAutoSync(true);
      setBatchProgress((prev) =>
        prev
          ? {
              ...prev,
              phase: 'paused',
              done: successCount,
              failed: failedCount,
              finishedAt: Date.now(),
              activeWorkers: [],
              repairPending: 0,
              steps: prev.steps.map((s) =>
                s.status === 'pending' || s.status === 'running' || s.status === 'cleaning'
                  ? { ...s, status: 'cancelled' }
                  : s
              ),
            }
          : prev
      );
      setNotice(`Đã tạm dừng mềm. Đã dịch hoàn tất ${successCount}/${queue.length} chương.`);
      return;
    }

    if (!stoppedByError) {
      if (failedCount === 0) {
        saveCheckpoint(null);
      }
      setBatchProgress((prev) =>
        prev
          ? {
              ...prev,
              phase: 'completed',
              done: successCount,
              failed: failedCount,
              finishedAt: Date.now(),
              activeWorkers: [],
              repairPending: 0,
              bibleWavesUpdated,
            }
          : prev
      );
      const summaryMsg =
        failedCount > 0
          ? `Hoàn tất hàng đợi: ${successCount}/${queue.length} chương thành công, ${failedCount} chương lỗi (có thể nhấn "Thử lại chương lỗi" bên dưới).`
          : `Hoàn tất dịch hàng loạt ${successCount}/${queue.length} chương.`;
      setNotice(summaryMsg);
      if (successCount > 0 || failedCount > 0) {
        triggerBatchDoneAlert(`Vân Mặc Các — ${workingNovelTitle}`, summaryMsg);
      }

      if (successCount > 0 && autoSyncAfterBatch && onAutoSyncNovel) {
        pendingFlushCount = 0;
        const snapshot: Novel = {
          ...novel,
          title: workingNovelTitle,
          chineseTitle: workingNovelChineseTitle,
          updatedAt: Date.now(),
          chapters: novel.chapters.map((c) => {
            const nextText = latestTranslatedMap.get(c.id);
            const nextTitle = latestTitleMap.get(c.id);
            if (nextText === undefined && nextTitle === undefined) return c;
            return {
              ...c,
              ...(nextText !== undefined ? { translatedText: nextText } : {}),
              ...(nextTitle !== undefined ? { title: nextTitle } : {}),
            };
          }),
        };
        setAutoSyncBanner({
          status: 'syncing',
          message: `Đang tự đồng bộ delta ${successCount} chương vừa dịch lên Supabase ở nền...`,
        });
        void onAutoSyncNovel(novel.id, snapshot)
          .then((res) => {
            setAutoSyncBanner({
              status: res.ok ? 'ok' : 'error',
              message: res.message,
            });
          })
          .catch((syncErr) => {
            setAutoSyncBanner({
              status: 'error',
              message:
                syncErr instanceof Error
                  ? `Đồng bộ nền thất bại: ${syncErr.message}`
                  : 'Đồng bộ nền lên Supabase thất bại.',
            });
          });
      }
    } else if (pendingFlushCount > 0 && autoSyncAfterBatch && onAutoSyncNovel) {
      const errorSnapshot: Novel = {
        ...novel,
        title: workingNovelTitle,
        chineseTitle: workingNovelChineseTitle,
        updatedAt: Date.now(),
        chapters: novel.chapters.map((c) => {
          const nextText = latestTranslatedMap.get(c.id);
          const nextTitle = latestTitleMap.get(c.id);
          if (nextText === undefined && nextTitle === undefined) return c;
          return {
            ...c,
            ...(nextText !== undefined ? { translatedText: nextText } : {}),
            ...(nextTitle !== undefined ? { title: nextTitle } : {}),
          };
        }),
      };
      void onAutoSyncNovel(novel.id, errorSnapshot).then((res) => {
        setAutoSyncBanner({
          status: res.ok ? 'ok' : 'error',
          message: res.message,
        });
      });
    }
  };

  const handleExtractTermsFromRaw = async () => {
    if (!novel) return;
    const candidateChapters =
      selectedChapterIds.size > 0
        ? novel.chapters.filter((c) => selectedChapterIds.has(c.id) && c.rawText.trim())
        : novel.chapters.filter((c) => c.rawText.trim() && !c.translatedText.trim()).slice(0, 3);
    const pool =
      candidateChapters.length > 0
        ? candidateChapters
        : novel.chapters.filter((c) => c.rawText.trim()).slice(0, 3);

    if (pool.length === 0) {
      setErrorMsg('Chưa có chương Raw nào để rút trích nhân vật và cảnh giới.');
      return;
    }

    const excerpt = pool
      .slice(0, 4)
      .map((c) => `--- ${c.title} ---\n${c.rawText.slice(0, 2600)}`)
      .join('\n\n')
      .slice(0, 9000);

    setExtractingTerms(true);
    setErrorMsg(null);
    setNotice(null);
    try {
      const { systemInstruction, prompt } = buildRawTermExtractionPrompt(
        excerpt,
        scopedGlossary,
        novel.title
      );
      const res = await runAICompletion(prompt, systemInstruction, aiConfig, forwardKeyAttempts);
      const terms = parseRawTermExtractionResponse(res.text);
      const existingSet = new Set(scopedGlossary.map((g) => g.hanzi.trim()));
      const fresh = terms.filter((t) => !existingSet.has(t.hanzi.trim()));
      if (fresh.length === 0) {
        setNotice('Không phát hiện thêm tên nhân vật hoặc cảnh giới mới ngoài từ điển hiện tại.');
        setExtractedTerms([]);
        setShowExtractedPanel(false);
      } else {
        setExtractedTerms(fresh.map((t) => ({ ...t, selected: true })));
        setShowExtractedPanel(true);
        setNotice(
          `AI đã rút trích ${fresh.length} thuật ngữ mới từ ${Math.min(pool.length, 4)} chương Raw. Kiểm tra rồi nhấn "Thêm vào Từ điển".`
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Lỗi khi AI rút trích thuật ngữ từ Raw.'
      );
    } finally {
      setExtractingTerms(false);
    }
  };

  const handleCommitExtractedTerms = () => {
    if (!onAddGlossaryEntry || !novel) return;
    const chosen = extractedTerms.filter((t) => t.selected && t.hanzi.trim() && t.vietnamese.trim());
    if (chosen.length === 0) {
      setErrorMsg('Hãy tick ít nhất một mục để thêm vào Từ điển.');
      return;
    }
    for (const term of chosen) {
      onAddGlossaryEntry(term.hanzi.trim(), term.vietnamese.trim(), term.category, novel.id);
    }
    setExtractedTerms([]);
    setShowExtractedPanel(false);
    setNotice(`Đã thêm ${chosen.length} tên nhân vật / cảnh giới vào Từ điển riêng của "${novel.title}".`);
  };

  const activeStyleMeta =
    TRANSLATION_STYLE_META.find(
      (s) => s.id === (currentProfile.style === 'literary' ? 'chinh_van' : currentProfile.style)
    ) || TRANSLATION_STYLE_META[0];

  const activeModelName = `Chính: ${aiConfig.primarySlot.provider.toUpperCase()} (${aiConfig.primarySlot.model})${
    aiConfig.autoFallback && aiConfig.secondarySlot?.model
      ? ` · Phụ: ${aiConfig.secondarySlot.provider.toUpperCase()} (${aiConfig.secondarySlot.model})`
      : ''
  }`;

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-6 sm:py-8 space-y-6">
      <div className="md:hidden rounded-xl border border-[var(--line)] bg-[var(--card-2)]/75 px-3.5 py-2.5 text-xs text-[var(--muted)]">
        Cấu hình dịch hàng loạt nâng cao khuyên dùng trên máy tính để dễ theo dõi song song nhiều chương.
      </div>
      {hydratingNovelId === novel.id && (
        <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-[12px] border border-[var(--accent)]/30 bg-[var(--accent)]/8 text-xs font-medium text-[var(--ink)] tabular-nums">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-text)] shrink-0" />
          <span>
            Đang tải đầy đủ nội dung &ldquo;{novel.title}&rdquo; để dịch hàng loạt
            {hydratingNovelProgress && hydratingNovelProgress.total > 0
              ? ` (${hydratingNovelProgress.loaded}/${hydratingNovelProgress.total} chương)...`
              : '...'}
          </span>
        </div>
      )}
      {/* Tendly Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--line)]">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--muted)]">
            <span className="font-semibold uppercase tracking-[0.06em] text-[var(--accent-text)]">
              Xưởng Chuyển Ngữ
            </span>
            <span aria-hidden="true">·</span>
            <span>Hồ sơ riêng: {novel.title}</span>
            <span aria-hidden="true">·</span>
            <span>{activeStyleMeta.label}</span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-semibold ${
                novel.syncStatus === 'local_only'
                  ? 'text-[var(--bad)]'
                  : novel.syncStatus === 'dirty'
                  ? 'text-[var(--warn)]'
                  : 'text-[var(--good)]'
              }`}
            >
              {novel.syncStatus === 'local_only'
                ? 'Chỉ ở máy'
                : novel.syncStatus === 'dirty'
                ? 'Chưa đồng bộ thay đổi'
                : 'Đã đồng bộ'}
            </span>
            {resolvedReferenceSample && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[var(--accent-text)] font-semibold">
                  Mẫu: {resolvedReferenceSample.novelTitle}
                </span>
              </>
            )}
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--ink)]">
            Dịch Truyện Hàng Loạt Theo Ngữ Cảnh
          </h1>
          <p className="text-sm text-[var(--muted)] max-w-3xl">
            Tùy chỉnh văn phong, xưng hô, nhịp văn và chọn văn phong mẫu từ một bộ truyện khác lưu riêng cho từng tác phẩm.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Chọn bộ truyện"
            disabled={isBatchRunning}
            value={novel.id}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedNovelId(nextId);
              lastClickedChapterIdRef.current = null;
              setRangeInput('');
              setQueueSearch('');
              const target = novels.find((n) => n.id === nextId);
              const nextSet = new Set<string>();
              if (target) {
                for (const c of target.chapters) {
                  if (NON_WHITESPACE_RE.test(c.rawText) && !hasNonEmptyTextCached(c, 'translatedText')) {
                    nextSet.add(c.id);
                  }
                }
              }
              setSelectedChapterIds(nextSet);
            }}
            className="h-9 px-3.5 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)]"
          >
            {novels.map((n) => (
              <option key={n.id} value={n.id}>
                {n.title} ({n.chapters.length} chương)
              </option>
            ))}
          </select>

          {onSyncNovel && (
            <button
              type="button"
              disabled={isBatchRunning}
              onClick={() => onSyncNovel(novel.id)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] disabled:opacity-45 cursor-pointer whitespace-nowrap transition-colors"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>Đồng bộ truyện</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onExportNovel(novel.id)}
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer whitespace-nowrap transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Xuất EPUB / MD / TXT</span>
          </button>

          <button
            type="button"
            onClick={onOpenGlossary}
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer transition-colors"
          >
            <BookOpen className="w-3.5 h-3.5" />
            <span className="tabular-nums">Từ điển ({glossary.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBulkImporter((v) => !v)}
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Nhập nhiều chương Raw</span>
          </button>
        </div>
      </div>

      {/* Bulk Multi-Chapter Raw Importer */}
      {showBulkImporter && (
        <div className="p-5 rounded-md border border-[var(--line-2)] bg-[var(--card-2)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink)]">
                Tách &amp; Nhập Nhanh Nhiều Chương Tiếng Trung (Raw)
              </h2>
              <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                Dán văn bản chứa nhiều chương (có dòng tiêu đề dạng `第...章` hoặc `Chương ...`) hoặc chọn nhiều file `.txt` cùng lúc.
              </p>
            </div>
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--accent-text)] cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Chọn nhiều file .txt</span>
              <input
                type="file"
                accept=".txt,.md"
                multiple
                className="hidden"
                onChange={handleBulkFileUpload}
              />
            </label>
          </div>

          <textarea
            rows={7}
            value={bulkRawText}
            onChange={(e) => setBulkRawText(e.target.value)}
            placeholder={`第4章 初入青云\n林尘踏入山门...\n\n第5章 外门考核\n演武场上人声鼎沸...`}
            className="w-full px-3 py-2 text-xs leading-relaxed rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
          />

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs text-[#666058] dark:text-[#9D978E] tabular-nums">
              Nhận diện tự động: <strong>{parsedBulkChapters.length}</strong> chương
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowBulkImporter(false)}
                className="px-3 py-1.5 text-xs rounded-md border border-[var(--line-2)] cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={parsedBulkChapters.length === 0}
                onClick={handleConfirmBulkImport}
                className="px-4 py-1.5 text-xs font-medium rounded-md bg-[var(--accent)] text-[var(--accent-ink)] disabled:opacity-40 dark:bg-[#5B9A84]  cursor-pointer"
              >
                Thêm {parsedBulkChapters.length} chương vào truyện
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Deep Per-Novel Translation Studio Deck */}
      <section className="rounded-md border border-[var(--line)] bg-[var(--card-2)]/60 overflow-hidden">
        {/* Top Bar: AI Source + Reset Profile */}
        <div className="px-5 py-3.5 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-medium text-[var(--muted)]">
              Nguồn AI:
            </span>
            <div className="inline-flex items-center p-1 rounded-md bg-[#EAE4D7] dark:bg-[#1C201E]">
              {(
                [
                  { id: 'gemini', label: 'Gemini Đa Key' },
                  { id: 'xingchi', label: 'XingchiAPI' },
                  { id: 'index_translate', label: 'Index-Translate' },
                  { id: 'free_openai', label: 'API Miễn Phí' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  disabled={isBatchRunning}
                  onClick={() =>
                    onChangeAIConfig((prev) => {
                      const nextProvider = p.id as AIProviderType;
                      const nextModel =
                        nextProvider === 'gemini'
                          ? prev.geminiModel || 'gemini-4-hydrogen'
                          : nextProvider === 'index_translate'
                          ? prev.indexTranslate?.model || 'Index-Translate-35B-A3B'
                          : nextProvider === 'free_openai'
                          ? prev.freeOpenAI?.model || 'tencent/Hunyuan-MT-7B'
                          : prev.xingchi.model || 'gpt-6.1-sol';
                      return {
                        ...prev,
                        activeProvider: nextProvider,
                        primarySlot: { provider: nextProvider, model: nextModel },
                      };
                    })
                  }
                  className={`px-3 py-1 text-xs font-medium rounded transition-colors cursor-pointer ${
                    aiConfig.primarySlot.provider === p.id
                      ? 'bg-[var(--card)] text-[var(--ink)]'
                      : 'text-[#666058] dark:text-[#9D978E]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
            <span className="text-xs font-mono-code text-[var(--accent-text)]">
              {activeModelName}
            </span>
          </div>

          <button
            type="button"
            disabled={isBatchRunning}
            onClick={resetCurrentProfile}
            className="inline-flex items-center gap-1.5 text-xs text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Mặc định cho truyện này</span>
          </button>
        </div>

        {/* Literary Style Grid + Fine-Tuning Controls */}
        <div className="p-5 space-y-5">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--ink)]">
                1. Chọn văn phong chủ đạo (lưu riêng cho &ldquo;{novel.title}&rdquo;)
              </span>
              <span className="text-xs text-[#666058] dark:text-[#9D978E]">
                {activeStyleMeta.shortDesc}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {TRANSLATION_STYLE_META.map((item) => {
                const active =
                  (currentProfile.style === 'literary' ? 'chinh_van' : currentProfile.style) ===
                  item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={isBatchRunning}
                    onClick={() => updateCurrentProfile({ style: item.id })}
                    className={`text-left px-3 py-2.5 rounded-md border transition-colors cursor-pointer ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--ink)]'
                        : 'border-[var(--line)] bg-[var(--page)]/80 text-[var(--muted)] hover:border-[#C5BDB0] dark:hover:border-[#343A37]'
                    }`}
                  >
                    <div
                      className={`text-xs font-semibold truncate ${
                        active ? 'text-[var(--accent-text)]' : ''
                      }`}
                    >
                      {item.label}
                    </div>
                    <div className="text-[11px] text-[#78716C] dark:text-[#8C867E] line-clamp-1 mt-0.5">
                      {item.shortDesc}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3-Column Fine-Tuning Selectors */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                Tông xưng hô
              </label>
              <select
                disabled={isBatchRunning}
                value={currentProfile.pronounMode}
                onChange={(e) =>
                  updateCurrentProfile({ pronounMode: e.target.value as PronounMode })
                }
                className="w-full px-3 py-2 text-xs rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              >
                <option value="co_trang">Cổ trang tu tiên (ta / ngươi, tại hạ / các hạ)</option>
                <option value="kiem_hiep">Giang hồ / Kiếm hiệp (huynh đài / tiểu tử)</option>
                <option value="linh_hoat">Linh hoạt / Khẩu ngữ tự nhiên (hợp truyện hài)</option>
                <option value="do_thi">Đô thị / Hiện đại (tôi / anh / em / cậu)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                Mức độ Việt hóa &amp; Hán-Việt
              </label>
              <select
                disabled={isBatchRunning}
                value={currentProfile.hanVietLevel}
                onChange={(e) =>
                  updateCurrentProfile({ hanVietLevel: e.target.value as HanVietLevel })
                }
                className="w-full px-3 py-2 text-xs rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              >
                <option value="thuan_viet">Thuần Việt tối đa (chỉ giữ Hán-Việt tên riêng)</option>
                <option value="can_bang">Cân bằng hài hòa (mượt mà chuẩn cổ điển)</option>
                <option value="dam_han_viet">Đậm sắc thái Hán-Việt (trang trọng, cổ kính)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                Nhịp văn &amp; độ dài câu
              </label>
              <select
                disabled={isBatchRunning}
                value={currentProfile.pacingMode}
                onChange={(e) =>
                  updateCurrentProfile({ pacingMode: e.target.value as PacingMode })
                }
                className="w-full px-3 py-2 text-xs rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              >
                <option value="mac_dinh">Theo nhịp nguyên tác</option>
                <option value="cham_rai">Chậm rãi, trau chuốt tả cảnh &amp; nội tâm</option>
                <option value="nhanh_gon">Nhanh gọn, tách câu dứt khoát giàu kịch tính</option>
              </select>
            </div>
          </div>

          {/* Deep Configuration Tabs: Reference Novel Style / Character Voices / Pipeline & Prompt */}
          <div className="pt-3 border-t border-[var(--line)] space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex items-center p-1 rounded-md bg-[#EAE4D7] dark:bg-[#1C201E]">
                <button
                  type="button"
                  onClick={() => setActiveStudioTab('reference')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    activeStudioTab === 'reference'
                      ? 'bg-[var(--card)] text-[var(--ink)]'
                      : 'text-[#666058] dark:text-[#9D978E]'
                  }`}
                >
                  <BookCopy className="w-3.5 h-3.5" />
                  <span>
                    Văn phong mẫu từ truyện khác
                    {resolvedReferenceSample ? ` (${resolvedReferenceSample.novelTitle})` : ''}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveStudioTab('characters')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    activeStudioTab === 'characters'
                      ? 'bg-[var(--card)] text-[var(--ink)]'
                      : 'text-[#666058] dark:text-[#9D978E]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Nhân vật &amp; Chỉ thị riêng</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveStudioTab('pipeline')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded transition-colors cursor-pointer ${
                    activeStudioTab === 'pipeline'
                      ? 'bg-[var(--card)] text-[var(--ink)]'
                      : 'text-[#666058] dark:text-[#9D978E]'
                  }`}
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>Quy trình dịch &amp; Prompt</span>
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowPromptPreview((v) => !v)}
                className="inline-flex items-center gap-1.5 text-xs text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>{showPromptPreview ? 'Ẩn Prompt thực tế' : 'Xem Prompt AI sẽ nhận'}</span>
              </button>
            </div>

            {/* Tab 1: Reference Novel Style Cloning */}
            {activeStudioTab === 'reference' && (
              <div className="p-4 rounded-md border border-[var(--line)] bg-[var(--page)]/90 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-[var(--ink)]">
                      Học văn phong mẫu từ một bộ truyện khác trong Tàng Kinh Các
                    </div>
                    <p className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                      AI sẽ tham khảo giọng văn, nhịp ngắt câu và cách hành văn từ chương mẫu đã dịch của truyện đó khi dịch cho <strong>{novel.title}</strong> (tuyệt đối không lấy tên nhân vật hay cốt truyện mẫu).
                    </p>
                  </div>
                </div>

                {otherNovels.length === 0 ? (
                  <p className="text-xs text-[#78716C] dark:text-[#8C867E]">
                    Hiện chỉ có 1 bộ truyện trong thư viện. Hãy nhập thêm một bộ truyện có sẵn bản dịch để dùng làm văn phong mẫu.
                  </p>
                ) : (
                  <>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                          Chọn truyện làm mẫu
                        </label>
                        <select
                          disabled={isBatchRunning}
                          value={currentProfile.referenceNovelId}
                          onChange={(e) => {
                            const nextRefId = e.target.value;
                            const targetRef = otherNovels.find((n) => n.id === nextRefId);
                            const firstTranslated = targetRef?.chapters.find(
                              (c) => c.translatedText.trim().length > 0
                            );
                            updateCurrentProfile({
                              referenceNovelId: nextRefId,
                              referenceChapterId: firstTranslated?.id || '',
                            });
                          }}
                          className="w-full px-3 py-2 text-xs rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)]"
                        >
                          <option value="">-- Không dùng truyện mẫu --</option>
                          {otherNovels.map((n) => {
                            const transCount = otherNovelTransCounts.get(n.id) ?? 0;
                            return (
                              <option key={n.id} value={n.id}>
                                {n.title} (
                                {transCount > 0
                                  ? `${transCount} chương có bản dịch`
                                  : 'chưa có bản dịch'}
                                )
                              </option>
                            );
                          })}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                          Chọn chương trích mẫu
                        </label>
                        <select
                          disabled={isBatchRunning || refTranslatedChapters.length === 0}
                          value={
                            refTranslatedChapters.some(
                              (c) => c.id === currentProfile.referenceChapterId
                            )
                              ? currentProfile.referenceChapterId
                              : refTranslatedChapters[0]?.id || ''
                          }
                          onChange={(e) =>
                            updateCurrentProfile({ referenceChapterId: e.target.value })
                          }
                          className="w-full px-3 py-2 text-xs rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] disabled:opacity-50"
                        >
                          {refTranslatedChapters.length === 0 ? (
                            <option value="">Chưa có chương đã dịch</option>
                          ) : (
                            refTranslatedChapters.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.title}
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                          Độ dài đoạn trích mẫu
                        </label>
                        <select
                          disabled={isBatchRunning || !currentProfile.referenceNovelId}
                          value={currentProfile.referenceMaxChars}
                          onChange={(e) =>
                            updateCurrentProfile({ referenceMaxChars: Number(e.target.value) })
                          }
                          className="w-full px-3 py-2 text-xs rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] disabled:opacity-50"
                        >
                          <option value={800}>Ngắn (~800 ký tự — nhẹ token)</option>
                          <option value={1600}>Vừa (~1.600 ký tự — khuyên dùng)</option>
                          <option value={2600}>Sâu (~2.600 ký tự — bám sát giọng văn)</option>
                        </select>
                      </div>
                    </div>

                    {selectedRefNovel && refTranslatedChapters.length === 0 && (
                      <div className="px-3 py-2 rounded-md border border-[#9A3412]/30 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#E07A5F]">
                        Truyện &ldquo;{selectedRefNovel.title}&rdquo; chưa có chương nào có bản dịch tiếng Việt nên chưa thể trích văn phong mẫu.
                      </div>
                    )}

                    {resolvedReferenceSample && (
                      <div className="space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] cursor-pointer select-none">
                            <input
                              type="checkbox"
                              disabled={isBatchRunning}
                              checked={currentProfile.includeReferenceRawPair}
                              onChange={(e) =>
                                updateCurrentProfile({
                                  includeReferenceRawPair: e.target.checked,
                                })
                              }
                              className="rounded accent-[var(--accent)]"
                            />
                            <span>
                              Kèm cả đoạn gốc tiếng Trung của chương mẫu (giúp AI học chính xác cách chuyển ngữ)
                            </span>
                          </label>

                          <span className="text-[11px] text-[var(--accent-text)] tabular-nums">
                            Đã nạp ~{resolvedReferenceSample.translatedSample.length} ký tự mẫu từ{' '}
                            {resolvedReferenceSample.chapterTitle}
                          </span>
                        </div>

                        <div className="p-3 rounded-md border border-[var(--line)] bg-[var(--card-2)]/60 max-h-36 overflow-y-auto text-xs leading-relaxed text-[var(--muted)] whitespace-pre-wrap">
                          {resolvedReferenceSample.translatedSample}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            {/* Tab 2: Character Voices, Pronoun Matrix, Story Bible & Per-Novel Directives */}
            {activeStudioTab === 'characters' && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--ink)]">
                      Bảng xưng hô &amp; giọng điệu nhân vật (riêng cho {novel.title})
                    </label>
                    <textarea
                      rows={5}
                      disabled={isBatchRunning}
                      value={currentProfile.characterVoices}
                      onChange={(e) => updateCurrentProfile({ characterVoices: e.target.value })}
                      placeholder={`Ví dụ:\n- Lâm Trần: tính trầm ổn, gặp trưởng bối xưng "đệ tử/vãn bối", đối địch xưng "ta/ngươi".\n- Tiểu sư muội: hoạt bát hay trêu chọc, gọi Lâm Trần là "sư huynh".\n- Hệ thống (nếu có): giọng lạnh lùng, dứt khoát.`}
                      className="w-full p-3 text-xs leading-relaxed rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-medium text-[var(--ink)]">
                      Chỉ thị dịch thuật bổ sung (riêng cho {novel.title})
                    </label>
                    <textarea
                      rows={5}
                      disabled={isBatchRunning}
                      value={currentProfile.customRules}
                      onChange={(e) => updateCurrentProfile({ customRules: e.target.value })}
                      placeholder={`Ví dụ:\n- Giữ nguyên âm Hán-Việt cho tên chiêu thức và pháp bảo.\n- Các câu thơ / kệ ngữ trích dẫn xuống dòng và viết hoa đầu câu trang trọng.\n- Tránh lặp từ "nhất thời", "tức thì".`}
                      className="w-full p-3 text-xs leading-relaxed rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
                    />
                  </div>
                </div>

                {/* Story Bible (Rolling Context Summary) */}
                <div className="p-3.5 rounded-lg border border-[var(--line)] bg-[var(--page)]/80 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[var(--ink)]">
                        Story Bible — Tóm tắt bối cảnh lũy tiến
                      </div>
                      <p className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                        Gửi kèm tóm tắt diễn biến gần nhất vào prompt giúp AI nhớ quan hệ, cảnh giới và mục tiêu nhân vật xuyên suốt hàng trăm chương.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          disabled={isBatchRunning}
                          checked={Boolean(currentProfile.autoUpdateStoryBible)}
                          onChange={(e) =>
                            updateCurrentProfile({ autoUpdateStoryBible: e.target.checked })
                          }
                          className="rounded accent-[var(--accent)]"
                        />
                        <span>Tự cập nhật theo từng đợt (5 chương/lần)</span>
                      </label>
                      <button
                        type="button"
                        disabled={isBatchRunning || updatingBible}
                        onClick={() => void handleManualUpdateStoryBible()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold rounded-md border border-[var(--accent)]/40 text-[var(--accent-text)] hover:bg-[var(--accent)]/10 disabled:opacity-50 cursor-pointer"
                      >
                        {updatingBible ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Sparkles className="w-3 h-3" />
                        )}
                        <span>Tóm tắt từ chương mới nhất</span>
                      </button>
                    </div>
                  </div>
                  <textarea
                    rows={3}
                    disabled={isBatchRunning}
                    value={currentProfile.storyBible || ''}
                    onChange={(e) => updateCurrentProfile({ storyBible: e.target.value })}
                    placeholder="Nhân vật chính đang ở tông môn nào, cảnh giới gì, quan hệ đồng minh/địch thủ nổi bật..."
                    className="w-full p-2.5 text-xs leading-relaxed rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
                  />
                </div>

                {/* Character-pair Pronoun Matrix */}
                <div className="p-3.5 rounded-lg border border-[var(--line)] bg-[var(--page)]/80 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-xs font-semibold text-[var(--ink)]">
                        Ma trận xưng hô theo cặp nhân vật
                      </div>
                      <p className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                        Cố định cách gọi qua lại giữa hai nhân vật để không bị đổi giọng giữa các chương.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={isBatchRunning}
                      onClick={handleAddCharacterPair}
                      className="inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold rounded-md bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-50 cursor-pointer"
                    >
                      <span>+ Thêm cặp</span>
                    </button>
                  </div>

                  {(currentProfile.characterPairs || []).length === 0 ? (
                    <div className="text-[11px] text-[#78716C] dark:text-[#9D978E] italic">
                      Chưa có cặp nhân vật nào. Bấm "+ Thêm cặp" để cố định xưng hô (ví dụ: Lâm Trần ↔ Tô Vãn Tình).
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {(currentProfile.characterPairs || []).map((pair) => (
                        <div
                          key={pair.id}
                          className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center p-2 rounded-md border border-[var(--line)] bg-[var(--card)]"
                        >
                          <input
                            type="text"
                            disabled={isBatchRunning}
                            value={pair.charA}
                            onChange={(e) =>
                              handleUpdateCharacterPair(pair.id, { charA: e.target.value })
                            }
                            placeholder="Nhân vật A"
                            className="sm:col-span-2 px-2 py-1 text-xs rounded border border-[var(--line-2)] bg-transparent text-[var(--ink)]"
                          />
                          <input
                            type="text"
                            disabled={isBatchRunning}
                            value={pair.charB}
                            onChange={(e) =>
                              handleUpdateCharacterPair(pair.id, { charB: e.target.value })
                            }
                            placeholder="Nhân vật B"
                            className="sm:col-span-2 px-2 py-1 text-xs rounded border border-[var(--line-2)] bg-transparent text-[var(--ink)]"
                          />
                          <input
                            type="text"
                            disabled={isBatchRunning}
                            value={pair.aToB}
                            onChange={(e) =>
                              handleUpdateCharacterPair(pair.id, { aToB: e.target.value })
                            }
                            placeholder="A gọi B (vd: sư muội / ta-muội)"
                            className="sm:col-span-3 px-2 py-1 text-xs rounded border border-[var(--line-2)] bg-transparent text-[var(--ink)]"
                          />
                          <input
                            type="text"
                            disabled={isBatchRunning}
                            value={pair.bToA}
                            onChange={(e) =>
                              handleUpdateCharacterPair(pair.id, { bToA: e.target.value })
                            }
                            placeholder="B gọi A (vd: sư huynh / muội-huynh)"
                            className="sm:col-span-3 px-2 py-1 text-xs rounded border border-[var(--line-2)] bg-transparent text-[var(--ink)]"
                          />
                          <div className="sm:col-span-2 flex items-center gap-1">
                            <input
                              type="text"
                              disabled={isBatchRunning}
                              value={pair.note || ''}
                              onChange={(e) =>
                                handleUpdateCharacterPair(pair.id, { note: e.target.value })
                              }
                              placeholder="Ghi chú"
                              className="w-full min-w-0 px-2 py-1 text-xs rounded border border-[var(--line-2)] bg-transparent text-[var(--ink)]"
                            />
                            <button
                              type="button"
                              disabled={isBatchRunning}
                              onClick={() => handleDeleteCharacterPair(pair.id)}
                              aria-label="Xóa cặp xưng hô"
                              className="p-1 text-[#78716C] hover:text-[#9A3412] dark:hover:text-[#E07A5F] cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Tab 3: Pipeline & Technical Controls */}
            {activeStudioTab === 'pipeline' && (
              <div className="p-4 rounded-md border border-[var(--line)] bg-[var(--page)]/90 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-[var(--muted)]">
                  <div className="space-y-3">
                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={useContinuity}
                        onChange={(e) => setUseContinuity(e.target.checked)}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>Truyền ngữ cảnh cuối chương trước để giữ nhất quán xưng hô &amp; mạch truyện</span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={autoPostClean}
                        onChange={(e) => setAutoPostClean(e.target.checked)}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>Tự động chuẩn hóa dấu câu &amp; xóa ngoặc tròn giải thích Hán tự sau khi dịch</span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={chunkLongChapters}
                        onChange={(e) => setChunkLongChapters(e.target.checked)}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>Tự động chia nhỏ chương dài theo ranh giới đoạn văn</span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={preCleanRaw}
                        onChange={(e) => setPreCleanRaw(e.target.checked)}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>Làm sạch rác Raw, dòng quảng cáo &amp; lặp tiêu đề trước khi gửi AI</span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={currentProfile.autoRepairLeftover}
                        onChange={(e) =>
                          updateCurrentProfile({ autoRepairLeftover: e.target.checked })
                        }
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Tự động chạy 1 lượt vá Hán tự sót
                        </strong>{' '}
                        ngay sau khi dịch xong nếu chương vẫn còn chữ Hán
                      </span>
                    </label>

                    {onAutoSyncNovel && (
                      <label className="flex items-start gap-2 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          disabled={isBatchRunning}
                          checked={autoSyncAfterBatch}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setAutoSyncAfterBatch(checked);
                            try {
                              localStorage.setItem(
                                'vanmaccac_auto_sync_after_batch_v1',
                                checked ? '1' : '0'
                              );
                            } catch {
                              // ignore storage errors
                            }
                          }}
                          className="mt-0.5 rounded accent-[var(--accent)]"
                        />
                        <span>
                          <strong className="text-[var(--ink)]">
                            Tự đồng bộ lên Supabase ở nền
                          </strong>{' '}
                          sau khi dịch hàng loạt hoàn tất
                        </span>
                      </label>
                    )}

                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={continueOnError}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setContinueOnError(checked);
                          try {
                            localStorage.setItem(
                              'vanmaccac_batch_continue_on_error_v1',
                              checked ? '1' : '0'
                            );
                          } catch {
                            // ignore storage errors
                          }
                        }}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Tự retry 2 lần (429/503) &amp; bỏ qua chương lỗi
                        </strong>{' '}
                        để hàng đợi chạy tiếp đến hết
                      </span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={notifyOnComplete}
                        onChange={(e) => toggleNotifyOnComplete(e.target.checked)}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Thông báo trình duyệt &amp; âm báo nhẹ
                        </strong>{' '}
                        khi dịch hoàn tất hàng đợi
                      </span>
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 content-start">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                        Độ dài chia đoạn (Chunk)
                      </label>
                      <select
                        disabled={isBatchRunning || !chunkLongChapters}
                        value={currentProfile.chunkMaxChars}
                        onChange={(e) =>
                          updateCurrentProfile({ chunkMaxChars: Number(e.target.value) })
                        }
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] disabled:opacity-50"
                      >
                        <option value={3200}>3.200 ký tự (an toàn timeout)</option>
                        <option value={4800}>4.800 ký tự (mạch liền hơn)</option>
                        <option value={6000}>6.000 ký tự (khuyên dùng Gemini)</option>
                        <option value={8000}>8.000 ký tự (chương dài ít tách)</option>
                        <option value={12000}>12.000 ký tự (tối ưu RPD tối đa)</option>
                        <option value={0}>Không chẻ — nguyên chương</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                        Ngữ cảnh nối chương
                      </label>
                      <select
                        disabled={isBatchRunning || !useContinuity}
                        value={currentProfile.contextChars}
                        onChange={(e) =>
                          updateCurrentProfile({ contextChars: Number(e.target.value) })
                        }
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] disabled:opacity-50"
                      >
                        <option value={500}>~500 ký tự cuối</option>
                        <option value={800}>~800 ký tự cuối</option>
                        <option value={1500}>~1.500 ký tự cuối</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                        Nghỉ giữa các chương (Rate Limit)
                      </label>
                      <select
                        disabled={isBatchRunning}
                        value={delayBetweenChaptersMs}
                        onChange={(e) => setDelayBetweenChaptersMs(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] disabled:opacity-50"
                      >
                        <option value={0}>0 ms — Chạy liên tiếp tối đa</option>
                        <option value={500}>500 ms — Nhẹ nhàng</option>
                        <option value={1200}>1,2 giây — Khuyên dùng cho Free API</option>
                        <option value={2500}>2,5 giây — An toàn RPM thấp</option>
                        <option value={5000}>5,0 giây — Chống nghẽn chặt</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[11px] font-medium text-[#666058] dark:text-[#9D978E]">
                        Số luồng dịch song song
                      </label>
                      <select
                        disabled={isBatchRunning}
                        value={concurrency}
                        onChange={(e) => updateConcurrency(Number(e.target.value))}
                        className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] disabled:opacity-50"
                      >
                        <option value={1}>1 luồng (tuần tự · nối mạch chuẩn)</option>
                        <option value={2}>2 luồng song song (nhanh ~2x)</option>
                        <option value={3}>3 luồng song song (nhanh ~3x)</option>
                        <option value={4}>4 luồng song song (nhiều key)</option>
                        <option value={5}>5 luồng song song (tối ưu đa key)</option>
                        <option value={6}>6 luồng song song (tối đa tốc độ)</option>
                      </select>
                      <p className="text-[10.5px] text-[#666058] dark:text-[#9D978E]">
                        Gợi ý hiện tại: <strong>{recommendedConcurrency} luồng</strong> (tự xoay vòng
                        Round-Robin qua từng key).
                      </p>
                    </div>
                  </div>

                  {(() => {
                    const usesXingchiPrimary = aiConfig.primarySlot.provider === 'xingchi';
                    const usesXingchiSecondary = aiConfig.secondarySlot?.provider === 'xingchi';
                    if (!usesXingchiPrimary && !usesXingchiSecondary) return null;
                    const catalog = aiConfig.xingchi.discoveredModels || [];
                    const selectedXingchiModel = usesXingchiPrimary
                      ? aiConfig.primarySlot.model
                      : aiConfig.secondarySlot?.model || aiConfig.xingchi.model;
                    const isModelMissing =
                      catalog.length > 0 &&
                      Boolean(selectedXingchiModel) &&
                      !catalog.includes(selectedXingchiModel);
                    const suggestedModel = catalog.includes('gpt-6.1-sol')
                      ? 'gpt-6.1-sol'
                      : catalog[0];
                    return (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 rounded-md border border-[#9A3412]/30 bg-[#9A3412]/5 text-[11px] text-[#7C2D12] dark:text-[#FDBA74]">
                        <span>
                          {isModelMissing
                            ? `Cảnh báo: Model Xingchi "${selectedXingchiModel}" không có trong danh mục /v1/models (dễ lỗi 404).`
                            : 'XingchiAPI tự bật stream=true & nghỉ nhẹ 0,7–1,3s/chương để tránh WAF anti-batch; nên giữ 1–2 luồng.'}
                        </span>
                        {isModelMissing && suggestedModel && (
                          <button
                            type="button"
                            disabled={isBatchRunning}
                            onClick={() =>
                              onChangeAIConfig((prev) => ({
                                ...prev,
                                xingchi: { ...prev.xingchi, model: suggestedModel },
                                ...(prev.primarySlot.provider === 'xingchi'
                                  ? {
                                      primarySlot: {
                                        ...prev.primarySlot,
                                        model: suggestedModel,
                                      },
                                    }
                                  : {}),
                                ...(prev.secondarySlot?.provider === 'xingchi'
                                  ? {
                                      secondarySlot: {
                                        ...prev.secondarySlot,
                                        model: suggestedModel,
                                      },
                                    }
                                  : {}),
                              }))
                            }
                            className="px-2 py-0.5 rounded border border-[#9A3412]/40 hover:bg-[#9A3412]/15 font-medium cursor-pointer"
                          >
                            Đổi sang {suggestedModel}
                          </button>
                        )}
                      </div>
                    );
                  })()}

                  {/* Smart 3-Level Parallel Optimization Controls */}
                  <div className="mt-3 pt-3 border-t border-[var(--line)] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 text-[11px]">
                    <label className="flex items-start gap-2 p-2 rounded border border-[var(--accent)]/30 bg-[var(--accent)]/5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={smartCompactPrompt}
                        onChange={(e) => {
                          setSmartCompactPrompt(e.target.checked);
                          writeBoolPref('vanmaccac_batch_smart_compact_v1', e.target.checked);
                        }}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Prompt gọn thông minh
                        </strong>
                        <br />
                        <span className="text-[#666058] dark:text-[#9D978E]">
                          Giữ trọn quy tắc &amp; từ điển khớp đoạn, giảm token thừa
                        </span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2 p-2 rounded border border-[var(--accent)]/30 bg-[var(--accent)]/5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={batchPackEnabled}
                        onChange={(e) => {
                          setBatchPackEnabled(e.target.checked);
                          writeBoolPref('vanmaccac_batch_pack_v1', e.target.checked);
                        }}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Gộp chương ngắn (Batch Pack)
                        </strong>
                        <br />
                        <span className="text-[#666058] dark:text-[#9D978E]">
                          Gemini: 2–3 ch (≤7.5k) · Xingchi: 2 ch (≤5.2k) / 1 req
                        </span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2 p-2 rounded border border-[var(--line)] bg-[var(--card)]/70 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={preScanTermsBeforeBatch}
                        onChange={(e) => {
                          setPreScanTermsBeforeBatch(e.target.checked);
                          writeBoolPref('vanmaccac_batch_prescan_v1', e.target.checked);
                        }}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Tiền quét thuật ngữ cả đợt
                        </strong>
                        <br />
                        <span className="text-[#666058] dark:text-[#9D978E]">
                          Tốn thêm 1 lượt gọi AI trước khi dịch (tắt mặc định)
                        </span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2 p-2 rounded border border-[var(--line)] bg-[var(--card)]/70 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={asyncRepairQueueEnabled}
                        onChange={(e) => {
                          setAsyncRepairQueueEnabled(e.target.checked);
                          writeBoolPref('vanmaccac_batch_async_repair_v1', e.target.checked);
                        }}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Hàng đợi vá Hán tự tách riêng
                        </strong>
                        <br />
                        <span className="text-[#666058] dark:text-[#9D978E]">
                          Dịch xong sang chương mới ngay, vá chạy nền
                        </span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2 p-2 rounded border border-[var(--line)] bg-[var(--card)]/70 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={parallelChunksEnabled}
                        onChange={(e) => {
                          setParallelChunksEnabled(e.target.checked);
                          writeBoolPref('vanmaccac_batch_parallel_chunks_v1', e.target.checked);
                        }}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Song song cấp phân đoạn (Chunk)
                        </strong>
                        <br />
                        <span className="text-[#666058] dark:text-[#9D978E]">
                          Tăng tốc chương dài khi gần cuối hàng đợi
                        </span>
                      </span>
                    </label>

                    <label className="flex items-start gap-2 p-2 rounded border border-[var(--line)] bg-[var(--card)]/70 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        disabled={isBatchRunning}
                        checked={adaptiveThrottleEnabled}
                        onChange={(e) => {
                          setAdaptiveThrottleEnabled(e.target.checked);
                          writeBoolPref('vanmaccac_batch_aimd_v1', e.target.checked);
                        }}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Tự điều tiết tốc độ (AIMD)
                        </strong>
                        <br />
                        <span className="text-[#666058] dark:text-[#9D978E]">
                          Tự hạ luồng khi gặp 429/503, tự tăng lại khi êm
                        </span>
                      </span>
                    </label>

                    <label
                      className={`flex items-start gap-2 p-2 rounded border border-[var(--line)] bg-[var(--card)]/70 select-none ${
                        canUseHybridPool ? 'cursor-pointer' : 'opacity-55 cursor-not-allowed'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={isBatchRunning || !canUseHybridPool}
                        checked={hybridPoolEnabled && canUseHybridPool}
                        onChange={(e) => {
                          setHybridPoolEnabled(e.target.checked);
                          writeBoolPref('vanmaccac_batch_hybrid_pool_v1', e.target.checked);
                        }}
                        className="mt-0.5 rounded accent-[var(--accent)]"
                      />
                      <span>
                        <strong className="text-[var(--ink)]">
                          Chạy lai Index-Translate + Gemini
                        </strong>
                        <br />
                        <span className="text-[#666058] dark:text-[#9D978E]">
                          {canUseHybridPool
                            ? 'Chia luồng dịch + giao Gemini vá Hán & Story Bible'
                            : 'Cần bật Index-Translate & có sẵn key Gemini'}
                        </span>
                      </span>
                    </label>
                  </div>
                </div>

                <div className="pt-2 border-t border-[var(--line)]">
                  <div className="text-[11px] font-medium text-[#666058] dark:text-[#9D978E] mb-1">
                    Quy tắc nền mặc định:
                  </div>
                  <pre className="p-2.5 rounded-md border border-[var(--line)] bg-[var(--card-2)]/60 text-[11px] leading-relaxed text-[#57524C] dark:text-[#9D978E] whitespace-pre-wrap font-sans-ui max-h-36 overflow-y-auto">
                    {DEFAULT_XIANXIA_MASTER_RULES}
                  </pre>
                </div>
              </div>
            )}

            {/* Collapsible Live System Instruction Preview */}
            {showPromptPreview && (
              <div className="p-4 rounded-md border border-[var(--accent)]/30 bg-[var(--page)] space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[var(--accent-text)]">
                    System Instruction thực tế sẽ gửi AI khi dịch &ldquo;{novel.title}&rdquo;
                  </span>
                  <span className="text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                    {livePromptPreview.systemInstruction.length.toLocaleString('vi-VN')} ký tự
                  </span>
                </div>
                <pre className="text-[11px] leading-relaxed text-[var(--muted)] whitespace-pre-wrap font-sans-ui max-h-60 overflow-y-auto">
                  {livePromptPreview.systemInstruction}
                </pre>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Complete Xuan-Paper & Celadon Jade Batch Progress Bar */}
      {batchProgress &&
        (() => {
          const formatDuration = (ms: number) => {
            const totalSec = Math.max(0, Math.floor(ms / 1000));
            const mins = Math.floor(totalSec / 60);
            const secs = totalSec % 60;
            return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
          };

          const activeSubProgress =
            batchProgress.phase === 'cleaning'
              ? 0.92
              : batchProgress.phase === 'translating'
              ? Math.max(
                  0.08,
                  (batchProgress.currentChunk - 0.35) / Math.max(1, batchProgress.totalChunks)
                )
              : 0;

          const pct =
            batchProgress.phase === 'completed'
              ? 100
              : Math.min(
                  99,
                  Math.round(
                    ((batchProgress.done + batchProgress.failed + activeSubProgress) /
                      Math.max(1, batchProgress.total)) *
                      100
                  )
                );

          const avgMsPerChapter = batchProgress.done > 0 ? elapsedMs / batchProgress.done : 0;
          const remainingChapters = Math.max(
            0,
            batchProgress.total - batchProgress.done - batchProgress.failed
          );
          const etaMs =
            isBatchRunning && batchProgress.done > 0
              ? Math.round(avgMsPerChapter * remainingChapters)
              : null;

          const isError = batchProgress.phase === 'error';
          const isPaused = batchProgress.phase === 'paused';
          const isDone = batchProgress.phase === 'completed';

          return (
            <section
              aria-live="polite"
              className="p-5 rounded-md border border-[var(--line)] bg-[var(--card-2)] space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2.5">
                    {isBatchRunning ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[var(--accent-text)] shrink-0" />
                    ) : isDone ? (
                      <CheckCircle2 className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
                    ) : isError ? (
                      <AlertTriangle className="w-4 h-4 text-[var(--bad)] shrink-0" />
                    ) : (
                      <PauseCircle className="w-4 h-4 text-[#78716C] dark:text-[#A8A29B] shrink-0" />
                    )}

                    <h2 className="font-display text-xl font-semibold text-[var(--ink)] truncate">
                      {batchProgress.phase === 'prescan' &&
                        `Pha 1/3 · Đang tiền quét thuật ngữ cho cụm ${Math.min(6, batchProgress.total)} chương...`}
                      {batchProgress.phase === 'translating' &&
                        (batchProgress.activeWorkers.length > 1
                          ? `Đang dịch song song ${batchProgress.activeWorkers.length} chương (${batchProgress.done}/${batchProgress.total} hoàn tất)`
                          : `Đang chuyển ngữ chương ${batchProgress.currentChapterIndex + 1}/${batchProgress.total}: ${batchProgress.currentChapterTitle}`)}
                      {batchProgress.phase === 'cleaning' &&
                        `${batchProgress.statusDetail || 'Đang làm sạch'}: ${batchProgress.currentChapterTitle}`}
                      {isDone &&
                        `Hoàn tất dịch hàng loạt ${batchProgress.done}/${batchProgress.total} chương`}
                      {isPaused &&
                        `Đã tạm dừng · Hoàn thành ${batchProgress.done}/${batchProgress.total} chương`}
                      {isError && `Dừng do lỗi tại "${batchProgress.currentChapterTitle}"`}
                    </h2>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#666058] dark:text-[#9D978E] tabular-nums pl-6">
                    <span>
                      Tiến độ:{' '}
                      <strong className="text-[var(--ink)]">
                        {batchProgress.done}/{batchProgress.total} chương
                      </strong>
                    </span>
                    {isBatchRunning && batchProgress.totalChunks > 1 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          Phân đoạn {batchProgress.currentChunk}/{batchProgress.totalChunks}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      AI: <span className="font-mono-code">{batchProgress.providerLabel}</span>
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>Đã chạy {formatDuration(elapsedMs)}</span>
                    </span>
                    {etaMs !== null && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Ước tính còn ~{formatDuration(etaMs)}</span>
                      </>
                    )}
                    {batchProgress.effectiveWorkers > 1 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-[var(--accent-text)]">
                          {batchProgress.effectiveWorkers}/{batchProgress.targetWorkers} luồng
                        </span>
                      </>
                    )}
                    {batchProgress.repairPending > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Chờ vá Hán: {batchProgress.repairPending}</span>
                      </>
                    )}
                    {(batchProgress.preScannedCount || 0) > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Khóa {batchProgress.preScannedCount} thuật ngữ</span>
                      </>
                    )}
                    {(batchProgress.bibleWavesUpdated || 0) > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Story Bible: {batchProgress.bibleWavesUpdated} đợt</span>
                      </>
                    )}
                    {batchProgress.adaptiveNote && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#9A3412] dark:text-[#FDBA74] font-medium">
                          {batchProgress.adaptiveNote}
                        </span>
                      </>
                    )}
                    {batchProgress.failed > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[var(--bad)] font-medium">
                          {batchProgress.failed} lỗi
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0">
                  <span
                    className={`font-display text-3xl font-semibold tabular-nums leading-none ${
                      isError
                        ? 'text-[var(--bad)]'
                        : isPaused
                        ? 'text-[var(--muted)]'
                        : 'text-[var(--accent-text)]'
                    }`}
                  >
                    {pct}%
                  </span>

                  {isBatchRunning ? (
                    <button
                      type="button"
                      onClick={() => {
                        cancelRef.current = true;
                      }}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md bg-[#9A3412] text-[var(--accent-ink)] hover:bg-[#7C2D12] transition-colors cursor-pointer"
                    >
                      <Square className="w-3 h-3 fill-current" />
                      <span>Dừng dịch</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setBatchProgress(null)}
                      aria-label="Đóng bảng tiến trình"
                      className="p-1.5 rounded-md border border-[var(--line-2)] text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <div
                  role="progressbar"
                  aria-valuenow={pct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  className="w-full h-2.5 rounded-full bg-[#E3DDD1] dark:bg-[#232725] overflow-hidden"
                >
                  <div
                    style={{ width: `${pct}%` }}
                    className={`h-full rounded-full transition-[width] duration-300 ease-out ${
                      isError
                        ? 'bg-[#9A3412] dark:bg-[#E07A5F]'
                        : isPaused
                        ? 'bg-[#78716C] dark:bg-[#9D978E]'
                        : 'bg-[var(--accent)]'
                    }`}
                  />
                </div>

                {isBatchRunning && batchProgress.activeWorkers.length > 0 && (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 pt-1">
                    {batchProgress.activeWorkers.map((w) => {
                      const stageLabel =
                        w.stage === 'repairing'
                          ? 'Vá Hán nền'
                          : w.stage === 'cleaning'
                          ? 'Làm sạch'
                          : w.stage === 'retrying'
                          ? 'Thử lại'
                          : `Đoạn ${w.chunk}/${w.totalChunks}`;
                      const label = w.workerId > 100 ? `V${w.workerId - 100}` : `L${w.workerId}`;
                      return (
                        <div
                          key={w.workerId}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-[var(--line-2)] bg-[var(--page)] text-[11px] min-w-0"
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="font-mono-code font-semibold text-[var(--accent-text)] shrink-0">
                              {label}
                            </span>
                            <span className="truncate text-[var(--ink)]">
                              {w.chapterTitle}
                            </span>
                          </div>
                          <span className="text-[10px] text-[#666058] dark:text-[#9D978E] whitespace-nowrap shrink-0 tabular-nums">
                            {w.note ? `${stageLabel} · ${w.note}` : stageLabel}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {batchProgress.steps.length > 1 && batchProgress.steps.length <= 48 && (
                  <div className="flex items-center gap-1 pt-0.5">
                    {batchProgress.steps.map((step, sIdx) => {
                      const colorClass =
                        step.status === 'done'
                          ? 'bg-[var(--accent)]'
                          : step.status === 'running' || step.status === 'cleaning'
                          ? 'bg-[var(--accent)]/55 dark:bg-[#6EE7B7]/70'
                          : step.status === 'error'
                          ? 'bg-[#9A3412] dark:bg-[#E07A5F]'
                          : 'bg-[#DDD6C8] dark:bg-[#2B302E]';
                      const statusLabel =
                        step.status === 'done'
                          ? 'Đã xong'
                          : step.status === 'running'
                          ? 'Đang dịch'
                          : step.status === 'cleaning'
                          ? 'Đang làm sạch'
                          : step.status === 'error'
                          ? `Lỗi: ${step.error || ''}`
                          : step.status === 'cancelled'
                          ? 'Đã hủy'
                          : 'Chờ dịch';
                      return (
                        <div
                          key={step.id}
                          title={`${sIdx + 1}. ${step.title} — ${statusLabel}`}
                          className={`flex-1 h-1.5 rounded-xs transition-colors ${colorClass}`}
                        />
                      );
                    })}
                  </div>
                )}

                {/* Token estimate & Key Rotation Log */}
                {(batchTokenStats.calls > 0 || keyRotationLogs.length > 0) && (() => {
                  const activeProv = aiConfig.primarySlot.provider;
                  const gCool = countCooldownKeys('gemini', geminiMaskedKeys);
                  const xMasked = (aiConfig.xingchi.apiKeys || []).map((k) => k.masked).filter(Boolean);
                  const fMasked = (aiConfig.freeOpenAI?.apiKeys || []).map((k) => k.masked).filter(Boolean);
                  const xCool = countCooldownKeys('xingchi', xMasked);
                  const fCool = countCooldownKeys('free_openai', fMasked);
                  const totalCoolingCount = gCool.coolingCount + xCool.coolingCount + fCool.coolingCount;
                  const minCoolingSecCandidates = [gCool, xCool, fCool]
                    .filter((c) => c.coolingCount > 0 && c.minRemainingSec > 0)
                    .map((c) => c.minRemainingSec);
                  const minRemainingSec =
                    minCoolingSecCandidates.length > 0 ? Math.min(...minCoolingSecCandidates) : 0;
                  const exhaustedActiveCount =
                    activeProv === 'xingchi'
                      ? (aiConfig.xingchi.apiKeys || []).filter((k) => k.status === 'quota_exhausted').length
                      : activeProv === 'free_openai'
                      ? (aiConfig.freeOpenAI?.apiKeys || []).filter((k) => k.status === 'quota_exhausted').length
                      : exhaustedGeminiKeyCount;
                  const avgReqPerChapter =
                    batchProgress.done > 0
                      ? (batchTokenStats.calls / batchProgress.done).toFixed(2)
                      : null;
                  return (
                    <div className="pt-2 border-t border-[var(--line)] space-y-2 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[var(--muted)] tabular-nums">
                        <span>
                          Ước tính token:{' '}
                          <strong className="text-[var(--ink)]">
                            ~{batchTokenStats.inputTokens.toLocaleString()} vào / ~
                            {batchTokenStats.outputTokens.toLocaleString()} ra
                          </strong>{' '}
                          ({batchTokenStats.calls} lượt gọi
                          {avgReqPerChapter !== null && (
                            <>
                              {' '}· TB{' '}
                              <strong className="text-[var(--accent-text)]">
                                {avgReqPerChapter} req/chương
                              </strong>
                            </>
                          )}
                          )
                        </span>
                        <div className="flex flex-wrap items-center gap-3">
                          {(totalCoolingCount > 0 || exhaustedActiveCount > 0) && (
                            <span className="text-[10.5px]">
                              {totalCoolingCount > 0 && (
                                <span className="text-[#9A6324] dark:text-[#FDBA74] font-medium mr-2">
                                  Nghỉ RPM: {totalCoolingCount} key (~{minRemainingSec}s)
                                </span>
                              )}
                              {exhaustedActiveCount > 0 && (
                                <span className="text-[var(--bad)] font-medium">
                                  Hết RPD ngày: {exhaustedActiveCount} key
                                </span>
                              )}
                            </span>
                          )}
                          <span>
                            Chi phí ước tính:{' '}
                            <strong className="text-[var(--accent-text)]">
                              ~$
                              {(
                                (batchTokenStats.inputTokens * 0.15 +
                                  batchTokenStats.outputTokens * 0.6) /
                                1_000_000
                              ).toFixed(4)}
                            </strong>
                          </span>
                        </div>
                      </div>

                      {keyRotationLogs.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {keyRotationLogs.slice(0, 8).map((log, lIdx) => (
                            <span
                              key={`${log.maskedKey}-${log.index}-${lIdx}`}
                              title={log.message || log.status}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono-code text-[10px] border ${
                                log.status === 'success'
                                  ? 'border-[var(--accent)]/30 bg-[var(--accent)]/8 text-[var(--accent-text)]'
                                  : log.rateLimited
                                  ? 'border-[#B45309]/35 bg-[#B45309]/10 text-[#B45309] dark:text-[#FDBA74]'
                                  : 'border-[#9A3412]/35 bg-[#9A3412]/10 text-[var(--bad)]'
                              }`}
                            >
                              <span>{log.maskedKey}</span>
                              <span className="font-sans">
                                ·{' '}
                                {log.status === 'success'
                                  ? 'OK'
                                  : log.rateLimited
                                  ? `Nghỉ RPM${log.retryDelayMs ? ` ${Math.ceil(log.retryDelayMs / 1000)}s` : ''}`
                                  : log.status === 'quota_exhausted'
                                  ? 'Hết RPD'
                                  : log.status === 'invalid'
                                  ? 'Key lỗi'
                                  : 'Lỗi'}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>
            </section>
          );
        })()}

      {notice && !batchProgress && (
        <div className="px-4 py-2.5 text-xs rounded-md border border-[var(--accent)]/30 bg-[var(--accent)]/5 text-[var(--accent-text)]">
          {notice}
        </div>
      )}
      {errorMsg && (
        <div className="px-4 py-2.5 text-xs rounded-md border border-[#9A3412]/30 bg-[#9A3412]/5 text-[var(--bad)]">
          {errorMsg}
        </div>
      )}

      {autoSyncBanner && (
        <div
          className={`px-4 py-2.5 rounded-md border text-xs flex items-center justify-between gap-3 ${
            autoSyncBanner.status === 'syncing'
              ? 'border-[var(--accent)]/30 bg-[var(--accent)]/5 text-[var(--accent-text)]'
              : autoSyncBanner.status === 'ok'
              ? 'border-[var(--accent)]/40 bg-[var(--accent)]/10 text-[var(--accent-text)]'
              : 'border-[#9A3412]/35 bg-[#9A3412]/5 text-[var(--bad)]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {autoSyncBanner.status === 'syncing' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
            ) : autoSyncBanner.status === 'ok' ? (
              <CloudUpload className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span className="truncate">{autoSyncBanner.message}</span>
          </div>
          {autoSyncBanner.status !== 'syncing' && (
            <button
              type="button"
              onClick={() => setAutoSyncBanner(null)}
              className="p-0.5 rounded opacity-70 hover:opacity-100 cursor-pointer shrink-0"
              aria-label="Đóng thông báo đồng bộ"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {!isBatchRunning &&
        checkpoint &&
        checkpoint.novelId === novel.id &&
        (checkpoint.pendingChapterIds.length > 0 || checkpoint.failedChapterIds.length > 0) && (
          <div className="p-4 rounded-md border border-[var(--accent)]/35 bg-[var(--card-2)] flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="space-y-0.5">
              <div className="font-semibold text-[var(--ink)]">
                Phát hiện phiên dịch hàng loạt chưa hoàn tất cho &ldquo;{novel.title}&rdquo;
              </div>
              <div className="text-[#666058] dark:text-[#9D978E] tabular-nums">
                Đã xong {checkpoint.completedChapterIds.length}/{checkpoint.totalCount} chương ·{' '}
                {checkpoint.pendingChapterIds.length} chương chờ dịch ·{' '}
                {checkpoint.failedChapterIds.length} chương lỗi
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {checkpoint.pendingChapterIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleStartBatchTranslation(checkpoint.pendingChapterIds)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] font-medium whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>Dịch tiếp {checkpoint.pendingChapterIds.length} chương còn lại</span>
                </button>
              )}
              {checkpoint.failedChapterIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => void handleStartBatchTranslation(checkpoint.failedChapterIds)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#9A3412] text-[var(--accent-ink)] dark:bg-[#E07A5F]  font-medium whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Thử lại {checkpoint.failedChapterIds.length} chương lỗi</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => saveCheckpoint(null)}
                className="px-3 py-1.5 rounded-md border border-[var(--line-2)] text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
              >
                Xóa tiến trình
              </button>
            </div>
          </div>
        )}

      {/* Chapter Queue Table & Live Output Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 rounded-md border border-[var(--line)] bg-[var(--card)] dark:bg-[#111412] overflow-hidden">
          {/* Header Row 1: Quick Selection & Batch Translate CTA */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--line)] bg-[var(--card-2)] dark:bg-[#161A18]">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={selectUntranslated}
                className="px-2.5 py-1 rounded border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer"
              >
                Chưa dịch
              </button>
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={selectWithLeftover}
                className="px-2.5 py-1 rounded border border-[var(--line-2)] text-[#9A3412] dark:text-[#E07A5F] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer"
              >
                Còn Hán tự sót
              </button>
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={selectAllWithRaw}
                className="px-2.5 py-1 rounded border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer"
              >
                Chọn tất cả
              </button>
              <button
                type="button"
                disabled={isBatchRunning}
                onClick={invertVisibleSelection}
                className="px-2.5 py-1 rounded border border-[var(--line-2)] text-[var(--muted)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer"
              >
                Đảo chọn
              </button>
              <button
                type="button"
                disabled={isBatchRunning || selectedChapterIds.size === 0}
                onClick={() => setSelectedChapterIds(new Set())}
                className="px-2.5 py-1 rounded border border-[var(--line-2)] text-[#666058] dark:text-[#9D978E] disabled:opacity-45 cursor-pointer"
              >
                Bỏ chọn
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onAddGlossaryEntry && (
                <button
                  type="button"
                  disabled={isBatchRunning || extractingTerms}
                  onClick={() => void handleExtractTermsFromRaw()}
                  title="Dùng AI quét trước các chương Raw đã chọn (hoặc 3 chương chưa dịch đầu) để rút trích tên nhân vật, cảnh giới, tông môn vào Từ điển"
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border border-[var(--accent)]/45 text-[var(--accent-text)] hover:bg-[var(--accent)]/10 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {extractingTerms ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{extractingTerms ? 'Đang rút trích...' : 'Rút trích Raw'}</span>
                </button>
              )}

              <select
                aria-label="Số luồng dịch song song"
                disabled={isBatchRunning}
                value={concurrency}
                onChange={(e) => updateConcurrency(Number(e.target.value))}
                title="Chọn số chương dịch song song cùng lúc"
                className="px-2 py-2 text-xs rounded-md border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] disabled:opacity-45 cursor-pointer"
              >
                <option value={1}>1 luồng</option>
                <option value={2}>2 luồng</option>
                <option value={3}>3 luồng</option>
                <option value={4}>4 luồng</option>
                <option value={5}>5 luồng</option>
                <option value={6}>6 luồng</option>
              </select>

              <button
                type="button"
                disabled={isBatchRunning || selectedChapterIds.size === 0}
                onClick={() => void handleStartBatchTranslation()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-45 dark:bg-[#5B9A84]  transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span className="tabular-nums">
                  Dịch Hàng Loạt ({selectedChapterIds.size} chương)
                </span>
              </button>
            </div>
          </div>

          {showExtractedPanel && extractedTerms.length > 0 && (
            <div className="px-5 py-4 border-b border-[var(--line)] bg-[var(--accent)]/[0.04] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-semibold text-[var(--ink)]">
                  AI đề xuất {extractedTerms.length} tên riêng &amp; cảnh giới từ Raw (đã chọn{' '}
                  {extractedTerms.filter((t) => t.selected).length})
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setExtractedTerms((prev) => {
                        const allOn = prev.every((item) => item.selected);
                        return prev.map((item) => ({ ...item, selected: !allOn }));
                      })
                    }
                    className="px-2.5 py-1 rounded border border-[var(--line-2)] text-[11px] text-[var(--muted)] cursor-pointer"
                  >
                    Đảo chọn tất cả
                  </button>
                  <button
                    type="button"
                    onClick={handleCommitExtractedTerms}
                    className="px-3 py-1 rounded bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-semibold cursor-pointer"
                  >
                    Thêm vào Từ điển ({extractedTerms.filter((t) => t.selected).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowExtractedPanel(false)}
                    className="p-1 rounded text-[#666058] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                    aria-label="Đóng bảng rút trích"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-0.5">
                {extractedTerms.map((term, idx) => (
                  <div
                    key={`${term.hanzi}-${idx}`}
                    className={`flex items-center gap-2 p-2 rounded border text-xs ${
                      term.selected
                        ? 'border-[var(--accent)]/40 bg-[var(--card)]'
                        : 'border-[var(--line)] opacity-60 bg-[#F5F1E8]/50 dark:bg-[#0F1210]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={term.selected}
                      onChange={(e) =>
                        setExtractedTerms((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, selected: e.target.checked } : item
                          )
                        )
                      }
                      className="rounded accent-[var(--accent)] shrink-0"
                    />
                    <span className="font-semibold text-[#9A3412] dark:text-[#E07A5F] shrink-0">
                      {term.hanzi}
                    </span>
                    <input
                      type="text"
                      value={term.vietnamese}
                      onChange={(e) =>
                        setExtractedTerms((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, vietnamese: e.target.value } : item
                          )
                        )
                      }
                      className="min-w-0 flex-1 px-1.5 py-0.5 rounded border border-[var(--line-2)] bg-transparent text-[var(--ink)] text-xs"
                    />
                    <select
                      value={term.category}
                      onChange={(e) =>
                        setExtractedTerms((prev) =>
                          prev.map((item, i) =>
                            i === idx
                              ? { ...item, category: e.target.value as GlossaryEntry['category'] }
                              : item
                          )
                        )
                      }
                      className="px-1 py-0.5 rounded border border-[var(--line-2)] bg-[var(--card)] text-[10.5px] text-[var(--muted)] shrink-0"
                    >
                      <option value="Nhân Vật">Nhân Vật</option>
                      <option value="Cảnh Giới">Cảnh Giới</option>
                      <option value="Tông Môn">Tông Môn</option>
                      <option value="Công Pháp">Công Pháp</option>
                      <option value="Khác">Khác</option>
                    </select>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Header Row 2: Sorting, Status Filtering & Search */}
          <div className="px-5 py-3 border-b border-[var(--line)] bg-[var(--card)] dark:bg-[#121513] space-y-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center">
              <div className="sm:col-span-5 flex items-center gap-1.5">
                <select
                  aria-label="Sắp xếp danh sách chương"
                  disabled={isBatchRunning}
                  value={sortMode}
                  onChange={(e) => setSortMode(e.target.value as ChapterSortMode)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[var(--line-2)] bg-[#F5F1E8]/60 dark:bg-[#171B19] text-[var(--ink)]"
                >
                  {CHAPTER_SORT_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      Sắp xếp: {opt.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={isBatchRunning}
                  onClick={handleToggleSortDirection}
                  title="Đảo chiều sắp xếp"
                  aria-label="Đảo chiều sắp xếp"
                  className="p-1.5 rounded-md border border-[var(--line-2)] bg-[#F5F1E8]/60 dark:bg-[#171B19] text-[var(--muted)] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] disabled:opacity-45 cursor-pointer shrink-0"
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="sm:col-span-3">
                <select
                  aria-label="Lọc trạng thái chương"
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value as ChapterFilterStatus)}
                  className="w-full px-2.5 py-1.5 text-xs rounded-md border border-[var(--line-2)] bg-[#F5F1E8]/60 dark:bg-[#171B19] text-[var(--ink)]"
                >
                  {CHAPTER_FILTER_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      Lọc: {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="sm:col-span-4 relative">
                <Search className="w-3.5 h-3.5 text-[#78716C] dark:text-[#8C867E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={queueSearch}
                  onChange={(e) => setQueueSearch(e.target.value)}
                  placeholder="Tìm số hoặc tên chương..."
                  className="w-full pl-8 pr-7 py-1.5 text-xs rounded-md border border-[var(--line-2)] bg-[#F5F1E8]/60 dark:bg-[#171B19] text-[var(--ink)]"
                />
                {queueSearch && (
                  <button
                    type="button"
                    onClick={() => setQueueSearch('')}
                    aria-label="Xóa tìm kiếm"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Header Row 3: Fast Range Expression Selector */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <div className="relative flex-1 min-w-[210px]">
                <Hash className="w-3.5 h-3.5 text-[var(--accent-text)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  disabled={isBatchRunning}
                  value={rangeInput}
                  onChange={(e) => setRangeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      applyRangeSelection('replace');
                    }
                  }}
                  placeholder="Chọn nhanh khoảng chương (VD: 1-50, 68, 80-)"
                  className="w-full pl-8 pr-3 py-1.5 text-xs rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)] disabled:opacity-50"
                />
              </div>

              <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)] cursor-pointer select-none whitespace-nowrap">
                <input
                  type="checkbox"
                  disabled={isBatchRunning}
                  checked={rangeOnlyUntranslated}
                  onChange={(e) => setRangeOnlyUntranslated(e.target.checked)}
                  className="rounded accent-[var(--accent)]"
                />
                <span>Chỉ chưa dịch</span>
              </label>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={isBatchRunning || !rangeInput.trim()}
                  onClick={() => applyRangeSelection('replace')}
                  className="px-2.5 py-1.5 text-xs font-medium rounded-md bg-[var(--accent)]/12 text-[var(--accent-text)] border border-[var(--accent)]/30 hover:bg-[var(--accent)]/15 disabled:opacity-45 cursor-pointer"
                >
                  Chọn khoảng
                </button>
                <button
                  type="button"
                  disabled={isBatchRunning || !rangeInput.trim()}
                  onClick={() => applyRangeSelection('add')}
                  title="Cộng thêm khoảng chương này vào danh sách đã chọn"
                  className="px-2 py-1.5 text-xs rounded-md border border-[var(--line-2)] text-[var(--ink)] hover:bg-[#F3EFE6] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer"
                >
                  + Thêm
                </button>
                <button
                  type="button"
                  disabled={isBatchRunning || !rangeInput.trim()}
                  onClick={() => applyRangeSelection('remove')}
                  title="Loại bỏ khoảng chương này khỏi danh sách đã chọn"
                  className="px-2 py-1.5 text-xs rounded-md border border-[var(--line-2)] text-[#666058] dark:text-[#9D978E] hover:bg-[#F3EFE6] dark:hover:bg-[#1E2320] disabled:opacity-45 cursor-pointer"
                >
                  - Bỏ
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
              <span>
                Hiển thị {displayedChapters.length}/{novel.chapters.length} chương
                {selectedChapterIds.size > 0
                  ? ` · Đang chọn ${selectedChapterIds.size} chương (dịch theo thứ tự danh sách)`
                  : ''}
              </span>

              {rangePreview ? (
                rangePreview.valid ? (
                  <span className="text-[var(--accent-text)] font-medium">
                    Khớp {rangePreview.matchedIds.length} chương hợp lệ (nhấn Enter để chọn)
                  </span>
                ) : (
                  <span className="text-[var(--bad)]">{rangePreview.error}</span>
                )
              ) : (
                <span>Mẹo: Giữ Shift + Click ô tick để chọn liền một đoạn chương</span>
              )}
            </div>
          </div>

          <div className="divide-y divide-[#E3DDD1] dark:divide-[#232725] max-h-[600px] overflow-y-auto overscroll-contain [contain:layout_paint_style]">
            {displayedChapters.length === 0 ? (
              <div className="px-5 py-12 text-center text-xs text-[#666058] dark:text-[#9D978E] space-y-2">
                <p>Không tìm thấy chương nào khớp với bộ lọc hiện tại.</p>
                {(filterStatus !== 'all' || queueSearch.trim()) && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterStatus('all');
                      setQueueSearch('');
                    }}
                    className="text-[var(--accent-text)] hover:underline cursor-pointer"
                  >
                    Đặt lại bộ lọc &amp; tìm kiếm
                  </button>
                )}
              </div>
            ) : (
              renderedChapters.map((ch, idx) => {
                const hasRaw = NON_WHITESPACE_RE.test(ch.rawText);
                const metric = chapterMetrics.get(ch.id);
                const isRunning = isBatchRunning && batchProgress?.currentChapterId === ch.id;
                const err = chapterErrors[ch.id];
                const effectiveNum = resolveEffectiveChapterNumber(ch, idx);

                return (
                  <div
                    key={ch.id}
                    className={`flex items-center justify-between gap-3 px-5 py-3 text-sm [content-visibility:auto] [contain-intrinsic-size:auto_64px] ${
                      isRunning ? 'bg-[var(--accent)]/12' : ''
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <input
                        type="checkbox"
                        disabled={!hasRaw || isBatchRunning}
                        checked={selectedChapterIds.has(ch.id)}
                        onMouseDown={(e) => {
                          shiftHeldRef.current = e.shiftKey;
                        }}
                        onChange={() => {
                          const useShift = shiftHeldRef.current;
                          shiftHeldRef.current = false;
                          handleToggleChapterClick(ch.id, useShift);
                        }}
                        className="rounded accent-[var(--accent)] cursor-pointer"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-[var(--ink)] truncate">
                          {ch.title}
                        </div>
                        <div className="flex flex-wrap items-center gap-2 text-xs text-[#666058] dark:text-[#9D978E] tabular-nums">
                          <span>Chương {effectiveNum}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {hasRaw
                              ? `${ch.rawText.length.toLocaleString('vi-VN')} ký tự Raw`
                              : 'Thiếu bản Raw'}
                          </span>
                          <span aria-hidden="true">·</span>
                          {isRunning ? (
                            <span className="text-[var(--accent-text)] font-medium">
                              {batchProgress?.phase === 'cleaning'
                                ? batchProgress.statusDetail || 'Đang làm sạch văn bản...'
                                : batchProgress && batchProgress.totalChunks > 1
                                ? `Đang dịch đoạn ${batchProgress.currentChunk}/${batchProgress.totalChunks}...`
                                : 'Đang dịch...'}
                            </span>
                          ) : err ? (
                            <span className="text-[var(--bad)] truncate max-w-[220px]">
                              Lỗi: {err}
                            </span>
                          ) : !metric?.hasTrans ? (
                            <span>Chưa dịch</span>
                          ) : metric.leftoverCount > 0 ? (
                            <span className="text-[#9A3412] dark:text-[#E07A5F]">
                              Đã dịch · Còn {metric.leftoverCount} Hán tự sót
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[var(--accent-text)]">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Thuần Việt (0 sót)</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 text-xs">
                      <button
                        type="button"
                        onClick={() => onOpenChapter(novel.id, ch.id, 'auditor')}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--line-2)] text-[var(--muted)] hover:text-[#9A3412] cursor-pointer"
                      >
                        <SearchCheck className="w-3 h-3" />
                        <span>Rà soát</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenChapter(novel.id, ch.id, 'reader')}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[var(--line-2)] text-[var(--accent-text)] cursor-pointer"
                      >
                        <BookOpen className="w-3 h-3" />
                        <span>Đọc</span>
                      </button>
                    </div>
                  </div>
                );
              })
            )}
            {remainingQueueCount > 0 && (
              <div className="px-5 py-3 text-center bg-[var(--card-2)]/60">
                <button
                  type="button"
                  onClick={() => setVisibleQueueLimit((prev) => prev + 120)}
                  className="px-4 py-1.5 text-xs font-medium rounded-md border border-[var(--line-2)] bg-[var(--card)] dark:bg-[#161A18] text-[var(--accent-text)] hover:bg-[#F1EDE4] dark:hover:bg-[#1E2320] cursor-pointer"
                >
                  Hiển thị thêm ({remainingQueueCount} chương còn lại)
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right Pane: Live Translation Preview / Compare */}
        <section className="lg:col-span-5 rounded-md border border-[var(--line)] bg-[var(--card)] dark:bg-[#111412] overflow-hidden">
          <div className="px-5 py-3 border-b border-[var(--line)] bg-[var(--card-2)] dark:bg-[#161A18] flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="text-xs font-semibold text-[var(--ink)] truncate">
                {lastPreview
                  ? `Bản dịch vừa hoàn tất: ${lastPreview.title}`
                  : 'Xem trước bản dịch vừa tạo'}
              </h2>
              {lastPreview && (
                <div className="text-[11px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                  {lastPreview.leftoverCount > 0
                    ? `Còn ${lastPreview.leftoverCount} Hán tự sót`
                    : 'Thuần Việt (0 Hán tự sót)'}
                </div>
              )}
            </div>

            {lastPreview && (
              <div className="flex flex-wrap items-center gap-1.5">
                {onAddGlossaryEntry && (
                  <button
                    type="button"
                    disabled={suggestingTerms}
                    onClick={() => void handleSuggestGlossaryTerms()}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-[var(--accent)]/35 text-[var(--accent-text)] hover:bg-[var(--accent)]/10 disabled:opacity-50 cursor-pointer"
                  >
                    {suggestingTerms ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>Gợi ý từ điển</span>
                  </button>
                )}
                {lastPreview.leftoverCount > 0 && lastPreview.chapterId && (
                  <button
                    type="button"
                    onClick={handleQuickStripHanziPreview}
                    className="px-2 py-1 text-[11px] font-medium rounded border border-[#9A3412]/35 text-[var(--bad)] hover:bg-[#9A3412]/10 cursor-pointer"
                  >
                    Lọc ngoặc Hán tự
                  </button>
                )}
                {lastPreview.chapterId && (
                  <button
                    type="button"
                    onClick={() =>
                      onOpenChapter(
                        novel.id,
                        lastPreview.chapterId!,
                        lastPreview.leftoverCount > 0 ? 'auditor' : 'reader'
                      )
                    }
                    className="px-2 py-1 text-[11px] font-medium rounded border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1F2421] cursor-pointer"
                  >
                    {lastPreview.leftoverCount > 0 ? 'Mở Rà soát' : 'Đọc ngay'}
                  </button>
                )}
                <div className="inline-flex items-center p-0.5 rounded bg-[#EAE4D7] dark:bg-[#1F2421]">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('translated')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                      previewMode === 'translated'
                        ? 'bg-[var(--card)] dark:bg-[#2A302C] text-[var(--ink)]'
                        : 'text-[#666058] dark:text-[#9D978E]'
                    }`}
                  >
                    Bản dịch
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('compare')}
                    className={`px-2 py-0.5 text-[11px] font-medium rounded cursor-pointer ${
                      previewMode === 'compare'
                        ? 'bg-[var(--card)] dark:bg-[#2A302C] text-[var(--ink)]'
                        : 'text-[#666058] dark:text-[#9D978E]'
                    }`}
                  >
                    Đối chiếu Gốc
                  </button>
                </div>
              </div>
            )}
          </div>

          {suggestedTerms.length > 0 && onAddGlossaryEntry && (
            <div className="px-5 py-3 border-b border-[var(--line)] bg-[var(--accent)]/5 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--accent-text)]">
                  Thuật ngữ AI gợi ý ({suggestedTerms.filter((t) => !t.added).length} mới)
                </span>
                <button
                  type="button"
                  onClick={() => {
                    suggestedTerms.forEach((term) => {
                      if (!term.added) {
                        onAddGlossaryEntry(term.hanzi, term.vietnamese, term.category, novel.id);
                      }
                    });
                    setSuggestedTerms((prev) => prev.map((t) => ({ ...t, added: true })));
                    setNotice(`Đã thêm ${suggestedTerms.length} thuật ngữ vào từ điển của "${novel.title}".`);
                  }}
                  className="px-2.5 py-1 text-[11px] font-semibold rounded bg-[var(--accent)] text-[var(--accent-ink)] cursor-pointer"
                >
                  Thêm tất cả
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {suggestedTerms.map((term, idx) => (
                  <button
                    key={`${term.hanzi}-${idx}`}
                    type="button"
                    disabled={term.added}
                    onClick={() => {
                      onAddGlossaryEntry(term.hanzi, term.vietnamese, term.category, novel.id);
                      setSuggestedTerms((prev) =>
                        prev.map((t, i) => (i === idx ? { ...t, added: true } : t))
                      );
                    }}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-full border cursor-pointer disabled:opacity-55 ${
                      term.added
                        ? 'border-[var(--accent)]/25 bg-[var(--accent)]/10 text-[var(--accent-text)]'
                        : 'border-[var(--line-2)] bg-[var(--card)] dark:bg-[#161A18] hover:border-[#2C5E4F]'
                    }`}
                  >
                    <span className="font-medium">{term.hanzi}</span>
                    <span>→</span>
                    <span>{term.vietnamese}</span>
                    <span className="opacity-65">({term.category})</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="p-6 max-h-[560px] overflow-y-auto">
            {lastPreview ? (
              previewMode === 'translated' ? (
                <div className="font-display text-[18px] leading-[1.85] text-[#26221F] dark:text-[#DDD8CE] whitespace-pre-wrap">
                  {lastPreview.translatedText}
                </div>
              ) : (
                <div className="space-y-4 text-xs">
                  <div className="space-y-1">
                    <div className="font-semibold text-[#666058] dark:text-[#9D978E]">
                      Bản gốc tiếng Trung (Raw)
                    </div>
                    <div className="p-3 rounded-md border border-[var(--line)] bg-[var(--card-2)]/50 leading-relaxed text-[var(--muted)] whitespace-pre-wrap max-h-52 overflow-y-auto">
                      {lastPreview.rawText}
                    </div>
                  </div>
                  <div className="space-y-1">
                    <div className="font-semibold text-[var(--accent-text)]">
                      Bản dịch tiếng Việt
                    </div>
                    <div className="font-display text-[17px] leading-[1.8] text-[var(--ink)] whitespace-pre-wrap">
                      {lastPreview.translatedText}
                    </div>
                  </div>
                </div>
              )
            ) : (
              <div className="py-16 text-center text-xs text-[#666058] dark:text-[#9D978E] space-y-2">
                <Sparkles className="w-6 h-6 mx-auto opacity-45" />
                <p>Chọn các chương cần dịch ở danh sách bên trái và nhấn Dịch Hàng Loạt.</p>
                <p>
                  Hệ thống sẽ áp dụng đúng văn phong, bảng xưng hô và truyện mẫu đã cài riêng cho{' '}
                  <strong>{novel.title}</strong>.
                </p>
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};

export const BatchTranslateView = React.memo(
  BatchTranslateViewInner,
  (prev, next) =>
    !prev.isActive &&
    !next.isActive &&
    prev.pendingBatchQueue === next.pendingBatchQueue &&
    prev.focusNovelRequest === next.focusNovelRequest
);
