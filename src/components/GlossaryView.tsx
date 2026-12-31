import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  EyeOff,
  GitMerge,
  Loader2,
  Pencil,
  Plus,
  Replace,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AIConfig,
  Chapter,
  GlossaryCategory,
  GlossaryEntry,
  GlossaryGender,
  GlossaryMatchMode,
  GlossaryStatus,
  Novel,
} from '../types/xianxia';
import {
  buildGlossarySuggestionPrompt,
  type KeyAttemptLog,
  runAICompletion,
} from '../services/aiClient';
import {
  analyzeNovelTermFrequencies,
  type FrequencySourceMode,
  type TermFrequencyGroup,
} from '../utils/novelFrequency';
import { analyzeGlossaryHanViet } from '../utils/hanVietGlossaryStats';
import { applyFindReplaceInNovel, previewFindReplaceInNovel } from '../utils/regexReplace';
import { saveBulkEditSnapshot } from '../utils/snapshotStore';
import {
  formatGenderLabel,
  getNovelGlossaryPref,
  GLOSSARY_CATEGORIES,
  GLOSSARY_CATEGORY_META,
  normalizeGlossaryCategory,
  parseAliasesInput,
  updateNovelGlossaryPref,
} from '../utils/glossaryMeta';
import {
  buildCompactTermVerifyPrompt,
  detectGlossaryDriftInNovel,
  type GlobalSplitSuggestion,
  parseCompactTermVerifyResponse,
  type RawTermCandidate,
  scanRawTermCandidates,
  suggestGlobalToNovelAssignments,
} from '../utils/rawTermExtractor';
import { FrequencyCharts } from './FrequencyCharts';
import { GlossaryHanVietChart } from './GlossaryHanVietChart';

export interface GlossaryEntryExtra {
  status?: GlossaryStatus;
  gender?: GlossaryGender;
  aliases?: string[];
  note?: string;
  source?: 'manual' | 'ai_extracted' | 'imported';
  confidence?: number;
  occurrences?: number;
  chapterCount?: number;
  sampleContext?: string;
}

interface GlossaryViewProps {
  glossary: GlossaryEntry[];
  novels: Novel[];
  activeNovelId?: string;
  aiConfig: AIConfig;
  isActive?: boolean;
  onKeyAttempts: (attempts: KeyAttemptLog[]) => void;
  onAddEntry: (
    hanzi: string,
    vietnamese: string,
    category: GlossaryCategory,
    novelId?: string,
    mode?: GlossaryMatchMode,
    extra?: GlossaryEntryExtra
  ) => void;
  onUpdateEntry: (
    id: string,
    hanzi: string,
    vietnamese: string,
    category: GlossaryCategory,
    novelId?: string,
    mode?: GlossaryMatchMode,
    extra?: GlossaryEntryExtra
  ) => void;
  onDeleteEntry: (id: string) => void;
  onBulkImport: (
    entries: Array<{
      hanzi: string;
      vietnamese: string;
      category?: GlossaryCategory;
      novelId?: string;
      mode?: GlossaryMatchMode;
      status?: GlossaryStatus;
      gender?: GlossaryGender;
      aliases?: string[];
      note?: string;
      source?: 'manual' | 'ai_extracted' | 'imported';
      confidence?: number;
      occurrences?: number;
      chapterCount?: number;
      sampleContext?: string;
    }>
  ) => void;
  onBulkRenameInNovel?: (
    novelId: string,
    oldTerm: string,
    newTerm: string,
    options: { caseSensitive: boolean; updateGlossary: boolean }
  ) => { replacedCount: number; affectedChapters: number };
  onBatchUpdateChapters?: (
    novelId: string,
    target: 'translated' | 'raw',
    updates: Record<string, string>,
    baseChapters?: Chapter[]
  ) => void;
  onMergeDuplicates?: (keepEntries: GlossaryEntry[], removeIds: string[]) => void;
  onEnsureFullNovelLoaded?: (novelId: string) => Promise<Chapter[]>;
  onUpdateEntryStatus?: (id: string, status: GlossaryStatus) => void;
  onBatchUpdateEntryStatus?: (ids: string[], status: GlossaryStatus) => void;
}

type MainTab = 'dictionary' | 'inbox' | 'analytics';
type ScopeChip = 'all' | 'novel' | 'global';

const INITIAL_VISIBLE = 60;

const MODE_LABELS: Record<GlossaryMatchMode, string> = {
  exact: 'Khớp chính xác',
  contextual: 'Tham khảo',
  pinned: 'Luôn ghim',
};

function parseBulkLines(rawText: string): Array<{
  hanzi: string;
  vietnamese: string;
  category?: GlossaryCategory;
  gender?: GlossaryGender;
  aliases?: string[];
  note?: string;
  mode?: GlossaryMatchMode;
}> {
  const trimmed = rawText.trim();
  if (!trimmed) return [];
  // JSON array support for backup/share
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as unknown;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((r): r is Record<string, unknown> => Boolean(r && typeof r === 'object'))
          .map((r) => {
            const gender: GlossaryGender | undefined =
              r.gender === 'nam' || r.gender === 'nu' || r.gender === 'khac'
                ? r.gender
                : undefined;
            const mode: GlossaryMatchMode | undefined =
              r.mode === 'exact' || r.mode === 'contextual' || r.mode === 'pinned'
                ? r.mode
                : undefined;
            return {
              hanzi: String(r.hanzi || '').trim(),
              vietnamese: String(r.vietnamese || '').trim(),
              category: r.category ? normalizeGlossaryCategory(String(r.category)) : undefined,
              gender,
              aliases: Array.isArray(r.aliases)
                ? r.aliases.map((a) => String(a).trim()).filter(Boolean)
                : undefined,
              note: typeof r.note === 'string' ? r.note.trim() : undefined,
              mode,
            };
          })
          .filter((item) => item.hanzi && item.vietnamese);
      }
    } catch {
      // fall through to line parser
    }
  }

  const out: Array<{
    hanzi: string;
    vietnamese: string;
    category?: GlossaryCategory;
  }> = [];
  for (const rawLine of trimmed.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const parts = line.includes('=>')
      ? line.split('=>')
      : line.includes('=')
      ? line.split('=')
      : line.includes('\t')
      ? line.split('\t')
      : line.split('|');
    if (parts.length < 2) continue;
    const h = parts[0].trim();
    const v = parts[1].trim();
    if (!h || !v) continue;
    const cat = parts[2]?.trim() ? normalizeGlossaryCategory(parts[2].trim()) : undefined;
    out.push({ hanzi: h, vietnamese: v, category: cat });
  }
  return out;
}

const GlossaryViewInner: React.FC<GlossaryViewProps> = ({
  glossary,
  novels,
  activeNovelId,
  aiConfig,
  isActive = true,
  onKeyAttempts,
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
  onBulkImport,
  onBulkRenameInNovel,
  onBatchUpdateChapters,
  onMergeDuplicates,
  onEnsureFullNovelLoaded,
  onUpdateEntryStatus,
  onBatchUpdateEntryStatus,
}) => {
  // Novel-first selection: default to active novel (fallback to first novel or global)
  const [selectedNovelId, setSelectedNovelId] = useState<string>(
    activeNovelId || novels[0]?.id || ''
  );
  useEffect(() => {
    if (!selectedNovelId && (activeNovelId || novels[0]?.id)) {
      setSelectedNovelId(activeNovelId || novels[0]?.id || '');
    } else if (
      selectedNovelId &&
      selectedNovelId !== '__global__' &&
      !novels.some((n) => n.id === selectedNovelId)
    ) {
      setSelectedNovelId(activeNovelId || novels[0]?.id || '');
    }
  }, [activeNovelId, novels, selectedNovelId]);

  const isGlobalView = selectedNovelId === '__global__';
  const currentNovel = useMemo(
    () => (isGlobalView ? undefined : novels.find((n) => n.id === selectedNovelId)),
    [isGlobalView, novels, selectedNovelId]
  );

  const [prefTick, setPrefTick] = useState(0);
  const novelPref = useMemo(
    () => getNovelGlossaryPref(currentNovel?.id),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [currentNovel?.id, prefTick]
  );

  const [activeTab, setActiveTab] = useState<MainTab>('dictionary');
  const [categoryFilter, setCategoryFilter] = useState<'all' | GlossaryCategory>('all');
  const [scopeChip, setScopeChip] = useState<ScopeChip>('all');
  const [search, setSearch] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_VISIBLE);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Add Entry Modal
  const [showAddModal, setShowAddModal] = useState(false);
  const [addHanzi, setAddHanzi] = useState('');
  const [addViet, setAddViet] = useState('');
  const [addCategory, setAddCategory] = useState<GlossaryCategory>('Nhân Vật');
  const [addScopeNovel, setAddScopeNovel] = useState<boolean>(true);
  const [addMode, setAddMode] = useState<GlossaryMatchMode>('exact');
  const [addGender, setAddGender] = useState<GlossaryGender>('');
  const [addAliases, setAddAliases] = useState('');
  const [addNote, setAddNote] = useState('');

  // Inline Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    hanzi: string;
    vietnamese: string;
    category: GlossaryCategory;
    mode: GlossaryMatchMode;
    gender: GlossaryGender;
    aliasesText: string;
    note: string;
    novelId: string;
  } | null>(null);

  // Tools drawer state
  const [showTools, setShowTools] = useState(false);
  const [activeTool, setActiveTool] = useState<'none' | 'bulk' | 'rename' | 'dupes' | 'split' | 'blacklist'>('none');
  const [bulkText, setBulkText] = useState('');
  const [bulkTargetGlobal, setBulkTargetGlobal] = useState(false);
  const [renameOld, setRenameOld] = useState('');
  const [renameNew, setRenameNew] = useState('');
  const [renameCaseSensitive, setRenameCaseSensitive] = useState(true);
  const [renameUseRegex, setRenameUseRegex] = useState(false);
  const [renameUpdateGlossary, setRenameUpdateGlossary] = useState(true);
  const [renameBusy, setRenameBusy] = useState(false);
  const [lastRenameUndo, setLastRenameUndo] = useState<{
    novelId: string;
    previousTexts: Record<string, string>;
    label: string;
  } | null>(null);
  const [dupeChoices, setDupeChoices] = useState<Record<string, string>>({});
  const [splitSuggestions, setSplitSuggestions] = useState<GlobalSplitSuggestion[] | null>(null);
  const [splitBusy, setSplitBusy] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Inbox (Pending review) state
  const [selectedPendingIds, setSelectedPendingIds] = useState<Set<string>>(new Set());
  const [expandedContextIds, setExpandedContextIds] = useState<Set<string>>(new Set());
  const [inboxDrafts, setInboxDrafts] = useState<
    Record<string, { vietnamese?: string; category?: GlossaryCategory; gender?: GlossaryGender }>
  >({});

  // 2-Stage Raw Extraction Modal state
  const [showExtractModal, setShowExtractModal] = useState(false);
  const [extractRangeMode, setExtractRangeMode] = useState<'all' | 'new' | 'custom'>('new');
  const [extractFromCh, setExtractFromCh] = useState(1);
  const [extractToCh, setExtractToCh] = useState(100);
  const [extractMinOcc, setExtractMinOcc] = useState(3);
  const [extractMaxCand, setExtractMaxCand] = useState(120);
  const [extractScanning, setExtractScanning] = useState(false);
  const [extractAIBusy, setExtractAIBusy] = useState(false);
  const [extractCandidates, setExtractCandidates] = useState<RawTermCandidate[] | null>(null);
  const [extractScannedMaxCh, setExtractScannedMaxCh] = useState<number>(0);
  const [extractAIProgress, setExtractAIProgress] = useState<string | null>(null);
  const [extractError, setExtractError] = useState<string | null>(null);

  // Analytics & Drift state
  const [driftBusy, setDriftBusy] = useState(false);
  const [driftItems, setDriftItems] = useState<ReturnType<typeof detectGlossaryDriftInNovel> | null>(null);
  const [showFreqCharts, setShowFreqCharts] = useState(false);
  const [showHanVietChart, setShowHanVietChart] = useState(false);
  const [freqSourceMode, setFreqSourceMode] = useState<FrequencySourceMode>('smart');
  const [freqGroup, setFreqGroup] = useState<'all' | TermFrequencyGroup>('all');

  const flash = (text: string, kind: 'ok' | 'err' = 'ok') => {
    setFeedback({ kind, text });
    window.setTimeout(() => {
      setFeedback((prev) => (prev?.text === text ? null : prev));
    }, 3600);
  };

  // Reset transient state when switching novel
  useEffect(() => {
    setEditingId(null);
    setEditDraft(null);
    setVisibleLimit(INITIAL_VISIBLE);
    setSelectedPendingIds(new Set());
    setDriftItems(null);
    setExtractCandidates(null);
    setExtractError(null);
    setSplitSuggestions(null);
    const maxCh = currentNovel?.chapters.reduce((m, c) => Math.max(m, c.number), 0) || 100;
    const last = getNovelGlossaryPref(currentNovel?.id).lastScannedChapter || 0;
    setExtractFromCh(last > 0 ? last + 1 : 1);
    setExtractToCh(Math.max(1, maxCh));
    setExtractRangeMode(last > 0 && last < maxCh ? 'new' : 'all');
  }, [selectedNovelId, currentNovel]);

  // Partition glossary entries for the currently selected novel
  const novelApproved = useMemo(() => {
    if (isGlobalView) {
      return glossary.filter((g) => !g.novelId && (g.status || 'approved') === 'approved');
    }
    return glossary.filter(
      (g) => g.novelId === selectedNovelId && (g.status || 'approved') === 'approved'
    );
  }, [glossary, isGlobalView, selectedNovelId]);

  const globalApproved = useMemo(
    () => glossary.filter((g) => !g.novelId && (g.status || 'approved') === 'approved'),
    [glossary]
  );

  const effectiveApproved = useMemo(() => {
    if (isGlobalView) return globalApproved;
    if (!novelPref.inheritGlobal) return novelApproved;
    const map = new Map<string, GlossaryEntry>();
    for (const g of globalApproved) map.set(g.hanzi.trim(), g);
    for (const g of novelApproved) map.set(g.hanzi.trim(), g);
    return Array.from(map.values());
  }, [isGlobalView, globalApproved, novelApproved, novelPref.inheritGlobal]);

  const pendingEntries = useMemo(() => {
    const scopeId = isGlobalView ? '' : selectedNovelId;
    return glossary
      .filter((g) => (g.novelId || '') === scopeId && g.status === 'pending')
      .sort(
        (a, b) =>
          (b.confidence || 0) - (a.confidence || 0) ||
          (b.occurrences || 0) - (a.occurrences || 0)
      );
  }, [glossary, isGlobalView, selectedNovelId]);

  const ignoredEntries = useMemo(() => {
    const scopeId = isGlobalView ? '' : selectedNovelId;
    return glossary.filter((g) => (g.novelId || '') === scopeId && g.status === 'ignored');
  }, [glossary, isGlobalView, selectedNovelId]);

  const characterCount = useMemo(
    () => effectiveApproved.filter((g) => g.category === 'Nhân Vật').length,
    [effectiveApproved]
  );

  // Filtered dictionary rows for Tab 1
  const filteredApproved = useMemo(() => {
    const q = search.trim().toLowerCase();
    return effectiveApproved.filter((g) => {
      if (!isGlobalView) {
        if (scopeChip === 'novel' && g.novelId !== selectedNovelId) return false;
        if (scopeChip === 'global' && g.novelId) return false;
      }
      if (categoryFilter !== 'all' && g.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        g.hanzi.toLowerCase().includes(q) ||
        g.vietnamese.toLowerCase().includes(q) ||
        (g.note || '').toLowerCase().includes(q) ||
        (g.aliases || []).some((a) => a.toLowerCase().includes(q))
      );
    });
  }, [effectiveApproved, isGlobalView, scopeChip, selectedNovelId, categoryFilter, search]);

  const visibleApproved = filteredApproved.slice(0, visibleLimit);

  // Duplicate Hanzi groups within effective scope
  const duplicateGroups = useMemo(() => {
    const map = new Map<string, GlossaryEntry[]>();
    for (const g of isGlobalView ? globalApproved : novelApproved) {
      const key = g.hanzi.trim().toLowerCase();
      if (!key) continue;
      const list = map.get(key) || [];
      list.push(g);
      map.set(key, list);
    }
    return Array.from(map.entries())
      .filter(([, list]) => list.length > 1)
      .map(([hanzi, items]) => ({ hanzi, items }));
  }, [isGlobalView, globalApproved, novelApproved]);

  // Analytics datasets (lazy-computed only on Tab 3!)
  const hanVietStats = useMemo(() => {
    if (!isActive || activeTab !== 'analytics' || !showHanVietChart) return null;
    return analyzeGlossaryHanViet(effectiveApproved, currentNovel ? [currentNovel] : novels, {
      novelId: currentNovel?.id || '__all__',
    });
  }, [isActive, activeTab, showHanVietChart, effectiveApproved, currentNovel, novels]);

  const freqResult = useMemo(() => {
    if (!isActive || activeTab !== 'analytics' || !showFreqCharts || !currentNovel) return null;
    return analyzeNovelTermFrequencies([currentNovel], effectiveApproved, {
      novelId: currentNovel.id,
      sourceMode: freqSourceMode,
    });
  }, [isActive, activeTab, showFreqCharts, currentNovel, effectiveApproved, freqSourceMode]);

  const handleToggleInheritGlobal = () => {
    if (!currentNovel) return;
    updateNovelGlossaryPref(currentNovel.id, { inheritGlobal: !novelPref.inheritGlobal });
    setPrefTick((t) => t + 1);
    flash(
      !novelPref.inheritGlobal
        ? 'Đã bật kế thừa từ điển nền dùng chung cho truyện này.'
        : 'Truyện này giờ dùng hoàn toàn bộ từ điển riêng biệt.'
    );
  };

  const handleSubmitAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!addHanzi.trim() || !addViet.trim()) return;
    const scopeId = !isGlobalView && addScopeNovel ? selectedNovelId : undefined;
    onAddEntry(addHanzi.trim(), addViet.trim(), addCategory, scopeId, addMode, {
      status: 'approved',
      source: 'manual',
      gender: addCategory === 'Nhân Vật' ? addGender : '',
      aliases: parseAliasesInput(addAliases),
      note: addNote.trim() || undefined,
    });
    setAddHanzi('');
    setAddViet('');
    setAddGender('');
    setAddAliases('');
    setAddNote('');
    setShowAddModal(false);
    flash('Đã thêm mục từ vào từ điển.');
  };

  const startInlineEdit = (entry: GlossaryEntry) => {
    setEditingId(entry.id);
    setEditDraft({
      hanzi: entry.hanzi,
      vietnamese: entry.vietnamese,
      category: entry.category,
      mode: entry.mode || 'exact',
      gender: entry.gender || '',
      aliasesText: (entry.aliases || []).join(', '),
      note: entry.note || '',
      novelId: entry.novelId || '',
    });
  };

  const saveInlineEdit = () => {
    if (!editingId || !editDraft || !editDraft.hanzi.trim() || !editDraft.vietnamese.trim()) return;
    onUpdateEntry(
      editingId,
      editDraft.hanzi.trim(),
      editDraft.vietnamese.trim(),
      editDraft.category,
      editDraft.novelId || undefined,
      editDraft.mode,
      {
        status: 'approved',
        gender: editDraft.category === 'Nhân Vật' ? editDraft.gender : '',
        aliases: parseAliasesInput(editDraft.aliasesText),
        note: editDraft.note.trim() || undefined,
      }
    );
    setEditingId(null);
    setEditDraft(null);
    flash('Đã cập nhật mục từ.');
  };

  const handleIgnoreEntry = (entry: GlossaryEntry) => {
    if (onUpdateEntryStatus) {
      onUpdateEntryStatus(entry.id, 'ignored');
    } else {
      onUpdateEntry(
        entry.id,
        entry.hanzi,
        entry.vietnamese,
        entry.category,
        entry.novelId,
        entry.mode,
        { status: 'ignored' }
      );
    }
    flash(`Đã đưa "${entry.hanzi}" vào danh sách bỏ qua.`);
  };

  const handleRestoreEntry = (entry: GlossaryEntry, targetStatus: GlossaryStatus = 'approved') => {
    if (onUpdateEntryStatus) {
      onUpdateEntryStatus(entry.id, targetStatus);
    } else {
      onUpdateEntry(
        entry.id,
        entry.hanzi,
        entry.vietnamese,
        entry.category,
        entry.novelId,
        entry.mode,
        { status: targetStatus }
      );
    }
    flash(targetStatus === 'approved' ? `Đã duyệt "${entry.vietnamese}".` : 'Đã chuyển lại hộp duyệt.');
  };

  const handleApprovePending = (entry: GlossaryEntry) => {
    const draft = inboxDrafts[entry.id];
    const finalViet = (draft?.vietnamese ?? entry.vietnamese).trim();
    const finalCat = draft?.category ?? entry.category;
    const finalGender = finalCat === 'Nhân Vật' ? (draft?.gender ?? entry.gender ?? '') : '';
    if (!finalViet) {
      flash('Vui lòng nhập tên tiếng Việt trước khi duyệt.', 'err');
      return;
    }
    onUpdateEntry(
      entry.id,
      entry.hanzi,
      finalViet,
      finalCat,
      entry.novelId,
      entry.mode || 'exact',
      {
        status: 'approved',
        gender: finalGender,
        note: entry.note,
        source: entry.source || 'ai_extracted',
        confidence: entry.confidence,
        occurrences: entry.occurrences,
        chapterCount: entry.chapterCount,
        sampleContext: entry.sampleContext,
      }
    );
    setSelectedPendingIds((prev) => {
      const next = new Set(prev);
      next.delete(entry.id);
      return next;
    });
    flash(`Đã duyệt "${entry.hanzi} → ${finalViet}".`);
  };

  const handleBulkApprove = (ids: string[]) => {
    const targets = pendingEntries.filter((g) => ids.includes(g.id));
    let approvedCount = 0;
    for (const entry of targets) {
      const draft = inboxDrafts[entry.id];
      const finalViet = (draft?.vietnamese ?? entry.vietnamese).trim();
      if (!finalViet) continue;
      const finalCat = draft?.category ?? entry.category;
      const finalGender = finalCat === 'Nhân Vật' ? (draft?.gender ?? entry.gender ?? '') : '';
      onUpdateEntry(
        entry.id,
        entry.hanzi,
        finalViet,
        finalCat,
        entry.novelId,
        entry.mode || 'exact',
        {
          status: 'approved',
          gender: finalGender,
          note: entry.note,
          source: entry.source || 'ai_extracted',
          confidence: entry.confidence,
          occurrences: entry.occurrences,
          chapterCount: entry.chapterCount,
          sampleContext: entry.sampleContext,
        }
      );
      approvedCount += 1;
    }
    setSelectedPendingIds(new Set());
    flash(`Đã duyệt ${approvedCount} mục từ vào từ điển.`);
  };

  const handleBulkIgnore = (ids: string[]) => {
    if (ids.length === 0) return;
    if (onBatchUpdateEntryStatus) {
      onBatchUpdateEntryStatus(ids, 'ignored');
    } else {
      for (const id of ids) {
        const entry = glossary.find((g) => g.id === id);
        if (entry) handleIgnoreEntry(entry);
      }
    }
    setSelectedPendingIds(new Set());
    flash(`Đã bỏ qua ${ids.length} từ (sẽ không gợi ý lại).`);
  };

  // Export current novel dictionary as JSON or TXT
  const handleExportNovelDict = (format: 'json' | 'txt') => {
    const targetList = isGlobalView ? globalApproved : novelApproved;
    if (targetList.length === 0) {
      flash('Chưa có mục từ nào để xuất.', 'err');
      return;
    }
    const baseName = (currentNovel?.title || 'tu-dien-chung')
      .toLowerCase()
      .replace(/[^a-z0-9\u00C0-\u024F\u1EA0-\u1EF9]+/gi, '-')
      .slice(0, 40);
    const content =
      format === 'json'
        ? JSON.stringify(
            targetList.map((g) => ({
              hanzi: g.hanzi,
              vietnamese: g.vietnamese,
              category: g.category,
              ...(g.gender ? { gender: g.gender } : {}),
              ...(g.aliases?.length ? { aliases: g.aliases } : {}),
              ...(g.note ? { note: g.note } : {}),
              ...(g.mode && g.mode !== 'exact' ? { mode: g.mode } : {}),
            })),
            null,
            2
          )
        : targetList.map((g) => `${g.hanzi}=${g.vietnamese}|${g.category}`).join('\n');

    const blob = new Blob([content], {
      type: format === 'json' ? 'application/json;charset=utf-8' : 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tu-dien-${baseName}.${format}`;
    a.click();
    URL.revokeObjectURL(url);
    flash(`Đã xuất ${targetList.length} mục từ (${format.toUpperCase()}).`);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const parsed = parseBulkLines(text);
    if (parsed.length === 0) {
      flash('Không đọc được dòng hợp lệ nào trong tệp.', 'err');
      return;
    }
    const targetNovelId = !isGlobalView && !bulkTargetGlobal ? selectedNovelId : undefined;
    onBulkImport(
      parsed.map((item) => ({
        ...item,
        novelId: targetNovelId,
        status: 'approved',
        source: 'imported',
      }))
    );
    flash(`Đã nhập ${parsed.length} mục từ.`);
    setActiveTool('none');
  };

  const handleBulkTextSubmit = () => {
    const parsed = parseBulkLines(bulkText);
    if (parsed.length === 0) {
      flash('Chưa tìm thấy cặp "Hán=Việt" hoặc JSON hợp lệ.', 'err');
      return;
    }
    const targetNovelId = !isGlobalView && !bulkTargetGlobal ? selectedNovelId : undefined;
    onBulkImport(
      parsed.map((item) => ({
        ...item,
        novelId: targetNovelId,
        status: 'approved',
        source: 'imported',
      }))
    );
    setBulkText('');
    setActiveTool('none');
    flash(`Đã nhập ${parsed.length} mục từ.`);
  };

  // Stage 1: 0-token local Raw extraction
  const handleRunLocalExtract = async () => {
    if (!currentNovel) {
      flash('Hãy chọn một truyện cụ thể để rút trích từ Raw.', 'err');
      return;
    }
    setExtractScanning(true);
    setExtractError(null);
    setExtractCandidates(null);
    try {
      const chapters = onEnsureFullNovelLoaded
        ? await onEnsureFullNovelLoaded(currentNovel.id)
        : currentNovel.chapters;

      const rawChapters = chapters.filter((c) => c.rawText && c.rawText.trim().length > 0);
      if (rawChapters.length === 0) {
        setExtractError('Truyện này chưa có chương bản gốc tiếng Trung (Raw) nào.');
        return;
      }

      const lastScanned = novelPref.lastScannedChapter || 0;
      const targetChapters = rawChapters.filter((c) => {
        if (extractRangeMode === 'new') return c.number > lastScanned;
        if (extractRangeMode === 'custom') {
          return c.number >= extractFromCh && c.number <= extractToCh;
        }
        return true;
      });

      if (targetChapters.length === 0) {
        setExtractError(
          extractRangeMode === 'new'
            ? `Không có chương mới nào sau chương ${lastScanned}. Hãy chọn "Tất cả chương" hoặc nhập dải tùy chỉnh.`
            : 'Không tìm thấy chương Raw nào trong dải đã chọn.'
        );
        return;
      }

      const existingSet = new Set(
        glossary
          .filter((g) => (g.novelId || '') === currentNovel.id && g.status !== 'ignored')
          .map((g) => g.hanzi.trim())
      );
      if (novelPref.inheritGlobal) {
        for (const g of globalApproved) existingSet.add(g.hanzi.trim());
      }
      const ignoredSet = new Set(
        glossary
          .filter((g) => (g.novelId || '') === currentNovel.id && g.status === 'ignored')
          .map((g) => g.hanzi.trim())
      );

      const candidates = scanRawTermCandidates(targetChapters, {
        existingHanziSet: existingSet,
        ignoredHanziSet: ignoredSet,
        minOccurrences: extractMinOcc,
        maxCandidates: extractMaxCand,
      });

      const maxNum = targetChapters.reduce((m, c) => Math.max(m, c.number), 0);
      setExtractScannedMaxCh(maxNum);
      setExtractCandidates(candidates);
      if (candidates.length === 0) {
        setExtractError(
          'Không tìm thấy từ mới đạt ngưỡng lặp lại. Thử giảm ngưỡng "Lặp tối thiểu" xuống 2.'
        );
      }
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Lỗi khi quét chương Raw.');
    } finally {
      setExtractScanning(false);
    }
  };

  // Stage 2: Compact AI classification (sends only shortlisted terms + short snippet)
  const handleSendCandidatesToAI = async () => {
    if (!currentNovel || !extractCandidates || extractCandidates.length === 0) return;
    setExtractAIBusy(true);
    setExtractError(null);
    const BATCH_SIZE = 40;
    const collected: Array<
      NonNullable<GlossaryViewProps['onBulkImport']> extends (items: infer T) => void
        ? T extends Array<infer U>
          ? U
          : never
        : never
    > = [];
    const candMap = new Map(extractCandidates.map((c) => [c.hanzi, c]));

    try {
      const totalBatches = Math.ceil(extractCandidates.length / BATCH_SIZE);
      for (let b = 0; b < totalBatches; b++) {
        setExtractAIProgress(`Đang nhờ AI lọc & đặt tên (${b + 1}/${totalBatches})...`);
        const slice = extractCandidates.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
        const { systemInstruction, prompt } = buildCompactTermVerifyPrompt(slice, currentNovel.title);
        const res = await runAICompletion(prompt, systemInstruction, aiConfig, onKeyAttempts);
        const parsed = parseCompactTermVerifyResponse(res.text);
        for (const item of parsed) {
          const meta = candMap.get(item.hanzi);
          collected.push({
            hanzi: item.hanzi,
            vietnamese: item.vietnamese,
            category: item.category,
            novelId: currentNovel.id,
            status: 'pending',
            source: 'ai_extracted',
            gender: item.gender,
            note: item.note,
            confidence: meta?.confidence ?? 70,
            occurrences: meta?.occurrences,
            chapterCount: meta?.chapterCount,
            sampleContext: meta?.sampleContext,
          });
        }
      }

      if (collected.length === 0) {
        setExtractError('AI không trả về mục từ hợp lệ nào. Bạn có thể đưa thẳng ứng viên vào Hộp duyệt.');
        return;
      }

      onBulkImport(collected);
      if (extractScannedMaxCh > 0) {
        updateNovelGlossaryPref(currentNovel.id, {
          lastScannedChapter: Math.max(novelPref.lastScannedChapter || 0, extractScannedMaxCh),
        });
        setPrefTick((t) => t + 1);
      }
      setShowExtractModal(false);
      setExtractCandidates(null);
      setActiveTab('inbox');
      flash(`Đã đưa ${collected.length} từ mới vào Hộp duyệt.`);
    } catch (err) {
      setExtractError(err instanceof Error ? err.message : 'Lỗi khi gọi AI phân loại.');
    } finally {
      setExtractAIBusy(false);
      setExtractAIProgress(null);
    }
  };

  // Push raw candidates straight to Inbox without calling AI (0 token)
  const handlePushCandidatesRaw = () => {
    if (!currentNovel || !extractCandidates || extractCandidates.length === 0) return;
    onBulkImport(
      extractCandidates.map((c) => ({
        hanzi: c.hanzi,
        vietnamese: '',
        category: c.suggestedCategory,
        novelId: currentNovel.id,
        status: 'pending',
        source: 'ai_extracted',
        confidence: c.confidence,
        occurrences: c.occurrences,
        chapterCount: c.chapterCount,
        sampleContext: c.sampleContext,
      }))
    );
    if (extractScannedMaxCh > 0) {
      updateNovelGlossaryPref(currentNovel.id, {
        lastScannedChapter: Math.max(novelPref.lastScannedChapter || 0, extractScannedMaxCh),
      });
      setPrefTick((t) => t + 1);
    }
    setShowExtractModal(false);
    setExtractCandidates(null);
    setActiveTab('inbox');
    flash(`Đã thêm ${extractCandidates.length} ứng viên vào Hộp duyệt (0 token).`);
  };

  // Drift Detector
  const handleRunDriftCheck = async () => {
    if (!currentNovel) return;
    setDriftBusy(true);
    try {
      const chapters = onEnsureFullNovelLoaded
        ? await onEnsureFullNovelLoaded(currentNovel.id)
        : currentNovel.chapters;
      const items = detectGlossaryDriftInNovel(chapters, effectiveApproved);
      setDriftItems(items);
      flash(
        items.length === 0
          ? 'Tuyệt vời! Chưa phát hiện từ điển nào bị dịch lệch.'
          : `Phát hiện ${items.length} mục từ có chương chưa khớp bản dịch chuẩn.`
      );
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Lỗi khi kiểm tra dịch lệch.', 'err');
    } finally {
      setDriftBusy(false);
    }
  };

  // Global-to-Novel smart split scanner
  const handleScanGlobalSplit = async () => {
    if (globalApproved.length === 0) {
      flash('Hiện không có từ dùng chung nào để tách.');
      return;
    }
    setSplitBusy(true);
    try {
      const loadedNovels: Novel[] = [];
      for (const n of novels) {
        const chs = onEnsureFullNovelLoaded ? await onEnsureFullNovelLoaded(n.id) : n.chapters;
        loadedNovels.push({ ...n, chapters: chs });
      }
      const suggestions = suggestGlobalToNovelAssignments(globalApproved, loadedNovels);
      setSplitSuggestions(suggestions);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Lỗi khi quét tách từ.', 'err');
    } finally {
      setSplitBusy(false);
    }
  };

  const handleAssignGlobalToNovel = (entry: GlossaryEntry, targetNovelId: string) => {
    onUpdateEntry(entry.id, entry.hanzi, entry.vietnamese, entry.category, targetNovelId, entry.mode, {
      status: 'approved',
      gender: entry.gender,
      aliases: entry.aliases,
      note: entry.note,
    });
    setSplitSuggestions((prev) => (prev ? prev.filter((s) => s.entry.id !== entry.id) : prev));
    flash(`Đã chuyển "${entry.vietnamese}" về từ điển riêng của truyện.`);
  };

  // Bulk rename preview & execute
  const renamePreview = useMemo(() => {
    if (!currentNovel || !renameOld.trim()) return null;
    try {
      return previewFindReplaceInNovel(currentNovel, renameOld, renameNew, {
        caseSensitive: renameCaseSensitive,
        useRegex: renameUseRegex,
      });
    } catch {
      return null;
    }
  }, [currentNovel, renameOld, renameNew, renameCaseSensitive, renameUseRegex]);

  const handleExecuteRename = async () => {
    if (!currentNovel || !renameOld.trim()) return;
    if (renameUseRegex && onBatchUpdateChapters) {
      setRenameBusy(true);
      try {
        const baseChapters = onEnsureFullNovelLoaded
          ? await onEnsureFullNovelLoaded(currentNovel.id)
          : currentNovel.chapters;
        const { nextTexts, previousTexts, replacedCount, affectedChapters } = applyFindReplaceInNovel(
          { ...currentNovel, chapters: baseChapters },
          renameOld,
          renameNew,
          { caseSensitive: renameCaseSensitive, useRegex: true }
        );
        if (affectedChapters === 0) {
          flash('Không tìm thấy cụm từ cần đổi.');
          return;
        }
        saveBulkEditSnapshot({
          novelId: currentNovel.id,
          novelTitle: currentNovel.title,
          target: 'translated',
          label: `Đổi "${renameOld}" → "${renameNew}"`,
          previousTexts,
        });
        setLastRenameUndo({ novelId: currentNovel.id, previousTexts, label: `${renameOld} → ${renameNew}` });
        onBatchUpdateChapters(currentNovel.id, 'translated', nextTexts, baseChapters);
        flash(`Đã thay ${replacedCount} vị trí ở ${affectedChapters} chương.`);
      } finally {
        setRenameBusy(false);
      }
      return;
    }
    if (onBulkRenameInNovel) {
      setRenameBusy(true);
      try {
        const baseChapters = onEnsureFullNovelLoaded
          ? await onEnsureFullNovelLoaded(currentNovel.id)
          : currentNovel.chapters;
        const { nextTexts, previousTexts, replacedCount, affectedChapters } = applyFindReplaceInNovel(
          { ...currentNovel, chapters: baseChapters },
          renameOld,
          renameNew,
          { caseSensitive: renameCaseSensitive, useRegex: false }
        );
        if (affectedChapters > 0 && onBatchUpdateChapters) {
          saveBulkEditSnapshot({
            novelId: currentNovel.id,
            novelTitle: currentNovel.title,
            target: 'translated',
            label: `Đổi "${renameOld}" → "${renameNew}"`,
            previousTexts,
          });
          setLastRenameUndo({ novelId: currentNovel.id, previousTexts, label: `${renameOld} → ${renameNew}` });
          onBatchUpdateChapters(currentNovel.id, 'translated', nextTexts, baseChapters);
          if (renameUpdateGlossary) {
            for (const g of novelApproved) {
              const eq = renameCaseSensitive
                ? g.vietnamese === renameOld
                : g.vietnamese.toLowerCase() === renameOld.toLowerCase();
              if (eq) {
                onUpdateEntry(g.id, g.hanzi, renameNew, g.category, g.novelId, g.mode, {
                  status: 'approved',
                  gender: g.gender,
                  aliases: g.aliases,
                  note: g.note,
                });
              }
            }
          }
          flash(`Đã thay ${replacedCount} vị trí ở ${affectedChapters} chương.`);
        } else {
          flash('Không tìm thấy cụm từ cần đổi.');
        }
      } finally {
        setRenameBusy(false);
      }
    }
  };

  // Optional AI quick suggestion for a missing term in Inbox
  const handleAISuggestSingleInbox = async (entry: GlossaryEntry) => {
    try {
      const { systemInstruction, prompt } = buildGlossarySuggestionPrompt(
        [{ term: entry.hanzi, hanzi: entry.hanzi, groupLabel: entry.category }],
        currentNovel?.title
      );
      const res = await runAICompletion(prompt, systemInstruction, aiConfig, onKeyAttempts);
      const cleaned = res.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      const s = cleaned.indexOf('[');
      const e = cleaned.lastIndexOf(']');
      if (s >= 0 && e > s) {
        const arr = JSON.parse(cleaned.slice(s, e + 1)) as Array<{
          vietnamese?: string;
          category?: string;
        }>;
        const first = arr[0];
        if (first?.vietnamese) {
          setInboxDrafts((prev) => ({
            ...prev,
            [entry.id]: {
              vietnamese: first.vietnamese!.trim(),
              category: first.category
                ? normalizeGlossaryCategory(first.category)
                : entry.category,
            },
          }));
          flash(`AI gợi ý: "${entry.hanzi}" → "${first.vietnamese.trim()}"`);
        }
      }
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Lỗi khi hỏi AI gợi ý.', 'err');
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5">
      {/* Sticky Novel-First Header */}
      <header className="rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-[#2C5E4F]/10 border border-[#2C5E4F]/20 flex items-center justify-center shrink-0 text-[#2C5E4F] dark:text-[#6EE7B7]">
              <BookOpen className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-lg sm:text-xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  Từ điển &amp; Tên riêng
                </h1>
                <span className="text-[11px] font-mono-code text-[#666058] dark:text-[#9D978E]">
                  {isGlobalView ? 'Từ điển nền' : 'Riêng theo truyện'}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <select
                  aria-label="Chọn truyện quản lý từ điển"
                  value={selectedNovelId}
                  onChange={(e) => setSelectedNovelId(e.target.value)}
                  className="max-w-full sm:max-w-xs h-9 px-3 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF]"
                >
                  {novels.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title}
                    </option>
                  ))}
                  <option value="__global__">— Từ điển nền dùng chung —</option>
                </select>
                {!isGlobalView && (
                  <label className="inline-flex items-center gap-1.5 text-[11.5px] text-[#57524C] dark:text-[#A8A29B] cursor-pointer select-none px-2.5 py-1.5 rounded-lg border border-[#E3DDD1] dark:border-[#232725] bg-white/70 dark:bg-[#1A1E1C]/60">
                    <input
                      type="checkbox"
                      checked={novelPref.inheritGlobal}
                      onChange={handleToggleInheritGlobal}
                      className="rounded accent-[#2C5E4F]"
                    />
                    <span>Kế thừa nền ({globalApproved.length})</span>
                  </label>
                )}
              </div>
            </div>
          </div>

          {/* Primary Actions + Quick Counters */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setAddScopeNovel(!isGlobalView);
                setShowAddModal(true);
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#2C5E4F] text-[#FBF9F5] text-xs font-medium hover:bg-[#234A3E] transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Thêm từ</span>
            </button>
            {!isGlobalView && (
              <button
                type="button"
                onClick={() => setShowExtractModal(true)}
                className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg border border-[#2C5E4F]/40 bg-[#2C5E4F]/8 text-[#2C5E4F] dark:text-[#6EE7B7] text-xs font-medium hover:bg-[#2C5E4F]/15 transition-colors cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Rút trích từ Raw</span>
              </button>
            )}
          </div>
        </div>

        {/* 3 Compact Counters + Navigation Tabs */}
        <div className="pt-3 border-t border-[#E3DDD1] dark:border-[#232725] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#F1ECE2] dark:bg-[#1C201E] w-fit">
            <button
              type="button"
              onClick={() => setActiveTab('dictionary')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'dictionary'
                  ? 'bg-white dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] shadow-sm'
                  : 'text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
              }`}
            >
              Từ điển ({effectiveApproved.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('inbox')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'inbox'
                  ? 'bg-white dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] shadow-sm'
                  : 'text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
              }`}
            >
              <span>Hộp duyệt</span>
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono-code ${
                  pendingEntries.length > 0
                    ? 'bg-[#9A3412]/15 text-[#9A3412] dark:text-[#FCA5A5]'
                    : 'bg-black/5 dark:bg-white/10 text-[#666058] dark:text-[#9D978E]'
                }`}
              >
                {pendingEntries.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('analytics')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'analytics'
                  ? 'bg-white dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF] shadow-sm'
                  : 'text-[#666058] dark:text-[#9D978E] hover:text-[#1C1917] dark:hover:text-[#EAE6DF]'
              }`}
            >
              Phân tích &amp; Đồng nhất
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11.5px] text-[#666058] dark:text-[#9D978E] tabular-nums">
            <span>
              Nhân vật: <strong className="text-[#1C1917] dark:text-[#EAE6DF]">{characterCount}</strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Riêng truyện:{' '}
              <strong className="text-[#2C5E4F] dark:text-[#6EE7B7]">{novelApproved.length}</strong>
            </span>
            {ignoredEntries.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span>Bỏ qua: {ignoredEntries.length}</span>
              </>
            )}
          </div>
        </div>
      </header>

      {feedback && (
        <div
          className={`px-3.5 py-2 rounded-lg border text-xs flex items-center justify-between gap-2 ${
            feedback.kind === 'err'
              ? 'border-[#9A3412]/35 bg-[#9A3412]/8 text-[#9A3412] dark:text-[#FCA5A5]'
              : 'border-[#2C5E4F]/35 bg-[#2C5E4F]/8 text-[#2C5E4F] dark:text-[#6EE7B7]'
          }`}
        >
          <span>{feedback.text}</span>
          <button type="button" onClick={() => setFeedback(null)} className="opacity-70 hover:opacity-100 cursor-pointer">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ==================== TAB 1: DICTIONARY ==================== */}
      {activeTab === 'dictionary' && (
        <section className="space-y-3">
          {/* Search + Category Chips + Tools Button */}
          <div className="rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] p-3.5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#8A8277] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setVisibleLimit(INITIAL_VISIBLE);
                  }}
                  placeholder="Tìm chữ Hán, tiếng Việt, bí danh hoặc ghi chú..."
                  className="w-full h-9 pl-9 pr-3 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] text-xs text-[#1C1917] dark:text-[#EAE6DF]"
                />
              </div>
              {!isGlobalView && novelPref.inheritGlobal && (
                <select
                  aria-label="Lọc nguồn từ điển"
                  value={scopeChip}
                  onChange={(e) => setScopeChip(e.target.value as ScopeChip)}
                  className="h-9 px-2.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] text-xs text-[#1C1917] dark:text-[#EAE6DF]"
                >
                  <option value="all">Tất cả (riêng + nền)</option>
                  <option value="novel">Chỉ riêng truyện ({novelApproved.length})</option>
                  <option value="global">Chỉ từ điển nền ({globalApproved.length})</option>
                </select>
              )}
              <button
                type="button"
                onClick={() => setShowTools((v) => !v)}
                className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  showTools
                    ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7]'
                    : 'border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] text-[#57524C] dark:text-[#A8A29B]'
                }`}
              >
                <Wrench className="w-3.5 h-3.5" />
                <span>Công cụ</span>
                {showTools ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
              </button>
            </div>

            {/* Category filter bar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('all');
                  setVisibleLimit(INITIAL_VISIBLE);
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                  categoryFilter === 'all'
                    ? 'border-[#2C5E4F] bg-[#2C5E4F] text-[#FBF9F5]'
                    : 'border-[#E3DDD1] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:border-[#2C5E4F]/50'
                }`}
              >
                Tất cả
              </button>
              {GLOSSARY_CATEGORIES.map((cat) => {
                const count = effectiveApproved.filter((g) => g.category === cat).length;
                if (count === 0 && categoryFilter !== cat) return null;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => {
                      setCategoryFilter(cat);
                      setVisibleLimit(INITIAL_VISIBLE);
                    }}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors cursor-pointer ${
                      categoryFilter === cat
                        ? 'border-[#2C5E4F] bg-[#2C5E4F] text-[#FBF9F5]'
                        : 'border-[#E3DDD1] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:border-[#2C5E4F]/50'
                    }`}
                  >
                    {cat} ({count})
                  </button>
                );
              })}
            </div>

            {/* Compact collapsible Tools Drawer */}
            {showTools && (
              <div className="pt-3 border-t border-[#E3DDD1] dark:border-[#232725] space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveTool(activeTool === 'bulk' ? 'none' : 'bulk')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                      activeTool === 'bulk'
                        ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7]'
                        : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B]'
                    }`}
                  >
                    <Upload className="w-3 h-3" />
                    Nhập hàng loạt
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportNovelDict('json')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[11px] font-medium text-[#57524C] dark:text-[#A8A29B] cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Xuất JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExportNovelDict('txt')}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[11px] font-medium text-[#57524C] dark:text-[#A8A29B] cursor-pointer"
                  >
                    <Download className="w-3 h-3" />
                    Xuất TXT
                  </button>
                  {!isGlobalView && (
                    <button
                      type="button"
                      onClick={() => setActiveTool(activeTool === 'rename' ? 'none' : 'rename')}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                        activeTool === 'rename'
                          ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7]'
                          : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B]'
                      }`}
                    >
                      <Replace className="w-3 h-3" />
                      Đổi tên đồng loạt
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTool(activeTool === 'dupes' ? 'none' : 'dupes')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                      activeTool === 'dupes'
                        ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7]'
                        : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B]'
                    }`}
                  >
                    <GitMerge className="w-3 h-3" />
                    Gộp trùng ({duplicateGroups.length})
                  </button>
                  {globalApproved.length > 0 && novels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = activeTool === 'split' ? 'none' : 'split';
                        setActiveTool(next);
                        if (next === 'split' && !splitSuggestions) void handleScanGlobalSplit();
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                        activeTool === 'split'
                          ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7]'
                          : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B]'
                      }`}
                    >
                      <BookOpen className="w-3 h-3" />
                      Tách từ nền về truyện
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveTool(activeTool === 'blacklist' ? 'none' : 'blacklist')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-[11px] font-medium cursor-pointer ${
                      activeTool === 'blacklist'
                        ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7]'
                        : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B]'
                    }`}
                  >
                    <EyeOff className="w-3 h-3" />
                    Danh sách bỏ qua ({ignoredEntries.length})
                  </button>
                </div>

                {/* Tool: Bulk Import */}
                {activeTool === 'bulk' && (
                  <div className="p-3 rounded-lg border border-[#E3DDD1] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                        Dán danh sách (`Hán=Việt|Loại`) hoặc JSON array
                      </span>
                      <div className="flex items-center gap-3">
                        {!isGlobalView && (
                          <label className="inline-flex items-center gap-1.5 text-[11px] text-[#57524C] dark:text-[#A8A29B] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={bulkTargetGlobal}
                              onChange={(e) => setBulkTargetGlobal(e.target.checked)}
                              className="rounded accent-[#2C5E4F]"
                            />
                            Nhập vào Từ điển nền
                          </label>
                        )}
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept=".txt,.csv,.json"
                          className="hidden"
                          onChange={handleImportFile}
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="px-2.5 py-1 rounded border border-[#2C5E4F]/40 text-[#2C5E4F] dark:text-[#6EE7B7] text-[11px] font-medium cursor-pointer"
                        >
                          Chọn tệp TXT/JSON
                        </button>
                      </div>
                    </div>
                    <textarea
                      rows={4}
                      value={bulkText}
                      onChange={(e) => setBulkText(e.target.value)}
                      placeholder={'林尘=Lâm Trần|Nhân Vật\n青云宗=Thanh Vân Tông|Tông Môn'}
                      className="w-full p-2 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-xs font-mono-code text-[#1C1917] dark:text-[#EAE6DF]"
                    />
                    <div className="flex justify-end">
                      <button
                        type="button"
                        onClick={handleBulkTextSubmit}
                        className="px-3 py-1.5 rounded-md bg-[#2C5E4F] text-[#FBF9F5] text-xs font-medium cursor-pointer"
                      >
                        Nhập vào từ điển
                      </button>
                    </div>
                  </div>
                )}

                {/* Tool: Bulk Rename across novel */}
                {activeTool === 'rename' && currentNovel && (
                  <div className="p-3 rounded-lg border border-[#E3DDD1] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] space-y-2.5 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        value={renameOld}
                        onChange={(e) => setRenameOld(e.target.value)}
                        placeholder="Từ cũ trong bản dịch (vd: Thanh Vân Môn)"
                        className="h-9 px-2.5 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715]"
                      />
                      <input
                        value={renameNew}
                        onChange={(e) => setRenameNew(e.target.value)}
                        placeholder="Đổi thành (vd: Thanh Vân Tông)"
                        className="h-9 px-2.5 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715]"
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-3 text-[#57524C] dark:text-[#A8A29B]">
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={renameCaseSensitive}
                            onChange={(e) => setRenameCaseSensitive(e.target.checked)}
                            className="rounded accent-[#2C5E4F]"
                          />
                          Phân biệt hoa/thường
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={renameUseRegex}
                            onChange={(e) => setRenameUseRegex(e.target.checked)}
                            className="rounded accent-[#2C5E4F]"
                          />
                          Regex
                        </label>
                        <label className="inline-flex items-center gap-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={renameUpdateGlossary}
                            onChange={(e) => setRenameUpdateGlossary(e.target.checked)}
                            className="rounded accent-[#2C5E4F]"
                          />
                          Cập nhật cả từ điển
                        </label>
                      </div>
                      <div className="flex items-center gap-2">
                        {lastRenameUndo && lastRenameUndo.novelId === currentNovel.id && onBatchUpdateChapters && (
                          <button
                            type="button"
                            onClick={() => {
                              onBatchUpdateChapters(currentNovel.id, 'translated', lastRenameUndo.previousTexts);
                              setLastRenameUndo(null);
                              flash('Đã hoàn tác lần đổi tên gần nhất.');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Hoàn tác
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={renameBusy || !renameOld.trim()}
                          onClick={() => void handleExecuteRename()}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md bg-[#2C5E4F] text-[#FBF9F5] font-medium disabled:opacity-50 cursor-pointer"
                        >
                          {renameBusy && <Loader2 className="w-3 h-3 animate-spin" />}
                          Thay toàn truyện
                        </button>
                      </div>
                    </div>
                    {renamePreview && (
                      <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">
                        Khớp <strong>{renamePreview.totalHits}</strong> vị trí trong{' '}
                        <strong>{renamePreview.affectedChapters}</strong> chương đã tải.
                      </div>
                    )}
                  </div>
                )}

                {/* Tool: Duplicate Merger */}
                {activeTool === 'dupes' && (
                  <div className="p-3 rounded-lg border border-[#E3DDD1] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] space-y-2 text-xs">
                    {duplicateGroups.length === 0 ? (
                      <p className="text-[#666058] dark:text-[#9D978E]">
                        Không có chữ Hán trùng lặp trong phạm vi hiện tại.
                      </p>
                    ) : (
                      <div className="space-y-2 max-h-56 overflow-y-auto">
                        {duplicateGroups.map((grp) => {
                          const keepId = dupeChoices[grp.hanzi] || grp.items[0].id;
                          return (
                            <div
                              key={grp.hanzi}
                              className="flex flex-wrap items-center justify-between gap-2 p-2 rounded border border-[#E3DDD1] dark:border-[#2B302E]"
                            >
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                                  {grp.hanzi}:
                                </span>
                                {grp.items.map((item) => (
                                  <label key={item.id} className="inline-flex items-center gap-1 cursor-pointer">
                                    <input
                                      type="radio"
                                      name={`dupe-${grp.hanzi}`}
                                      checked={keepId === item.id}
                                      onChange={() =>
                                        setDupeChoices((prev) => ({ ...prev, [grp.hanzi]: item.id }))
                                      }
                                    />
                                    <span>{item.vietnamese}</span>
                                  </label>
                                ))}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  const keep = grp.items.find((i) => i.id === keepId) || grp.items[0];
                                  const removeIds = grp.items.filter((i) => i.id !== keep.id).map((i) => i.id);
                                  onMergeDuplicates?.([keep], removeIds);
                                  flash(`Đã gộp trùng "${grp.hanzi}".`);
                                }}
                                className="px-2 py-1 rounded bg-[#2C5E4F] text-[#FBF9F5] text-[11px] cursor-pointer"
                              >
                                Gộp
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Tool: Split Global entries into matching novels */}
                {activeTool === 'split' && (
                  <div className="p-3 rounded-lg border border-[#E3DDD1] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] space-y-2 text-xs">
                    {splitBusy ? (
                      <div className="flex items-center gap-2 text-[#666058]">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Đang quét chương Raw để gợi ý truyện khớp...
                      </div>
                    ) : !splitSuggestions || splitSuggestions.length === 0 ? (
                      <div className="flex items-center justify-between">
                        <span className="text-[#666058] dark:text-[#9D978E]">
                          Không tìm thấy từ nền nào chỉ khớp riêng với một truyện.
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleScanGlobalSplit()}
                          className="text-[#2C5E4F] dark:text-[#6EE7B7] font-medium cursor-pointer"
                        >
                          Quét lại
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-1.5 max-h-60 overflow-y-auto">
                        {splitSuggestions.slice(0, 40).map((s) => (
                          <div
                            key={s.entry.id}
                            className="flex flex-wrap items-center justify-between gap-2 p-2 rounded border border-[#E3DDD1] dark:border-[#2B302E]"
                          >
                            <div>
                              <strong className="text-[#1C1917] dark:text-[#EAE6DF]">{s.entry.hanzi}</strong>{' '}
                              → {s.entry.vietnamese}
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {s.matchedNovels.slice(0, 2).map((m) => (
                                <button
                                  key={m.novelId}
                                  type="button"
                                  onClick={() => handleAssignGlobalToNovel(s.entry, m.novelId)}
                                  className="px-2 py-0.5 rounded border border-[#2C5E4F]/40 text-[#2C5E4F] dark:text-[#6EE7B7] text-[10.5px] cursor-pointer hover:bg-[#2C5E4F]/10"
                                >
                                  → {m.title} ({m.chapterHits} ch)
                                </button>
                              ))}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Tool: Blacklist (Ignored terms) */}
                {activeTool === 'blacklist' && (
                  <div className="p-3 rounded-lg border border-[#E3DDD1] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] space-y-2 text-xs">
                    {ignoredEntries.length === 0 ? (
                      <p className="text-[#666058] dark:text-[#9D978E]">
                        Danh sách bỏ qua trống. Các từ bạn bấm “Bỏ qua” sẽ nằm ở đây để AI không gợi ý lại.
                      </p>
                    ) : (
                      <div className="flex flex-wrap gap-1.5 max-h-48 overflow-y-auto">
                        {ignoredEntries.map((entry) => (
                          <span
                            key={entry.id}
                            className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[11px]"
                          >
                            <span className="font-medium text-[#1C1917] dark:text-[#EAE6DF]">{entry.hanzi}</span>
                            <button
                              type="button"
                              onClick={() => handleRestoreEntry(entry, 'pending')}
                              className="text-[#2C5E4F] dark:text-[#6EE7B7] hover:underline cursor-pointer"
                            >
                              Khôi phục
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteEntry(entry.id)}
                              className="text-[#9A3412] dark:text-[#FCA5A5] cursor-pointer"
                              title="Xóa khỏi blacklist"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Main Dictionary Table with Inline Editing */}
          <div className="rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] overflow-hidden">
            {visibleApproved.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                  {effectiveApproved.length === 0
                    ? 'Truyện này chưa có từ điển riêng.'
                    : 'Không có mục từ nào khớp bộ lọc.'}
                </p>
                <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                  Bấm “Rút trích từ Raw” để tự động lấy nhân vật, tông môn, cảnh giới từ bản gốc tiếng Trung.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E3DDD1] dark:border-[#232725] bg-[#F4EFE6]/70 dark:bg-[#191D1B] text-[11px] uppercase tracking-wider text-[#666058] dark:text-[#9D978E]">
                      <th className="py-2.5 px-3 font-medium">Chữ Hán</th>
                      <th className="py-2.5 px-3 font-medium">Tiếng Việt</th>
                      <th className="py-2.5 px-3 font-medium">Loại</th>
                      <th className="py-2.5 px-3 font-medium hidden md:table-cell">Chi tiết / Bí danh</th>
                      <th className="py-2.5 px-3 font-medium hidden sm:table-cell">Khớp</th>
                      <th className="py-2.5 px-3 font-medium text-right">Thao tác</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#ECE7DC] dark:divide-[#202422]">
                    {visibleApproved.map((entry) => {
                      const isEditing = editingId === entry.id && editDraft;
                      const catMeta = GLOSSARY_CATEGORY_META[entry.category] || GLOSSARY_CATEGORY_META['Khác'];
                      const isShared = !entry.novelId && !isGlobalView;

                      if (isEditing && editDraft) {
                        return (
                          <tr key={entry.id} className="bg-[#2C5E4F]/5">
                            <td className="p-2">
                              <input
                                value={editDraft.hanzi}
                                onChange={(e) => setEditDraft({ ...editDraft, hanzi: e.target.value })}
                                className="w-full h-8 px-2 rounded border border-[#2C5E4F]/50 bg-white dark:bg-[#141715]"
                              />
                            </td>
                            <td className="p-2">
                              <input
                                value={editDraft.vietnamese}
                                onChange={(e) => setEditDraft({ ...editDraft, vietnamese: e.target.value })}
                                className="w-full h-8 px-2 rounded border border-[#2C5E4F]/50 bg-white dark:bg-[#141715]"
                              />
                            </td>
                            <td className="p-2">
                              <select
                                value={editDraft.category}
                                onChange={(e) =>
                                  setEditDraft({
                                    ...editDraft,
                                    category: e.target.value as GlossaryCategory,
                                  })
                                }
                                className="h-8 px-1.5 rounded border border-[#2C5E4F]/50 bg-white dark:bg-[#141715]"
                              >
                                {GLOSSARY_CATEGORIES.map((c) => (
                                  <option key={c} value={c}>
                                    {c}
                                  </option>
                                ))}
                              </select>
                            </td>
                            <td className="p-2 hidden md:table-cell">
                              <div className="flex items-center gap-1.5">
                                {editDraft.category === 'Nhân Vật' && (
                                  <select
                                    value={editDraft.gender}
                                    onChange={(e) =>
                                      setEditDraft({
                                        ...editDraft,
                                        gender: e.target.value as GlossaryGender,
                                      })
                                    }
                                    className="h-8 px-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#141715]"
                                  >
                                    <option value="">GT</option>
                                    <option value="nam">Nam</option>
                                    <option value="nu">Nữ</option>
                                    <option value="khac">Khác</option>
                                  </select>
                                )}
                                <input
                                  value={editDraft.aliasesText}
                                  onChange={(e) => setEditDraft({ ...editDraft, aliasesText: e.target.value })}
                                  placeholder="Bí danh Hán (phẩy)"
                                  className="w-28 h-8 px-2 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#141715]"
                                />
                                <input
                                  value={editDraft.note}
                                  onChange={(e) => setEditDraft({ ...editDraft, note: e.target.value })}
                                  placeholder="Ghi chú"
                                  className="flex-1 min-w-[90px] h-8 px-2 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#141715]"
                                />
                              </div>
                            </td>
                            <td className="p-2 hidden sm:table-cell">
                              <select
                                value={editDraft.mode}
                                onChange={(e) =>
                                  setEditDraft({
                                    ...editDraft,
                                    mode: e.target.value as GlossaryMatchMode,
                                  })
                                }
                                className="h-8 px-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#141715]"
                              >
                                <option value="exact">Chính xác</option>
                                <option value="contextual">Tham khảo</option>
                                <option value="pinned">Luôn ghim</option>
                              </select>
                            </td>
                            <td className="p-2 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={saveInlineEdit}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#2C5E4F] text-[#FBF9F5] mr-1 cursor-pointer"
                              >
                                <Check className="w-3 h-3" />
                                Lưu
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(null);
                                  setEditDraft(null);
                                }}
                                className="px-2 py-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
                              >
                                Hủy
                              </button>
                            </td>
                          </tr>
                        );
                      }

                      return (
                        <tr
                          key={entry.id}
                          className="hover:bg-[#F4EFE6]/45 dark:hover:bg-[#191D1B]/70 transition-colors"
                        >
                          <td className="py-2.5 px-3 font-medium text-[#1C1917] dark:text-[#EAE6DF] whitespace-nowrap">
                            {entry.hanzi}
                            {isShared && (
                              <span className="ml-1.5 text-[9.5px] px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 text-[#666058] dark:text-[#9D978E]">
                                nền
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-[#2C5E4F] dark:text-[#6EE7B7]">
                            {entry.vietnamese}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className="inline-block text-[10.5px] font-medium px-2 py-0.5 rounded border border-current/20"
                              style={{ color: catMeta.color }}
                            >
                              {entry.category}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 hidden md:table-cell text-[#666058] dark:text-[#9D978E] max-w-[240px] truncate">
                            {[
                              formatGenderLabel(entry.gender),
                              entry.aliases?.length ? `Bí danh: ${entry.aliases.join(', ')}` : '',
                              entry.note || '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </td>
                          <td className="py-2.5 px-3 hidden sm:table-cell text-[11px] text-[#666058] dark:text-[#9D978E] whitespace-nowrap">
                            {MODE_LABELS[entry.mode || 'exact']}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => startInlineEdit(entry)}
                                title="Sửa nhanh trên dòng"
                                className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#57524C] dark:text-[#A8A29B] cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              {!isGlobalView && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRenameOld(entry.vietnamese);
                                    setRenameNew('');
                                    setShowTools(true);
                                    setActiveTool('rename');
                                  }}
                                  title="Đổi tên từ này toàn truyện"
                                  className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#57524C] dark:text-[#A8A29B] cursor-pointer"
                                >
                                  <Replace className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleIgnoreEntry(entry)}
                                title="Bỏ qua (đưa vào blacklist)"
                                className="p-1.5 rounded hover:bg-black/5 dark:hover:bg-white/10 text-[#666058] dark:text-[#9D978E] cursor-pointer"
                              >
                                <EyeOff className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onDeleteEntry(entry.id)}
                                title="Xóa"
                                className="p-1.5 rounded hover:bg-[#9A3412]/10 text-[#9A3412] dark:text-[#FCA5A5] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {filteredApproved.length > visibleLimit && (
              <div className="p-3 border-t border-[#E3DDD1] dark:border-[#232725] text-center">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((v) => v + 80)}
                  className="px-4 py-1.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF] hover:border-[#2C5E4F] cursor-pointer"
                >
                  Xem thêm ({filteredApproved.length - visibleLimit} mục còn lại)
                </button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* ==================== TAB 2: REVIEW INBOX ==================== */}
      {activeTab === 'inbox' && (
        <section className="space-y-3">
          <div className="rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  Hộp duyệt từ mới ({pendingEntries.length})
                </h2>
                <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                  Từ trong hộp này chưa được gửi vào AI dịch cho tới khi bạn bấm “Duyệt”.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {pendingEntries.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        handleBulkApprove(
                          pendingEntries.filter((g) => (g.confidence || 0) >= 75 && g.vietnamese.trim()).map((g) => g.id)
                        )
                      }
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-[#2C5E4F] text-[#FBF9F5] text-[11.5px] font-medium cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Duyệt tin cậy ≥ 75%
                    </button>
                    {selectedPendingIds.size > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleBulkApprove(Array.from(selectedPendingIds))}
                          className="h-8 px-3 rounded-md border border-[#2C5E4F]/40 text-[#2C5E4F] dark:text-[#6EE7B7] text-[11.5px] font-medium cursor-pointer"
                        >
                          Duyệt đã chọn ({selectedPendingIds.size})
                        </button>
                        <button
                          type="button"
                          onClick={() => handleBulkIgnore(Array.from(selectedPendingIds))}
                          className="h-8 px-3 rounded-md border border-[#9A3412]/35 text-[#9A3412] dark:text-[#FCA5A5] text-[11.5px] font-medium cursor-pointer"
                        >
                          Bỏ qua ({selectedPendingIds.size})
                        </button>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>

            {pendingEntries.length === 0 ? (
              <div className="py-10 text-center space-y-2 border-t border-[#E3DDD1] dark:border-[#232725]">
                <p className="text-sm font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                  Hộp duyệt đang sạch sẽ!
                </p>
                {!isGlobalView && (
                  <button
                    type="button"
                    onClick={() => setShowExtractModal(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2C5E4F] text-[#FBF9F5] text-xs font-medium cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Rút trích từ mới từ Raw
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y divide-[#ECE7DC] dark:divide-[#202422] border-t border-[#E3DDD1] dark:border-[#232725]">
                {pendingEntries.map((entry) => {
                  const draft = inboxDrafts[entry.id];
                  const valViet = draft?.vietnamese ?? entry.vietnamese;
                  const valCat = draft?.category ?? entry.category;
                  const valGender = draft?.gender ?? entry.gender ?? '';
                  const isExpanded = expandedContextIds.has(entry.id);
                  const checked = selectedPendingIds.has(entry.id);

                  return (
                    <div key={entry.id} className="py-3 space-y-2">
                      <div className="flex flex-col lg:flex-row lg:items-center gap-2">
                        <div className="flex items-center gap-2.5 lg:w-52 shrink-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) => {
                              setSelectedPendingIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(entry.id);
                                else next.delete(entry.id);
                                return next;
                              });
                            }}
                            className="rounded accent-[#2C5E4F]"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-[#1C1917] dark:text-[#EAE6DF]">
                              {entry.hanzi}
                            </div>
                            <div className="text-[10.5px] text-[#666058] dark:text-[#9D978E] tabular-nums">
                              {entry.occurrences ? `${entry.occurrences} lần` : ''}
                              {entry.chapterCount ? ` / ${entry.chapterCount} ch` : ''}
                              {typeof entry.confidence === 'number' ? ` · ${entry.confidence}%` : ''}
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 flex-1">
                          <input
                            value={valViet}
                            onChange={(e) =>
                              setInboxDrafts((prev) => ({
                                ...prev,
                                [entry.id]: { ...prev[entry.id], vietnamese: e.target.value },
                              }))
                            }
                            placeholder="Nhập nghĩa tiếng Việt..."
                            className="flex-1 min-w-[140px] h-8 px-2.5 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] text-xs"
                          />
                          <select
                            value={valCat}
                            onChange={(e) =>
                              setInboxDrafts((prev) => ({
                                ...prev,
                                [entry.id]: {
                                  ...prev[entry.id],
                                  category: e.target.value as GlossaryCategory,
                                },
                              }))
                            }
                            className="h-8 px-2 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] text-xs"
                          >
                            {GLOSSARY_CATEGORIES.map((c) => (
                              <option key={c} value={c}>
                                {c}
                              </option>
                            ))}
                          </select>
                          {valCat === 'Nhân Vật' && (
                            <select
                              value={valGender}
                              onChange={(e) =>
                                setInboxDrafts((prev) => ({
                                  ...prev,
                                  [entry.id]: {
                                    ...prev[entry.id],
                                    gender: e.target.value as GlossaryGender,
                                  },
                                }))
                              }
                              className="h-8 px-1.5 rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] text-xs"
                            >
                              <option value="">GT</option>
                              <option value="nam">Nam</option>
                              <option value="nu">Nữ</option>
                            </select>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {entry.sampleContext && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedContextIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(entry.id)) next.delete(entry.id);
                                  else next.add(entry.id);
                                  return next;
                                })
                              }
                              className="px-2 py-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[11px] text-[#57524C] dark:text-[#A8A29B] cursor-pointer"
                            >
                              Ngữ cảnh
                            </button>
                          )}
                          {!valViet.trim() && (
                            <button
                              type="button"
                              onClick={() => void handleAISuggestSingleInbox(entry)}
                              className="px-2 py-1 rounded border border-[#2C5E4F]/40 text-[#2C5E4F] dark:text-[#6EE7B7] text-[11px] cursor-pointer"
                              title="Nhờ AI gợi ý tên Việt"
                            >
                              AI gợi ý
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleApprovePending(entry)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#2C5E4F] text-[#FBF9F5] text-[11px] font-medium cursor-pointer"
                          >
                            <Check className="w-3 h-3" />
                            Duyệt
                          </button>
                          <button
                            type="button"
                            onClick={() => handleIgnoreEntry(entry)}
                            className="px-2 py-1 rounded border border-[#9A3412]/35 text-[#9A3412] dark:text-[#FCA5A5] text-[11px] cursor-pointer"
                          >
                            Bỏ qua
                          </button>
                        </div>
                      </div>

                      {isExpanded && entry.sampleContext && (
                        <div className="ml-6 px-3 py-1.5 rounded bg-[#F4EFE6] dark:bg-[#1C201E] text-[11.5px] text-[#57524C] dark:text-[#A8A29B]">
                          …{entry.sampleContext}…
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {/* ==================== TAB 3: ANALYTICS & DRIFT ==================== */}
      {activeTab === 'analytics' && (
        <section className="space-y-4">
          {/* Consistency / Drift Detector */}
          <div className="rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-[#B45309]" />
                  Kiểm tra dịch lệch &amp; đồng nhất
                </h2>
                <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                  Tìm các mục từ đã duyệt có chữ Hán trong Raw nhưng chương đã dịch lại không dùng đúng tên chuẩn.
                </p>
              </div>
              {currentNovel && (
                <button
                  type="button"
                  disabled={driftBusy}
                  onClick={() => void handleRunDriftCheck()}
                  className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg bg-[#2C5E4F] text-[#FBF9F5] text-xs font-medium disabled:opacity-50 cursor-pointer"
                >
                  {driftBusy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Quét kiểm tra
                </button>
              )}
            </div>

            {driftItems !== null && (
              driftItems.length === 0 ? (
                <div className="p-3 rounded-lg border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-xs text-[#2C5E4F] dark:text-[#6EE7B7]">
                  Chưa phát hiện từ điển nào bị dịch lệch trong truyện này.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-y-auto">
                  {driftItems.slice(0, 50).map((d) => (
                    <div
                      key={d.entry.id}
                      className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg border border-[#E3DDD1] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C] text-xs"
                    >
                      <div>
                        <strong className="text-[#1C1917] dark:text-[#EAE6DF]">{d.entry.hanzi}</strong>{' '}
                        → <span className="text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">{d.entry.vietnamese}</span>
                        <span className="ml-2 text-[11px] text-[#9A3412] dark:text-[#FCA5A5]">
                          lệch ở {d.missingChapterCount}/{d.rawChapterCount} chương
                        </span>
                        <div className="text-[10.5px] text-[#666058] dark:text-[#9D978E]">
                          Chương thiếu tên chuẩn: {d.missingChapterNumbers.slice(0, 12).join(', ')}
                          {d.missingChapterNumbers.length > 12 ? '…' : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setRenameNew(d.entry.vietnamese);
                          setRenameOld('');
                          setActiveTab('dictionary');
                          setShowTools(true);
                          setActiveTool('rename');
                        }}
                        className="px-2.5 py-1 rounded border border-[#2C5E4F]/40 text-[#2C5E4F] dark:text-[#6EE7B7] text-[11px] font-medium cursor-pointer"
                      >
                        Mở Đổi tên
                      </button>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>

          {/* Toggleable Charts */}
          <div className="rounded-xl border border-[#E3DDD1] dark:border-[#232725] bg-[#FBF9F5] dark:bg-[#141715] p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowFreqCharts((v) => !v)}
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium cursor-pointer ${
                  showFreqCharts
                    ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7]'
                    : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B]'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Biểu đồ tần suất
              </button>
              <button
                type="button"
                onClick={() => setShowHanVietChart((v) => !v)}
                className={`inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border text-xs font-medium cursor-pointer ${
                  showHanVietChart
                    ? 'border-[#2C5E4F] bg-[#2C5E4F]/10 text-[#2C5E4F] dark:text-[#6EE7B7]'
                    : 'border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B]'
                }`}
              >
                <BarChart3 className="w-3.5 h-3.5" />
                Biểu đồ Hán–Việt
              </button>
            </div>

            {showFreqCharts && freqResult && (
              <div className="space-y-3 pt-2 border-t border-[#E3DDD1] dark:border-[#232725]">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={freqSourceMode}
                    onChange={(e) => setFreqSourceMode(e.target.value as FrequencySourceMode)}
                    className="h-8 px-2 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                  >
                    <option value="smart">Thông minh (dịch + raw)</option>
                    <option value="translated">Chỉ bản dịch</option>
                    <option value="raw">Chỉ bản Raw</option>
                  </select>
                  <select
                    value={freqGroup}
                    onChange={(e) => setFreqGroup(e.target.value as 'all' | TermFrequencyGroup)}
                    className="h-8 px-2 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                  >
                    <option value="all">Tất cả nhóm</option>
                    <option value="nhan_vat">Nhân vật</option>
                    <option value="canh_gioi">Cảnh giới</option>
                    <option value="danh_tu">Danh từ</option>
                  </select>
                </div>
                <FrequencyCharts
                  items={
                    freqGroup === 'all'
                      ? freqResult.items
                      : freqResult.items.filter((item) => item.group === freqGroup)
                  }
                  chapterTimeline={freqResult.chapterTimeline}
                  summary={freqResult.summary}
                  selectedTerm={search}
                  onSelectTerm={(term) => {
                    setSearch(term);
                    setActiveTab('dictionary');
                  }}
                  onResetFilters={() => {
                    setFreqGroup('all');
                    setSearch('');
                  }}
                />
              </div>
            )}

            {showHanVietChart && hanVietStats && (
              <div className="pt-2 border-t border-[#E3DDD1] dark:border-[#232725]">
                <GlossaryHanVietChart
                  analysis={hanVietStats}
                  activeSearch={search}
                  activeCategory={categoryFilter}
                  scopeLabel={currentNovel?.title || 'Tất cả truyện'}
                  onSelectSearchTerm={(term) => {
                    setSearch(term);
                    setActiveTab('dictionary');
                  }}
                  onSelectCategory={(cat) => {
                    setCategoryFilter(cat);
                    setActiveTab('dictionary');
                  }}
                />
              </div>
            )}
          </div>
        </section>
      )}

      {/* ==================== MODAL: ADD ENTRY ==================== */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl border border-[#E3DDD1] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] p-5 space-y-4 shadow-xl">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Thêm thuật ngữ / tên riêng
              </h3>
              <button type="button" onClick={() => setShowAddModal(false)} className="cursor-pointer opacity-70 hover:opacity-100">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitAdd} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">Chữ Hán *</span>
                  <input
                    autoFocus
                    required
                    value={addHanzi}
                    onChange={(e) => setAddHanzi(e.target.value)}
                    placeholder="vd: 林尘"
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">Tiếng Việt *</span>
                  <input
                    required
                    value={addViet}
                    onChange={(e) => setAddViet(e.target.value)}
                    placeholder="vd: Lâm Trần"
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">Phân loại</span>
                  <select
                    value={addCategory}
                    onChange={(e) => setAddCategory(e.target.value as GlossaryCategory)}
                    className="w-full h-9 px-2 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                  >
                    {GLOSSARY_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">Chế độ khớp</span>
                  <select
                    value={addMode}
                    onChange={(e) => setAddMode(e.target.value as GlossaryMatchMode)}
                    className="w-full h-9 px-2 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                  >
                    <option value="exact">Khớp chính xác</option>
                    <option value="contextual">Tham khảo</option>
                    <option value="pinned">Luôn ghim</option>
                  </select>
                </label>
                {addCategory === 'Nhân Vật' && (
                  <label className="space-y-1">
                    <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">Giới tính</span>
                    <select
                      value={addGender}
                      onChange={(e) => setAddGender(e.target.value as GlossaryGender)}
                      className="w-full h-9 px-2 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                    >
                      <option value="">Chưa rõ</option>
                      <option value="nam">Nam</option>
                      <option value="nu">Nữ</option>
                      <option value="khac">Khác</option>
                    </select>
                  </label>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1">
                  <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">
                    Bí danh Hán (phân tách dấu phẩy)
                  </span>
                  <input
                    value={addAliases}
                    onChange={(e) => setAddAliases(e.target.value)}
                    placeholder="vd: 尘儿, 林师弟"
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">Ghi chú ngắn</span>
                  <input
                    value={addNote}
                    onChange={(e) => setAddNote(e.target.value)}
                    placeholder="vd: nam chính, gọi sư phụ"
                    className="w-full h-9 px-2.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                  />
                </label>
              </div>

              {!isGlobalView && (
                <label className="inline-flex items-center gap-2 text-[11.5px] text-[#57524C] dark:text-[#A8A29B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={addScopeNovel}
                    onChange={(e) => setAddScopeNovel(e.target.checked)}
                    className="rounded accent-[#2C5E4F]"
                  />
                  <span>Lưu riêng cho “{currentNovel?.title}” (khuyên dùng)</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="h-9 px-3.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-lg bg-[#2C5E4F] text-[#FBF9F5] font-medium cursor-pointer"
                >
                  Lưu mục từ
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== MODAL: 2-STAGE RAW EXTRACTOR ==================== */}
      {showExtractModal && currentNovel && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-xl border border-[#E3DDD1] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] p-5 space-y-4 shadow-xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  Rút trích từ mới 2 tầng — {currentNovel.title}
                </h3>
                <p className="text-xs text-[#666058] dark:text-[#9D978E]">
                  Tầng 1 quét cục bộ (0 token) trên bản Raw → Tầng 2 gửi AI danh sách tinh gọn kèm câu ngữ cảnh để đặt tên chuẩn (tiết kiệm 75–85% token).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowExtractModal(false)}
                className="cursor-pointer opacity-70 hover:opacity-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">Phạm vi chương</span>
                <select
                  value={extractRangeMode}
                  onChange={(e) => setExtractRangeMode(e.target.value as 'all' | 'new' | 'custom')}
                  className="w-full h-9 px-2 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                >
                  <option value="new">
                    Chỉ chương mới (sau ch.{novelPref.lastScannedChapter || 0})
                  </option>
                  <option value="all">Tất cả chương Raw</option>
                  <option value="custom">Tùy chỉnh dải chương</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">Lặp tối thiểu</span>
                <select
                  value={extractMinOcc}
                  onChange={(e) => setExtractMinOcc(Number(e.target.value))}
                  className="w-full h-9 px-2 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                >
                  <option value={2}>≥ 2 lần (bắt rộng)</option>
                  <option value={3}>≥ 3 lần (cân bằng)</option>
                  <option value={5}>≥ 5 lần (rất sạch)</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="font-medium text-[#57524C] dark:text-[#A8A29B]">Tối đa ứng viên</span>
                <select
                  value={extractMaxCand}
                  onChange={(e) => setExtractMaxCand(Number(e.target.value))}
                  className="w-full h-9 px-2 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                >
                  <option value={60}>60 ứng viên</option>
                  <option value={120}>120 ứng viên</option>
                  <option value={200}>200 ứng viên</option>
                </select>
              </label>
            </div>

            {extractRangeMode === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <span>Từ chương</span>
                <input
                  type="number"
                  min={1}
                  value={extractFromCh}
                  onChange={(e) => setExtractFromCh(Number(e.target.value) || 1)}
                  className="w-20 h-8 px-2 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                />
                <span>đến</span>
                <input
                  type="number"
                  min={1}
                  value={extractToCh}
                  onChange={(e) => setExtractToCh(Number(e.target.value) || 1)}
                  className="w-20 h-8 px-2 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-white dark:bg-[#1A1E1C]"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={extractScanning || extractAIBusy}
                onClick={() => void handleRunLocalExtract()}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#2C5E4F] text-[#FBF9F5] text-xs font-medium disabled:opacity-50 cursor-pointer"
              >
                {extractScanning && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Quét cục bộ (0 token)
              </button>
              {extractAIProgress && (
                <span className="text-xs text-[#2C5E4F] dark:text-[#6EE7B7]">{extractAIProgress}</span>
              )}
            </div>

            {extractError && (
              <div className="px-3 py-2 rounded-lg border border-[#9A3412]/35 bg-[#9A3412]/8 text-xs text-[#9A3412] dark:text-[#FCA5A5]">
                {extractError}
              </div>
            )}

            {extractCandidates && extractCandidates.length > 0 && (
              <div className="space-y-3 pt-2 border-t border-[#E3DDD1] dark:border-[#232725]">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-[#1C1917] dark:text-[#EAE6DF]">
                    Tìm thấy <strong>{extractCandidates.length}</strong> ứng viên tiềm năng (đã loại từ phổ thông, từ có sẵn &amp; blacklist).
                  </span>
                </div>
                <div className="max-h-56 overflow-y-auto rounded-lg border border-[#E3DDD1] dark:border-[#2B302E] divide-y divide-[#ECE7DC] dark:divide-[#202422] text-xs">
                  {extractCandidates.slice(0, 60).map((c) => (
                    <div key={c.hanzi} className="px-3 py-2 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <strong className="text-[#1C1917] dark:text-[#EAE6DF]">{c.hanzi}</strong>
                        <span className="ml-2 text-[10.5px] text-[#666058] dark:text-[#9D978E]">
                          {c.suggestedCategory} · {c.occurrences} lần / {c.chapterCount} ch · tin cậy {c.confidence}%
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={extractAIBusy}
                    onClick={handlePushCandidatesRaw}
                    className="h-9 px-3.5 rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-xs font-medium cursor-pointer"
                  >
                    Đưa thẳng vào Hộp duyệt (0 token)
                  </button>
                  <button
                    type="button"
                    disabled={extractAIBusy}
                    onClick={() => void handleSendCandidatesToAI()}
                    className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#2C5E4F] text-[#FBF9F5] text-xs font-medium disabled:opacity-50 cursor-pointer"
                  >
                    {extractAIBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="w-3.5 h-3.5" />
                    )}
                    AI lọc &amp; đặt tên chuẩn
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const GlossaryView = React.memo(
  GlossaryViewInner,
  (prev, next) =>
    prev.glossary === next.glossary &&
    prev.novels === next.novels &&
    prev.activeNovelId === next.activeNovelId &&
    prev.aiConfig === next.aiConfig &&
    prev.isActive === next.isActive
);
