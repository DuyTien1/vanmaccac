import type { User } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type {
  BatchCheckpoint,
  Chapter,
  GlossaryEntry,
  Novel,
  NovelMediaItem,
  NovelReadingProgress,
  NovelTranslationProfile,
  ReaderSettings,
} from '../types/xianxia';
import { dataUrlToBlob } from '../utils/imageProcessor';
import { STORAGE_NOVEL_PROFILES_KEY } from '../utils/translationProfiles';
import {
  deduplicateWorkspaceNovels,
  mergeWorkspaceGlossary,
  mergeWorkspaceNovels,
  STORAGE_BATCH_CHECKPOINT_KEY,
  STORAGE_READING_PROGRESS_KEY,
  STORAGE_READER_SETTINGS_KEY,
} from '../utils/workspaceBackup';
import type {
  CloudChapterMetaManifest,
  CloudGlossaryMetaManifest,
  CloudNovelDiffManifest,
  CloudNovelMetaManifest,
  CloudWorkspaceDiffManifest,
  GlossaryDiffPlan,
  NovelDiffPlan,
} from '../utils/syncDiffPlanner';
import { buildAdminJsonHeaders } from './aiClient';

export const DEFAULT_WORKSPACE_USER_ID = '00000000-0000-0000-0000-000000000000';

export interface ServerSyncCapabilities {
  serverSyncAvailable: boolean;
  mode: 'postgres' | 'service_role' | 'none';
  hasConnectionString: boolean;
  hasServiceRole: boolean;
  hasSupabaseEnv: boolean;
}

export interface WorkspacePushProgress {
  novelIndex: number;
  totalNovels: number;
  currentNovelTitle: string;
  stage: CleanOverwriteProgress['stage'] | 'meta';
  done: number;
  total: number;
}

export interface CloudNovelMatchInfo {
  exists: boolean;
  matchedBy?: 'id' | 'slug' | 'title';
  cloudNovelId?: string;
  cloudOwnerUserId?: string;
  cloudTitle?: string;
  cloudChapterCount?: number;
  cloudUpdatedAt?: number;
}

export interface CleanOverwriteProgress {
  stage: 'images' | 'novel' | 'cleanup' | 'chapters';
  done: number;
  total: number;
}

export interface CleanOverwriteResult {
  targetNovelId: string;
  chaptersUploaded: number;
  chaptersDeleted: number;
  syncedAt: number;
  syncedNovel?: Novel;
  syncedChapterIds?: string[];
}

export interface CloudWorkspaceSnapshot {
  novels: Novel[];
  glossary: GlossaryEntry[];
  novelProfiles: Record<string, NovelTranslationProfile>;
  readingProgress: Record<string, NovelReadingProgress>;
  readerSettings: ReaderSettings | null;
  batchCheckpoint: BatchCheckpoint | null;
  isDark: boolean | null;
  chapterCount: number;
}

interface NovelRow {
  id: string;
  user_id: string;
  title: string;
  chinese_title: string;
  author: string;
  realm_tag: string;
  synopsis: string;
  cover_image: string | null;
  cover_width?: number | null;
  cover_height?: number | null;
  novel_slug?: string | null;
  source_url?: string | null;
  source_table?: string | null;
  is_published?: boolean | null;
  updated_at: number;
}

interface NovelMediaRow {
  id: string;
  novel_id: string;
  user_id: string;
  image_url: string;
  width?: number | null;
  height?: number | null;
  caption?: string | null;
  is_cover?: boolean | null;
  sort_order?: number | null;
  created_at?: number | null;
}

function isMissingSchemaError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  return (
    err.code === '42703' ||
    err.code === '42P01' ||
    err.code === 'PGRST204' ||
    err.code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

function formatSupabaseSyncError(rawMessage: string): string {
  const lower = rawMessage.toLowerCase();
  if (lower.includes('row-level security')) {
    return `${rawMessage} — Database chưa mở quyền ghi không đăng nhập. Hãy chạy lại file supabase/shared_schema.sql mới nhất trong SQL Editor hoặc thêm biến DATABASE_URL (Connection String) trên máy chủ.`;
  }
  if (lower.includes('user_id_fkey') || lower.includes('auth.users')) {
    return `${rawMessage} — Bảng trên Supabase vẫn còn ràng buộc auth.users. Hãy chạy lại file supabase/shared_schema.sql mới nhất (hoặc cấu hình DATABASE_URL) để bỏ yêu cầu đăng nhập.`;
  }
  return rawMessage;
}

interface ChapterRow {
  id: string;
  novel_id: string;
  user_id: string;
  number: number;
  title: string;
  raw_text: string;
  translated_text: string;
  novel_slug?: string | null;
  chapter_index?: number | null;
  raw_chapter_id?: number | null;
  source_url?: string | null;
  updated_at: number;
}

interface GlossaryRow {
  id: string;
  user_id: string;
  novel_id: string | null;
  hanzi: string;
  vietnamese: string;
  category: GlossaryEntry['category'];
  updated_at: number;
}

function getClientOrThrow() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error(
      'Chưa cấu hình biến môi trường VITE_SUPABASE_URL và VITE_SUPABASE_ANON_KEY.'
    );
  }
  return supabase;
}

function safeReadLocal<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteLocal(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // ignore storage errors
  }
}

function chunkArray<T>(items: T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

export async function signInWithEmailPassword(email: string, password: string): Promise<User | null> {
  const client = getClientOrThrow();
  const { data, error } = await client.auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.message);
  return data.user;
}

export async function signUpWithEmailPassword(email: string, password: string): Promise<{
  user: User | null;
  needsEmailConfirmation: boolean;
}> {
  const client = getClientOrThrow();
  const { data, error } = await client.auth.signUp({
    email: email.trim(),
    password,
    options: {
      emailRedirectTo: window.location.origin,
    },
  });
  if (error) throw new Error(error.message);
  return {
    user: data.user,
    needsEmailConfirmation: !data.session,
  };
}

export async function sendMagicLinkEmail(email: string): Promise<void> {
  const client = getClientOrThrow();
  const { error } = await client.auth.signInWithOtp({
    email: email.trim(),
    options: {
      emailRedirectTo: window.location.origin,
    },
  });
  if (error) throw new Error(error.message);
}

export async function signInWithGoogleOAuth(): Promise<void> {
  const client = getClientOrThrow();
  const { error } = await client.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: window.location.origin,
    },
  });
  if (error) throw new Error(error.message);
}

export async function signOutSupabase(): Promise<void> {
  if (!supabase) return;
  const { error } = await supabase.auth.signOut();
  if (error) throw new Error(error.message);
}

async function fetchChapterPageWithRetry(
  fetcher: (from: number, to: number, withCount: boolean) => Promise<{
    data: ChapterRow[] | null;
    error: { message: string } | null;
    count?: number | null;
  }>,
  from: number,
  size: number,
  withCount: boolean
): Promise<{ rows: ChapterRow[]; count: number | null; failed: boolean }> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetcher(from, from + size - 1, withCount);
    if (!res.error && Array.isArray(res.data)) {
      return {
        rows: res.data,
        count: typeof res.count === 'number' ? res.count : null,
        failed: false,
      };
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 250));
    }
  }

  // Split failing page in half once to survive large-payload timeouts on live Supabase
  if (size > 200) {
    const half = Math.ceil(size / 2);
    const [firstHalf, secondHalf] = await Promise.all([
      fetchChapterPageWithRetry(fetcher, from, half, withCount),
      fetchChapterPageWithRetry(fetcher, from + half, size - half, false),
    ]);
    return {
      rows: [...firstHalf.rows, ...secondHalf.rows],
      count: firstHalf.count,
      failed: firstHalf.failed || secondHalf.failed,
    };
  }

  return { rows: [], count: null, failed: true };
}

async function fetchAllChaptersForUser(userId: string): Promise<ChapterRow[]> {
  const client = getClientOrThrow();
  const pageSize = 500;
  const seenIds = new Set<string>();
  const allRows: ChapterRow[] = [];
  let from = 0;

  while (true) {
    const { data, error } = await client
      .from('chapters')
      .select(
        'id, novel_id, user_id, number, title, raw_text, translated_text, novel_slug, chapter_index, raw_chapter_id, source_url, updated_at'
      )
      .eq('user_id', userId)
      .order('number', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) throw new Error(error.message);
    const batch = (data || []) as ChapterRow[];
    for (const row of batch) {
      const dedupKey = `${row.novel_id}::${row.id}`;
      if (seenIds.has(dedupKey)) continue;
      seenIds.add(dedupKey);
      allRows.push(row);
    }
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return allRows;
}

async function fetchChaptersForSingleNovel(
  userId: string,
  novelId: string
): Promise<ChapterRow[]> {
  const client = getClientOrThrow();
  const pageSize = 500;
  const makeFetcher =
    (filterByUser: boolean) =>
    async (from: number, to: number, withCount: boolean) => {
      let query = client
        .from('chapters')
        .select(
          'id, novel_id, user_id, number, title, raw_text, translated_text, raw_chapter_id, source_url, updated_at',
          withCount ? { count: 'exact' } : undefined
        )
        .eq('novel_id', novelId);
      if (filterByUser) {
        query = query.eq('user_id', userId);
      }
      const res = await query
        .order('number', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to);
      return {
        data: (res.data as ChapterRow[] | null) ?? null,
        error: res.error,
        count: res.count ?? null,
      };
    };

  const loadAll = async (filterByUser: boolean): Promise<ChapterRow[]> => {
    const fetcher = makeFetcher(filterByUser);
    const seenIds = new Set<string>();
    const rows: ChapterRow[] = [];
    const pushRows = (batch: ChapterRow[]) => {
      for (const row of batch) {
        if (!row?.id || seenIds.has(row.id)) continue;
        seenIds.add(row.id);
        rows.push(row);
      }
    };

    const first = await fetchChapterPageWithRetry(fetcher, 0, pageSize, true);
    pushRows(first.rows);
    if (first.rows.length === 0) return rows;

    const totalCount = first.count;
    if (typeof totalCount === 'number' && totalCount > pageSize) {
      const remainingStarts: number[] = [];
      for (let offset = pageSize; offset < totalCount; offset += pageSize) {
        remainingStarts.push(offset);
      }

      const waveSize = 3;
      for (let i = 0; i < remainingStarts.length; i += waveSize) {
        const wave = remainingStarts.slice(i, i + waveSize);
        const waveResults = await Promise.all(
          wave.map((start) => fetchChapterPageWithRetry(fetcher, start, pageSize, false))
        );
        for (const r of waveResults) {
          pushRows(r.rows);
        }
      }
    } else if (first.rows.length === pageSize) {
      // Fallback when exact count header is unavailable: keep paging sequentially until short batch
      let offset = pageSize;
      while (true) {
        const next = await fetchChapterPageWithRetry(fetcher, offset, pageSize, false);
        pushRows(next.rows);
        if (next.rows.length < pageSize) break;
        offset += pageSize;
      }
    }

    return rows;
  };

  return loadAll(true);
}

export async function fetchPublishedPublicNovels(options?: {
  onHeadersReady?: (headerNovels: Novel[]) => void;
}): Promise<Novel[]> {
  if (!isSupabaseConfigured || !supabase) return [];

  const fetchHeaders = async () => {
    let { data: novelsData, error: novelsErr } = await supabase!
      .from('novels')
      .select(
        'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, cover_width, cover_height, novel_slug, source_url, is_published, updated_at'
      )
      .eq('is_published', true)
      .order('updated_at', { ascending: false });

    if (novelsErr && isMissingSchemaError(novelsErr)) {
      const fallback = await supabase!
        .from('novels')
        .select(
          'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, novel_slug, source_url, is_published, updated_at'
        )
        .eq('is_published', true)
        .order('updated_at', { ascending: false });
      novelsData = fallback.data as typeof novelsData;
      novelsErr = fallback.error;
    }

    return { novelsData, novelsErr };
  };

  const fetchMedia = async () =>
    supabase!
      .from('novel_media')
      .select(
        'id, novel_id, user_id, image_url, width, height, caption, is_cover, sort_order, created_at'
      )
      .order('sort_order', { ascending: true });

  // Fetch novel metadata and media in parallel immediately (~1 round-trip)
  const [{ novelsData, novelsErr }, { data: mediaData, error: mediaErr }] = await Promise.all([
    fetchHeaders(),
    fetchMedia(),
  ]);

  if (novelsErr || !novelsData || novelsData.length === 0) {
    return [];
  }

  const novelRows = novelsData as NovelRow[];

  const mediaByOwnerNovel = new Map<string, NovelMediaItem[]>();
  if (!mediaErr && Array.isArray(mediaData)) {
    for (const m of mediaData as NovelMediaRow[]) {
      const key = `${m.user_id}::${m.novel_id}`;
      const list = mediaByOwnerNovel.get(key) || [];
      list.push({
        id: m.id,
        url: m.image_url,
        ...(typeof m.width === 'number' ? { width: m.width } : {}),
        ...(typeof m.height === 'number' ? { height: m.height } : {}),
        ...(m.caption ? { caption: m.caption } : {}),
        ...(typeof m.is_cover === 'boolean' ? { isCover: m.is_cover } : {}),
        createdAt: Number(m.created_at) || Date.now(),
      });
      mediaByOwnerNovel.set(key, list);
    }
  }

  const mapNovelRows = (rows: NovelRow[], chapterMap?: Map<string, Chapter[]>): Novel[] =>
    rows.map((n) => {
      const updatedAt = Number(n.updated_at) || Date.now();
      const ownerMedia = mediaByOwnerNovel.get(`${n.user_id}::${n.id}`);
      const chapters = chapterMap
        ? (chapterMap.get(`${n.user_id}::${n.id}`) || []).sort(
            (a, b) => a.number - b.number || a.id.localeCompare(b.id)
          )
        : [];
      return {
        id: n.id,
        title: n.title,
        chineseTitle: n.chinese_title || '',
        author: n.author || '',
        realmTag: n.realm_tag || 'Tiên Hiệp',
        synopsis: n.synopsis || '',
        ...(n.cover_image ? { coverImage: n.cover_image } : {}),
        ...(typeof n.cover_width === 'number' ? { coverWidth: n.cover_width } : {}),
        ...(typeof n.cover_height === 'number' ? { coverHeight: n.cover_height } : {}),
        ...(ownerMedia && ownerMedia.length > 0 ? { media: ownerMedia } : {}),
        ...(n.novel_slug ? { novelSlug: n.novel_slug } : {}),
        ...(n.source_url ? { sourceUrl: n.source_url } : {}),
        isPublished: n.is_published ?? true,
        chapters,
        updatedAt,
        syncStatus: 'synced' as const,
        lastSyncedAt: updatedAt,
      };
    });

  // Emit deduplicated header-only novels right away so UI renders clean cards before heavy chapters download
  options?.onHeadersReady?.(deduplicateWorkspaceNovels(mapNovelRows(novelRows)));

  // Fetch chapters SCOPED PER PUBLISHED NOVEL with deterministic sorting (number, id) and retry/split fallback.
  // This prevents cross-novel pagination drift and stops a single large-page timeout from truncating other novels.
  const chaptersByOwnerNovel = new Map<string, Chapter[]>();
  const uniqueOwnerNovels = Array.from(
    new Map(novelRows.map((n) => [`${n.user_id}::${n.id}`, n])).values()
  );

  const novelResults = await Promise.all(
    uniqueOwnerNovels.map(async (n) => {
      const rows = await fetchChaptersForSingleNovel(n.user_id, n.id);
      return { key: `${n.user_id}::${n.id}`, rows };
    })
  );

  for (const { key, rows } of novelResults) {
    const list: Chapter[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      if (!row?.id || seen.has(row.id)) continue;
      seen.add(row.id);
      list.push({
        id: row.id,
        number: Number(row.number) || 1,
        title: row.title || '',
        rawText: row.raw_text || '',
        translatedText: row.translated_text || '',
        ...(typeof row.raw_chapter_id === 'number' ? { rawChapterId: row.raw_chapter_id } : {}),
        ...(row.source_url ? { sourceUrl: row.source_url } : {}),
        updatedAt: Number(row.updated_at) || Date.now(),
      });
    }
    chaptersByOwnerNovel.set(key, list);
  }

  // Merge any duplicate DB rows (e.g. same novel synced under two different IDs/user_ids) without losing any translated chapters
  return deduplicateWorkspaceNovels(mapNovelRows(novelRows, chaptersByOwnerNovel));
}

function buildOptionalAdminHeaders(): Record<string, string> {
  try {
    return buildAdminJsonHeaders();
  } catch {
    return {};
  }
}

export async function fetchPublicCatalogFast(): Promise<Novel[]> {
  // Tier 1: Server-side SQL-aggregated catalog (0 bytes of chapter text, CDN-cached)
  try {
    const res = await fetch('/api/public/catalog?action=catalog', {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        novels?: Array<{
          id: string;
          title: string;
          chineseTitle?: string;
          author?: string;
          realmTag?: string;
          synopsis?: string;
          coverImage?: string;
          coverWidth?: number;
          coverHeight?: number;
          media?: NovelMediaItem[];
          novelSlug?: string;
          sourceUrl?: string;
          isPublished?: boolean;
          updatedAt?: number;
          chapterCount?: number;
          translatedCount?: number;
          rawCount?: number;
          latestChapterNumber?: number;
        }>;
      };
      if (Array.isArray(data?.novels)) {
        return data.novels.map((n) => ({
          id: n.id,
          title: n.title || '',
          chineseTitle: n.chineseTitle || '',
          author: n.author || '',
          realmTag: n.realmTag || 'Tiên Hiệp',
          synopsis: n.synopsis || '',
          ...(n.coverImage ? { coverImage: n.coverImage } : {}),
          ...(typeof n.coverWidth === 'number' ? { coverWidth: n.coverWidth } : {}),
          ...(typeof n.coverHeight === 'number' ? { coverHeight: n.coverHeight } : {}),
          ...(Array.isArray(n.media) && n.media.length > 0 ? { media: n.media } : {}),
          ...(n.novelSlug ? { novelSlug: n.novelSlug } : {}),
          ...(n.sourceUrl ? { sourceUrl: n.sourceUrl } : {}),
          isPublished: n.isPublished ?? true,
          chapters: [],
          chapterCount: Number(n.chapterCount) || 0,
          translatedCount: Number(n.translatedCount) || 0,
          rawCount: Number(n.rawCount) || 0,
          latestChapterNumber: Number(n.latestChapterNumber) || 0,
          tocLoaded: false,
          chaptersHydrated: false,
          updatedAt: Number(n.updatedAt) || Date.now(),
          syncStatus: 'synced' as const,
          lastSyncedAt: Number(n.updatedAt) || Date.now(),
        }));
      }
    }
  } catch {
    // Fall back to direct Supabase lightweight metadata + head counts
  }

  if (!isSupabaseConfigured || !supabase) return [];

  let { data: novelsData, error: novelsErr } = await supabase
    .from('novels')
    .select(
      'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, cover_width, cover_height, novel_slug, source_url, is_published, updated_at'
    )
    .eq('is_published', true)
    .order('updated_at', { ascending: false });

  if (novelsErr && isMissingSchemaError(novelsErr)) {
    const fallback = await supabase
      .from('novels')
      .select(
        'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, novel_slug, source_url, is_published, updated_at'
      )
      .eq('is_published', true)
      .order('updated_at', { ascending: false });
    novelsData = fallback.data as typeof novelsData;
    novelsErr = fallback.error;
  }

  if (novelsErr || !Array.isArray(novelsData) || novelsData.length === 0) return [];

  const novelRows = novelsData as NovelRow[];
  const novelIds = Array.from(new Set(novelRows.map((n) => n.id)));

  const [{ data: mediaData }, countResults] = await Promise.all([
    supabase
      .from('novel_media')
      .select(
        'id, novel_id, user_id, image_url, width, height, caption, is_cover, sort_order, created_at'
      )
      .in('novel_id', novelIds)
      .order('sort_order', { ascending: true }),
    Promise.all(
      novelRows.map(async (n) => {
        const [totalRes, transRes, rawRes, latestRes] = await Promise.all([
          supabase!
            .from('chapters')
            .select('id', { count: 'exact', head: true })
            .eq('novel_id', n.id)
            .eq('user_id', n.user_id),
          supabase!
            .from('chapters')
            .select('id', { count: 'exact', head: true })
            .eq('novel_id', n.id)
            .eq('user_id', n.user_id)
            .neq('translated_text', ''),
          supabase!
            .from('chapters')
            .select('id', { count: 'exact', head: true })
            .eq('novel_id', n.id)
            .eq('user_id', n.user_id)
            .neq('raw_text', ''),
          supabase!
            .from('chapters')
            .select('number')
            .eq('novel_id', n.id)
            .eq('user_id', n.user_id)
            .order('number', { ascending: false })
            .limit(1),
        ]);
        const latestNumber =
          Array.isArray(latestRes.data) && latestRes.data[0]
            ? Number((latestRes.data[0] as { number?: unknown }).number) || 0
            : 0;
        return {
          key: `${n.user_id}::${n.id}`,
          chapterCount: totalRes.count ?? 0,
          translatedCount: transRes.count ?? 0,
          rawCount: rawRes.count ?? 0,
          latestChapterNumber: latestNumber,
        };
      })
    ),
  ]);

  const mediaByKey = new Map<string, NovelMediaItem[]>();
  if (Array.isArray(mediaData)) {
    for (const m of mediaData as NovelMediaRow[]) {
      const key = `${m.user_id}::${m.novel_id}`;
      const list = mediaByKey.get(key) || [];
      list.push({
        id: m.id,
        url: m.image_url,
        ...(typeof m.width === 'number' ? { width: m.width } : {}),
        ...(typeof m.height === 'number' ? { height: m.height } : {}),
        ...(m.caption ? { caption: m.caption } : {}),
        ...(typeof m.is_cover === 'boolean' ? { isCover: m.is_cover } : {}),
        createdAt: Number(m.created_at) || Date.now(),
      });
      mediaByKey.set(key, list);
    }
  }
  const countsByKey = new Map(countResults.map((c) => [c.key, c]));

  return deduplicateWorkspaceNovels(
    novelRows.map((n) => {
      const key = `${n.user_id}::${n.id}`;
      const counts = countsByKey.get(key);
      const media = mediaByKey.get(key);
      const updatedAt = Number(n.updated_at) || Date.now();
      return {
        id: n.id,
        title: n.title,
        chineseTitle: n.chinese_title || '',
        author: n.author || '',
        realmTag: n.realm_tag || 'Tiên Hiệp',
        synopsis: n.synopsis || '',
        ...(n.cover_image ? { coverImage: n.cover_image } : {}),
        ...(typeof n.cover_width === 'number' ? { coverWidth: n.cover_width } : {}),
        ...(typeof n.cover_height === 'number' ? { coverHeight: n.cover_height } : {}),
        ...(media && media.length > 0 ? { media } : {}),
        ...(n.novel_slug ? { novelSlug: n.novel_slug } : {}),
        ...(n.source_url ? { sourceUrl: n.source_url } : {}),
        isPublished: n.is_published ?? true,
        chapters: [],
        chapterCount: counts?.chapterCount ?? 0,
        translatedCount: counts?.translatedCount ?? 0,
        rawCount: counts?.rawCount ?? 0,
        latestChapterNumber: counts?.latestChapterNumber ?? 0,
        tocLoaded: false,
        chaptersHydrated: false,
        updatedAt,
        syncStatus: 'synced' as const,
        lastSyncedAt: updatedAt,
      };
    })
  );
}

export async function fetchNovelTocFast(novelId: string): Promise<Chapter[]> {
  if (!novelId) return [];

  try {
    const params = new URLSearchParams({ action: 'toc', novelId });
    const res = await fetch(`/api/public/catalog?${params.toString()}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...buildOptionalAdminHeaders(),
      },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        chapters?: Array<{
          id: string;
          number: number;
          title: string;
          rawChapterId?: number;
          sourceUrl?: string;
          updatedAt?: number;
          hasRaw?: boolean;
          hasTranslated?: boolean;
        }>;
      };
      if (Array.isArray(data?.chapters)) {
        return data.chapters.map((c) => ({
          id: c.id,
          number: Number(c.number) || 1,
          title: c.title || '',
          rawText: '',
          translatedText: '',
          hasRaw: Boolean(c.hasRaw),
          hasTranslated: Boolean(c.hasTranslated),
          rawLoaded: false,
          translatedLoaded: false,
          ...(typeof c.rawChapterId === 'number' ? { rawChapterId: c.rawChapterId } : {}),
          ...(c.sourceUrl ? { sourceUrl: c.sourceUrl } : {}),
          updatedAt: Number(c.updatedAt) || Date.now(),
        }));
      }
    }
  } catch {
    // Fall back directly to Supabase metadata-only query
  }

  if (!isSupabaseConfigured || !supabase) return [];

  const result: Chapter[] = [];
  const seen = new Set<string>();
  const pageSize = 500;
  let from = 0;

  for (let i = 0; i < 40; i++) {
    const { data, error } = await supabase
      .from('chapters')
      .select('id, number, title, raw_chapter_id, source_url, updated_at')
      .eq('novel_id', novelId)
      .order('number', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (error || !Array.isArray(data) || data.length === 0) break;
    for (const r of data as Array<Record<string, unknown>>) {
      const id = String(r.id || '');
      if (!id || seen.has(id)) continue;
      seen.add(id);
      result.push({
        id,
        number: Number(r.number) || 1,
        title: String(r.title || ''),
        rawText: '',
        translatedText: '',
        rawLoaded: false,
        translatedLoaded: false,
        ...(typeof r.raw_chapter_id === 'number' ? { rawChapterId: r.raw_chapter_id } : {}),
        ...(typeof r.source_url === 'string' && r.source_url ? { sourceUrl: r.source_url } : {}),
        updatedAt: Number(r.updated_at) || Date.now(),
      });
    }
    if (data.length < pageSize) break;
    from += pageSize;
  }

  return result;
}

export async function fetchChapterContentFast(
  novelId: string,
  chapterId: string,
  options?: { includeRaw?: boolean }
): Promise<Chapter | null> {
  if (!novelId || !chapterId) return null;
  const includeRaw = Boolean(options?.includeRaw);

  try {
    const params = new URLSearchParams({
      action: 'chapter',
      novelId,
      chapterId,
      includeRaw: includeRaw ? '1' : '0',
    });
    const res = await fetch(`/api/public/catalog?${params.toString()}`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...buildOptionalAdminHeaders(),
      },
    });
    if (res.ok) {
      const data = (await res.json()) as {
        chapter?: {
          id: string;
          number: number;
          title: string;
          rawText?: string;
          translatedText?: string;
          rawLoaded?: boolean;
          translatedLoaded?: boolean;
          hasRaw?: boolean;
          hasTranslated?: boolean;
          rawChapterId?: number;
          sourceUrl?: string;
          updatedAt?: number;
        };
      };
      const c = data?.chapter;
      if (c?.id) {
        return {
          id: c.id,
          number: Number(c.number) || 1,
          title: c.title || '',
          rawText: c.rawText || '',
          translatedText: c.translatedText || '',
          rawLoaded: Boolean(c.rawLoaded ?? includeRaw),
          translatedLoaded: Boolean(c.translatedLoaded ?? true),
          hasRaw: Boolean(c.hasRaw ?? (c.rawText && c.rawText.trim().length > 0)),
          hasTranslated: Boolean(
            c.hasTranslated ?? (c.translatedText && c.translatedText.trim().length > 0)
          ),
          ...(typeof c.rawChapterId === 'number' ? { rawChapterId: c.rawChapterId } : {}),
          ...(c.sourceUrl ? { sourceUrl: c.sourceUrl } : {}),
          updatedAt: Number(c.updatedAt) || Date.now(),
        };
      }
    }
  } catch {
    // Fall back directly to Supabase single-chapter query
  }

  if (!isSupabaseConfigured || !supabase) return null;

  const selectCols = includeRaw
    ? 'id, number, title, raw_text, translated_text, raw_chapter_id, source_url, updated_at'
    : 'id, number, title, translated_text, raw_chapter_id, source_url, updated_at';

  const { data, error } = await supabase
    .from('chapters')
    .select(selectCols)
    .eq('novel_id', novelId)
    .eq('id', chapterId)
    .limit(1)
    .maybeSingle();

  if (error || !data) return null;
  const r = data as unknown as Record<string, unknown>;
  const rawText = includeRaw ? String(r.raw_text || '') : '';
  const translatedText = String(r.translated_text || '');
  return {
    id: String(r.id),
    number: Number(r.number) || 1,
    title: String(r.title || ''),
    rawText,
    translatedText,
    rawLoaded: includeRaw,
    translatedLoaded: true,
    ...(includeRaw ? { hasRaw: rawText.trim().length > 0 } : {}),
    hasTranslated: translatedText.trim().length > 0,
    ...(typeof r.raw_chapter_id === 'number' ? { rawChapterId: r.raw_chapter_id } : {}),
    ...(typeof r.source_url === 'string' && r.source_url ? { sourceUrl: r.source_url } : {}),
    updatedAt: Number(r.updated_at) || Date.now(),
  };
}

export async function fetchFullNovelChaptersFast(
  novelId: string,
  options?: { onProgress?: (loaded: number, total: number) => void }
): Promise<Chapter[]> {
  if (!novelId) return [];

  // Prefer chunked server API so even huge novels stay well below response payload limits
  try {
    const collected: Chapter[] = [];
    const seen = new Set<string>();
    let offset = 0;
    const limit = 60;

    for (let page = 0; page < 200; page++) {
      const params = new URLSearchParams({
        action: 'novel_full',
        novelId,
        offset: String(offset),
        limit: String(limit),
      });
      const res = await fetch(`/api/public/catalog?${params.toString()}`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...buildOptionalAdminHeaders(),
        },
      });
      if (!res.ok) {
        if (page === 0) throw new Error(`HTTP ${res.status}`);
        break;
      }
      const data = (await res.json()) as {
        total?: number;
        hasMore?: boolean;
        chapters?: Array<{
          id: string;
          number: number;
          title: string;
          rawText?: string;
          translatedText?: string;
          rawChapterId?: number;
          sourceUrl?: string;
          updatedAt?: number;
          hasRaw?: boolean;
          hasTranslated?: boolean;
        }>;
      };
      const rows = Array.isArray(data?.chapters) ? data.chapters : [];
      for (const r of rows) {
        if (!r?.id || seen.has(r.id)) continue;
        seen.add(r.id);
        const rawText = r.rawText || '';
        const translatedText = r.translatedText || '';
        collected.push({
          id: r.id,
          number: Number(r.number) || 1,
          title: r.title || '',
          rawText,
          translatedText,
          rawLoaded: true,
          translatedLoaded: true,
          hasRaw: Boolean(r.hasRaw ?? rawText.trim().length > 0),
          hasTranslated: Boolean(r.hasTranslated ?? translatedText.trim().length > 0),
          ...(typeof r.rawChapterId === 'number' ? { rawChapterId: r.rawChapterId } : {}),
          ...(r.sourceUrl ? { sourceUrl: r.sourceUrl } : {}),
          updatedAt: Number(r.updatedAt) || Date.now(),
        });
      }
      const total = Number(data?.total) || collected.length;
      options?.onProgress?.(collected.length, total);
      if (!data?.hasMore || rows.length === 0) {
        return collected.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
      }
      offset += rows.length;
    }
    return collected.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
  } catch {
    // Fall back to direct Supabase per-novel fetch
  }

  if (!isSupabaseConfigured || !supabase) return [];

  const { data: novelRow } = await supabase
    .from('novels')
    .select('user_id')
    .eq('id', novelId)
    .order('is_published', { ascending: false })
    .limit(1)
    .maybeSingle();

  const ownerId = (novelRow as { user_id?: string } | null)?.user_id;
  if (!ownerId) return [];

  const rows = await fetchChaptersForSingleNovel(ownerId, novelId);
  const seen = new Set<string>();
  const chapters: Chapter[] = [];
  for (const row of rows) {
    if (!row?.id || seen.has(row.id)) continue;
    seen.add(row.id);
    const rawText = row.raw_text || '';
    const translatedText = row.translated_text || '';
    chapters.push({
      id: row.id,
      number: Number(row.number) || 1,
      title: row.title || '',
      rawText,
      translatedText,
      rawLoaded: true,
      translatedLoaded: true,
      hasRaw: rawText.trim().length > 0,
      hasTranslated: translatedText.trim().length > 0,
      ...(typeof row.raw_chapter_id === 'number' ? { rawChapterId: row.raw_chapter_id } : {}),
      ...(row.source_url ? { sourceUrl: row.source_url } : {}),
      updatedAt: Number(row.updated_at) || Date.now(),
    });
  }
  options?.onProgress?.(chapters.length, chapters.length);
  return chapters.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
}

export async function fetchCloudWorkspace(userId: string): Promise<CloudWorkspaceSnapshot> {
  const client = getClientOrThrow();

  const fetchNovelsForUser = async () => {
    const res = await client
      .from('novels')
      .select(
        'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, cover_width, cover_height, novel_slug, source_url, is_published, updated_at'
      )
      .eq('user_id', userId)
      .order('updated_at', { ascending: false });
    if (res.error && isMissingSchemaError(res.error)) {
      return client
        .from('novels')
        .select(
          'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, novel_slug, source_url, is_published, updated_at'
        )
        .eq('user_id', userId)
        .order('updated_at', { ascending: false });
    }
    return res;
  };

  const [novelsRes, chaptersRows, glossaryRes, profilesRes, progressRes, prefsRes, mediaRes] =
    await Promise.all([
      fetchNovelsForUser(),
      fetchAllChaptersForUser(userId),
      client
        .from('glossary_entries')
        .select('id, user_id, novel_id, hanzi, vietnamese, category, updated_at')
        .eq('user_id', userId),
      client
        .from('novel_profiles')
        .select('novel_id, profile')
        .eq('user_id', userId),
      client
        .from('reading_progress')
        .select('novel_id, progress')
        .eq('user_id', userId),
      client
        .from('user_preferences')
        .select('reader_settings, batch_checkpoint, is_dark')
        .eq('user_id', userId)
        .maybeSingle(),
      client
        .from('novel_media')
        .select('id, novel_id, user_id, image_url, width, height, caption, is_cover, sort_order, created_at')
        .eq('user_id', userId)
        .order('sort_order', { ascending: true }),
    ]);

  if (novelsRes.error) throw new Error(formatSupabaseSyncError(novelsRes.error.message));
  if (glossaryRes.error) throw new Error(formatSupabaseSyncError(glossaryRes.error.message));
  if (profilesRes.error) throw new Error(formatSupabaseSyncError(profilesRes.error.message));
  if (progressRes.error) throw new Error(formatSupabaseSyncError(progressRes.error.message));
  if (prefsRes.error) throw new Error(formatSupabaseSyncError(prefsRes.error.message));

  const mediaByNovel = new Map<string, NovelMediaItem[]>();
  if (!mediaRes.error && Array.isArray(mediaRes.data)) {
    for (const m of mediaRes.data as NovelMediaRow[]) {
      const list = mediaByNovel.get(m.novel_id) || [];
      list.push({
        id: m.id,
        url: m.image_url,
        ...(typeof m.width === 'number' ? { width: m.width } : {}),
        ...(typeof m.height === 'number' ? { height: m.height } : {}),
        ...(m.caption ? { caption: m.caption } : {}),
        ...(typeof m.is_cover === 'boolean' ? { isCover: m.is_cover } : {}),
        createdAt: Number(m.created_at) || Date.now(),
      });
      mediaByNovel.set(m.novel_id, list);
    }
  }

  const chaptersByNovel = new Map<string, Chapter[]>();
  for (const row of chaptersRows) {
    const list = chaptersByNovel.get(row.novel_id) || [];
    list.push({
      id: row.id,
      number: Number(row.number) || 1,
      title: row.title || '',
      rawText: row.raw_text || '',
      translatedText: row.translated_text || '',
      ...(typeof row.raw_chapter_id === 'number' ? { rawChapterId: row.raw_chapter_id } : {}),
      ...(row.source_url ? { sourceUrl: row.source_url } : {}),
      updatedAt: Number(row.updated_at) || Date.now(),
    });
    chaptersByNovel.set(row.novel_id, list);
  }

  const novels: Novel[] = ((novelsRes.data || []) as NovelRow[]).map((n) => {
    const updatedAt = Number(n.updated_at) || Date.now();
    const novelMedia = mediaByNovel.get(n.id);
    return {
      id: n.id,
      title: n.title,
      chineseTitle: n.chinese_title || '',
      author: n.author || '',
      realmTag: n.realm_tag || 'Tiên Hiệp',
      synopsis: n.synopsis || '',
      ...(n.cover_image ? { coverImage: n.cover_image } : {}),
      ...(typeof n.cover_width === 'number' ? { coverWidth: n.cover_width } : {}),
      ...(typeof n.cover_height === 'number' ? { coverHeight: n.cover_height } : {}),
      ...(novelMedia && novelMedia.length > 0 ? { media: novelMedia } : {}),
      ...(n.novel_slug ? { novelSlug: n.novel_slug } : {}),
      ...(n.source_url ? { sourceUrl: n.source_url } : {}),
      ...(typeof n.is_published === 'boolean' ? { isPublished: n.is_published } : {}),
      chapters: (chaptersByNovel.get(n.id) || []).sort(
        (a, b) => a.number - b.number || a.id.localeCompare(b.id)
      ),
      updatedAt,
      syncStatus: 'synced',
      lastSyncedAt: updatedAt,
    };
  });
  const dedupedNovels = deduplicateWorkspaceNovels(novels);

  const glossary: GlossaryEntry[] = ((glossaryRes.data || []) as GlossaryRow[]).map((g) => ({
    id: g.id,
    hanzi: g.hanzi,
    vietnamese: g.vietnamese,
    category: g.category || 'Khác',
    ...(g.novel_id ? { novelId: g.novel_id } : {}),
  }));

  const novelProfiles: Record<string, NovelTranslationProfile> = {};
  for (const row of (profilesRes.data || []) as Array<{
    novel_id: string;
    profile: NovelTranslationProfile;
  }>) {
    if (row.novel_id && row.profile) {
      novelProfiles[row.novel_id] = row.profile;
    }
  }

  const readingProgress: Record<string, NovelReadingProgress> = {};
  for (const row of (progressRes.data || []) as Array<{
    novel_id: string;
    progress: NovelReadingProgress;
  }>) {
    if (row.novel_id && row.progress) {
      readingProgress[row.novel_id] = row.progress;
    }
  }

  const prefs = prefsRes.data as {
    reader_settings?: ReaderSettings | null;
    batch_checkpoint?: BatchCheckpoint | null;
    is_dark?: boolean;
  } | null;

  return {
    novels: dedupedNovels,
    glossary,
    novelProfiles,
    readingProgress,
    readerSettings: prefs?.reader_settings ?? null,
    batchCheckpoint: prefs?.batch_checkpoint ?? null,
    isDark: typeof prefs?.is_dark === 'boolean' ? prefs.is_dark : null,
    chapterCount: dedupedNovels.reduce((sum, n) => sum + n.chapters.length, 0),
  };
}

export async function pushEntireWorkspaceToCloud(
  userId: string,
  payload: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    isDark: boolean;
  },
  onProgress?: (progress: WorkspacePushProgress) => void
): Promise<{ novelsUploaded: number; chaptersUploaded: number; glossaryUploaded: number }> {
  const client = getClientOrThrow();
  const effectiveUserId = userId || DEFAULT_WORKSPACE_USER_ID;
  const now = Date.now();
  const totalNovels = payload.novels.length;

  const materializedNovels: Novel[] = [];
  for (let idx = 0; idx < payload.novels.length; idx += 1) {
    const novel = payload.novels[idx];
    const mat = await materializeNovelImages(
      novel,
      novel.id,
      (dataUrl, tag) => uploadNovelImageToStorage(effectiveUserId, novel.id, dataUrl, tag),
      (p) =>
        onProgress?.({
          novelIndex: idx + 1,
          totalNovels,
          currentNovelTitle: novel.title,
          stage: p.stage,
          done: p.done,
          total: p.total,
        })
    );
    materializedNovels.push(mat);
  }

  onProgress?.({
    novelIndex: totalNovels,
    totalNovels,
    currentNovelTitle: 'Thông tin đầu truyện',
    stage: 'novel',
    done: 0,
    total: Math.max(1, totalNovels),
  });

  const baseNovelRows: NovelRow[] = materializedNovels.map((n) => ({
    id: n.id,
    user_id: effectiveUserId,
    title: n.title,
    chinese_title: n.chineseTitle || '',
    author: n.author || '',
    realm_tag: n.realmTag || 'Tiên Hiệp',
    synopsis: n.synopsis || '',
    cover_image: n.coverImage || null,
    novel_slug: n.novelSlug || null,
    source_url: n.sourceUrl || null,
    source_table: n.novelSlug ? 'chapter_raw' : 'manual',
    is_published: n.isPublished ?? true,
    updated_at: n.updatedAt || now,
  }));

  const extendedNovelRows: NovelRow[] = materializedNovels.map((n, idx) => ({
    ...baseNovelRows[idx],
    cover_width: typeof n.coverWidth === 'number' ? n.coverWidth : null,
    cover_height: typeof n.coverHeight === 'number' ? n.coverHeight : null,
  }));

  for (let i = 0; i < extendedNovelRows.length; i += 50) {
    const extBatch = extendedNovelRows.slice(i, i + 50);
    let { error } = await client.from('novels').upsert(extBatch, {
      onConflict: 'user_id,id',
    });
    if (error && isMissingSchemaError(error)) {
      const retry = await client.from('novels').upsert(baseNovelRows.slice(i, i + 50), {
        onConflict: 'user_id,id',
      });
      error = retry.error;
    }
    if (error) throw new Error(formatSupabaseSyncError(`Lỗi đồng bộ truyện: ${error.message}`));
  }

  for (const novel of materializedNovels) {
    if (!Array.isArray(novel.media)) continue;
    const mediaRows = novel.media
      .filter((m) => m.id && m.url)
      .map((m, idx) => ({
        id: m.id,
        novel_id: novel.id,
        user_id: effectiveUserId,
        image_url: m.url,
        width: typeof m.width === 'number' ? m.width : null,
        height: typeof m.height === 'number' ? m.height : null,
        caption: m.caption || '',
        is_cover: Boolean(m.isCover),
        sort_order: idx,
        created_at: m.createdAt || now,
      }));
    const { error: delErr } = await client
      .from('novel_media')
      .delete()
      .eq('user_id', effectiveUserId)
      .eq('novel_id', novel.id);
    if (delErr && isMissingSchemaError(delErr)) break;
    if (mediaRows.length > 0) {
      const { error: insErr } = await client
        .from('novel_media')
        .upsert(mediaRows, { onConflict: 'user_id,novel_id,id' });
      if (insErr && isMissingSchemaError(insErr)) break;
      if (insErr) throw new Error(formatSupabaseSyncError(`Lỗi đồng bộ thư viện ảnh: ${insErr.message}`));
    }
  }

  const chapterRows: ChapterRow[] = [];
  for (const novel of payload.novels) {
    for (const ch of novel.chapters) {
      chapterRows.push({
        id: ch.id,
        novel_id: novel.id,
        user_id: effectiveUserId,
        number: ch.number,
        title: ch.title,
        raw_text: ch.rawText || '',
        translated_text: ch.translatedText || '',
        novel_slug: novel.novelSlug || null,
        chapter_index: ch.number,
        raw_chapter_id: typeof ch.rawChapterId === 'number' ? ch.rawChapterId : null,
        source_url: ch.sourceUrl || null,
        updated_at: ch.updatedAt || now,
      });
    }
  }

  let chaptersUploaded = 0;
  for (const batch of chunkArray(chapterRows, 40)) {
    const { error } = await client.from('chapters').upsert(batch, {
      onConflict: 'user_id,novel_id,id',
    });
    if (error) throw new Error(formatSupabaseSyncError(`Lỗi đồng bộ chương: ${error.message}`));
    chaptersUploaded += batch.length;
    onProgress?.({
      novelIndex: totalNovels,
      totalNovels,
      currentNovelTitle: 'Đang lưu các chương',
      stage: 'chapters',
      done: chaptersUploaded,
      total: chapterRows.length,
    });
  }

  onProgress?.({
    novelIndex: totalNovels,
    totalNovels,
    currentNovelTitle: 'Từ điển & cấu hình',
    stage: 'meta',
    done: 0,
    total: 1,
  });

  const glossaryRows: GlossaryRow[] = payload.glossary.map((g) => ({
    id: g.id,
    user_id: effectiveUserId,
    novel_id: g.novelId || null,
    hanzi: g.hanzi.trim(),
    vietnamese: g.vietnamese.trim(),
    category: g.category || 'Khác',
    updated_at: now,
  }));

  for (const batch of chunkArray(glossaryRows, 100)) {
    const { error } = await client.from('glossary_entries').upsert(batch, {
      onConflict: 'user_id,id',
    });
    if (error) throw new Error(formatSupabaseSyncError(`Lỗi đồng bộ từ điển: ${error.message}`));
  }

  const localProfiles = safeReadLocal<Record<string, NovelTranslationProfile>>(
    STORAGE_NOVEL_PROFILES_KEY,
    {}
  );
  const validNovelIds = new Set(payload.novels.map((n) => n.id));
  const profileRows = Object.entries(localProfiles)
    .filter(([novelId]) => validNovelIds.has(novelId))
    .map(([novelId, profile]) => ({
      user_id: effectiveUserId,
      novel_id: novelId,
      profile,
      updated_at: now,
    }));

  if (profileRows.length > 0) {
    const { error } = await client.from('novel_profiles').upsert(profileRows, {
      onConflict: 'user_id,novel_id',
    });
    if (error) throw new Error(formatSupabaseSyncError(`Lỗi đồng bộ văn phong: ${error.message}`));
  }

  const localProgress = safeReadLocal<Record<string, NovelReadingProgress>>(
    STORAGE_READING_PROGRESS_KEY,
    {}
  );
  const progressRows = Object.entries(localProgress)
    .filter(([novelId]) => validNovelIds.has(novelId))
    .map(([novelId, progress]) => ({
      user_id: effectiveUserId,
      novel_id: novelId,
      progress,
      updated_at: progress.updatedAt || now,
    }));

  if (progressRows.length > 0) {
    const { error } = await client.from('reading_progress').upsert(progressRows, {
      onConflict: 'user_id,novel_id',
    });
    if (error) throw new Error(formatSupabaseSyncError(`Lỗi đồng bộ tiến độ đọc: ${error.message}`));
  }

  const readerSettings = safeReadLocal<ReaderSettings | null>(STORAGE_READER_SETTINGS_KEY, null);
  const batchCheckpoint = safeReadLocal<BatchCheckpoint | null>(STORAGE_BATCH_CHECKPOINT_KEY, null);
  const { error: prefsErr } = await client.from('user_preferences').upsert(
    {
      user_id: effectiveUserId,
      reader_settings: readerSettings,
      batch_checkpoint: batchCheckpoint,
      is_dark: payload.isDark,
      updated_at: now,
    },
    { onConflict: 'user_id' }
  );
  if (prefsErr) {
    throw new Error(formatSupabaseSyncError(`Lỗi đồng bộ tùy chọn giao diện: ${prefsErr.message}`));
  }

  return {
    novelsUploaded: baseNovelRows.length,
    chaptersUploaded: chapterRows.length,
    glossaryUploaded: glossaryRows.length,
  };
}

export function applyCloudWorkspaceToLocal(
  cloud: CloudWorkspaceSnapshot,
  mode: 'overwrite' | 'merge',
  current: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    isDark: boolean;
  }
): {
  novels: Novel[];
  glossary: GlossaryEntry[];
  isDark: boolean;
} {
  const nextNovels =
    mode === 'overwrite'
      ? cloud.novels
      : mergeWorkspaceNovels(current.novels, cloud.novels);

  const nextGlossary =
    mode === 'overwrite'
      ? cloud.glossary
      : mergeWorkspaceGlossary(current.glossary, cloud.glossary);

  const prevProfiles = safeReadLocal<Record<string, NovelTranslationProfile>>(
    STORAGE_NOVEL_PROFILES_KEY,
    {}
  );
  const nextProfiles =
    mode === 'overwrite'
      ? cloud.novelProfiles
      : { ...prevProfiles, ...cloud.novelProfiles };
  safeWriteLocal(STORAGE_NOVEL_PROFILES_KEY, nextProfiles);

  const prevProgress = safeReadLocal<Record<string, NovelReadingProgress>>(
    STORAGE_READING_PROGRESS_KEY,
    {}
  );
  const nextProgress =
    mode === 'overwrite'
      ? cloud.readingProgress
      : { ...prevProgress, ...cloud.readingProgress };
  safeWriteLocal(STORAGE_READING_PROGRESS_KEY, nextProgress);

  if (mode === 'overwrite' && cloud.readerSettings) {
    safeWriteLocal(STORAGE_READER_SETTINGS_KEY, cloud.readerSettings);
  }
  if (mode === 'overwrite') {
    safeWriteLocal(STORAGE_BATCH_CHECKPOINT_KEY, cloud.batchCheckpoint);
  }

  const nextIsDark =
    mode === 'overwrite' && typeof cloud.isDark === 'boolean'
      ? cloud.isDark
      : current.isDark;

  return {
    novels: nextNovels,
    glossary: nextGlossary,
    isDark: nextIsDark,
  };
}

export async function syncChapterTextToCloud(
  userId: string,
  novel: Novel,
  chapter: Chapter
): Promise<void> {
  if (!supabase) throw new Error('Chưa cấu hình kết nối Supabase.');
  const now = Date.now();
  const { error: novelErr } = await supabase.from('novels').upsert(
    {
      id: novel.id,
      user_id: userId,
      title: novel.title,
      chinese_title: novel.chineseTitle || '',
      author: novel.author || '',
      realm_tag: novel.realmTag || 'Tiên Hiệp',
      synopsis: novel.synopsis || '',
      cover_image: novel.coverImage || null,
      novel_slug: novel.novelSlug || null,
      source_url: novel.sourceUrl || null,
      source_table: novel.novelSlug ? 'chapter_raw' : 'manual',
      is_published: novel.isPublished ?? true,
      updated_at: now,
    },
    { onConflict: 'user_id,id' }
  );
  if (novelErr) {
    throw new Error(`Lỗi cập nhật thông tin truyện trên Supabase: ${novelErr.message}`);
  }

  const { error: chErr } = await supabase.from('chapters').upsert(
    {
      id: chapter.id,
      novel_id: novel.id,
      user_id: userId,
      number: chapter.number,
      title: chapter.title,
      raw_text: chapter.rawText || '',
      translated_text: chapter.translatedText || '',
      novel_slug: novel.novelSlug || null,
      chapter_index: chapter.number,
      raw_chapter_id: typeof chapter.rawChapterId === 'number' ? chapter.rawChapterId : null,
      source_url: chapter.sourceUrl || null,
      updated_at: now,
    },
    { onConflict: 'user_id,novel_id,id' }
  );
  if (chErr) {
    throw new Error(`Lỗi lưu chương lên Supabase: ${chErr.message}`);
  }
}

export async function syncNovelAndChaptersToCloud(userId: string, novel: Novel): Promise<void> {
  if (!supabase) throw new Error('Chưa cấu hình kết nối Supabase.');
  const now = Date.now();
  const { error: novelErr } = await supabase.from('novels').upsert(
    {
      id: novel.id,
      user_id: userId,
      title: novel.title,
      chinese_title: novel.chineseTitle || '',
      author: novel.author || '',
      realm_tag: novel.realmTag || 'Tiên Hiệp',
      synopsis: novel.synopsis || '',
      cover_image: novel.coverImage || null,
      novel_slug: novel.novelSlug || null,
      source_url: novel.sourceUrl || null,
      source_table: novel.novelSlug ? 'chapter_raw' : 'manual',
      is_published: novel.isPublished ?? true,
      updated_at: novel.updatedAt || now,
    },
    { onConflict: 'user_id,id' }
  );
  if (novelErr) {
    throw new Error(`Lỗi đồng bộ thông tin truyện lên Supabase: ${novelErr.message}`);
  }

  const chapterRows: ChapterRow[] = novel.chapters.map((ch) => ({
    id: ch.id,
    novel_id: novel.id,
    user_id: userId,
    number: ch.number,
    title: ch.title,
    raw_text: ch.rawText || '',
    translated_text: ch.translatedText || '',
    novel_slug: novel.novelSlug || null,
    chapter_index: ch.number,
    raw_chapter_id: typeof ch.rawChapterId === 'number' ? ch.rawChapterId : null,
    source_url: ch.sourceUrl || null,
    updated_at: ch.updatedAt || now,
  }));

  for (const batch of chunkArray(chapterRows, 40)) {
    const { error: chErr } = await supabase.from('chapters').upsert(batch, {
      onConflict: 'user_id,novel_id,id',
    });
    if (chErr) {
      throw new Error(`Lỗi đồng bộ lô chương lên Supabase: ${chErr.message}`);
    }
  }
}

export async function deleteNovelFromCloud(userId: string, novelId: string): Promise<void> {
  if (!supabase) return;
  await supabase.from('novels').delete().eq('user_id', userId).eq('id', novelId);
}

export async function deleteChapterFromCloud(
  userId: string,
  novelId: string,
  chapterId: string
): Promise<void> {
  if (!supabase) return;
  await supabase
    .from('chapters')
    .delete()
    .eq('user_id', userId)
    .eq('novel_id', novelId)
    .eq('id', chapterId);
}

export async function syncGlossaryEntriesToCloud(
  userId: string,
  entries: GlossaryEntry[]
): Promise<void> {
  if (!supabase || entries.length === 0) return;
  const now = Date.now();
  const rows: GlossaryRow[] = entries.map((g) => ({
    id: g.id,
    user_id: userId,
    novel_id: g.novelId || null,
    hanzi: g.hanzi.trim(),
    vietnamese: g.vietnamese.trim(),
    category: g.category || 'Khác',
    updated_at: now,
  }));
  for (const batch of chunkArray(rows, 100)) {
    await supabase.from('glossary_entries').upsert(batch, {
      onConflict: 'user_id,id',
    });
  }
}

export async function deleteGlossaryEntryFromCloud(
  userId: string,
  entryId: string
): Promise<void> {
  if (!supabase) return;
  await supabase.from('glossary_entries').delete().eq('user_id', userId).eq('id', entryId);
}

export async function inspectNovelOnCloud(
  userId: string,
  novel: Novel
): Promise<CloudNovelMatchInfo> {
  const client = getClientOrThrow();
  const { data: novelsData, error } = await client
    .from('novels')
    .select('id, user_id, title, novel_slug, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (error) throw new Error(`Không kiểm tra được truyện trên Supabase: ${error.message}`);

  const rows = (novelsData || []) as Array<{
    id: string;
    user_id: string;
    title: string;
    novel_slug?: string | null;
    updated_at: number;
  }>;

  const normTitle = novel.title.trim().toLowerCase();
  const normSlug = (novel.novelSlug || '').trim().toLowerCase();

  let matched = rows.find((r) => r.id === novel.id);
  let matchedBy: CloudNovelMatchInfo['matchedBy'] = matched ? 'id' : undefined;

  if (!matched && normSlug) {
    matched = rows.find((r) => (r.novel_slug || '').trim().toLowerCase() === normSlug);
    if (matched) matchedBy = 'slug';
  }

  if (!matched && normTitle) {
    matched = rows.find((r) => r.title.trim().toLowerCase() === normTitle);
    if (matched) matchedBy = 'title';
  }

  if (!matched) {
    return { exists: false };
  }

  const { count, error: countErr } = await client
    .from('chapters')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', matched.user_id)
    .eq('novel_id', matched.id);

  if (countErr) {
    throw new Error(`Không đếm được chương trên Supabase: ${countErr.message}`);
  }

  return {
    exists: true,
    matchedBy,
    cloudNovelId: matched.id,
    cloudOwnerUserId: matched.user_id,
    cloudTitle: matched.title,
    cloudChapterCount: count ?? 0,
    cloudUpdatedAt: Number(matched.updated_at) || undefined,
  };
}

export async function uploadNovelImageToStorage(
  userId: string,
  novelId: string,
  dataUrl: string,
  fileTag = `cover-${Date.now()}`
): Promise<string> {
  const client = getClientOrThrow();
  const blob = dataUrlToBlob(dataUrl);
  const ext = blob.type.includes('webp')
    ? 'webp'
    : blob.type.includes('png')
    ? 'png'
    : blob.type.includes('gif')
    ? 'gif'
    : 'jpg';
  const safeNovel = novelId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'novel';
  const safeTag = fileTag.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 60) || `img-${Date.now()}`;
  const objectPath = `${userId || DEFAULT_WORKSPACE_USER_ID}/${safeNovel}/${safeTag}.${ext}`;

  const { error } = await client.storage.from('novel-covers').upload(objectPath, blob, {
    contentType: blob.type,
    upsert: true,
  });

  if (error) {
    // Graceful fallback: keep compressed dataUrl directly in DB if Storage bucket/RLS isn't opened for anon
    return dataUrl;
  }

  const { data } = client.storage.from('novel-covers').getPublicUrl(objectPath);
  return data.publicUrl;
}

async function materializeNovelImages(
  novel: Novel,
  targetNovelId: string,
  uploadFn: (dataUrl: string, tag: string) => Promise<string>,
  onProgress?: (progress: CleanOverwriteProgress) => void
): Promise<Novel> {
  const dataUrlMap = new Map<string, string>();
  const pendingUrls: Array<{ dataUrl: string; tag: string }> = [];

  if (novel.coverImage?.startsWith('data:image/')) {
    pendingUrls.push({ dataUrl: novel.coverImage, tag: `cover-${Date.now()}` });
  }
  if (Array.isArray(novel.media)) {
    novel.media.forEach((m, idx) => {
      if (m.url?.startsWith('data:image/')) {
        if (!pendingUrls.some((p) => p.dataUrl === m.url)) {
          pendingUrls.push({ dataUrl: m.url, tag: `media-${m.id || idx}` });
        }
      }
    });
  }

  if (pendingUrls.length === 0) return novel;

  onProgress?.({ stage: 'images', done: 0, total: pendingUrls.length });
  let done = 0;
  for (const item of pendingUrls) {
    const publicUrl = await uploadFn(item.dataUrl, item.tag);
    dataUrlMap.set(item.dataUrl, publicUrl);
    done += 1;
    onProgress?.({ stage: 'images', done, total: pendingUrls.length });
  }

  const nextCoverImage =
    novel.coverImage && dataUrlMap.has(novel.coverImage)
      ? dataUrlMap.get(novel.coverImage)!
      : novel.coverImage;

  const nextMedia = novel.media?.map((m) => ({
    ...m,
    url: dataUrlMap.get(m.url) || m.url,
  }));

  return {
    ...novel,
    id: targetNovelId,
    coverImage: nextCoverImage,
    ...(nextMedia ? { media: nextMedia } : {}),
  };
}

export async function overwriteNovelOnCloud(
  userId: string,
  novel: Novel,
  options?: {
    targetCloudNovelId?: string;
    onProgress?: (progress: CleanOverwriteProgress) => void;
  }
): Promise<CleanOverwriteResult> {
  const client = getClientOrThrow();
  const now = Date.now();
  const targetNovelId = options?.targetCloudNovelId?.trim() || novel.id;

  const syncedNovel = await materializeNovelImages(
    novel,
    targetNovelId,
    (dataUrl, tag) => uploadNovelImageToStorage(userId, targetNovelId, dataUrl, tag),
    options?.onProgress
  );

  options?.onProgress?.({ stage: 'novel', done: 0, total: 1 });

  const baseNovelPayload = {
    id: targetNovelId,
    user_id: userId,
    title: syncedNovel.title,
    chinese_title: syncedNovel.chineseTitle || '',
    author: syncedNovel.author || '',
    realm_tag: syncedNovel.realmTag || 'Tiên Hiệp',
    synopsis: syncedNovel.synopsis || '',
    cover_image: syncedNovel.coverImage || null,
    novel_slug: syncedNovel.novelSlug || null,
    source_url: syncedNovel.sourceUrl || null,
    source_table: syncedNovel.novelSlug ? 'chapter_raw' : 'manual',
    is_published: syncedNovel.isPublished ?? true,
    updated_at: now,
  };

  let { error: novelErr } = await client.from('novels').upsert(
    {
      ...baseNovelPayload,
      cover_width: typeof syncedNovel.coverWidth === 'number' ? syncedNovel.coverWidth : null,
      cover_height: typeof syncedNovel.coverHeight === 'number' ? syncedNovel.coverHeight : null,
    },
    { onConflict: 'user_id,id' }
  );
  if (novelErr && isMissingSchemaError(novelErr)) {
    const retry = await client.from('novels').upsert(baseNovelPayload, {
      onConflict: 'user_id,id',
    });
    novelErr = retry.error;
  }
  if (novelErr) {
    throw new Error(formatSupabaseSyncError(`Lỗi cập nhật truyện lên Supabase: ${novelErr.message}`));
  }

  if (Array.isArray(syncedNovel.media)) {
    const mediaRows = syncedNovel.media
      .filter((m) => m.id && m.url)
      .map((m, idx) => ({
        id: m.id,
        novel_id: targetNovelId,
        user_id: userId,
        image_url: m.url,
        width: typeof m.width === 'number' ? m.width : null,
        height: typeof m.height === 'number' ? m.height : null,
        caption: m.caption || '',
        is_cover: Boolean(m.isCover),
        sort_order: idx,
        created_at: m.createdAt || now,
      }));

    const { error: delMediaErr } = await client
      .from('novel_media')
      .delete()
      .eq('user_id', userId)
      .eq('novel_id', targetNovelId);

    if (!delMediaErr || !isMissingSchemaError(delMediaErr)) {
      if (mediaRows.length > 0) {
        const { error: insMediaErr } = await client
          .from('novel_media')
          .upsert(mediaRows, { onConflict: 'user_id,novel_id,id' });
        if (insMediaErr && !isMissingSchemaError(insMediaErr)) {
          throw new Error(`Lỗi đồng bộ thư viện ảnh: ${insMediaErr.message}`);
        }
      }
    }
  }

  options?.onProgress?.({ stage: 'cleanup', done: 0, total: 1 });

  const keepSet = new Set(syncedNovel.chapters.map((c) => c.id));
  const staleIds: string[] = [];
  const pageSize = 1000;
  let from = 0;

  while (true) {
    const { data: existingRows, error: idErr } = await client
      .from('chapters')
      .select('id')
      .eq('user_id', userId)
      .eq('novel_id', targetNovelId)
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);

    if (idErr) {
      throw new Error(`Lỗi rà soát chương cũ trên Supabase: ${idErr.message}`);
    }
    const batch = (existingRows || []) as Array<{ id: string }>;
    for (const row of batch) {
      if (!keepSet.has(row.id)) staleIds.push(row.id);
    }
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  let chaptersDeleted = 0;
  for (const slice of chunkArray(staleIds, 100)) {
    const { error: delErr } = await client
      .from('chapters')
      .delete()
      .eq('user_id', userId)
      .eq('novel_id', targetNovelId)
      .in('id', slice);
    if (delErr) {
      throw new Error(`Lỗi dọn chương cũ trên Supabase: ${delErr.message}`);
    }
    chaptersDeleted += slice.length;
  }

  const chapterRows: ChapterRow[] = syncedNovel.chapters.map((ch) => ({
    id: ch.id,
    novel_id: targetNovelId,
    user_id: userId,
    number: ch.number,
    title: ch.title,
    raw_text: ch.rawText || '',
    translated_text: ch.translatedText || '',
    novel_slug: syncedNovel.novelSlug || null,
    chapter_index: ch.number,
    raw_chapter_id: typeof ch.rawChapterId === 'number' ? ch.rawChapterId : null,
    source_url: ch.sourceUrl || null,
    updated_at: ch.updatedAt || now,
  }));

  const totalChapters = chapterRows.length;
  let uploaded = 0;
  options?.onProgress?.({ stage: 'chapters', done: 0, total: totalChapters });

  for (const batch of chunkArray(chapterRows, 30)) {
    const { error: chErr } = await client.from('chapters').upsert(batch, {
      onConflict: 'user_id,novel_id,id',
    });
    if (chErr) {
      throw new Error(`Lỗi đồng bộ chương lên Supabase: ${chErr.message}`);
    }
    uploaded += batch.length;
    options?.onProgress?.({ stage: 'chapters', done: uploaded, total: totalChapters });
  }

  const localProfiles = safeReadLocal<Record<string, NovelTranslationProfile>>(
    STORAGE_NOVEL_PROFILES_KEY,
    {}
  );
  const profile = localProfiles[novel.id] || localProfiles[targetNovelId];
  if (profile) {
    const { error: profErr } = await client.from('novel_profiles').upsert(
      {
        user_id: userId,
        novel_id: targetNovelId,
        profile: { ...profile, novelId: targetNovelId },
        updated_at: now,
      },
      { onConflict: 'user_id,novel_id' }
    );
    if (profErr) {
      throw new Error(`Lỗi đồng bộ hồ sơ văn phong: ${profErr.message}`);
    }
  }

  return {
    targetNovelId,
    chaptersUploaded: uploaded,
    chaptersDeleted,
    syncedAt: now,
    syncedNovel: {
      ...syncedNovel,
      syncStatus: 'synced',
      lastSyncedAt: now,
      updatedAt: now,
    },
  };
}

async function postAdminNovelSync<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/novels/sync', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Lỗi máy chủ (${res.status}) khi đồng bộ truyện.`);
  }
  return data;
}

export async function getServerSyncCapabilities(): Promise<ServerSyncCapabilities> {
  try {
    const data = await postAdminNovelSync<Partial<ServerSyncCapabilities>>({
      action: 'capabilities',
    });
    return {
      serverSyncAvailable: Boolean(data.serverSyncAvailable),
      mode: data.mode || (data.serverSyncAvailable ? 'service_role' : 'none'),
      hasConnectionString: Boolean(data.hasConnectionString),
      hasServiceRole: Boolean(data.hasServiceRole),
      hasSupabaseEnv: Boolean(data.hasSupabaseEnv),
    };
  } catch {
    return {
      serverSyncAvailable: false,
      mode: 'none',
      hasConnectionString: false,
      hasServiceRole: false,
      hasSupabaseEnv: isSupabaseConfigured,
    };
  }
}

export async function checkServerNovelSyncAvailable(): Promise<boolean> {
  const caps = await getServerSyncCapabilities();
  return caps.serverSyncAvailable;
}

export async function fetchCloudWorkspaceViaServer(): Promise<CloudWorkspaceSnapshot & { ownerUserId?: string }> {
  return postAdminNovelSync<CloudWorkspaceSnapshot & { ownerUserId?: string }>({
    action: 'fetch_workspace',
  });
}

export async function pushEntireWorkspaceViaServer(
  payload: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    isDark: boolean;
  },
  onProgress?: (progress: WorkspacePushProgress) => void
): Promise<{ novelsUploaded: number; chaptersUploaded: number; glossaryUploaded: number }> {
  let resolvedOwnerId: string | undefined;
  let totalChaptersUploaded = 0;
  const totalNovels = payload.novels.length;

  for (let idx = 0; idx < payload.novels.length; idx += 1) {
    const novel = payload.novels[idx];
    const res = await overwriteNovelViaAdminServer(novel, {
      targetCloudNovelId: novel.id,
      targetOwnerUserId: resolvedOwnerId,
      onProgress: (p) => {
        onProgress?.({
          novelIndex: idx + 1,
          totalNovels,
          currentNovelTitle: novel.title,
          stage: p.stage,
          done: p.done,
          total: p.total,
        });
      },
    });
    totalChaptersUploaded += res.chaptersUploaded;
  }

  onProgress?.({
    novelIndex: totalNovels,
    totalNovels,
    currentNovelTitle: 'Từ điển & cấu hình',
    stage: 'meta',
    done: 0,
    total: 1,
  });

  const localProfiles = safeReadLocal<Record<string, NovelTranslationProfile>>(
    STORAGE_NOVEL_PROFILES_KEY,
    {}
  );
  const validNovelIds = new Set(payload.novels.map((n) => n.id));
  const filteredProfiles: Record<string, NovelTranslationProfile> = {};
  for (const [novelId, profile] of Object.entries(localProfiles)) {
    if (validNovelIds.has(novelId)) filteredProfiles[novelId] = profile;
  }

  const localProgress = safeReadLocal<Record<string, NovelReadingProgress>>(
    STORAGE_READING_PROGRESS_KEY,
    {}
  );
  const filteredProgress: Record<string, NovelReadingProgress> = {};
  for (const [novelId, prog] of Object.entries(localProgress)) {
    if (validNovelIds.has(novelId)) filteredProgress[novelId] = prog;
  }

  const readerSettings = safeReadLocal<ReaderSettings | null>(STORAGE_READER_SETTINGS_KEY, null);
  const batchCheckpoint = safeReadLocal<BatchCheckpoint | null>(STORAGE_BATCH_CHECKPOINT_KEY, null);

  await postAdminNovelSync<{ glossaryUploaded: number; syncedAt: number }>({
    action: 'sync_workspace_meta',
    ownerUserId: resolvedOwnerId,
    glossary: payload.glossary.map((g) => ({
      id: g.id,
      novelId: g.novelId ?? null,
      hanzi: g.hanzi,
      vietnamese: g.vietnamese,
      category: g.category || 'Khác',
    })),
    novelProfiles: filteredProfiles,
    readingProgress: filteredProgress,
    readerSettings,
    batchCheckpoint,
    isDark: payload.isDark,
  });

  return {
    novelsUploaded: payload.novels.length,
    chaptersUploaded: totalChaptersUploaded,
    glossaryUploaded: payload.glossary.length,
  };
}

export async function fetchWorkspaceUnified(
  userId?: string
): Promise<{
  snapshot: CloudWorkspaceSnapshot;
  channelMode: 'postgres' | 'service_role' | 'anon';
}> {
  const caps = await getServerSyncCapabilities();
  if (caps.serverSyncAvailable) {
    const snapshot = await fetchCloudWorkspaceViaServer();
    return {
      snapshot,
      channelMode: caps.mode === 'postgres' ? 'postgres' : 'service_role',
    };
  }
  const snapshot = await fetchCloudWorkspace(userId || DEFAULT_WORKSPACE_USER_ID);
  return { snapshot, channelMode: 'anon' };
}

export async function pushWorkspaceUnified(
  userId: string | undefined,
  payload: {
    novels: Novel[];
    glossary: GlossaryEntry[];
    isDark: boolean;
  },
  onProgress?: (progress: WorkspacePushProgress) => void
): Promise<{
  novelsUploaded: number;
  chaptersUploaded: number;
  glossaryUploaded: number;
  channelMode: 'postgres' | 'service_role' | 'anon';
}> {
  const caps = await getServerSyncCapabilities();
  if (caps.serverSyncAvailable) {
    const res = await pushEntireWorkspaceViaServer(payload, onProgress);
    return {
      ...res,
      channelMode: caps.mode === 'postgres' ? 'postgres' : 'service_role',
    };
  }
  const res = await pushEntireWorkspaceToCloud(
    userId || DEFAULT_WORKSPACE_USER_ID,
    payload,
    onProgress
  );
  return {
    ...res,
    channelMode: 'anon',
  };
}

export async function syncGlossaryEntriesUnified(
  userId: string | undefined,
  entries: GlossaryEntry[]
): Promise<void> {
  if (entries.length === 0) return;
  const caps = await getServerSyncCapabilities();
  if (caps.serverSyncAvailable) {
    await postAdminNovelSync({
      action: 'sync_glossary',
      glossary: entries.map((g) => ({
        id: g.id,
        novelId: g.novelId ?? null,
        hanzi: g.hanzi,
        vietnamese: g.vietnamese,
        category: g.category || 'Khác',
      })),
    });
    return;
  }
  if (isSupabaseConfigured) {
    await syncGlossaryEntriesToCloud(userId || DEFAULT_WORKSPACE_USER_ID, entries);
  }
}

export async function deleteNovelUnified(
  userId: string | undefined,
  novelId: string
): Promise<void> {
  const caps = await getServerSyncCapabilities();
  if (caps.serverSyncAvailable) {
    await postAdminNovelSync({ action: 'delete_novel', novelId });
    return;
  }
  if (isSupabaseConfigured) {
    await deleteNovelFromCloud(userId || DEFAULT_WORKSPACE_USER_ID, novelId);
  }
}

export async function deleteGlossaryEntryUnified(
  userId: string | undefined,
  entryId: string
): Promise<void> {
  const caps = await getServerSyncCapabilities();
  if (caps.serverSyncAvailable) {
    await postAdminNovelSync({ action: 'delete_glossary', entryId });
    return;
  }
  if (isSupabaseConfigured) {
    await deleteGlossaryEntryFromCloud(userId || DEFAULT_WORKSPACE_USER_ID, entryId);
  }
}

export async function inspectNovelViaAdminServer(
  novel: Novel
): Promise<CloudNovelMatchInfo> {
  return postAdminNovelSync<CloudNovelMatchInfo>({
    action: 'inspect',
    novel: {
      id: novel.id,
      title: novel.title,
      novelSlug: novel.novelSlug ?? null,
    },
  });
}

export async function overwriteNovelViaAdminServer(
  novel: Novel,
  options?: {
    targetCloudNovelId?: string;
    targetOwnerUserId?: string;
    onProgress?: (progress: CleanOverwriteProgress) => void;
  }
): Promise<CleanOverwriteResult> {
  const targetNovelId = options?.targetCloudNovelId?.trim() || novel.id;
  let resolvedOwnerId = options?.targetOwnerUserId?.trim();

  const syncedNovel = await materializeNovelImages(
    novel,
    targetNovelId,
    async (dataUrl, tag) => {
      const uploaded = await postAdminNovelSync<{ publicUrl: string; ownerUserId: string }>({
        action: 'upload_image',
        novelId: targetNovelId,
        ownerUserId: resolvedOwnerId,
        fileName: tag,
        dataUrl,
      });
      if (!resolvedOwnerId && uploaded.ownerUserId) {
        resolvedOwnerId = uploaded.ownerUserId;
      }
      return uploaded.publicUrl;
    },
    options?.onProgress
  );

  options?.onProgress?.({ stage: 'novel', done: 0, total: 1 });

  const localProfiles = safeReadLocal<Record<string, NovelTranslationProfile>>(
    STORAGE_NOVEL_PROFILES_KEY,
    {}
  );
  const profile =
    localProfiles[novel.id] ||
    (options?.targetCloudNovelId ? localProfiles[options.targetCloudNovelId] : undefined);

  options?.onProgress?.({ stage: 'cleanup', done: 0, total: 1 });

  const prep = await postAdminNovelSync<{
    targetNovelId: string;
    ownerUserId: string;
    chaptersDeleted: number;
    syncedAt: number;
  }>({
    action: 'prepare_overwrite',
    novel: {
      id: syncedNovel.id,
      title: syncedNovel.title,
      chineseTitle: syncedNovel.chineseTitle,
      author: syncedNovel.author,
      realmTag: syncedNovel.realmTag,
      synopsis: syncedNovel.synopsis,
      coverImage: syncedNovel.coverImage ?? null,
      coverWidth: syncedNovel.coverWidth ?? null,
      coverHeight: syncedNovel.coverHeight ?? null,
      media: syncedNovel.media ?? [],
      novelSlug: syncedNovel.novelSlug ?? null,
      sourceUrl: syncedNovel.sourceUrl ?? null,
      isPublished: syncedNovel.isPublished ?? true,
      updatedAt: syncedNovel.updatedAt,
    },
    targetCloudNovelId: options?.targetCloudNovelId,
    targetOwnerUserId: resolvedOwnerId,
    keepChapterIds: syncedNovel.chapters.map((c) => c.id),
    novelProfile: profile
      ? { ...profile, novelId: options?.targetCloudNovelId || syncedNovel.id }
      : undefined,
  });

  const totalChapters = syncedNovel.chapters.length;
  let uploaded = 0;
  options?.onProgress?.({ stage: 'chapters', done: 0, total: totalChapters });

  for (const batch of chunkArray(syncedNovel.chapters, 25)) {
    await postAdminNovelSync<{ upserted: number }>({
      action: 'upsert_chapters',
      novelId: prep.targetNovelId,
      ownerUserId: prep.ownerUserId,
      novelSlug: syncedNovel.novelSlug ?? null,
      chapters: batch.map((ch) => ({
        id: ch.id,
        number: ch.number,
        title: ch.title,
        rawText: ch.rawText || '',
        translatedText: ch.translatedText || '',
        rawChapterId: typeof ch.rawChapterId === 'number' ? ch.rawChapterId : null,
        sourceUrl: ch.sourceUrl ?? null,
        updatedAt: ch.updatedAt,
      })),
    });
    uploaded += batch.length;
    options?.onProgress?.({ stage: 'chapters', done: uploaded, total: totalChapters });
  }

  return {
    targetNovelId: prep.targetNovelId,
    chaptersUploaded: uploaded,
    chaptersDeleted: prep.chaptersDeleted || 0,
    syncedAt: prep.syncedAt || Date.now(),
    syncedNovel: {
      ...syncedNovel,
      id: prep.targetNovelId,
      syncStatus: 'synced',
      lastSyncedAt: prep.syncedAt || Date.now(),
      updatedAt: prep.syncedAt || Date.now(),
    },
  };
}

export function mergeReadingProgressMaps(
  local: Record<string, NovelReadingProgress>,
  remote: Record<string, NovelReadingProgress>
): {
  merged: Record<string, NovelReadingProgress>;
  changed: boolean;
  localNewerIds: string[];
} {
  const merged: Record<string, NovelReadingProgress> = { ...local };
  const localNewerIds: string[] = [];
  let changed = false;

  for (const [novelId, localProg] of Object.entries(local)) {
    if (!localProg || typeof localProg !== 'object') continue;
    if (!remote[novelId]) {
      localNewerIds.push(novelId);
    }
  }

  for (const [novelId, remoteProg] of Object.entries(remote)) {
    if (!remoteProg || typeof remoteProg !== 'object') continue;
    const localProg = local[novelId];
    if (!localProg) {
      merged[novelId] = remoteProg;
      changed = true;
      continue;
    }

    const localTs = Number(localProg.updatedAt) || 0;
    const remoteTs = Number(remoteProg.updatedAt) || 0;
    const localReadsCount = Array.isArray(localProg.readChapterIds)
      ? localProg.readChapterIds.length
      : 0;
    const remoteReadsCount = Array.isArray(remoteProg.readChapterIds)
      ? remoteProg.readChapterIds.length
      : 0;
    const nearTie = Math.abs(remoteTs - localTs) <= 5000;
    const remoteIsNewer = nearTie
      ? remoteReadsCount >= localReadsCount
      : remoteTs > localTs;

    const readSet = new Set<string>([
      ...(Array.isArray(localProg.readChapterIds) ? localProg.readChapterIds : []),
      ...(Array.isArray(remoteProg.readChapterIds) ? remoteProg.readChapterIds : []),
    ]);
    const readChapterIds = Array.from(readSet);

    const localScroll = localProg.scrollByChapter || {};
    const remoteScroll = remoteProg.scrollByChapter || {};
    const scrollByChapter: Record<string, number> = { ...localScroll };
    for (const [chId, pct] of Object.entries(remoteScroll)) {
      if (typeof pct !== 'number') continue;
      if (!(chId in scrollByChapter) || remoteIsNewer) {
        if (scrollByChapter[chId] !== pct) {
          scrollByChapter[chId] = pct;
        }
      }
    }

    const localPara = localProg.paraByChapter || {};
    const remotePara = remoteProg.paraByChapter || {};
    const paraByChapter: Record<string, number> = { ...localPara };
    for (const [chId, pIdx] of Object.entries(remotePara)) {
      if (typeof pIdx !== 'number' || pIdx < 0) continue;
      if (!(chId in paraByChapter) || remoteIsNewer) {
        if (paraByChapter[chId] !== pIdx) {
          paraByChapter[chId] = pIdx;
        }
      }
    }

    const bookmarkMap = new Map<string, NovelReadingProgress['bookmarks'][number]>();
    for (const bm of Array.isArray(localProg.bookmarks) ? localProg.bookmarks : []) {
      bookmarkMap.set(bm.id, bm);
    }
    for (const bm of Array.isArray(remoteProg.bookmarks) ? remoteProg.bookmarks : []) {
      const existing = bookmarkMap.get(bm.id);
      const bmTs = bm.updatedAt || bm.createdAt || 0;
      const exTs = existing ? existing.updatedAt || existing.createdAt || 0 : -1;
      if (!existing || bmTs > exTs) {
        bookmarkMap.set(bm.id, bm);
      }
    }
    const bookmarks = Array.from(bookmarkMap.values());

    const nextLastChapterId = remoteIsNewer
      ? remoteProg.lastChapterId || localProg.lastChapterId
      : localProg.lastChapterId || remoteProg.lastChapterId;
    const nextUpdatedAt = Math.max(localTs, remoteTs);

    const sameAsLocal =
      nextLastChapterId === localProg.lastChapterId &&
      nextUpdatedAt === localTs &&
      readChapterIds.length === localReadsCount &&
      bookmarks.length === (localProg.bookmarks?.length || 0) &&
      JSON.stringify(scrollByChapter) === JSON.stringify(localScroll) &&
      JSON.stringify(paraByChapter) === JSON.stringify(localPara);

    if (!sameAsLocal) {
      changed = true;
      merged[novelId] = {
        novelId,
        lastChapterId: nextLastChapterId,
        scrollByChapter,
        paraByChapter,
        readChapterIds,
        bookmarks,
        updatedAt: nextUpdatedAt,
      };
    }

    const remoteBookmarksCount = Array.isArray(remoteProg.bookmarks)
      ? remoteProg.bookmarks.length
      : 0;
    const needsPushBack =
      nextLastChapterId !== remoteProg.lastChapterId ||
      nextUpdatedAt > remoteTs ||
      readChapterIds.length > remoteReadsCount ||
      bookmarks.length > remoteBookmarksCount ||
      JSON.stringify(scrollByChapter) !== JSON.stringify(remoteScroll) ||
      JSON.stringify(paraByChapter) !== JSON.stringify(remotePara);

    if (needsPushBack) {
      localNewerIds.push(novelId);
    }
  }

  return { merged, changed, localNewerIds };
}

export async function fetchReadingProgressFromCloud(
  userId?: string
): Promise<Record<string, NovelReadingProgress>> {
  // Strictly require an authenticated user ID so anonymous readers never share DEFAULT_WORKSPACE_USER_ID
  if (!isSupabaseConfigured || !supabase || !userId) return {};
  const { data, error } = await supabase
    .from('reading_progress')
    .select('novel_id, progress, updated_at')
    .eq('user_id', userId);

  if (error || !Array.isArray(data)) return {};
  const result: Record<string, NovelReadingProgress> = {};
  for (const row of data as Array<{
    novel_id: string;
    progress: NovelReadingProgress | null;
    updated_at?: number | string | null;
  }>) {
    if (!row.novel_id || !row.progress || typeof row.progress !== 'object') continue;
    const rowTs = Number(row.updated_at) || Number(row.progress.updatedAt) || 0;
    result[row.novel_id] = {
      ...row.progress,
      novelId: row.novel_id,
      scrollByChapter: row.progress.scrollByChapter || {},
      paraByChapter: row.progress.paraByChapter || {},
      readChapterIds: Array.isArray(row.progress.readChapterIds) ? row.progress.readChapterIds : [],
      bookmarks: Array.isArray(row.progress.bookmarks) ? row.progress.bookmarks : [],
      updatedAt: rowTs,
    };
  }
  return result;
}

export async function upsertReadingProgressToCloud(
  userId: string | undefined,
  novelId: string,
  progress: NovelReadingProgress
): Promise<void> {
  // Strictly require an authenticated user ID so anonymous readers never overwrite DEFAULT_WORKSPACE_USER_ID
  if (!isSupabaseConfigured || !supabase || !userId || !novelId) return;
  const now = Number(progress.updatedAt) || Date.now();
  const { error } = await supabase.from('reading_progress').upsert(
    {
      user_id: userId,
      novel_id: novelId,
      progress: {
        ...progress,
        novelId,
        updatedAt: now,
      },
      updated_at: now,
    },
    { onConflict: 'user_id,novel_id' }
  );
  if (error) {
    throw new Error(`Lỗi đồng bộ tiến độ đọc: ${error.message}`);
  }
}

export interface DeltaChapterUploadItem {
  chapterId: string;
  number: number;
  title: string;
  translatedText?: string;
  rawText?: string;
  rawChapterId?: number;
  sourceUrl?: string;
  fields: 'translated' | 'raw' | 'both';
  updatedAt: number;
  baseUpdatedAt?: number;
}

export interface EnsureNovelMeta {
  id: string;
  title: string;
  chineseTitle?: string;
  author?: string;
  realmTag?: string;
  synopsis?: string;
  novelSlug?: string;
  sourceUrl?: string;
  isPublished?: boolean;
  updatedAt?: number;
}

export interface EnsureNovelResult {
  targetNovelId: string;
  created: boolean;
  syncedAt: number;
}

/**
 * Lightweight, non-destructive initializer that guarantees a parent row exists in `public.novels`
 * before delta chapter syncs run (never overwrites existing novel metadata or deletes chapters).
 */
export async function ensureNovelOnCloud(
  userId: string,
  novel: EnsureNovelMeta
): Promise<EnsureNovelResult> {
  const now = Date.now();
  const cleanSlug = novel.novelSlug?.trim() || null;

  try {
    const caps = await getServerSyncCapabilities();
    if (caps.serverSyncAvailable) {
      const serverRes = await postAdminNovelSync<{
        targetNovelId: string;
        created?: boolean;
        syncedAt?: number;
      }>({
        action: 'ensure_novel',
        ownerUserId: userId,
        novel: {
          id: novel.id,
          title: novel.title,
          chineseTitle: novel.chineseTitle || '',
          author: novel.author || '',
          realmTag: novel.realmTag || 'Tiên Hiệp',
          synopsis: novel.synopsis || '',
          novelSlug: cleanSlug,
          sourceUrl: novel.sourceUrl || null,
          isPublished: novel.isPublished ?? true,
          updatedAt: novel.updatedAt || now,
        },
      });
      return {
        targetNovelId: serverRes.targetNovelId || novel.id,
        created: Boolean(serverRes.created),
        syncedAt: serverRes.syncedAt || now,
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isAuthOrConfig =
      msg.includes('401') || msg.includes('501') || msg.includes('SERVER_SYNC_UNAVAILABLE');
    if (!isAuthOrConfig && !isSupabaseConfigured) {
      throw err;
    }
  }

  if (!supabase) {
    throw new Error('Chưa cấu hình kết nối Supabase.');
  }

  const { data: byId, error: byIdErr } = await supabase
    .from('novels')
    .select('id')
    .eq('user_id', userId)
    .eq('id', novel.id)
    .maybeSingle();
  if (byIdErr) {
    throw new Error(`Lỗi kiểm tra truyện trên Supabase: ${byIdErr.message}`);
  }
  if (byId?.id) {
    return { targetNovelId: String(byId.id), created: false, syncedAt: now };
  }

  if (cleanSlug) {
    const { data: bySlug } = await supabase
      .from('novels')
      .select('id')
      .eq('user_id', userId)
      .eq('novel_slug', cleanSlug)
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (bySlug?.id) {
      return { targetNovelId: String(bySlug.id), created: false, syncedAt: now };
    }
  }

  const { error: insErr } = await supabase.from('novels').upsert(
    {
      id: novel.id,
      user_id: userId,
      title: novel.title,
      chinese_title: novel.chineseTitle || '',
      author: novel.author || '',
      realm_tag: novel.realmTag || 'Tiên Hiệp',
      synopsis: novel.synopsis || '',
      novel_slug: cleanSlug,
      source_url: novel.sourceUrl || null,
      source_table: cleanSlug ? 'chapter_raw' : 'manual',
      is_published: novel.isPublished ?? true,
      updated_at: novel.updatedAt || now,
    },
    { onConflict: 'user_id,id', ignoreDuplicates: true }
  );
  if (insErr) {
    throw new Error(`Lỗi khởi tạo truyện trên Supabase: ${insErr.message}`);
  }
  return { targetNovelId: novel.id, created: true, syncedAt: now };
}

export interface ConflictChapterDetail {
  cloudUpdatedAt: number;
  cloudLen: number;
  localLen: number;
  cloudTitle: string;
}

export interface DeltaChapterUploadResult {
  syncedChapterIds: string[];
  conflictChapterIds: string[];
  conflictDetails?: Record<string, ConflictChapterDetail>;
  novelCreated?: boolean;
  resolvedNovelId?: string;
}

/**
 * Delta-only sync: sends ONLY changed chapters (and only changed fields like `translated_text`)
 * instead of re-uploading the entire novel. Automatically ensures parent `public.novels` exists.
 */
export async function syncChapterDeltasToCloud(
  userId: string,
  novel: EnsureNovelMeta,
  deltas: DeltaChapterUploadItem[],
  options?: { forceOverwrite?: boolean }
): Promise<DeltaChapterUploadResult> {
  if (deltas.length === 0) {
    return { syncedChapterIds: [], conflictChapterIds: [] };
  }
  const forceOverwrite = Boolean(options?.forceOverwrite);

  // Prefer server delta endpoint when available (atomic Postgres transaction + revision bump)
  try {
    const caps = await getServerSyncCapabilities();
    if (caps.serverSyncAvailable) {
      const serverRes = await postAdminNovelSync<{
        upserted: number;
        syncedChapterIds?: string[];
        conflictChapterIds?: string[];
        conflictDetails?: Record<string, ConflictChapterDetail>;
        novelCreated?: boolean;
        resolvedNovelId?: string;
      }>({
        action: 'upsert_chapters',
        novelId: novel.id,
        ownerUserId: userId,
        novelSlug: novel.novelSlug || null,
        novel: {
          id: novel.id,
          title: novel.title,
          chineseTitle: novel.chineseTitle || '',
          author: novel.author || '',
          realmTag: novel.realmTag || 'Tiên Hiệp',
          synopsis: novel.synopsis || '',
          novelSlug: novel.novelSlug || null,
          sourceUrl: novel.sourceUrl || null,
          isPublished: novel.isPublished ?? true,
          updatedAt: novel.updatedAt,
        },
        deltaMode: true,
        forceOverwrite,
        allowEmptyOverwrite: false,
        chapters: deltas.map((d) => ({
          id: d.chapterId,
          number: d.number,
          title: d.title,
          ...(d.fields !== 'raw' ? { translatedText: d.translatedText ?? '' } : {}),
          ...(d.fields !== 'translated' || (d.rawText && d.rawText.trim().length > 0)
            ? { rawText: d.rawText ?? '' }
            : {}),
          rawChapterId: typeof d.rawChapterId === 'number' ? d.rawChapterId : null,
          sourceUrl: d.sourceUrl || null,
          updatedAt: d.updatedAt,
          baseUpdatedAt: forceOverwrite ? undefined : d.baseUpdatedAt,
          fields: d.fields,
        })),
      });
      return {
        syncedChapterIds: serverRes.syncedChapterIds ?? deltas.map((d) => d.chapterId),
        conflictChapterIds: serverRes.conflictChapterIds ?? [],
        ...(serverRes.conflictDetails ? { conflictDetails: serverRes.conflictDetails } : {}),
        ...(serverRes.novelCreated ? { novelCreated: true } : {}),
        ...(serverRes.resolvedNovelId ? { resolvedNovelId: serverRes.resolvedNovelId } : {}),
      };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isAuthOrConfig =
      msg.includes('401') || msg.includes('501') || msg.includes('SERVER_SYNC_UNAVAILABLE');
    if (!isAuthOrConfig && !isSupabaseConfigured) {
      throw err;
    }
  }

  if (!supabase) {
    throw new Error('Chưa cấu hình kết nối Supabase.');
  }

  // Ensure parent `public.novels` exists before writing delta chapters (prevents FK violation).
  const ensured = await ensureNovelOnCloud(userId, novel);
  const targetNovelId = ensured.targetNovelId || novel.id;

  const syncedChapterIds: string[] = [];
  const conflictChapterIds: string[] = [];
  const conflictDetails: Record<string, ConflictChapterDetail> = {};
  const normalizeForCompare = (v?: string | null) => (v || '').replace(/\r\n/g, '\n').trim();
  const now = Date.now();

  for (const d of deltas) {
    if (d.fields === 'translated') {
      const incoming = d.translatedText ?? '';
      if (!incoming.trim()) {
        syncedChapterIds.push(d.chapterId);
        continue;
      }

      const { data: existingRow, error: checkErr } = await supabase
        .from('chapters')
        .select('id, updated_at, title, translated_text')
        .eq('user_id', userId)
        .eq('novel_id', targetNovelId)
        .eq('id', d.chapterId)
        .maybeSingle();
      if (checkErr) {
        throw new Error(`Lỗi kiểm tra chương trên Supabase: ${checkErr.message}`);
      }

      if (existingRow) {
        const cloudTs = Number(existingRow.updated_at) || 0;
        if (
          !forceOverwrite &&
          typeof d.baseUpdatedAt === 'number' &&
          d.baseUpdatedAt > 0 &&
          cloudTs > d.baseUpdatedAt + 1000
        ) {
          const row = existingRow as { title?: string | null; translated_text?: string | null };
          const cloudTrans = normalizeForCompare(row.translated_text);
          const localTrans = normalizeForCompare(incoming);
          const cloudTitle = (row.title || '').trim();
          const localTitle = (d.title || '').trim();
          if (cloudTrans === localTrans && (!localTitle || localTitle === cloudTitle)) {
            syncedChapterIds.push(d.chapterId);
            continue;
          }
          conflictChapterIds.push(d.chapterId);
          conflictDetails[d.chapterId] = {
            cloudUpdatedAt: cloudTs,
            cloudLen: (row.translated_text || '').length,
            localLen: incoming.length,
            cloudTitle,
          };
          continue;
        }
        const { error: updErr } = await supabase
          .from('chapters')
          .update({
            ...(d.title ? { title: d.title } : {}),
            translated_text: incoming,
            updated_at: forceOverwrite ? Math.max(d.updatedAt || now, now) : d.updatedAt || now,
          })
          .eq('user_id', userId)
          .eq('novel_id', targetNovelId)
          .eq('id', d.chapterId);
        if (updErr) {
          throw new Error(`Lỗi lưu bản dịch chương "${d.title}": ${updErr.message}`);
        }
        syncedChapterIds.push(d.chapterId);
        continue;
      }
    } else if (d.fields === 'raw') {
      const incomingRaw = d.rawText ?? '';
      const { data: existingRow, error: checkErr } = await supabase
        .from('chapters')
        .select('id, updated_at')
        .eq('user_id', userId)
        .eq('novel_id', targetNovelId)
        .eq('id', d.chapterId)
        .maybeSingle();
      if (checkErr) {
        throw new Error(`Lỗi kiểm tra chương trên Supabase: ${checkErr.message}`);
      }
      if (existingRow) {
        const { error: updErr } = await supabase
          .from('chapters')
          .update({
            ...(d.title ? { title: d.title } : {}),
            raw_text: incomingRaw,
            updated_at: d.updatedAt || now,
          })
          .eq('user_id', userId)
          .eq('novel_id', targetNovelId)
          .eq('id', d.chapterId);
        if (updErr) {
          throw new Error(`Lỗi lưu bản raw chương "${d.title}": ${updErr.message}`);
        }
        syncedChapterIds.push(d.chapterId);
        continue;
      }
    }

    const { error: upErr } = await supabase.from('chapters').upsert(
      {
        id: d.chapterId,
        novel_id: targetNovelId,
        user_id: userId,
        number: d.number,
        title: d.title,
        raw_text: d.rawText ?? '',
        translated_text: d.translatedText ?? '',
        novel_slug: novel.novelSlug || null,
        chapter_index: d.number,
        raw_chapter_id: typeof d.rawChapterId === 'number' ? d.rawChapterId : null,
        source_url: d.sourceUrl || null,
        updated_at: d.updatedAt || now,
      },
      { onConflict: 'user_id,novel_id,id' }
    );
    if (upErr) {
      throw new Error(`Lỗi lưu chương "${d.title}" lên Supabase: ${upErr.message}`);
    }
    syncedChapterIds.push(d.chapterId);
  }

  return {
    syncedChapterIds,
    conflictChapterIds,
    ...(Object.keys(conflictDetails).length > 0 ? { conflictDetails } : {}),
    ...(ensured.created ? { novelCreated: true } : {}),
    ...(targetNovelId !== novel.id ? { resolvedNovelId: targetNovelId } : {}),
  };
}

export type TranslationJobStatus = 'pending' | 'locked' | 'done' | 'failed' | 'cancelled';

export interface TranslationJobQueueSummary {
  schemaMissing: boolean;
  counts: Record<TranslationJobStatus, number>;
  jobs: Array<{
    id: string;
    novelId: string;
    chapterId: string;
    novelSlug: string | null;
    chapterIndex: number;
    status: TranslationJobStatus;
    attempts: number;
    maxAttempts: number;
    lastError: string | null;
    updatedAt: number;
  }>;
}

async function postJobQueue<T>(body: Record<string, unknown>): Promise<T> {
  const res = await fetch('/api/jobs/queue', {
    method: 'POST',
    headers: buildAdminJsonHeaders(),
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    payload = {};
  }
  if (!res.ok) {
    throw new Error(
      typeof payload.error === 'string' && payload.error.trim()
        ? payload.error
        : `Lỗi hàng đợi dịch nền (HTTP ${res.status}).`
    );
  }
  return payload as T;
}

export async function fetchTranslationJobQueue(
  novelId?: string
): Promise<TranslationJobQueueSummary> {
  return postJobQueue<TranslationJobQueueSummary>({
    action: 'list',
    ...(novelId ? { novelId } : {}),
    limit: 40,
  });
}

export async function enqueueTranslationJobs(
  novelId: string,
  novelSlug: string | undefined,
  chapters: Array<{ chapterId: string; chapterIndex: number }>
): Promise<{ enqueued: number; requested: number }> {
  return postJobQueue<{ enqueued: number; requested: number }>({
    action: 'enqueue',
    novelId,
    novelSlug: novelSlug || null,
    chapters,
  });
}

export async function retryFailedTranslationJobs(
  novelId?: string
): Promise<{ retried: number }> {
  return postJobQueue<{ retried: number }>({
    action: 'retry',
    ...(novelId ? { novelId } : {}),
  });
}

export async function updateNovelTitleUnified(
  userId: string | undefined,
  novelId: string,
  title: string,
  chineseTitle?: string
): Promise<boolean> {
  const cleanTitle = title.trim();
  if (!novelId || !cleanTitle) return false;
  try {
    const caps = await getServerSyncCapabilities();
    if (caps.serverSyncAvailable) {
      await postAdminNovelSync<{ updated: boolean }>({
        action: 'update_novel_meta',
        novelId,
        novel: {
          id: novelId,
          title: cleanTitle,
          ...(chineseTitle !== undefined ? { chineseTitle } : {}),
        },
      });
      return true;
    }
  } catch {
    // Fallback to direct Supabase client update when signed in
  }
  if (!supabase || !userId) return false;
  const patch: { title: string; chinese_title?: string; updated_at: number } = {
    title: cleanTitle,
    updated_at: Date.now(),
  };
  if (chineseTitle !== undefined) {
    patch.chinese_title = chineseTitle;
  }
  const { error } = await supabase
    .from('novels')
    .update(patch)
    .eq('user_id', userId)
    .eq('id', novelId);
  return !error;
}

export async function syncNovelMediaUnified(
  userId: string | undefined,
  payload: {
    novelId: string;
    novelTitle: string;
    coverImage?: string;
    coverWidth?: number;
    coverHeight?: number;
    media: NovelMediaItem[];
  }
): Promise<boolean> {
  if (!payload.novelId) return false;
  const resolvedUserId = userId || DEFAULT_WORKSPACE_USER_ID;

  try {
    const caps = await getServerSyncCapabilities();
    if (caps.serverSyncAvailable) {
      const dummyNovel: Novel = {
        id: payload.novelId,
        title: payload.novelTitle,
        chineseTitle: '',
        author: '',
        realmTag: '',
        synopsis: '',
        updatedAt: Date.now(),
        chapters: [],
        coverImage: payload.coverImage,
        coverWidth: payload.coverWidth,
        coverHeight: payload.coverHeight,
        media: payload.media,
      };

      const uploaded = await materializeNovelImages(
        dummyNovel,
        payload.novelId,
        async (dataUrl, tag) => {
          const res = await postAdminNovelSync<{ publicUrl: string }>({
            action: 'upload_image',
            novelId: payload.novelId,
            ownerUserId: resolvedUserId,
            fileName: tag,
            dataUrl,
          });
          return res.publicUrl;
        }
      );

      await postAdminNovelSync<{ updated: boolean }>({
        action: 'update_novel_meta',
        novelId: payload.novelId,
        ownerUserId: resolvedUserId,
        novel: {
          id: payload.novelId,
          coverImage: uploaded.coverImage ?? null,
          coverWidth: typeof uploaded.coverWidth === 'number' ? uploaded.coverWidth : null,
          coverHeight: typeof uploaded.coverHeight === 'number' ? uploaded.coverHeight : null,
          media: uploaded.media || [],
        },
      });
      return true;
    }
  } catch {
    // Fallback to direct Supabase client update when signed in
  }

  if (!supabase || !userId) return false;
  const dummyNovel: Novel = {
    id: payload.novelId,
    title: payload.novelTitle,
    chineseTitle: '',
    author: '',
    realmTag: '',
    synopsis: '',
    updatedAt: Date.now(),
    chapters: [],
    coverImage: payload.coverImage,
    coverWidth: payload.coverWidth,
    coverHeight: payload.coverHeight,
    media: payload.media,
  };

  const uploaded = await materializeNovelImages(
    dummyNovel,
    payload.novelId,
    async (dataUrl, tag) => uploadNovelImageToStorage(userId, payload.novelId, dataUrl, tag)
  );

  const now = Date.now();
  const { error: novelErr } = await supabase
    .from('novels')
    .update({
      cover_image: uploaded.coverImage || null,
      cover_width: typeof uploaded.coverWidth === 'number' ? uploaded.coverWidth : null,
      cover_height: typeof uploaded.coverHeight === 'number' ? uploaded.coverHeight : null,
      updated_at: now,
    })
    .eq('user_id', userId)
    .eq('id', payload.novelId);
  if (novelErr) return false;

  const { error: delErr } = await supabase
    .from('novel_media')
    .delete()
    .eq('user_id', userId)
    .eq('novel_id', payload.novelId);
  if (delErr && !isMissingSchemaError(delErr)) return false;

  const validMedia = (uploaded.media || []).filter((m) => m?.id && m?.url);
  if (validMedia.length > 0 && !delErr) {
    const mediaRows = validMedia.map((m, idx) => ({
      id: m.id,
      novel_id: payload.novelId,
      user_id: userId,
      image_url: m.url,
      width: typeof m.width === 'number' ? m.width : null,
      height: typeof m.height === 'number' ? m.height : null,
      caption: m.caption || '',
      is_cover: Boolean(m.isCover),
      sort_order: idx,
      created_at: m.createdAt || now,
    }));
    const { error: insErr } = await supabase
      .from('novel_media')
      .upsert(mediaRows, { onConflict: 'user_id,novel_id,id' });
    if (insErr && !isMissingSchemaError(insErr)) return false;
  }
  return true;
}

export async function deleteChaptersUnified(
  userId: string | undefined,
  novelId: string,
  chapterIds: string[]
): Promise<boolean> {
  const uniqueIds = Array.from(new Set(chapterIds.map((id) => id.trim()).filter(Boolean)));
  if (!novelId || uniqueIds.length === 0) return false;
  try {
    const caps = await getServerSyncCapabilities();
    if (caps.serverSyncAvailable) {
      await postAdminNovelSync<{ deleted: boolean; count: number }>({
        action: 'delete_chapters',
        novelId,
        chapterIds: uniqueIds,
      });
      return true;
    }
  } catch {
    // Fallback to direct Supabase client delete when signed in
  }
  if (!supabase || !userId) return false;
  for (const batch of chunkArray(uniqueIds, 150)) {
    const { error } = await supabase
      .from('chapters')
      .delete()
      .eq('user_id', userId)
      .eq('novel_id', novelId)
      .in('id', batch);
    if (error) return false;
  }
  return true;
}

export async function clearChaptersFieldUnified(
  userId: string | undefined,
  novelId: string,
  chapterIds: string[],
  field: 'raw' | 'translated'
): Promise<boolean> {
  const uniqueIds = Array.from(new Set(chapterIds.map((id) => id.trim()).filter(Boolean)));
  if (!novelId || uniqueIds.length === 0) return false;
  try {
    const caps = await getServerSyncCapabilities();
    if (caps.serverSyncAvailable) {
      await postAdminNovelSync<{ updated: boolean; count: number }>({
        action: 'clear_chapters_field',
        novelId,
        chapterIds: uniqueIds,
        field,
      });
      return true;
    }
  } catch {
    // Fallback to direct Supabase client update when signed in
  }
  if (!supabase || !userId) return false;
  const patch =
    field === 'raw'
      ? { raw_text: '', updated_at: Date.now() }
      : { translated_text: '', updated_at: Date.now() };
  for (const batch of chunkArray(uniqueIds, 150)) {
    const { error } = await supabase
      .from('chapters')
      .update(patch)
      .eq('user_id', userId)
      .eq('novel_id', novelId)
      .in('id', batch);
    if (error) return false;
  }
  return true;
}

export async function updateChapterTitlesUnified(
  userId: string | undefined,
  novelId: string,
  chapterTitles: Array<{ id: string; title: string }>
): Promise<boolean> {
  const cleaned = chapterTitles
    .map((item) => ({
      id: item.id.trim(),
      title: item.title.trim(),
    }))
    .filter((item) => item.id && item.title);
  if (!novelId || cleaned.length === 0) return false;
  try {
    const caps = await getServerSyncCapabilities();
    if (caps.serverSyncAvailable) {
      await postAdminNovelSync<{ updated: boolean; count: number }>({
        action: 'update_chapter_titles',
        novelId,
        chapterTitles: cleaned,
      });
      return true;
    }
  } catch {
    // Fallback to direct Supabase client update when signed in
  }
  if (!supabase || !userId) return false;
  const now = Date.now();
  for (const batch of chunkArray(cleaned, 20)) {
    const results = await Promise.all(
      batch.map((item) =>
        supabase!
          .from('chapters')
          .update({ title: item.title, updated_at: now })
          .eq('user_id', userId)
          .eq('novel_id', novelId)
          .eq('id', item.id)
      )
    );
    if (results.some((r) => r.error)) return false;
  }
  return true;
}

export async function inspectNovelDiffUnified(
  userId: string | undefined,
  novel: Novel
): Promise<CloudNovelDiffManifest> {
  const effectiveUserId = userId || DEFAULT_WORKSPACE_USER_ID;
  try {
    const caps = await getServerSyncCapabilities();
    if (caps.serverSyncAvailable) {
      return await postAdminNovelSync<CloudNovelDiffManifest>({
        action: 'inspect_diff',
        novel: {
          id: novel.id,
          title: novel.title,
          novelSlug: novel.novelSlug ?? null,
        },
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isAuthOrConfig =
      msg.includes('401') || msg.includes('501') || msg.includes('SERVER_SYNC_UNAVAILABLE');
    if (!isAuthOrConfig && !isSupabaseConfigured) throw err;
  }

  const client = getClientOrThrow();
  const { data: novelsData, error: nErr } = await client
    .from('novels')
    .select(
      'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, novel_slug, source_url, is_published, updated_at'
    )
    .eq('user_id', effectiveUserId)
    .order('updated_at', { ascending: false });
  if (nErr) throw new Error(`Không kiểm tra được truyện trên Supabase: ${nErr.message}`);

  const rows = (novelsData || []) as Array<{
    id: string;
    user_id: string;
    title: string;
    chinese_title?: string | null;
    author?: string | null;
    realm_tag?: string | null;
    synopsis?: string | null;
    cover_image?: string | null;
    novel_slug?: string | null;
    source_url?: string | null;
    is_published?: boolean | null;
    updated_at?: number | string | null;
  }>;

  const normSlug = (novel.novelSlug || '').trim().toLowerCase();
  const normTitle = novel.title.trim().toLowerCase();
  let matched = rows.find((r) => r.id === novel.id);
  let matchedBy: CloudNovelDiffManifest['matchedBy'] = matched ? 'id' : undefined;
  if (!matched && normSlug) {
    matched = rows.find((r) => (r.novel_slug || '').trim().toLowerCase() === normSlug);
    if (matched) matchedBy = 'slug';
  }
  if (!matched && normTitle) {
    matched = rows.find((r) => r.title.trim().toLowerCase() === normTitle);
    if (matched) matchedBy = 'title';
  }
  if (!matched) {
    return { exists: false, chapters: [] };
  }

  const chapters: CloudChapterMetaManifest[] = [];
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await client
      .from('chapters')
      .select('id, number, title, updated_at')
      .eq('user_id', matched.user_id)
      .eq('novel_id', matched.id)
      .order('number', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Không đọc được mục lục chương trên Supabase: ${error.message}`);
    const batch = (data || []) as Array<{
      id: string;
      number: number;
      title: string;
      updated_at?: number | string | null;
    }>;
    for (const c of batch) {
      chapters.push({
        id: c.id,
        number: Number(c.number) || 0,
        title: c.title || '',
        updatedAt: Number(c.updated_at) || 0,
        rawLen: null,
        translatedLen: null,
      });
    }
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  return {
    exists: true,
    matchedBy,
    novel: {
      id: matched.id,
      userId: matched.user_id,
      title: matched.title,
      chineseTitle: matched.chinese_title || '',
      author: matched.author || '',
      realmTag: matched.realm_tag || 'Tiên Hiệp',
      synopsis: matched.synopsis || '',
      coverImage: matched.cover_image || null,
      novelSlug: matched.novel_slug || null,
      sourceUrl: matched.source_url || null,
      isPublished: matched.is_published ?? true,
      updatedAt: Number(matched.updated_at) || 0,
    },
    chapters,
  };
}

export async function inspectWorkspaceDiffUnified(
  userId: string | undefined,
  includeGlossary = true
): Promise<CloudWorkspaceDiffManifest> {
  const effectiveUserId = userId || DEFAULT_WORKSPACE_USER_ID;
  try {
    const caps = await getServerSyncCapabilities();
    if (caps.serverSyncAvailable) {
      return await postAdminNovelSync<CloudWorkspaceDiffManifest>({
        action: 'inspect_diff',
        includeGlossary,
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    const isAuthOrConfig =
      msg.includes('401') || msg.includes('501') || msg.includes('SERVER_SYNC_UNAVAILABLE');
    if (!isAuthOrConfig && !isSupabaseConfigured) throw err;
  }

  const client = getClientOrThrow();
  const { data: novelsData, error: nErr } = await client
    .from('novels')
    .select(
      'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, novel_slug, source_url, is_published, updated_at'
    )
    .eq('user_id', effectiveUserId)
    .order('updated_at', { ascending: false });
  if (nErr) throw new Error(`Không tải được danh sách truyện trên Supabase: ${nErr.message}`);

  const novels: CloudNovelMetaManifest[] = (
    (novelsData || []) as Array<{
      id: string;
      user_id: string;
      title: string;
      chinese_title?: string | null;
      author?: string | null;
      realm_tag?: string | null;
      synopsis?: string | null;
      cover_image?: string | null;
      novel_slug?: string | null;
      source_url?: string | null;
      is_published?: boolean | null;
      updated_at?: number | string | null;
    }>
  ).map((r) => ({
    id: r.id,
    userId: r.user_id,
    title: r.title,
    chineseTitle: r.chinese_title || '',
    author: r.author || '',
    realmTag: r.realm_tag || 'Tiên Hiệp',
    synopsis: r.synopsis || '',
    coverImage: r.cover_image || null,
    novelSlug: r.novel_slug || null,
    sourceUrl: r.source_url || null,
    isPublished: r.is_published ?? true,
    updatedAt: Number(r.updated_at) || 0,
  }));

  const chaptersByNovelKey: Record<string, CloudChapterMetaManifest[]> = {};
  let from = 0;
  const pageSize = 1000;
  while (true) {
    const { data, error } = await client
      .from('chapters')
      .select('novel_id, user_id, id, number, title, updated_at')
      .eq('user_id', effectiveUserId)
      .order('novel_id', { ascending: true })
      .order('number', { ascending: true })
      .order('id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(`Không tải được mục lục chương: ${error.message}`);
    const batch = (data || []) as Array<{
      novel_id: string;
      user_id: string;
      id: string;
      number: number;
      title: string;
      updated_at?: number | string | null;
    }>;
    for (const c of batch) {
      const key = `${c.user_id}::${c.novel_id}`;
      if (!chaptersByNovelKey[key]) chaptersByNovelKey[key] = [];
      chaptersByNovelKey[key].push({
        id: c.id,
        number: Number(c.number) || 0,
        title: c.title || '',
        updatedAt: Number(c.updated_at) || 0,
        rawLen: null,
        translatedLen: null,
      });
    }
    if (batch.length < pageSize) break;
    from += pageSize;
  }

  let glossary: CloudGlossaryMetaManifest[] = [];
  if (includeGlossary) {
    const { data: gData } = await client
      .from('glossary_entries')
      .select('id, novel_id, hanzi, vietnamese, category, updated_at')
      .eq('user_id', effectiveUserId);
    glossary = (
      (gData || []) as Array<{
        id: string;
        novel_id?: string | null;
        hanzi: string;
        vietnamese: string;
        category?: string | null;
        updated_at?: number | string | null;
      }>
    ).map((g) => ({
      id: g.id,
      novelId: g.novel_id || null,
      hanzi: g.hanzi,
      vietnamese: g.vietnamese,
      category: g.category || 'Khác',
      updatedAt: Number(g.updated_at) || 0,
    }));
  }

  return {
    novels,
    chaptersByNovelKey,
    glossary,
    supportsContentLength: false,
  };
}

export interface DiffSyncProgress {
  stage: 'meta' | 'images' | 'chapters' | 'delete' | 'glossary';
  done: number;
  total: number;
}

export interface DiffSyncApplyResult {
  targetNovelId: string;
  metaUpdated: boolean;
  chaptersAdded: number;
  chaptersUpdated: number;
  chaptersDeleted: number;
  conflictsResolved: number;
  syncedAt: number;
  syncedChapterIds: string[];
  updatedCoverImage?: string | null;
}

export async function applyNovelDiffPlanUnified(
  userId: string | undefined,
  novel: Novel,
  plan: NovelDiffPlan,
  options: {
    syncMeta?: boolean;
    syncAdded?: boolean;
    syncModified?: boolean;
    syncDeleted?: boolean;
    resolvedConflictIds?: string[];
    onProgress?: (progress: DiffSyncProgress) => void;
  } = {}
): Promise<DiffSyncApplyResult> {
  const effectiveUserId = plan.cloudOwnerUserId || userId || DEFAULT_WORKSPACE_USER_ID;
  const targetNovelId = plan.cloudNovelId || novel.id;
  const now = Date.now();
  const caps = await getServerSyncCapabilities();

  const shouldSyncMeta = Boolean(options.syncMeta ?? true) && plan.metaChanged;
  const addedItems = options.syncAdded ?? true ? plan.added : [];
  const modifiedItems = options.syncModified ?? true ? plan.modified : [];
  const deletedItems = options.syncDeleted ? plan.deleted : [];
  const conflictIdSet = new Set(options.resolvedConflictIds || []);
  const conflictItems = plan.conflicts.filter((c) => conflictIdSet.has(c.id));

  let metaUpdated = false;
  let updatedCoverImage: string | null | undefined;

  // 1. Ensure parent novel row exists on DB before touching child chapters
  if (!plan.existsOnCloud) {
    options.onProgress?.({ stage: 'meta', done: 0, total: 1 });
    await ensureNovelOnCloud(effectiveUserId, {
      id: targetNovelId,
      title: novel.title,
      chineseTitle: novel.chineseTitle,
      author: novel.author,
      realmTag: novel.realmTag,
      synopsis: novel.synopsis,
      novelSlug: novel.novelSlug,
      sourceUrl: novel.sourceUrl,
      isPublished: novel.isPublished,
      updatedAt: now,
    });
    metaUpdated = true;
  }

  // 2. Patch ONLY changed novel metadata (and upload cover ONLY if data: URL changed)
  if (shouldSyncMeta) {
    let coverToSave = novel.coverImage || null;
    if (plan.coverNeedsUpload && coverToSave && coverToSave.startsWith('data:')) {
      options.onProgress?.({ stage: 'images', done: 0, total: 1 });
      if (caps.serverSyncAvailable) {
        const upRes = await postAdminNovelSync<{ url: string }>({
          action: 'upload_image',
          novelId: targetNovelId,
          fileName: `cover-${now}`,
          dataUrl: coverToSave,
        });
        coverToSave = upRes.url || coverToSave;
      } else if (isSupabaseConfigured) {
        coverToSave = await uploadNovelImageToStorage(
          effectiveUserId,
          targetNovelId,
          coverToSave,
          `cover-${now}`
        );
      }
      updatedCoverImage = coverToSave;
      options.onProgress?.({ stage: 'images', done: 1, total: 1 });
    }

    if (plan.existsOnCloud || updatedCoverImage) {
      options.onProgress?.({ stage: 'meta', done: 0, total: 1 });
      const metaPatch = {
        id: targetNovelId,
        title: novel.title,
        chineseTitle: novel.chineseTitle || '',
        author: novel.author || '',
        realmTag: novel.realmTag || 'Tiên Hiệp',
        synopsis: novel.synopsis || '',
        novelSlug: novel.novelSlug || null,
        sourceUrl: novel.sourceUrl || null,
        isPublished: novel.isPublished ?? true,
        ...(plan.metaChangedFields.includes('ảnh bìa')
          ? {
              coverImage: coverToSave,
              coverWidth: typeof novel.coverWidth === 'number' ? novel.coverWidth : null,
              coverHeight: typeof novel.coverHeight === 'number' ? novel.coverHeight : null,
            }
          : {}),
      };
      if (caps.serverSyncAvailable) {
        await postAdminNovelSync({
          action: 'update_novel_meta',
          novelId: targetNovelId,
          ownerUserId: effectiveUserId,
          novel: metaPatch,
        });
      } else if (supabase) {
        const dbPatch: Record<string, unknown> = {
          title: metaPatch.title,
          chinese_title: metaPatch.chineseTitle,
          author: metaPatch.author,
          realm_tag: metaPatch.realmTag,
          synopsis: metaPatch.synopsis,
          novel_slug: metaPatch.novelSlug,
          source_url: metaPatch.sourceUrl,
          is_published: metaPatch.isPublished,
          updated_at: now,
        };
        if (plan.metaChangedFields.includes('ảnh bìa')) {
          dbPatch.cover_image = coverToSave;
          dbPatch.cover_width = metaPatch.coverWidth ?? null;
          dbPatch.cover_height = metaPatch.coverHeight ?? null;
        }
        const { error } = await supabase
          .from('novels')
          .update(dbPatch)
          .eq('user_id', effectiveUserId)
          .eq('id', targetNovelId);
        if (error) throw new Error(`Lỗi cập nhật thông tin truyện: ${error.message}`);
      }
      metaUpdated = true;
      options.onProgress?.({ stage: 'meta', done: 1, total: 1 });
    }
  }

  // 3. Separate title-only updates vs content delta uploads
  const titleOnlyItems = modifiedItems.filter((m) => m.fields === 'title');
  const contentItems = [
    ...addedItems,
    ...modifiedItems.filter((m) => m.fields !== 'title'),
    ...conflictItems,
  ];
  const totalUpsert = titleOnlyItems.length + contentItems.length;
  let doneUpsert = 0;

  if (titleOnlyItems.length > 0) {
    options.onProgress?.({ stage: 'chapters', done: doneUpsert, total: totalUpsert });
    await updateChapterTitlesUnified(
      effectiveUserId,
      targetNovelId,
      titleOnlyItems.map((m) => ({ id: m.id, title: m.title }))
    );
    doneUpsert += titleOnlyItems.length;
    options.onProgress?.({ stage: 'chapters', done: doneUpsert, total: totalUpsert });
  }

  if (contentItems.length > 0) {
    const CHUNK = 25;
    for (let i = 0; i < contentItems.length; i += CHUNK) {
      const slice = contentItems.slice(i, i + CHUNK);
      const deltas: DeltaChapterUploadItem[] = slice
        .filter((item) => Boolean(item.localChapter))
        .map((item) => {
          const ch = item.localChapter!;
          const fields: 'translated' | 'raw' | 'both' =
            item.fields === 'title' ? 'both' : item.fields;
          return {
            chapterId: ch.id,
            number: ch.number,
            title: ch.title,
            fields,
            ...(fields !== 'raw' ? { translatedText: ch.translatedText } : {}),
            ...(fields !== 'translated' ? { rawText: ch.rawText } : {}),
            rawChapterId: ch.rawChapterId,
            sourceUrl: ch.sourceUrl,
            updatedAt: ch.updatedAt || now,
            // Overwrite intentionally for user-confirmed local conflicts
            ...(item.kind === 'conflict' ? {} : { baseUpdatedAt: undefined }),
          };
        });
      if (deltas.length > 0) {
        await syncChapterDeltasToCloud(
          effectiveUserId,
          {
            id: targetNovelId,
            title: novel.title,
            chineseTitle: novel.chineseTitle,
            author: novel.author,
            realmTag: novel.realmTag,
            synopsis: novel.synopsis,
            novelSlug: novel.novelSlug,
            sourceUrl: novel.sourceUrl,
            isPublished: novel.isPublished,
            updatedAt: now,
          },
          deltas
        );
      }
      doneUpsert += slice.length;
      options.onProgress?.({ stage: 'chapters', done: doneUpsert, total: totalUpsert });
    }
  }

  // 4. Delete ONLY user-selected removed chapters
  let chaptersDeleted = 0;
  if (deletedItems.length > 0) {
    const delIds = deletedItems.map((d) => d.id);
    options.onProgress?.({ stage: 'delete', done: 0, total: delIds.length });
    const ok = await deleteChaptersUnified(effectiveUserId, targetNovelId, delIds);
    if (!ok) throw new Error('Không xóa được các chương đã chọn trên database.');
    chaptersDeleted = delIds.length;
    options.onProgress?.({ stage: 'delete', done: delIds.length, total: delIds.length });
  }

  const syncedChapterIds = [
    ...addedItems.map((c) => c.id),
    ...modifiedItems.map((c) => c.id),
    ...conflictItems.map((c) => c.id),
    ...deletedItems.map((c) => c.id),
  ];

  return {
    targetNovelId,
    metaUpdated,
    chaptersAdded: addedItems.length,
    chaptersUpdated: modifiedItems.length,
    chaptersDeleted,
    conflictsResolved: conflictItems.length,
    syncedAt: now,
    syncedChapterIds,
    ...(updatedCoverImage !== undefined ? { updatedCoverImage } : {}),
  };
}

export async function applyGlossaryDiffPlanUnified(
  userId: string | undefined,
  plan: GlossaryDiffPlan,
  options: { syncDeleted?: boolean } = {}
): Promise<{ added: number; modified: number; deleted: number }> {
  const toUpsert = [...plan.added, ...plan.modified];
  if (toUpsert.length > 0) {
    for (const batch of chunkArray(toUpsert, 150)) {
      await syncGlossaryEntriesUnified(userId, batch);
    }
  }
  let deletedCount = 0;
  if (options.syncDeleted && plan.deleted.length > 0) {
    for (const entry of plan.deleted) {
      await deleteGlossaryEntryUnified(userId, entry.id);
      deletedCount++;
    }
  }
  return {
    added: plan.added.length,
    modified: plan.modified.length,
    deleted: deletedCount,
  };
}

