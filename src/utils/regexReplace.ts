import type { Novel } from '../types/xianxia';

export interface RegexReplaceOptions {
  useRegex: boolean;
  caseSensitive: boolean;
}

export interface RegexPreviewSample {
  chapterId: string;
  chapterNumber: number;
  before: string;
  after: string;
}

export interface RegexPreviewResult {
  valid: boolean;
  error?: string;
  totalHits: number;
  affectedChapters: number;
  samples: RegexPreviewSample[];
}

export function buildSearchRegex(
  pattern: string,
  options: RegexReplaceOptions
): { regex: RegExp | null; error?: string } {
  if (!pattern) return { regex: null };
  const flags = options.caseSensitive ? 'g' : 'gi';
  try {
    const source = options.useRegex
      ? pattern
      : pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return { regex: new RegExp(source, flags) };
  } catch (err) {
    return {
      regex: null,
      error: err instanceof Error ? err.message : 'Biểu thức Regex không hợp lệ.',
    };
  }
}

/**
 * Preview matches across translated chapters with bounded sample extraction to prevent lag.
 */
export function previewFindReplaceInNovel(
  novel: Novel | undefined,
  pattern: string,
  replacement: string,
  options: RegexReplaceOptions,
  maxSamples = 8
): RegexPreviewResult {
  if (!novel || !pattern) {
    return { valid: true, totalHits: 0, affectedChapters: 0, samples: [] };
  }
  const { regex, error } = buildSearchRegex(pattern, options);
  if (!regex) {
    return { valid: false, error, totalHits: 0, affectedChapters: 0, samples: [] };
  }

  let totalHits = 0;
  let affectedChapters = 0;
  const samples: RegexPreviewSample[] = [];

  for (const ch of novel.chapters) {
    const text = ch.translatedText;
    if (!text) continue;

    regex.lastIndex = 0;
    let chHits = 0;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(text)) !== null) {
      if (m[0].length === 0) {
        regex.lastIndex++;
        continue;
      }
      chHits++;
      if (samples.length < maxSamples) {
        const start = Math.max(0, m.index - 24);
        const end = Math.min(text.length, m.index + m[0].length + 24);
        const beforeSlice = text.slice(start, end).replace(/\s+/g, ' ');
        let replacedWord = replacement;
        if (options.useRegex) {
          try {
            replacedWord = m[0].replace(
              new RegExp(regex.source, options.caseSensitive ? '' : 'i'),
              replacement
            );
          } catch {
            replacedWord = replacement;
          }
        }
        const afterSlice = `${text.slice(start, m.index)}${replacedWord}${text.slice(
          m.index + m[0].length,
          end
        )}`.replace(/\s+/g, ' ');
        samples.push({
          chapterId: ch.id,
          chapterNumber: ch.number,
          before: `…${beforeSlice}…`,
          after: `…${afterSlice}…`,
        });
      }
      if (chHits > 5000) break; // safety guard against catastrophic patterns
    }

    if (chHits > 0) {
      totalHits += chHits;
      affectedChapters++;
    }
  }

  return { valid: true, totalHits, affectedChapters, samples };
}

export function applyFindReplaceInNovel(
  novel: Novel,
  pattern: string,
  replacement: string,
  options: RegexReplaceOptions
): {
  replacedCount: number;
  affectedChapters: number;
  previousTexts: Record<string, string>;
  nextTexts: Record<string, string>;
} {
  const { regex } = buildSearchRegex(pattern, options);
  if (!regex) {
    return { replacedCount: 0, affectedChapters: 0, previousTexts: {}, nextTexts: {} };
  }

  let replacedCount = 0;
  let affectedChapters = 0;
  const previousTexts: Record<string, string> = {};
  const nextTexts: Record<string, string> = {};

  for (const ch of novel.chapters) {
    if (!ch.translatedText) continue;
    let chHits = 0;
    const updated = ch.translatedText.replace(regex, (...args) => {
      chHits++;
      if (!options.useRegex) return replacement;
      const match = String(args[0]);
      // Support $1, $2 capture groups cleanly
      return replacement.replace(/\$(\d+|&)/g, (_, grp: string) => {
        if (grp === '&') return match;
        const idx = Number(grp);
        return idx >= 1 && idx < args.length - 2 && args[idx] !== undefined ? String(args[idx]) : '';
      });
    });
    if (chHits > 0 && updated !== ch.translatedText) {
      replacedCount += chHits;
      affectedChapters++;
      previousTexts[ch.id] = ch.translatedText;
      nextTexts[ch.id] = updated;
    }
  }

  return { replacedCount, affectedChapters, previousTexts, nextTexts };
}
