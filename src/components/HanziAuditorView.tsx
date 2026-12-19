import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookMarked,
  Check,
  CloudUpload,
  Copy,
  Eraser,
  Loader2,
  Search,
  Sparkles,
  Square,
  Trash2,
  Wand2,
} from 'lucide-react';
import type { AIConfig, GlossaryEntry, Novel, RangeAuditIssue } from '../types/xianxia';
import {
  applyGlossaryToText,
  extractHanziBeforeRoundParen,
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
  glossary: GlossaryEntry[];
  onAddGlossaryEntry: (hanzi: string, vietnamese: string) => void;
  aiConfig: AIConfig;
  onKeyAttempts: (attempts: KeyAttemptLog[]) => void;
  onSyncNovel?: (novelId: string) => void;
}

export const HanziAuditorView: React.FC<HanziAuditorViewProps> = ({
  novels,
  activeNovelId,
  activeChapterId,
  onSelectChapter,
  onUpdateChapterText,
  glossary,
  onAddGlossaryEntry,
  aiConfig,
  onKeyAttempts,
  onSyncNovel,
}) => {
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
  const [rightPaneMode, setRightPaneMode] = useState<'context_3' | 'highlighted' | 'raw_edit'>('highlighted');

  // Manual quick replacements keyed by issue.id
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [singleFixingId, setSingleFixingId] = useState<string | null>(null);
  const [autoFixAllMode, setAutoFixAllMode] = useState<'local_only' | 'local_and_ai'>('local_and_ai');
  const [batchProgress, setBatchProgress] = useState<{
    running: boolean;
    done: number;
    total: number;
    currentLabel: string;
    reducedChars?: number;
    repairedParagraphs?: number;
    isWholeBook?: boolean;
  } | null>(null);
  const cancelBatchRef = useRef(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const matchRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  // Run multi-chapter range scan over committed range
  const rangeScan = useMemo(() => {
    if (!novel) {
      return {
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
      };
    }
    return scanChapterRange(
      novel,
      committedRange.fromIdx,
      committedRange.toIdx,
      committedRange.target,
      committedRange.includePunct,
      scopedGlossary
    );
  }, [novel, committedRange, scopedGlossary]);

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

  const inspectedScan = useMemo(() => {
    return scanLeftoverHanzi(inspectedText, committedRange.includePunct, scopedGlossary);
  }, [inspectedText, committedRange.includePunct, scopedGlossary]);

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

  const formatChapterLabel = (chapterNumber: number, chapterTitle: string): string => {
    const clean = chapterTitle.trim();
    if (!clean) return `Chương ${chapterNumber}`;
    if (/^chương\s*\d+/i.test(clean)) return clean;
    return `Chương ${chapterNumber}: ${clean}`;
  };

  if (!novel || novel.chapters.length === 0) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-20 text-center">
        <p className="font-display text-2xl text-[#1C1917] dark:text-[#EAE6DF]">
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

  const chaptersWithHanziInNovel = useMemo(() => {
    if (!novel) return [];
    const list: Array<{ id: string; number: number; title: string; leftoverCount: number }> = [];
    for (const ch of novel.chapters) {
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      if (!text.trim()) continue;
      const hanziMatches = scanLeftoverHanzi(text, false, scopedGlossary).matches.filter(
        (m) => m.kind === 'hanzi' || m.kind === 'parenthetical_note'
      );
      if (hanziMatches.length > 0) {
        const totalChars = hanziMatches.reduce((sum, m) => sum + m.text.length, 0);
        list.push({ id: ch.id, number: ch.number, title: ch.title, leftoverCount: totalChars });
      }
    }
    return list;
  }, [novel, committedRange.target, scopedGlossary]);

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
    latestNovelSnapshot: Novel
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
    onUpdateChapterText(latestNovelSnapshot.id, ch.id, committedRange.target, updatedChapterText);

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
    setBatchProgress({
      running: true,
      done: 0,
      total: selectedParagraphUnits.length,
      currentLabel: '',
    });

    let workingNovel = novel;
    let successCount = 0;

    try {
      for (let i = 0; i < selectedParagraphUnits.length; i++) {
        if (cancelBatchRef.current) {
          setNotice(
            `Đã dừng theo yêu cầu. Hoàn tất sửa ${successCount}/${selectedParagraphUnits.length} đoạn.`
          );
          break;
        }
        const unit = selectedParagraphUnits[i];
        setBatchProgress({
          running: true,
          done: i,
          total: selectedParagraphUnits.length,
          currentLabel: `Chương ${unit.chapterNumber} · Đoạn ${unit.paragraphNumber}`,
        });

        workingNovel = await repairParagraphWithAI(
          unit.chapterId,
          unit.paragraphIndex,
          workingNovel
        );
        successCount++;
      }

      if (!cancelBatchRef.current) {
        setSelectedIds(new Set());
        setNotice(
          `Hoàn tất! AI đã đọc ngữ cảnh trước/sau và sửa sạch ${successCount} đoạn bị sót chữ Trung Quốc.`
        );
      }
    } catch (err) {
      setErrorMsg(
        `Đã sửa ${successCount}/${selectedParagraphUnits.length} đoạn thì gặp lỗi: ${
          err instanceof Error ? err.message : 'Lỗi không xác định'
        }`
      );
    } finally {
      setBatchProgress(null);
    }
  };

  // Auto-fix leftover Hanzi across all affected chapters in the novel
  const handleAutoFixAllChapters = async () => {
    if (!novel) return;
    if (chaptersWithHanziInNovel.length === 0) {
      setNotice('Không còn chương nào bị sót Hán tự để tự sửa.');
      return;
    }

    cancelBatchRef.current = false;
    setErrorMsg(null);
    setNotice(null);

    const countHanziChars = (txt: string) =>
      scanLeftoverHanzi(txt, false, scopedGlossary)
        .matches.filter((m) => m.kind === 'hanzi' || m.kind === 'parenthetical_note')
        .reduce((sum, m) => sum + m.text.length, 0);

    let workingNovel = novel;
    let changedChapters = 0;
    let totalReducedChars = 0;
    let totalAiParagraphs = 0;
    const totalChapters = chaptersWithHanziInNovel.length;

    setBatchProgress({
      running: true,
      done: 0,
      total: totalChapters,
      currentLabel: '',
      reducedChars: 0,
      repairedParagraphs: 0,
      isWholeBook: true,
    });

    try {
      for (let idx = 0; idx < totalChapters; idx++) {
        if (cancelBatchRef.current) {
          setNotice(
            `Đã dừng sau ${idx}/${totalChapters} chương · Đã giảm ${totalReducedChars} Hán tự sót${
              totalAiParagraphs > 0 ? ` · AI sửa ${totalAiParagraphs} đoạn` : ''
            }.`
          );
          break;
        }

        const targetMeta = chaptersWithHanziInNovel[idx];
        const ch = workingNovel.chapters.find((c) => c.id === targetMeta.id);
        if (!ch) continue;

        const originalText = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
        const beforeChars = countHanziChars(originalText);

        setBatchProgress({
          running: true,
          done: idx,
          total: totalChapters,
          currentLabel: `Chương ${targetMeta.number}: lọc ngoặc chú thích`,
          reducedChars: totalReducedChars,
          repairedParagraphs: totalAiParagraphs,
          isWholeBook: true,
        });

        let localCleaned = stripParentheticalHanziNotes(originalText);
        if (committedRange.target === 'translated') {
          localCleaned = normalizeCjkPunctuation(localCleaned);
        }

        let chapterChanged = false;
        if (localCleaned !== originalText) {
          chapterChanged = true;
          onUpdateChapterText(workingNovel.id, ch.id, committedRange.target, localCleaned);
          workingNovel = {
            ...workingNovel,
            chapters: workingNovel.chapters.map((c) =>
              c.id === ch.id
                ? committedRange.target === 'translated'
                  ? { ...c, translatedText: localCleaned }
                  : { ...c, rawText: localCleaned }
                : c
            ),
          };
        }

        let afterChars = countHanziChars(localCleaned);

        if (autoFixAllMode === 'local_and_ai' && afterChars > 0) {
          const lines = localCleaned.split('\n');
          const paragraphIndices: number[] = [];
          lines.forEach((line, lineIdx) => {
            if (
              line.trim() &&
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
              currentLabel: `Chương ${targetMeta.number} · AI sửa đoạn ${pPos + 1}/${paragraphIndices.length}`,
              reducedChars: totalReducedChars,
              repairedParagraphs: totalAiParagraphs,
              isWholeBook: true,
            });
            workingNovel = await repairParagraphWithAI(ch.id, pIdx, workingNovel);
            totalAiParagraphs++;
            chapterChanged = true;
          }

          const refreshedCh = workingNovel.chapters.find((c) => c.id === ch.id);
          const refreshedText = refreshedCh
            ? committedRange.target === 'translated'
              ? refreshedCh.translatedText
              : refreshedCh.rawText
            : localCleaned;
          afterChars = countHanziChars(refreshedText);
        }

        const delta = Math.max(0, beforeChars - afterChars);
        totalReducedChars += delta;
        if (chapterChanged) changedChapters++;

        setBatchProgress({
          running: true,
          done: idx + 1,
          total: totalChapters,
          currentLabel: `Hoàn tất Chương ${targetMeta.number}`,
          reducedChars: totalReducedChars,
          repairedParagraphs: totalAiParagraphs,
          isWholeBook: true,
        });
      }

      if (!cancelBatchRef.current) {
        setNotice(
          `Hoàn tất tự sửa ${changedChapters}/${totalChapters} chương · Đã giảm ${totalReducedChars} Hán tự sót${
            totalAiParagraphs > 0 ? ` · AI vá ${totalAiParagraphs} đoạn` : ''
          }.`
        );
      }
    } catch (err) {
      setErrorMsg(
        `Đã xử lý ${changedChapters}/${totalChapters} chương (giảm ${totalReducedChars} Hán tự) thì gặp lỗi: ${
          err instanceof Error ? err.message : 'Lỗi không xác định'
        }`
      );
    } finally {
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

  // Bulk punctuation normalization across the entire committed chapter range
  const handleNormalizePunctuationRange = () => {
    let changedChapters = 0;
    const startIdx = Math.min(committedRange.fromIdx, committedRange.toIdx);
    const endIdx = Math.max(committedRange.fromIdx, committedRange.toIdx);
    for (let i = startIdx; i <= endIdx; i++) {
      const ch = novel.chapters[i];
      if (!ch) continue;
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      const next = normalizeCjkPunctuation(text);
      if (next !== text) {
        onUpdateChapterText(novel.id, ch.id, committedRange.target, next);
        changedChapters++;
      }
    }
    setNotice(
      changedChapters > 0
        ? `Đã chuẩn hóa dấu câu Trung → Việt trên ${changedChapters} chương.`
        : 'Không còn dấu câu Trung Quốc nào trong dải chương này.'
    );
  };

  // Bulk glossary apply across the entire committed chapter range
  const handleApplyGlossaryRange = () => {
    let totalReplaced = 0;
    const startIdx = Math.min(committedRange.fromIdx, committedRange.toIdx);
    const endIdx = Math.max(committedRange.fromIdx, committedRange.toIdx);
    for (let i = startIdx; i <= endIdx; i++) {
      const ch = novel.chapters[i];
      if (!ch) continue;
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      const { updatedText, replacedCount } = applyGlossaryToText(text, scopedGlossary);
      if (replacedCount > 0) {
        onUpdateChapterText(novel.id, ch.id, committedRange.target, updatedText);
        totalReplaced += replacedCount;
      }
    }
    setNotice(
      totalReplaced > 0
        ? `Đã tự động thay ${totalReplaced} cụm Hán tự theo Từ điển trên toàn dải chương.`
        : 'Không có cụm Hán tự nào khớp với Từ điển hiện tại.'
    );
  };

  // Bulk strip round parenthetical notes after Hanzi across range, keeping Hanzi intact for translation
  const handleStripParentheticalRange = () => {
    let changedChapters = 0;
    const startIdx = Math.min(committedRange.fromIdx, committedRange.toIdx);
    const endIdx = Math.max(committedRange.fromIdx, committedRange.toIdx);
    for (let i = startIdx; i <= endIdx; i++) {
      const ch = novel.chapters[i];
      if (!ch) continue;
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      const next = stripParentheticalHanziNotes(text);
      if (next !== text) {
        onUpdateChapterText(novel.id, ch.id, committedRange.target, next);
        changedChapters++;
      }
    }
    setNotice(
      changedChapters > 0
        ? `Đã xóa ngoặc tròn giải thích trên ${changedChapters} chương, giữ lại ký tự Hán để dịch bình thường.`
        : 'Không tìm thấy ngoặc tròn giải thích đi kèm Hán tự nào.'
    );
  };

  // Delete one, selected, or all detected website signature lines/tags cleanly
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

    let changedChapters = 0;
    let deletedCount = 0;
    for (const [chapterId, ranges] of byChapter.entries()) {
      const ch = novel.chapters.find((c) => c.id === chapterId);
      if (!ch) continue;
      const text = committedRange.target === 'translated' ? ch.translatedText : ch.rawText;
      const next = removeSignaturesAtOffsets(text, ranges);
      if (next !== text) {
        onUpdateChapterText(novel.id, ch.id, committedRange.target, next);
        changedChapters++;
        deletedCount += ranges.length;
      }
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

  const renderHighlightedManuscript = () => {
    if (!inspectedText) {
      return (
        <div className="py-16 text-center text-sm text-[#78716C]">
          Chương này chưa có nội dung để hiển thị.
        </div>
      );
    }

    const segments: React.ReactNode[] = [];
    let cursor = 0;
    const focusedLocalId = focusedIssue && focusedIssue.chapterId === inspectedChapter?.id ? focusedIssue.id.split('::')[1] : null;

    for (const match of inspectedScan.matches) {
      if (match.start > cursor) {
        segments.push(<span key={`txt-${cursor}`}>{inspectedText.slice(cursor, match.start)}</span>);
      }
      const isSelected = focusedLocalId === match.id;
      const colorCls =
        match.kind === 'signature'
          ? isSelected
            ? 'bg-[#334155] text-[#FBF9F5] dark:bg-[#94A3B8] dark:text-[#0D0F0E] ring-2 ring-[#334155]/40'
            : 'bg-[#334155]/12 text-[#334155] dark:bg-[#94A3B8]/20 dark:text-[#CBD5E1] border-b border-dashed border-[#475569]/60 hover:bg-[#334155]/20'
          : match.kind === 'punctuation'
          ? isSelected
            ? 'bg-[#B45309] text-[#FBF9F5] ring-2 ring-[#B45309]/40'
            : 'bg-[#B45309]/12 text-[#B45309] dark:text-[#FCD34D] border-b border-[#B45309]/40'
          : isSelected
          ? 'bg-[#9A3412] text-[#FBF9F5] dark:bg-[#E07A5F] dark:text-[#0D0F0E] ring-2 ring-[#9A3412]/40'
          : 'bg-[#9A3412]/12 text-[#9A3412] dark:bg-[#E07A5F]/20 dark:text-[#FCA5A5] border-b border-[#9A3412]/50 hover:bg-[#9A3412]/20';

      segments.push(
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
          className={`inline px-1 py-0.5 mx-0.5 rounded-sm font-medium transition-colors cursor-pointer ${colorCls}`}
        >
          {match.text}
        </button>
      );
      cursor = match.end;
    }

    if (cursor < inspectedText.length) {
      segments.push(<span key="txt-end">{inspectedText.slice(cursor)}</span>);
    }

    return (
      <div className="whitespace-pre-wrap font-display text-[19px] leading-[1.9] text-[#26221F] dark:text-[#DDD8CE]">
        {segments}
      </div>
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

  const getKindLabel = (kind: RangeAuditIssue['kind']) => {
    if (kind === 'signature') return 'Chữ ký website';
    if (kind === 'parenthetical_note') return 'Hán tự + ngoặc ()';
    if (kind === 'hanzi') return 'Chữ Hán sót';
    return 'Dấu câu CJK';
  };

  return (
    <div className="mx-auto max-w-[1440px] px-4 sm:px-7 py-6 sm:py-8 space-y-6">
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
              <label className="block text-[11px] font-medium text-[#6B655E] dark:text-[#9D978E] mb-1">
                Từ chương
              </label>
              <select
                value={fromChapterIdx}
                onChange={(e) => setFromChapterIdx(Number(e.target.value))}
                className="px-3 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF] max-w-[220px]"
              >
                {novel.chapters.map((c, idx) => (
                  <option key={c.id} value={idx}>
                    {formatChapterLabel(c.number, c.title)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#6B655E] dark:text-[#9D978E] mb-1">
                Đến chương
              </label>
              <select
                value={toChapterIdx}
                onChange={(e) => setToChapterIdx(Number(e.target.value))}
                className="px-3 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF] max-w-[220px]"
              >
                {novel.chapters.map((c, idx) => (
                  <option key={c.id} value={idx}>
                    {formatChapterLabel(c.number, c.title)}
                  </option>
                ))}
              </select>
            </div>

            <div className="inline-flex items-center p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#1C201E]">
              <button
                type="button"
                onClick={() => setScanTarget('translated')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scanTarget === 'translated'
                    ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                Bản Dịch
              </button>
              <button
                type="button"
                onClick={() => setScanTarget('raw')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  scanTarget === 'raw'
                    ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                Bản Gốc (Raw)
              </button>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[#57524C] dark:text-[#A8A29B] pb-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includePunctuation}
                onChange={(e) => setIncludePunctuation(e.target.checked)}
                className="rounded accent-[#2C5E4F]"
              />
              <span>Quét thêm dấu câu Trung (。、「」【】)</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleQuickPreset('current')}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] cursor-pointer"
            >
              Chỉ chương đang mở
            </button>
            <button
              type="button"
              onClick={() => handleQuickPreset('all')}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] cursor-pointer"
            >
              Cả bộ truyện
            </button>
            <button
              type="button"
              onClick={handleRunRangeScan}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#1C1917] text-[#FBF9F5] hover:bg-[#332E2A] dark:bg-[#EAE6DF] dark:text-[#0D0F0E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Tìm &amp; Rà Soát</span>
            </button>
          </div>
        </div>

        {/* Summary & Batch Action Bar */}
        <div className="pt-3 border-t border-[#E5DFD3] dark:border-[#242826] flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#6B655E] dark:text-[#9D978E] tabular-nums">
            <span>
              Đang rà:{' '}
              <strong className="text-[#1C1917] dark:text-[#EAE6DF]">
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
              <strong className="text-[#1C1917] dark:text-[#EAE6DF]">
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
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#9A3412] dark:text-[#E07A5F] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] whitespace-nowrap cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5 text-[#9A3412] dark:text-[#E07A5F]" />
                <span>Xóa ngoặc () giữ Hán</span>
              </button>
            )}

            {committedRange.includePunct && (
              <button
                type="button"
                onClick={handleNormalizePunctuationRange}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Chuẩn hóa dấu câu</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleApplyGlossaryRange}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer"
            >
              <BookMarked className="w-3.5 h-3.5" />
              <span>Áp dụng Từ điển</span>
            </button>

            {!batchProgress && chaptersWithHanziInNovel.length > 0 && (
              <div className="inline-flex items-center rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] overflow-hidden shrink-0">
                <select
                  aria-label="Chế độ tự sửa hàng loạt"
                  value={autoFixAllMode}
                  onChange={(e) =>
                    setAutoFixAllMode(e.target.value as 'local_only' | 'local_and_ai')
                  }
                  className="px-2 py-1.5 text-[11px] bg-transparent text-[#57524C] dark:text-[#A8A29B] border-r border-[#E5DFD3] dark:border-[#242826] focus:outline-none cursor-pointer"
                >
                  <option value="local_and_ai">Lọc ngoặc + AI</option>
                  <option value="local_only">Chỉ lọc ngoặc</option>
                </select>
                <button
                  type="button"
                  onClick={() => void handleAutoFixAllChapters()}
                  title="Tự động lọc ngoặc chú thích Hán tự (và gọi AI vá đoạn còn sót nếu bật) cho toàn bộ các chương đang còn Hán tự"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#2C5E4F] dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/10 whitespace-nowrap cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#9A3412] text-[#FBF9F5] cursor-pointer"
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
                className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-40 dark:bg-[#4D8B76] dark:text-[#0D0F0E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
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
        <div className="px-4 py-3 text-xs rounded-lg border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-[#2C5E4F] dark:text-[#6EE7B7] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span className="tabular-nums truncate">
                {batchProgress.isWholeBook ? (
                  <>
                    Đang tự sửa chương {Math.min(batchProgress.done + 1, batchProgress.total)}/
                    {batchProgress.total}: <strong>{batchProgress.currentLabel}</strong>
                  </>
                ) : (
                  <>
                    Đang đọc ngữ cảnh trước/sau và dịch lại đoạn {batchProgress.done + 1}/
                    {batchProgress.total}: <strong>{batchProgress.currentLabel}</strong>
                  </>
                )}
              </span>
            </div>
            {batchProgress.isWholeBook && (
              <span className="font-mono-code tabular-nums text-[11px] shrink-0">
                Giảm {batchProgress.reducedChars ?? 0} Hán tự
                {(batchProgress.repairedParagraphs ?? 0) > 0
                  ? ` · AI ${batchProgress.repairedParagraphs} đoạn`
                  : ''}
              </span>
            )}
          </div>
          <div className="w-full h-1.5 rounded-full bg-[#2C5E4F]/15 overflow-hidden">
            <div
              className="h-full bg-[#2C5E4F] dark:bg-[#6EE7B7] transition-all duration-300"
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
        <div className="px-4 py-2.5 text-xs rounded-lg border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-[#2C5E4F] dark:text-[#6EE7B7]">
          {notice}
        </div>
      )}
      {errorMsg && (
        <div className="px-4 py-2.5 text-xs rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-[#9A3412] dark:text-[#FCA5A5]">
          {errorMsg}
        </div>
      )}

      {/* 2-Column Precision Split: Left Selectable Multi-Chapter Issue List / Right Context & Manuscript */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Multi-Chapter Flagged Checklist */}
        <section className="lg:col-span-6 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#111412] overflow-hidden flex flex-col max-h-[780px]">
          <div className="px-5 py-3.5 border-b border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE] dark:bg-[#161A18] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={allVisibleSelected}
                  onChange={toggleSelectAllVisible}
                  disabled={filteredIssues.length === 0}
                  className="rounded accent-[#2C5E4F]"
                />
                <span className="tabular-nums">
                  Chọn tất cả ({filteredIssues.length} lỗi)
                </span>
              </label>

              <span className="text-[11px] text-[#6B655E] dark:text-[#9D978E] tabular-nums">
                Đã tick: {selectedIds.size} vị trí ({selectedParagraphUnits.length} đoạn)
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1F2421]">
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
                        ? 'bg-[#FBF9F5] dark:bg-[#2A302C] text-[#1C1917] dark:text-[#EAE6DF]'
                        : 'text-[#6B655E] dark:text-[#9D978E]'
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
                className="flex-1 min-w-[140px] px-2.5 py-1 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-[#E5DFD3] dark:divide-[#242826]">
            {filteredIssues.length === 0 ? (
              <div className="py-16 px-6 text-center space-y-2">
                <p className="font-display text-2xl font-semibold text-[#2C5E4F] dark:text-[#4D8B76]">
                  {kindFilter === 'signature'
                    ? 'Không có chữ ký website nào'
                    : 'Dải chương đã sạch Hán tự'}
                </p>
                <p className="text-xs text-[#6B655E] dark:text-[#9D978E]">
                  {kindFilter === 'signature'
                    ? 'Không phát hiện dòng chữ ký, tên miền hoặc câu mời đọc quảng cáo nào trong dải chương đã chọn.'
                    : 'Không tìm thấy chữ Trung Quốc, chữ ký website hay dấu câu CJK nào còn sót trong dải chương đã chọn.'}
                </p>
              </div>
            ) : (
              filteredIssues.map((issue, idx) => {
                const isChecked = selectedIds.has(issue.id);
                const isFocused = focusedIssue?.id === issue.id;
                const isFixingThis = singleFixingId === issue.id;
                const draftVal = drafts[issue.id] ?? '';

                return (
                  <div
                    key={issue.id}
                    className={`p-4 space-y-2.5 transition-colors ${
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
                        className="mt-1 rounded accent-[#2C5E4F] cursor-pointer"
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
                              className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#6B655E] dark:text-[#9D978E] tabular-nums"
                            >
                              <span>#{String(idx + 1).padStart(2, '0')}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                                Chương {issue.chapterNumber}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[#1C1917] dark:text-[#EAE6DF]">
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
                                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#2C5E4F]/10 text-[#2C5E4F] dark:bg-[#4D8B76]/20 dark:text-[#6EE7B7] hover:bg-[#2C5E4F]/20 disabled:opacity-50 whitespace-nowrap cursor-pointer"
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
                              className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                            />
                            <button
                              type="button"
                              onClick={() => handleManualReplaceSingle(issue, draftVal)}
                              className="px-2.5 py-1 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#1C1917] dark:text-[#EAE6DF] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Thay
                            </button>
                            <button
                              type="button"
                              onClick={() => handleManualReplaceAllInChapter(issue, draftVal)}
                              className="px-2 py-1 text-[11px] font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#6B655E] dark:text-[#9D978E] hover:text-[#1C1917] whitespace-nowrap shrink-0 cursor-pointer"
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
                                className="px-2 py-1 text-[11px] rounded-md border border-[#D6CFC2] dark:border-[#2B302E] text-[#2C5E4F] dark:text-[#4D8B76] whitespace-nowrap shrink-0 cursor-pointer"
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
          </div>
        </section>

        {/* Right Column: Focused Context (Prev / Target / Next) & Full Chapter Manuscript */}
        <section className="lg:col-span-6 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5] dark:bg-[#111412] overflow-hidden flex flex-col max-h-[780px]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-b border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE] dark:bg-[#161A18]">
            <div className="min-w-0">
              <div className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF] truncate">
                {inspectedChapter
                  ? formatChapterLabel(inspectedChapter.number, inspectedChapter.title)
                  : 'Bản thảo chương'}
              </div>
              {focusedIssue && (
                <div className="text-[11px] text-[#6B655E] dark:text-[#9D978E] tabular-nums">
                  Đang xem Chương {focusedIssue.chapterNumber} · Đoạn {focusedIssue.paragraphNumber}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex items-center p-0.5 rounded-md bg-[#EFEAE0] dark:bg-[#1F2421]">
                <button
                  type="button"
                  onClick={() => setRightPaneMode('highlighted')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    rightPaneMode === 'highlighted'
                      ? 'bg-[#FBF9F5] dark:bg-[#2A302C] text-[#1C1917] dark:text-[#EAE6DF]'
                      : 'text-[#6B655E] dark:text-[#9D978E]'
                  }`}
                >
                  Đánh dấu
                </button>
                <button
                  type="button"
                  onClick={() => setRightPaneMode('context_3')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    rightPaneMode === 'context_3'
                      ? 'bg-[#FBF9F5] dark:bg-[#2A302C] text-[#1C1917] dark:text-[#EAE6DF]'
                      : 'text-[#6B655E] dark:text-[#9D978E]'
                  }`}
                >
                  Ngữ cảnh 3 đoạn
                </button>
                <button
                  type="button"
                  onClick={() => setRightPaneMode('raw_edit')}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded cursor-pointer ${
                    rightPaneMode === 'raw_edit'
                      ? 'bg-[#FBF9F5] dark:bg-[#2A302C] text-[#1C1917] dark:text-[#EAE6DF]'
                      : 'text-[#6B655E] dark:text-[#9D978E]'
                  }`}
                >
                  Sửa trực tiếp
                </button>
              </div>

              <button
                type="button"
                onClick={handleCopyInspected}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Đã chép' : 'Chép'}</span>
              </button>
            </div>
          </div>

          <div className="p-6 flex-1 overflow-y-auto">
            {rightPaneMode === 'context_3' ? (
              focusedIssue ? (
                <div className="space-y-6">
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-[#6B655E] dark:text-[#9D978E]">
                      Đoạn trước (Ngữ cảnh dẫn)
                    </div>
                    <p className="p-4 rounded-lg border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#151917] font-display text-[17px] leading-relaxed text-[#57524C] dark:text-[#9D978E]">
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
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] cursor-pointer"
                      >
                        <Wand2 className="w-3 h-3" />
                        <span>AI Sửa đoạn này</span>
                      </button>
                    </div>
                    <p className="p-4 rounded-lg border border-[#9A3412]/40 dark:border-[#E07A5F]/40 bg-[#9A3412]/5 dark:bg-[#E07A5F]/10 font-display text-[18px] leading-relaxed text-[#1C1917] dark:text-[#EAE6DF]">
                      {focusedIssue.paragraphText}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-[#6B655E] dark:text-[#9D978E]">
                      Đoạn sau (Ngữ cảnh tiếp nối)
                    </div>
                    <p className="p-4 rounded-lg border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/60 dark:bg-[#151917] font-display text-[17px] leading-relaxed text-[#57524C] dark:text-[#9D978E]">
                      {focusedIssue.nextParagraph || '(Đây là đoạn cuối của chương)'}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="py-16 text-center text-xs text-[#6B655E] dark:text-[#9D978E]">
                  Nhấn vào một lỗi bất kỳ ở danh sách bên trái để xem đầy đủ 3 đoạn ngữ cảnh (Trước / Lỗi / Sau).
                </div>
              )
            ) : rightPaneMode === 'highlighted' ? (
              renderHighlightedManuscript()
            ) : (
              <textarea
                value={inspectedText}
                onChange={(e) => {
                  if (inspectedChapter) {
                    onUpdateChapterText(
                      novel.id,
                      inspectedChapter.id,
                      committedRange.target,
                      e.target.value
                    );
                  }
                }}
                rows={24}
                className="w-full bg-transparent font-display text-[19px] leading-[1.85] text-[#1C1917] dark:text-[#EAE6DF] focus:outline-none resize-y"
              />
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
