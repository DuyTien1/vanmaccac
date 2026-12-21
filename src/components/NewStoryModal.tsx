import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  FileText,
  FolderUp,
  ImagePlus,
  Layers,
  ListOrdered,
  Merge,
  RefreshCw,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Novel, NovelMediaItem } from '../types/xianxia';
import {
  formatOrientationLabel,
  getClampedAspectRatio,
  measureImageDimensions,
  processImageFileForNovel,
} from '../utils/imageProcessor';
import {
  CHAPTER_REGEX_PRESETS,
  type ChapterPresetId,
  cleanRawNovelText,
  detectChapterNumberGaps,
  detectNovelMetadata,
  type FileEncodingOption,
  type ImportedChapterDraft,
  naturalSortFiles,
  parseEpubFile,
  readTextFileWithEncoding,
  splitTextIntoChapters,
} from '../utils/chapterImporter';

export type DuplicateStrategy = 'append' | 'skip_duplicates' | 'overwrite_duplicates';
export type PostImportTarget = 'reader' | 'auditor' | 'batch' | 'stay';

export interface ImportChaptersPayload {
  mode: 'new_novel' | 'add_chapter';
  existingNovelId: string;
  novelTitle: string;
  chineseTitle: string;
  author: string;
  realmTag: string;
  synopsis: string;
  coverImage?: string;
  coverWidth?: number;
  coverHeight?: number;
  media?: NovelMediaItem[];
  duplicateStrategy: DuplicateStrategy;
  openTarget: PostImportTarget;
  chapters: Array<{
    number: number;
    title: string;
    rawText: string;
    translatedText: string;
  }>;
}

interface NewStoryModalProps {
  isOpen: boolean;
  novels: Novel[];
  defaultNovelId?: string;
  defaultTab?: 'bulk' | 'single';
  defaultChapterNumber?: number;
  onClose: () => void;
  onImportChapters: (payload: ImportChaptersPayload) => void;
}

export const NewStoryModal: React.FC<NewStoryModalProps> = ({
  isOpen,
  novels,
  defaultNovelId,
  defaultTab,
  defaultChapterNumber,
  onClose,
  onImportChapters,
}) => {
  const [importTab, setImportTab] = useState<'bulk' | 'single'>('bulk');
  const [mode, setMode] = useState<'add_chapter' | 'new_novel'>(
    novels.length > 0 ? 'add_chapter' : 'new_novel'
  );
  const [existingNovelId, setExistingNovelId] = useState<string>(
    defaultNovelId || novels[0]?.id || ''
  );

  // Novel metadata fields (for new_novel)
  const [novelTitle, setNovelTitle] = useState('');
  const [chineseTitle, setChineseTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [realmTag, setRealmTag] = useState('Tu Tiên · Cổ Điển');
  const [synopsis, setSynopsis] = useState('');
  const [coverDraft, setCoverDraft] = useState<{
    url: string;
    width?: number;
    height?: number;
  } | null>(null);
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const [coverBusy, setCoverBusy] = useState(false);

  // Single chapter tab states
  const [singleNumber, setSingleNumber] = useState<string>('');
  const [singleDuplicateStrategy, setSingleDuplicateStrategy] =
    useState<DuplicateStrategy>('overwrite_duplicates');
  const [singleTitle, setSingleTitle] = useState('');
  const [singleRawText, setSingleRawText] = useState('');
  const [singleTranslatedText, setSingleTranslatedText] = useState('');

  // Bulk / Smart splitter states
  const [bulkSourceText, setBulkSourceText] = useState('');
  const [contentRole, setContentRole] = useState<'raw' | 'translated'>('raw');
  const [encoding, setEncoding] = useState<FileEncodingOption>('auto');
  const [presetId, setPresetId] = useState<ChapterPresetId>('auto');
  const [customPattern, setCustomPattern] = useState(
    CHAPTER_REGEX_PRESETS.find((p) => p.id === 'custom')?.pattern || ''
  );
  const [customFlags, setCustomFlags] = useState('gim');
  const [showRegexBox, setShowRegexBox] = useState(false);

  const [startingNumber, setStartingNumber] = useState<number>(1);
  const [preserveDetectedNumbers, setPreserveDetectedNumbers] = useState(true);
  const [fixedChunkSize, setFixedChunkSize] = useState(3000);
  const [keepPreamble, setKeepPreamble] = useState(true);
  const [skipEmptyChapters, setSkipEmptyChapters] = useState(true);
  const [trimLines, setTrimLines] = useState(true);
  const [stripWatermarks, setStripWatermarks] = useState(true);
  const [duplicateStrategy, setDuplicateStrategy] = useState<DuplicateStrategy>('append');

  // Editable chapter drafts (either auto-computed from bulkSourceText OR loaded from EPUB)
  const [sourceKind, setSourceKind] = useState<'text' | 'epub'>('text');
  const [drafts, setDrafts] = useState<ImportedChapterDraft[]>([]);
  const [regexError, setRegexError] = useState<string | undefined>(undefined);
  const [matchCount, setMatchCount] = useState(0);
  const [expandedDraftId, setExpandedDraftId] = useState<string | null>(null);
  const [previewSearch, setPreviewSearch] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [isReadingFiles, setIsReadingFiles] = useState(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const [openTarget, setOpenTarget] = useState<PostImportTarget>('auditor');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync novel selection & starting number when modal opens or novel changes
  useEffect(() => {
    if (!isOpen) return;
    if (novels.length === 0) {
      setMode('new_novel');
      setExistingNovelId('');
    } else {
      const targetId =
        (defaultNovelId && novels.some((n) => n.id === defaultNovelId) ? defaultNovelId : null) ||
        (existingNovelId && novels.some((n) => n.id === existingNovelId) ? existingNovelId : null) ||
        novels[0].id;
      setExistingNovelId(targetId);
    }
  }, [isOpen, novels, defaultNovelId, existingNovelId]);

  // Sync tab & chapter number when modal opens with a targeted prefill (e.g., clicking a missing chapter)
  useEffect(() => {
    if (!isOpen) return;
    if (defaultTab) {
      setImportTab(defaultTab);
    }
    if (typeof defaultChapterNumber === 'number' && defaultChapterNumber > 0) {
      setMode('add_chapter');
      setSingleNumber(String(defaultChapterNumber));
      setSingleTitle(`Chương ${defaultChapterNumber}`);
    } else if (defaultTab === 'single') {
      setSingleNumber('');
    }
  }, [isOpen, defaultTab, defaultChapterNumber]);

  useEffect(() => {
    if (mode === 'add_chapter') {
      const targetNovel = novels.find((n) => n.id === existingNovelId) || novels[0];
      const maxNum = targetNovel
        ? targetNovel.chapters.reduce((m, ch) => Math.max(m, ch.number), 0)
        : 0;
      setStartingNumber(maxNum + 1);
    } else {
      setStartingNumber(1);
    }
  }, [mode, existingNovelId, novels]);

  const singleMissingNumbers = useMemo(() => {
    if (!isOpen || mode !== 'add_chapter' || importTab !== 'single') return [];
    const targetNovel = novels.find((n) => n.id === existingNovelId) || novels[0];
    if (!targetNovel) return [];
    return detectChapterNumberGaps(targetNovel.chapters).missingNumbers;
  }, [isOpen, mode, importTab, novels, existingNovelId]);

  const existingSingleCollision = useMemo(() => {
    if (!isOpen || mode !== 'add_chapter' || importTab !== 'single') return null;
    const parsed = Number(singleNumber.trim());
    if (!Number.isFinite(parsed) || parsed <= 0) return null;
    const targetNovel = novels.find((n) => n.id === existingNovelId) || novels[0];
    return targetNovel?.chapters.find((c) => c.number === Math.floor(parsed)) || null;
  }, [isOpen, mode, importTab, singleNumber, novels, existingNovelId]);

  // Auto-select sensible default openTarget when contentRole changes
  useEffect(() => {
    if (importTab === 'bulk') {
      setOpenTarget(contentRole === 'raw' ? 'batch' : 'auditor');
    }
  }, [contentRole, importTab]);

  // Re-run splitting whenever text or regex settings change (for text source)
  useEffect(() => {
    if (sourceKind !== 'text') return;
    if (!bulkSourceText.trim()) {
      setDrafts([]);
      setRegexError(undefined);
      setMatchCount(0);
      return;
    }

    const res = splitTextIntoChapters(bulkSourceText, {
      presetId,
      customPattern,
      customFlags,
      startingNumber,
      preserveDetectedNumbers,
      fixedChunkSize,
      keepPreamble,
      skipEmptyChapters,
      trimLines,
      stripWatermarks,
    });
    setDrafts(res.chapters);
    setRegexError(res.regexError);
    setMatchCount(res.matchCount);
  }, [
    sourceKind,
    bulkSourceText,
    presetId,
    customPattern,
    customFlags,
    startingNumber,
    preserveDetectedNumbers,
    fixedChunkSize,
    keepPreamble,
    skipEmptyChapters,
    trimLines,
    stripWatermarks,
  ]);

  const activePreset = useMemo(
    () => CHAPTER_REGEX_PRESETS.find((p) => p.id === presetId) || CHAPTER_REGEX_PRESETS[0],
    [presetId]
  );

  const selectedDrafts = useMemo(() => drafts.filter((d) => d.selected), [drafts]);
  const totalSelectedChars = useMemo(
    () => selectedDrafts.reduce((sum, d) => sum + d.charCount, 0),
    [selectedDrafts]
  );
  const gapAnalysis = useMemo(() => detectChapterNumberGaps(drafts), [drafts]);
  const hiddenEmptyCount = useMemo(() => {
    if (sourceKind !== 'text' || activePreset.kind === 'single' || activePreset.kind === 'fixed_length') {
      return 0;
    }
    const nonPreambleCount = drafts.filter((d) => !d.isPreamble).length;
    return matchCount > nonPreambleCount ? matchCount - nonPreambleCount : 0;
  }, [sourceKind, activePreset.kind, drafts, matchCount]);

  const filteredDraftsWithIndex = useMemo(() => {
    const q = previewSearch.trim().toLowerCase();
    return drafts
      .map((draft, index) => ({ draft, index }))
      .filter(({ draft }) => {
        if (!q) return true;
        return (
          draft.title.toLowerCase().includes(q) ||
          String(draft.number).includes(q)
        );
      });
  }, [drafts, previewSearch]);

  if (!isOpen) return null;

  const applyDetectedMetadata = (text: string, filename?: string) => {
    const meta = detectNovelMetadata(text, filename);
    if (meta.title && !novelTitle.trim()) setNovelTitle(meta.title);
    if (meta.chineseTitle && !chineseTitle.trim()) setChineseTitle(meta.chineseTitle);
    if (meta.author && !author.trim()) setAuthor(meta.author);
    if (meta.synopsis && !synopsis.trim()) setSynopsis(meta.synopsis);
  };

  const handleBulkFiles = async (fileList: FileList | File[]) => {
    const files = naturalSortFiles(Array.from(fileList));
    if (files.length === 0) return;

    setIsReadingFiles(true);
    setImportError(null);
    setImportFeedback(null);

    try {
      // Check if an EPUB is uploaded
      const epubFile = files.find((f) => /\.epub$/i.test(f.name));
      if (epubFile) {
        const parsed = await parseEpubFile(epubFile);
        if (parsed.chapters.length === 0) {
          setImportError('Không trích xuất được chương nào từ file EPUB này.');
          setIsReadingFiles(false);
          return;
        }
        setSourceKind('epub');
        setDrafts(parsed.chapters);
        setMatchCount(parsed.chapters.length);
        setRegexError(undefined);
        if (parsed.metadata.title && !novelTitle.trim()) setNovelTitle(parsed.metadata.title);
        if (parsed.metadata.chineseTitle && !chineseTitle.trim()) {
          setChineseTitle(parsed.metadata.chineseTitle);
        }
        if (parsed.metadata.author && !author.trim()) setAuthor(parsed.metadata.author);
        if (parsed.metadata.synopsis && !synopsis.trim()) setSynopsis(parsed.metadata.synopsis);

        // Guess whether EPUB is Chinese raw or Vietnamese
        const sample = parsed.chapters[0]?.content.slice(0, 600) || '';
        const hanziCount = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
        setContentRole(hanziCount > sample.length * 0.25 ? 'raw' : 'translated');

        setImportFeedback(
          `Đã đọc EPUB "${epubFile.name}": ${parsed.chapters.length} chương sẵn sàng nhập.`
        );
        setIsReadingFiles(false);
        return;
      }

      // Otherwise process .txt / .md files
      const textFiles = files.filter((f) => /\.(txt|md|text)$/i.test(f.name) || !f.type || f.type.startsWith('text/'));
      if (textFiles.length === 0) {
        setImportError('Chỉ hỗ trợ định dạng .txt, .md hoặc .epub.');
        setIsReadingFiles(false);
        return;
      }

      const chunks: string[] = [];
      const encodingsUsed = new Set<string>();
      let firstSample = '';

      for (let i = 0; i < textFiles.length; i++) {
        const file = textFiles[i];
        const { text, detectedEncoding } = await readTextFileWithEncoding(file, encoding);
        encodingsUsed.add(detectedEncoding.toUpperCase());
        const cleaned = text
          .normalize('NFC')
          .replace(/\r\n?/g, '\n')
          .replace(/[\uFEFF\u200B-\u200D]/g, '')
          .trim();
        if (!cleaned) continue;
        if (!firstSample) firstSample = cleaned;

        // If user uploaded multiple files and a file has no chapter heading inside, prepend its filename
        if (textFiles.length > 1) {
          const firstLines = cleaned.split('\n').slice(0, 6).join('\n');
          const hasHeading =
            /(?:^|\n)[^\S\n]*(?:第[0-9０-９零一二两三四五六七八九十百千万〇○]+[章回节卷]|(?:Chương|Chuong|Hồi|Hoi|Tiết|Tiet|Phần|Phan|Chapter|Ch\.)[^\S\n]*(?:(?:thứ|số)[^\S\n]*)?[0-9０-９]+)/im.test(
              firstLines
            );
          if (!hasHeading) {
            const nameAsTitle = file.name.replace(/\.[^.]+$/, '').trim();
            chunks.push(`Chương ${startingNumber + i}: ${nameAsTitle}\n${cleaned}`);
          } else {
            chunks.push(cleaned);
          }
        } else {
          chunks.push(cleaned);
        }
      }

      const combined = chunks.join('\n\n');
      setSourceKind('text');
      setBulkSourceText((prev) => (prev.trim() ? `${prev.trim()}\n\n${combined}` : combined));
      applyDetectedMetadata(firstSample || combined, textFiles[0]?.name);

      // Auto-guess raw vs translated based on Hanzi density
      const sample = (firstSample || combined).slice(0, 800);
      const hanziCount = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
      if (sample.length > 0) {
        setContentRole(hanziCount > sample.length * 0.25 ? 'raw' : 'translated');
      }

      setImportFeedback(
        `Đã nạp ${textFiles.length} tệp (${Array.from(encodingsUsed).join(', ')}).`
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Không thể đọc tệp đã chọn.');
    } finally {
      setIsReadingFiles(false);
    }
  };

  const handleSingleFileImport = async (
    e: React.ChangeEvent<HTMLInputElement>,
    target: 'raw' | 'translated'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const { text } = await readTextFileWithEncoding(file, encoding);
      if (target === 'raw') {
        setSingleRawText(text);
      } else {
        setSingleTranslatedText(text);
      }
      if (!singleTitle.trim()) {
        const firstLine = text.split(/\r?\n/).find((l) => l.trim().length > 0)?.trim();
        if (firstLine && firstLine.length <= 90) {
          setSingleTitle(firstLine);
        } else {
          setSingleTitle(file.name.replace(/\.[^.]+$/, ''));
        }
      }
      applyDetectedMetadata(text, file.name);
    } catch {
      // ignore
    }
  };

  const handleToggleDraft = (id: string) => {
    setDrafts((prev) => prev.map((d) => (d.id === id ? { ...d, selected: !d.selected } : d)));
  };

  const handleUpdateDraftField = (
    id: string,
    field: 'title' | 'number' | 'content',
    value: string | number
  ) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.id !== id) return d;
        if (field === 'number') {
          return { ...d, number: Number(value) || 0 };
        }
        if (field === 'title') {
          return { ...d, title: String(value) };
        }
        const content = String(value);
        return { ...d, content, charCount: content.length };
      })
    );
  };

  const handleMergeWithPrevious = (index: number) => {
    if (index <= 0) return;
    setDrafts((prev) => {
      const target = prev[index - 1];
      const current = prev[index];
      if (!target || !current) return prev;
      const mergedContent = `${target.content}\n\n${current.title}\n${current.content}`.trim();
      const updated = prev.map((d, idx) =>
        idx === index - 1
          ? {
              ...d,
              content: mergedContent,
              charCount: mergedContent.length,
              wordCount: target.wordCount + current.wordCount,
            }
          : d
      );
      updated.splice(index, 1);
      return updated;
    });
  };

  const handleRemoveDraft = (id: string) => {
    setDrafts((prev) => prev.filter((d) => d.id !== id));
  };

  const handleRenumberDrafts = () => {
    let counter = Math.max(1, startingNumber);
    setDrafts((prev) =>
      prev.map((d) => {
        if (!d.selected || d.isPreamble) return d;
        const num = counter++;
        return { ...d, number: num };
      })
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setImportError(null);

    if (mode === 'new_novel' && !novelTitle.trim()) {
      setImportError('Vui lòng nhập tên truyện mới.');
      return;
    }

    if (importTab === 'single') {
      if (!singleTitle.trim() && !singleRawText.trim() && !singleTranslatedText.trim()) {
        setImportError('Vui lòng nhập tiêu đề hoặc nội dung chương.');
        return;
      }
      const defaultNextNum =
        mode === 'add_chapter'
          ? (novels.find((n) => n.id === existingNovelId)?.chapters.reduce(
              (m, c) => Math.max(m, c.number),
              0
            ) || 0) + 1
          : 1;
      const parsedSingleNum = Number(singleNumber.trim());
      const nextNum =
        mode === 'add_chapter' && Number.isFinite(parsedSingleNum) && parsedSingleNum > 0
          ? Math.floor(parsedSingleNum)
          : defaultNextNum;

      const coverPayload = coverDraft
        ? {
            coverImage: coverDraft.url,
            ...(typeof coverDraft.width === 'number' ? { coverWidth: coverDraft.width } : {}),
            ...(typeof coverDraft.height === 'number' ? { coverHeight: coverDraft.height } : {}),
            media: [
              {
                id: `cover-${Date.now()}`,
                url: coverDraft.url,
                ...(typeof coverDraft.width === 'number' ? { width: coverDraft.width } : {}),
                ...(typeof coverDraft.height === 'number' ? { height: coverDraft.height } : {}),
                isCover: true,
                createdAt: Date.now(),
              },
            ],
          }
        : {};

      onImportChapters({
        mode,
        existingNovelId: existingNovelId || novels[0]?.id || '',
        novelTitle: novelTitle.trim() || 'Truyện Tiên Hiệp Mới',
        chineseTitle: chineseTitle.trim(),
        author: author.trim() || 'Vô Danh',
        realmTag: realmTag.trim() || 'Tiên Hiệp',
        synopsis: synopsis.trim() || 'Tác phẩm mới nhập vào Tàng Kinh Các.',
        ...(mode === 'new_novel' ? coverPayload : {}),
        duplicateStrategy:
          mode === 'add_chapter' && existingSingleCollision
            ? singleDuplicateStrategy
            : 'append',
        openTarget,
        chapters: [
          {
            number: nextNum,
            title: singleTitle.trim() || `Chương ${nextNum}`,
            rawText: singleRawText,
            translatedText: singleTranslatedText,
          },
        ],
      });
      setSingleNumber('');
      setSingleTitle('');
      setSingleRawText('');
      setSingleTranslatedText('');
      setCoverDraft(null);
      setCoverUrlInput('');
      onClose();
      return;
    }

    // Bulk tab submit
    if (selectedDrafts.length === 0) {
      setImportError('Chưa có chương nào được chọn để nhập.');
      return;
    }

    const bulkCoverPayload = coverDraft
      ? {
          coverImage: coverDraft.url,
          ...(typeof coverDraft.width === 'number' ? { coverWidth: coverDraft.width } : {}),
          ...(typeof coverDraft.height === 'number' ? { coverHeight: coverDraft.height } : {}),
          media: [
            {
              id: `cover-${Date.now()}`,
              url: coverDraft.url,
              ...(typeof coverDraft.width === 'number' ? { width: coverDraft.width } : {}),
              ...(typeof coverDraft.height === 'number' ? { height: coverDraft.height } : {}),
              isCover: true,
              createdAt: Date.now(),
            },
          ],
        }
      : {};

    onImportChapters({
      mode,
      existingNovelId: existingNovelId || novels[0]?.id || '',
      novelTitle: novelTitle.trim() || 'Truyện Tiên Hiệp Mới',
      chineseTitle: chineseTitle.trim(),
      author: author.trim() || 'Vô Danh',
      realmTag: realmTag.trim() || 'Tiên Hiệp',
      synopsis: synopsis.trim() || 'Tác phẩm mới nhập vào Tàng Kinh Các.',
      ...(mode === 'new_novel' ? bulkCoverPayload : {}),
      duplicateStrategy,
      openTarget,
      chapters: selectedDrafts.map((d) => ({
        number: d.number,
        title: d.title.trim() || `Chương ${d.number}`,
        rawText: contentRole === 'raw' ? d.content : '',
        translatedText: contentRole === 'translated' ? d.content : '',
      })),
    });

    // Reset bulk inputs cleanly
    setBulkSourceText('');
    setDrafts([]);
    setSourceKind('text');
    setImportFeedback(null);
    setCoverDraft(null);
    setCoverUrlInput('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-3 sm:p-5">
      <div className="w-full max-w-5xl max-h-[92vh] flex flex-col rounded-[22px] border border-[var(--line-2)] bg-[var(--card)] text-[var(--ink)] shadow-2xl overflow-hidden">
        {/* Modal Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 border-b border-[#E5DFD3] dark:border-[#242826] shrink-0">
          <div>
            <h2 className="font-display text-2xl font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
              Nhập Truyện &amp; Tách Chương Thông Minh
            </h2>
            <p className="text-xs text-[#6B655E] dark:text-[#9D978E] mt-0.5">
              Hỗ trợ nhập hàng loạt từ .txt / .md / .epub, tự nhận diện chương, tách theo Regex tùy chỉnh và xem trước trước khi lưu.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng"
            className="p-2 rounded-lg text-[#6B655E] hover:bg-[#EFEAE0] dark:hover:bg-[#1E2320] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form id="import-story-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Top Destination + Method Controls */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#E5DFD3] dark:border-[#242826]">
            {/* Destination Mode */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="inline-flex items-center p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#1C201E]">
                {novels.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setMode('add_chapter')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      mode === 'add_chapter'
                        ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                        : 'text-[#6B655E] dark:text-[#9D978E]'
                    }`}
                  >
                    Thêm vào truyện có sẵn
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMode('new_novel')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                    mode === 'new_novel'
                      ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                      : 'text-[#6B655E] dark:text-[#9D978E]'
                  }`}
                >
                  Tạo đầu truyện mới
                </button>
              </div>
            </div>

            {/* Import Mode Tab */}
            <div className="inline-flex items-center p-1 rounded-lg bg-[#EFEAE0] dark:bg-[#1C201E]">
              <button
                type="button"
                onClick={() => setImportTab('bulk')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  importTab === 'bulk'
                    ? 'bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E]'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Tách chương hàng loạt &amp; File</span>
              </button>
              <button
                type="button"
                onClick={() => setImportTab('single')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  importTab === 'single'
                    ? 'bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E]'
                    : 'text-[#6B655E] dark:text-[#9D978E]'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Nhập thủ công 1 chương</span>
              </button>
            </div>
          </div>

          {/* Target Novel Selection OR New Novel Metadata */}
          {mode === 'add_chapter' && novels.length > 0 ? (
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
              <div className="md:col-span-7">
                <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1.5">
                  Chọn bộ truyện tiếp nhận chương mới
                </label>
                <select
                  value={existingNovelId}
                  onChange={(e) => setExistingNovelId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                >
                  {novels.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title} ({n.chapters.length} chương)
                    </option>
                  ))}
                </select>
              </div>
              {importTab === 'bulk' && (
                <div className="md:col-span-5">
                  <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1.5">
                    Xử lý khi trùng số chương
                  </label>
                  <select
                    value={duplicateStrategy}
                    onChange={(e) => setDuplicateStrategy(e.target.value as DuplicateStrategy)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  >
                    <option value="append">Thêm nối tiếp (giữ cả chương cũ)</option>
                    <option value="skip_duplicates">Bỏ qua chương trùng số</option>
                    <option value="overwrite_duplicates">Ghi đè chương trùng số</option>
                  </select>
                </div>
              )}
            </div>
          ) : (
            <div className="p-4 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/70 dark:bg-[#101311] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                  Thông tin đầu truyện mới
                </span>
                {importTab === 'bulk' && bulkSourceText.trim() && (
                  <button
                    type="button"
                    onClick={() => {
                      const meta = detectNovelMetadata(bulkSourceText);
                      if (meta.title) setNovelTitle(meta.title);
                      if (meta.chineseTitle) setChineseTitle(meta.chineseTitle);
                      if (meta.author) setAuthor(meta.author);
                      if (meta.synopsis) setSynopsis(meta.synopsis);
                    }}
                    className="inline-flex items-center gap-1 text-xs text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Tự điền từ đầu văn bản</span>
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs text-[#57524C] dark:text-[#A8A29B] mb-1">
                    Tên truyện *
                  </label>
                  <input
                    type="text"
                    value={novelTitle}
                    onChange={(e) => setNovelTitle(e.target.value)}
                    placeholder="Phàm Nhân Tu Tiên"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#57524C] dark:text-[#A8A29B] mb-1">
                    Tên chữ Hán (nếu có)
                  </label>
                  <input
                    type="text"
                    value={chineseTitle}
                    onChange={(e) => setChineseTitle(e.target.value)}
                    placeholder="凡人修仙传"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#57524C] dark:text-[#A8A29B] mb-1">
                    Tác giả
                  </label>
                  <input
                    type="text"
                    value={author}
                    onChange={(e) => setAuthor(e.target.value)}
                    placeholder="Vong Ngữ"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#57524C] dark:text-[#A8A29B] mb-1">
                    Phân loại / Lưu phái
                  </label>
                  <input
                    type="text"
                    value={realmTag}
                    onChange={(e) => setRealmTag(e.target.value)}
                    placeholder="Phàm Nhân Lưu"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#57524C] dark:text-[#A8A29B] mb-1">
                  Văn án / Giới thiệu (tùy chọn)
                </label>
                <input
                  type="text"
                  value={synopsis}
                  onChange={(e) => setSynopsis(e.target.value)}
                  placeholder="Tóm tắt ngắn gọn bối cảnh hoặc nhân vật chính..."
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                />
              </div>

              <div className="pt-1 border-t border-[#E5DFD3] dark:border-[#242826] flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer whitespace-nowrap">
                    <ImagePlus className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#5B9A84]" />
                    <span>{coverBusy ? 'Đang xử lý ảnh...' : 'Chọn ảnh bìa (tùy chọn)'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={coverBusy}
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (!file) return;
                        setCoverBusy(true);
                        setImportError(null);
                        try {
                          const processed = await processImageFileForNovel(file);
                          setCoverDraft({
                            url: processed.dataUrl,
                            width: processed.width,
                            height: processed.height,
                          });
                        } catch (err) {
                          setImportError(
                            err instanceof Error ? err.message : 'Không xử lý được ảnh bìa.'
                          );
                        } finally {
                          setCoverBusy(false);
                        }
                      }}
                    />
                  </label>

                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      value={coverUrlInput}
                      onChange={(e) => setCoverUrlInput(e.target.value)}
                      placeholder="Hoặc dán URL ảnh bìa..."
                      className="w-48 sm:w-56 px-2.5 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                    />
                    <button
                      type="button"
                      disabled={coverBusy || !coverUrlInput.trim()}
                      onClick={async () => {
                        const clean = coverUrlInput.trim();
                        if (!/^https?:\/\//i.test(clean)) {
                          setImportError('URL ảnh bìa phải bắt đầu bằng https:// hoặc http://.');
                          return;
                        }
                        setCoverBusy(true);
                        const dims = await measureImageDimensions(clean);
                        setCoverDraft({
                          url: clean,
                          ...(dims ? { width: dims.width, height: dims.height } : {}),
                        });
                        setCoverUrlInput('');
                        setCoverBusy(false);
                      }}
                      className="px-2.5 py-1.5 text-xs rounded-md border border-[#D6CFC2] dark:border-[#2B302E] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] disabled:opacity-45 cursor-pointer whitespace-nowrap"
                    >
                      Dùng URL
                    </button>
                  </div>
                </div>

                {coverDraft && (
                  <div className="flex items-center gap-2.5">
                    <div
                      className="h-12 rounded overflow-hidden border border-[#D6CFC2] dark:border-[#2B302E] bg-[#EFEAE0] dark:bg-[#181C1A]"
                      style={{
                        aspectRatio: String(
                          getClampedAspectRatio(coverDraft.width, coverDraft.height, 0.75)
                        ),
                      }}
                    >
                      <img
                        src={coverDraft.url}
                        alt="Xem trước ảnh bìa"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="text-[11px] text-[#57524C] dark:text-[#A8A29B] space-y-0.5">
                      <div className="tabular-nums">
                        {formatOrientationLabel(coverDraft.width, coverDraft.height)}
                      </div>
                      <button
                        type="button"
                        onClick={() => setCoverDraft(null)}
                        className="text-[#9A3412] dark:text-[#E07A5F] hover:underline cursor-pointer"
                      >
                        Bỏ ảnh
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 1: BULK & SMART SPLITTER */}
          {importTab === 'bulk' ? (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left Column: File Upload, Text Source, Regex & Clean Rules */}
              <div className="lg:col-span-6 space-y-4">
                {/* Drag & Drop + Multi-File Picker */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={() => setIsDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                    if (e.dataTransfer.files?.length) {
                      void handleBulkFiles(e.dataTransfer.files);
                    }
                  }}
                  className={`rounded-xl border border-dashed p-4 transition-colors ${
                    isDragging
                      ? 'border-[#2C5E4F] bg-[#2C5E4F]/5 dark:border-[#4D8B76]'
                      : 'border-[#D6CFC2] dark:border-[#2B302E] bg-[#F7F4EE]/60 dark:bg-[#101311]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-lg bg-[#EFEAE0] dark:bg-[#1C201E] flex items-center justify-center text-[#2C5E4F] dark:text-[#4D8B76] shrink-0">
                        <FolderUp className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                          Kéo thả tệp vào đây hoặc chọn từ máy
                        </p>
                        <p className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">
                          Hỗ trợ chọn nhiều file .txt, .md hoặc sách .epub (tự nhận diện UTF-8 / GB18030)
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={encoding}
                        onChange={(e) => setEncoding(e.target.value as FileEncodingOption)}
                        title="Bảng mã đọc tệp .txt"
                        className="px-2 py-1.5 text-[11px] rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#57524C] dark:text-[#A8A29B]"
                      >
                        <option value="auto">Tự động mã (UTF-8 / GBK)</option>
                        <option value="utf-8">UTF-8</option>
                        <option value="gb18030">GB18030 / GBK (Trung)</option>
                        <option value="utf-16le">UTF-16LE</option>
                      </select>

                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isReadingFiles}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] dark:bg-[#4D8B76] dark:text-[#0D0F0E] cursor-pointer whitespace-nowrap"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{isReadingFiles ? 'Đang đọc...' : 'Chọn tệp'}</span>
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".txt,.md,.text,.epub"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files?.length) {
                            void handleBulkFiles(e.target.files);
                            e.target.value = '';
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>

                {/* Target Content Role & Textarea */}
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                      Loại văn bản đang nhập:
                    </span>
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-[#EFEAE0] dark:bg-[#1C201E]">
                      <button
                        type="button"
                        onClick={() => setContentRole('raw')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          contentRole === 'raw'
                            ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                            : 'text-[#6B655E] dark:text-[#9D978E]'
                        }`}
                      >
                        Bản gốc tiếng Trung (Raw)
                      </button>
                      <button
                        type="button"
                        onClick={() => setContentRole('translated')}
                        className={`px-2.5 py-1 text-xs font-medium rounded-md cursor-pointer ${
                          contentRole === 'translated'
                            ? 'bg-[#FBF9F5] dark:bg-[#272C29] text-[#1C1917] dark:text-[#EAE6DF]'
                            : 'text-[#6B655E] dark:text-[#9D978E]'
                        }`}
                      >
                        Bản dịch / Convert tiếng Việt
                      </button>
                    </div>
                  </div>

                  {sourceKind === 'epub' ? (
                    <div className="p-4 rounded-xl border border-[#D6CFC2] dark:border-[#2B302E] bg-[#F7F4EE] dark:bg-[#101311] flex items-center justify-between gap-3">
                      <div className="text-xs text-[#1C1917] dark:text-[#EAE6DF] space-y-1">
                        <p className="font-medium">Đang xem trước các chương trích xuất từ EPUB</p>
                        <p className="text-[#6B655E] dark:text-[#9D978E]">
                          Bạn có thể chỉnh sửa tên từng chương hoặc bỏ chọn chương mục lục ở cột bên phải.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSourceKind('text');
                          setDrafts([]);
                        }}
                        className="px-2.5 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer whitespace-nowrap"
                      >
                        Chuyển về nhập văn bản
                      </button>
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#6B655E] dark:text-[#9D978E]">
                        <span>Dán toàn bộ văn bản truyện hoặc nhiều chương</span>
                        {bulkSourceText && (
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => {
                                const cleaned = cleanRawNovelText(bulkSourceText, {
                                  stripAds: true,
                                  fixSpacing: true,
                                });
                                setSourceKind('text');
                                setBulkSourceText(cleaned.cleanedText);
                                setImportFeedback(
                                  cleaned.removedLines > 0 || cleaned.savedChars > 0
                                    ? `Đã làm sạch ${cleaned.removedLines} dòng quảng cáo/rác và rút gọn ${cleaned.savedChars.toLocaleString('vi-VN')} ký tự thừa.`
                                    : 'Văn bản đã sạch sẽ, không phát hiện dòng quảng cáo hay khoảng trắng thừa.'
                                );
                              }}
                              className="inline-flex items-center gap-1 text-[#2C5E4F] dark:text-[#6EE7B7] hover:underline cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3" />
                              <span>Làm sạch rác Raw ngay</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setBulkSourceText('');
                                setImportFeedback(null);
                              }}
                              className="text-[#9A3412] dark:text-[#E07A5F] hover:underline cursor-pointer"
                            >
                              Xóa trắng khung nhập
                            </button>
                          </div>
                        )}
                      </div>
                      <textarea
                        rows={8}
                        value={bulkSourceText}
                        onChange={(e) => {
                          setSourceKind('text');
                          setBulkSourceText(e.target.value);
                        }}
                        placeholder={
                          contentRole === 'raw'
                            ? '第1章 陨落的天才\n...\n\n第2章 斗气大陆\n...'
                            : 'Chương 1: Nhập Môn\n...\n\nChương 2: Luyện Khí\n...'
                        }
                        className="w-full px-3 py-2.5 text-xs leading-relaxed rounded-xl border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF] font-mono"
                      />
                    </div>
                  )}
                </div>

                {/* Chapter Split Engine & Custom Regex */}
                {sourceKind === 'text' && (
                  <div className="p-4 rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/70 dark:bg-[#101311] space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF]">
                        <Scissors className="w-3.5 h-3.5 text-[#2C5E4F] dark:text-[#4D8B76]" />
                        <span>Quy tắc tự nhận diện &amp; Chia chương</span>
                      </span>
                      <span className="text-[11px] text-[#6B655E] dark:text-[#9D978E] tabular-nums">
                        {regexError ? 'Lỗi Regex' : `Tìm thấy ${matchCount} điểm tách`}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-8">
                        <label className="block text-[11px] text-[#57524C] dark:text-[#A8A29B] mb-1">
                          Kiểu tách chương
                        </label>
                        <select
                          value={presetId}
                          onChange={(e) => {
                            const nextId = e.target.value as ChapterPresetId;
                            setPresetId(nextId);
                            if (nextId === 'custom') setShowRegexBox(true);
                          }}
                          className="w-full px-3 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                        >
                          {CHAPTER_REGEX_PRESETS.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.label}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="sm:col-span-4">
                        <label className="block text-[11px] text-[#57524C] dark:text-[#A8A29B] mb-1">
                          Số chương bắt đầu
                        </label>
                        <input
                          type="number"
                          min={1}
                          value={startingNumber}
                          onChange={(e) => setStartingNumber(Math.max(1, Number(e.target.value) || 1))}
                          className="w-full px-3 py-2 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF] tabular-nums"
                        />
                      </div>
                    </div>

                    <p className="text-[11px] text-[#6B655E] dark:text-[#9D978E]">
                      {activePreset.description}
                    </p>

                    {presetId === 'fixed_length' && (
                      <div>
                        <label className="block text-[11px] text-[#57524C] dark:text-[#A8A29B] mb-1">
                          Độ dài mỗi chương (số ký tự ước lượng)
                        </label>
                        <input
                          type="number"
                          min={500}
                          step={500}
                          value={fixedChunkSize}
                          onChange={(e) =>
                            setFixedChunkSize(Math.max(500, Number(e.target.value) || 3000))
                          }
                          className="w-40 px-3 py-1.5 text-xs rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF] tabular-nums"
                        />
                      </div>
                    )}

                    {/* Custom Regex Editor (either directly in custom preset or inspected via toggle) */}
                    {presetId !== 'fixed_length' && presetId !== 'single' && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <button
                            type="button"
                            onClick={() => setShowRegexBox((v) => !v)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer"
                          >
                            {showRegexBox ? (
                              <>
                                <ChevronUp className="w-3.5 h-3.5" />
                                <span>Ẩn biểu thức Regex</span>
                              </>
                            ) : (
                              <>
                                <ChevronDown className="w-3.5 h-3.5" />
                                <span>Xem / Tùy chỉnh Regex tách chương</span>
                              </>
                            )}
                          </button>

                          {presetId !== 'custom' && showRegexBox && (
                            <button
                              type="button"
                              onClick={() => {
                                setCustomPattern(activePreset.pattern);
                                setCustomFlags(activePreset.flags);
                                setPresetId('custom');
                              }}
                              className="text-[11px] text-[#9A3412] dark:text-[#E07A5F] hover:underline cursor-pointer"
                            >
                              Chuyển sang chỉnh sửa mẫu này
                            </button>
                          )}
                        </div>

                        {(showRegexBox || presetId === 'custom') && (
                          <div className="space-y-2 pt-1">
                            <div className="grid grid-cols-12 gap-2">
                              <div className="col-span-9">
                                <input
                                  type="text"
                                  value={
                                    presetId === 'custom' ? customPattern : activePreset.pattern
                                  }
                                  readOnly={presetId !== 'custom'}
                                  onChange={(e) => {
                                    setPresetId('custom');
                                    setCustomPattern(e.target.value);
                                  }}
                                  placeholder="^\\s*Chương\\s+\\d+.*$"
                                  className={`w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF] ${
                                    presetId !== 'custom' ? 'opacity-75' : ''
                                  }`}
                                />
                              </div>
                              <div className="col-span-3">
                                <input
                                  type="text"
                                  value={presetId === 'custom' ? customFlags : activePreset.flags}
                                  readOnly={presetId !== 'custom'}
                                  onChange={(e) => {
                                    setPresetId('custom');
                                    setCustomFlags(e.target.value);
                                  }}
                                  placeholder="gim"
                                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                                />
                              </div>
                            </div>

                            {/* Quick Regex Snippets when in custom mode */}
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="text-[#6B655E] dark:text-[#9D978E]">Mẫu nhanh:</span>
                              {[
                                { label: 'Quyển X Chương Y', pat: '^\\s*Quyển\\s+\\d+.*Chương\\s+\\d+[^\\n]*$' },
                                { label: '【Chương X】', pat: '^\\s*【[^】\\n]{1,40}】[^\\n]*$' },
                                { label: 'Hồi thứ X', pat: '^\\s*Hồi(?:\\s+thứ)?\\s+[0-9]+[^\\n]*$' },
                                { label: '第X节 / 第X幕', pat: '^\\s*第[0-9一二三四五六七八九十百千万]+[节幕话][^\\n]*$' },
                              ].map((snip) => (
                                <button
                                  key={snip.label}
                                  type="button"
                                  onClick={() => {
                                    setPresetId('custom');
                                    setCustomPattern(snip.pat);
                                    setCustomFlags('gim');
                                  }}
                                  className="px-2 py-0.5 rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#141715] text-[#57524C] dark:text-[#A8A29B] hover:border-[#2C5E4F] cursor-pointer"
                                >
                                  {snip.label}
                                </button>
                              ))}
                            </div>

                            {regexError && (
                              <div className="flex items-center gap-1.5 text-xs text-[#9A3412] dark:text-[#E07A5F]">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>{regexError}</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Cleanup & Parsing Checkboxes */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[#E5DFD3] dark:border-[#242826] text-xs text-[#57524C] dark:text-[#A8A29B]">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={preserveDetectedNumbers}
                          onChange={(e) => setPreserveDetectedNumbers(e.target.checked)}
                        />
                        <span>Giữ số chương gốc từ tiêu đề</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={skipEmptyChapters}
                          onChange={(e) => setSkipEmptyChapters(e.target.checked)}
                        />
                        <span>Bỏ qua dòng mục lục rỗng</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={keepPreamble}
                          onChange={(e) => setKeepPreamble(e.target.checked)}
                        />
                        <span>Giữ văn án / mở đầu trước C1</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={trimLines}
                          onChange={(e) => setTrimLines(e.target.checked)}
                        />
                        <span>Chuẩn hóa dòng trống thừa</span>
                      </label>
                      <label className="inline-flex items-center gap-2 cursor-pointer sm:col-span-2">
                        <input
                          type="checkbox"
                          checked={stripWatermarks}
                          onChange={(e) => setStripWatermarks(e.target.checked)}
                        />
                        <span>Tự lọc link quảng cáo / watermark web truyện</span>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* Right Column: Live Split Preview & Chapter Editor */}
              <div className="lg:col-span-6 flex flex-col rounded-xl border border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/50 dark:bg-[#101311] overflow-hidden">
                <div className="px-4 py-3 border-b border-[#E5DFD3] dark:border-[#242826] flex flex-wrap items-center justify-between gap-2 bg-[#F7F4EE] dark:bg-[#141715]">
                  <div className="flex items-center gap-2">
                    <Layers className="w-4 h-4 text-[#2C5E4F] dark:text-[#4D8B76]" />
                    <span className="text-xs font-semibold text-[#1C1917] dark:text-[#EAE6DF] tabular-nums">
                      Xem trước danh sách chương ({selectedDrafts.length}/{drafts.length})
                    </span>
                    {totalSelectedChars > 0 && (
                      <span className="text-[11px] text-[#6B655E] dark:text-[#9D978E] tabular-nums">
                        · {totalSelectedChars.toLocaleString('vi-VN')} ký tự
                      </span>
                    )}
                  </div>

                  {drafts.length > 0 && (
                    <div className="flex items-center gap-2 text-[11px]">
                      <button
                        type="button"
                        onClick={() =>
                          setDrafts((prev) => prev.map((d) => ({ ...d, selected: true })))
                        }
                        className="text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer"
                      >
                        Chọn hết
                      </button>
                      <span className="text-[#D6CFC2] dark:text-[#2B302E]">|</span>
                      <button
                        type="button"
                        onClick={() =>
                          setDrafts((prev) => prev.map((d) => ({ ...d, selected: false })))
                        }
                        className="text-[#6B655E] dark:text-[#9D978E] hover:underline cursor-pointer"
                      >
                        Bỏ hết
                      </button>
                      <span className="text-[#D6CFC2] dark:text-[#2B302E]">|</span>
                      <button
                        type="button"
                        onClick={handleRenumberDrafts}
                        title="Đánh lại số chương liên tiếp từ số bắt đầu"
                        className="inline-flex items-center gap-1 text-[#57524C] dark:text-[#A8A29B] hover:text-[#1C1917] dark:hover:text-[#EAE6DF] cursor-pointer"
                      >
                        <ListOrdered className="w-3 h-3" />
                        <span>Đánh số lại</span>
                      </button>
                    </div>
                  )}
                </div>

                {/* Diagnostics: Hidden Empty Chapters OR Chapter Number Gaps */}
                {(hiddenEmptyCount > 0 || gapAnalysis.missingNumbers.length > 0) && (
                  <div className="px-4 py-2.5 border-b border-[#E5DFD3] dark:border-[#242826] bg-[#9A3412]/5 text-[11px] text-[#9A3412] dark:text-[#E07A5F] space-y-1.5">
                    {hiddenEmptyCount > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span>
                          Đã ẩn <strong>{hiddenEmptyCount}</strong> đầu mục rỗng (chỉ có tiêu đề, không có thân chương).
                        </span>
                        <button
                          type="button"
                          onClick={() => setSkipEmptyChapters(false)}
                          className="underline font-medium cursor-pointer"
                        >
                          Hiện cả chương rỗng
                        </button>
                      </div>
                    )}
                    {gapAnalysis.missingNumbers.length > 0 && (
                      <div className="space-y-1">
                        <p>
                          Phát hiện nhảy số chương (thiếu{' '}
                          <strong className="tabular-nums">
                            {gapAnalysis.missingNumbers.length}
                          </strong>{' '}
                          số:{' '}
                          <span className="tabular-nums font-medium">
                            {gapAnalysis.missingNumbers.slice(0, 10).join(', ')}
                            {gapAnalysis.missingNumbers.length > 10 ? '…' : ''}
                          </span>
                          ). Có thể tiêu đề các chương này bị gộp vào chương trước hoặc khác mẫu.
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          {gapAnalysis.gaps.slice(0, 5).map((g) => (
                            <button
                              key={`${g.afterDraftId}-${g.nextChapterNumber}`}
                              type="button"
                              onClick={() => {
                                setPreviewSearch('');
                                setExpandedDraftId(g.afterDraftId);
                              }}
                              className="px-2 py-0.5 rounded border border-[#9A3412]/35 bg-[#FBF9F5] dark:bg-[#141715] hover:bg-[#9A3412]/10 cursor-pointer tabular-nums"
                            >
                              Kiểm tra sau C.{g.afterChapterNumber} (thiếu{' '}
                              {g.missingNumbers.join(', ')})
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Quick search inside preview when list is long */}
                {drafts.length > 8 && (
                  <div className="px-4 py-2 border-b border-[#E5DFD3] dark:border-[#242826] bg-[#FBF9F5]/60 dark:bg-[#121513] flex items-center gap-2">
                    <Search className="w-3.5 h-3.5 text-[#78716C] shrink-0" />
                    <input
                      type="text"
                      value={previewSearch}
                      onChange={(e) => setPreviewSearch(e.target.value)}
                      placeholder="Tìm nhanh theo tên hoặc số chương trong danh sách..."
                      className="flex-1 bg-transparent text-xs text-[#1C1917] dark:text-[#EAE6DF] placeholder:text-[#8C867E] focus:outline-none"
                    />
                    {previewSearch && (
                      <button
                        type="button"
                        onClick={() => setPreviewSearch('')}
                        className="text-[11px] text-[#6B655E] hover:underline cursor-pointer"
                      >
                        Xóa lọc
                      </button>
                    )}
                  </div>
                )}

                {drafts.length === 0 ? (
                  <div className="p-8 text-center space-y-2 text-xs text-[#6B655E] dark:text-[#9D978E] min-h-[340px] flex flex-col items-center justify-center">
                    <BookOpen className="w-7 h-7 opacity-40" />
                    <p className="font-medium text-[#1C1917] dark:text-[#EAE6DF]">
                      Chưa có chương nào được tách
                    </p>
                    <p className="max-w-xs leading-relaxed">
                      Hãy dán văn bản nhiều chương hoặc chọn tệp .txt / .md / .epub ở cột bên trái để xem trước kết quả tách chương tự động.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-[#E5DFD3] dark:divide-[#242826] max-h-[470px] overflow-y-auto">
                    {filteredDraftsWithIndex.map(({ draft, index: idx }) => {
                      const isExpanded = expandedDraftId === draft.id;
                      return (
                        <div
                          key={draft.id}
                          className={`p-3 space-y-2 transition-colors ${
                            draft.selected
                              ? 'bg-[#FBF9F5]/80 dark:bg-[#141715]/60'
                              : 'opacity-55 bg-[#EFEAE0]/40 dark:bg-[#0D0F0E]/40'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={draft.selected}
                              onChange={() => handleToggleDraft(draft.id)}
                              className="shrink-0 cursor-pointer"
                            />
                            <input
                              type="number"
                              value={draft.number}
                              onChange={(e) =>
                                handleUpdateDraftField(draft.id, 'number', e.target.value)
                              }
                              title="Số chương"
                              className="w-14 px-1.5 py-1 text-xs text-center font-mono rounded border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF] tabular-nums shrink-0"
                            />
                            <input
                              type="text"
                              value={draft.title}
                              onChange={(e) =>
                                handleUpdateDraftField(draft.id, 'title', e.target.value)
                              }
                              className="flex-1 min-w-0 px-2 py-1 text-xs font-medium rounded border border-transparent hover:border-[#D6CFC2] focus:border-[#2C5E4F] dark:hover:border-[#2B302E] bg-transparent focus:bg-[#FBF9F5] dark:focus:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                            />
                          </div>

                          <div className="flex items-center justify-between gap-2 pl-6 text-[11px] text-[#6B655E] dark:text-[#9D978E]">
                            <span className="tabular-nums">
                              {draft.charCount.toLocaleString('vi-VN')} ký tự · {draft.wordCount.toLocaleString('vi-VN')} từ
                            </span>
                            <div className="flex items-center gap-2.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedDraftId(isExpanded ? null : draft.id)
                                }
                                className="inline-flex items-center gap-1 hover:text-[#2C5E4F] dark:hover:text-[#4D8B76] cursor-pointer"
                              >
                                <Eye className="w-3 h-3" />
                                <span>{isExpanded ? 'Thu gọn' : 'Xem/Sửa'}</span>
                              </button>
                              {idx > 0 && (
                                <button
                                  type="button"
                                  onClick={() => handleMergeWithPrevious(idx)}
                                  title="Gộp chương này vào chương ngay phía trên (khi tách nhầm tiêu đề)"
                                  className="inline-flex items-center gap-1 hover:text-[#2C5E4F] dark:hover:text-[#4D8B76] cursor-pointer"
                                >
                                  <Merge className="w-3 h-3" />
                                  <span>Gộp lên</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => handleRemoveDraft(draft.id)}
                                title="Loại bỏ chương này"
                                className="inline-flex items-center gap-1 hover:text-[#9A3412] dark:hover:text-[#E07A5F] cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Bỏ</span>
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="pl-6 pt-1">
                              <textarea
                                rows={5}
                                value={draft.content}
                                onChange={(e) =>
                                  handleUpdateDraftField(draft.id, 'content', e.target.value)
                                }
                                className="w-full px-2.5 py-2 text-xs leading-relaxed rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                              />
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* TAB 2: QUICK SINGLE CHAPTER MANUAL INPUT */
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                {mode === 'add_chapter' && (
                  <div>
                    <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                      Số chương
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={singleNumber}
                      onChange={(e) => setSingleNumber(e.target.value)}
                      placeholder={`Mặc định: ${startingNumber}`}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF] tabular-nums"
                    />
                  </div>
                )}
                <div className={mode === 'add_chapter' ? 'sm:col-span-3' : 'sm:col-span-4'}>
                  <label className="block text-xs font-medium text-[#57524C] dark:text-[#A8A29B] mb-1">
                    Tên chương
                  </label>
                  <input
                    type="text"
                    value={singleTitle}
                    onChange={(e) => setSingleTitle(e.target.value)}
                    placeholder={
                      singleNumber.trim()
                        ? `Chương ${singleNumber.trim()}: Tiêu đề chương`
                        : `Chương ${startingNumber}: Nhập Môn Thất Huyền Môn`
                    }
                    className="w-full px-3 py-2 text-sm rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  />
                </div>
              </div>

              {mode === 'add_chapter' && singleMissingNumbers.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#9A3412] dark:text-[#FDBA74]">
                  <span className="font-medium">Số đang thiếu (bấm để điền nhanh):</span>
                  {singleMissingNumbers.slice(0, 12).map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => {
                        setSingleNumber(String(num));
                        if (!singleTitle.trim() || /^Chương\s+\d+$/.test(singleTitle.trim())) {
                          setSingleTitle(`Chương ${num}`);
                        }
                      }}
                      className={`px-2 py-0.5 rounded border tabular-nums cursor-pointer ${
                        singleNumber === String(num)
                          ? 'border-[#2C5E4F] bg-[#2C5E4F] text-[#FBF9F5]'
                          : 'border-[#9A3412]/40 bg-[#9A3412]/5 hover:bg-[#9A3412]/15'
                      }`}
                    >
                      Ch.{num}
                    </button>
                  ))}
                  {singleMissingNumbers.length > 12 && (
                    <span className="text-[#78716C]">+{singleMissingNumbers.length - 12} số khác</span>
                  )}
                </div>
              )}

              {mode === 'add_chapter' && existingSingleCollision && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[#B45309]/40 bg-[#FEF3C7]/60 dark:bg-[#2E2212] text-xs text-[#92400E] dark:text-[#FCD34D]">
                  <span>
                    Chương <strong>{existingSingleCollision.number}</strong> ({existingSingleCollision.title}) đã tồn tại.
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSingleDuplicateStrategy('overwrite_duplicates')}
                      className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                        singleDuplicateStrategy === 'overwrite_duplicates'
                          ? 'border-[#2C5E4F] bg-[#2C5E4F] text-[#FBF9F5]'
                          : 'border-current/30 hover:bg-black/5'
                      }`}
                    >
                      Ghi đè chương cũ
                    </button>
                    <button
                      type="button"
                      onClick={() => setSingleDuplicateStrategy('append')}
                      className={`px-2.5 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                        singleDuplicateStrategy === 'append'
                          ? 'border-[#2C5E4F] bg-[#2C5E4F] text-[#FBF9F5]'
                          : 'border-current/30 hover:bg-black/5'
                      }`}
                    >
                      Chèn thêm chương mới
                    </button>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                      Bản gốc tiếng Trung (Raw)
                    </label>
                    <label className="text-xs text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer">
                      Tải file .txt
                      <input
                        type="file"
                        accept=".txt,.md"
                        className="hidden"
                        onChange={(e) => void handleSingleFileImport(e, 'raw')}
                      />
                    </label>
                  </div>
                  <textarea
                    rows={8}
                    value={singleRawText}
                    onChange={(e) => setSingleRawText(e.target.value)}
                    placeholder="Dán nội dung tiếng Trung gốc tại đây (nếu cần dịch hoặc đối chiếu)..."
                    className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-medium text-[#57524C] dark:text-[#A8A29B]">
                      Bản dịch / Convert cần đọc hoặc rà soát
                    </label>
                    <label className="text-xs text-[#2C5E4F] dark:text-[#4D8B76] hover:underline cursor-pointer">
                      Tải file .txt
                      <input
                        type="file"
                        accept=".txt,.md"
                        className="hidden"
                        onChange={(e) => void handleSingleFileImport(e, 'translated')}
                      />
                    </label>
                  </div>
                  <textarea
                    rows={8}
                    value={singleTranslatedText}
                    onChange={(e) => setSingleTranslatedText(e.target.value)}
                    placeholder="Dán bản dịch tiếng Việt hoặc bản Convert vào đây để đọc hoặc rà soát Hán tự sót..."
                    className="w-full px-3 py-2 text-xs leading-relaxed rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] bg-[#FBF9F5] dark:bg-[#0D0F0E] text-[#1C1917] dark:text-[#EAE6DF]"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Feedback / Error Strip */}
          {importFeedback && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[#2C5E4F]/30 bg-[#2C5E4F]/5 text-xs text-[#2C5E4F] dark:text-[#6EE7B7]">
              <Check className="w-4 h-4 shrink-0" />
              <span>{importFeedback}</span>
            </div>
          )}
          {importError && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg border border-[#9A3412]/30 bg-[#9A3412]/5 text-xs text-[#9A3412] dark:text-[#E07A5F]">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{importError}</span>
            </div>
          )}
        </form>

        {/* Sticky Modal Footer */}
        <div className="px-6 py-4 border-t border-[#E5DFD3] dark:border-[#242826] bg-[#F7F4EE]/80 dark:bg-[#101311] flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="flex flex-wrap items-center gap-3 text-xs text-[#57524C] dark:text-[#A8A29B]">
            <span>Sau khi lưu sẽ mở:</span>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={openTarget === 'reader'}
                onChange={() => setOpenTarget('reader')}
              />
              <span>Đọc truyện</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={openTarget === 'batch'}
                onChange={() => setOpenTarget('batch')}
              />
              <span>Dịch hàng loạt</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={openTarget === 'auditor'}
                onChange={() => setOpenTarget('auditor')}
              />
              <span>Rà soát Hán tự</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="radio"
                checked={openTarget === 'stay'}
                onChange={() => setOpenTarget('stay')}
              />
              <span>Ở lại Tàng Kinh Các</span>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium rounded-lg border border-[#D6CFC2] dark:border-[#2B302E] text-[#57524C] dark:text-[#A8A29B] hover:bg-[#EFEAE0] dark:hover:bg-[#1C201E] cursor-pointer whitespace-nowrap"
            >
              Hủy
            </button>
            <button
              type="submit"
              form="import-story-form"
              disabled={importTab === 'bulk' && selectedDrafts.length === 0}
              className="inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium rounded-lg bg-[#2C5E4F] text-[#FBF9F5] hover:bg-[#234C40] disabled:opacity-45 dark:bg-[#4D8B76] dark:text-[#0D0F0E] dark:hover:bg-[#5FA08A] cursor-pointer whitespace-nowrap"
            >
              {isReadingFiles ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>
                {importTab === 'bulk'
                  ? `Nhập ${selectedDrafts.length} chương vào thư viện`
                  : 'Lưu chương truyện'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
