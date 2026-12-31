import { normalizeCjkPunctuation } from './hanziScanner';

const CJK_CHAR_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const ZH_CHAPTER_PREFIX_RE = /^第\s*[0-9零一二三四五六七八九十百千万两]+\s*[章回节卷部篇]\s*[:：\-–—.\s]*/;
const VI_CHAPTER_PREFIX_RE = /^(?:chương|hồi|tiết|quyển)\s*\d+\s*[:：\-–—.\s]*/i;
const EN_CHAPTER_PREFIX_RE = /^chapter\s*\d+\s*[:：\-–—.\s]*/i;
const VI_DIACRITIC_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
const TITLE_MARKER_RE = /^(?:\*\*|#+\s*)?\[?\s*(?:TIÊU\s*ĐỀ|Tiêu\s*đề|TITLE|TÊN\s*CHƯƠNG|Tên\s*chương)\s*\]?\s*[:：]\s*(.+?)\s*(?:\*\*)?$/i;

export function hasCjkChars(text: string): boolean {
  return CJK_CHAR_RE.test(text || '');
}

/**
 * True when a string looks like a chapter heading rather than a novel name
 * (e.g. "第1章 靈雨姬", "Chương 1 Linh Vũ Cơ", "Chapter 1: ...").
 */
export function isChapterTitleLike(text?: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  return (
    ZH_CHAPTER_PREFIX_RE.test(trimmed) ||
    VI_CHAPTER_PREFIX_RE.test(trimmed) ||
    EN_CHAPTER_PREFIX_RE.test(trimmed)
  );
}

/**
 * Formats a `novel_slug` (e.g. `huang-gu-wu-shen-b1dae`) into a readable title.
 */
export function formatSlugToTitle(slug?: string): string {
  const cleaned = (slug || '').trim().replace(/-[0-9a-f]{4,8}$/i, '');
  const parts = cleaned.split(/[-_]+/).filter(Boolean);
  if (parts.length === 0) return '';
  return parts.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function normalizeComparableTitle(text?: string): string {
  return (text || '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * Detects whether a novel's `title` or `chineseTitle` was mistakenly populated
 * from Chapter 1's heading (common with earlier `chapter_raw` imports).
 */
export function detectCorruptedChapterAsNovelTitle(novel: {
  title: string;
  chineseTitle?: string;
  novelSlug?: string;
  chapters?: Array<{ number: number; title: string }>;
}): {
  isCorrupted: boolean;
  badTitle: boolean;
  badChineseTitle: boolean;
  repairedTitle: string;
  repairedChineseTitle: string;
} {
  const title = (novel.title || '').trim();
  const chineseTitle = (novel.chineseTitle || '').trim();
  const slugTitle = formatSlugToTitle(novel.novelSlug);

  const firstChapter =
    novel.chapters && novel.chapters.length > 0
      ? novel.chapters.reduce((min, cur) => (cur.number < min.number ? cur : min), novel.chapters[0])
      : undefined;
  const firstChapterRawTitle = firstChapter ? stripChapterPrefix(firstChapter.title) : '';
  const firstChapterFullNoVi = firstChapter
    ? firstChapter.title.replace(VI_CHAPTER_PREFIX_RE, '').trim()
    : '';

  const normZh = normalizeComparableTitle(chineseTitle);
  const zhMatchesFirstChapter = Boolean(
    normZh &&
      ((firstChapterFullNoVi && normZh === normalizeComparableTitle(firstChapterFullNoVi)) ||
        (firstChapterRawTitle &&
          normalizeComparableTitle(stripChapterPrefix(chineseTitle)) ===
            normalizeComparableTitle(firstChapterRawTitle) &&
          isChapterTitleLike(chineseTitle)))
  );

  const badChineseTitle = Boolean(
    chineseTitle && (isChapterTitleLike(chineseTitle) || zhMatchesFirstChapter)
  );

  // Only flag `novel.title` as corrupted when it clearly looks like a chapter heading
  // AND the novel came from `chapter_raw` (has `novelSlug`) or its `chineseTitle` is corrupted.
  const badTitle = Boolean(
    title &&
      isChapterTitleLike(title) &&
      (Boolean(novel.novelSlug) || badChineseTitle)
  );

  const isCorrupted = badTitle || badChineseTitle;
  const repairedChineseTitle = badChineseTitle ? '' : chineseTitle;
  const repairedTitle = badTitle
    ? slugTitle || stripChapterPrefix(title) || title
    : title;

  return {
    isCorrupted,
    badTitle,
    badChineseTitle,
    repairedTitle,
    repairedChineseTitle,
  };
}

/**
 * True when a chapter title contains Chinese characters or Chinese chapter markers
 * (e.g. "Chương 17: 第17章 强大的威力" or "第1章 少年").
 */
export function hasNonVietnameseChapterTitle(title: string): boolean {
  const trimmed = (title || '').trim();
  if (!trimmed) return false;
  if (CJK_CHAR_RE.test(trimmed)) return true;
  // Also catch stray "第12章" style prefixes even without trailing CJK
  return /第\s*\d+\s*[章回节]/i.test(trimmed);
}

/**
 * True when a novel title is clearly Chinese or unaccented Pinyin from a raw warehouse
 * (e.g. "荒古武神" or "Huang Gu Wu Shen" from `novel_slug`).
 * Never uses a chapter-1 heading stored in `chineseTitle` as evidence of a Chinese novel name.
 */
export function needsNovelTitleTranslation(novel: {
  title: string;
  chineseTitle?: string;
  novelSlug?: string;
  chapters?: Array<{ number: number; title: string }>;
}): boolean {
  const title = (novel.title || '').trim();
  const chineseTitle = (novel.chineseTitle || '').trim();
  const validZh = chineseTitle && !isChapterTitleLike(chineseTitle) ? chineseTitle : '';
  const hasSlug = Boolean(novel.novelSlug?.trim());
  if (!title && !validZh) return false;
  // Direct Chinese novel title (skip if it's actually just "第1章 ...")
  if (CJK_CHAR_RE.test(title) && !isChapterTitleLike(title)) return true;
  // Pinyin / unaccented slug title (either paired with a real Chinese title or a raw-source slug)
  const looksUnaccentedLatin =
    !VI_DIACRITIC_RE.test(title) &&
    /^[A-Za-z0-9\s:'\-.,!?()]+$/.test(title) &&
    !isChapterTitleLike(title);
  if (looksUnaccentedLatin && ((validZh && CJK_CHAR_RE.test(validZh)) || hasSlug)) {
    return true;
  }
  return false;
}

/**
 * Strip surrounding quotes, markdown markers, and redundant Vietnamese/Chinese chapter prefixes.
 */
export function stripChapterPrefix(raw: string): string {
  let clean = (raw || '')
    .replace(/^#+\s*/, '')
    .replace(/^\*+|\*+$/g, '')
    .trim();
  // Strip outer quotes/brackets
  clean = clean.replace(/^["'“”‘’「」『』《》\[\]()]+|["'“”‘’「」『』《》\[\]]+$/g, '').trim();
  // Peel off repeated prefixes like "Chương 17: Chương 17: ..." or "Chương 17: 第17章 ..."
  for (let i = 0; i < 3; i++) {
    const next = clean
      .replace(VI_CHAPTER_PREFIX_RE, '')
      .replace(ZH_CHAPTER_PREFIX_RE, '')
      .trim();
    if (next === clean) break;
    clean = next;
  }
  return normalizeCjkPunctuation(clean).replace(/\s+/g, ' ').trim();
}

export function normalizeTranslatedChapterTitle(
  translatedRaw: string,
  chapterNumber: number
): string {
  const firstLine = (translatedRaw || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) || '';

  const markerMatch = firstLine.match(TITLE_MARKER_RE);
  const candidate = markerMatch ? markerMatch[1] : firstLine;
  const cleaned = stripChapterPrefix(candidate)
    .replace(/[。！!？?]+$/, '')
    .trim();

  if (!cleaned) {
    return `Chương ${chapterNumber}`;
  }
  return `Chương ${chapterNumber}: ${cleaned}`;
}

export function normalizeTranslatedNovelTitle(translatedRaw: string): string {
  const firstLine = (translatedRaw || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find(Boolean) || '';

  let cleaned = firstLine
    .replace(/^(?:\*\*|#+\s*)?(?:tên\s*truyện|tiêu\s*đề|title|dịch\s*tên\s*truyện)\s*[:：]\s*/i, '')
    .replace(/^\*+|\*+$/g, '')
    .replace(/^["'“”‘’《》「」『』]+|["'“”‘’《》「」『』]+$/g, '')
    .replace(/[。！!？?]+$/, '')
    .trim();
  cleaned = normalizeCjkPunctuation(cleaned).replace(/\s+/g, ' ').trim();
  return cleaned;
}

/**
 * Extract the `[TIÊU ĐỀ]: ...` first line returned alongside translated chapter content.
 * Returns `title: null` and leaves `body` untouched if the marker is missing.
 */
export function extractTranslatedChapterTitle(
  rawOutput: string,
  chapterNumber: number
): { title: string | null; body: string } {
  const trimmed = (rawOutput || '').trim();
  if (!trimmed) return { title: null, body: '' };

  const lines = trimmed.split(/\r?\n/);
  const firstNonEmptyIdx = lines.findIndex((l) => l.trim().length > 0);
  if (firstNonEmptyIdx < 0) return { title: null, body: trimmed };

  const firstLine = lines[firstNonEmptyIdx].trim();
  const match = firstLine.match(TITLE_MARKER_RE);
  let rawTitleCandidate: string | null = match ? match[1] : null;

  // Safe fallback: if the model omitted `[TIÊU ĐỀ]:` and started directly with `Chương N: <tên tiếng Việt>`
  // followed by a blank line (and no CJK chars), extract it without making an extra API call.
  if (!rawTitleCandidate) {
    const plainHeadingRe = new RegExp(
      `^(?:\\*\\*|#+\\s*)?(?:chương|hồi|tiết)\\s*${chapterNumber}\\s*[:：\\-–—]\\s*([^\\n]{1,120}?)(?:\\*\\*)?$`,
      'i'
    );
    const plainMatch = firstLine.match(plainHeadingRe);
    const nextLineIsBlank =
      firstNonEmptyIdx + 1 < lines.length && lines[firstNonEmptyIdx + 1].trim() === '';
    if (plainMatch && nextLineIsBlank && !hasCjkChars(plainMatch[1])) {
      rawTitleCandidate = firstLine.replace(/^(?:\*\*|#+\s*)|(?:\*\*)$/g, '').trim();
    }
  }

  if (!rawTitleCandidate) {
    return { title: null, body: trimmed };
  }

  const parsedTitle = normalizeTranslatedChapterTitle(rawTitleCandidate, chapterNumber);
  const restLines = lines.slice(firstNonEmptyIdx + 1);
  // Drop leading blank lines between title line and chapter body
  while (restLines.length > 0 && restLines[0].trim() === '') {
    restLines.shift();
  }
  const body = restLines.join('\n').trim();

  // Safety guard: never return an empty body if the model only emitted the title line
  if (!body) {
    return { title: null, body: trimmed };
  }

  // Only accept translated title if it no longer contains leftover CJK characters
  if (hasCjkChars(parsedTitle)) {
    return { title: null, body };
  }

  return { title: parsedTitle, body };
}
