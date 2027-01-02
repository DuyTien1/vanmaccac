import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Check,
  CheckCircle2,
  CloudUpload,
  Columns2,
  Copy,
  Eraser,
  Flag,
  History,
  Loader2,
  Search,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import type { AIConfig, Chapter, GlossaryEntry, Novel, RangeAuditIssue } from '../types/xianxia';
import {
  applyGlossaryToText,
  extractHanziBeforeRoundParen,
  hasAnyHanziChar,
  normalizeCjkPunctuation,
  removeSignaturesAtOffsets,
  replaceAllExact,
  replaceMatchAt,
  replaceParagraphAtLine,
  scanChapterRange,
  scanLeftoverHanzi,
  stripParentheticalHanziNotes,
} from '../utils/hanziScanner';
import {
  buildContextualParagraphRepairPrompt,
  type KeyAttemptLog,
  runAICompletion,
} from '../services/aiClient';
import { getEffectiveGlossaryForNovel } from '../utils/novelFrequency';
import {
  deleteSnapshotById,
  formatSnapshotTime,
  listSnapshotsForNovel,
  saveBulkEditSnapshot,
  type BulkEditSnapshot,
} from '../utils/snapshotStore';
import {
  QA_TYPE_LABELS,
  scanChaptersQA,
  type QAReportSummary,
} from '../utils/qaScanner';
import {
  deleteTranslationReport,
  loadTranslationReports,
  REPORT_CATEGORY_LABEL,
  resolveTranslationReport,
  type TranslationReport,
} from '../utils/translationReports';

interface HanziAuditorViewProps {
  novels: Novel[];
  activeNovelId: string;
  activeChapterId: string;
  onSelectChapter: (novelId: string, chapterId: string) => void;
  onUpdateChapterText: (
    novelId: string,
    chapterId: string,
    target: 'translated' | 'raw',
    newText: string
  ) => void;
  onBatchUpdateChapters?: (
    novelId: string,
    target: 'translated' | 'raw',
    updates: Record<string, string>
  ) => void;
  glossary: GlossaryEntry[];
  onAddGlossaryEntry: (hanzi: string, vietnamese: string) => void;
  aiConfig: AIConfig;
  onKeyAttempts: (attempts: KeyAttemptLog[]) => void;
  onSyncNovel?: (novelId: string) => void;
  isActive?: boolean;
  hydratingNovelId?: string | null;
  hydratingNovelProgress?: { loaded: number; total: number } | null;
  onEnsureFullNovelLoaded?: (novelId: string) => Promise<Chapter[]>;
}

interface DirectChapterEditorProps {
  novelId: string;
  chapterId: string;
  target: 'translated' | 'raw';
  value: string;
  onCommit: (novelId: string, chapterId: string, target: 'translated' | 'raw', nextText: string) => void;
}

const DirectChapterEditor = React.memo<DirectChapterEditorProps>(
  ({ novelId, chapterId, target, value, onCommit }) => {
    const [draft, setDraft] = useState(value);
    const [isDirty, setIsDirty] = useState(false);

    const timerRef = useRef<number | null>(null);
    const stateRef = useRef({ novelId, chapterId, target, draft, isDirty, onCommit });
    stateRef.current = { novelId, chapterId, target, draft, isDirty, onCommit };

    const flush = (override?: { novelId: string; chapterId: string; target: 'translated' | 'raw'; draft: string; isDirty: boolean; onCommit: DirectChapterEditorProps['onCommit'] }) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      const s = override || stateRef.current;
      if (!s.isDirty) return;
      stateRef.current.isDirty = false;
      setIsDirty(false);
      s.onCommit(s.novelId, s.chapterId, s.target, s.draft);
    };

    // Sync draft whenever switching chapters/targets or receiving an external clean update
    useEffect(() => {
      const prevMeta = {
        novelId: stateRef.current.novelId,
        chapterId: stateRef.current.chapterId,
        target: stateRef.current.target,
      };
      if (!stateRef.current.isDirty) {
        setDraft(value);
      }
      return () => {
        // Flush unsaved edits into the previous chapter before switching away / unmounting
        if (stateRef.current.isDirty) {
          if (timerRef.current !== null) {
            window.clearTimeout(timerRef.current);
            timerRef.current = null;
          }
          const pendingDraft = stateRef.current.draft;
          stateRef.current.isDirty = false;
          stateRef.current.onCommit(prevMeta.novelId, prevMeta.chapterId, prevMeta.target, pendingDraft);
        }
      };
    }, [novelId, chapterId, target]);

    // When value updates externally (AI repair, replace-all, snapshot restore) while clean, sync draft
    useEffect(() => {
      if (!stateRef.current.isDirty && value !== stateRef.current.draft) {
        setDraft(value);
      }
    }, [value]);

    const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
      const next = e.target.value;
      setDraft(next);
      setIsDirty(true);
      stateRef.current.draft = next;
      stateRef.current.isDirty = true;

      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (!stateRef.current.isDirty) return;
        const s = stateRef.current;
        stateRef.current.isDirty = false;
        setIsDirty(false);
        s.onCommit(s.novelId, s.chapterId, s.target, s.draft);
      }, 900);
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        flush();
      }
    };

    return (
      <div className="flex flex-col h-full gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--line)] text-[11px]">
          <span className="text-[var(--muted)]">
            {isDirty
              ? 'Đang soạn (tự lưu sau khi ngừng gõ ~1 giây · không gây giật lag)'
              : 'Đã lưu cục bộ — chỉnh sửa mượt trực tiếp trên bản nháp'}
          </span>
          <div className="flex items-center gap-2">
            {isDirty && (
              <button
                type="button"
                onClick={() => flush()}
                className="px-2.5 py-1 rounded bg-[var(--accent)] text-[var(--accent-ink)] font-medium hover:opacity-90 cursor-pointer"
              >
                Lưu ngay (Ctrl+S)
              </button>
            )}
          </div>
        </div>
        <textarea
          value={draft}
          onChange={handleChange}
          onBlur={() => flush()}
          onKeyDown={handleKeyDown}
          rows={24}
          spellCheck={false}
          className="w-full flex-1 bg-transparent font-display text-[19px] leading-[1.85] text-[var(--ink)] focus:outline-none resize-y"
        />
      </div>
    );
  }
);

const HanziAuditorViewInner: React.FC<HanziAuditorViewProps> = ({
  novels,
  activeNovelId,
  activeChapterId,
  onSelectChapter,
  onUpdateChapterText,
  onBatchUpdateChapters,
  glossary,
  onAddGlossaryEntry,
  aiConfig,
  onKeyAttempts,
  onSyncNovel,
  isActive = true,
  hydratingNovelId = null,
  hydratingNovelProgress = null,
  onEnsureFullNovelLoaded,
}) => {
  useEffect(() => {
    if (!isActive || !activeNovelId || !onEnsureFullNovelLoaded) return;
    void onEnsureFullNovelLoaded(activeNovelId);
  }, [isActive, activeNovelId, onEnsureFullNovelLoaded]);
  const commitChapterUpdates = (
    novelId: string,
    target: 'translated' | 'raw',
    updates: Record<string, string>,
    options?: { label?: string; skipSnapshot?: boolean }
  ) => {
    const entries = Object.entries(updates);
    if (entries.length === 0) return;

    if (!options?.skipSnapshot) {
      const targetNovel = novels.find((n) => n.id === novelId);
      if (targetNovel) {
        const previousTexts: Record<string, string> = {};
        for (const [chapterId, nextText] of entries) {
          const ch = targetNovel.chapters.find((c) => c.id === chapterId);
          if (!ch) continue;
          const prevText = target === 'translated' ? ch.translatedText : ch.rawText;
          if (prevText !== nextText) {
            previousTexts[chapterId] = prevText;
          }
        }
        if (Object.keys(previousTexts).length > 0) {
          saveBulkEditSnapshot({
            novelId: targetNovel.id,
            novelTitle: targetNovel.title,
            target,
            label: options?.label || `Sửa hàng loạt (${Object.keys(previousTexts).length} chương)`,
            previousTexts,
          });
        }
      }
    }

    if (onBatchUpdateChapters) {
      onBatchUpdateChapters(novelId, target, updates);
    } else {
      for (const [chapterId, nextText] of entries) {
        onUpdateChapterText(novelId, chapterId, target, nextText);
      }
    }
  };
  const novel = novels.find((n) => n.id === activeNovelId) || novels[0];
  const scopedGlossary = useMemo(
    () => getEffectiveGlossaryForNovel(glossary, novel?.id),
    [glossary, novel?.id]
  );
  const activeChapterIdx = novel
    ? Math.max(
        0,
        novel.chapters.findIndex((c) => c.id === activeChapterId)
      )
    : 0;

  // Continuous chapter range selection [fromIdx .. toIdx]
  const [fromChapterIdx, setFromChapterIdx] = useState<number>(0);
  const [toChapterIdx, setToChapterIdx] = useState<number>(
    novel ? Math.max(0, novel.chapters.length - 1) : 0
  );
  const [scanTarget, setScanTarget] = useState<'translated' | 'raw'>('translated');
  const [includePunctuation, setIncludePunctuation] = useState<boolean>(false);

  // Explicit "committed" scan range (triggered by "Tìm & Rà Soát" or presets, and stays live-synced with text edits!)
  const [committedRange, setCommittedRange] = useState<{
    novelId: string;
    fromIdx: number;
    toIdx: number;
    target: 'translated' | 'raw';
    includePunct: boolean;
  }>({
    novelId: novel?.id || '',
    fromIdx: 0,
    toIdx: novel ? Math.max(0, novel.chapters.length - 1) : 0,
    target: 'translated',
    includePunct: false,
  });

  // Sync range when switching novels
  useEffect(() => {
    if (!novel) return;
    if (committedRange.novelId !== novel.id) {
      const lastIdx = Math.max(0, novel.chapters.length - 1);
      setFromChapterIdx(0);
      setToChapterIdx(lastIdx);
      setCommittedRange({
        novelId: novel.id,
        fromIdx: 0,
        toIdx: lastIdx,
        target: scanTarget,
        includePunct: includePunctuation,
      });
    }
  }, [novel, committedRange.novelId, scanTarget, includePunctuation]);

  const [kindFilter, setKindFilter] = useState<'all' | 'hanzi' | 'parenthetical_note' | 'signature' | 'punctuation'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [focusedIssue, setFocusedIssue] = useState<RangeAuditIssue | null>(null);
  const [rightPaneMode, setRightPaneMode] = useState<'context_3' | 'highlighted' | 'bilingual' | 'raw_edit'>('highlighted');

  // Undo Snapshots modal (lazy-loaded on open, never parsed on mount/tab switch)
  const [showSnapshotsModal, setShowSnapshotsModal] = useState(false);
  const [snapshotsList, setSnapshotsList] = useState<BulkEditSnapshot[]>([]);

  // On-demand QA checker panel (only scans when user explicitly clicks button)
  const [showQaPanel, setShowQaPanel] = useState(false);
  const [qaReport, setQaReport] = useState<QAReportSummary | null>(null);
  const [readerReports, setReaderReports] = useState<TranslationReport[]>(() =>
    loadTranslationReports()
  );
  const [showResolvedReports, setShowResolvedReports] = useState(false);

  useEffect(() => {
    if (isActive) {
      setReaderReports(loadTranslationReports());
    }
  }, [isActive, activeNovelId, activeChapterId]);

  // Bilingual quick-edit paragraph state (avoids mounting dozens of textareas at once)
  const [editingBilingualIdx, setEditingBilingualIdx] = useState<number | null>(null);
  const [bilingualDraft, setBilingualDraft] = useState('');

  // Manual quick replacements keyed by issue.id
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [singleFixingId, setSingleFixingId] = useState<string | null>(null);
  const [autoFixAllMode, setAutoFixAllMode] = useState<'local_only' | 'local_and_ai'>('local_and_ai');
  const [batchProgress, setBatchProgress] = useState<{
    running: boolean;
    done: number;
    total: number;
    currentLabel: string;
    isWholeBook?: boolean;
  } | null>(null);
  const isBatchRunning = batchProgress !== null;
  const cancelBatchRef = useRef(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const matchRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const emptyRangeScan = useMemo(
    () => ({
      issues: [] as RangeAuditIssue[],
      stats: {
        chaptersScanned: 0,
        chaptersWithIssues: 0,
        affectedParagraphs: 0,
        totalIssues: 0,
        hanziCount: 0,
        parentheticalCount: 0,
        punctCount: 0,
        signatureCount: 0,
      },
    }),
    []
  );
  const lastRangeScanRef = useRef(emptyRangeScan);

  // Run multi-chapter range scan over committed range (paused while hidden, switching novels, or batch-editing)
  const rangeScan = useMemo(() => {
    if (!novel) return emptyRangeScan;
    if (!isActive || isBatchRunning || committedRange.novelId !== novel.id) {
      return lastRangeScanRef.current;
    }
    const res = scanChapterRange(
      novel,
      committedRange.fromIdx,
      committedRange.toIdx,
      committedRange.target,
      committedRange.includePunct,
      scopedGlossary
    );
    lastRangeScanRef.current = res;
    return res;
  }, [novel, committedRange, scopedGlossary, isActive, isBatchRunning, emptyRangeScan]);

  // Seed drafts with glossary matches
  useEffect(() => {
    setDrafts((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const issue of rangeScan.issues) {
        if (next[issue.id] === undefined && issue.glossaryMatch) {
          next[issue.id] = issue.glossaryMatch;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [rangeScan.issues]);

  // Prune stale selected IDs after text updates
  useEffect(() => {
    const validSet = new Set(rangeScan.issues.map((i) => i.id));
    setSelectedIds((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (validSet.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [rangeScan.issues]);

  // Currently inspected chapter in right pane
  const inspectedChapter = useMemo(() => {
    if (!novel) return undefined;
    if (focusedIssue) {
      const found = novel.chapters.find((c) => c.id === focusedIssue.chapterId);
      if (found) return found;
    }
    return novel.chapters.find((c) => c.id === activeChapterId) || novel.chapters[0];
  }, [novel, focusedIssue, activeChapterId]);

  const inspectedText = useMemo(() => {
    if (!inspectedChapter) return '';
    return committedRange.target === 'translated'
      ? inspectedChapter.translatedText
      : inspectedChapter.rawText;
  }, [inspectedChapter, committedRange.target]);

  const lastInspectedScanRef = useRef<ReturnType<typeof scanLeftoverHanzi> | null>(null);
  const inspectedScan = useMemo(() => {
    if ((!isActive || isBatchRunning) && lastInspectedScanRef.current) {
      return lastInspectedScanRef.current;
    }
    const res = scanLeftoverHanzi(inspectedText, committedRange.includePunct, scopedGlossary);
    lastInspectedScanRef.current = res;
    return res;
  }, [inspectedText, committedRange.includePunct, scopedGlossary, isActive, isBatchRunning]);

  const inspectedNonEmptyParaByLine = useMemo(() => {
    const map = new Map<number, number>();
    if (!inspectedText) return map;
    const lines = inspectedText.split('\n');
    let count = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].trim().length > 0) {
        count += 1;
        map.set(i, count);
      }
    }
    return map;
  }, [inspectedText]);

  const focusedLocalId =
    focusedIssue && focusedIssue.chapterId === inspectedChapter?.id
      ? focusedIssue.id.split('::')[1] || null
      : null;

  // Memoize highlighted manuscript split by paragraph so scrolling/checkboxes/batch ticks never rebuild the DOM
  const highlightedManuscriptNode = useMemo(() => {
    if (!inspectedText) {
      return (
        <div className="py-16 text-center text-sm text-[#78716C]">
          Chương này chưa có nội dung để hiển thị.
        </div>
      );
    }

    // Group matches by starting line/paragraph index for fast O(N) paragraph rendering
    const matchesByLine = new Map<number, typeof inspectedScan.matches>();
    for (const m of inspectedScan.matches) {
      const list = matchesByLine.get(m.paragraphIndex);
      if (list) list.push(m);
      else matchesByLine.set(m.paragraphIndex, [m]);
    }

    const lines = inspectedText.split('\n');
    let lineOffset = 0;

    return (
      <div className="font-display text-[19px] leading-[1.9] text-[#26221F] dark:text-[#DDD8CE] space-y-2">
        {lines.map((line, lineIdx) => {
          const currentLineStart = lineOffset;
          lineOffset += line.length + 1;

          if (line.length === 0) {
            return <div key={lineIdx} className="h-2" />;
          }

          const lineMatches = matchesByLine.get(lineIdx);
          if (!lineMatches || lineMatches.length === 0) {
            return (
              <p
                key={lineIdx}
                className="[content-visibility:auto] [contain-intrinsic-size:auto_42px] break-words"
              >
                {line}
              </p>
            );
          }

          const segs: React.ReactNode[] = [];
          let localCursor = 0;
          for (const match of lineMatches) {
            const relStart = Math.max(0, match.start - currentLineStart);
            const relEnd = Math.min(line.length, match.end - currentLineStart);
            if (relEnd <= relStart) continue;
            if (relStart > localCursor) {
              segs.push(line.slice(localCursor, relStart));
            }
            const isSelected = focusedLocalId === match.id;
            const colorCls =
              match.kind === 'signature'
                ? isSelected
                  ? 'bg-[#334155] text-[var(--accent-ink)] dark:bg-[#94A3B8]  ring-2 ring-[#334155]/40'
                  : 'bg-[#334155]/12 text-[#334155] dark:bg-[#94A3B8]/20 dark:text-[#CBD5E1] border-b border-dashed border-[#475569]/60'
                : match.kind === 'punctuation'
                ? isSelected
                  ? 'bg-[#B45309] text-[var(--accent-ink)] ring-2 ring-[#B45309]/40'
                  : 'bg-[#B45309]/12 text-[#B45309] dark:text-[#FCD34D] border-b border-[#B45309]/40'
                : isSelected
                ? 'bg-[#9A3412] text-[var(--accent-ink)] dark:bg-[#E07A5F]  ring-2 ring-[#9A3412]/40'
                : 'bg-[#9A3412]/12 text-[#9A3412] dark:bg-[#E07A5F]/20 dark:text-[#FCA5A5] border-b border-[#9A3412]/50';

            segs.push(
              <button
                key={match.id}
                ref={(el) => {
                  matchRefs.current[match.id] = el;
                }}
                type="button"
                onClick={() => {
                  const fullId = `${inspectedChapter?.id}::${match.id}`;
                  const found = rangeScan.issues.find((x) => x.id === fullId);
                  if (found) setFocusedIssue(found);
                }}
                title={`Đoạn ${inspectedNonEmptyParaByLine.get(match.paragraphIndex) ?? match.paragraphIndex + 1}: "${match.text}"`}
                className={`inline px-1 py-0.5 mx-0.5 rounded-sm font-medium cursor-pointer ${colorCls}`}
              >
                {line.slice(relStart, relEnd)}
              </button>
            );
            localCursor = relEnd;
          }
          if (localCursor < line.length) {
            segs.push(line.slice(localCursor));
          }

          return (
            <p
              key={lineIdx}
              className="[content-visibility:auto] [contain-intrinsic-size:auto_48px] break-words"
            >
              {segs}
            </p>
          );
        })}
      </div>
    );
  }, [
    inspectedText,
    inspectedScan.matches,
    focusedLocalId,
    inspectedChapter?.id,
    inspectedNonEmptyParaByLine,
    rangeScan.issues,
  ]);

  const formatChapterLabel = (chapterNumber: number, chapterTitle: string): string => {
    const clean = chapterTitle.trim();
    if (!clean) return `Chương ${chapterNumber}`;
    if (/^chương\s*\d+/i.test(clean)) return clean;
    return `Chương ${chapterNumber}: ${clean}`;
  };

  if (!novel || novel.chapters.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-20 text-center">
        <p className="font-display text-2xl text-[var(--ink)]">
          Chưa có chương truyện để rà soát.
        </p>
      </div>
    );
  }

  const handleRunRangeScan = () => {
    const minIdx = Math.min(fromChapterIdx, toChapterIdx);
    const maxIdx = Math.max(fromChapterIdx, toChapterIdx);
    setFromChapterIdx(minIdx);
    setToChapterIdx(maxIdx);
    setCommittedRange({
      novelId: novel.id,
      fromIdx: minIdx,
      toIdx: maxIdx,
      target: scanTarget,
      includePunct: includePunctuation,
    });
    setSelectedIds(new Set());
    setFocusedIssue(null);
    setErrorMsg(null);
    const res = scanChapterRange(novel, minIdx, maxIdx, scanTarget, includePunctuation, scopedGlossary);
    setNotice(
      `Đã rà soát ${res.stats.chaptersScanned} chương (Chương ${novel.chapters[minIdx]?.number} → ${novel.chapters[maxIdx]?.number}): tìm thấy ${res.stats.totalIssues} lỗi tại ${res.stats.affectedParagraphs} đoạn.`
    );
  };

  const handleQuickPreset = (preset: 'current' | 'all') => {
    const start = preset === 'current' ? activeChapterIdx : 0;
    const end = preset === 'current' ? activeChapterIdx : novel.chapters.length - 1;
    setFromChapterIdx(start);
    setToChapterIdx(end);
    setCommittedRange({
      novelId: novel.id,
      fromIdx: start,
      toIdx: end,
      target: scanTarget,
      includePunct: includePunctuation,
    });
    setSelectedIds(new Set());
    setFocusedIssue(null);
  };

  const filteredIssues = rangeScan.issues.filter((issue) => {
    if (kindFilter !== 'all' && issue.kind !== kindFilter) return false;
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      return (
        issue.text.toLowerCase().includes(q) ||
        issue.chapterTitle.toLowerCase().includes(q) ||
        issue.paragraphText.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const allVisibleSelected =
    filteredIssues.length > 0 && filteredIssues.every((i) => selectedIds.has(i.id));

  const toggleSelectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allVisibleSelected) {
        for (const i of filteredIssues) next.delete(i.id);
      } else {
        for (const i of filteredIssues) next.add(i.id);
      }
      return next;
    });
  };

  const toggleSelectIssue = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Count distinct paragraphs covered by currently selected issues
  const selectedParagraphUnits = useMemo(() => {
    const map = new Map<
      string,
      {
        chapterId: string;
        chapterNumber: number;
        chapterTitle: string;
        paragraphIndex: number;
        paragraphNumber: number;
      }
    >();
    for (const issue of rangeScan.issues) {
      if (!selectedIds.has(issue.id) || issue.kind === 'signature') continue;
      const key = `${issue.chapterId}::${issue.paragraphIndex}`;
      if (!map.has(key)) {
        map.set(key, {
          chapterId: issue.chapterId,
          chapterNumber: issue.chapterNumber,
          chapterTitle: issue.chapterTitle,
          paragraphIndex: issue.paragraphIndex,
          paragraphNumber: issue.paragraphNumber,
        });
      }
    }
    return Array.from(map.values());
  }, [rangeScan.issues, selectedIds]);

  const selectedSignatureIssues = useMemo(
    () => rangeScan.issues.filter((issue) => issue.kind === 'signature' && selectedIds.has(issue.id)),
    [rangeScan.issues, selectedIds]
  );

  const signatureIssuesInRange = useMemo(
    () => rangeScan.issues.filter((issue) => issue.kind === 'signature'),
    [rangeScan.issues]
  );

  const chaptersWithHanziCacheRef = useRef<Map<string, { text: string; leftoverCount: number }>>(
    new Map()
  );
  const lastChaptersWithHanziRef = useRef<
    Array<{ id: string; number: number; title: string; leftoverCount: number }>
  >([]);

  const chaptersWithHanziInNovel = useMemo(() => {
    if (!novel) return [];
    if (!isActive || isBatchRunning) return lastChaptersWithHanziRef.current;
    const cache = chaptersWithHanziCacheRef.current;
    const list: Array<{ id: string; number: number; title: string; leftoverCount: number }> = [];
    for (const ch of novel.chapters) {
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      if (!text.trim() || !hasAnyHanziChar(text)) continue;
      const cacheKey = `${committedRange.target}:${ch.id}`;
      const cached = cache.get(cacheKey);
      let totalChars = 0;
      if (cached && cached.text === text) {
        totalChars = cached.leftoverCount;
      } else {
        const hanziMatches = scanLeftoverHanzi(text, false, scopedGlossary).matches.filter(
          (m) => m.kind === 'hanzi' || m.kind === 'parenthetical_note'
        );
        totalChars = hanziMatches.reduce((sum, m) => sum + m.text.length, 0);
        cache.set(cacheKey, { text, leftoverCount: totalChars });
      }
      if (totalChars > 0) {
        list.push({ id: ch.id, number: ch.number, title: ch.title, leftoverCount: totalChars });
      }
    }
    lastChaptersWithHanziRef.current = list;
    return list;
  }, [novel, committedRange.target, scopedGlossary, isActive, isBatchRunning]);

  const INITIAL_VISIBLE_ISSUES = 80;
  const [visibleIssueLimit, setVisibleIssueLimit] = useState(INITIAL_VISIBLE_ISSUES);
  useEffect(() => {
    setVisibleIssueLimit(INITIAL_VISIBLE_ISSUES);
  }, [committedRange, kindFilter, searchQuery]);

  const focusIssueInPane = (issue: RangeAuditIssue) => {
    setFocusedIssue(issue);
    onSelectChapter(novel.id, issue.chapterId);
    const localMatchId = issue.id.split('::')[1];
    if (rightPaneMode === 'raw_edit') {
      setRightPaneMode('highlighted');
    }
    setTimeout(() => {
      if (localMatchId && matchRefs.current[localMatchId]) {
        matchRefs.current[localMatchId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);
  };

  // Repair a single (chapterId, paragraphIndex) using prev + target + next paragraph context
  const repairParagraphWithAI = async (
    chapterId: string,
    paragraphIndex: number,
    latestNovelSnapshot: Novel,
    options?: { deferCommit?: boolean; pendingUpdates?: Record<string, string> }
  ): Promise<Novel> => {
    const ch = latestNovelSnapshot.chapters.find((c) => c.id === chapterId);
    if (!ch) return latestNovelSnapshot;

    const currentChapterText =
      committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
    const lines = currentChapterText.split('\n');
    const targetParagraph = lines[paragraphIndex] ?? '';
    if (!targetParagraph.trim()) return latestNovelSnapshot;

    const findNearestNonEmpty = (fromLine: number, dir: -1 | 1): string => {
      let i = fromLine + dir;
      while (i >= 0 && i < lines.length) {
        if (lines[i].trim().length > 0) return lines[i].trim();
        i += dir;
      }
      return '';
    };

    const prevParagraph = findNearestNonEmpty(paragraphIndex, -1);
    const nextParagraph = findNearestNonEmpty(paragraphIndex, 1);

    // Strip any round parenthetical notes attached to Hanzi (e.g. "韩松剑 ( Kiếm Hàn Sương )" -> "韩松剑")
    // before sending to AI so AI translates the Hanzi cleanly without echoing the note.
    const preparedTargetParagraph = stripParentheticalHanziNotes(targetParagraph);

    const { systemInstruction, prompt } = buildContextualParagraphRepairPrompt({
      prevParagraph,
      targetParagraph: preparedTargetParagraph,
      nextParagraph,
      glossary: scopedGlossary,
    });

    const res = await runAICompletion(prompt, systemInstruction, aiConfig, onKeyAttempts);
    let cleaned = res.text.trim();

    // Clean any accidental wrapping labels or quotes the model might add
    cleaned = cleaned
      .replace(/^\[ĐOẠN CẦN SỬA\]\s*/i, '')
      .replace(/^```[\w]*\n?/i, '')
      .replace(/\n?```$/i, '')
      .trim();

    // Enforce parenthetical Chinese annotation removal rule in case model left a bracket note
    cleaned = stripParentheticalHanziNotes(cleaned);
    // Also normalize any leftover CJK punctuation in translated mode
    if (committedRange.target === 'translated') {
      cleaned = normalizeCjkPunctuation(cleaned);
    }

    if (!cleaned) {
      throw new Error(`AI trả về đoạn rỗng tại ${ch.title} · Đoạn ${paragraphIndex + 1}.`);
    }

    const updatedChapterText = replaceParagraphAtLine(currentChapterText, paragraphIndex, cleaned);
    if (options?.pendingUpdates) {
      options.pendingUpdates[ch.id] = updatedChapterText;
    }
    if (!options?.deferCommit) {
      onUpdateChapterText(latestNovelSnapshot.id, ch.id, committedRange.target, updatedChapterText);
    }

    return {
      ...latestNovelSnapshot,
      chapters: latestNovelSnapshot.chapters.map((c) =>
        c.id === ch.id
          ? committedRange.target === 'translated'
            ? { ...c, translatedText: updatedChapterText }
            : { ...c, rawText: updatedChapterText }
          : c
      ),
    };
  };

  const handleSingleAISuggestRepair = async (issue: RangeAuditIssue) => {
    setSingleFixingId(issue.id);
    setErrorMsg(null);
    setNotice(null);
    try {
      await repairParagraphWithAI(issue.chapterId, issue.paragraphIndex, novel);
      setNotice(
        `AI đã đọc ngữ cảnh trước/sau và dịch lại hoàn chỉnh Chương ${issue.chapterNumber} · Đoạn ${issue.paragraphNumber}.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi khi AI sửa đoạn này.');
    } finally {
      setSingleFixingId(null);
    }
  };

  const handleBatchAIRepairSelected = async () => {
    if (selectedParagraphUnits.length === 0) {
      setErrorMsg('Hãy tick chọn ít nhất một lỗi (hoặc Chọn tất cả) để AI sửa.');
      return;
    }

    cancelBatchRef.current = false;
    setErrorMsg(null);
    setNotice(null);
    const totalUnits = selectedParagraphUnits.length;
    const pendingUpdates: Record<string, string> = {};
    const targetMode = committedRange.target;
    const targetNovelId = novel.id;

    setBatchProgress({
      running: true,
      done: 0,
      total: totalUnits,
      currentLabel: 'Đang chuẩn bị danh sách đoạn cần sửa...',
    });

    let workingNovel = novel;
    let successCount = 0;

    try {
      for (let i = 0; i < totalUnits; i++) {
        if (cancelBatchRef.current) {
          break;
        }
        const unit = selectedParagraphUnits[i];
        setBatchProgress({
          running: true,
          done: i,
          total: totalUnits,
          currentLabel: `Chương ${unit.chapterNumber} · Đoạn ${unit.paragraphNumber}`,
        });

        workingNovel = await repairParagraphWithAI(
          unit.chapterId,
          unit.paragraphIndex,
          workingNovel,
          { deferCommit: true, pendingUpdates }
        );
        successCount++;
      }

      if (cancelBatchRef.current) {
        setNotice(
          `Đã dừng theo yêu cầu. Đã lưu kết quả ${successCount}/${totalUnits} đoạn đã sửa (${Object.keys(pendingUpdates).length} chương).`
        );
      } else {
        setSelectedIds(new Set());
        setNotice(
          `Hoàn tất! AI đã đọc ngữ cảnh trước/sau và sửa sạch ${successCount} đoạn trên ${Object.keys(pendingUpdates).length} chương.`
        );
      }
    } catch (err) {
      setErrorMsg(
        `Đã xử lý ${successCount}/${totalUnits} đoạn (đã lưu phần đã sửa) thì gặp lỗi: ${
          err instanceof Error ? err.message : 'Lỗi không xác định'
        }`
      );
    } finally {
      commitChapterUpdates(targetNovelId, targetMode, pendingUpdates, {
        label: `AI sửa ${successCount} đoạn đã chọn`,
      });
      setBatchProgress(null);
    }
  };

  // Auto-fix leftover Hanzi across all affected chapters in the novel (commits once on finish!)
  const handleAutoFixAllChapters = async () => {
    if (!novel) return;
    const targetChapters = chaptersWithHanziInNovel;
    if (targetChapters.length === 0) {
      setNotice('Không còn chương nào bị sót Hán tự để tự sửa.');
      return;
    }

    cancelBatchRef.current = false;
    setErrorMsg(null);
    setNotice(null);

    const targetMode = committedRange.target;
    const targetNovelId = novel.id;
    const pendingUpdates: Record<string, string> = {};
    const changedChapterIds = new Set<string>();
    const totalChapters = targetChapters.length;

    const countHanziChars = (txt: string) =>
      hasAnyHanziChar(txt)
        ? scanLeftoverHanzi(txt, false, scopedGlossary)
            .matches.filter((m) => m.kind === 'hanzi' || m.kind === 'parenthetical_note')
            .reduce((sum, m) => sum + m.text.length, 0)
        : 0;

    let workingNovel = novel;
    let totalAiParagraphs = 0;
    const originalTextByChapter = new Map<string, string>();

    setBatchProgress({
      running: true,
      done: 0,
      total: totalChapters,
      currentLabel: 'Đang khởi chạy tự sửa...',
      isWholeBook: true,
    });

    try {
      for (let idx = 0; idx < totalChapters; idx++) {
        if (cancelBatchRef.current) {
          break;
        }

        const targetMeta = targetChapters[idx];
        const ch = workingNovel.chapters.find((c) => c.id === targetMeta.id);
        if (!ch) continue;

        const originalText = targetMode === 'translated' ? ch.translatedText : ch.rawText;
        originalTextByChapter.set(ch.id, originalText);

        setBatchProgress({
          running: true,
          done: idx,
          total: totalChapters,
          currentLabel: `Chương ${targetMeta.number}: lọc ngoặc chú thích`,
          isWholeBook: true,
        });

        // Yield once so progress bar paints smoothly before synchronous regex work
        await new Promise<void>((resolve) => setTimeout(resolve, 0));

        let localCleaned = stripParentheticalHanziNotes(originalText);
        if (targetMode === 'translated') {
          localCleaned = normalizeCjkPunctuation(localCleaned);
        }

        if (localCleaned !== originalText) {
          pendingUpdates[ch.id] = localCleaned;
          changedChapterIds.add(ch.id);
          workingNovel = {
            ...workingNovel,
            chapters: workingNovel.chapters.map((c) =>
              c.id === ch.id
                ? targetMode === 'translated'
                  ? { ...c, translatedText: localCleaned }
                  : { ...c, rawText: localCleaned }
                : c
            ),
          };
        }

        if (autoFixAllMode === 'local_and_ai' && hasAnyHanziChar(localCleaned)) {
          const lines = localCleaned.split('\n');
          const paragraphIndices: number[] = [];
          lines.forEach((line, lineIdx) => {
            if (
              line.trim() &&
              hasAnyHanziChar(line) &&
              scanLeftoverHanzi(line, false, scopedGlossary).matches.some(
                (m) => m.kind === 'hanzi' || m.kind === 'parenthetical_note'
              )
            ) {
              paragraphIndices.push(lineIdx);
            }
          });

          for (let pPos = 0; pPos < paragraphIndices.length; pPos++) {
            if (cancelBatchRef.current) break;
            const pIdx = paragraphIndices[pPos];
            setBatchProgress({
              running: true,
              done: idx,
              total: totalChapters,
              currentLabel: `Chương ${targetMeta.number} · Đoạn ${pPos + 1}/${paragraphIndices.length}`,
              isWholeBook: true,
            });
            workingNovel = await repairParagraphWithAI(ch.id, pIdx, workingNovel, {
              deferCommit: true,
              pendingUpdates,
            });
            totalAiParagraphs++;
            changedChapterIds.add(ch.id);
          }
        }
      }

      // Compute final summary once at completion (no real-time rescanning during loop)
      let totalReducedChars = 0;
      for (const chId of changedChapterIds) {
        const beforeText = originalTextByChapter.get(chId) || '';
        const afterText = pendingUpdates[chId] ?? beforeText;
        if (afterText !== beforeText) {
          totalReducedChars += Math.max(0, countHanziChars(beforeText) - countHanziChars(afterText));
        }
      }

      if (cancelBatchRef.current) {
        setNotice(
          `Đã dừng và lưu kết quả ${changedChapterIds.size}/${totalChapters} chương đã xử lý · Đã giảm ${totalReducedChars} Hán tự sót${
            totalAiParagraphs > 0 ? ` · AI vá ${totalAiParagraphs} đoạn` : ''
          }.`
        );
      } else {
        setNotice(
          `Hoàn tất tự sửa ${changedChapterIds.size}/${totalChapters} chương · Đã giảm ${totalReducedChars} Hán tự sót${
            totalAiParagraphs > 0 ? ` · AI vá ${totalAiParagraphs} đoạn` : ''
          }.`
        );
      }
    } catch (err) {
      setErrorMsg(
        `Đã xử lý ${changedChapterIds.size}/${totalChapters} chương (đã lưu phần hoàn tất) thì gặp lỗi: ${
          err instanceof Error ? err.message : 'Lỗi không xác định'
        }`
      );
    } finally {
      commitChapterUpdates(targetNovelId, targetMode, pendingUpdates, {
        label: `Tự sửa ${changedChapterIds.size} chương`,
      });
      setBatchProgress(null);
    }
  };

  // Manual single-issue replacement in its chapter
  const handleManualReplaceSingle = (issue: RangeAuditIssue, replacement: string) => {
    const ch = novel.chapters.find((c) => c.id === issue.chapterId);
    if (!ch) return;
    const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
    const next = replaceMatchAt(text, issue.start, issue.end, replacement);
    onUpdateChapterText(novel.id, ch.id, committedRange.target, next);
    setNotice(
      `Đã thay "${issue.text}" → "${replacement || '(đã xóa)'}" tại Chương ${issue.chapterNumber} · Đoạn ${issue.paragraphNumber}.`
    );
  };

  const handleManualReplaceAllInChapter = (issue: RangeAuditIssue, replacement: string) => {
    const ch = novel.chapters.find((c) => c.id === issue.chapterId);
    if (!ch) return;
    const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
    const next = replaceAllExact(text, issue.text, replacement);
    onUpdateChapterText(novel.id, ch.id, committedRange.target, next);
    setNotice(
      `Đã thay toàn bộ "${issue.text}" trong ${issue.chapterTitle}.`
    );
  };

  // Bulk punctuation normalization across the entire committed chapter range (1 atomic commit)
  const handleNormalizePunctuationRange = () => {
    const updates: Record<string, string> = {};
    const startIdx = Math.min(committedRange.fromIdx, committedRange.toIdx);
    const endIdx = Math.max(committedRange.fromIdx, committedRange.toIdx);
    for (let i = startIdx; i <= endIdx; i++) {
      const ch = novel.chapters[i];
      if (!ch) continue;
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      const next = normalizeCjkPunctuation(text);
      if (next !== text) {
        updates[ch.id] = next;
      }
    }
    const changedChapters = Object.keys(updates).length;
    if (changedChapters > 0) {
      commitChapterUpdates(novel.id, committedRange.target, updates, {
        label: `Chuẩn hóa dấu câu (${changedChapters} chương)`,
      });
    }
    setNotice(
      changedChapters > 0
        ? `Đã chuẩn hóa dấu câu Trung → Việt trên ${changedChapters} chương.`
        : 'Không còn dấu câu Trung Quốc nào trong dải chương này.'
    );
  };

  // Bulk glossary apply across the entire committed chapter range (1 atomic commit)
  const handleApplyGlossaryRange = () => {
    const updates: Record<string, string> = {};
    let totalReplaced = 0;
    const startIdx = Math.min(committedRange.fromIdx, committedRange.toIdx);
    const endIdx = Math.max(committedRange.fromIdx, committedRange.toIdx);
    for (let i = startIdx; i <= endIdx; i++) {
      const ch = novel.chapters[i];
      if (!ch) continue;
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      const { updatedText, replacedCount } = applyGlossaryToText(text, scopedGlossary);
      if (replacedCount > 0) {
        updates[ch.id] = updatedText;
        totalReplaced += replacedCount;
      }
    }
    if (totalReplaced > 0) {
      commitChapterUpdates(novel.id, committedRange.target, updates, {
        label: `Áp dụng Từ điển (${Object.keys(updates).length} chương)`,
      });
    }
    setNotice(
      totalReplaced > 0
        ? `Đã tự động thay ${totalReplaced} cụm Hán tự theo Từ điển trên ${Object.keys(updates).length} chương.`
        : 'Không có cụm Hán tự nào khớp với Từ điển hiện tại.'
    );
  };

  // Bulk strip round parenthetical notes after Hanzi across range (1 atomic commit)
  const handleStripParentheticalRange = () => {
    const updates: Record<string, string> = {};
    const startIdx = Math.min(committedRange.fromIdx, committedRange.toIdx);
    const endIdx = Math.max(committedRange.fromIdx, committedRange.toIdx);
    for (let i = startIdx; i <= endIdx; i++) {
      const ch = novel.chapters[i];
      if (!ch) continue;
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      const next = stripParentheticalHanziNotes(text);
      if (next !== text) {
        updates[ch.id] = next;
      }
    }
    const changedChapters = Object.keys(updates).length;
    if (changedChapters > 0) {
      commitChapterUpdates(novel.id, committedRange.target, updates, {
        label: `Xóa ngoặc () giữ Hán (${changedChapters} chương)`,
      });
    }
    setNotice(
      changedChapters > 0
        ? `Đã xóa ngoặc tròn giải thích trên ${changedChapters} chương, giữ lại ký tự Hán để dịch bình thường.`
        : 'Không tìm thấy ngoặc tròn giải thích đi kèm Hán tự nào.'
    );
  };

  // Delete one, selected, or all detected website signature lines/tags cleanly (1 atomic commit)
  const deleteSignatureIssues = (issuesToDelete: RangeAuditIssue[]) => {
    if (issuesToDelete.length === 0) {
      setErrorMsg('Chưa có chữ ký website nào được chọn để xóa.');
      return;
    }

    const byChapter = new Map<string, Array<{ start: number; end: number }>>();
    for (const item of issuesToDelete) {
      const list = byChapter.get(item.chapterId) ?? [];
      list.push({ start: item.start, end: item.end });
      byChapter.set(item.chapterId, list);
    }

    const updates: Record<string, string> = {};
    let deletedCount = 0;
    for (const [chapterId, ranges] of byChapter.entries()) {
      const ch = novel.chapters.find((c) => c.id === chapterId);
      if (!ch) continue;
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      const next = removeSignaturesAtOffsets(text, ranges);
      if (next !== text) {
        updates[ch.id] = next;
        deletedCount += ranges.length;
      }
    }
    const changedChapters = Object.keys(updates).length;
    if (changedChapters > 0) {
      commitChapterUpdates(novel.id, committedRange.target, updates, {
        label: `Xóa ${deletedCount} chữ ký website (${changedChapters} chương)`,
      });
    }

    const removedIds = new Set(issuesToDelete.map((i) => i.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of removedIds) next.delete(id);
      return next;
    });
    if (focusedIssue && removedIds.has(focusedIssue.id)) {
      setFocusedIssue(null);
    }
    setErrorMsg(null);
    setNotice(
      deletedCount > 0
        ? `Đã xóa sạch ${deletedCount} chữ ký website trên ${changedChapters} chương.`
        : 'Không có chữ ký website nào thay đổi.'
    );
  };

  const handleCopyInspected = async () => {
    try {
      await navigator.clipboard.writeText(inspectedText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleOpenSnapshots = () => {
    setSnapshotsList(listSnapshotsForNovel(novel.id));
    setShowSnapshotsModal(true);
  };

  const handleRestoreSnapshot = (snap: BulkEditSnapshot) => {
    commitChapterUpdates(snap.novelId, snap.target, snap.previousTexts, {
      skipSnapshot: true,
    });
    setShowSnapshotsModal(false);
    setErrorMsg(null);
    setNotice(
      `Đã khôi phục bản lưu "${snap.label}" (${snap.chapterCount} chương).`
    );
  };

  const handleDeleteSnapshot = (snapshotId: string) => {
    deleteSnapshotById(snapshotId);
    setSnapshotsList(listSnapshotsForNovel(novel.id));
  };

  const handleRunQAScan = () => {
    const startIdx = Math.min(committedRange.fromIdx, committedRange.toIdx);
    const endIdx = Math.max(committedRange.fromIdx, committedRange.toIdx);
    const slice = novel.chapters.slice(startIdx, endIdx + 1);
    const report = scanChaptersQA(slice, scopedGlossary, { maxIssues: 250 });
    setQaReport(report);
    setShowQaPanel(true);
    setNotice(
      `Kiểm tra QA hoàn tất (${report.scannedChapters} chương): ${report.issues.length} cảnh báo cần lưu ý.`
    );
  };

  const handleSaveBilingualParagraph = (paraIdx: number) => {
    if (!inspectedChapter) return;
    const rawLines = (inspectedChapter.translatedText || '').split('\n');
    let nonEmptyCursor = 0;
    let targetLine = -1;
    for (let i = 0; i < rawLines.length; i++) {
      if (rawLines[i].trim().length > 0) {
        if (nonEmptyCursor === paraIdx) {
          targetLine = i;
          break;
        }
        nonEmptyCursor += 1;
      }
    }
    if (targetLine >= 0) {
      rawLines[targetLine] = bilingualDraft.trim();
      onUpdateChapterText(
        novel.id,
        inspectedChapter.id,
        'translated',
        rawLines.join('\n')
      );
      setNotice(`Đã lưu đoạn ${paraIdx + 1} trong ${formatChapterLabel(inspectedChapter.number, inspectedChapter.title)}.`);
    }
    setEditingBilingualIdx(null);
    setBilingualDraft('');
  };

  const getKindLabel = (kind: RangeAuditIssue['kind']) => {
    if (kind === 'signature') return 'Chữ ký website';
    if (kind === 'parenthetical_note') return 'Hán tự + ngoặc ()';
    if (kind === 'hanzi') return 'Chữ Hán sót';
    return 'Dấu câu CJK';
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-6 sm:py-8 space-y-6">
      {hydratingNovelId === novel.id && (
        <div className="flex items-center gap-2.5 px-4 py-2.5 rounded-[12px] border border-[var(--accent)]/30 bg-[var(--accent)]/8 text-xs font-medium text-[var(--ink)] tabular-nums">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--accent-text)] shrink-0" />
          <span>
            Đang tải đầy đủ nội dung &ldquo;{novel.title}&rdquo; để rà soát Hán tự
            {hydratingNovelProgress && hydratingNovelProgress.total > 0
              ? ` (${hydratingNovelProgress.loaded}/${hydratingNovelProgress.total} chương)...`
              : '...'}
          </span>
        </div>
      )}
      {/* Tendly Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[var(--line)]">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-[var(--muted)]">
            <span className="font-semibold uppercase tracking-[0.06em] text-[var(--bad)]">
              Hiệu Đính Thư Tịch
            </span>
            <span aria-hidden="true">·</span>
            <span>Rà Soát Thuần Việt</span>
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
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--ink)]">
            Rà Soát &amp; Vá Lỗi Hán Tự Theo Dải Chương
          </h1>
          <p className="text-sm text-[var(--muted)] max-w-3xl">
            Quét liên tục nhiều chương, đánh dấu kèm tên chương và số đoạn. Khi sửa bằng AI, hệ thống đọc cả đoạn trước và đoạn sau để hiểu ngữ cảnh và tự động bỏ ngoặc tròn chú thích thừa.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Chọn bộ truyện"
            value={novel.id}
            onChange={(e) => {
              const targetNovel = novels.find((n) => n.id === e.target.value);
              if (targetNovel?.chapters[0]) {
                onSelectChapter(targetNovel.id, targetNovel.chapters[0].id);
              }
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
              onClick={() => onSyncNovel(novel.id)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-full border border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] cursor-pointer whitespace-nowrap transition-colors"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>Đồng bộ truyện</span>
            </button>
          )}
        </div>
      </div>

      {/* Continuous Chapter Range Scanner Controls */}
      <div className="tendly-card p-5 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                Từ chương
              </label>
              <select
                value={fromChapterIdx}
                onChange={(e) => setFromChapterIdx(Number(e.target.value))}
                className="px-3 py-1.5 text-xs rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)] max-w-[220px]"
              >
                {novel.chapters.map((c, idx) => (
                  <option key={c.id} value={idx}>
                    {formatChapterLabel(c.number, c.title)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[var(--muted)] mb-1">
                Đến chương
              </label>
              <select
                value={toChapterIdx}
                onChange={(e) => setToChapterIdx(Number(e.target.value))}
                className="px-3 py-1.5 text-xs rounded-lg border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)] max-w-[220px]"
              >
                {novel.chapters.map((c, idx) => (
                  <option key={c.id} value={idx}>
                    {formatChapterLabel(c.number, c.title)}
                  </option>
                ))}
              </select>
            </div>

            <div className="inline-flex items-center p-1 rounded-lg bg-[var(--card-2)]">
              <button
                type="button"
                onClick={() => setScanTarget('translated')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scanTarget === 'translated'
                    ? 'bg-[var(--card)] text-[var(--ink)]'
                    : 'text-[var(--muted)]'
                }`}
              >
                Bản Dịch
              </button>
              <button
                type="button"
                onClick={() => setScanTarget('raw')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scanTarget === 'raw'
                    ? 'bg-[var(--card)] text-[var(--ink)]'
                    : 'text-[var(--muted)]'
                }`}
              >
                Bản Gốc (Raw)
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] pb-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includePunctuation}
                onChange={(e) => setIncludePunctuation(e.target.checked)}
                className="rounded accent-[var(--accent)]"
              />
              <span>Quét thêm dấu câu Trung (。、「」【】)</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleQuickPreset('current')}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--muted)] hover:text-[#1C1917] cursor-pointer"
            >
              Chỉ chương đang mở
            </button>
            <button
              type="button"
              onClick={() => handleQuickPreset('all')}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--muted)] hover:text-[#1C1917] cursor-pointer"
            >
              Cả bộ truyện
            </button>
            <button
              type="button"
              onClick={handleRunRangeScan}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#1C1917] text-[var(--accent-ink)] hover:bg-[#332E2A] dark:bg-[#EAE6DF]  transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Tìm &amp; Rà Soát</span>
            </button>
          </div>
        </div>

        {/* Summary & Batch Action Bar */}
        <div className="pt-3 border-t border-[var(--line)] flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--muted)] tabular-nums">
            <span>
              Đang rà:{' '}
              <strong className="text-[var(--ink)]">
                Chương {novel.chapters[committedRange.fromIdx]?.number} →{' '}
                {novel.chapters[committedRange.toIdx]?.number}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              <strong className="text-[#9A3412] dark:text-[#E07A5F]">
                {rangeScan.stats.totalIssues}
              </strong>{' '}
              vị trí sót tại{' '}
              <strong className="text-[var(--ink)]">
                {rangeScan.stats.affectedParagraphs}
              </strong>{' '}
              đoạn ({rangeScan.stats.chaptersWithIssues} chương)
            </span>
            <span aria-hidden="true">·</span>
            <span>Hán tự: {rangeScan.stats.hanziCount}</span>
            <span aria-hidden="true">·</span>
            <span>Ngoặc tròn (): {rangeScan.stats.parentheticalCount}</span>
            <span aria-hidden="true">·</span>
            <span>Chữ ký: {rangeScan.stats.signatureCount}</span>
            {(committedRange.includePunct || rangeScan.stats.punctCount > 0) && (
              <>
                <span aria-hidden="true">·</span>
                <span>Dấu câu: {rangeScan.stats.punctCount}</span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {signatureIssuesInRange.length > 0 && (
              <>
                {selectedSignatureIssues.length > 0 && (
                  <button
                    type="button"
                    onClick={() => deleteSignatureIssues(selectedSignatureIssues)}
                    title="Xóa các chữ ký website đã tick chọn"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#9A3412]/40 text-[#9A3412] dark:text-[#E07A5F] hover:bg-[#9A3412]/10 whitespace-nowrap cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="tabular-nums">
                      Xóa chữ ký đã chọn ({selectedSignatureIssues.length})
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => deleteSignatureIssues(signatureIssuesInRange)}
                  title="Xóa toàn bộ chữ ký website tìm thấy trong dải chương này"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[#9A3412] dark:text-[#E07A5F] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span className="tabular-nums">
                    Xóa toàn bộ chữ ký ({signatureIssuesInRange.length})
                  </span>
                </button>
              </>
            )}

            {rangeScan.stats.parentheticalCount > 0 && (
              <button
                type="button"
                onClick={handleStripParentheticalRange}
                title="Xóa ngoặc tròn giải thích đi kèm chữ Hán, giữ lại nguyên chữ Hán để dịch"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#E07A5F]" />
                <span>Xóa ngoặc () giữ Hán</span>
              </button>
            )}

            {committedRange.includePunct && (
              <button
                type="button"
                onClick={handleNormalizePunctuationRange}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Chuẩn hóa dấu câu</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleApplyGlossaryRange}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer"
            >
              <BookMarked className="w-3.5 h-3.5" />
              <span>Áp dụng Từ điển</span>
            </button>

            <button
              type="button"
              onClick={handleRunQAScan}
              title="Quét nhanh lỗi cụt bản dịch, lặp đoạn, rò rỉ lời dẫn AI và lệch từ điển trong dải chương"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[var(--accent-text)]" />
              <span>Kiểm tra QA</span>
            </button>

            <button
              type="button"
              onClick={handleOpenSnapshots}
              title="Xem và khôi phục bản lưu tự động trước các lần chỉnh sửa hàng loạt"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer whitespace-nowrap"
            >
              <History className="w-3.5 h-3.5" />
              <span>Hoàn tác</span>
            </button>

            {!batchProgress && chaptersWithHanziInNovel.length > 0 && (
              <div className="inline-flex items-center rounded-lg border border-[var(--line-2)] bg-[var(--page)] overflow-hidden shrink-0">
                <select
                  aria-label="Chế độ tự sửa hàng loạt"
                  value={autoFixAllMode}
                  onChange={(e) =>
                    setAutoFixAllMode(e.target.value as 'local_only' | 'local_and_ai')
                  }
                  className="px-2 py-1.5 text-[11px] bg-transparent text-[var(--muted)] border-r border-[var(--line)] focus:outline-none cursor-pointer"
                >
                  <option value="local_and_ai">Lọc ngoặc + AI</option>
                  <option value="local_only">Chỉ lọc ngoặc</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleAutoFixAllChapters()}
                  title="Tự động lọc ngoặc chú thích Hán tự (và gọi AI vá đoạn còn sót nếu bật) cho toàn bộ các chương đang còn Hán tự"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[var(--accent-text)] hover:bg-[var(--accent)]/10 whitespace-nowrap cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span className="tabular-nums">
                    Tự sửa ({chaptersWithHanziInNovel.length} chương)
                  </span>
                </button>
              </div>
            )}

            {batchProgress ? (
              <button
                type="button"
                onClick={() => {
                  cancelBatchRef.current = true;
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#9A3412] text-[var(--accent-ink)] cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                <span>
                  Dừng ({batchProgress.done}/{batchProgress.total})
                </span>
              </button>
            ) : (
              <button
                type="button"
                disabled={selectedParagraphUnits.length === 0}
                onClick={handleBatchAIRepairSelected}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] disabled:opacity-40 dark:bg-[#4D8B76]  transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="tabular-nums">
                  AI Sửa Đã Chọn ({selectedParagraphUnits.length} đoạn)
                </span>
              </button>
            )}
          </div>
        </div>
      </div>

      {batchProgress && (
        <div className="px-4 py-3 text-xs rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/5 text-[var(--accent-text)] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span className="tabular-nums truncate">
                {batchProgress.isWholeBook ? (
                  <>
                    Đang xử lý ({Math.min(batchProgress.done + 1, batchProgress.total)}/
                    {batchProgress.total}): <strong>{batchProgress.currentLabel}</strong>
                  </>
                ) : (
                  <>
                    Đang sửa đoạn ({Math.min(batchProgress.done + 1, batchProgress.total)}/
                    {batchProgress.total}): <strong>{batchProgress.currentLabel}</strong>
                  </>
                )}
              </span>
            </div>
            <span className="text-[11px] opacity-80 shrink-0">
              Sẽ tổng kết sau khi hoàn tất
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-[var(--accent)]/15 overflow-hidden">
            <div
              className="h-full bg-[var(--accent)]"
              style={{
                width: `${
                  batchProgress.total > 0
                    ? Math.min(100, Math.round((batchProgress.done / batchProgress.total) * 100))
                    : 0
                }%`,
              }}
            />
          </div>
        </div>
      )}

      {notice && (
        <div className="px-4 py-2.5 text-xs rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/5 text-[var(--accent-text)]">
          {notice}
        </div>
      )}
      {errorMsg && (
        <div className="px-4 py-2.5 text-xs rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-[var(--bad)]">
          {errorMsg}
        </div>
      )}

      {readerReports.some((r) => r.status === 'open' || showResolvedReports) && (
        <section className="rounded-xl border border-[var(--line)] bg-[var(--card)] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Flag className="w-4 h-4 text-[var(--bad)]" />
              <h3 className="text-sm font-semibold text-[var(--ink)]">
                Báo lỗi từ độc giả (
                {readerReports.filter((r) => r.status === 'open').length} chờ xử lý)
              </h3>
            </div>
            {readerReports.some((r) => r.status === 'resolved') && (
              <button
                type="button"
                onClick={() => setShowResolvedReports((v) => !v)}
                className="text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                {showResolvedReports ? 'Ẩn đã xử lý' : 'Xem cả đã xử lý'}
              </button>
            )}
          </div>
          <div className="divide-y divide-[var(--line)] max-h-64 overflow-y-auto pr-1">
            {readerReports
              .filter((r) => showResolvedReports || r.status === 'open')
              .map((rpt) => (
                <div
                  key={rpt.id}
                  className={`py-2.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2 ${
                    rpt.status === 'resolved' ? 'opacity-65' : ''
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-[var(--ink)] truncate">
                        {rpt.novelTitle} · Ch.{rpt.chapterNumber}
                      </span>
                      <span className="text-[11px] font-medium text-[var(--bad)]">
                        {REPORT_CATEGORY_LABEL[rpt.category]}
                      </span>
                      <span className="text-[10.5px] text-[var(--muted)] tabular-nums">
                        {new Date(rpt.createdAt).toLocaleString('vi-VN')}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--ink-2)] italic line-clamp-2">
                      “{rpt.excerpt}”
                    </p>
                    {rpt.note && (
                      <p className="text-xs text-[var(--muted)]">Ghi chú: {rpt.note}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectChapter(rpt.novelId, rpt.chapterId)}
                      className="h-7 px-2.5 rounded-md border border-[var(--line-2)] text-[11px] font-medium text-[var(--ink)] hover:bg-[var(--card-2)] cursor-pointer"
                    >
                      Mở chương
                    </button>
                    {rpt.status === 'open' && (
                      <button
                        type="button"
                        onClick={() => setReaderReports(resolveTranslationReport(rpt.id))}
                        className="inline-flex items-center gap-1 h-7 px-2.5 rounded-md bg-[var(--accent)] text-[var(--accent-ink)] text-[11px] font-semibold hover:opacity-90 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Đã sửa</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setReaderReports(deleteTranslationReport(rpt.id))}
                      title="Xóa báo lỗi"
                      className="h-7 w-7 rounded-md flex items-center justify-center text-[var(--muted)] hover:text-[var(--bad)] hover:bg-[var(--bad)]/10 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </section>
      )}

      {showQaPanel && qaReport && (
        <section className="rounded-xl border border-[var(--line)] bg-[var(--card)] dark:bg-[#111412] p-4 sm:p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-[var(--accent-text)]" />
              <h3 className="text-sm font-semibold text-[var(--ink)]">
                Báo cáo QA ({qaReport.scannedChapters} chương · {qaReport.issues.length} cảnh báo)
              </h3>
            </div>
            <button
              type="button"
              onClick={() => setShowQaPanel(false)}
              className="inline-flex items-center gap-1 text-xs text-[var(--muted)] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              <span>Đóng</span>
            </button>
          </div>

          <div className="flex flex-wrap gap-2 text-[11px]">
            {(Object.keys(QA_TYPE_LABELS) as Array<keyof typeof QA_TYPE_LABELS>).map((typeKey) => {
              const count = qaReport.countsByType[typeKey];
              if (count === 0) return null;
              return (
                <span
                  key={typeKey}
                  className="px-2.5 py-1 rounded-md border border-[var(--line)] bg-[var(--card-2)] dark:bg-[#161A18] text-[var(--ink)] tabular-nums"
                >
                  {QA_TYPE_LABELS[typeKey]}: <strong>{count}</strong>
                </span>
              );
            })}
            {qaReport.issues.length === 0 && (
              <span className="text-xs text-[var(--accent-text)]">
                Không phát hiện dấu hiệu cụt đoạn, lặp đoạn, rò rỉ lời dẫn AI, sót Hán tự, ngoặc 「」/【】 hay lệch từ điển trong dải chương này.
              </span>
            )}
          </div>

          {(() => {
            const cjkMetaRe = /[\u4E00-\u9FFF\u3400-\u4DBF]/;
            const titleHasHz = cjkMetaRe.test(novel.title || '');
            const synHasHz = cjkMetaRe.test(novel.synopsis || '');
            const chTitleHz = novel.chapters.filter((c) => cjkMetaRe.test(c.title || '')).length;
            if (!titleHasHz && !synHasHz && chTitleHz === 0) return null;
            return (
              <div className="px-3 py-2 rounded-lg border border-[#B45309]/40 bg-[#FEF3C7]/45 dark:bg-[#451A03]/25 text-[11px] text-[#92400E] dark:text-[#FCD34D]">
                Rà soát metadata:{' '}
                {[
                  titleHasHz ? 'Tên truyện còn Hán tự' : null,
                  synHasHz ? 'Tóm tắt còn Hán tự' : null,
                  chTitleHz > 0 ? `${chTitleHz} tên chương còn Hán tự` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            );
          })()}

          {qaReport.issues.length > 0 && (
            <div className="max-h-56 overflow-y-auto divide-y divide-[#E5DFD3] dark:divide-[#242826] border border-[var(--line)] rounded-lg">
              {[...qaReport.issues]
                .sort((a, b) => (a.severity === b.severity ? a.chapterNumber - b.chapterNumber : a.severity === 'high' ? -1 : 1))
                .slice(0, 80)
                .map((issue) => (
                <button
                  key={issue.id}
                  type="button"
                  onClick={() => {
                    onSelectChapter(novel.id, issue.chapterId);
                    setFocusedIssue(null);
                    setRightPaneMode('bilingual');
                  }}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-[#F1EDE4]/70 dark:hover:bg-[#1A1F1C] flex flex-wrap items-start justify-between gap-2 cursor-pointer"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span
                        className={`font-semibold ${
                          issue.severity === 'high'
                            ? 'text-[var(--bad)]'
                            : 'text-[#8C6D3F] dark:text-[#D4AF6A]'
                        }`}
                      >
                        [{QA_TYPE_LABELS[issue.type]}]
                      </span>
                      <span className="font-medium text-[var(--ink)] truncate">
                        {formatChapterLabel(issue.chapterNumber, issue.chapterTitle)}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#57524C] dark:text-[#9D978E]">
                      {issue.summary}
                    </p>
                    {issue.snippet && (
                      <p className="text-[11px] text-[#6B655E] dark:text-[#8E887E] italic truncate max-w-2xl">
                        “{issue.snippet}”
                      </p>
                    )}
                  </div>
                  <span className="text-[11px] text-[var(--accent-text)] shrink-0">
                    Mở song ngữ →
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 2-Column Precision Split: Left Selectable Multi-Chapter Issue List / Right Context & Manuscript */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Multi-Chapter Flagged Checklist */}
        <section className="lg:col-span-6 rounded-xl border border-[var(--line)] bg-[var(--card)] dark:bg-[#111412] overflow-hidden flex flex-col max-h-[780px]">
          <div className="px-5 py-3.5 border-b border-[var(--line)] bg-[var(--card-2)] dark:bg-[#161A18] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--ink)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  disabled={filteredIssues.length === 0}
                  className="rounded accent-[var(--accent)]"
                />
                <span className="tabular-nums">
                  Chọn tất cả ({filteredIssues.length} lỗi)
                </span>
              </label>

              <span className="text-[11px] text-[var(--muted)] tabular-nums">
                Đã tick: {selectedIds.size} vị trí ({selectedParagraphUnits.length} đoạn)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-md bg-[var(--card-2)] dark:bg-[#1F2421]">
                {(
                  [
                    { id: 'all', label: 'Tất cả' },
                    { id: 'hanzi', label: 'Hán tự' },
                    { id: 'parenthetical_note', label: 'Ngoặc ()' },
                    {
                      id: 'signature',
                      label:
                        rangeScan.stats.signatureCount > 0
                          ? `Chữ ký (${rangeScan.stats.signatureCount})`
                          : 'Chữ ký',
                    },
                    ...(committedRange.includePunct || rangeScan.stats.punctCount > 0
                      ? ([{ id: 'punctuation', label: 'Dấu câu' }] as const)
                      : []),
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setKindFilter(f.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap tabular-nums cursor-pointer ${
                      kindFilter === f.id
                        ? 'bg-[var(--card)] dark:bg-[#2A302C] text-[var(--ink)]'
                        : 'text-[var(--muted)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Lọc theo chữ hoặc tên chương..."
                className="flex-1 min-w-[140px] px-2.5 py-1 text-xs rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
              />
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain [contain:layout_paint_style] divide-y divide-[#E5DFD3] dark:divide-[#242826]">
            {filteredIssues.length === 0 ? (
              <div className="py-16 px-6 text-center space-y-2">
                <p className="font-display text-2xl font-semibold text-[var(--accent-text)]">
                  {kindFilter === 'signature'
                    ? 'Không có chữ ký website nào'
                    : 'Dải chương đã sạch Hán tự'}
                </p>
                <p className="text-xs text-[var(--muted)]">
                  {kindFilter === 'signature'
                    ? 'Không phát hiện dòng chữ ký, tên miền hoặc câu mời đọc quảng cáo nào trong dải chương đã chọn.'
                    : 'Không tìm thấy chữ Trung Quốc, chữ ký website hay dấu câu CJK nào còn sót trong dải chương đã chọn.'}
                </p>
              </div>
            ) : (
              filteredIssues.slice(0, visibleIssueLimit).map((issue, idx) => {
                const isChecked = selectedIds.has(issue.id);
                const isFocused = focusedIssue?.id === issue.id;
                const isFixingThis = singleFixingId === issue.id;
                const draftVal = drafts[issue.id] ?? '';

                return (
                  <div
                    key={issue.id}
                    className={`p-4 space-y-2.5 [content-visibility:auto] [contain-intrinsic-size:auto_136px] ${
                      isFocused
                        ? 'bg-[#F3EFE6] dark:bg-[#1A1F1C]'
                        : 'hover:bg-[#F7F4EE]/60 dark:hover:bg-[#151917]'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleSelectIssue(issue.id)}
                        aria-label={`Chọn lỗi ${issue.text} tại ${issue.chapterTitle}`}
                        className="mt-1 rounded accent-[var(--accent)] cursor-pointer"
                      />

                      <div className="flex-1 min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => focusIssueInPane(issue)}
                            className="text-left group cursor-pointer"
                          >
                            <div
                              title={formatChapterLabel(issue.chapterNumber, issue.chapterTitle)}
                              className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--muted)] tabular-nums"
                            >
                              <span>#{String(idx + 1).padStart(2, '0')}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[var(--ink)]">
                                Chương {issue.chapterNumber}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[var(--ink)]">
                                Đoạn {issue.paragraphNumber}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{getKindLabel(issue.kind)}</span>
                            </div>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {issue.kind === 'signature' ? (
                              <button
                                type="button"
                                onClick={() => deleteSignatureIssues([issue])}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md border border-[#9A3412]/35 text-[#9A3412] dark:text-[#E07A5F] hover:bg-[#9A3412]/10 whitespace-nowrap cursor-pointer"
                                title="Xóa bỏ sạch dòng/đoạn chữ ký website này"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Xóa chữ ký</span>
                              </button>
                            ) : (
                              <>
                                <button
                                  type="button"
                                  disabled={isFixingThis || Boolean(batchProgress)}
                                  onClick={() => handleSingleAISuggestRepair(issue)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[var(--accent)]/10 text-[#2C5E4F]   hover:bg-[var(--accent)]/20 disabled:opacity-50 whitespace-nowrap cursor-pointer"
                                  title="AI đọc đoạn trước + đoạn này + đoạn sau rồi dịch lại sạch đoạn có lỗi"
                                >
                                  {isFixingThis ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Wand2 className="w-3 h-3" />
                                  )}
                                  <span>AI Sửa đoạn</span>
                                </button>
                                {issue.kind === 'parenthetical_note' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleManualReplaceSingle(
                                        issue,
                                        extractHanziBeforeRoundParen(issue.text)
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-[#9A3412]/35 text-[#9A3412] dark:text-[#E07A5F] hover:bg-[#9A3412]/10 whitespace-nowrap cursor-pointer"
                                    title="Xóa phần ngoặc tròn giải thích, chỉ giữ lại chữ Hán để dịch bình thường"
                                  >
                                    <Eraser className="w-3 h-3" />
                                    <span>Bỏ ngoặc ()</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleManualReplaceSingle(
                                      issue,
                                      issue.kind === 'parenthetical_note'
                                        ? extractHanziBeforeRoundParen(issue.text)
                                        : ''
                                    )
                                  }
                                  className="p-1 text-[#78716C] hover:text-[#9A3412] dark:hover:text-[#E07A5F] cursor-pointer"
                                  title={
                                    issue.kind === 'parenthetical_note'
                                      ? 'Xóa ngoặc tròn giải thích và giữ lại chữ Hán'
                                      : 'Xóa bỏ nhanh cụm này'
                                  }
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => focusIssueInPane(issue)}
                          className="block text-left cursor-pointer"
                        >
                          <div
                            className={`text-base font-semibold hover:underline break-words ${
                              issue.kind === 'signature'
                                ? 'text-[#334155] dark:text-[#CBD5E1]'
                                : 'text-[#9A3412] dark:text-[#E07A5F]'
                            }`}
                          >
                            {issue.text}
                          </div>
                          <p className="text-xs text-[#57524C] dark:text-[#9D978E] leading-relaxed mt-0.5">
                            ...{issue.contextBefore}
                            <strong
                              className={`font-semibold px-0.5 ${
                                issue.kind === 'signature'
                                  ? 'text-[#334155] dark:text-[#CBD5E1]'
                                  : 'text-[#9A3412] dark:text-[#E07A5F]'
                              }`}
                            >
                              [{issue.text}]
                            </strong>
                            {issue.contextAfter}...
                          </p>
                        </button>

                        {/* Manual quick-replace bar (hidden for signature items since deletion is primary) */}
                        {issue.kind !== 'signature' && (
                          <div className="flex items-center gap-1.5 pt-1">
                            <input
                              type="text"
                              value={draftVal}
                              onChange={(e) =>
                                setDrafts((prev) => ({ ...prev, [issue.id]: e.target.value }))
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleManualReplaceSingle(issue, draftVal);
                                }
                              }}
                              placeholder={
                                issue.kind === 'parenthetical_note'
                                  ? `Nhập bản dịch thay thế, hoặc bấm "Bỏ ngoặc ()" để giữ "${extractHanziBeforeRoundParen(issue.text)}"...`
                                  : 'Hoặc nhập tay từ thay thế nhanh...'
                              }
                              className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded-md border border-[var(--line-2)] bg-[var(--page)] text-[var(--ink)]"
                            />
                            <button
                              type="button"
                              onClick={() => handleManualReplaceSingle(issue, draftVal)}
                              className="px-2.5 py-1 text-xs font-medium rounded-md border border-[var(--line-2)] text-[var(--ink)] hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Thay
                            </button>
                            <button
                              type="button"
                              onClick={() => handleManualReplaceAllInChapter(issue, draftVal)}
                              className="px-2 py-1 text-[11px] font-medium rounded-md border border-[var(--line-2)] text-[var(--muted)] hover:text-[#1C1917] whitespace-nowrap shrink-0 cursor-pointer"
                              title="Thay toàn bộ cụm này trong chương"
                            >
                              Cả chương
                            </button>
                            {issue.kind === 'hanzi' && draftVal.trim() && (
                              <button
                                type="button"
                                onClick={() => {
                                  onAddGlossaryEntry(issue.text, draftVal.trim());
                                  setNotice(
                                    `Đã lưu "${issue.text} = ${draftVal.trim()}" vào Từ điển.`
                                  );
                                }}
                                className="px-2 py-1 text-[11px] rounded-md border border-[var(--line-2)] text-[var(--accent-text)] whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                + Từ điển
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
            {filteredIssues.length > visibleIssueLimit && (
              <div className="px-4 py-3 text-center bg-[var(--card-2)]/60">
                <button
                  type="button"
                  onClick={() => setVisibleIssueLimit((prev) => prev + 120)}
                  className="px-4 py-1.5 text-xs font-medium rounded-md border border-[var(--line-2)] bg-[var(--card)] dark:bg-[#161A18] text-[var(--accent-text)] hover:bg-[#F1EDE4] dark:hover:bg-[#1E2320] cursor-pointer"
                >
                  Hiển thị thêm ({filteredIssues.length - visibleIssueLimit} lỗi còn lại)
                </button>
              </div>
            )}
          </div>
        </section>

        {/* Right Column: Focused Context (Prev / Target / Next) & Full Chapter Manuscript */}
        <section className="lg:col-span-6 rounded-xl border border-[var(--line)] bg-[var(--card)] dark:bg-[#111412] overflow-hidden flex flex-col max-h-[780px]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-[var(--line)] bg-[var(--card-2)] dark:bg-[#161A18]">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[var(--ink)] truncate">
                {inspectedChapter
                  ? formatChapterLabel(inspectedChapter.number, inspectedChapter.title)
                  : 'Bản thảo chương'}
              </div>
              {focusedIssue && (
                <div className="text-[11px] text-[var(--muted)] tabular-nums">
                  Đang xem Chương {focusedIssue.chapterNumber} · Đoạn {focusedIssue.paragraphNumber}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-md bg-[var(--card-2)] dark:bg-[#1F2421]">
                <button
                  type="button"
                  onClick={() => setRightPaneMode('highlighted')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    rightPaneMode === 'highlighted'
                      ? 'bg-[var(--card)] dark:bg-[#2A302C] text-[var(--ink)]'
                      : 'text-[var(--muted)]'
                  }`}
                >
                  Đánh dấu
                </button>
                <button
                  type="button"
                  onClick={() => setRightPaneMode('context_3')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    rightPaneMode === 'context_3'
                      ? 'bg-[var(--card)] dark:bg-[#2A302C] text-[var(--ink)]'
                      : 'text-[var(--muted)]'
                  }`}
                >
                  Ngữ cảnh 3 đoạn
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingBilingualIdx(null);
                    setRightPaneMode('bilingual');
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    rightPaneMode === 'bilingual'
                      ? 'bg-[var(--card)] dark:bg-[#2A302C] text-[var(--ink)]'
                      : 'text-[var(--muted)]'
                  }`}
                >
                  <Columns2 className="w-3 h-3" />
                  <span>Song ngữ</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRightPaneMode('raw_edit')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    rightPaneMode === 'raw_edit'
                      ? 'bg-[var(--card)] dark:bg-[#2A302C] text-[var(--ink)]'
                      : 'text-[var(--muted)]'
                  }`}
                >
                  Sửa trực tiếp
                </button>
              </div>

              <button
                type="button"
                onClick={handleCopyInspected}
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent-text)] hover:underline cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Đã chép' : 'Chép'}</span>
              </button>
            </div>
          </div>

          <div className="p-6 flex-1 min-h-0 overflow-y-auto overscroll-contain [contain:layout_paint_style]">
            {rightPaneMode === 'context_3' ? (
              focusedIssue ? (
                <div className="space-y-6">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-[var(--muted)]">
                      Đoạn trước (Ngữ cảnh dẫn)
                    </div>
                    <p className="p-4 rounded-lg border border-[var(--line)] bg-[#F7F4EE]/60 dark:bg-[#151917] font-display text-[17px] leading-relaxed text-[#57524C] dark:text-[#9D978E]">
                      {focusedIssue.prevParagraph || '(Đây là đoạn mở đầu của chương)'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-[#9A3412] dark:text-[#E07A5F] tabular-nums">
                        Chương {focusedIssue.chapterNumber} · Đoạn {focusedIssue.paragraphNumber} (Đoạn có lỗi AI sẽ dịch lại)
                      </span>
                      <button
                        type="button"
                        onClick={() => handleSingleAISuggestRepair(focusedIssue)}
                        disabled={singleFixingId === focusedIssue.id}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-[var(--accent)] text-[var(--accent-ink)] cursor-pointer"
                      >
                        <Wand2 className="w-3 h-3" />
                        <span>AI Sửa đoạn này</span>
                      </button>
                    </div>
                    <p className="p-4 rounded-lg border border-[#9A3412]/40 dark:border-[#E07A5F]/40 bg-[#9A3412]/5 dark:bg-[#E07A5F]/10 font-display text-[18px] leading-relaxed text-[var(--ink)]">
                      {focusedIssue.paragraphText}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-[var(--muted)]">
                      Đoạn sau (Ngữ cảnh tiếp nối)
                    </div>
                    <p className="p-4 rounded-lg border border-[var(--line)] bg-[#F7F4EE]/60 dark:bg-[#151917] font-display text-[17px] leading-relaxed text-[#57524C] dark:text-[#9D978E]">
                      {focusedIssue.nextParagraph || '(Đây là đoạn cuối của chương)'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="py-16 text-center text-xs text-[var(--muted)]">
                  Nhấn vào một lỗi bất kỳ ở danh sách bên trái để xem đầy đủ 3 đoạn ngữ cảnh (Trước / Lỗi / Sau).
                </div>
              )
            ) : rightPaneMode === 'highlighted' ? (
              highlightedManuscriptNode
            ) : rightPaneMode === 'bilingual' ? (
              (() => {
                if (!inspectedChapter) {
                  return (
                    <div className="py-16 text-center text-xs text-[var(--muted)]">
                      Chưa có chương để đối chiếu song ngữ.
                    </div>
                  );
                }
                const rawParas = (inspectedChapter.rawText || '')
                  .split(/\n+/)
                  .map((p) => p.trim())
                  .filter(Boolean);
                const transParas = (inspectedChapter.translatedText || '')
                  .split(/\n+/)
                  .map((p) => p.trim())
                  .filter(Boolean);
                const maxRows = Math.min(Math.max(rawParas.length, transParas.length), 220);
                if (maxRows === 0) {
                  return (
                    <div className="py-16 text-center text-xs text-[var(--muted)]">
                      Chương này chưa có nội dung gốc hoặc bản dịch.
                    </div>
                  );
                }
                return (
                  <div className="space-y-3">
                    <div className="text-[11px] text-[var(--muted)]">
                      Nhấn vào bất kỳ đoạn tiếng Việt nào để chỉnh sửa nhanh.
                    </div>
                    {Array.from({ length: maxRows }).map((_, idx) => {
                      const rawP = rawParas[idx] || '';
                      const transP = transParas[idx] || '';
                      const isEditing = editingBilingualIdx === idx;
                      return (
                        <div
                          key={`${inspectedChapter.id}-bi-${idx}`}
                          className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 rounded-lg border border-[var(--line)] bg-[#F7F4EE]/50 dark:bg-[#151917] [content-visibility:auto] [contain-intrinsic-size:auto_92px]"
                        >
                          <div className="text-[13px] leading-relaxed text-[#57524C] dark:text-[#9D978E] break-words border-b sm:border-b-0 sm:border-r border-[var(--line)] pb-2 sm:pb-0 sm:pr-3">
                            <span className="text-[10px] font-mono-code text-[#8E887E] mr-1.5 tabular-nums">
                              #{idx + 1}
                            </span>
                            {rawP || <span className="italic opacity-60">(trống)</span>}
                          </div>
                          <div>
                            {isEditing ? (
                              <div className="space-y-2">
                                <textarea
                                  value={bilingualDraft}
                                  onChange={(e) => setBilingualDraft(e.target.value)}
                                  rows={3}
                                  autoFocus
                                  className="w-full p-2 text-sm rounded border border-[#2C5E4F] bg-[var(--page)] text-[var(--ink)] focus:outline-none"
                                />
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleSaveBilingualParagraph(idx)}
                                    className="px-2.5 py-1 text-[11px] font-medium rounded bg-[var(--accent)] text-[var(--accent-ink)] cursor-pointer"
                                  >
                                    Lưu đoạn
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingBilingualIdx(null);
                                      setBilingualDraft('');
                                    }}
                                    className="px-2.5 py-1 text-[11px] rounded border border-[var(--line-2)] text-[var(--muted)] cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingBilingualIdx(idx);
                                  setBilingualDraft(transP);
                                }}
                                className="w-full text-left font-display text-[16px] leading-relaxed text-[var(--ink)] hover:bg-[#EFEAE0]/60 dark:hover:bg-[#1E2320] rounded px-1 -mx-1 transition-colors cursor-text break-words"
                              >
                                {transP || (
                                  <span className="italic text-xs text-[#8E887E]">
                                    (Nhấn để nhập bản dịch cho đoạn này)
                                  </span>
                                )}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                );
              })()
            ) : inspectedChapter ? (
              <DirectChapterEditor
                novelId={novel.id}
                chapterId={inspectedChapter.id}
                target={committedRange.target}
                value={inspectedText}
                onCommit={onUpdateChapterText}
              />
            ) : null}
          </div>
        </section>
      </div>

      {showSnapshotsModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowSnapshotsModal(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-[var(--line)] bg-[var(--card)] dark:bg-[#111412] p-5 space-y-4 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-[var(--accent-text)]" />
                <h3 className="text-sm font-semibold text-[var(--ink)]">
                  Bản lưu Hoàn tác — {novel.title}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowSnapshotsModal(false)}
                className="p-1 rounded hover:bg-[var(--card-2)] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {snapshotsList.length === 0 ? (
              <p className="text-xs text-[var(--muted)] py-6 text-center">
                Chưa có bản lưu nào cho bộ truyện này. Hệ thống sẽ tự lưu mỗi khi bạn thực hiện chỉnh sửa hàng loạt.
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto divide-y divide-[#E5DFD3] dark:divide-[#242826] border border-[var(--line)] rounded-lg">
                {snapshotsList.map((snap) => (
                  <div
                    key={snap.id}
                    className="px-3.5 py-3 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-medium text-[var(--ink)] truncate">
                        {snap.label}
                      </div>
                      <div className="text-[11px] text-[var(--muted)] tabular-nums">
                        {formatSnapshotTime(snap.createdAt)} · {snap.chapterCount} chương ·{' '}
                        {snap.target === 'translated' ? 'Bản dịch' : 'Bản gốc'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRestoreSnapshot(snap)}
                        className="px-2.5 py-1 text-[11px] font-medium rounded bg-[var(--accent)] text-[var(--accent-ink)] hover:bg-[var(--accent-hi)] cursor-pointer"
                      >
                        Khôi phục
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSnapshot(snap.id)}
                        aria-label="Xóa bản lưu"
                        className="p-1.5 rounded text-[#6B655E] hover:text-[#9A3412] cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export const HanziAuditorView = React.memo(
  HanziAuditorViewInner,
  (prev, next) => !prev.isActive && !next.isActive
);
