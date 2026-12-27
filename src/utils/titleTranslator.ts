import { normalizeCjkPunctuation } from './hanziScanner';

const CJK_CHAR_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const ZH_CHAPTER_PREFIX_RE = /^第\s*[0-9零一二三四五六七八九十百千万两]+\s*[章回节卷部篇]\s*[:：\-–—.\s]*/;
const VI_CHAPTER_PREFIX_RE = /^(?:chương|hồi|tiết|quyển)\s*\d+\s*[:：\-–—.\s]*/i;
const VI_DIACRITIC_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;
const TITLE_MARKER_RE = /^(?:\*\*|#+\s*)?\[?\s*(?:TIÊU\s*ĐỀ|Tiêu\s*đề|TITLE|TÊN\s*CHƯƠNG|Tên\s*chương)\s*\]?\s*[:：]\s*(.+?)\s*(?:\*\*)?$/i;

export function hasCjkChars(text: string): boolean {
  return CJK_CHAR_RE.test(text || '');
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
 * True when a novel title is clearly Chinese or Pinyin from a raw warehouse
 * (e.g. "荒古武神" or "Huang Gu Wu Shen" paired with chineseTitle "荒古武神").
 */
export function needsNovelTitleTranslation(novel: {
  title: string;
  chineseTitle?: string;
}): boolean {
  const title = (novel.title || '').trim();
  const chineseTitle = (novel.chineseTitle || '').trim();
  if (!title && !chineseTitle) return false;
  // Direct Chinese title
  if (CJK_CHAR_RE.test(title)) return true;
  // Pinyin / unaccented title paired with a real Chinese title
  if (
    chineseTitle &&
    CJK_CHAR_RE.test(chineseTitle) &&
    !VI_DIACRITIC_RE.test(title) &&
    /^[A-Za-z0-9\s:'\-.,!?()]+$/.test(title)
  ) {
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
  if (!match) {
    return { title: null, body: trimmed };
  }

  const parsedTitle = normalizeTranslatedChapterTitle(match[1], chapterNumber);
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
