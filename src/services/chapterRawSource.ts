import {
  isSupabaseConfigured,
  supabase,
  supabaseUrlOrigin,
} from '../lib/supabase';

export interface ChapterRawNovelSummary {
  novelSlug: string;
  suggestedTitle: string;
  chapterCount: number;
  minChapterIndex: number;
  maxChapterIndex: number;
  totalWords: number;
  firstTitleZh: string;
  sampleSourceUrl: string;
  lastUpdatedAt: string | null;
}

export interface ChapterRawItem {
  id: number;
  novelSlug: string;
  chapterIndex: number;
  titleZh: string;
  contentZh: string;
  sourceUrl: string;
  wordCount: number;
  updatedAt: string | null;
}

interface ChapterRawSummaryRow {
  novel_slug: string;
  chapter_count: number;
  min_chapter_index: number;
  max_chapter_index: number;
  total_words: number;
  first_title_zh: string | null;
  sample_source_url: string | null;
  last_updated_at: string | null;
}

interface ChapterRawMetaRow {
  novel_slug: string | null;
  chapter_index: number | null;
  title_zh: string | null;
  word_count: number | null;
  source_url: string | null;
  updated_at: string | null;
  created_at: string | null;
}

interface ChapterRawFullRow {
  id: number;
  novel_slug: string;
  chapter_index: number | null;
  title_zh: string | null;
  content_zh: string | null;
  source_url: string | null;
  word_count: number | null;
  updated_at: string | null;
}

/**
 * Formats a `novel_slug` (e.g. `hun-dun-shen-ding-da-di-chong-sheng-heng-tui-wan-gu-6c174`)
 * into a clean readable title without trailing hash suffixes.
 */
export function formatNovelSlugTitle(slug: string): string {
  const cleaned = slug.trim().replace(/-[0-9a-f]{4,8}$/i, '');
  const parts = cleaned.split(/[-_]+/).filter(Boolean);
  if (parts.length === 0) return slug.trim() || 'Truyện chưa đặt tên';
  return parts
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

export function getRawSourceSupabaseHost(): string {
  if (!supabaseUrlOrigin) return '';
  try {
    return new URL(supabaseUrlOrigin).host;
  } catch {
    return supabaseUrlOrigin;
  }
}

function getSupabaseOrThrow() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Chưa kết nối Supabase (thiếu VITE_SUPABASE_URL hoặc VITE_SUPABASE_ANON_KEY).');
  }
  return supabase;
}

function formatChapterRawError(actionLabel: string, err: { code?: string; message: string }): string {
  const host = getRawSourceSupabaseHost();
  const hostTag = host ? ` trên project "${host}"` : '';
  const isMissingTable =
    err.code === 'PGRST205' ||
    err.code === '42P01' ||
    err.message.toLowerCase().includes('schema cache') ||
    err.message.toLowerCase().includes('does not exist');

  if (isMissingTable) {
    return `${actionLabel}${hostTag}: ${err.message}. Project Supabase đang kết nối chưa có bảng public.chapter_raw (hoặc chưa tải lại schema cache).`;
  }
  return `${actionLabel}${hostTag}: ${err.message}`;
}

export async function fetchChapterRawNovels(): Promise<{
  novels: ChapterRawNovelSummary[];
  usedSummaryView: boolean;
}> {
  const client = getSupabaseOrThrow();

  // Prefer the optimized `chapter_raw_novels` SQL view from `shared_schema.sql` if present
  const viewRes = await client
    .from('chapter_raw_novels')
    .select(
      'novel_slug, chapter_count, min_chapter_index, max_chapter_index, total_words, first_title_zh, sample_source_url, last_updated_at'
    )
    .order('last_updated_at', { ascending: false });

  if (!viewRes.error && Array.isArray(viewRes.data)) {
    const mapped: ChapterRawNovelSummary[] = (viewRes.data as ChapterRawSummaryRow[])
      .filter((r) => Boolean(r.novel_slug))
      .map((r) => ({
        novelSlug: r.novel_slug,
        suggestedTitle: formatNovelSlugTitle(r.novel_slug),
        chapterCount: Number(r.chapter_count) || 0,
        minChapterIndex: Number(r.min_chapter_index) || 1,
        maxChapterIndex: Number(r.max_chapter_index) || 1,
        totalWords: Number(r.total_words) || 0,
        firstTitleZh: r.first_title_zh?.trim() || '',
        sampleSourceUrl: r.sample_source_url?.trim() || '',
        lastUpdatedAt: r.last_updated_at || null,
      }));
    return { novels: mapped, usedSummaryView: true };
  }

  // Fallback when `chapter_raw_novels` view has not been created yet:
  // paginate lightweight metadata columns directly from `public.chapter_raw`
  const pageSize = 1000;
  let from = 0;
  let totalCount: number | undefined;

  interface Acc {
    chapterCount: number;
    minIndex: number;
    maxIndex: number;
    totalWords: number;
    firstIndexSeen: number;
    firstTitleZh: string;
    sampleSourceUrl: string;
    lastUpdatedAt: string | null;
  }

  const grouped = new Map<string, Acc>();
  let seenRows = 0;

  while (true) {
    const { data, error, count } = await client
      .from('chapter_raw')
      .select(
        'novel_slug, chapter_index, title_zh, word_count, source_url, updated_at, created_at',
        from === 0 ? { count: 'exact' } : undefined
      )
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(formatChapterRawError('Không thể đọc bảng chapter_raw', error));
    }

    if (typeof count === 'number' && Number.isFinite(count)) {
      totalCount = count;
    }

    const rows = (data || []) as ChapterRawMetaRow[];
    if (rows.length === 0) break;

    for (const row of rows) {
      const slug = row.novel_slug?.trim();
      if (!slug) continue;

      const idx = typeof row.chapter_index === 'number' ? row.chapter_index : 1;
      const words = Number(row.word_count) || 0;
      const ts = row.updated_at || row.created_at || null;
      const titleZh = row.title_zh?.trim() || '';
      const srcUrl = row.source_url?.trim() || '';

      const existing = grouped.get(slug);
      if (!existing) {
        grouped.set(slug, {
          chapterCount: 1,
          minIndex: idx,
          maxIndex: idx,
          totalWords: words,
          firstIndexSeen: idx,
          firstTitleZh: titleZh,
          sampleSourceUrl: srcUrl,
          lastUpdatedAt: ts,
        });
      } else {
        existing.chapterCount += 1;
        if (idx < existing.minIndex) existing.minIndex = idx;
        if (idx > existing.maxIndex) existing.maxIndex = idx;
        existing.totalWords += words;
        if (titleZh && (idx < existing.firstIndexSeen || !existing.firstTitleZh)) {
          existing.firstIndexSeen = idx;
          existing.firstTitleZh = titleZh;
        }
        if (srcUrl && !existing.sampleSourceUrl) {
          existing.sampleSourceUrl = srcUrl;
        }
        if (ts && (!existing.lastUpdatedAt || ts > existing.lastUpdatedAt)) {
          existing.lastUpdatedAt = ts;
        }
      }
    }

    seenRows += rows.length;
    if (typeof totalCount === 'number' && seenRows >= totalCount) break;
    from += rows.length;
  }

  const novels: ChapterRawNovelSummary[] = Array.from(grouped.entries())
    .map(([novelSlug, acc]) => ({
      novelSlug,
      suggestedTitle: formatNovelSlugTitle(novelSlug),
      chapterCount: acc.chapterCount,
      minChapterIndex: acc.minIndex,
      maxChapterIndex: acc.maxIndex,
      totalWords: acc.totalWords,
      firstTitleZh: acc.firstTitleZh,
      sampleSourceUrl: acc.sampleSourceUrl,
      lastUpdatedAt: acc.lastUpdatedAt,
    }))
    .sort((a, b) => {
      if (a.lastUpdatedAt && b.lastUpdatedAt) {
        return b.lastUpdatedAt.localeCompare(a.lastUpdatedAt);
      }
      return b.chapterCount - a.chapterCount;
    });

  return { novels, usedSummaryView: false };
}

export async function fetchChapterRawChapters(
  novelSlug: string,
  options?: {
    fromChapter?: number;
    toChapter?: number;
    onProgress?: (progress: { loaded: number; total?: number }) => void;
  }
): Promise<ChapterRawItem[]> {
  const client = getSupabaseOrThrow();
  const pageSize = 200;
  let from = 0;
  let totalCount: number | undefined;
  const results: ChapterRawItem[] = [];

  while (true) {
    let query = client
      .from('chapter_raw')
      .select(
        'id, novel_slug, chapter_index, title_zh, content_zh, source_url, word_count, updated_at',
        from === 0 ? { count: 'exact' } : undefined
      )
      .eq('novel_slug', novelSlug)
      .order('chapter_index', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (typeof options?.fromChapter === 'number' && Number.isFinite(options.fromChapter)) {
      query = query.gte('chapter_index', options.fromChapter);
    }
    if (typeof options?.toChapter === 'number' && Number.isFinite(options.toChapter)) {
      query = query.lte('chapter_index', options.toChapter);
    }

    const { data, error, count } = await query;
    if (error) {
      throw new Error(formatChapterRawError('Không thể tải chương từ chapter_raw', error));
    }

    if (typeof count === 'number' && Number.isFinite(count)) {
      totalCount = count;
    }

    const batch = (data || []) as ChapterRawFullRow[];
    if (batch.length === 0) break;

    for (const row of batch) {
      results.push({
        id: Number(row.id),
        novelSlug: row.novel_slug,
        chapterIndex: Number(row.chapter_index) || results.length + 1,
        titleZh: row.title_zh?.trim() || `第${Number(row.chapter_index) || results.length + 1}章`,
        contentZh: row.content_zh || '',
        sourceUrl: row.source_url?.trim() || '',
        wordCount: Number(row.word_count) || (row.content_zh?.length ?? 0),
        updatedAt: row.updated_at || null,
      });
    }

    options?.onProgress?.({ loaded: results.length, total: totalCount });

    if (typeof totalCount === 'number' && results.length >= totalCount) {
      break;
    }
    from += batch.length;
  }

  return results;
}

export interface RawNovelUpdateInfo {
  novelId: string;
  novelSlug: string;
  rawChapterCount: number;
  rawMaxIndex: number;
  localChapterCount: number;
  localMaxIndex: number;
  newCount: number;
  lastRawUpdatedAt: string | null;
}

/**
 * Computes how many new chapters exist in `chapter_raw` compared to a local novel.
 * Prefers checking max index & count without downloading full chapter bodies.
 */
export function computeRawNovelUpdateInfo(
  novel: {
    id: string;
    novelSlug?: string;
    chapters: Array<{ number: number; rawChapterId?: number }>;
  },
  summary: ChapterRawNovelSummary
): RawNovelUpdateInfo {
  const localMaxIndex = novel.chapters.reduce((m, c) => Math.max(m, Number(c.number) || 0), 0);
  const rawMaxIndex = Number(summary.maxChapterIndex) || 0;
  const rawCount = Number(summary.chapterCount) || 0;
  const localCount = novel.chapters.length;
  const newByIndex = Math.max(0, rawMaxIndex - localMaxIndex);
  const newByCount = Math.max(0, rawCount - localCount);
  return {
    novelId: novel.id,
    novelSlug: summary.novelSlug,
    rawChapterCount: rawCount,
    rawMaxIndex,
    localChapterCount: localCount,
    localMaxIndex,
    newCount: Math.max(newByIndex, newByCount),
    lastRawUpdatedAt: summary.lastUpdatedAt,
  };
}

/**
 * Lightweight 1-request check across all novels linked to `novel_slug` using `chapter_raw_novels`.
 */
export async function fetchChapterRawUpdateMap(
  novels: Array<{
    id: string;
    novelSlug?: string;
    chapters: Array<{ number: number; rawChapterId?: number }>;
  }>
): Promise<Record<string, RawNovelUpdateInfo>> {
  const linked = novels.filter((n) => Boolean(n.novelSlug?.trim()));
  if (linked.length === 0) return {};

  const { novels: summaries } = await fetchChapterRawNovels();
  const bySlug = new Map(summaries.map((s) => [s.novelSlug, s]));
  const result: Record<string, RawNovelUpdateInfo> = {};

  for (const novel of linked) {
    const slug = novel.novelSlug!.trim();
    const summary = bySlug.get(slug);
    if (!summary) continue;
    result[novel.id] = computeRawNovelUpdateInfo(novel, summary);
  }
  return result;
}

/**
 * Downloads only chapters missing from `novel` (matching by `rawChapterId` or `chapterIndex/number`).
 */
export async function fetchNewChaptersForNovel(
  novel: {
    id: string;
    novelSlug?: string;
    chapters: Array<{ number: number; rawChapterId?: number }>;
  },
  options?: {
    onProgress?: (progress: { loaded: number; total?: number }) => void;
  }
): Promise<ChapterRawItem[]> {
  const slug = novel.novelSlug?.trim();
  if (!slug) {
    throw new Error('Truyện này chưa liên kết với novel_slug trong bảng chapter_raw.');
  }

  const client = getSupabaseOrThrow();
  const existingRawIds = new Set<number>();
  const existingNumbers = new Set<number>();
  let localMax = 0;

  for (const ch of novel.chapters) {
    if (typeof ch.rawChapterId === 'number' && Number.isFinite(ch.rawChapterId)) {
      existingRawIds.add(ch.rawChapterId);
    }
    const num = Number(ch.number) || 0;
    if (num > 0) {
      existingNumbers.add(num);
      if (num > localMax) localMax = num;
    }
  }

  // Fast check: fetch only lightweight index & id metadata first to identify exact gaps/new indices
  const pageSize = 1000;
  let from = 0;
  const missingIndices: number[] = [];

  while (true) {
    const { data, error } = await client
      .from('chapter_raw')
      .select('id, chapter_index')
      .eq('novel_slug', slug)
      .order('chapter_index', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) {
      throw new Error(formatChapterRawError('Không thể kiểm tra chương mới từ chapter_raw', error));
    }

    const batch = (data || []) as Array<{ id: number; chapter_index: number | null }>;
    if (batch.length === 0) break;

    for (const row of batch) {
      const id = Number(row.id);
      const idx = Number(row.chapter_index) || 0;
      if (!existingRawIds.has(id) && !existingNumbers.has(idx) && idx > 0) {
        missingIndices.push(idx);
      }
    }

    if (batch.length < pageSize) break;
    from += batch.length;
  }

  if (missingIndices.length === 0) return [];

  // Fetch full content in chunks of 100 indices
  const results: ChapterRawItem[] = [];
  for (let i = 0; i < missingIndices.length; i += 100) {
    const chunk = missingIndices.slice(i, i + 100);
    const { data, error } = await client
      .from('chapter_raw')
      .select('id, novel_slug, chapter_index, title_zh, content_zh, source_url, word_count, updated_at')
      .eq('novel_slug', slug)
      .in('chapter_index', chunk)
      .order('chapter_index', { ascending: true });

    if (error) {
      throw new Error(formatChapterRawError('Không thể tải chương mới từ chapter_raw', error));
    }

    const batch = (data || []) as ChapterRawFullRow[];
    for (const row of batch) {
      results.push({
        id: Number(row.id),
        novelSlug: row.novel_slug,
        chapterIndex: Number(row.chapter_index) || localMax + results.length + 1,
        titleZh: row.title_zh?.trim() || `第${Number(row.chapter_index) || localMax + results.length + 1}章`,
        contentZh: row.content_zh || '',
        sourceUrl: row.source_url?.trim() || '',
        wordCount: Number(row.word_count) || (row.content_zh?.length ?? 0),
        updatedAt: row.updated_at || null,
      });
    }

    options?.onProgress?.({ loaded: results.length, total: missingIndices.length });
  }

  return results.sort((a, b) => a.chapterIndex - b.chapterIndex);
}

