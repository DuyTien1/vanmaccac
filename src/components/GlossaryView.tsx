import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  GitMerge,
  Loader2,
  Plus,
  Replace,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AIConfig, GlossaryEntry, GlossaryMatchMode, Novel } from '../types/xianxia';
import {
  buildGlossarySuggestionPrompt,
  type KeyAttemptLog,
  runAICompletion,
} from '../services/aiClient';
import {
  analyzeNovelTermFrequencies,
  type FrequencySourceMode,
  type TermFrequencyGroup,
  type TermFrequencyItem,
} from '../utils/novelFrequency';
import { analyzeGlossaryHanViet } from '../utils/hanVietGlossaryStats';
import { applyFindReplaceInNovel, previewFindReplaceInNovel } from '../utils/regexReplace';
import { saveBulkEditSnapshot } from '../utils/snapshotStore';
import { FrequencyCharts } from './FrequencyCharts';
import { GlossaryHanVietChart } from './GlossaryHanVietChart';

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
    category: GlossaryEntry['category'],
    novelId?: string,
    mode?: GlossaryMatchMode
  ) => void;
  onUpdateEntry: (
    id: string,
    hanzi: string,
    vietnamese: string,
    category: GlossaryEntry['category'],
    novelId?: string,
    mode?: GlossaryMatchMode
  ) => void;
  onDeleteEntry: (id: string) => void;
  onBulkImport: (
    entries: Array<{
      hanzi: string;
      vietnamese: string;
      category?: GlossaryEntry['category'];
      novelId?: string;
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
    updates: Record<string, string>
  ) => void;
  onMergeDuplicates?: (keepEntries: GlossaryEntry[], removeIds: string[]) => void;
  onEnsureFullNovelLoaded?: (novelId: string) => Promise<import('../types/xianxia').Chapter[]>;
}

const CATEGORIES: GlossaryEntry['category'][] = [
  'Cảnh Giới',
  'Nhân Vật',
  'Tông Môn',
  'Công Pháp',
  'Khác',
];

type FreqSortMode = 'count_desc' | 'chapters_desc' | 'missing_first' | 'alpha_asc';

function suggestGlossaryCategory(item: TermFrequencyItem): GlossaryEntry['category'] {
  if (item.group === 'canh_gioi') return 'Cảnh Giới';
  if (item.group === 'nhan_vat') return 'Nhân Vật';
  if (item.subLabel.includes('Tông môn')) return 'Tông Môn';
  if (item.subLabel.includes('Công pháp')) return 'Công Pháp';
  return 'Khác';
}

interface AISuggestedTerm {
  term: string;
  hanzi: string;
  vietnamese: string;
  category: GlossaryEntry['category'];
}

function normalizeSuggestedCategory(raw?: string): GlossaryEntry['category'] {
  const clean = (raw || '').trim().toLowerCase();
  if (clean.includes('cảnh')) return 'Cảnh Giới';
  if (clean.includes('nhân')) return 'Nhân Vật';
  if (clean.includes('tông') || clean.includes('môn')) return 'Tông Môn';
  if (clean.includes('công') || clean.includes('pháp')) return 'Công Pháp';
  return 'Khác';
}

function parseAISuggestionJson(rawText: string): AISuggestedTerm[] {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  const slice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const parsed = JSON.parse(slice) as unknown;
  if (!Array.isArray(parsed)) return [];
  const results: AISuggestedTerm[] = [];
  for (const row of parsed) {
    if (!row || typeof row !== 'object') continue;
    const rec = row as Record<string, unknown>;
    const term = String(rec.term || '').trim();
    const hanzi = String(rec.hanzi || '').trim();
    const vietnamese = String(rec.vietnamese || '').trim();
    if (!hanzi || !vietnamese) continue;
    results.push({
      term: term || vietnamese,
      hanzi,
      vietnamese,
      category: normalizeSuggestedCategory(String(rec.category || '')),
    });
  }
  return results;
}

const INITIAL_VISIBLE_GLOSSARY = 60;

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
}) => {
  const [hanzi, setHanzi] = useState('');
  const [vietnamese, setVietnamese] = useState('');
  const [category, setCategory] = useState<GlossaryEntry['category']>('Cảnh Giới');
  const [entryNovelId, setEntryNovelId] = useState<string>('');
  const [entryMode, setEntryMode] = useState<GlossaryMatchMode>('exact');
  const [showHanVietChart, setShowHanVietChart] = useState(false);
  const [showFreqSection, setShowFreqSection] = useState(false);
  const [visibleGlossaryLimit, setVisibleGlossaryLimit] = useState(INITIAL_VISIBLE_GLOSSARY);
  const [scopeFilter, setScopeFilter] = useState<string>('all');
  const [categoryFilter, setCategoryFilter] = useState<'all' | GlossaryEntry['category']>('all');
  const [search, setSearch] = useState('');
  const [bulkText, setBulkText] = useState('');
  const [bulkNovelId, setBulkNovelId] = useState<string>('');
  const [showBulk, setShowBulk] = useState(false);
  const [showBulkRename, setShowBulkRename] = useState(false);
  const [renameNovelId, setRenameNovelId] = useState<string>(activeNovelId || novels[0]?.id || '');
  const [renameOld, setRenameOld] = useState('');
  const [renameNew, setRenameNew] = useState('');
  const [renameCaseSensitive, setRenameCaseSensitive] = useState(true);
  const [renameUseRegex, setRenameUseRegex] = useState(false);
  const [renameUpdateGlossary, setRenameUpdateGlossary] = useState(true);
  const [renameFeedback, setRenameFeedback] = useState<string | null>(null);
  const [lastRenameUndo, setLastRenameUndo] = useState<{
    novelId: string;
    previousTexts: Record<string, string>;
    label: string;
  } | null>(null);
  const [showMergeDupes, setShowMergeDupes] = useState(false);
  const [dupeChoices, setDupeChoices] = useState<Record<string, string>>({});
  const [dupeFeedback, setDupeFeedback] = useState<string | null>(null);

  // Frequency analysis state
  const [freqNovelId, setFreqNovelId] = useState<string>(activeNovelId || '__all__');
  const [freqSourceMode, setFreqSourceMode] = useState<FrequencySourceMode>('smart');
  const [freqGroup, setFreqGroup] = useState<'all' | TermFrequencyGroup>('all');
  const [freqSort, setFreqSort] = useState<FreqSortMode>('count_desc');
  const [freqOnlyMissing, setFreqOnlyMissing] = useState(false);
  const [freqSearch, setFreqSearch] = useState('');

  // AI term suggestion state
  const [aiSuggestions, setAiSuggestions] = useState<Record<string, AISuggestedTerm>>({});
  const [aiSuggestLoadingKey, setAiSuggestLoadingKey] = useState<string | null>(null);
  const [aiSuggestError, setAiSuggestError] = useState<string | null>(null);
  const [aiSuggestNotice, setAiSuggestNotice] = useState<string | null>(null);

  const addFormRef = useRef<HTMLFormElement>(null);
  const hanziInputRef = useRef<HTMLInputElement>(null);
  const vietInputRef = useRef<HTMLInputElement>(null);
  const hanVietChartRef = useRef<HTMLDivElement>(null);
  const freqSectionRef = useRef<HTMLElement>(null);

  const novelTitleById = useMemo(() => new Map(novels.map((n) => [n.id, n.title])), [novels]);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!hanzi.trim() || !vietnamese.trim()) return;
    onAddEntry(hanzi.trim(), vietnamese.trim(), category, entryNovelId || undefined, entryMode);
    setHanzi('');
    setVietnamese('');
  };

  const handleBulkSubmit = () => {
    const lines = bulkText.split(/\r?\n/);
    const parsed: Array<{ hanzi: string; vietnamese: string; novelId?: string }> = [];
    for (const line of lines) {
      const parts = line.split(/[=:]/);
      if (parts.length >= 2) {
        const h = parts[0].trim();
        const v = parts.slice(1).join('=').trim();
        if (h && v) {
          parsed.push({ hanzi: h, vietnamese: v, novelId: bulkNovelId || undefined });
        }
      }
    }
    if (parsed.length > 0) {
      onBulkImport(parsed);
      setBulkText('');
      setShowBulk(false);
    }
  };

  const handleExport = () => {
    const content = filtered.map((g) => `${g.hanzi}=${g.vietnamese}`).join('\n');
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tu-dien-tien-hiep.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  const renamePreview = useMemo(() => {
    if (!showBulkRename || !renameOld || !renameNovelId) {
      return { valid: true, totalHits: 0, affectedChapters: 0, samples: [] as Array<{ chapterId: string; chapterNumber: number; before: string; after: string }>, error: undefined as string | undefined };
    }
    const targetNovel = novels.find((n) => n.id === renameNovelId);
    return previewFindReplaceInNovel(
      targetNovel,
      renameOld,
      renameNew,
      { useRegex: renameUseRegex, caseSensitive: renameCaseSensitive },
      6
    );
  }, [showBulkRename, novels, renameNovelId, renameOld, renameNew, renameUseRegex, renameCaseSensitive]);

  const handleApplyBulkRename = () => {
    if (!renameNovelId || !renameOld || !renamePreview.valid) return;
    if (!renameUseRegex && renameOld === renameNew) {
      setRenameFeedback('Tên cũ và tên mới đang giống nhau.');
      return;
    }
    const targetNovel = novels.find((n) => n.id === renameNovelId);
    if (!targetNovel) return;

    if (onBatchUpdateChapters) {
      const res = applyFindReplaceInNovel(targetNovel, renameOld, renameNew, {
        useRegex: renameUseRegex,
        caseSensitive: renameCaseSensitive,
      });
      if (res.replacedCount === 0) {
        setRenameFeedback(`Không tìm thấy "${renameOld}" trong các chương đã dịch của truyện này.`);
        return;
      }
      saveBulkEditSnapshot({
        novelId: targetNovel.id,
        novelTitle: targetNovel.title,
        target: 'translated',
        label: `Đổi hàng loạt: "${renameOld}" → "${renameNew}" (${res.replacedCount} vị trí)`,
        previousTexts: res.previousTexts,
      });
      setLastRenameUndo({
        novelId: targetNovel.id,
        previousTexts: res.previousTexts,
        label: `"${renameOld}" → "${renameNew}"`,
      });
      onBatchUpdateChapters(targetNovel.id, 'translated', res.nextTexts);
      if (renameUpdateGlossary && !renameUseRegex) {
        glossary.forEach((g) => {
          const inScope = !g.novelId || g.novelId === targetNovel.id;
          const matches = renameCaseSensitive
            ? g.vietnamese === renameOld
            : g.vietnamese.toLowerCase() === renameOld.toLowerCase();
          if (inScope && matches) {
            onUpdateEntry(g.id, g.hanzi, renameNew, g.category, g.novelId, g.mode);
          }
        });
      }
      setRenameFeedback(
        `Đã đổi "${renameOld}" → "${renameNew}" tại ${res.replacedCount} vị trí trong ${res.affectedChapters} chương (đã lưu Snapshot để hoàn tác).`
      );
      setRenameOld('');
      setRenameNew('');
      return;
    }

    if (!onBulkRenameInNovel) return;
    const novelToHydrate = novels.find((n) => n.id === renameNovelId);
    if (
      novelToHydrate &&
      !novelToHydrate.chaptersHydrated &&
      novelToHydrate.syncStatus !== 'local_only' &&
      onEnsureFullNovelLoaded
    ) {
      setRenameFeedback('Đang tải đầy đủ nội dung truyện trước khi đổi tên hàng loạt...');
      void onEnsureFullNovelLoaded(renameNovelId).then(() => {
        setRenameFeedback('Đã tải đầy đủ nội dung truyện! Vui lòng bấm áp dụng lại để đổi tên.');
      });
      return;
    }
    const result = onBulkRenameInNovel(renameNovelId, renameOld, renameNew, {
      caseSensitive: renameCaseSensitive,
      updateGlossary: renameUpdateGlossary,
    });
    if (result.replacedCount === 0) {
      setRenameFeedback(`Không tìm thấy "${renameOld}" trong các chương đã dịch của truyện này.`);
      return;
    }
    setRenameFeedback(
      `Đã đổi "${renameOld}" → "${renameNew}" tại ${result.replacedCount} vị trí trong ${result.affectedChapters} chương${
        renameUpdateGlossary ? ' (kèm cập nhật Từ điển nếu khớp).' : '.'
      }`
    );
    setRenameOld('');
    setRenameNew('');
  };

  const handleUndoLastRename = () => {
    if (!lastRenameUndo || !onBatchUpdateChapters) return;
    onBatchUpdateChapters(lastRenameUndo.novelId, 'translated', lastRenameUndo.previousTexts);
    setRenameFeedback(`Đã hoàn tác thao tác đổi tên ${lastRenameUndo.label}.`);
    setLastRenameUndo(null);
  };

  const lastDuplicateGroupsRef = useRef<
    Array<{ key: string; hanzi: string; novelId?: string; items: GlossaryEntry[] }>
  >([]);
  const duplicateGroups = useMemo(() => {
    if (!isActive) return lastDuplicateGroupsRef.current;
    const grouped = new Map<string, GlossaryEntry[]>();
    for (const g of glossary) {
      const h = g.hanzi.trim();
      if (!h) continue;
      const key = `${g.novelId || ''}::${h}`;
      const arr = grouped.get(key) || [];
      arr.push(g);
      grouped.set(key, arr);
    }
    const next = Array.from(grouped.entries())
      .filter(([, items]) => items.length > 1)
      .map(([key, items]) => ({
        key,
        hanzi: items[0].hanzi.trim(),
        novelId: items[0].novelId,
        items,
      }))
      .sort((a, b) => b.items.length - a.items.length || a.hanzi.localeCompare(b.hanzi));
    lastDuplicateGroupsRef.current = next;
    return next;
  }, [glossary, isActive]);

  const handleMergeGroupList = (groups: typeof duplicateGroups) => {
    if (!onMergeDuplicates || groups.length === 0) return;
    const keepEntries: GlossaryEntry[] = [];
    const removeIds: string[] = [];
    for (const grp of groups) {
      const chosenId = dupeChoices[grp.key] || grp.items[0].id;
      const keep = grp.items.find((it) => it.id === chosenId) || grp.items[0];
      keepEntries.push(keep);
      for (const it of grp.items) {
        if (it.id !== keep.id) removeIds.push(it.id);
      }
    }
    if (removeIds.length === 0) return;
    onMergeDuplicates(keepEntries, removeIds);
    setDupeFeedback(
      `Đã gộp ${groups.length} nhóm trùng chữ Hán và loại bỏ ${removeIds.length} mục dư thừa.`
    );
  };

  const scopedGlossary = useMemo(() => {
    return glossary.filter((g) => {
      if (scopeFilter === 'global' && g.novelId) return false;
      if (scopeFilter !== 'all' && scopeFilter !== 'global' && g.novelId !== scopeFilter) {
        return false;
      }
      return true;
    });
  }, [glossary, scopeFilter]);

  const filtered = scopedGlossary.filter((g) => {
    if (categoryFilter !== 'all' && g.category !== categoryFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return g.hanzi.toLowerCase().includes(q) || g.vietnamese.toLowerCase().includes(q);
  });

  const emptyHanVietRef = useRef<ReturnType<typeof analyzeGlossaryHanViet> | null>(null);
  const hanVietAnalysis = useMemo(() => {
    if (!showHanVietChart || !isActive) return emptyHanVietRef.current;
    const targetNovelScope =
      scopeFilter !== 'all' && scopeFilter !== 'global' ? scopeFilter : undefined;
    const res = analyzeGlossaryHanViet(scopedGlossary, novels, {
      novelId: targetNovelScope,
    });
    emptyHanVietRef.current = res;
    return res;
  }, [showHanVietChart, isActive, scopedGlossary, novels, scopeFilter]);

  const glossaryScopeLabel =
    scopeFilter === 'all'
      ? 'Toàn bộ từ điển'
      : scopeFilter === 'global'
      ? 'Từ điển dùng chung'
      : novelTitleById.get(scopeFilter) || 'Truyện đang chọn';

  const effectiveFreqNovelId =
    freqNovelId === '__all__' || novels.some((n) => n.id === freqNovelId)
      ? freqNovelId
      : novels[0]?.id || '__all__';

  const emptyFreqRef = useRef<ReturnType<typeof analyzeNovelTermFrequencies> | null>(null);
  const frequencyReport = useMemo(() => {
    if (!showFreqSection || !isActive) return emptyFreqRef.current;
    const res = analyzeNovelTermFrequencies(novels, glossary, {
      novelId: effectiveFreqNovelId,
      sourceMode: freqSourceMode,
    });
    emptyFreqRef.current = res;
    return res;
  }, [showFreqSection, isActive, novels, glossary, effectiveFreqNovelId, freqSourceMode]);

  const filteredFreqItems = useMemo(() => {
    if (!frequencyReport) return [];
    const q = freqSearch.trim().toLowerCase();
    const list = frequencyReport.items.filter((item) => {
      if (freqGroup !== 'all' && item.group !== freqGroup) return false;
      if (freqOnlyMissing && item.inGlossary) return false;
      if (q) {
        const matchTerm = item.term.toLowerCase().includes(q);
        const matchHanzi = item.hanzi ? item.hanzi.toLowerCase().includes(q) : false;
        const matchSub = item.subLabel.toLowerCase().includes(q);
        if (!matchTerm && !matchHanzi && !matchSub) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (freqSort === 'chapters_desc') {
        return b.chapterCount - a.chapterCount || b.count - a.count;
      }
      if (freqSort === 'missing_first') {
        if (a.inGlossary !== b.inGlossary) return a.inGlossary ? 1 : -1;
        return b.count - a.count;
      }
      if (freqSort === 'alpha_asc') {
        return a.term.localeCompare(b.term, 'vi', { sensitivity: 'base' });
      }
      return b.count - a.count || b.chapterCount - a.chapterCount;
    });
    return sorted;
  }, [frequencyReport, freqGroup, freqOnlyMissing, freqSearch, freqSort]);

  const maxFreqCount = useMemo(
    () => filteredFreqItems.reduce((m, item) => Math.max(m, item.count), 1),
    [filteredFreqItems]
  );

  const targetScopeNovelId =
    effectiveFreqNovelId !== '__all__' ? effectiveFreqNovelId : undefined;

  const handlePromoteToGlossary = (item: TermFrequencyItem) => {
    const suggestedCat = suggestGlossaryCategory(item);
    if (item.hanzi && item.vietnamese) {
      onAddEntry(item.hanzi, item.vietnamese, suggestedCat, targetScopeNovelId);
      return;
    }
    setHanzi(item.hanzi || '');
    setVietnamese(item.vietnamese || '');
    setCategory(suggestedCat);
    setEntryNovelId(targetScopeNovelId || '');
    addFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => {
      if (!item.hanzi) hanziInputRef.current?.focus();
      else vietInputRef.current?.focus();
    }, 220);
  };

  const handleAISuggestTerms = async (
    targetItems: TermFrequencyItem[],
    loadingKey: string
  ) => {
    if (targetItems.length === 0) return;
    setAiSuggestLoadingKey(loadingKey);
    setAiSuggestError(null);
    setAiSuggestNotice(null);
    try {
      const novelTitle = targetScopeNovelId
        ? novelTitleById.get(targetScopeNovelId)
        : undefined;
      const { systemInstruction, prompt } = buildGlossarySuggestionPrompt(
        targetItems.map((it) => ({
          term: it.term,
          hanzi: it.hanzi,
          groupLabel: it.subLabel || it.group,
        })),
        novelTitle
      );
      const res = await runAICompletion(prompt, systemInstruction, aiConfig, onKeyAttempts);
      const parsed = parseAISuggestionJson(res.text);
      if (parsed.length === 0) {
        throw new Error('AI không trả về gợi ý hợp lệ.');
      }

      const nextMap: Record<string, AISuggestedTerm> = { ...aiSuggestions };
      let matched = 0;
      targetItems.forEach((item) => {
        const hit =
          parsed.find(
            (s) =>
              s.term.toLowerCase() === item.term.toLowerCase() ||
              (item.hanzi && s.hanzi === item.hanzi)
          ) || (targetItems.length === 1 ? parsed[0] : undefined);
        if (hit) {
          nextMap[item.id] = hit;
          matched += 1;
        }
      });
      setAiSuggestions(nextMap);
      setAiSuggestNotice(
        `Đã nhận ${matched} gợi ý từ điển bằng ${res.provider.toUpperCase()} (${res.model}). Kiểm tra nhanh bên dưới và bấm Lưu.`
      );
    } catch (err) {
      setAiSuggestError(
        err instanceof Error ? err.message : 'Lỗi khi gọi AI gợi ý từ điển.'
      );
    } finally {
      setAiSuggestLoadingKey(null);
    }
  };

  const handleSaveSuggestion = (itemId: string, suggestion: AISuggestedTerm) => {
    onAddEntry(suggestion.hanzi, suggestion.vietnamese, suggestion.category, targetScopeNovelId);
    setAiSuggestions((prev) => {
      const next = { ...prev };
      delete next[itemId];
      return next;
    });
  };

  const handleSaveAllSuggestions = () => {
    const entries = Object.values(aiSuggestions);
    if (entries.length === 0) return;
    onBulkImport(
      entries.map((s) => ({
        hanzi: s.hanzi,
        vietnamese: s.vietnamese,
        category: s.category,
        novelId: targetScopeNovelId,
      }))
    );
    setAiSuggestions({});
    setAiSuggestNotice(
      `Đã lưu ${entries.length} thuật ngữ gợi ý vào ${
        targetScopeNovelId ? `từ điển riêng của truyện` : `từ điển dùng chung`
      }.`
    );
  };

  const getGroupBadgeStyle = (group: TermFrequencyGroup) => {
    if (group === 'canh_gioi') {
      return {
        label: 'Cảnh giới',
        cls: 'text-[#9A3412] dark:text-[#E07A5F]',
      };
    }
    if (group === 'nhan_vat') {
      return {
        label: 'Nhân vật',
        cls: 'text-[#2C5E4F] dark:text-[#6EE7B7]',
      };
    }
    return {
      label: 'Danh từ',
      cls: 'text-[#57524C] dark:text-[#C5BFB6]',
    };
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-6 sm:py-8 space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--line)]">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[var(--muted)]">
            <span className="font-semibold uppercase tracking-[0.06em] text-[var(--accent-text)]">
              Thư Mục Thuật Ngữ
            </span>
            <span aria-hidden="true">·</span>
            <span>Cảnh Giới · Tông Môn · Công Pháp</span>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => {
                setShowHanVietChart(true);
                window.setTimeout(
                  () => hanVietChartRef.current?.scrollIntoView({ behavior: 'smooth' }),
                  40
                );
              }}
              className="text-[var(--bad)] font-semibold hover:underline cursor-pointer tabular-nums"
            >
              {hanVietAnalysis
                ? `Biểu đồ Hán-Việt (${hanVietAnalysis.uniqueSyllables} âm tiết) ↓`
                : 'Biểu đồ Hán-Việt ↓'}
            </button>
            <span aria-hidden="true">·</span>
            <button
              type="button"
              onClick={() => {
                setShowFreqSection(true);
                window.setTimeout(
                  () => freqSectionRef.current?.scrollIntoView({ behavior: 'smooth' }),
                  40
                );
              }}
              className="text-[var(--accent-text)] font-semibold hover:underline cursor-pointer tabular-nums"
            >
              {frequencyReport
                ? `Thống kê tần suất (${frequencyReport.summary.totalUniqueTerms} mục) ↓`
                : 'Thống kê tần suất ↓'}
            </button>
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--ink)]">
            Từ Điển Thuật Ngữ &amp; Tên Riêng
          </h1>
          <p className="text-sm text-[var(--muted)]">
            Được đồng bộ trực tiếp vào prompt dịch AI, công cụ rà soát Hán tự sót và bảng thống kê tần suất thực thể trong tiểu thuyết.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onMergeDuplicates && (
            <button
              type="button"
              onClick={() => {
                setShowMergeDupes((v) => !v);
                setDupeFeedback(null);
              }}
              className={`inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border cursor-pointer transition-colors tabular-nums ${
                duplicateGroups.length > 0
                  ? 'border-[#9A3412]/45 bg-[#FFF7ED] dark:bg-[#2A1B14] text-[#9A3412] dark:text-[#FDBA74] hover:bg-[#FFEDD5] dark:hover:bg-[#362219]'
                  : 'border-[var(--line-2)] bg-[var(--card)] text-[var(--muted)] hover:bg-[var(--card-2)]'
              }`}
            >
              <GitMerge className="w-3.5 h-3.5" />
              <span>Gộp trùng ({duplicateGroups.length})</span>
            </button>
          )}
          {onBulkRenameInNovel && novels.length > 0 && (
            <button
              onClick={() => {
                setShowBulkRename((v) => !v);
                setRenameFeedback(null);
                if (!renameNovelId && novels[0]?.id) {
                  setRenameNovelId(activeNovelId || novels[0].id);
                }
              }}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border border-[var(--accent)]/45 bg-[var(--card)] text-[var(--accent-text)] hover:bg-[var(--accent-soft)] cursor-pointer transition-colors"
            >
              <Replace className="w-3.5 h-3.5" />
              <span>Đổi tên hàng loạt</span>
            </button>
          )}
          <button
            onClick={() => setShowBulk((v) => !v)}
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Nhập hàng loạt (Name.txt)</span>
          </button>
          <button
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Xuất .txt</span>
          </button>
        </div>
      </div>

      {showMergeDupes && onMergeDuplicates && (
        <div className="tendly-card p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink)]">
                Tự phát hiện &amp; gộp mục từ điển trùng chữ Hán
              </h2>
              <p className="text-xs text-[var(--muted)]">
                Phát hiện các mục có cùng chữ Hán trong cùng phạm vi (Dùng chung hoặc cùng một bộ truyện). Chọn bản dịch muốn giữ lại rồi gộp.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {duplicateGroups.length > 0 && (
                <button
                  type="button"
                  onClick={() => handleMergeGroupList(duplicateGroups)}
                  className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:bg-[var(--accent-hi)] cursor-pointer"
                >
                  <GitMerge className="w-3.5 h-3.5" />
                  <span>Gộp tất cả ({duplicateGroups.length} nhóm)</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowMergeDupes(false)}
                className="p-1.5 rounded-full hover:bg-[var(--card-2)] text-[var(--muted)] cursor-pointer"
                aria-label="Đóng bảng gộp trùng"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {dupeFeedback && (
            <div className="px-3.5 py-2 rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs flex items-center gap-2">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{dupeFeedback}</span>
            </div>
          )}

          {duplicateGroups.length === 0 ? (
            <div className="px-3.5 py-3 rounded-lg border border-[var(--line)] bg-[var(--card-2)] text-xs text-[var(--muted)] flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-[var(--accent-text)] shrink-0" />
              <span>Từ điển sạch sẽ — không phát hiện chữ Hán bị trùng lặp trong cùng phạm vi.</span>
            </div>
          ) : (
            <div className="max-h-[300px] overflow-y-auto space-y-2.5 pr-1">
              {duplicateGroups.map((grp) => {
                const chosenId = dupeChoices[grp.key] || grp.items[0].id;
                const scopeLabel = grp.novelId
                  ? `Riêng: ${novelTitleById.get(grp.novelId) || 'Truyện'}`
                  : 'Dùng chung';
                return (
                  <div
                    key={grp.key}
                    className="p-3 rounded-lg border border-[var(--line)] bg-[var(--card-2)] space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-[#9A3412] dark:text-[#E07A5F]">
                          {grp.hanzi}
                        </span>
                        <span className="text-[var(--muted)]">·</span>
                        <span className="text-[var(--muted)]">{scopeLabel}</span>
                        <span className="text-[var(--muted)]">·</span>
                        <span className="text-[var(--muted)] tabular-nums">
                          {grp.items.length} bản ghi
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleMergeGroupList([grp])}
                        className="px-2.5 py-1 text-[11px] font-semibold rounded-md border border-[var(--accent)]/45 text-[var(--accent-text)] hover:bg-[var(--accent-soft)] cursor-pointer"
                      >
                        Gộp nhóm này
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {grp.items.map((item) => {
                        const checked = item.id === chosenId;
                        return (
                          <label
                            key={item.id}
                            className={`inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--ink)] font-medium'
                                : 'border-[var(--line)] bg-[var(--card)] text-[var(--muted)] hover:text-[var(--ink)]'
                            }`}
                          >
                            <input
                              type="radio"
                              name={`dupe-${grp.key}`}
                              checked={checked}
                              onChange={() =>
                                setDupeChoices((prev) => ({ ...prev, [grp.key]: item.id }))
                              }
                              className="accent-[#2C5E4F]"
                            />
                            <span>{item.vietnamese}</span>
                            <span className="text-[10px] opacity-75">({item.category})</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showBulkRename && onBulkRenameInNovel && (
        <div className="tendly-card p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[var(--ink)]">
                Đổi tên nhân vật / thuật ngữ hàng loạt trên toàn bộ truyện
              </h2>
              <p className="text-xs text-[var(--muted)]">
                Thay thế đồng bộ trên mọi chương đã dịch và tùy chọn cập nhật luôn Từ điển để giữ nhất quán các chương sau.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowBulkRename(false)}
              className="p-1.5 rounded-full hover:bg-[var(--card-2)] text-[var(--muted)] cursor-pointer"
              aria-label="Đóng đổi tên hàng loạt"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <select
              aria-label="Chọn bộ truyện cần đổi tên"
              value={renameNovelId}
              onChange={(e) => {
                setRenameNovelId(e.target.value);
                setRenameFeedback(null);
              }}
              className="md:col-span-4 px-3 py-2 text-xs rounded-lg border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--ink)]"
            >
              {novels.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title} ({n.chapters.length} ch.)
                </option>
              ))}
            </select>
            <input
              type="text"
              value={renameOld}
              onChange={(e) => {
                setRenameOld(e.target.value);
                setRenameFeedback(null);
              }}
              placeholder="Tên / thuật ngữ cũ (vd: Lâm Phàm)"
              className="md:col-span-4 px-3 py-2 text-xs rounded-lg border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--ink)]"
            />
            <input
              type="text"
              value={renameNew}
              onChange={(e) => {
                setRenameNew(e.target.value);
                setRenameFeedback(null);
              }}
              placeholder="Tên / thuật ngữ mới (vd: Lâm Trần)"
              className="md:col-span-4 px-3 py-2 text-xs rounded-lg border border-[var(--line-2)] bg-[var(--card-2)] text-[var(--ink)]"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-[var(--muted)]">
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={renameUseRegex}
                  onChange={(e) => setRenameUseRegex(e.target.checked)}
                  className="rounded accent-[#2C5E4F]"
                />
                <span>Chế độ Regex (hỗ trợ $1, $2)</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={renameCaseSensitive}
                  onChange={(e) => setRenameCaseSensitive(e.target.checked)}
                  className="rounded accent-[#2C5E4F]"
                />
                <span>Phân biệt HOA/thường</span>
              </label>
              {!renameUseRegex && (
                <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={renameUpdateGlossary}
                    onChange={(e) => setRenameUpdateGlossary(e.target.checked)}
                    className="rounded accent-[#2C5E4F]"
                  />
                  <span>Cập nhật cả Từ điển nếu trùng</span>
                </label>
              )}
            </div>

            <button
              type="button"
              disabled={!renameOld || !renamePreview.valid || renamePreview.totalHits === 0}
              onClick={handleApplyBulkRename}
              className="inline-flex items-center gap-1.5 h-9 px-4 rounded-full bg-[var(--accent)] text-[var(--accent-ink)] text-xs font-semibold hover:bg-[var(--accent-hi)] disabled:opacity-45 cursor-pointer"
            >
              <Replace className="w-3.5 h-3.5" />
              <span>
                Đổi tên toàn bộ ({renamePreview.totalHits} vị trí)
              </span>
            </button>
          </div>

          {renameOld && (
            <div className="px-3.5 py-2.5 rounded-lg border border-[var(--line)] bg-[var(--card-2)] text-xs space-y-2">
              {!renamePreview.valid ? (
                <div className="text-[#9A3412] dark:text-[#FCA5A5] font-medium">
                  Lỗi cú pháp Regex: {renamePreview.error}
                </div>
              ) : (
                <>
                  <div className="text-[var(--ink)] font-medium tabular-nums">
                    {renamePreview.totalHits > 0
                      ? `Xem trước: tìm thấy ${renamePreview.totalHits} vị trí trong ${renamePreview.affectedChapters} chương đã dịch.`
                      : `Không tìm thấy "${renameOld}" trong bản dịch hiện tại của truyện này.`}
                  </div>
                  {renamePreview.samples.length > 0 && (
                    <div className="space-y-1 max-h-36 overflow-y-auto pr-1">
                      {renamePreview.samples.map((s, idx) => (
                        <div key={`${s.chapterId}-${idx}`} className="text-[11px] leading-snug text-[var(--muted)] border-t border-[var(--line)]/60 pt-1">
                          <span className="font-semibold text-[var(--ink)] mr-1.5">Ch.{s.chapterNumber}:</span>
                          <span className="line-through opacity-75 mr-1.5">{s.before}</span>
                          <span className="text-[var(--accent-text)] font-medium">→ {s.after}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {renameFeedback && (
            <div className="px-3.5 py-2 rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)] text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{renameFeedback}</span>
              </div>
              {lastRenameUndo && onBatchUpdateChapters && (
                <button
                  type="button"
                  onClick={handleUndoLastRename}
                  className="px-2.5 py-1 rounded-md border border-[var(--accent)]/40 bg-[var(--card)] text-[11px] font-semibold text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
                >
                  Hoàn tác
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {showBulk && (
        <div className="tendly-card p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#57524C] dark:text-[#A8A29B]">
              Dán danh sách theo định dạng VietPhrase / Names (`Hán tự=Tiếng Việt`, mỗi dòng một cặp):
            </p>
            <select
              aria-label="Phạm vi nhập hàng loạt"
              value={bulkNovelId}
              onChange={(e) => setBulkNovelId(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
            >
              <option value="">Phạm vi: Dùng chung mọi truyện</option>
              {novels.map((n) => (
                <option key={n.id} value={n.id}>
                  Riêng truyện: {n.title}
                </option>
              ))}
            </select>
          </div>
          <textarea
            rows={5}
            value={bulkText}
            onChange={(e) => setBulkText(e.target.value)}
            placeholder={`韩立=Hàn Lập\n虚天殿=Hư Thiên Điện\n化神期=Hóa Thần Kỳ`}
            className="w-full px-3 py-2 text-xs font-mono-code rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowBulk(false)}
              className="px-3 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="button"
              onClick={handleBulkSubmit}
              className="px-4 py-1.5 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] cursor-pointer"
            >
              Nhập vào từ điển
            </button>
          </div>
        </div>
      )}

      {/* Add new entry form */}
      <form
        ref={addFormRef}
        onSubmit={handleAdd}
        className="grid grid-cols-1 sm:grid-cols-12 gap-3 p-4 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/70 dark:bg-[#141715]"
      >
        <input
          ref={hanziInputRef}
          type="text"
          value={hanzi}
          onChange={(e) => setHanzi(e.target.value)}
          placeholder="Chữ Hán (vd: 化神)"
          className="sm:col-span-3 px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
        />
        <input
          ref={vietInputRef}
          type="text"
          value={vietnamese}
          onChange={(e) => setVietnamese(e.target.value)}
          placeholder="Nghĩa tiếng Việt (vd: Hóa Thần)"
          className="sm:col-span-3 px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
        />
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as GlossaryEntry['category'])}
          className="sm:col-span-2 px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
        >
          {CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select
          aria-label="Phạm vi áp dụng thuật ngữ"
          value={entryNovelId}
          onChange={(e) => setEntryNovelId(e.target.value)}
          className="sm:col-span-2 px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
        >
          <option value="">Dùng chung</option>
          {novels.map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </select>
        <select
          aria-label="Chế độ áp dụng khi dịch"
          value={entryMode}
          onChange={(e) => setEntryMode(e.target.value as GlossaryMatchMode)}
          title="Chính xác: chỉ gửi khi Raw có chữ Hán · Ngữ cảnh: gợi ý mềm · Ghim: luôn gửi vào prompt"
          className="sm:col-span-1 px-2 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
        >
          <option value="exact">Chính xác</option>
          <option value="contextual">Ngữ cảnh</option>
          <option value="pinned">Ghim</option>
        </select>
        <button
          type="submit"
          className="sm:col-span-1 inline-flex items-center justify-center gap-1 px-3 py-2 text-sm font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] whitespace-nowrap cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Thêm</span>
        </button>
      </form>

      {/* Glossary Table */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-[#6B655E] dark:text-[#9D978E] tabular-nums">
            Hiển thị {Math.min(visibleGlossaryLimit, filtered.length)}/{filtered.length} thuật ngữ (tổng {glossary.length}) · Từ điển riêng sẽ tự động ưu tiên ghi đè từ điển chung khi dịch truyện tương ứng
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Lọc theo phân loại từ điển"
              value={categoryFilter}
              onChange={(e) =>
                setCategoryFilter(e.target.value as 'all' | GlossaryEntry['category'])
              }
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF]"
            >
              <option value="all">Tất cả phân loại</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              aria-label="Lọc theo phạm vi truyện"
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF]"
            >
              <option value="all">Tất cả phạm vi</option>
              <option value="global">Dùng chung mọi truyện</option>
              {novels.map((n) => (
                <option key={n.id} value={n.id}>
                  Riêng: {n.title}
                </option>
              ))}
            </select>
            <div className="relative">
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tìm chữ Hán hoặc nghĩa Việt..."
                className="w-60 px-3 pr-7 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Xóa tìm kiếm từ điển"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#E5DFD3] dark:border-[#242826] overflow-hidden max-h-[420px] overflow-y-auto overscroll-contain [contain:layout_paint_style]">
          <table className="w-full text-left border-collapse">
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE] dark:bg-[#161A18] text-xs font-medium text-[#6B655E] dark:text-[#9D978E]">
                <th className="py-2.5 px-4">Hán Tự</th>
                <th className="py-2.5 px-4">Nghĩa Tiếng Việt</th>
                <th className="py-2.5 px-4">Phân Loại</th>
                <th className="py-2.5 px-4">Phạm Vi</th>
                <th className="py-2.5 px-4">Chế Độ</th>
                <th className="py-2.5 px-4 text-right">Thao Tác</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DFD3] dark:divide-[#242826] text-sm">
              {filtered.slice(0, visibleGlossaryLimit).map((entry) => (
                <tr key={entry.id} className="hover:bg-[#F7F4EE]/50 dark:hover:bg-[#151917] [content-visibility:auto] [contain-intrinsic-size:auto_44px]">
                  <td className="py-2 px-4 font-medium text-[#9A3412] dark:text-[#E07A5F]">
                    <input
                      type="text"
                      value={entry.hanzi}
                      onChange={(e) =>
                        onUpdateEntry(
                          entry.id,
                          e.target.value,
                          entry.vietnamese,
                          entry.category,
                          entry.novelId,
                          entry.mode
                        )
                      }
                      className="w-full bg-transparent focus:outline-none"
                    />
                  </td>
                  <td className="py-2 px-4 text-[#1C1917] dark:text-[#EAE6DF]">
                    <input
                      type="text"
                      value={entry.vietnamese}
                      onChange={(e) =>
                        onUpdateEntry(
                          entry.id,
                          entry.hanzi,
                          e.target.value,
                          entry.category,
                          entry.novelId,
                          entry.mode
                        )
                      }
                      className="w-full bg-transparent focus:outline-none"
                    />
                  </td>
                  <td className="py-2 px-4 text-xs text-[#6B655E] dark:text-[#9D978E]">
                    <select
                      value={entry.category}
                      onChange={(e) =>
                        onUpdateEntry(
                          entry.id,
                          entry.hanzi,
                          entry.vietnamese,
                          e.target.value as GlossaryEntry['category'],
                          entry.novelId,
                          entry.mode
                        )
                      }
                      className="bg-transparent focus:outline-none"
                    >
                      {CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 px-4 text-xs text-[#6B655E] dark:text-[#9D978E]">
                    <select
                      aria-label={`Phạm vi của ${entry.hanzi}`}
                      value={entry.novelId || ''}
                      onChange={(e) =>
                        onUpdateEntry(
                          entry.id,
                          entry.hanzi,
                          entry.vietnamese,
                          entry.category,
                          e.target.value || undefined,
                          entry.mode
                        )
                      }
                      className="max-w-[165px] bg-transparent focus:outline-none truncate"
                    >
                      <option value="">Dùng chung</option>
                      {novels.map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2 px-4 text-xs text-[#6B655E] dark:text-[#9D978E]">
                    <select
                      aria-label={`Chế độ dịch của ${entry.hanzi}`}
                      value={entry.mode || 'exact'}
                      onChange={(e) =>
                        onUpdateEntry(
                          entry.id,
                          entry.hanzi,
                          entry.vietnamese,
                          entry.category,
                          entry.novelId,
                          e.target.value as GlossaryMatchMode
                        )
                      }
                      className="bg-transparent focus:outline-none"
                    >
                      <option value="exact">Chính xác</option>
                      <option value="contextual">Ngữ cảnh</option>
                      <option value="pinned">Ghim</option>
                    </select>
                  </td>
                  <td className="py-2 px-4 text-right">
                    <button
                      type="button"
                      onClick={() => onDeleteEntry(entry.id)}
                      aria-label="Xóa thuật ngữ"
                      className="p-1 text-[#78716C] hover:text-[#9A3412] dark:hover:text-[#E07A5F] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length > visibleGlossaryLimit && (
            <div className="px-4 py-3 text-center border-t border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#141715]/60">
              <button
                type="button"
                onClick={() => setVisibleGlossaryLimit((prev) => prev + 100)}
                className="px-4 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#161A18] text-[#2C5E4F] dark:text-[#6EE7B7] hover:bg-[#F1EDE4] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                Hiển thị thêm ({filtered.length - visibleGlossaryLimit} thuật ngữ còn lại)
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Sino-Vietnamese Dictionary Vocabulary & Syllable Frequency Charts (lazy on demand) */}
      <div ref={hanVietChartRef} className="pt-2">
        {showHanVietChart && hanVietAnalysis ? (
          <GlossaryHanVietChart
            analysis={hanVietAnalysis}
            activeSearch={search}
            activeCategory={categoryFilter}
            scopeLabel={glossaryScopeLabel}
            onSelectSearchTerm={(term) => setSearch(term)}
            onSelectCategory={(cat) => setCategoryFilter(cat)}
            onFocusAddForm={() => {
              addFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
              window.setTimeout(() => hanziInputRef.current?.focus(), 200);
            }}
          />
        ) : (
          <div className="rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/50 dark:bg-[#141715]/60 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                Biểu đồ Từ Vựng &amp; Âm Tiết Hán-Việt
              </h3>
              <p className="text-xs text-[#6B655E] dark:text-[#9D978E]">
                Chạy phân tích theo yêu cầu để giữ tốc độ mở tab Từ điển tức thì.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowHanVietChart(true)}
              className="px-4 py-2 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer whitespace-nowrap"
            >
              Mở biểu đồ Hán-Việt
            </button>
          </div>
        )}
      </div>

      {/* Novel Entity & Term Frequency Table (lazy on demand) */}
      <section
        ref={freqSectionRef}
        className="pt-6 border-t border-[#E3DDD1] dark:border-[#232725] space-y-5"
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Phân Tích Văn Bản Tiểu Thuyết</span>
            </div>
            <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              Bảng Thống Kê Tần Suất Nhân Vật, Cảnh Giới &amp; Danh Từ
            </h2>
            <p className="text-xs text-[#666058] dark:text-[#9D978E]">
              Quét trực tiếp nội dung các chương để thống kê nhân vật, cảnh giới tu luyện, tông môn, công pháp và các thuật ngữ xuất hiện thường xuyên.
            </p>
          </div>

          {!showFreqSection && (
            <button
              type="button"
              onClick={() => setShowFreqSection(true)}
              className="px-4 py-2 text-xs font-semibold rounded-full bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer whitespace-nowrap"
            >
              Quét &amp; Thống kê tần suất
            </button>
          )}
        </div>

        {showFreqSection && frequencyReport && (
          <>
          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <select
              aria-label="Chọn phạm vi truyện thống kê"
              value={effectiveFreqNovelId}
              onChange={(e) => setFreqNovelId(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF]"
            >
              <option value="__all__">Tất cả truyện ({novels.length} bộ)</option>
              {novels.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title} ({n.chapters.length} chương)
                </option>
              ))}
            </select>

            <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E] text-xs">
              {(
                [
                  { id: 'smart', label: 'Tổng hợp' },
                  { id: 'translated', label: 'Bản dịch Việt' },
                  { id: 'raw', label: 'Bản gốc Raw' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setFreqSourceMode(m.id)}
                  className={`px-2.5 py-1 rounded transition-colors cursor-pointer ${
                    freqSourceMode === m.id
                      ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                      : 'text-[#666058] dark:text-[#9D978E]'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

        {/* Unboxed Editorial Stats Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="p-3.5 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/60 dark:bg-[#141715]">
            <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Phạm vi đã quét</div>
            <div className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums mt-0.5">
              {frequencyReport.summary.totalChapters} chương
            </div>
            <div className="text-[11px] text-[#78716C] dark:text-[#8C867E] tabular-nums">
              {frequencyReport.summary.translatedChapters} đã dịch · {frequencyReport.summary.rawChapters} có Raw
            </div>
          </div>

          <div className="p-3.5 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/60 dark:bg-[#141715]">
            <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Nhân vật &amp; Xưng danh</div>
            <div className="font-display text-2xl font-semibold text-[#2C5E4F] dark:text-[#6EE7B7] tabular-nums mt-0.5">
              {frequencyReport.summary.nhanVatCount}
            </div>
            <div className="text-[11px] text-[#78716C] dark:text-[#8C867E]">
              Tên riêng, trưởng lão, sư huynh...
            </div>
          </div>

          <div className="p-3.5 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/60 dark:bg-[#141715]">
            <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Cảnh giới tu luyện</div>
            <div className="font-display text-2xl font-semibold text-[#9A3412] dark:text-[#E07A5F] tabular-nums mt-0.5">
              {frequencyReport.summary.canhGioiCount}
            </div>
            <div className="text-[11px] text-[#78716C] dark:text-[#8C867E]">
              Luyện Khí, Trúc Cơ, Kim Đan...
            </div>
          </div>

          <div className="p-3.5 rounded-md border border-[#E3DDD1] dark:border-[#232725] bg-[#F5F1E8]/60 dark:bg-[#141715]">
            <div className="text-[11px] text-[#666058] dark:text-[#9D978E]">Danh từ &amp; Thuật ngữ</div>
            <div className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums mt-0.5">
              {frequencyReport.summary.danhTuCount}
            </div>
            <div className="text-[11px] text-[#78716C] dark:text-[#8C867E] tabular-nums">
              {frequencyReport.summary.notInGlossaryCount} mục chưa lưu Từ điển
            </div>
          </div>
        </div>

        {/* Recharts Visualizations for Characters & Realms */}
        <FrequencyCharts
          items={frequencyReport.items}
          chapterTimeline={frequencyReport.chapterTimeline}
          summary={frequencyReport.summary}
          selectedTerm={freqSearch}
          onSelectTerm={(term) => {
            setFreqSearch(term);
            if (term) setFreqGroup('all');
          }}
          onResetFilters={() => {
            setFreqNovelId('__all__');
            setFreqSourceMode('smart');
            setFreqGroup('all');
            setFreqOnlyMissing(false);
            setFreqSearch('');
          }}
        />

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1C201E] text-xs">
            {(
              [
                { id: 'all', label: `Tất cả (${frequencyReport.summary.totalUniqueTerms})` },
                { id: 'nhan_vat', label: `Nhân vật (${frequencyReport.summary.nhanVatCount})` },
                { id: 'canh_gioi', label: `Cảnh giới (${frequencyReport.summary.canhGioiCount})` },
                { id: 'danh_tu', label: `Danh từ (${frequencyReport.summary.danhTuCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFreqGroup(tab.id)}
                className={`px-3 py-1.5 rounded transition-colors cursor-pointer tabular-nums ${
                  freqGroup === tab.id
                    ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF] font-medium'
                    : 'text-[#666058] dark:text-[#9D978E]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={
                aiSuggestLoadingKey !== null ||
                filteredFreqItems.filter((it) => !it.inGlossary).length === 0
              }
              onClick={() => {
                const topMissing = filteredFreqItems
                  .filter((it) => !it.inGlossary)
                  .slice(0, 10);
                void handleAISuggestTerms(topMissing, '__batch__');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#2C5E4F]/40 dark:border-[#5B9A84]/40 bg-[#2C5E4F]/8 text-[#2C5E4F] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/15 disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {aiSuggestLoadingKey === '__batch__' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>AI gợi ý (tối đa 10 từ)</span>
            </button>

            <label className="inline-flex items-center gap-1.5 text-xs text-[#57524C] dark:text-[#A8A29B] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={freqOnlyMissing}
                onChange={(e) => setFreqOnlyMissing(e.target.checked)}
                className="rounded accent-[#2C5E4F]"
              />
              <span>Chỉ hiện mục chưa có trong Từ điển</span>
            </label>

            <select
              aria-label="Sắp xếp bảng tần suất"
              value={freqSort}
              onChange={(e) => setFreqSort(e.target.value as FreqSortMode)}
              className="px-2.5 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF]"
            >
              <option value="count_desc">Sắp xếp: Tần suất giảm dần</option>
              <option value="chapters_desc">Xuất hiện ở nhiều chương nhất</option>
              <option value="missing_first">Chưa lưu Từ điển lên đầu</option>
              <option value="alpha_asc">Tên từ A → Z</option>
            </select>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#78716C] dark:text-[#8C867E] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={freqSearch}
                onChange={(e) => setFreqSearch(e.target.value)}
                placeholder="Lọc tên, cảnh giới, Hán tự..."
                className="w-52 pl-8 pr-7 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#1C1917] dark:text-[#EAE6DF]"
              />
              {freqSearch && (
                <button
                  type="button"
                  onClick={() => setFreqSearch('')}
                  aria-label="Xóa lọc thống kê"
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-[#78716C] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        {(aiSuggestNotice || aiSuggestError || Object.keys(aiSuggestions).length > 0) && (
          <div className="space-y-2">
            {aiSuggestNotice && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 rounded-lg border border-[#2C5E4F]/35 bg-[#2C5E4F]/8 text-xs text-[#2C5E4F] dark:text-[#6EE7B7]">
                <span>{aiSuggestNotice}</span>
                {Object.keys(aiSuggestions).length > 0 && (
                  <button
                    type="button"
                    onClick={handleSaveAllSuggestions}
                    className="px-3 py-1 rounded bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#5B9A84] dark:text-[#0D0F0E] font-medium whitespace-nowrap cursor-pointer"
                  >
                    Lưu tất cả ({Object.keys(aiSuggestions).length} gợi ý)
                  </button>
                )}
              </div>
            )}
            {aiSuggestError && (
              <div className="flex items-center gap-2 px-4 py-2.5 rounded-lg border border-[#9A3412]/35 bg-[#9A3412]/8 text-xs text-[#9A3412] dark:text-[#FCA5A5]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{aiSuggestError}</span>
              </div>
            )}
          </div>
        )}

        {/* Frequency Table */}
        <div className="rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#111412] overflow-hidden max-h-[520px] overflow-y-auto">
          {filteredFreqItems.length === 0 ? (
            <div className="py-12 px-6 text-center text-xs text-[#6B655E] dark:text-[#9D978E]">
              Chưa có dữ liệu tần suất khớp với bộ lọc hiện tại. Hãy chọn truyện khác hoặc đổi chế độ quét (Tổng hợp / Bản dịch Việt / Bản gốc Raw).
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="border-b border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE] dark:bg-[#161A18] font-medium text-[#6B655E] dark:text-[#9D978E]">
                  <th className="py-2.5 px-4 w-12">#</th>
                  <th className="py-2.5 px-4">Danh Từ / Nhân Vật / Cảnh Giới</th>
                  <th className="py-2.5 px-4">Nhóm &amp; Phân Loại</th>
                  <th className="py-2.5 px-4 w-52">Tần Suất Xuất Hiện</th>
                  <th className="py-2.5 px-4 text-right">Phủ Chương</th>
                  <th className="py-2.5 px-4 text-right">Từ Điển</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5DFD3] dark:divide-[#242826]">
                {filteredFreqItems.map((item, idx) => {
                  const grp = getGroupBadgeStyle(item.group);
                  const barPct = Math.max(6, Math.round((item.count / maxFreqCount) * 100));
                  const suggestion = aiSuggestions[item.id];
                  return (
                    <tr
                      key={item.id}
                      className="hover:bg-[#F7F4EE]/60 dark:hover:bg-[#151917]"
                    >
                      <td className="py-2.5 px-4 font-mono-code text-[#6B655E] dark:text-[#8C867E] tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-sm font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                            {item.term}
                          </span>
                          {item.hanzi && item.hanzi !== item.term && (
                            <span className="text-xs font-medium text-[#9A3412] dark:text-[#E07A5F]">
                              {item.hanzi}
                            </span>
                          )}
                        </div>
                        {suggestion && (
                          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-[#2C5E4F] dark:text-[#6EE7B7]">
                            <span>
                              AI gợi ý: <strong>{suggestion.hanzi}</strong> = {suggestion.vietnamese} ({suggestion.category})
                            </span>
                            <button
                              type="button"
                              onClick={() => handleSaveSuggestion(item.id, suggestion)}
                              className="px-2 py-0.5 rounded bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#5B9A84] dark:text-[#0D0F0E] font-medium cursor-pointer"
                            >
                              Lưu gợi ý
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className={`font-medium ${grp.cls}`}>{grp.label}</span>
                        {item.subLabel && item.subLabel !== grp.label && (
                          <span className="text-[#6B655E] dark:text-[#8C867E]">
                            {' '}
                            · {item.subLabel}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono-code font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums w-12">
                            {item.count.toLocaleString('vi-VN')} lần
                          </span>
                          <div className="flex-1 h-1.5 rounded-full bg-[#E5DFD3] dark:bg-[#242826] overflow-hidden">
                            <div
                              style={{ width: `${barPct}%` }}
                              className={`h-full rounded-full ${
                                item.group === 'canh_gioi'
                                  ? 'bg-[#9A3412] dark:bg-[#E07A5F]'
                                  : item.group === 'nhan_vat'
                                  ? 'bg-[#2C5E4F] dark:bg-[#5B9A84]'
                                  : 'bg-[#78716C] dark:bg-[#9D978E]'
                              }`}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right text-[#6B655E] dark:text-[#9D978E] tabular-nums whitespace-nowrap">
                        {item.chapterCount}/{item.totalChapters} chương
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        {item.inGlossary ? (
                          <span className="inline-flex items-center gap-1 text-[#2C5E4F] dark:text-[#6EE7B7] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Đã lưu</span>
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={aiSuggestLoadingKey !== null}
                              onClick={() => void handleAISuggestTerms([item], item.id)}
                              title="Dùng AI gợi ý chữ Hán & nghĩa chuẩn"
                              className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:border-[#2C5E4F] hover:text-[#2C5E4F] dark:hover:text-[#6EE7B7] disabled:opacity-45 cursor-pointer"
                            >
                              {aiSuggestLoadingKey === item.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Sparkles className="w-3 h-3" />
                              )}
                              <span>AI gợi ý</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePromoteToGlossary(item)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#2C5E4F]/40 dark:border-[#5B9A84]/40 text-[#2C5E4F] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                              <span>
                                {item.hanzi && item.vietnamese ? 'Lưu ngay' : 'Thêm từ điển'}
                              </span>
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
          </>
        )}
      </section>
    </div>
  );
};

export const GlossaryView = React.memo(
  GlossaryViewInner,
  (prev, next) => !prev.isActive && !next.isActive
);
