import type { GlossaryEntry, Novel } from '../types/xianxia';

export interface HanVietSyllableStat {
  id: string;
  syllable: string;
  displayLabel: string;
  entryCount: number;
  novelHits: number;
  topHanzi: string | null;
  hanziVariants: Array<{ hanzi: string; count: number }>;
  categoryCounts: Record<GlossaryEntry['category'], number>;
  dominantCategory: GlossaryEntry['category'];
  sampleEntries: Array<{ hanzi: string; vietnamese: string; category: GlossaryEntry['category'] }>;
}

export interface GlossaryTermUsageStat {
  id: string;
  hanzi: string;
  vietnamese: string;
  displayLabel: string;
  category: GlossaryEntry['category'];
  novelId?: string;
  count: number;
  chapterCount: number;
  totalChapters: number;
}

export interface GlossaryCategoryStat {
  category: GlossaryEntry['category'];
  entryCount: number;
  entryPct: number;
  novelHits: number;
  hitsPct: number;
  color: string;
}

export interface HanVietGlossaryAnalysis {
  totalEntries: number;
  globalEntries: number;
  novelScopedEntries: number;
  uniqueSyllables: number;
  repeatedSyllablesCount: number;
  totalNovelHits: number;
  matchedEntriesInNovels: number;
  syllables: HanVietSyllableStat[];
  termUsages: GlossaryTermUsageStat[];
  categories: GlossaryCategoryStat[];
}

export const GLOSSARY_CATEGORY_COLORS: Record<GlossaryEntry['category'], string> = {
  'Cảnh Giới': 'var(--cinnabar-accent)',
  'Nhân Vật': 'var(--jade-accent)',
  'Tông Môn': '#B45309',
  'Địa Danh': '#0F766E',
  'Công Pháp': '#3B5B75',
  'Pháp Bảo': '#6D28D9',
  'Danh Xưng': '#854D0E',
  'Khác': 'var(--ink-muted)',
};

const ALL_CATEGORIES: GlossaryEntry['category'][] = [
  'Cảnh Giới',
  'Nhân Vật',
  'Tông Môn',
  'Địa Danh',
  'Công Pháp',
  'Pháp Bảo',
  'Danh Xưng',
  'Khác',
];

const VIET_FUNCTION_STOPWORDS = new Set([
  'của',
  'và',
  'hoặc',
  'hay',
  'trong',
  'ngoài',
  'trên',
  'dưới',
  'giữa',
  'với',
  'cho',
  'bởi',
  'từ',
  'đến',
  'tại',
  'về',
  'như',
  'là',
  'bị',
  'được',
  'các',
  'những',
  'một',
  'hai',
  'ba',
  'bốn',
  'sáu',
  'bảy',
  'tám',
  'chín',
  'mười',
  'cái',
  'chiếc',
  'con',
  'việc',
  'sự',
  'khi',
  'lúc',
  'này',
  'kia',
  'đó',
  'nếu',
  'thì',
  'mà',
  'để',
  'không',
  'chưa',
  'đã',
  'đang',
  'sẽ',
]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildNeedleRegex(needle: string, caseInsensitive: boolean): RegExp | null {
  const clean = needle.trim();
  if (!clean) return null;
  const escaped = escapeRegExp(clean);
  const isLatin = /[a-zA-ZÀ-ỹ]/.test(clean);
  const pattern = isLatin
    ? `(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`
    : escaped;
  return new RegExp(pattern, caseInsensitive ? 'giu' : 'gu');
}

function countWithRegex(haystack: string, regex: RegExp | null): number {
  if (!haystack || !regex) return 0;
  regex.lastIndex = 0;
  const matches = haystack.match(regex);
  return matches ? matches.length : 0;
}

function capitalizeWord(word: string): string {
  if (!word) return word;
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function extractHanziChars(raw: string): string[] {
  return Array.from(raw.trim()).filter((ch) => /[\u4e00-\u9fff]/.test(ch));
}

function extractVietnameseTokens(raw: string): string[] {
  // Remove parenthetical explanatory glosses if present (e.g. "Trúc Cơ (cảnh giới)")
  const primary = raw.replace(/\([^)]*\)/g, ' ').trim();
  const splitParts = primary
    .split(/[\s/,.;:!?'"“”「」『』\-–—]+/)
    .map((t) => t.trim())
    .filter((t) => /[a-zA-ZÀ-ỹ]/.test(t));
  return splitParts;
}

function createEmptyCategoryCounts(): Record<GlossaryEntry['category'], number> {
  return {
    'Cảnh Giới': 0,
    'Nhân Vật': 0,
    'Tông Môn': 0,
    'Địa Danh': 0,
    'Công Pháp': 0,
    'Pháp Bảo': 0,
    'Danh Xưng': 0,
    'Khác': 0,
  };
}

export function analyzeGlossaryHanViet(
  glossary: GlossaryEntry[],
  novels: Novel[],
  options?: {
    novelId?: string; // 'all' or '__all__' or specific novel id
  }
): HanVietGlossaryAnalysis {
  const scopeNovelId =
    options?.novelId && options.novelId !== 'all' && options.novelId !== '__all__'
      ? options.novelId
      : undefined;

  const targetNovels = scopeNovelId
    ? novels.filter((n) => n.id === scopeNovelId)
    : novels;

  const targetChapters = targetNovels.flatMap((novel) => novel.chapters);
  const totalChapters = targetChapters.length;

  let globalEntries = 0;
  let novelScopedEntries = 0;

  const categoryEntryCounts = createEmptyCategoryCounts();
  const categoryNovelHits = createEmptyCategoryCounts();

  // Pre-compile chapter texts once
  const preparedChapters = targetChapters.map((ch) => ({
    id: ch.id,
    hasTrans: ch.translatedText.trim().length > 0,
    hasRaw: ch.rawText.trim().length > 0,
    transText: ch.translatedText,
    rawText: ch.rawText,
  }));

  const termUsages: GlossaryTermUsageStat[] = [];

  interface SyllableAcc {
    id: string;
    entryIds: Set<string>;
    novelHits: number;
    hanziMap: Map<string, number>;
    categoryCounts: Record<GlossaryEntry['category'], number>;
    sampleEntries: Array<{ hanzi: string; vietnamese: string; category: GlossaryEntry['category'] }>;
  }

  const syllableMap = new Map<string, SyllableAcc>();

  let totalNovelHits = 0;
  let matchedEntriesInNovels = 0;

  for (const entry of glossary) {
    if (entry.novelId) novelScopedEntries += 1;
    else globalEntries += 1;

    const cat = ALL_CATEGORIES.includes(entry.category) ? entry.category : 'Khác';
    categoryEntryCounts[cat] += 1;

    const hClean = entry.hanzi.trim();
    const vClean = entry.vietnamese.trim();

    // 1. Measure real usage in target chapters (avoiding double-counting raw + translated of same chapter)
    const vRegex = buildNeedleRegex(vClean, true);
    const hRegex = buildNeedleRegex(hClean, false);

    let entryHits = 0;
    let entryChapterCount = 0;

    if (preparedChapters.length > 0 && (vRegex || hRegex)) {
      // If entry is scoped to a specific novel and we're analyzing all novels, restrict matching to that novel's chapters
      const chaptersForEntry = entry.novelId
        ? targetNovels
            .filter((n) => n.id === entry.novelId)
            .flatMap((n) => n.chapters)
            .map((ch) => ({
              hasTrans: ch.translatedText.trim().length > 0,
              hasRaw: ch.rawText.trim().length > 0,
              transText: ch.translatedText,
              rawText: ch.rawText,
            }))
        : preparedChapters;

      for (const ch of chaptersForEntry) {
        let chHits = 0;
        if (ch.hasTrans) {
          chHits = countWithRegex(ch.transText, vRegex) + countWithRegex(ch.transText, hRegex);
          if (chHits === 0 && ch.hasRaw) {
            chHits = countWithRegex(ch.rawText, hRegex);
          }
        } else if (ch.hasRaw) {
          chHits = countWithRegex(ch.rawText, hRegex);
        }
        if (chHits > 0) {
          entryHits += chHits;
          entryChapterCount += 1;
        }
      }
    }

    if (entryHits > 0) {
      matchedEntriesInNovels += 1;
      totalNovelHits += entryHits;
      categoryNovelHits[cat] += entryHits;
    }

    termUsages.push({
      id: entry.id,
      hanzi: hClean,
      vietnamese: vClean,
      displayLabel: vClean ? capitalizeWord(vClean) : hClean,
      category: cat,
      novelId: entry.novelId,
      count: entryHits,
      chapterCount: entryChapterCount,
      totalChapters,
    });

    // 2. Tokenize Sino-Vietnamese syllables & align with Hanzi characters when 1-to-1
    const vTokens = extractVietnameseTokens(vClean);
    const hanziChars = extractHanziChars(hClean);
    const canAlign = hanziChars.length > 0 && hanziChars.length === vTokens.length;

    const seenSyllablesInEntry = new Set<string>();

    vTokens.forEach((rawToken, idx) => {
      const lower = rawToken.toLowerCase();
      if (VIET_FUNCTION_STOPWORDS.has(lower)) return;
      if (/^\d+$/.test(lower)) return;

      let acc = syllableMap.get(lower);
      if (!acc) {
        acc = {
          id: lower,
          entryIds: new Set<string>(),
          novelHits: 0,
          hanziMap: new Map<string, number>(),
          categoryCounts: createEmptyCategoryCounts(),
          sampleEntries: [],
        };
        syllableMap.set(lower, acc);
      }

      if (!seenSyllablesInEntry.has(lower)) {
        seenSyllablesInEntry.add(lower);
        acc.entryIds.add(entry.id);
        acc.novelHits += entryHits;
        acc.categoryCounts[cat] += 1;
        if (acc.sampleEntries.length < 5) {
          acc.sampleEntries.push({
            hanzi: hClean,
            vietnamese: vClean,
            category: cat,
          });
        }
      }

      if (canAlign) {
        const ch = hanziChars[idx];
        acc.hanziMap.set(ch, (acc.hanziMap.get(ch) || 0) + 1);
      }
    });
  }

  const syllables: HanVietSyllableStat[] = Array.from(syllableMap.values())
    .map((acc) => {
      const hanziVariants = Array.from(acc.hanziMap.entries())
        .map(([hanzi, count]) => ({ hanzi, count }))
        .sort((a, b) => b.count - a.count);

      const topHanzi = hanziVariants[0]?.hanzi || null;
      const syllableDisplay = capitalizeWord(acc.id);
      const displayLabel = topHanzi ? `${syllableDisplay} · ${topHanzi}` : syllableDisplay;

      let dominantCategory: GlossaryEntry['category'] = 'Khác';
      let bestCatCount = -1;
      for (const cat of ALL_CATEGORIES) {
        if (acc.categoryCounts[cat] > bestCatCount) {
          bestCatCount = acc.categoryCounts[cat];
          dominantCategory = cat;
        }
      }

      return {
        id: acc.id,
        syllable: syllableDisplay,
        displayLabel,
        entryCount: acc.entryIds.size,
        novelHits: acc.novelHits,
        topHanzi,
        hanziVariants: hanziVariants.slice(0, 4),
        categoryCounts: acc.categoryCounts,
        dominantCategory,
        sampleEntries: acc.sampleEntries,
      };
    })
    .sort(
      (a, b) =>
        b.entryCount - a.entryCount ||
        b.novelHits - a.novelHits ||
        a.syllable.localeCompare(b.syllable, 'vi')
    );

  termUsages.sort(
    (a, b) =>
      b.count - a.count ||
      b.chapterCount - a.chapterCount ||
      a.vietnamese.localeCompare(b.vietnamese, 'vi')
  );

  const totalEntries = glossary.length;
  const categories: GlossaryCategoryStat[] = ALL_CATEGORIES.map((category) => {
    const entryCount = categoryEntryCounts[category];
    const novelHits = categoryNovelHits[category];
    return {
      category,
      entryCount,
      entryPct: totalEntries > 0 ? Math.round((entryCount / totalEntries) * 1000) / 10 : 0,
      novelHits,
      hitsPct: totalNovelHits > 0 ? Math.round((novelHits / totalNovelHits) * 1000) / 10 : 0,
      color: GLOSSARY_CATEGORY_COLORS[category],
    };
  });

  const repeatedSyllablesCount = syllables.filter((s) => s.entryCount >= 2).length;

  return {
    totalEntries,
    globalEntries,
    novelScopedEntries,
    uniqueSyllables: syllables.length,
    repeatedSyllablesCount,
    totalNovelHits,
    matchedEntriesInNovels,
    syllables,
    termUsages,
    categories,
  };
}
