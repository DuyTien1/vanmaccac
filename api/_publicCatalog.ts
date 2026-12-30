import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createHash } from 'crypto';
import { Pool } from 'pg';
import { verifyAdminToken } from './_adminAuth.ts';
import type { ApiRequestLike, ApiResponseLike } from './_aiHandlers.ts';

interface CatalogRequestLike extends ApiRequestLike {
  originalUrl?: string;
  url?: string;
  query?: Record<string, unknown>;
}

interface CatalogMediaItem {
  id: string;
  url: string;
  width?: number;
  height?: number;
  caption?: string;
  isCover?: boolean;
  createdAt: number;
}

interface CatalogNovelDto {
  id: string;
  title: string;
  chineseTitle: string;
  author: string;
  realmTag: string;
  synopsis: string;
  coverImage?: string;
  coverWidth?: number;
  coverHeight?: number;
  media?: CatalogMediaItem[];
  novelSlug?: string;
  sourceUrl?: string;
  isPublished: boolean;
  updatedAt: number;
  chapterCount: number;
  translatedCount: number;
  rawCount: number;
  latestChapterNumber: number;
}

interface CatalogTocChapterDto {
  id: string;
  number: number;
  title: string;
  rawChapterId?: number;
  sourceUrl?: string;
  updatedAt: number;
  hasRaw: boolean;
  hasTranslated: boolean;
}

interface CatalogChapterContentDto extends CatalogTocChapterDto {
  rawText: string;
  translatedText: string;
  rawLoaded: boolean;
  translatedLoaded: boolean;
}

let cachedPool: Pool | null = null;
let cachedPoolUrl = '';

function getPgPool(): Pool | null {
  const connStr = process.env.DATABASE_URL?.trim() || '';
  if (!connStr) return null;
  if (cachedPool && cachedPoolUrl === connStr) return cachedPool;
  if (cachedPool) {
    void cachedPool.end().catch(() => {});
  }
  cachedPoolUrl = connStr;
  const lower = connStr.toLowerCase();
  const useSsl = !(
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('sslmode=disable')
  );
  cachedPool = new Pool({
    connectionString: connStr,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: 4,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  return cachedPool;
}

function getServiceRoleClient(): SupabaseClient | null {
  const rawUrl = process.env.VITE_SUPABASE_URL?.trim() || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!rawUrl || !serviceKey) return null;
  try {
    const origin = new URL(rawUrl).origin;
    return createClient(origin, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch {
    return null;
  }
}

function readQueryParam(req: CatalogRequestLike, key: string): string {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string') return fromQuery.trim();
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') {
    return fromQuery[0].trim();
  }
  const rawUrl = (typeof req.originalUrl === 'string' && req.originalUrl) || req.url || '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl, 'https://localhost');
      return (parsed.searchParams.get(key) || '').trim();
    } catch {
      return '';
    }
  }
  return '';
}

function isSafeId(value: string, maxLen = 160): boolean {
  return value.length > 0 && value.length <= maxLen;
}

function sendJsonWithEtag(
  req: ApiRequestLike,
  res: ApiResponseLike,
  payload: unknown,
  cacheControl: string
): void {
  const json = JSON.stringify(payload);
  const hash = createHash('sha1').update(json).digest('base64url').slice(0, 18);
  const etag = `W/"${hash}"`;
  res.setHeader?.('Cache-Control', cacheControl);
  res.setHeader?.('ETag', etag);

  const rawIfNoneMatch = req.headers?.['if-none-match'];
  const ifNoneMatch = Array.isArray(rawIfNoneMatch) ? rawIfNoneMatch.join(',') : String(rawIfNoneMatch || '');
  if (ifNoneMatch && ifNoneMatch.split(',').some((tag) => tag.trim() === etag || tag.trim() === '*')) {
    res.status(304).json(undefined);
    return;
  }

  res.status(200).json(payload);
}

function isMissingColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { code?: unknown; message?: unknown };
  const code = String(e.code || '');
  const msg = String(e.message || '');
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    /column .* does not exist/i.test(msg)
  );
}

function mapMediaRows(rows: Array<Record<string, unknown>>): Map<string, CatalogMediaItem[]> {
  const map = new Map<string, CatalogMediaItem[]>();
  for (const m of rows) {
    const novelId = String(m.novel_id || '');
    const userId = String(m.user_id || '');
    if (!novelId) continue;
    const key = `${userId}::${novelId}`;
    const list = map.get(key) || [];
    list.push({
      id: String(m.id || ''),
      url: String(m.image_url || ''),
      ...(typeof m.width === 'number' ? { width: m.width } : {}),
      ...(typeof m.height === 'number' ? { height: m.height } : {}),
      ...(typeof m.caption === 'string' && m.caption ? { caption: m.caption } : {}),
      ...(typeof m.is_cover === 'boolean' ? { isCover: m.is_cover } : {}),
      createdAt: Number(m.created_at) || Date.now(),
    });
    map.set(key, list);
  }
  return map;
}

function mergeCatalogDuplicates(list: CatalogNovelDto[]): CatalogNovelDto[] {
  const byId = new Map<string, CatalogNovelDto>();
  for (const item of list) {
    const prev = byId.get(item.id);
    if (!prev) {
      byId.set(item.id, item);
      continue;
    }
    const primary =
      item.chapterCount > prev.chapterCount ||
      (item.chapterCount === prev.chapterCount && item.translatedCount > prev.translatedCount) ||
      (item.chapterCount === prev.chapterCount &&
        item.translatedCount === prev.translatedCount &&
        item.updatedAt > prev.updatedAt)
        ? item
        : prev;
    const secondary = primary === item ? prev : item;
    byId.set(item.id, {
      ...primary,
      title: primary.title || secondary.title,
      chineseTitle: primary.chineseTitle || secondary.chineseTitle,
      author: primary.author || secondary.author,
      synopsis: primary.synopsis || secondary.synopsis,
      ...(primary.coverImage || secondary.coverImage
        ? { coverImage: primary.coverImage || secondary.coverImage }
        : {}),
      ...(primary.media?.length ? { media: primary.media } : secondary.media?.length ? { media: secondary.media } : {}),
      chapterCount: Math.max(primary.chapterCount, secondary.chapterCount),
      translatedCount: Math.max(primary.translatedCount, secondary.translatedCount),
      rawCount: Math.max(primary.rawCount, secondary.rawCount),
      latestChapterNumber: Math.max(primary.latestChapterNumber, secondary.latestChapterNumber),
      updatedAt: Math.max(primary.updatedAt, secondary.updatedAt),
    });
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

async function handleCatalogPg(
  req: ApiRequestLike,
  pool: Pool,
  res: ApiResponseLike
): Promise<void> {
  let novelRows: Array<Record<string, unknown>> = [];
  try {
    const result = await pool.query(
      `select id, user_id, title, chinese_title, author, realm_tag, synopsis,
              cover_image, cover_width, cover_height, novel_slug, source_url,
              is_published, updated_at
         from public.novels
        where is_published = true
        order by updated_at desc`
    );
    novelRows = result.rows;
  } catch (err) {
    if (!isMissingColumnError(err)) throw err;
    const fallback = await pool.query(
      `select id, user_id, title, chinese_title, author, realm_tag, synopsis,
              cover_image, novel_slug, source_url, is_published, updated_at
         from public.novels
        where is_published = true
        order by updated_at desc`
    );
    novelRows = fallback.rows;
  }

  if (novelRows.length === 0) {
    res.setHeader?.('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=300');
    res.status(200).json({ novels: [] });
    return;
  }

  const novelIds = Array.from(new Set(novelRows.map((n) => String(n.id))));

  const [mediaRes, statsRes] = await Promise.all([
    pool
      .query(
        `select id, novel_id, user_id, image_url, width, height, caption, is_cover, sort_order, created_at
           from public.novel_media
          where novel_id = any($1::text[])
          order by sort_order asc`,
        [novelIds]
      )
      .catch(() => ({ rows: [] as Array<Record<string, unknown>> })),
    pool.query(
      `select novel_id,
              user_id,
              count(*)::int as chapter_count,
              count(*) filter (where length(trim(coalesce(translated_text, ''))) > 0)::int as translated_count,
              count(*) filter (where length(trim(coalesce(raw_text, ''))) > 0)::int as raw_count,
              coalesce(max(number), 0)::int as latest_chapter_number
         from public.chapters
        where novel_id = any($1::text[])
        group by novel_id, user_id`,
      [novelIds]
    ),
  ]);

  const mediaByKey = mapMediaRows(mediaRes.rows);
  const statsByKey = new Map<
    string,
    { chapterCount: number; translatedCount: number; rawCount: number; latestChapterNumber: number }
  >();
  for (const row of statsRes.rows) {
    const key = `${String(row.user_id || '')}::${String(row.novel_id || '')}`;
    statsByKey.set(key, {
      chapterCount: Number(row.chapter_count) || 0,
      translatedCount: Number(row.translated_count) || 0,
      rawCount: Number(row.raw_count) || 0,
      latestChapterNumber: Number(row.latest_chapter_number) || 0,
    });
  }

  const novels: CatalogNovelDto[] = novelRows.map((n) => {
    const key = `${String(n.user_id || '')}::${String(n.id || '')}`;
    const media = mediaByKey.get(key);
    const stats = statsByKey.get(key) || {
      chapterCount: 0,
      translatedCount: 0,
      rawCount: 0,
      latestChapterNumber: 0,
    };
    return {
      id: String(n.id),
      title: String(n.title || ''),
      chineseTitle: String(n.chinese_title || ''),
      author: String(n.author || ''),
      realmTag: String(n.realm_tag || 'Tiên Hiệp'),
      synopsis: String(n.synopsis || ''),
      ...(typeof n.cover_image === 'string' && n.cover_image ? { coverImage: n.cover_image } : {}),
      ...(typeof n.cover_width === 'number' ? { coverWidth: n.cover_width } : {}),
      ...(typeof n.cover_height === 'number' ? { coverHeight: n.cover_height } : {}),
      ...(media && media.length > 0 ? { media } : {}),
      ...(typeof n.novel_slug === 'string' && n.novel_slug ? { novelSlug: n.novel_slug } : {}),
      ...(typeof n.source_url === 'string' && n.source_url ? { sourceUrl: n.source_url } : {}),
      isPublished: Boolean(n.is_published ?? true),
      updatedAt: Number(n.updated_at) || Date.now(),
      chapterCount: stats.chapterCount,
      translatedCount: stats.translatedCount,
      rawCount: stats.rawCount,
      latestChapterNumber: stats.latestChapterNumber,
    };
  });

  sendJsonWithEtag(
    req,
    res,
    { novels: mergeCatalogDuplicates(novels) },
    'public, s-maxage=30, stale-while-revalidate=300'
  );
}

async function resolveNovelAccessPg(
  pool: Pool,
  novelId: string,
  isAdmin: boolean
): Promise<{ userId: string; isPublished: boolean } | null> {
  const result = await pool.query(
    `select user_id, is_published
       from public.novels
      where id = $1
      order by is_published desc, updated_at desc
      limit 1`,
    [novelId]
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  const isPublished = Boolean(row.is_published);
  if (!isPublished && !isAdmin) return null;
  return { userId: String(row.user_id || ''), isPublished };
}

async function handleTocPg(
  req: ApiRequestLike,
  pool: Pool,
  novelId: string,
  isAdmin: boolean,
  res: ApiResponseLike
): Promise<void> {
  const access = await resolveNovelAccessPg(pool, novelId, isAdmin);
  if (!access) {
    res.status(404).json({ error: 'Không tìm thấy truyện hoặc truyện chưa được công khai.' });
    return;
  }

  const rowsRes = await pool.query(
    `select id,
            number,
            title,
            raw_chapter_id,
            source_url,
            updated_at,
            (length(trim(coalesce(raw_text, ''))) > 0) as has_raw,
            (length(trim(coalesce(translated_text, ''))) > 0) as has_translated
       from public.chapters
      where novel_id = $1
        and user_id = $2
      order by number asc, id asc`,
    [novelId, access.userId]
  );

  const seen = new Set<string>();
  const chapters: CatalogTocChapterDto[] = [];
  for (const r of rowsRes.rows) {
    const id = String(r.id || '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    chapters.push({
      id,
      number: Number(r.number) || 1,
      title: String(r.title || ''),
      ...(typeof r.raw_chapter_id === 'number' ? { rawChapterId: r.raw_chapter_id } : {}),
      ...(typeof r.source_url === 'string' && r.source_url ? { sourceUrl: r.source_url } : {}),
      updatedAt: Number(r.updated_at) || Date.now(),
      hasRaw: Boolean(r.has_raw),
      hasTranslated: Boolean(r.has_translated),
    });
  }

  const cacheControl =
    access.isPublished && !isAdmin
      ? 'public, s-maxage=30, stale-while-revalidate=180'
      : 'private, no-store';
  if (cacheControl.startsWith('public')) {
    sendJsonWithEtag(req, res, { novelId, chapters }, cacheControl);
  } else {
    res.setHeader?.('Cache-Control', cacheControl);
    res.status(200).json({ novelId, chapters });
  }
}

async function handleSingleChapterPg(
  req: ApiRequestLike,
  pool: Pool,
  novelId: string,
  chapterId: string,
  includeRaw: boolean,
  isAdmin: boolean,
  res: ApiResponseLike
): Promise<void> {
  const access = await resolveNovelAccessPg(pool, novelId, isAdmin);
  if (!access) {
    res.status(404).json({ error: 'Không tìm thấy truyện hoặc truyện chưa được công khai.' });
    return;
  }

  const rawExpr = includeRaw ? 'coalesce(raw_text, \'\') as raw_text,' : '\'\'::text as raw_text,';
  const result = await pool.query(
    `select id,
            number,
            title,
            ${rawExpr}
            coalesce(translated_text, '') as translated_text,
            raw_chapter_id,
            source_url,
            updated_at,
            (length(trim(coalesce(raw_text, ''))) > 0) as has_raw,
            (length(trim(coalesce(translated_text, ''))) > 0) as has_translated
       from public.chapters
      where novel_id = $1
        and user_id = $2
        and id = $3
      limit 1`,
    [novelId, access.userId, chapterId]
  );

  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Không tìm thấy chương truyện.' });
    return;
  }

  const r = result.rows[0];
  const chapter: CatalogChapterContentDto = {
    id: String(r.id),
    number: Number(r.number) || 1,
    title: String(r.title || ''),
    rawText: includeRaw ? String(r.raw_text || '') : '',
    translatedText: String(r.translated_text || ''),
    rawLoaded: includeRaw,
    translatedLoaded: true,
    hasRaw: Boolean(r.has_raw),
    hasTranslated: Boolean(r.has_translated),
    ...(typeof r.raw_chapter_id === 'number' ? { rawChapterId: r.raw_chapter_id } : {}),
    ...(typeof r.source_url === 'string' && r.source_url ? { sourceUrl: r.source_url } : {}),
    updatedAt: Number(r.updated_at) || Date.now(),
  };

  const cacheControl =
    access.isPublished && !isAdmin
      ? 'public, s-maxage=60, stale-while-revalidate=600'
      : 'private, no-store';
  if (cacheControl.startsWith('public')) {
    sendJsonWithEtag(req, res, { novelId, chapter }, cacheControl);
  } else {
    res.setHeader?.('Cache-Control', cacheControl);
    res.status(200).json({ novelId, chapter });
  }
}

async function handleNovelFullPg(
  pool: Pool,
  novelId: string,
  offset: number,
  limit: number,
  isAdmin: boolean,
  res: ApiResponseLike
): Promise<void> {
  const access = await resolveNovelAccessPg(pool, novelId, isAdmin);
  if (!access) {
    res.status(404).json({ error: 'Không tìm thấy truyện hoặc bạn chưa đăng nhập Admin.' });
    return;
  }

  const [countRes, rowsRes] = await Promise.all([
    pool.query(
      `select count(*)::int as total
         from public.chapters
        where novel_id = $1
          and user_id = $2`,
      [novelId, access.userId]
    ),
    pool.query(
      `select id,
              number,
              title,
              coalesce(raw_text, '') as raw_text,
              coalesce(translated_text, '') as translated_text,
              raw_chapter_id,
              source_url,
              updated_at
         from public.chapters
        where novel_id = $1
          and user_id = $2
        order by number asc, id asc
        limit $3 offset $4`,
      [novelId, access.userId, limit, offset]
    ),
  ]);

  const total = Number(countRes.rows[0]?.total) || 0;
  const chapters: CatalogChapterContentDto[] = rowsRes.rows.map((r) => {
    const rawText = String(r.raw_text || '');
    const translatedText = String(r.translated_text || '');
    return {
      id: String(r.id),
      number: Number(r.number) || 1,
      title: String(r.title || ''),
      rawText,
      translatedText,
      rawLoaded: true,
      translatedLoaded: true,
      hasRaw: rawText.trim().length > 0,
      hasTranslated: translatedText.trim().length > 0,
      ...(typeof r.raw_chapter_id === 'number' ? { rawChapterId: r.raw_chapter_id } : {}),
      ...(typeof r.source_url === 'string' && r.source_url ? { sourceUrl: r.source_url } : {}),
      updatedAt: Number(r.updated_at) || Date.now(),
    };
  });

  res.setHeader?.('Cache-Control', 'private, no-store');
  res.status(200).json({
    novelId,
    total,
    offset,
    limit,
    hasMore: offset + chapters.length < total,
    chapters,
  });
}

async function handleCatalogSupabaseFallback(
  req: ApiRequestLike,
  client: SupabaseClient,
  res: ApiResponseLike
): Promise<void> {
  let { data: novelsData, error: novelsErr } = await client
    .from('novels')
    .select(
      'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, cover_width, cover_height, novel_slug, source_url, is_published, updated_at'
    )
    .eq('is_published', true)
    .order('updated_at', { ascending: false });

  if (novelsErr && isMissingColumnError(novelsErr)) {
    const fallback = await client
      .from('novels')
      .select(
        'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, novel_slug, source_url, is_published, updated_at'
      )
      .eq('is_published', true)
      .order('updated_at', { ascending: false });
    novelsData = fallback.data as typeof novelsData;
    novelsErr = fallback.error;
  }

  if (novelsErr || !Array.isArray(novelsData) || novelsData.length === 0) {
    res.setHeader?.('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=300');
    res.status(200).json({ novels: [] });
    return;
  }

  const novelRows = novelsData as Array<Record<string, unknown>>;
  const novelIds = Array.from(new Set(novelRows.map((n) => String(n.id))));

  const { data: mediaData } = await client
    .from('novel_media')
    .select('id, novel_id, user_id, image_url, width, height, caption, is_cover, sort_order, created_at')
    .in('novel_id', novelIds)
    .order('sort_order', { ascending: true });

  const mediaByKey = mapMediaRows(Array.isArray(mediaData) ? (mediaData as Array<Record<string, unknown>>) : []);

  // Without direct SQL filter aggregates, use lightweight HEAD count queries per novel (0 chapter text transferred)
  const countEntries = await Promise.all(
    novelRows.map(async (n) => {
      const nId = String(n.id);
      const uId = String(n.user_id || '');
      const [totalRes, transRes, rawRes, latestRes] = await Promise.all([
        client
          .from('chapters')
          .select('id', { count: 'exact', head: true })
          .eq('novel_id', nId)
          .eq('user_id', uId),
        client
          .from('chapters')
          .select('id', { count: 'exact', head: true })
          .eq('novel_id', nId)
          .eq('user_id', uId)
          .neq('translated_text', ''),
        client
          .from('chapters')
          .select('id', { count: 'exact', head: true })
          .eq('novel_id', nId)
          .eq('user_id', uId)
          .neq('raw_text', ''),
        client
          .from('chapters')
          .select('number')
          .eq('novel_id', nId)
          .eq('user_id', uId)
          .order('number', { ascending: false })
          .limit(1),
      ]);
      const latestNum =
        Array.isArray(latestRes.data) && latestRes.data[0]
          ? Number((latestRes.data[0] as { number?: unknown }).number) || 0
          : 0;
      return {
        key: `${uId}::${nId}`,
        chapterCount: totalRes.count ?? 0,
        translatedCount: transRes.count ?? 0,
        rawCount: rawRes.count ?? 0,
        latestChapterNumber: latestNum,
      };
    })
  );

  const statsByKey = new Map(countEntries.map((e) => [e.key, e]));

  const novels: CatalogNovelDto[] = novelRows.map((n) => {
    const key = `${String(n.user_id || '')}::${String(n.id)}`;
    const media = mediaByKey.get(key);
    const stats = statsByKey.get(key);
    return {
      id: String(n.id),
      title: String(n.title || ''),
      chineseTitle: String(n.chinese_title || ''),
      author: String(n.author || ''),
      realmTag: String(n.realm_tag || 'Tiên Hiệp'),
      synopsis: String(n.synopsis || ''),
      ...(typeof n.cover_image === 'string' && n.cover_image ? { coverImage: n.cover_image } : {}),
      ...(typeof n.cover_width === 'number' ? { coverWidth: n.cover_width } : {}),
      ...(typeof n.cover_height === 'number' ? { coverHeight: n.cover_height } : {}),
      ...(media && media.length > 0 ? { media } : {}),
      ...(typeof n.novel_slug === 'string' && n.novel_slug ? { novelSlug: n.novel_slug } : {}),
      ...(typeof n.source_url === 'string' && n.source_url ? { sourceUrl: n.source_url } : {}),
      isPublished: Boolean(n.is_published ?? true),
      updatedAt: Number(n.updated_at) || Date.now(),
      chapterCount: stats?.chapterCount ?? 0,
      translatedCount: stats?.translatedCount ?? 0,
      rawCount: stats?.rawCount ?? 0,
      latestChapterNumber: stats?.latestChapterNumber ?? 0,
    };
  });

  sendJsonWithEtag(
    req,
    res,
    { novels: mergeCatalogDuplicates(novels) },
    'public, s-maxage=30, stale-while-revalidate=300'
  );
}

export async function handlePublicCatalogRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const cReq = req as CatalogRequestLike;
  const action = readQueryParam(cReq, 'action') || 'catalog';
  const novelId = readQueryParam(cReq, 'novelId');
  const chapterId = readQueryParam(cReq, 'chapterId');
  const includeRaw = readQueryParam(cReq, 'includeRaw') === '1';
  const offset = Math.max(0, Math.floor(Number(readQueryParam(cReq, 'offset')) || 0));
  const rawLimit = Math.floor(Number(readQueryParam(cReq, 'limit')) || 60);
  const limit = Math.min(200, Math.max(1, rawLimit));

  const isAdmin = Boolean(verifyAdminToken(req));
  const pool = getPgPool();

  try {
    if (pool) {
      if (action === 'catalog') {
        await handleCatalogPg(req, pool, res);
        return;
      }
      if (action === 'toc') {
        if (!isSafeId(novelId)) {
          res.status(400).json({ error: 'Thiếu hoặc sai mã truyện.' });
          return;
        }
        await handleTocPg(req, pool, novelId, isAdmin, res);
        return;
      }
      if (action === 'chapter') {
        if (!isSafeId(novelId) || !isSafeId(chapterId)) {
          res.status(400).json({ error: 'Thiếu hoặc sai mã truyện/chương.' });
          return;
        }
        await handleSingleChapterPg(req, pool, novelId, chapterId, includeRaw, isAdmin, res);
        return;
      }
      if (action === 'novel_full') {
        if (!isSafeId(novelId)) {
          res.status(400).json({ error: 'Thiếu hoặc sai mã truyện.' });
          return;
        }
        await handleNovelFullPg(pool, novelId, offset, limit, isAdmin, res);
        return;
      }
      res.status(400).json({ error: 'Thao tác catalog không hợp lệ.' });
      return;
    }

    const sb = getServiceRoleClient();
    if (sb && action === 'catalog') {
      await handleCatalogSupabaseFallback(req, sb, res);
      return;
    }

    res.status(503).json({
      error: 'Máy chủ chưa cấu hình DATABASE_URL cho endpoint tăng tốc.',
      code: 'NO_SERVER_DB',
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Lỗi tải danh mục truyện.';
    res.setHeader?.('Cache-Control', 'no-store');
    res.status(500).json({ error: msg });
  }
}
