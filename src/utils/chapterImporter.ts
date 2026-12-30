
export type ChapterPresetId =
  | 'auto'
  | 'chinese'
  | 'vietnamese'
  | 'english'
  | 'numeric'
  | 'divider'
  | 'fixed_length'
  | 'single'
  | 'custom';

export type FileEncodingOption = 'auto' | 'utf-8' | 'gb18030' | 'utf-16le';

export interface ChapterRegexPreset {
  id: ChapterPresetId;
  label: string;
  description: string;
  pattern: string;
  flags: string;
  kind: 'heading' | 'divider' | 'fixed_length' | 'single' | 'custom';
}

const HWS = '[^\\S\\n]*';
const OPT_DECOR_PREFIX = `(?:(?:\\*{1,3}|#{1,6}|>{1,3}|={2,}|-{2,}|~{2,}|•|●|◆|◇|★|☆|\\+|【|\\[|\\()${HWS})?`;
const OPT_BOOK_PREFIX = `(?:(?:Quyển|Quyen|Tập|Tap|Phần|Phan|Book|Vol\\.?|Volume)${HWS}[0-9０-９IVXLCDM]+${HWS}(?:[-–—:.,|]?${HWS})?)?`;

export const CHAPTER_REGEX_PRESETS: ChapterRegexPreset[] = [
  {
    id: 'auto',
    label: 'Tự động nhận diện (Trung / Việt / Anh)',
    description: 'Nhận diện 第...章/回/节/卷, Chương X, Chương thứ X, Hồi X, Chapter X, ngoại truyện...',
    pattern: `^${HWS}${OPT_DECOR_PREFIX}(?:(?:正文|VIP章节|最新章节)${HWS})?(?:第[0-9０-９零一二两三四五六七八九十百千万〇○]+[章回节卷集部话][^\\n]*|${OPT_BOOK_PREFIX}(?:Chương|Chuong|Hồi|Hoi|Tiết|Tiet|Phần|Phan|Mục|Muc|Ch\\.)${HWS}(?:(?:thứ|thu|số|so)${HWS})?(?:[0-9０-９]+|[IVXLCDM]+(?=${HWS}(?:[:：.\\-–—\\])】*]|$)))(?:[^\\n]*)|${OPT_BOOK_PREFIX}Chapter${HWS}(?:[0-9０-９]+|[IVXLCDM]+(?=${HWS}(?:[:：.\\-–—\\])】*]|$)))[^\\n]*|(?:Ngoại truyện|Phiên ngoại|Lời mở đầu|Văn án|Kết thúc|Vĩ thanh|Hậu ký)(?:${HWS}[:：.\\-–—]?${HWS}[^\\n]{0,60})?)$`,
    flags: 'gim',
    kind: 'heading',
  },
  {
    id: 'chinese',
    label: 'Tiếng Trung (第...章 / 回 / 节 / 卷)',
    description: 'Phù hợp truyện raw chữ Hán: 第1章, 第一百零二章, 第十回...',
    pattern: `^${HWS}${OPT_DECOR_PREFIX}(?:正文${HWS})?第[0-9０-９零一二两三四五六七八九十百千万〇○]+[章回节卷集部话][^\\n]*$`,
    flags: 'gm',
    kind: 'heading',
  },
  {
    id: 'vietnamese',
    label: 'Tiếng Việt (Chương / Hồi / Quyển)',
    description: 'Phù hợp bản convert hoặc bản dịch: Chương 1: ..., Chương thứ 12..., Hồi 12 - ...',
    pattern: `^${HWS}${OPT_DECOR_PREFIX}${OPT_BOOK_PREFIX}(?:Chương|Chuong|Hồi|Hoi|Tiết|Tiet|Phần|Phan|Mục|Muc|Ch\\.)${HWS}(?:(?:thứ|thu|số|so)${HWS})?(?:[0-9０-９]+|[IVXLCDM]+(?=${HWS}(?:[:：.\\-–—\\])】*]|$)))[^\\n]*$`,
    flags: 'gim',
    kind: 'heading',
  },
  {
    id: 'english',
    label: 'Tiếng Anh (Chapter ...)',
    description: 'Phù hợp văn bản có tiêu đề Chapter 1, Chapter 12: ...',
    pattern: `^${HWS}${OPT_DECOR_PREFIX}${OPT_BOOK_PREFIX}Chapter${HWS}(?:[0-9０-９]+|[IVXLCDM]+(?=${HWS}(?:[:：.\\-–—\\])】*]|$)))[^\\n]*$`,
    flags: 'gim',
    kind: 'heading',
  },
  {
    id: 'numeric',
    label: 'Số thứ tự đầu dòng (001. / [1] / 12、)',
    description: 'Tách các dòng bắt đầu bằng số thứ tự và tiêu đề chương.',
    pattern: `^${HWS}(?:\\[[0-9]{1,5}\\]|【[0-9]{1,5}】|[0-9]{1,5}[.)、:：]${HWS}\\S[^\\n]*)$`,
    flags: 'gm',
    kind: 'heading',
  },
  {
    id: 'divider',
    label: 'Dòng phân cách (=== / --- / ***)',
    description: 'Tách chương tại các dòng gạch ngang hoặc ký hiệu phân cách.',
    pattern: `^${HWS}(?:={3,}|-{3,}|\\*{3,}|#{3,}|—{3,})${HWS}$`,
    flags: 'gm',
    kind: 'divider',
  },
  {
    id: 'fixed_length',
    label: 'Cắt đều theo số ký tự',
    description: 'Dùng khi văn bản hoàn toàn không có tiêu đề chương.',
    pattern: '',
    flags: 'gm',
    kind: 'fixed_length',
  },
  {
    id: 'single',
    label: 'Không tách (1 chương duy nhất)',
    description: 'Giữ nguyên toàn bộ nội dung vào một chương.',
    pattern: '',
    flags: 'gm',
    kind: 'single',
  },
  {
    id: 'custom',
    label: 'Regex tùy chỉnh (Custom)',
    description: 'Tự viết biểu thức chính quy khớp đầu dòng tiêu đề chương.',
    pattern: `^${HWS}(?:第\\d+章|Chương\\s+\\d+)[^\\n]*$`,
    flags: 'gim',
    kind: 'custom',
  },
];

export interface ImportedChapterDraft {
  id: string;
  selected: boolean;
  number: number;
  title: string;
  content: string;
  charCount: number;
  wordCount: number;
  isPreamble?: boolean;
}

export interface SplitChapterOptions {
  presetId: ChapterPresetId;
  customPattern?: string;
  customFlags?: string;
  startingNumber?: number;
  preserveDetectedNumbers?: boolean;
  fixedChunkSize?: number;
  keepPreamble?: boolean;
  skipEmptyChapters?: boolean;
  trimLines?: boolean;
  stripWatermarks?: boolean;
  singleChapterTitle?: string;
}

export interface ChapterNumberGap {
  missingNumbers: number[];
  afterChapterNumber: number;
  afterChapterTitle: string;
  afterDraftId: string;
  nextChapterNumber: number;
}

export interface SplitChapterResult {
  chapters: ImportedChapterDraft[];
  matchCount: number;
  missingNumbers: number[];
  gaps: ChapterNumberGap[];
  regexError?: string;
}

export interface DetectedNovelMetadata {
  title?: string;
  chineseTitle?: string;
  author?: string;
  synopsis?: string;
}

const CHINESE_NUMERAL_DIGITS: Record<string, number> = {
  '零': 0,
  '〇': 0,
  '○': 0,
  '一': 1,
  '二': 2,
  '两': 2,
  '三': 3,
  '四': 4,
  '五': 5,
  '六': 6,
  '七': 7,
  '八': 8,
  '九': 9,
};

const CHINESE_NUMERAL_UNITS: Record<string, number> = {
  '十': 10,
  '百': 100,
  '千': 1000,
  '万': 10000,
};

export function parseChineseNumeral(str: string): number | null {
  const cleaned = str.trim().replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  if (/^\d+$/.test(cleaned)) {
    const n = Number.parseInt(cleaned, 10);
    return Number.isFinite(n) ? n : null;
  }

  let total = 0;
  let section = 0;
  let number = 0;
  let hasDigit = false;

  for (const ch of cleaned) {
    if (ch in CHINESE_NUMERAL_DIGITS) {
      number = CHINESE_NUMERAL_DIGITS[ch];
      hasDigit = true;
    } else if (ch in CHINESE_NUMERAL_UNITS) {
      const unit = CHINESE_NUMERAL_UNITS[ch];
      if (unit === 10000) {
        section = (section + number) * unit;
        total += section;
        section = 0;
        number = 0;
      } else {
        if (number === 0 && unit === 10 && !hasDigit) {
          number = 1;
        }
        section += number * unit;
        number = 0;
      }
      hasDigit = true;
    }
  }

  if (!hasDigit) return null;
  const result = total + section + number;
  return result > 0 ? result : null;
}

function parseRomanNumeral(str: string): number | null {
  const s = str.trim().toUpperCase();
  if (!/^[IVXLCDM]+$/.test(s)) return null;
  const map: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
  let total = 0;
  for (let i = 0; i < s.length; i++) {
    const cur = map[s[i]];
    const next = i + 1 < s.length ? map[s[i + 1]] : 0;
    total += cur < next ? -cur : cur;
  }
  return total > 0 ? total : null;
}

export function extractChapterNumberFromHeading(heading: string): number | null {
  const norm = heading.normalize('NFC');
  const cnMatch = norm.match(/第\s*([0-9０-９零一二两三四五六七八九十百千万〇○]+)\s*[章回节卷集话]/);
  if (cnMatch?.[1]) {
    return parseChineseNumeral(cnMatch[1]);
  }
  const viEnMatch = norm.match(
    /(?:Chương|Chuong|Hồi|Hoi|Tiết|Tiet|Phần|Phan|Mục|Muc|Chapter|Ch\.?)\s*(?:(?:thứ|thu|số|so)\s*)?([0-9０-９]+|[IVXLCDM]+(?=\s*(?:[:：.\-–—\])】*]|$)))/i
  );
  if (viEnMatch?.[1]) {
    const rawNum = viEnMatch[1].replace(/[０-９]/g, (c) =>
      String.fromCharCode(c.charCodeAt(0) - 0xfee0)
    );
    if (/^\d+$/.test(rawNum)) {
      const n = Number.parseInt(rawNum, 10);
      return Number.isFinite(n) ? n : null;
    }
    return parseRomanNumeral(rawNum);
  }
  const numStartMatch = norm.match(/^\s*[【\[]?([0-9]{1,5})(?:[\]】]|[.、:：\s])/);
  if (numStartMatch?.[1]) {
    const n = Number.parseInt(numStartMatch[1], 10);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

export function detectChapterNumberGaps(
  items: Array<{ id: string; number: number; title: string; isPreamble?: boolean }>
): { missingNumbers: number[]; gaps: ChapterNumberGap[] } {
  const nonPreamble = items.filter((item) => !item.isPreamble && item.number > 0);
  if (nonPreamble.length < 2) {
    return { missingNumbers: [], gaps: [] };
  }

  const missingNumbers: number[] = [];
  const gaps: ChapterNumberGap[] = [];

  for (let i = 1; i < nonPreamble.length; i++) {
    const prev = nonPreamble[i - 1];
    const curr = nonPreamble[i];
    const diff = curr.number - prev.number;
    if (diff > 1 && diff <= 50) {
      const skipped: number[] = [];
      for (let n = prev.number + 1; n < curr.number; n++) {
        skipped.push(n);
        missingNumbers.push(n);
      }
      gaps.push({
        missingNumbers: skipped,
        afterChapterNumber: prev.number,
        afterChapterTitle: prev.title,
        afterDraftId: prev.id,
        nextChapterNumber: curr.number,
      });
    }
  }

  return { missingNumbers, gaps };
}

const WATERMARK_LINE_PATTERNS = [
  /^\s*(?:https?:\/\/|www\.)\S+\s*$/i,
  /^\s*(?:请记住本站域名|本站域名|手机版阅读网址|手机用户请浏览|章节错误.*点此举报|天才一秒记住|笔趣阁|顶点小说|飘天文学|UU看书|起点中文网|纵横中文网|最快更新.*最新章节|求收藏|求推荐票|求月票|求订阅|求打赏|加入书签|本章未完|点击下一页继续阅读|本书由.*整理).{0,100}$/,
  /^\s*[（(【\[]?\s*(?:本章完|未完待续|求月票|求推荐|求收藏)\s*[）)】\]]?\s*$/,
  /^\s*(?:PS|P\.S|ps)\s*[:：].{0,220}$/,
  /^\s*(?:Nguồn|Website|Đọc truyện tại|Truyện được đăng tại|TruyenFull|TangThuVien|Mê Truyện Chữ|WikiDich|SangTacViet|Metruyenchu)\s*[:：]?\s*\S*.*$/i,
  /^\s*[-=*_~—]{4,}\s*$/,
];

export interface CleanRawNovelOptions {
  stripAds?: boolean;
  removeDuplicateTitle?: string;
  fixSpacing?: boolean;
}

export interface CleanRawNovelResult {
  cleanedText: string;
  removedLines: number;
  savedChars: number;
}

export function cleanRawNovelText(
  text: string,
  options: CleanRawNovelOptions = {}
): CleanRawNovelResult {
  const stripAds = options.stripAds ?? true;
  const fixSpacing = options.fixSpacing ?? true;
  const originalLen = text.length;

  const normalized = text
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\uFEFF\u200B-\u200F\u202A-\u202E\u2060]/g, '')
    .replace(/\u3000+/g, ' ');

  const rawLines = normalized.split('\n');
  const outLines: string[] = [];
  let removedLines = 0;

  const normTitle = options.removeDuplicateTitle
    ? options.removeDuplicateTitle.replace(/\s+/g, ' ').trim().toLowerCase()
    : '';

  for (let i = 0; i < rawLines.length; i++) {
    let line = rawLines[i];
    if (fixSpacing) {
      line = line.replace(/^[^\S\n]+|[^\S\n]+$/g, '');
    }
    const trimmed = line.trim();

    if (normTitle && outLines.length === 0 && trimmed) {
      const candidate = trimmed.replace(/\s+/g, ' ').toLowerCase();
      if (candidate === normTitle) {
        removedLines++;
        continue;
      }
    }

    if (stripAds && trimmed) {
      const isAd = WATERMARK_LINE_PATTERNS.some((re) => re.test(trimmed));
      if (isAd) {
        removedLines++;
        continue;
      }
    }

    outLines.push(line);
  }

  let joined = outLines.join('\n');
  if (fixSpacing) {
    joined = joined.replace(/\n{3,}/g, '\n\n').trim();
  } else {
    joined = joined.trim();
  }

  return {
    cleanedText: joined,
    removedLines,
    savedChars: Math.max(0, originalLen - joined.length),
  };
}

export function cleanImportedContent(
  text: string,
  options: { trimLines?: boolean; stripWatermarks?: boolean }
): string {
  return cleanRawNovelText(text, {
    stripAds: Boolean(options.stripWatermarks),
    fixSpacing: Boolean(options.trimLines),
  }).cleanedText;
}

function countWordsApprox(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  // Count CJK characters + whitespace-delimited Latin/Vietnamese words
  const cjk = (trimmed.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
  const nonCjk = trimmed.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, ' ').trim();
  const latinWords = nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0;
  return cjk + latinWords;
}

function makeDraft(
  idx: number,
  number: number,
  title: string,
  content: string,
  isPreamble = false
): ImportedChapterDraft {
  return {
    id: `draft-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    selected: true,
    number,
    title: title.trim() || `Chương ${number}`,
    content,
    charCount: content.length,
    wordCount: countWordsApprox(content),
    isPreamble,
  };
}

export function detectNovelMetadata(rawText: string, filename?: string): DetectedNovelMetadata {
  const result: DetectedNovelMetadata = {};
  const lines = rawText
    .replace(/\r\n?/g, '\n')
    .replace(/\uFEFF/g, '')
    .split('\n')
    .slice(0, 45);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // Stop inspecting metadata once a real chapter heading starts
    if (/^(?:第[0-9一二两三四五六七八九十百千万〇○]+[章回节卷]|Chương\s+\d+|Chapter\s+\d+)/i.test(line)) {
      break;
    }

    const cnTitleMatch = line.match(/^(?:书名|小说名|作品名)\s*[:：]\s*(.+)$/);
    if (cnTitleMatch?.[1] && !result.chineseTitle) {
      const val = cnTitleMatch[1].replace(/[《》「」【】]/g, '').trim();
      result.chineseTitle = val;
      if (!result.title) result.title = val;
      continue;
    }

    const viTitleMatch = line.match(/^(?:Tên truyện|Truyện|Tác phẩm)\s*[:：]\s*(.+)$/i);
    if (viTitleMatch?.[1] && !result.title) {
      result.title = viTitleMatch[1].trim();
      continue;
    }

    const bookBracketMatch = line.match(/^《([^》]{2,40})》$/);
    if (bookBracketMatch?.[1] && !result.chineseTitle) {
      result.chineseTitle = bookBracketMatch[1].trim();
      if (!result.title) result.title = bookBracketMatch[1].trim();
      continue;
    }

    const authorMatch = line.match(/^(?:作者|Tác giả|Author)\s*[:：]\s*(.+)$/i);
    if (authorMatch?.[1] && !result.author) {
      result.author = authorMatch[1].trim();
      continue;
    }

    const synMatch = line.match(/^(?:内容简介|简介|Giới thiệu|Văn án|Tóm tắt)\s*[:：]\s*(.*)$/i);
    if (synMatch && !result.synopsis) {
      const rest: string[] = [];
      if (synMatch[1]?.trim()) rest.push(synMatch[1].trim());
      for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
        const nextLine = lines[j].trim();
        if (!nextLine) break;
        if (/^(?:第[0-9一二两三四五六七八九十百千万〇○]+[章回节卷]|Chương\s+\d+|Chapter\s+\d+)/i.test(nextLine)) {
          break;
        }
        rest.push(nextLine);
      }
      if (rest.length > 0) result.synopsis = rest.join('\n').slice(0, 500);
    }
  }

  if (!result.title && filename) {
    const cleanName = filename
      .replace(/\.[^.]+$/, '')
      .replace(/[_-]+/g, ' ')
      .trim();
    if (cleanName) {
      if (/[\u4e00-\u9fff]/.test(cleanName)) {
        result.chineseTitle = result.chineseTitle || cleanName;
      }
      result.title = cleanName;
    }
  }

  return result;
}

function cleanHeadingTitle(rawHeading: string): string {
  let h = rawHeading.replace(/^[^\S\n]+|[^\S\n]+$/g, '');
  // Strip outer Markdown heading/bold markers if present
  h = h.replace(/^#{1,6}\s+/, '');
  h = h.replace(/^\*{2}(.+)\*{2}$/, '$1');
  h = h.replace(/^>{1,2}\s+/, '');
  return h.trim();
}

export function splitTextIntoChapters(
  rawInput: string,
  options: SplitChapterOptions
): SplitChapterResult {
  const normalized = rawInput
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\uFEFF\u200B-\u200D]/g, '')
    .trim();
  if (!normalized) {
    return { chapters: [], matchCount: 0, missingNumbers: [], gaps: [] };
  }

  const startNum = Math.max(1, options.startingNumber ?? 1);
  const trimLines = options.trimLines ?? true;
  const stripWatermarks = options.stripWatermarks ?? false;
  const skipEmpty = options.skipEmptyChapters ?? true;
  const keepPreamble = options.keepPreamble ?? true;
  const preserveNum = options.preserveDetectedNumbers ?? false;

  const preset = CHAPTER_REGEX_PRESETS.find((p) => p.id === options.presetId) || CHAPTER_REGEX_PRESETS[0];

  // Mode 1: Single chapter (no split)
  if (preset.kind === 'single') {
    const body = cleanImportedContent(normalized, { trimLines, stripWatermarks });
    if (!body) return { chapters: [], matchCount: 0, missingNumbers: [], gaps: [] };
    return {
      chapters: [
        makeDraft(0, startNum, options.singleChapterTitle?.trim() || `Chương ${startNum}`, body),
      ],
      matchCount: 1,
      missingNumbers: [],
      gaps: [],
    };
  }

  // Mode 2: Fixed character length chunking
  if (preset.kind === 'fixed_length') {
    const chunkSize = Math.max(500, options.fixedChunkSize ?? 3000);
    const cleaned = cleanImportedContent(normalized, { trimLines, stripWatermarks });
    const paragraphs = cleaned.split(/\n+/);
    const drafts: ImportedChapterDraft[] = [];
    let buffer = '';
    let idx = 0;

    for (const para of paragraphs) {
      if (buffer.length + para.length + 2 > chunkSize && buffer.trim().length > 0) {
        const num = startNum + drafts.length;
        drafts.push(makeDraft(idx++, num, `Chương ${num}`, buffer.trim()));
        buffer = para;
      } else {
        buffer = buffer ? `${buffer}\n\n${para}` : para;
      }
    }
    if (buffer.trim()) {
      const num = startNum + drafts.length;
      drafts.push(makeDraft(idx++, num, `Chương ${num}`, buffer.trim()));
    }
    return { chapters: drafts, matchCount: drafts.length, missingNumbers: [], gaps: [] };
  }

  // Mode 3: Regex heading or divider split
  const patternStr =
    preset.kind === 'custom' ? (options.customPattern || '').trim() : preset.pattern;
  const rawFlags = preset.kind === 'custom' ? options.customFlags || 'gm' : preset.flags;

  if (!patternStr) {
    return {
      chapters: [],
      matchCount: 0,
      missingNumbers: [],
      gaps: [],
      regexError: 'Biểu thức Regex không được để trống.',
    };
  }

  // Ensure global + multiline flags safely without duplicates
  const flagSet = new Set(rawFlags.replace(/[^gimsu]/g, '').split(''));
  flagSet.add('g');
  flagSet.add('m');
  const safeFlags = Array.from(flagSet).join('');

  let regex: RegExp;
  try {
    regex = new RegExp(patternStr, safeFlags);
  } catch (err) {
    return {
      chapters: [],
      matchCount: 0,
      missingNumbers: [],
      gaps: [],
      regexError: err instanceof Error ? err.message : 'Regex không hợp lệ.',
    };
  }

  const matches: Array<{ index: number; length: number; text: string }> = [];
  let match: RegExpExecArray | null;
  let guard = 0;
  while ((match = regex.exec(normalized)) !== null) {
    matches.push({
      index: match.index,
      length: match[0].length,
      text: match[0],
    });
    if (match[0].length === 0) {
      regex.lastIndex += 1;
    }
    guard += 1;
    if (guard > 20000) break;
  }

  if (matches.length === 0) {
    const body = cleanImportedContent(normalized, { trimLines, stripWatermarks });
    return {
      chapters: body
        ? [makeDraft(0, startNum, options.singleChapterTitle?.trim() || `Chương ${startNum}`, body)]
        : [],
      matchCount: 0,
      missingNumbers: [],
      gaps: [],
    };
  }

  const drafts: ImportedChapterDraft[] = [];

  // Handle divider mode
  if (preset.kind === 'divider') {
    const segments: string[] = [];
    let cursor = 0;
    for (const m of matches) {
      const part = normalized.slice(cursor, m.index).trim();
      if (part) segments.push(part);
      cursor = m.index + m.length;
    }
    const tail = normalized.slice(cursor).trim();
    if (tail) segments.push(tail);

    segments.forEach((seg, idx) => {
      const lines = seg.split('\n');
      const firstLine = lines[0]?.trim() || '';
      const looksLikeTitle = firstLine.length > 0 && firstLine.length <= 80 && lines.length > 1;
      const title = looksLikeTitle ? cleanHeadingTitle(firstLine) : `Chương ${startNum + drafts.length}`;
      const rawBody = looksLikeTitle ? lines.slice(1).join('\n') : seg;
      const body = cleanImportedContent(rawBody, { trimLines, stripWatermarks });
      if (skipEmpty && !body) return;
      const num =
        (preserveNum ? extractChapterNumberFromHeading(title) : null) ??
        startNum + drafts.length;
      drafts.push(makeDraft(idx, num, title, body));
    });

    const { missingNumbers, gaps } = detectChapterNumberGaps(drafts);
    return { chapters: drafts, matchCount: matches.length, missingNumbers, gaps };
  }

  // Heading mode
  const firstIdx = matches[0].index;
  if (keepPreamble && firstIdx > 0) {
    const preambleRaw = normalized.slice(0, firstIdx);
    const preamble = cleanImportedContent(preambleRaw, { trimLines, stripWatermarks });
    if (preamble.length >= 25) {
      drafts.push(makeDraft(0, Math.max(0, startNum - 1), 'Văn án / Lời mở đầu', preamble, true));
    }
  }

  for (let i = 0; i < matches.length; i++) {
    const cur = matches[i];
    const heading = cleanHeadingTitle(cur.text);
    const contentStart = cur.index + cur.length;
    const contentEnd = i + 1 < matches.length ? matches[i + 1].index : normalized.length;
    const rawBody = normalized.slice(contentStart, contentEnd);
    const body = cleanImportedContent(rawBody, { trimLines, stripWatermarks });

    if (skipEmpty && !body) continue;

    const seqFallback = drafts.filter((d) => !d.isPreamble).length + startNum;
    const num = (preserveNum ? extractChapterNumberFromHeading(heading) : null) ?? seqFallback;
    drafts.push(makeDraft(i + 1, num, heading, body, false));
  }

  const { missingNumbers, gaps } = detectChapterNumberGaps(drafts);
  return {
    chapters: drafts,
    matchCount: matches.length,
    missingNumbers,
    gaps,
  };
}

export function naturalSortFiles(files: File[]): File[] {
  return [...files].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
  );
}

export async function readTextFileWithEncoding(
  file: File,
  encoding: FileEncodingOption = 'auto'
): Promise<{ text: string; detectedEncoding: string }> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  if (encoding !== 'auto') {
    const decoder = new TextDecoder(encoding, { fatal: false });
    return { text: decoder.decode(bytes), detectedEncoding: encoding };
  }

  // Check BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return {
      text: new TextDecoder('utf-8').decode(bytes),
      detectedEncoding: 'utf-8',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return {
      text: new TextDecoder('utf-16le').decode(bytes),
      detectedEncoding: 'utf-16le',
    };
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return {
      text: new TextDecoder('utf-16be').decode(bytes),
      detectedEncoding: 'utf-16be',
    };
  }

  const utf8Text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  const utf8BadCount = (utf8Text.match(/\uFFFD/g) || []).length;
  if (utf8BadCount === 0) {
    return { text: utf8Text, detectedEncoding: 'utf-8' };
  }

  try {
    const gbkText = new TextDecoder('gb18030', { fatal: false }).decode(bytes);
    const gbkBadCount = (gbkText.match(/\uFFFD/g) || []).length;
    if (gbkBadCount < utf8BadCount) {
      return { text: gbkText, detectedEncoding: 'gb18030' };
    }
  } catch {
    // Fallback if browser doesn't support gb18030
  }

  return { text: utf8Text, detectedEncoding: 'utf-8' };
}

function htmlToPlainText(html: string): { title: string; body: string } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');

  // Remove script/style/nav
  doc.querySelectorAll('script, style, nav').forEach((el) => el.remove());

  const hTag = doc.querySelector('h1, h2, h3, title');
  const title = hTag?.textContent?.replace(/\s+/g, ' ').trim() || '';

  // Convert block tags into newlines cleanly
  const blockTags = doc.querySelectorAll('p, div, h1, h2, h3, h4, h5, h6, li, blockquote');
  let body = '';
  if (blockTags.length > 0) {
    const parts: string[] = [];
    doc.body.querySelectorAll('p, h1, h2, h3, h4, h5, h6, li, blockquote').forEach((el) => {
      const txt = el.textContent?.replace(/\u00a0/g, ' ').trim();
      if (txt) parts.push(txt);
    });
    if (parts.length > 0) {
      // Drop first element if it duplicates the extracted title
      if (title && parts[0] === title) {
        parts.shift();
      }
      body = parts.join('\n\n');
    }
  }

  if (!body) {
    body = (doc.body?.textContent || '')
      .replace(/\r\n?/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  return { title, body: body.trim() };
}

export async function parseEpubFile(file: File): Promise<{
  metadata: DetectedNovelMetadata;
  chapters: ImportedChapterDraft[];
}> {
  const buffer = await file.arrayBuffer();
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);

  // Locate container.xml
  const containerFile = zip.file('META-INF/container.xml');
  if (!containerFile) {
    throw new Error('File EPUB không hợp lệ (thiếu META-INF/container.xml).');
  }
  const containerXml = await containerFile.async('text');
  const parser = new DOMParser();
  const containerDoc = parser.parseFromString(containerXml, 'application/xml');
  const rootfileEl = containerDoc.querySelector('rootfile');
  const opfPath = rootfileEl?.getAttribute('full-path');
  if (!opfPath) {
    throw new Error('Không tìm thấy tệp cấu trúc OPF trong EPUB.');
  }

  const opfFile = zip.file(opfPath);
  if (!opfFile) {
    throw new Error(`Không đọc được tệp ${opfPath} trong EPUB.`);
  }
  const opfXml = await opfFile.async('text');
  const opfDoc = parser.parseFromString(opfXml, 'application/xml');

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';

  const titleEl =
    opfDoc.getElementsByTagName('dc:title')[0] || opfDoc.querySelector('title');
  const creatorEl =
    opfDoc.getElementsByTagName('dc:creator')[0] || opfDoc.querySelector('creator');
  const descEl =
    opfDoc.getElementsByTagName('dc:description')[0] || opfDoc.querySelector('description');

  const rawTitle = titleEl?.textContent?.trim() || file.name.replace(/\.epub$/i, '');
  const metadata: DetectedNovelMetadata = {
    title: rawTitle,
    chineseTitle: /[\u4e00-\u9fff]/.test(rawTitle) ? rawTitle : undefined,
    author: creatorEl?.textContent?.trim() || undefined,
    synopsis: descEl?.textContent?.replace(/<[^>]+>/g, '').trim() || undefined,
  };

  // Build manifest map
  const manifestMap = new Map<string, { href: string; mediaType: string }>();
  opfDoc.querySelectorAll('manifest > item').forEach((item) => {
    const id = item.getAttribute('id');
    const href = item.getAttribute('href');
    const mediaType = item.getAttribute('media-type') || '';
    if (id && href) {
      manifestMap.set(id, { href: decodeURIComponent(href), mediaType });
    }
  });

  // Walk spine order
  const chapters: ImportedChapterDraft[] = [];
  const spineItems = Array.from(opfDoc.querySelectorAll('spine > itemref'));

  for (let i = 0; i < spineItems.length; i++) {
    const idref = spineItems[i].getAttribute('idref');
    if (!idref) continue;
    const item = manifestMap.get(idref);
    if (!item) continue;
    if (!item.mediaType.includes('html') && !/\.x?html?$/i.test(item.href)) continue;

    const fullHref = opfDir + item.href.replace(/^\//, '');
    const htmlEntry = zip.file(fullHref) || zip.file(item.href);
    if (!htmlEntry) continue;

    const html = await htmlEntry.async('text');
    const { title, body } = htmlToPlainText(html);
    if (!body || body.length < 15) continue;

    // Skip obvious cover/nav pages if tiny
    const lowerHref = item.href.toLowerCase();
    if ((lowerHref.includes('cover') || lowerHref.includes('nav') || lowerHref.includes('toc')) && body.length < 120) {
      continue;
    }

    const num = chapters.length + 1;
    const fallbackTitle = title || `Chương ${num}`;
    chapters.push(makeDraft(chapters.length, num, fallbackTitle, body));
  }

  return { metadata, chapters };
}
