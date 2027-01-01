import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import type { ApiRequestLike, ApiResponseLike } from './_aiHandlers.ts';
import { requireAdminPermission, requireAdminSessionFresh } from './_adminAuth.ts';

export const DEFAULT_WORKSPACE_USER_ID = '00000000-0000-0000-0000-000000000000';

interface MediaInputItem {
  id: string;
  url: string;
  width?: number;
  height?: number;
  caption?: string;
  isCover?: boolean;
  createdAt?: number;
}

interface GlossarySyncInput {
  id: string;
  novelId?: string | null;
  hanzi: string;
  vietnamese: string;
  category?: string;
}

interface NovelSyncBody {
  action?:
    | 'capabilities'
    | 'fetch_workspace'
    | 'inspect'
    | 'inspect_diff'
    | 'ensure_novel'
    | 'prepare_overwrite'
    | 'upsert_chapters'
    | 'upload_image'
    | 'sync_workspace_meta'
    | 'update_novel_meta'
    | 'delete_novel'
    | 'delete_chapter'
    | 'delete_chapters'
    | 'clear_chapters_field'
    | 'update_chapter_titles'
    | 'sync_glossary'
    | 'delete_glossary';
  novel?: {
    id: string;
    title: string;
    chineseTitle?: string;
    author?: string;
    realmTag?: string;
    synopsis?: string;
    coverImage?: string | null;
    coverWidth?: number | null;
    coverHeight?: number | null;
    media?: MediaInputItem[];
    novelSlug?: string | null;
    sourceUrl?: string | null;
    isPublished?: boolean;
    updatedAt?: number;
  };
  targetCloudNovelId?: string;
  targetOwnerUserId?: string;
  keepChapterIds?: string[];
  novelId?: string;
  chapterId?: string;
  chapterIds?: string[];
  chapterTitles?: Array<{ id: string; title: string }>;
  field?: 'raw' | 'translated';
  entryId?: string;
  ownerUserId?: string;
  novelSlug?: string | null;
  fileName?: string;
  dataUrl?: string;
  chapters?: Array<{
    id: string;
    number: number;
    title: string;
    rawText?: string;
    translatedText?: string;
    rawChapterId?: number | null;
    sourceUrl?: string | null;
    updatedAt?: number;
    baseUpdatedAt?: number;
    fields?: 'translated' | 'raw' | 'both';
  }>;
  allowEmptyOverwrite?: boolean;
  deltaMode?: boolean;
  forceOverwrite?: boolean;
  includeGlossary?: boolean;
  novelProfile?: unknown;
  glossary?: GlossarySyncInput[];
  novelProfiles?: Record<string, unknown>;
  readingProgress?: Record<string, unknown>;
  readerSettings?: unknown;
  batchCheckpoint?: unknown;
  isDark?: boolean;
}

type SyncBackendMode = 'postgres' | 'service_role' | 'none';

let cachedPool: Pool | null = null;
let cachedPoolUrl = '';
let schemaInitializedForUrl = '';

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

function formatDbErrorMessage(err: unknown, fallback: string): string {
  const msg = err instanceof Error ? err.message : String(err || fallback);
  const lower = msg.toLowerCase();
  if (lower.includes('row-level security')) {
    return `${msg} — Hãy chạy lại file supabase/shared_schema.sql mới nhất trong SQL Editor hoặc cấu hình DATABASE_URL / SUPABASE_SERVICE_ROLE_KEY.`;
  }
  if (lower.includes('user_id_fkey') || lower.includes('auth.users')) {
    return `${msg} — Bảng trên Supabase vẫn đang gắn khóa ngoại auth.users. Hãy chạy lại file supabase/shared_schema.sql (hoặc dùng DATABASE_URL để tự gỡ khóa ngoại).`;
  }
  return msg || fallback;
}

function decodeImageDataUrl(dataUrl: string): { buffer: Buffer; mimeType: string; ext: string } {
  const match = dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/s);
  if (!match) {
    throw new Error('Dữ liệu ảnh base64 không hợp lệ.');
  }
  const mimeType = match[1].toLowerCase();
  const ext = mimeType.includes('webp')
    ? 'webp'
    : mimeType.includes('png')
    ? 'png'
    : mimeType.includes('gif')
    ? 'gif'
    : 'jpg';
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length > 6 * 1024 * 1024) {
    throw new Error('Dung lượng ảnh sau nén vượt quá giới hạn 6MB.');
  }
  return { buffer, mimeType, ext };
}

function getPgConnectionString(): string {
  return process.env.DATABASE_URL?.trim() || '';
}

function shouldUseSslForPg(connectionString: string): boolean | { rejectUnauthorized: boolean } {
  const lower = connectionString.toLowerCase();
  if (
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('sslmode=disable')
  ) {
    return false;
  }
  return { rejectUnauthorized: false };
}

function getPgPool(): Pool | null {
  const connStr = getPgConnectionString();
  if (!connStr) return null;
  if (cachedPool && cachedPoolUrl === connStr) {
    return cachedPool;
  }
  if (cachedPool) {
    void cachedPool.end().catch(() => {});
  }
  cachedPoolUrl = connStr;
  schemaInitializedForUrl = '';
  cachedPool = new Pool({
    connectionString: connStr,
    ssl: shouldUseSslForPg(connStr),
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 12000,
  });
  return cachedPool;
}

async function ensureWorkspaceSchemaPg(pool: Pool): Promise<void> {
  const connStr = getPgConnectionString();
  if (schemaInitializedForUrl === connStr) return;

  const client = await pool.connect();
  try {
    await client.query(`
      create table if not exists public.novels (
        id text not null,
        user_id uuid not null default '${DEFAULT_WORKSPACE_USER_ID}'::uuid,
        title text not null,
        chinese_title text not null default '',
        author text not null default '',
        realm_tag text not null default 'Tiên Hiệp',
        synopsis text not null default '',
        cover_image text,
        cover_width integer,
        cover_height integer,
        novel_slug text,
        source_url text,
        source_table text not null default 'manual',
        is_published boolean not null default true,
        updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
        primary key (user_id, id)
      );

      alter table public.novels drop constraint if exists novels_user_id_fkey;
      alter table public.novels alter column user_id set default '${DEFAULT_WORKSPACE_USER_ID}'::uuid;
      alter table public.novels add column if not exists cover_width integer;
      alter table public.novels add column if not exists cover_height integer;
      alter table public.novels add column if not exists novel_slug text;
      alter table public.novels add column if not exists source_url text;
      alter table public.novels add column if not exists source_table text not null default 'manual';
      alter table public.novels add column if not exists is_published boolean not null default true;

      create index if not exists idx_novels_slug
        on public.novels (novel_slug)
        where novel_slug is not null;

      create table if not exists public.chapters (
        id text not null,
        novel_id text not null,
        user_id uuid not null default '${DEFAULT_WORKSPACE_USER_ID}'::uuid,
        number integer not null default 1,
        title text not null,
        raw_text text not null default '',
        translated_text text not null default '',
        novel_slug text,
        chapter_index integer,
        raw_chapter_id bigint,
        source_url text,
        updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
        primary key (user_id, novel_id, id),
        constraint fk_chapters_novel
          foreign key (user_id, novel_id)
          references public.novels(user_id, id)
          on delete cascade
      );

      alter table public.chapters drop constraint if exists chapters_user_id_fkey;
      alter table public.chapters alter column user_id set default '${DEFAULT_WORKSPACE_USER_ID}'::uuid;
      alter table public.chapters add column if not exists novel_slug text;
      alter table public.chapters add column if not exists chapter_index integer;
      alter table public.chapters add column if not exists raw_chapter_id bigint;
      alter table public.chapters add column if not exists source_url text;
      alter table public.chapters add column if not exists revision integer not null default 1;
      alter table public.chapters add column if not exists translation_status text not null default 'raw';

      create index if not exists idx_chapters_novel_order
        on public.chapters (user_id, novel_id, number);

      create index if not exists idx_chapters_raw_link
        on public.chapters (raw_chapter_id)
        where raw_chapter_id is not null;

      create table if not exists public.novel_media (
        id text not null,
        novel_id text not null,
        user_id uuid not null default '${DEFAULT_WORKSPACE_USER_ID}'::uuid,
        image_url text not null,
        width integer,
        height integer,
        caption text not null default '',
        is_cover boolean not null default false,
        sort_order integer not null default 0,
        created_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
        primary key (user_id, novel_id, id),
        constraint fk_novel_media_novel
          foreign key (user_id, novel_id)
          references public.novels(user_id, id)
          on delete cascade
      );

      alter table public.novel_media drop constraint if exists novel_media_user_id_fkey;
      alter table public.novel_media alter column user_id set default '${DEFAULT_WORKSPACE_USER_ID}'::uuid;

      create table if not exists public.glossary_entries (
        id text not null,
        user_id uuid not null default '${DEFAULT_WORKSPACE_USER_ID}'::uuid,
        novel_id text,
        hanzi text not null,
        vietnamese text not null,
        category text not null default 'Khác',
        updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
        primary key (user_id, id)
      );

      alter table public.glossary_entries drop constraint if exists glossary_entries_user_id_fkey;
      alter table public.glossary_entries alter column user_id set default '${DEFAULT_WORKSPACE_USER_ID}'::uuid;

      create unique index if not exists idx_glossary_unique_scope
        on public.glossary_entries (user_id, coalesce(novel_id, ''), hanzi);

      create table if not exists public.novel_profiles (
        user_id uuid not null default '${DEFAULT_WORKSPACE_USER_ID}'::uuid,
        novel_id text not null,
        profile jsonb not null default '{}'::jsonb,
        updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
        primary key (user_id, novel_id),
        constraint fk_profiles_novel
          foreign key (user_id, novel_id)
          references public.novels(user_id, id)
          on delete cascade
      );

      alter table public.novel_profiles drop constraint if exists novel_profiles_user_id_fkey;
      alter table public.novel_profiles alter column user_id set default '${DEFAULT_WORKSPACE_USER_ID}'::uuid;

      create table if not exists public.reading_progress (
        user_id uuid not null default '${DEFAULT_WORKSPACE_USER_ID}'::uuid,
        novel_id text not null,
        progress jsonb not null default '{}'::jsonb,
        updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
        primary key (user_id, novel_id),
        constraint fk_progress_novel
          foreign key (user_id, novel_id)
          references public.novels(user_id, id)
          on delete cascade
      );

      alter table public.reading_progress drop constraint if exists reading_progress_user_id_fkey;
      alter table public.reading_progress alter column user_id set default '${DEFAULT_WORKSPACE_USER_ID}'::uuid;

      create table if not exists public.user_preferences (
        user_id uuid primary key default '${DEFAULT_WORKSPACE_USER_ID}'::uuid,
        reader_settings jsonb,
        batch_checkpoint jsonb,
        is_dark boolean not null default false,
        updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
      );

      alter table public.user_preferences drop constraint if exists user_preferences_user_id_fkey;
      alter table public.user_preferences alter column user_id set default '${DEFAULT_WORKSPACE_USER_ID}'::uuid;

      create table if not exists public.translation_jobs (
        id uuid primary key default gen_random_uuid(),
        user_id uuid not null default '${DEFAULT_WORKSPACE_USER_ID}'::uuid,
        novel_id text not null,
        chapter_id text not null,
        novel_slug text,
        chapter_index integer not null default 0,
        status text not null default 'pending' check (status in ('pending', 'locked', 'done', 'failed', 'cancelled')),
        priority integer not null default 0,
        attempts integer not null default 0,
        max_attempts integer not null default 3,
        locked_by text,
        locked_at bigint,
        last_error text,
        result_revision integer,
        created_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
        updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
      );

      create unique index if not exists idx_translation_jobs_active_unique
        on public.translation_jobs (novel_id, chapter_id)
        where status in ('pending', 'locked');

      create index if not exists idx_translation_jobs_queue_order
        on public.translation_jobs (status, priority desc, chapter_index asc, created_at asc);
    `);
    schemaInitializedForUrl = connStr;
  } finally {
    client.release();
  }
}

function getServerSupabaseUrl(): string {
  const raw = process.env.VITE_SUPABASE_URL?.trim() || '';
  if (!raw) return '';
  try {
    return new URL(raw).origin;
  } catch {
    return '';
  }
}

function getServiceRoleClient(): SupabaseClient | null {
  const url = getServerSupabaseUrl();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

function parseBody(req: ApiRequestLike): NovelSyncBody {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as NovelSyncBody;
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? (req.body as NovelSyncBody) : {};
}

async function resolveDefaultOwnerPg(pool: Pool): Promise<string> {
  const existingNovel = await pool.query<{ user_id: string }>(
    `select user_id from public.novels order by updated_at desc limit 1`
  );
  if (existingNovel.rows[0]?.user_id) {
    return String(existingNovel.rows[0].user_id);
  }

  return DEFAULT_WORKSPACE_USER_ID;
}

async function resolveDefaultOwnerSupabase(client: SupabaseClient): Promise<string> {
  const { data: existingNovel } = await client
    .from('novels')
    .select('user_id')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (existingNovel?.user_id) {
    return String(existingNovel.user_id);
  }

  return DEFAULT_WORKSPACE_USER_ID;
}

function matchNovelRow<
  T extends { id: string; user_id: string; title: string; novel_slug?: string | null; updated_at: unknown }
>(rows: T[], novel: { id: string; title: string; novelSlug?: string | null }) {
  const normTitle = novel.title.trim().toLowerCase();
  const normSlug = (novel.novelSlug || '').trim().toLowerCase();

  let matched: T | undefined = rows.find((r) => r.id === novel.id);
  let matchedBy: 'id' | 'slug' | 'title' | undefined = matched ? 'id' : undefined;

  if (!matched && normSlug) {
    matched = rows.find((r) => (r.novel_slug || '').trim().toLowerCase() === normSlug);
    if (matched) matchedBy = 'slug';
  }

  if (!matched && normTitle) {
    matched = rows.find((r) => r.title.trim().toLowerCase() === normTitle);
    if (matched) matchedBy = 'title';
  }

  return { matched, matchedBy };
}

interface ServerChapterItem {
  id: string;
  number: number;
  title: string;
  rawText: string;
  translatedText: string;
  rawChapterId?: number;
  sourceUrl?: string;
  updatedAt: number;
}

interface ServerNovelItem {
  id: string;
  title: string;
  chineseTitle: string;
  author: string;
  realmTag: string;
  synopsis: string;
  coverImage?: string;
  coverWidth?: number;
  coverHeight?: number;
  media?: MediaInputItem[];
  novelSlug?: string;
  sourceUrl?: string;
  isPublished?: boolean;
  chapters: ServerChapterItem[];
  updatedAt: number;
  syncStatus: 'synced';
  lastSyncedAt: number;
}

function normServerText(v?: string | null): string {
  return (v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function isSameServerNovel(a: ServerNovelItem, b: ServerNovelItem): boolean {
  if (a.id === b.id) return true;
  const slugA = normServerText(a.novelSlug);
  const slugB = normServerText(b.novelSlug);
  if (slugA && slugB && slugA === slugB) return true;

  const titleA = normServerText(a.title);
  const titleB = normServerText(b.title);
  if (!titleA || !titleB || titleA !== titleB) return false;

  const zhA = normServerText(a.chineseTitle);
  const zhB = normServerText(b.chineseTitle);
  if (zhA && zhB && zhA === zhB) return true;
  const authA = normServerText(a.author);
  const authB = normServerText(b.author);
  if (authA && authB && authA === authB) return true;
  if (a.coverImage && b.coverImage && a.coverImage.trim() === b.coverImage.trim()) return true;

  const rawA = new Set<number>();
  for (const c of a.chapters) {
    if (typeof c.rawChapterId === 'number') rawA.add(c.rawChapterId);
  }
  if (rawA.size > 0 && b.chapters.some((c) => typeof c.rawChapterId === 'number' && rawA.has(c.rawChapterId))) {
    return true;
  }

  const ch1A = a.chapters.find((c) => c.number === 1) || a.chapters[0];
  const ch1B = b.chapters.find((c) => c.number === 1) || b.chapters[0];
  const t1A = normServerText(ch1A?.title);
  const t1B = normServerText(ch1B?.title);
  if (t1A && t1B && t1A === t1B) return true;

  const rawFpA = serverTextFp(ch1A?.rawText);
  const rawFpB = serverTextFp(ch1B?.rawText);
  if (rawFpA && rawFpB && rawFpA === rawFpB) return true;

  const transFpA = serverTextFp(ch1A?.translatedText);
  const transFpB = serverTextFp(ch1B?.translatedText);
  return Boolean(transFpA && transFpB && transFpA === transFpB);
}

const SERVER_CJK_RE = /[\u3400-\u9FFF]/;

function normServerChNum(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function normServerRawId(v: unknown): number | null {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function stripServerChPrefix(title?: string | null): string {
  return normServerText(title)
    .replace(/^(?:chương|chuong|hồi|hoi|chapter|ch\.?)\s*\d+\s*[:.\-–—]?\s*/i, '')
    .replace(/^第\s*[0-9零一二三四五六七八九十百千万]+\s*[章回节]\s*[:：.\-–—]?\s*/i, '')
    .trim();
}

function serverTextFp(text?: string | null): string {
  if (!text) return '';
  const compact = text.replace(/\s+/g, '');
  return compact.length >= 40 ? compact.slice(0, 64).toLowerCase() : '';
}

function pickServerChTitle(a?: string | null, b?: string | null, preferB = false): string {
  const p = (a || '').trim();
  const s = (b || '').trim();
  if (!p) return s;
  if (!s) return p;
  const pCjk = SERVER_CJK_RE.test(p);
  const sCjk = SERVER_CJK_RE.test(s);
  if (pCjk && !sCjk) return s;
  if (!pCjk && sCjk) return p;
  const pGen = stripServerChPrefix(p).length === 0;
  const sGen = stripServerChPrefix(s).length === 0;
  if (pGen && !sGen) return s;
  if (!pGen && sGen) return p;
  return preferB ? s : p;
}

function areServerChaptersDup(
  a: ServerChapterItem,
  b: ServerChapterItem,
  forceSameNumber: boolean
): boolean {
  if (a.id === b.id) return true;
  const rA = normServerRawId(a.rawChapterId);
  const rB = normServerRawId(b.rawChapterId);
  if (rA !== null && rB !== null && rA === rB) return true;

  const nA = normServerChNum(a.number);
  const nB = normServerChNum(b.number);
  if (nA === 0 || nB === 0 || nA !== nB) return false;
  if (forceSameNumber) return true;

  const hasTA = a.translatedText.trim().length > 0;
  const hasTB = b.translatedText.trim().length > 0;
  const hasRA = a.rawText.trim().length > 0;
  const hasRB = b.rawText.trim().length > 0;
  if (!hasTA || !hasTB || !hasRA || !hasRB) return true;

  const tA = normServerText(a.title);
  const tB = normServerText(b.title);
  if (tA && tB && tA === tB) return true;
  const cA = stripServerChPrefix(a.title);
  const cB = stripServerChPrefix(b.title);
  if (!cA || !cB || cA === cB) return true;

  const fpRA = serverTextFp(a.rawText);
  const fpRB = serverTextFp(b.rawText);
  if (fpRA && fpRB && fpRA === fpRB) return true;
  const fpTA = serverTextFp(a.translatedText);
  const fpTB = serverTextFp(b.translatedText);
  return Boolean(fpTA && fpTB && fpTA === fpTB);
}

function mergeServerChapter(cur: ServerChapterItem, ch: ServerChapterItem): ServerChapterItem {
  const curHasTrans = cur.translatedText.trim().length > 0;
  const chHasTrans = ch.translatedText.trim().length > 0;
  const curHasRaw = cur.rawText.trim().length > 0;
  const chHasRaw = ch.rawText.trim().length > 0;
  const chIsNewer = ch.updatedAt > cur.updatedAt;
  const rawChapterId = normServerRawId(cur.rawChapterId) ?? normServerRawId(ch.rawChapterId) ?? undefined;
  return {
    ...cur,
    number: normServerChNum(cur.number) || normServerChNum(ch.number) || 1,
    title: pickServerChTitle(cur.title, ch.title, chIsNewer),
    translatedText:
      curHasTrans && !chHasTrans
        ? cur.translatedText
        : !curHasTrans && chHasTrans
        ? ch.translatedText
        : chIsNewer
        ? ch.translatedText
        : cur.translatedText,
    rawText:
      curHasRaw && !chHasRaw
        ? cur.rawText
        : !curHasRaw && chHasRaw
        ? ch.rawText
        : chIsNewer
        ? ch.rawText
        : cur.rawText,
    ...(typeof rawChapterId === 'number' ? { rawChapterId } : {}),
    ...(cur.sourceUrl || ch.sourceUrl ? { sourceUrl: cur.sourceUrl || ch.sourceUrl } : {}),
    updatedAt: Math.max(cur.updatedAt, ch.updatedAt),
  };
}

function mergeServerChapterLists(
  primaryList: ServerChapterItem[],
  secondaryList: ServerChapterItem[],
  forceSameNumber: boolean
): ServerChapterItem[] {
  const chapters: ServerChapterItem[] = [];
  const byId = new Map<string, number>();
  const byRawId = new Map<number, number>();
  const byNum = new Map<number, number[]>();

  const indexCh = (ch: ServerChapterItem, i: number) => {
    if (ch.id && !byId.has(ch.id)) byId.set(ch.id, i);
    const rawId = normServerRawId(ch.rawChapterId);
    if (rawId !== null && !byRawId.has(rawId)) byRawId.set(rawId, i);
    const num = normServerChNum(ch.number);
    if (num > 0) {
      const list = byNum.get(num) || [];
      list.push(i);
      byNum.set(num, list);
    }
  };

  const pushOne = (ch: ServerChapterItem, forceNum: boolean) => {
    if (!ch || !ch.id) return;
    let mIdx = byId.get(ch.id);
    const rawId = normServerRawId(ch.rawChapterId);
    if (mIdx === undefined && rawId !== null) mIdx = byRawId.get(rawId);
    if (mIdx === undefined) {
      const num = normServerChNum(ch.number);
      const candidates = num > 0 ? byNum.get(num) : undefined;
      if (candidates && candidates.length > 0) {
        mIdx = candidates.find((i) => areServerChaptersDup(chapters[i], ch, forceNum));
      }
    }
    if (mIdx !== undefined) {
      chapters[mIdx] = mergeServerChapter(chapters[mIdx], ch);
      const mergedRawId = normServerRawId(chapters[mIdx].rawChapterId);
      if (mergedRawId !== null && !byRawId.has(mergedRawId)) byRawId.set(mergedRawId, mIdx);
    } else {
      const ni = chapters.length;
      chapters.push(ch);
      indexCh(ch, ni);
    }
  };

  for (const ch of primaryList) pushOne(ch, false);
  for (const ch of secondaryList) pushOne(ch, forceSameNumber);

  chapters.sort((a, b) => a.number - b.number || a.id.localeCompare(b.id));
  return chapters;
}

function deduplicateServerNovels(novels: ServerNovelItem[]): ServerNovelItem[] {
  const result: ServerNovelItem[] = [];
  for (const rawItem of novels) {
    const item: ServerNovelItem = {
      ...rawItem,
      chapters: mergeServerChapterLists(rawItem.chapters, [], false),
    };
    const idx = result.findIndex((existing) => isSameServerNovel(existing, item));
    if (idx === -1) {
      result.push(item);
      continue;
    }
    const existing = result[idx];
    const [primary, secondary] =
      item.chapters.length > existing.chapters.length
        ? [item, existing]
        : item.chapters.length < existing.chapters.length
        ? [existing, item]
        : item.updatedAt > existing.updatedAt
        ? [item, existing]
        : [existing, item];

    const chapters = mergeServerChapterLists(primary.chapters, secondary.chapters, true);

    result[idx] = {
      ...primary,
      ...(primary.coverImage || secondary.coverImage
        ? { coverImage: primary.coverImage || secondary.coverImage }
        : {}),
      ...(primary.media?.length ? { media: primary.media } : secondary.media?.length ? { media: secondary.media } : {}),
      ...(primary.novelSlug || secondary.novelSlug
        ? { novelSlug: primary.novelSlug || secondary.novelSlug }
        : {}),
      ...(primary.sourceUrl || secondary.sourceUrl
        ? { sourceUrl: primary.sourceUrl || secondary.sourceUrl }
        : {}),
      chapters,
      updatedAt: Math.max(primary.updatedAt, secondary.updatedAt),
      lastSyncedAt: Math.max(primary.lastSyncedAt, secondary.lastSyncedAt),
    };
  }
  return result;
}

export async function handleNovelSyncRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const body = parseBody(req);
  const action = body.action || 'capabilities';

  // Action-level permission checks:
  // - Read/inspect capabilities: any authenticated account
  // - Save translated/audited chapters, titles, glossary: 'editor' OR 'translator'
  // - Structural/manual workspace edits, images, deletions, field clears: strictly 'editor'
  const readActions = new Set(['capabilities', 'fetch_workspace', 'inspect', 'inspect_diff']);
  const translateSharedActions = new Set([
    'ensure_novel',
    'upsert_chapters',
    'prepare_overwrite',
    'update_chapter_titles',
    'sync_glossary',
  ]);
  const session = readActions.has(action)
    ? await requireAdminSessionFresh(req, res)
    : translateSharedActions.has(action)
    ? await requireAdminPermission(req, res, ['editor', 'translator'])
    : await requireAdminPermission(req, res, 'editor');
  if (!session) return;

  const pgPool = getPgPool();
  const adminClient = getServiceRoleClient();
  const mode: SyncBackendMode = pgPool ? 'postgres' : adminClient ? 'service_role' : 'none';

  if (action === 'capabilities') {
    res.status(200).json({
      serverSyncAvailable: mode !== 'none',
      mode,
      hasConnectionString: Boolean(pgPool),
      hasServiceRole: Boolean(adminClient),
      hasSupabaseEnv: Boolean(process.env.VITE_SUPABASE_URL && process.env.VITE_SUPABASE_ANON_KEY),
    });
    return;
  }

  if (mode === 'none') {
    res.status(501).json({
      error:
        'Máy chủ chưa cấu hình DATABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY. Hệ thống có thể đồng bộ trực tiếp bằng VITE_SUPABASE_URL và VITE_SUPABASE_ANON_KEY.',
      code: 'SERVER_SYNC_UNAVAILABLE',
    });
    return;
  }

  try {
    if (pgPool) {
      await ensureWorkspaceSchemaPg(pgPool);
    }

    // ------------------------------------------------------------------
    // 1. FETCH ENTIRE WORKSPACE (no login required)
    // ------------------------------------------------------------------
    if (action === 'fetch_workspace') {
      if (pgPool) {
        const ownerUserId = await resolveDefaultOwnerPg(pgPool);
        const [novelsRes, chaptersRes, mediaRes, glossaryRes, profilesRes, progressRes, prefsRes] =
          await Promise.all([
            pgPool.query<{
              id: string;
              user_id: string;
              title: string;
              chinese_title: string;
              author: string;
              realm_tag: string;
              synopsis: string;
              cover_image: string | null;
              cover_width: number | null;
              cover_height: number | null;
              novel_slug: string | null;
              source_url: string | null;
              is_published: boolean | null;
              updated_at: string | number;
            }>(
              `select id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, cover_width, cover_height, novel_slug, source_url, is_published, updated_at
               from public.novels
               order by updated_at desc`
            ),
            pgPool.query<{
              id: string;
              novel_id: string;
              user_id: string;
              number: number;
              title: string;
              raw_text: string;
              translated_text: string;
              raw_chapter_id: string | number | null;
              source_url: string | null;
              updated_at: string | number;
            }>(
              `select id, novel_id, user_id, number, title, raw_text, translated_text, raw_chapter_id, source_url, updated_at
               from public.chapters
               order by number asc, id asc`
            ),
            pgPool.query<{
              id: string;
              novel_id: string;
              user_id: string;
              image_url: string;
              width: number | null;
              height: number | null;
              caption: string | null;
              is_cover: boolean | null;
              sort_order: number | null;
              created_at: string | number | null;
            }>(
              `select id, novel_id, user_id, image_url, width, height, caption, is_cover, sort_order, created_at
               from public.novel_media
               order by sort_order asc`
            ),
            pgPool.query<{
              id: string;
              novel_id: string | null;
              hanzi: string;
              vietnamese: string;
              category: string;
            }>(
              `select id, novel_id, hanzi, vietnamese, category
               from public.glossary_entries
               order by updated_at desc`
            ),
            pgPool.query<{ novel_id: string; profile: unknown }>(
              `select novel_id, profile from public.novel_profiles`
            ),
            pgPool.query<{ novel_id: string; progress: unknown }>(
              `select novel_id, progress from public.reading_progress`
            ),
            pgPool.query<{
              reader_settings: unknown;
              batch_checkpoint: unknown;
              is_dark: boolean | null;
            }>(
              `select reader_settings, batch_checkpoint, is_dark
               from public.user_preferences
               order by updated_at desc
               limit 1`
            ),
          ]);

        const mediaByOwnerNovel = new Map<string, MediaInputItem[]>();
        for (const m of mediaRes.rows) {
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

        const chaptersByOwnerNovel = new Map<
          string,
          Array<{
            id: string;
            number: number;
            title: string;
            rawText: string;
            translatedText: string;
            rawChapterId?: number;
            sourceUrl?: string;
            updatedAt: number;
          }>
        >();
        for (const ch of chaptersRes.rows) {
          const key = `${ch.user_id}::${ch.novel_id}`;
          const list = chaptersByOwnerNovel.get(key) || [];
          list.push({
            id: ch.id,
            number: Number(ch.number) || 1,
            title: ch.title || '',
            rawText: ch.raw_text || '',
            translatedText: ch.translated_text || '',
            ...(ch.raw_chapter_id !== null && ch.raw_chapter_id !== undefined
              ? { rawChapterId: Number(ch.raw_chapter_id) }
              : {}),
            ...(ch.source_url ? { sourceUrl: ch.source_url } : {}),
            updatedAt: Number(ch.updated_at) || Date.now(),
          });
          chaptersByOwnerNovel.set(key, list);
        }

        const rawNovels: ServerNovelItem[] = [];
        for (const n of novelsRes.rows) {
          const updatedAt = Number(n.updated_at) || Date.now();
          const key = `${n.user_id}::${n.id}`;
          const media = mediaByOwnerNovel.get(key);
          const chapters = (chaptersByOwnerNovel.get(key) || []).sort(
            (a, b) => a.number - b.number || a.id.localeCompare(b.id)
          );
          rawNovels.push({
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
            ...(typeof n.is_published === 'boolean' ? { isPublished: n.is_published } : {}),
            chapters,
            updatedAt,
            syncStatus: 'synced' as const,
            lastSyncedAt: updatedAt,
          });
        }
        const novels = deduplicateServerNovels(rawNovels);

        const seenGlossary = new Set<string>();
        const glossary = [];
        for (const g of glossaryRes.rows) {
          const scopeKey = `${g.novel_id || ''}::${g.hanzi.trim()}`;
          if (seenGlossary.has(scopeKey)) continue;
          seenGlossary.add(scopeKey);
          glossary.push({
            id: g.id,
            hanzi: g.hanzi,
            vietnamese: g.vietnamese,
            category: g.category || 'Khác',
            ...(g.novel_id ? { novelId: g.novel_id } : {}),
          });
        }

        const novelProfiles: Record<string, unknown> = {};
        for (const row of profilesRes.rows) {
          if (row.novel_id && row.profile) novelProfiles[row.novel_id] = row.profile;
        }

        const readingProgress: Record<string, unknown> = {};
        for (const row of progressRes.rows) {
          if (row.novel_id && row.progress) readingProgress[row.novel_id] = row.progress;
        }

        const prefs = prefsRes.rows[0];
        const totalChapterCount = novels.reduce((sum, n) => sum + n.chapters.length, 0);

        res.status(200).json({
          ownerUserId,
          novels,
          glossary,
          novelProfiles,
          readingProgress,
          readerSettings: prefs?.reader_settings ?? null,
          batchCheckpoint: prefs?.batch_checkpoint ?? null,
          isDark: typeof prefs?.is_dark === 'boolean' ? prefs.is_dark : null,
          chapterCount: totalChapterCount,
        });
        return;
      }

      if (adminClient) {
        const ownerUserId = await resolveDefaultOwnerSupabase(adminClient);

        let { data: novelsData, error: novelsErr } = await adminClient
          .from('novels')
          .select(
            'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, cover_width, cover_height, novel_slug, source_url, is_published, updated_at'
          )
          .order('updated_at', { ascending: false });
        if (novelsErr && isMissingSchemaError(novelsErr)) {
          const fallback = await adminClient
            .from('novels')
            .select(
              'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, novel_slug, source_url, is_published, updated_at'
            )
            .order('updated_at', { ascending: false });
          novelsData = fallback.data as typeof novelsData;
          novelsErr = fallback.error;
        }
        if (novelsErr) {
          res.status(500).json({ error: formatDbErrorMessage(novelsErr, novelsErr.message) });
          return;
        }

        const allChapterRows: Array<{
          id: string;
          novel_id: string;
          user_id: string;
          number: number;
          title: string;
          raw_text: string;
          translated_text: string;
          raw_chapter_id?: number | null;
          source_url?: string | null;
          updated_at: number;
        }> = [];
        const seenChapterKeys = new Set<string>();
        let from = 0;
        const pageSize = 500;
        while (true) {
          const { data: chData, error: chErr } = await adminClient
            .from('chapters')
            .select(
              'id, novel_id, user_id, number, title, raw_text, translated_text, raw_chapter_id, source_url, updated_at'
            )
            .order('number', { ascending: true })
            .order('id', { ascending: true })
            .range(from, from + pageSize - 1);
          if (chErr) {
            res.status(500).json({ error: formatDbErrorMessage(chErr, chErr.message) });
            return;
          }
          const batch = (chData || []) as typeof allChapterRows;
          for (const row of batch) {
            const key = `${row.user_id}::${row.novel_id}::${row.id}`;
            if (seenChapterKeys.has(key)) continue;
            seenChapterKeys.add(key);
            allChapterRows.push(row);
          }
          if (batch.length < pageSize) break;
          from += pageSize;
        }

        const [glossaryRes, profilesRes, progressRes, prefsRes, mediaRes] = await Promise.all([
          adminClient
            .from('glossary_entries')
            .select('id, user_id, novel_id, hanzi, vietnamese, category, updated_at')
            .order('updated_at', { ascending: false }),
          adminClient.from('novel_profiles').select('novel_id, profile'),
          adminClient.from('reading_progress').select('novel_id, progress'),
          adminClient
            .from('user_preferences')
            .select('reader_settings, batch_checkpoint, is_dark')
            .order('updated_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
          adminClient
            .from('novel_media')
            .select('id, novel_id, user_id, image_url, width, height, caption, is_cover, sort_order, created_at')
            .order('sort_order', { ascending: true }),
        ]);

        const mediaByOwnerNovel = new Map<string, MediaInputItem[]>();
        if (!mediaRes.error && Array.isArray(mediaRes.data)) {
          for (const m of mediaRes.data as Array<{
            id: string;
            novel_id: string;
            user_id: string;
            image_url: string;
            width?: number | null;
            height?: number | null;
            caption?: string | null;
            is_cover?: boolean | null;
            created_at?: number | null;
          }>) {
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

        const chaptersByOwnerNovel = new Map<
          string,
          Array<{
            id: string;
            number: number;
            title: string;
            rawText: string;
            translatedText: string;
            rawChapterId?: number;
            sourceUrl?: string;
            updatedAt: number;
          }>
        >();
        for (const row of allChapterRows) {
          const key = `${row.user_id}::${row.novel_id}`;
          const list = chaptersByOwnerNovel.get(key) || [];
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
          chaptersByOwnerNovel.set(key, list);
        }

        const rawNovels: ServerNovelItem[] = [];
        for (const n of (novelsData || []) as Array<{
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
          is_published?: boolean | null;
          updated_at: number;
        }>) {
          const updatedAt = Number(n.updated_at) || Date.now();
          const key = `${n.user_id}::${n.id}`;
          const media = mediaByOwnerNovel.get(key);
          const chapters = (chaptersByOwnerNovel.get(key) || []).sort(
            (a, b) => a.number - b.number || a.id.localeCompare(b.id)
          );
          rawNovels.push({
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
            ...(typeof n.is_published === 'boolean' ? { isPublished: n.is_published } : {}),
            chapters,
            updatedAt,
            syncStatus: 'synced' as const,
            lastSyncedAt: updatedAt,
          });
        }
        const novels = deduplicateServerNovels(rawNovels);

        const seenGlossary = new Set<string>();
        const glossary = [];
        for (const g of (glossaryRes.data || []) as Array<{
          id: string;
          novel_id: string | null;
          hanzi: string;
          vietnamese: string;
          category: string;
        }>) {
          const scopeKey = `${g.novel_id || ''}::${g.hanzi.trim()}`;
          if (seenGlossary.has(scopeKey)) continue;
          seenGlossary.add(scopeKey);
          glossary.push({
            id: g.id,
            hanzi: g.hanzi,
            vietnamese: g.vietnamese,
            category: g.category || 'Khác',
            ...(g.novel_id ? { novelId: g.novel_id } : {}),
          });
        }

        const novelProfiles: Record<string, unknown> = {};
        for (const row of (profilesRes.data || []) as Array<{ novel_id: string; profile: unknown }>) {
          if (row.novel_id && row.profile) novelProfiles[row.novel_id] = row.profile;
        }

        const readingProgress: Record<string, unknown> = {};
        for (const row of (progressRes.data || []) as Array<{ novel_id: string; progress: unknown }>) {
          if (row.novel_id && row.progress) readingProgress[row.novel_id] = row.progress;
        }

        const prefs = prefsRes.data as {
          reader_settings?: unknown;
          batch_checkpoint?: unknown;
          is_dark?: boolean;
        } | null;

        const totalChapterCount = novels.reduce((sum, n) => sum + n.chapters.length, 0);

        res.status(200).json({
          ownerUserId,
          novels,
          glossary,
          novelProfiles,
          readingProgress,
          readerSettings: prefs?.reader_settings ?? null,
          batchCheckpoint: prefs?.batch_checkpoint ?? null,
          isDark: typeof prefs?.is_dark === 'boolean' ? prefs.is_dark : null,
          chapterCount: totalChapterCount,
        });
        return;
      }
    }

    // ------------------------------------------------------------------
    // 2. INSPECT SINGLE NOVEL
    // ------------------------------------------------------------------
    if (action === 'inspect') {
      const novel = body.novel;
      if (!novel?.id || !novel?.title) {
        res.status(400).json({ error: 'Thiếu thông tin truyện cần kiểm tra.' });
        return;
      }

      if (pgPool) {
        const listRes = await pgPool.query<{
          id: string;
          user_id: string;
          title: string;
          novel_slug: string | null;
          updated_at: string | number;
        }>(
          `select id, user_id, title, novel_slug, updated_at
           from public.novels
           order by updated_at desc`
        );

        const { matched, matchedBy } = matchNovelRow(listRes.rows, novel);
        if (!matched) {
          res.status(200).json({ exists: false });
          return;
        }

        const cntRes = await pgPool.query<{ cnt: string }>(
          `select count(*)::text as cnt
           from public.chapters
           where user_id = $1::uuid and novel_id = $2`,
          [matched.user_id, matched.id]
        );

        res.status(200).json({
          exists: true,
          matchedBy,
          cloudNovelId: matched.id,
          cloudOwnerUserId: matched.user_id,
          cloudTitle: matched.title,
          cloudChapterCount: Number(cntRes.rows[0]?.cnt) || 0,
          cloudUpdatedAt: Number(matched.updated_at) || undefined,
        });
        return;
      }

      if (adminClient) {
        const { data: allNovels, error: listErr } = await adminClient
          .from('novels')
          .select('id, user_id, title, novel_slug, updated_at')
          .order('updated_at', { ascending: false });

        if (listErr) {
          res.status(500).json({ error: formatDbErrorMessage(listErr, listErr.message) });
          return;
        }

        const rows = (allNovels || []) as Array<{
          id: string;
          user_id: string;
          title: string;
          novel_slug?: string | null;
          updated_at: number;
        }>;
        const { matched, matchedBy } = matchNovelRow(rows, novel);

        if (!matched) {
          res.status(200).json({ exists: false });
          return;
        }

        const { count, error: cntErr } = await adminClient
          .from('chapters')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', matched.user_id)
          .eq('novel_id', matched.id);

        if (cntErr) {
          res.status(500).json({ error: formatDbErrorMessage(cntErr, cntErr.message) });
          return;
        }

        res.status(200).json({
          exists: true,
          matchedBy,
          cloudNovelId: matched.id,
          cloudOwnerUserId: matched.user_id,
          cloudTitle: matched.title,
          cloudChapterCount: count ?? 0,
          cloudUpdatedAt: Number(matched.updated_at) || undefined,
        });
        return;
      }
    }

    // ------------------------------------------------------------------
    // 3. UPLOAD IMAGE (Storage if service role exists; validated inline fallback in Postgres mode)
    // ------------------------------------------------------------------
    if (action === 'upload_image') {
      const targetNovelId =
        (body.novelId || 'common').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'common';
      const dataUrl = body.dataUrl?.trim() || '';
      if (!dataUrl) {
        res.status(400).json({ error: 'Thiếu dữ liệu ảnh để tải lên.' });
        return;
      }

      const { buffer, mimeType, ext } = decodeImageDataUrl(dataUrl);
      const ownerUserId =
        body.ownerUserId?.trim() ||
        (pgPool
          ? await resolveDefaultOwnerPg(pgPool)
          : await resolveDefaultOwnerSupabase(adminClient!));

      if (adminClient) {
        await adminClient.storage.createBucket('novel-covers', { public: true }).catch(() => {});
        const safeTag =
          (body.fileName || `img-${Date.now()}`)
            .replace(/[^a-zA-Z0-9_.-]/g, '')
            .slice(0, 60) || `img-${Date.now()}`;
        const objectPath = `${ownerUserId}/${targetNovelId}/${safeTag}.${ext}`;

        const { error: uploadErr } = await adminClient.storage
          .from('novel-covers')
          .upload(objectPath, buffer, {
            contentType: mimeType,
            upsert: true,
          });

        if (!uploadErr) {
          const { data: pubData } = adminClient.storage
            .from('novel-covers')
            .getPublicUrl(objectPath);

          res.status(200).json({
            publicUrl: pubData.publicUrl,
            ownerUserId,
          });
          return;
        }
        if (!pgPool) {
          res.status(500).json({ error: `Lỗi upload ảnh lên Storage: ${uploadErr.message}` });
          return;
        }
      }

      // Direct PostgreSQL mode without Storage service role: preserve optimized validated image inline
      res.status(200).json({
        publicUrl: dataUrl,
        ownerUserId,
        storedInline: true,
      });
      return;
    }

    // ------------------------------------------------------------------
    // 3A. INSPECT DIFF (metadata-only manifest for smart incremental sync)
    // ------------------------------------------------------------------
    if (action === 'inspect_diff') {
      const targetNovel = body.novel && body.novel.id && body.novel.title ? body.novel : null;
      const includeGlossary = Boolean(body.includeGlossary);

      if (pgPool) {
        const novelsRes = await pgPool.query<{
          id: string;
          user_id: string;
          title: string;
          chinese_title: string | null;
          author: string | null;
          realm_tag: string | null;
          synopsis: string | null;
          cover_image: string | null;
          novel_slug: string | null;
          source_url: string | null;
          is_published: boolean | null;
          updated_at: string | number;
        }>(
          `select id, user_id, title, chinese_title, author, realm_tag, synopsis,
                  cover_image, novel_slug, source_url, is_published, updated_at
           from public.novels
           order by updated_at desc`
        );

        const formatNovel = (r: (typeof novelsRes.rows)[number]) => ({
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
        });

        if (targetNovel) {
          const { matched, matchedBy } = matchNovelRow(novelsRes.rows, targetNovel);
          if (!matched) {
            res.status(200).json({ exists: false, chapters: [] });
            return;
          }
          const chRes = await pgPool.query<{
            id: string;
            number: number;
            title: string;
            updated_at: string | number;
            raw_len: number;
            translated_len: number;
            revision: number | null;
          }>(
            `select id, number, title, updated_at,
                    coalesce(char_length(raw_text), 0)::int as raw_len,
                    coalesce(char_length(translated_text), 0)::int as translated_len,
                    revision
             from public.chapters
             where user_id = $1::uuid and novel_id = $2
             order by number asc, id asc`,
            [matched.user_id, matched.id]
          );
          res.status(200).json({
            exists: true,
            matchedBy,
            novel: formatNovel(matched),
            chapters: chRes.rows.map((c) => ({
              id: c.id,
              number: Number(c.number) || 0,
              title: c.title || '',
              updatedAt: Number(c.updated_at) || 0,
              rawLen: Number(c.raw_len) || 0,
              translatedLen: Number(c.translated_len) || 0,
              revision: typeof c.revision === 'number' ? c.revision : undefined,
            })),
          });
          return;
        }

        // Workspace-wide metadata-only manifest
        const allChRes = await pgPool.query<{
          novel_id: string;
          user_id: string;
          id: string;
          number: number;
          title: string;
          updated_at: string | number;
          raw_len: number;
          translated_len: number;
          revision: number | null;
        }>(
          `select novel_id, user_id, id, number, title, updated_at,
                  coalesce(char_length(raw_text), 0)::int as raw_len,
                  coalesce(char_length(translated_text), 0)::int as translated_len,
                  revision
           from public.chapters
           order by novel_id asc, number asc, id asc`
        );

        const chaptersByNovelKey: Record<
          string,
          Array<{
            id: string;
            number: number;
            title: string;
            updatedAt: number;
            rawLen: number;
            translatedLen: number;
            revision?: number;
          }>
        > = {};
        for (const c of allChRes.rows) {
          const key = `${c.user_id}::${c.novel_id}`;
          if (!chaptersByNovelKey[key]) chaptersByNovelKey[key] = [];
          chaptersByNovelKey[key].push({
            id: c.id,
            number: Number(c.number) || 0,
            title: c.title || '',
            updatedAt: Number(c.updated_at) || 0,
            rawLen: Number(c.raw_len) || 0,
            translatedLen: Number(c.translated_len) || 0,
            revision: typeof c.revision === 'number' ? c.revision : undefined,
          });
        }

        let glossaryRows: Array<{
          id: string;
          novelId: string | null;
          hanzi: string;
          vietnamese: string;
          category: string;
          updatedAt: number;
        }> = [];
        if (includeGlossary) {
          const gRes = await pgPool.query<{
            id: string;
            novel_id: string | null;
            hanzi: string;
            vietnamese: string;
            category: string | null;
            updated_at: string | number | null;
          }>(
            `select id, novel_id, hanzi, vietnamese, category, updated_at
             from public.glossary_entries`
          );
          glossaryRows = gRes.rows.map((g) => ({
            id: g.id,
            novelId: g.novel_id || null,
            hanzi: g.hanzi,
            vietnamese: g.vietnamese,
            category: g.category || 'Khác',
            updatedAt: Number(g.updated_at) || 0,
          }));
        }

        res.status(200).json({
          novels: novelsRes.rows.map(formatNovel),
          chaptersByNovelKey,
          glossary: glossaryRows,
          supportsContentLength: true,
        });
        return;
      }

      if (adminClient) {
        const { data: allNovels, error: nErr } = await adminClient
          .from('novels')
          .select(
            'id, user_id, title, chinese_title, author, realm_tag, synopsis, cover_image, novel_slug, source_url, is_published, updated_at'
          )
          .order('updated_at', { ascending: false });
        if (nErr) {
          res.status(500).json({ error: formatDbErrorMessage(nErr, nErr.message) });
          return;
        }
        const rows = (allNovels || []) as Array<{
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
          updated_at: number | string | null;
        }>;
        const formatNovel = (r: (typeof rows)[number]) => ({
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
        });

        const fetchChaptersPaged = async (userId?: string, novelId?: string) => {
          const out: Array<{
            novel_id: string;
            user_id: string;
            id: string;
            number: number;
            title: string;
            updated_at: number | string | null;
          }> = [];
          let from = 0;
          const pageSize = 1000;
          while (true) {
            let q = adminClient
              .from('chapters')
              .select('novel_id, user_id, id, number, title, updated_at')
              .order('number', { ascending: true })
              .order('id', { ascending: true })
              .range(from, from + pageSize - 1);
            if (userId) q = q.eq('user_id', userId);
            if (novelId) q = q.eq('novel_id', novelId);
            const { data, error } = await q;
            if (error) throw new Error(error.message);
            const batch = (data || []) as typeof out;
            out.push(...batch);
            if (batch.length < pageSize) break;
            from += pageSize;
          }
          return out;
        };

        if (targetNovel) {
          const { matched, matchedBy } = matchNovelRow(rows, targetNovel);
          if (!matched) {
            res.status(200).json({ exists: false, chapters: [] });
            return;
          }
          const fullMatched =
            rows.find((r) => r.user_id === matched.user_id && r.id === matched.id) || rows[0];
          const chRows = await fetchChaptersPaged(matched.user_id, matched.id);
          res.status(200).json({
            exists: true,
            matchedBy,
            novel: formatNovel(fullMatched),
            chapters: chRows.map((c) => ({
              id: c.id,
              number: Number(c.number) || 0,
              title: c.title || '',
              updatedAt: Number(c.updated_at) || 0,
              rawLen: null,
              translatedLen: null,
            })),
          });
          return;
        }

        const allCh = await fetchChaptersPaged();
        const chaptersByNovelKey: Record<
          string,
          Array<{
            id: string;
            number: number;
            title: string;
            updatedAt: number;
            rawLen: null;
            translatedLen: null;
          }>
        > = {};
        for (const c of allCh) {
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

        let glossaryRows: Array<{
          id: string;
          novelId: string | null;
          hanzi: string;
          vietnamese: string;
          category: string;
          updatedAt: number;
        }> = [];
        if (includeGlossary) {
          const { data: gData } = await adminClient
            .from('glossary_entries')
            .select('id, novel_id, hanzi, vietnamese, category, updated_at');
          glossaryRows = ((gData || []) as Array<{
            id: string;
            novel_id?: string | null;
            hanzi: string;
            vietnamese: string;
            category?: string | null;
            updated_at?: number | string | null;
          }>).map((g) => ({
            id: g.id,
            novelId: g.novel_id || null,
            hanzi: g.hanzi,
            vietnamese: g.vietnamese,
            category: g.category || 'Khác',
            updatedAt: Number(g.updated_at) || 0,
          }));
        }

        res.status(200).json({
          novels: rows.map(formatNovel),
          chaptersByNovelKey,
          glossary: glossaryRows,
          supportsContentLength: false,
        });
        return;
      }

      res.status(501).json({ error: 'SERVER_SYNC_UNAVAILABLE' });
      return;
    }

    // ------------------------------------------------------------------
    // 3B. ENSURE NOVEL EXISTS (lightweight non-destructive parent row creation)
    // ------------------------------------------------------------------
    if (action === 'ensure_novel') {
      const novel = body.novel;
      if (!novel?.id || !novel?.title) {
        res.status(400).json({ error: 'Thiếu thông tin truyện để khởi tạo trên database.' });
        return;
      }
      const now = Date.now();
      const requestedId = novel.id.trim();
      const cleanSlug = novel.novelSlug?.trim() || null;

      if (pgPool) {
        const ownerUserId =
          body.ownerUserId?.trim() ||
          body.targetOwnerUserId?.trim() ||
          (await resolveDefaultOwnerPg(pgPool));
        let targetNovelId = requestedId;
        let created = false;
        const client = await pgPool.connect();
        try {
          const byId = await client.query<{ id: string }>(
            `select id from public.novels where user_id = $1::uuid and id = $2 limit 1`,
            [ownerUserId, requestedId]
          );
          if (byId.rows[0]?.id) {
            targetNovelId = byId.rows[0].id;
          } else {
            if (cleanSlug) {
              const bySlug = await client.query<{ id: string }>(
                `select id from public.novels where user_id = $1::uuid and novel_slug = $2 order by updated_at desc limit 1`,
                [ownerUserId, cleanSlug]
              );
              if (bySlug.rows[0]?.id) {
                targetNovelId = bySlug.rows[0].id;
              }
            }
            if (targetNovelId === requestedId) {
              const ins = await client.query(
                `insert into public.novels (
                   id, user_id, title, chinese_title, author, realm_tag, synopsis,
                   novel_slug, source_url, source_table, is_published, updated_at
                 )
                 values ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
                 on conflict (user_id, id) do nothing`,
                [
                  targetNovelId,
                  ownerUserId,
                  novel.title,
                  novel.chineseTitle || '',
                  novel.author || '',
                  novel.realmTag || 'Tiên Hiệp',
                  novel.synopsis || '',
                  cleanSlug,
                  novel.sourceUrl || null,
                  cleanSlug ? 'chapter_raw' : 'manual',
                  novel.isPublished ?? true,
                  novel.updatedAt || now,
                ]
              );
              created = (ins.rowCount || 0) > 0;
            }
          }
        } finally {
          client.release();
        }
        res.status(200).json({ targetNovelId, ownerUserId, created, syncedAt: now });
        return;
      }

      if (adminClient) {
        const ownerUserId =
          body.ownerUserId?.trim() ||
          body.targetOwnerUserId?.trim() ||
          (await resolveDefaultOwnerSupabase(adminClient));
        let targetNovelId = requestedId;
        let created = false;

        const { data: byId, error: byIdErr } = await adminClient
          .from('novels')
          .select('id')
          .eq('user_id', ownerUserId)
          .eq('id', requestedId)
          .maybeSingle();
        if (byIdErr) {
          res.status(500).json({
            error: `Lỗi kiểm tra truyện: ${formatDbErrorMessage(byIdErr, byIdErr.message)}`,
          });
          return;
        }
        if (byId?.id) {
          targetNovelId = String(byId.id);
        } else {
          if (cleanSlug) {
            const { data: bySlug } = await adminClient
              .from('novels')
              .select('id')
              .eq('user_id', ownerUserId)
              .eq('novel_slug', cleanSlug)
              .order('updated_at', { ascending: false })
              .limit(1)
              .maybeSingle();
            if (bySlug?.id) {
              targetNovelId = String(bySlug.id);
            }
          }
          if (targetNovelId === requestedId) {
            const basePayload = {
              id: targetNovelId,
              user_id: ownerUserId,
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
            };
            const { error: insErr } = await adminClient
              .from('novels')
              .upsert(basePayload, { onConflict: 'user_id,id', ignoreDuplicates: true });
            if (insErr && !isMissingSchemaError(insErr)) {
              res.status(500).json({
                error: `Lỗi khởi tạo truyện trên database: ${formatDbErrorMessage(insErr, insErr.message)}`,
              });
              return;
            }
            created = !insErr;
          }
        }
        res.status(200).json({ targetNovelId, ownerUserId, created, syncedAt: now });
        return;
      }

      res.status(501).json({ error: 'SERVER_SYNC_UNAVAILABLE' });
      return;
    }

    // ------------------------------------------------------------------
    // 4. PREPARE OVERWRITE (Novel metadata + media + clean stale chapters + profile)
    // ------------------------------------------------------------------
    if (action === 'prepare_overwrite') {
      const novel = body.novel;
      if (!novel?.id || !novel?.title) {
        res.status(400).json({ error: 'Thiếu thông tin truyện để đồng bộ.' });
        return;
      }

      const targetNovelId = body.targetCloudNovelId?.trim() || novel.id;
      const now = Date.now();
      const keepIds = Array.isArray(body.keepChapterIds) ? body.keepChapterIds : [];

      if (pgPool) {
        const ownerUserId =
          body.targetOwnerUserId?.trim() || (await resolveDefaultOwnerPg(pgPool));
        const client = await pgPool.connect();
        let chaptersDeleted = 0;

        try {
          await client.query('begin');

          await client.query(
            `insert into public.novels (
               id, user_id, title, chinese_title, author, realm_tag, synopsis,
               cover_image, cover_width, cover_height, novel_slug, source_url,
               source_table, is_published, updated_at
             )
             values ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
             on conflict (user_id, id) do update set
               title = excluded.title,
               chinese_title = excluded.chinese_title,
               author = excluded.author,
               realm_tag = excluded.realm_tag,
               synopsis = excluded.synopsis,
               cover_image = excluded.cover_image,
               cover_width = excluded.cover_width,
               cover_height = excluded.cover_height,
               novel_slug = excluded.novel_slug,
               source_url = excluded.source_url,
               source_table = excluded.source_table,
               is_published = excluded.is_published,
               updated_at = excluded.updated_at`,
            [
              targetNovelId,
              ownerUserId,
              novel.title,
              novel.chineseTitle || '',
              novel.author || '',
              novel.realmTag || 'Tiên Hiệp',
              novel.synopsis || '',
              novel.coverImage || null,
              typeof novel.coverWidth === 'number' ? novel.coverWidth : null,
              typeof novel.coverHeight === 'number' ? novel.coverHeight : null,
              novel.novelSlug || null,
              novel.sourceUrl || null,
              novel.novelSlug ? 'chapter_raw' : 'manual',
              novel.isPublished ?? true,
              now,
            ]
          );

          if (Array.isArray(novel.media)) {
            await client.query(
              `delete from public.novel_media where user_id = $1::uuid and novel_id = $2`,
              [ownerUserId, targetNovelId]
            );
            const validMedia = novel.media.filter((m) => m?.id && m?.url);
            for (let idx = 0; idx < validMedia.length; idx += 1) {
              const m = validMedia[idx];
              await client.query(
                `insert into public.novel_media (
                   id, novel_id, user_id, image_url, width, height, caption, is_cover, sort_order, created_at
                 )
                 values ($1, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10)
                 on conflict (user_id, novel_id, id) do update set
                   image_url = excluded.image_url,
                   width = excluded.width,
                   height = excluded.height,
                   caption = excluded.caption,
                   is_cover = excluded.is_cover,
                   sort_order = excluded.sort_order`,
                [
                  m.id,
                  targetNovelId,
                  ownerUserId,
                  m.url,
                  typeof m.width === 'number' ? m.width : null,
                  typeof m.height === 'number' ? m.height : null,
                  m.caption || '',
                  Boolean(m.isCover),
                  idx,
                  m.createdAt || now,
                ]
              );
            }
          }

          if (keepIds.length > 0) {
            const delRes = await client.query(
              `delete from public.chapters
               where user_id = $1::uuid
                 and novel_id = $2
                 and not (id = any($3::text[]))`,
              [ownerUserId, targetNovelId, keepIds]
            );
            chaptersDeleted = delRes.rowCount || 0;
          } else {
            const delRes = await client.query(
              `delete from public.chapters
               where user_id = $1::uuid and novel_id = $2`,
              [ownerUserId, targetNovelId]
            );
            chaptersDeleted = delRes.rowCount || 0;
          }

          if (body.novelProfile && typeof body.novelProfile === 'object') {
            await client.query(
              `insert into public.novel_profiles (user_id, novel_id, profile, updated_at)
               values ($1::uuid, $2, $3::jsonb, $4)
               on conflict (user_id, novel_id) do update set
                 profile = excluded.profile,
                 updated_at = excluded.updated_at`,
              [ownerUserId, targetNovelId, JSON.stringify(body.novelProfile), now]
            );
          }

          await client.query('commit');
        } catch (txErr) {
          await client.query('rollback').catch(() => {});
          throw txErr;
        } finally {
          client.release();
        }

        res.status(200).json({
          targetNovelId,
          ownerUserId,
          chaptersDeleted,
          syncedAt: now,
        });
        return;
      }

      if (adminClient) {
        const ownerUserId =
          body.targetOwnerUserId?.trim() || (await resolveDefaultOwnerSupabase(adminClient));

        const baseNovelPayload = {
          id: targetNovelId,
          user_id: ownerUserId,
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
        };

        let { error: novelErr } = await adminClient.from('novels').upsert(
          {
            ...baseNovelPayload,
            cover_width: typeof novel.coverWidth === 'number' ? novel.coverWidth : null,
            cover_height: typeof novel.coverHeight === 'number' ? novel.coverHeight : null,
          },
          { onConflict: 'user_id,id' }
        );
        if (novelErr && isMissingSchemaError(novelErr)) {
          const retry = await adminClient.from('novels').upsert(baseNovelPayload, {
            onConflict: 'user_id,id',
          });
          novelErr = retry.error;
        }
        if (novelErr) {
          res.status(500).json({
            error: `Lỗi ghi bảng novels: ${formatDbErrorMessage(novelErr, novelErr.message)}`,
          });
          return;
        }

        if (Array.isArray(novel.media)) {
          const mediaRows = novel.media
            .filter((m) => m?.id && m?.url)
            .map((m, idx) => ({
              id: m.id,
              novel_id: targetNovelId,
              user_id: ownerUserId,
              image_url: m.url,
              width: typeof m.width === 'number' ? m.width : null,
              height: typeof m.height === 'number' ? m.height : null,
              caption: m.caption || '',
              is_cover: Boolean(m.isCover),
              sort_order: idx,
              created_at: m.createdAt || now,
            }));

          const { error: delMediaErr } = await adminClient
            .from('novel_media')
            .delete()
            .eq('user_id', ownerUserId)
            .eq('novel_id', targetNovelId);

          if (!delMediaErr || !isMissingSchemaError(delMediaErr)) {
            if (mediaRows.length > 0) {
              const { error: insMediaErr } = await adminClient
                .from('novel_media')
                .upsert(mediaRows, { onConflict: 'user_id,novel_id,id' });
              if (insMediaErr && !isMissingSchemaError(insMediaErr)) {
                res.status(500).json({ error: `Lỗi ghi bảng novel_media: ${insMediaErr.message}` });
                return;
              }
            }
          }
        }

        const keepSet = new Set(keepIds);
        const staleIds: string[] = [];
        let from = 0;
        const pageSize = 1000;
        while (true) {
          const { data: idRows, error: idErr } = await adminClient
            .from('chapters')
            .select('id')
            .eq('user_id', ownerUserId)
            .eq('novel_id', targetNovelId)
            .order('id', { ascending: true })
            .range(from, from + pageSize - 1);

          if (idErr) {
            res.status(500).json({ error: `Lỗi kiểm tra chương cũ: ${idErr.message}` });
            return;
          }
          const batch = (idRows || []) as Array<{ id: string }>;
          for (const row of batch) {
            if (!keepSet.has(row.id)) staleIds.push(row.id);
          }
          if (batch.length < pageSize) break;
          from += pageSize;
        }

        let chaptersDeleted = 0;
        for (let i = 0; i < staleIds.length; i += 100) {
          const slice = staleIds.slice(i, i + 100);
          const { error: delErr } = await adminClient
            .from('chapters')
            .delete()
            .eq('user_id', ownerUserId)
            .eq('novel_id', targetNovelId)
            .in('id', slice);
          if (delErr) {
            res.status(500).json({ error: `Lỗi xóa chương cũ: ${delErr.message}` });
            return;
          }
          chaptersDeleted += slice.length;
        }

        if (body.novelProfile && typeof body.novelProfile === 'object') {
          await adminClient.from('novel_profiles').upsert(
            {
              user_id: ownerUserId,
              novel_id: targetNovelId,
              profile: body.novelProfile,
              updated_at: now,
            },
            { onConflict: 'user_id,novel_id' }
          );
        }

        res.status(200).json({
          targetNovelId,
          ownerUserId,
          chaptersDeleted,
          syncedAt: now,
        });
        return;
      }
    }

    // ------------------------------------------------------------------
    // 5. UPSERT CHAPTERS IN CHUNKS
    // ------------------------------------------------------------------
    if (action === 'upsert_chapters') {
      const targetNovelId = body.novelId?.trim();
      const ownerUserId = body.ownerUserId?.trim() || DEFAULT_WORKSPACE_USER_ID;
      const chapters = Array.isArray(body.chapters) ? body.chapters : [];
      const allowEmptyOverwrite = Boolean(body.allowEmptyOverwrite);
      const deltaMode = Boolean(body.deltaMode);
      const forceOverwrite = Boolean(body.forceOverwrite);
      if (!targetNovelId) {
        res.status(400).json({ error: 'Thiếu novelId.' });
        return;
      }

      const now = Date.now();
      const syncedChapterIds: string[] = [];
      const conflictChapterIds: string[] = [];
      const conflictDetails: Record<
        string,
        { cloudUpdatedAt: number; cloudLen: number; localLen: number; cloudTitle: string }
      > = {};
      const normalizeForCompare = (v?: string | null) => (v || '').replace(/\r\n/g, '\n').trim();
      let novelCreated = false;
      const novelMeta = body.novel && body.novel.title ? body.novel : null;

      if (pgPool && chapters.length > 0) {
        const client = await pgPool.connect();
        try {
          await client.query('begin');
          if (novelMeta) {
            const cleanSlug = novelMeta.novelSlug?.trim() || body.novelSlug?.trim() || null;
            const ensureRes = await client.query(
              `insert into public.novels (
                 id, user_id, title, chinese_title, author, realm_tag, synopsis,
                 novel_slug, source_url, source_table, is_published, updated_at
               )
               values ($1, $2::uuid, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
               on conflict (user_id, id) do nothing`,
              [
                targetNovelId,
                ownerUserId,
                novelMeta.title,
                novelMeta.chineseTitle || '',
                novelMeta.author || '',
                novelMeta.realmTag || 'Tiên Hiệp',
                novelMeta.synopsis || '',
                cleanSlug,
                novelMeta.sourceUrl || null,
                cleanSlug ? 'chapter_raw' : 'manual',
                novelMeta.isPublished ?? true,
                novelMeta.updatedAt || now,
              ]
            );
            novelCreated = (ensureRes.rowCount || 0) > 0;
          }
          for (const ch of chapters) {
            const fields = ch.fields || (deltaMode ? 'translated' : 'both');
            if (deltaMode && fields === 'translated') {
              const incomingTrans = ch.translatedText || '';
              if (!allowEmptyOverwrite && !incomingTrans.trim()) {
                syncedChapterIds.push(ch.id);
                continue;
              }
              if (!forceOverwrite && typeof ch.baseUpdatedAt === 'number' && ch.baseUpdatedAt > 0) {
                const existingRes = await client.query<{
                  updated_at: string | number;
                  title: string | null;
                  translated_text: string | null;
                }>(
                  `select updated_at, title, translated_text
                   from public.chapters
                   where user_id = $1::uuid and novel_id = $2 and id = $3`,
                  [ownerUserId, targetNovelId, ch.id]
                );
                const row = existingRes.rows[0];
                if (row) {
                  const cloudTs = Number(row.updated_at) || 0;
                  if (cloudTs > ch.baseUpdatedAt + 1000) {
                    const cloudTrans = normalizeForCompare(row.translated_text);
                    const localTrans = normalizeForCompare(incomingTrans);
                    const cloudTitle = (row.title || '').trim();
                    const localTitle = (ch.title || '').trim();
                    const sameContent =
                      cloudTrans === localTrans && (!localTitle || localTitle === cloudTitle);
                    if (sameContent) {
                      syncedChapterIds.push(ch.id);
                      continue;
                    }
                    conflictChapterIds.push(ch.id);
                    conflictDetails[ch.id] = {
                      cloudUpdatedAt: cloudTs,
                      cloudLen: (row.translated_text || '').length,
                      localLen: incomingTrans.length,
                      cloudTitle,
                    };
                    continue;
                  }
                }
              }
              const updRes = await client.query(
                `update public.chapters
                 set title = coalesce(nullif($4, ''), title),
                     translated_text = $5,
                     translation_status = case when length(trim($5)) > 0 then 'draft' else translation_status end,
                     revision = coalesce(revision, 1) + 1,
                     updated_at = $6
                 where user_id = $1::uuid and novel_id = $2 and id = $3`,
                [
                  ownerUserId,
                  targetNovelId,
                  ch.id,
                  ch.title || '',
                  incomingTrans,
                  forceOverwrite ? Math.max(ch.updatedAt || now, now) : ch.updatedAt || now,
                ]
              );
              if ((updRes.rowCount || 0) > 0) {
                syncedChapterIds.push(ch.id);
                continue;
              }
            }

            const incomingRaw = ch.rawText || '';
            const incomingTrans = ch.translatedText || '';
            await client.query(
              `insert into public.chapters (
                 id, novel_id, user_id, number, title, raw_text, translated_text,
                 novel_slug, chapter_index, raw_chapter_id, source_url, translation_status, revision, updated_at
               )
               values ($1, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10, $11, $12, 1, $13)
               on conflict (user_id, novel_id, id) do update set
                 number = excluded.number,
                 title = excluded.title,
                 raw_text = case
                   when $14::text = 'translated' and length(trim(excluded.raw_text)) = 0 then public.chapters.raw_text
                   else excluded.raw_text
                 end,
                 translated_text = case
                   when not $15::boolean and length(trim(excluded.translated_text)) = 0 and length(trim(public.chapters.translated_text)) > 0
                     then public.chapters.translated_text
                   when $14::text = 'raw' then public.chapters.translated_text
                   else excluded.translated_text
                 end,
                 novel_slug = coalesce(excluded.novel_slug, public.chapters.novel_slug),
                 chapter_index = excluded.chapter_index,
                 raw_chapter_id = coalesce(excluded.raw_chapter_id, public.chapters.raw_chapter_id),
                 source_url = coalesce(excluded.source_url, public.chapters.source_url),
                 translation_status = case
                   when length(trim(excluded.translated_text)) > 0 then 'draft'
                   else public.chapters.translation_status
                 end,
                 revision = coalesce(public.chapters.revision, 1) + 1,
                 updated_at = excluded.updated_at`,
              [
                ch.id,
                targetNovelId,
                ownerUserId,
                ch.number,
                ch.title,
                incomingRaw,
                incomingTrans,
                body.novelSlug || null,
                ch.number,
                typeof ch.rawChapterId === 'number' ? ch.rawChapterId : null,
                ch.sourceUrl || null,
                incomingTrans.trim() ? 'draft' : 'raw',
                ch.updatedAt || now,
                fields,
                allowEmptyOverwrite,
              ]
            );
            syncedChapterIds.push(ch.id);
          }
          await client.query('commit');
        } catch (txErr) {
          await client.query('rollback').catch(() => {});
          throw txErr;
        } finally {
          client.release();
        }
        res.status(200).json({
          upserted: syncedChapterIds.length,
          syncedChapterIds,
          conflictChapterIds,
          ...(Object.keys(conflictDetails).length > 0 ? { conflictDetails } : {}),
          ...(novelCreated ? { novelCreated: true, resolvedNovelId: targetNovelId } : {}),
        });
        return;
      }

      if (adminClient) {
        if (novelMeta && chapters.length > 0) {
          const { data: existingNovel } = await adminClient
            .from('novels')
            .select('id')
            .eq('user_id', ownerUserId)
            .eq('id', targetNovelId)
            .maybeSingle();
          if (!existingNovel?.id) {
            const cleanSlug = novelMeta.novelSlug?.trim() || body.novelSlug?.trim() || null;
            const { error: ensureErr } = await adminClient.from('novels').upsert(
              {
                id: targetNovelId,
                user_id: ownerUserId,
                title: novelMeta.title,
                chinese_title: novelMeta.chineseTitle || '',
                author: novelMeta.author || '',
                realm_tag: novelMeta.realmTag || 'Tiên Hiệp',
                synopsis: novelMeta.synopsis || '',
                novel_slug: cleanSlug,
                source_url: novelMeta.sourceUrl || null,
                source_table: cleanSlug ? 'chapter_raw' : 'manual',
                is_published: novelMeta.isPublished ?? true,
                updated_at: novelMeta.updatedAt || now,
              },
              { onConflict: 'user_id,id', ignoreDuplicates: true }
            );
            if (ensureErr) {
              res.status(500).json({
                error: `Lỗi khởi tạo truyện trên database: ${formatDbErrorMessage(ensureErr, ensureErr.message)}`,
              });
              return;
            }
            novelCreated = true;
          }
        }
        if (deltaMode) {
          for (const ch of chapters) {
            const fields = ch.fields || 'translated';
            if (fields === 'translated') {
              const incomingTrans = ch.translatedText || '';
              if (!allowEmptyOverwrite && !incomingTrans.trim()) {
                syncedChapterIds.push(ch.id);
                continue;
              }
              const { data: existingRow, error: readErr } = await adminClient
                .from('chapters')
                .select('id, updated_at, title, translated_text')
                .eq('user_id', ownerUserId)
                .eq('novel_id', targetNovelId)
                .eq('id', ch.id)
                .maybeSingle();
              if (readErr) {
                res.status(500).json({ error: `Lỗi kiểm tra chương: ${readErr.message}` });
                return;
              }
              if (existingRow) {
                const cloudTs = Number(existingRow.updated_at) || 0;
                if (
                  !forceOverwrite &&
                  typeof ch.baseUpdatedAt === 'number' &&
                  ch.baseUpdatedAt > 0 &&
                  cloudTs > ch.baseUpdatedAt + 1000
                ) {
                  const row = existingRow as {
                    title?: string | null;
                    translated_text?: string | null;
                  };
                  const cloudTrans = normalizeForCompare(row.translated_text);
                  const localTrans = normalizeForCompare(incomingTrans);
                  const cloudTitle = (row.title || '').trim();
                  const localTitle = (ch.title || '').trim();
                  const sameContent =
                    cloudTrans === localTrans && (!localTitle || localTitle === cloudTitle);
                  if (sameContent) {
                    syncedChapterIds.push(ch.id);
                    continue;
                  }
                  conflictChapterIds.push(ch.id);
                  conflictDetails[ch.id] = {
                    cloudUpdatedAt: cloudTs,
                    cloudLen: (row.translated_text || '').length,
                    localLen: incomingTrans.length,
                    cloudTitle,
                  };
                  continue;
                }
                const { error: updErr } = await adminClient
                  .from('chapters')
                  .update({
                    ...(ch.title ? { title: ch.title } : {}),
                    translated_text: incomingTrans,
                    updated_at: forceOverwrite ? Math.max(ch.updatedAt || now, now) : ch.updatedAt || now,
                  })
                  .eq('user_id', ownerUserId)
                  .eq('novel_id', targetNovelId)
                  .eq('id', ch.id);
                if (updErr) {
                  res.status(500).json({ error: `Lỗi cập nhật bản dịch: ${updErr.message}` });
                  return;
                }
                syncedChapterIds.push(ch.id);
                continue;
              }
            }

            const includeRawOnUpsert =
              ch.rawText !== undefined && (fields !== 'translated' || ch.rawText.trim().length > 0);
            const { error: upErr } = await adminClient.from('chapters').upsert(
              {
                id: ch.id,
                novel_id: targetNovelId,
                user_id: ownerUserId,
                number: ch.number,
                title: ch.title,
                ...(includeRawOnUpsert ? { raw_text: ch.rawText } : {}),
                ...(ch.translatedText !== undefined ? { translated_text: ch.translatedText } : {}),
                novel_slug: body.novelSlug || null,
                chapter_index: ch.number,
                raw_chapter_id: typeof ch.rawChapterId === 'number' ? ch.rawChapterId : null,
                source_url: ch.sourceUrl || null,
                updated_at: ch.updatedAt || now,
              },
              { onConflict: 'user_id,novel_id,id' }
            );
            if (upErr) {
              res.status(500).json({ error: `Lỗi ghi chương: ${upErr.message}` });
              return;
            }
            syncedChapterIds.push(ch.id);
          }

          res.status(200).json({
            upserted: syncedChapterIds.length,
            syncedChapterIds,
            conflictChapterIds,
            ...(Object.keys(conflictDetails).length > 0 ? { conflictDetails } : {}),
            ...(novelCreated ? { novelCreated: true, resolvedNovelId: targetNovelId } : {}),
          });
          return;
        }

        const rows = chapters.map((ch) => ({
          id: ch.id,
          novel_id: targetNovelId,
          user_id: ownerUserId,
          number: ch.number,
          title: ch.title,
          raw_text: ch.rawText || '',
          translated_text: ch.translatedText || '',
          novel_slug: body.novelSlug || null,
          chapter_index: ch.number,
          raw_chapter_id: typeof ch.rawChapterId === 'number' ? ch.rawChapterId : null,
          source_url: ch.sourceUrl || null,
          updated_at: ch.updatedAt || now,
        }));

        if (rows.length > 0) {
          const { error: chErr } = await adminClient.from('chapters').upsert(rows, {
            onConflict: 'user_id,novel_id,id',
          });
          if (chErr) {
            res.status(500).json({ error: `Lỗi ghi chương: ${chErr.message}` });
            return;
          }
        }
        res.status(200).json({
          upserted: rows.length,
          syncedChapterIds: rows.map((r) => r.id),
          conflictChapterIds: [],
        });
        return;
      }

      res.status(200).json({ upserted: 0, syncedChapterIds: [], conflictChapterIds: [] });
      return;
    }

    // ------------------------------------------------------------------
    // 6. SYNC WORKSPACE METADATA (Glossary, Profiles, Reading Progress, Preferences)
    // ------------------------------------------------------------------
    if (action === 'sync_workspace_meta') {
      const now = Date.now();
      const glossaryItems = Array.isArray(body.glossary) ? body.glossary : [];
      const profilesMap =
        body.novelProfiles && typeof body.novelProfiles === 'object' ? body.novelProfiles : {};
      const progressMap =
        body.readingProgress && typeof body.readingProgress === 'object' ? body.readingProgress : {};

      if (pgPool) {
        const ownerUserId =
          body.ownerUserId?.trim() || (await resolveDefaultOwnerPg(pgPool));
        const client = await pgPool.connect();
        try {
          await client.query('begin');

          for (const g of glossaryItems) {
            const cleanHanzi = (g.hanzi || '').trim();
            const cleanViet = (g.vietnamese || '').trim();
            if (!cleanHanzi || !cleanViet) continue;
            await client.query(
              `insert into public.glossary_entries (
                 id, user_id, novel_id, hanzi, vietnamese, category, updated_at
               )
               values ($1, $2::uuid, $3, $4, $5, $6, $7)
               on conflict (user_id, id) do update set
                 novel_id = excluded.novel_id,
                 hanzi = excluded.hanzi,
                 vietnamese = excluded.vietnamese,
                 category = excluded.category,
                 updated_at = excluded.updated_at`,
              [
                g.id,
                ownerUserId,
                g.novelId || null,
                cleanHanzi,
                cleanViet,
                g.category || 'Khác',
                now,
              ]
            );
          }

          for (const [novelId, profile] of Object.entries(profilesMap)) {
            if (!novelId || !profile) continue;
            await client.query(
              `insert into public.novel_profiles (user_id, novel_id, profile, updated_at)
               values ($1::uuid, $2, $3::jsonb, $4)
               on conflict (user_id, novel_id) do update set
                 profile = excluded.profile,
                 updated_at = excluded.updated_at`,
              [ownerUserId, novelId, JSON.stringify(profile), now]
            );
          }

          for (const [novelId, progress] of Object.entries(progressMap)) {
            if (!novelId || !progress) continue;
            await client.query(
              `insert into public.reading_progress (user_id, novel_id, progress, updated_at)
               values ($1::uuid, $2, $3::jsonb, $4)
               on conflict (user_id, novel_id) do update set
                 progress = excluded.progress,
                 updated_at = excluded.updated_at`,
              [ownerUserId, novelId, JSON.stringify(progress), now]
            );
          }

          await client.query(
            `insert into public.user_preferences (
               user_id, reader_settings, batch_checkpoint, is_dark, updated_at
             )
             values ($1::uuid, $2::jsonb, $3::jsonb, $4, $5)
             on conflict (user_id) do update set
               reader_settings = excluded.reader_settings,
               batch_checkpoint = excluded.batch_checkpoint,
               is_dark = excluded.is_dark,
               updated_at = excluded.updated_at`,
            [
              ownerUserId,
              body.readerSettings ? JSON.stringify(body.readerSettings) : null,
              body.batchCheckpoint ? JSON.stringify(body.batchCheckpoint) : null,
              Boolean(body.isDark),
              now,
            ]
          );

          await client.query('commit');
        } catch (txErr) {
          await client.query('rollback').catch(() => {});
          throw txErr;
        } finally {
          client.release();
        }

        res.status(200).json({ glossaryUploaded: glossaryItems.length, syncedAt: now });
        return;
      }

      if (adminClient) {
        const ownerUserId =
          body.ownerUserId?.trim() || (await resolveDefaultOwnerSupabase(adminClient));

        const glossaryRows = glossaryItems
          .filter((g) => g.hanzi?.trim() && g.vietnamese?.trim())
          .map((g) => ({
            id: g.id,
            user_id: ownerUserId,
            novel_id: g.novelId || null,
            hanzi: g.hanzi.trim(),
            vietnamese: g.vietnamese.trim(),
            category: g.category || 'Khác',
            updated_at: now,
          }));
        for (let i = 0; i < glossaryRows.length; i += 100) {
          const { error } = await adminClient
            .from('glossary_entries')
            .upsert(glossaryRows.slice(i, i + 100), { onConflict: 'user_id,id' });
          if (error) {
            res.status(500).json({ error: `Lỗi đồng bộ từ điển: ${error.message}` });
            return;
          }
        }

        const profileRows = Object.entries(profilesMap).map(([novelId, profile]) => ({
          user_id: ownerUserId,
          novel_id: novelId,
          profile,
          updated_at: now,
        }));
        if (profileRows.length > 0) {
          const { error } = await adminClient
            .from('novel_profiles')
            .upsert(profileRows, { onConflict: 'user_id,novel_id' });
          if (error) {
            res.status(500).json({ error: `Lỗi đồng bộ văn phong: ${error.message}` });
            return;
          }
        }

        const progressRows = Object.entries(progressMap).map(([novelId, progress]) => ({
          user_id: ownerUserId,
          novel_id: novelId,
          progress,
          updated_at: now,
        }));
        if (progressRows.length > 0) {
          const { error } = await adminClient
            .from('reading_progress')
            .upsert(progressRows, { onConflict: 'user_id,novel_id' });
          if (error) {
            res.status(500).json({ error: `Lỗi đồng bộ tiến độ đọc: ${error.message}` });
            return;
          }
        }

        const { error: prefsErr } = await adminClient.from('user_preferences').upsert(
          {
            user_id: ownerUserId,
            reader_settings: body.readerSettings ?? null,
            batch_checkpoint: body.batchCheckpoint ?? null,
            is_dark: Boolean(body.isDark),
            updated_at: now,
          },
          { onConflict: 'user_id' }
        );
        if (prefsErr) {
          res.status(500).json({ error: `Lỗi đồng bộ tùy chọn giao diện: ${prefsErr.message}` });
          return;
        }

        res.status(200).json({ glossaryUploaded: glossaryRows.length, syncedAt: now });
        return;
      }
    }

    // ------------------------------------------------------------------
    // 7. AUTO-SYNC MUTATIONS (update_novel_meta, delete_novel, delete_chapter, sync_glossary, delete_glossary)
    // ------------------------------------------------------------------
    if (action === 'update_novel_meta') {
      const novelId = body.novelId?.trim() || body.novel?.id?.trim();
      const nextTitle = typeof body.novel?.title === 'string' ? body.novel.title.trim() : '';
      const nextChineseTitle =
        typeof body.novel?.chineseTitle === 'string' ? body.novel.chineseTitle.trim() : undefined;
      const hasCoverField = Boolean(
        body.novel && Object.prototype.hasOwnProperty.call(body.novel, 'coverImage')
      );
      const hasMediaField = Array.isArray(body.novel?.media);
      const nextAuthor =
        typeof body.novel?.author === 'string' ? body.novel.author : undefined;
      const nextRealmTag =
        typeof body.novel?.realmTag === 'string' ? body.novel.realmTag : undefined;
      const nextSynopsis =
        typeof body.novel?.synopsis === 'string' ? body.novel.synopsis : undefined;
      const hasNovelSlug = Boolean(
        body.novel && Object.prototype.hasOwnProperty.call(body.novel, 'novelSlug')
      );
      const hasSourceUrl = Boolean(
        body.novel && Object.prototype.hasOwnProperty.call(body.novel, 'sourceUrl')
      );
      const hasPublished = Boolean(
        body.novel && Object.prototype.hasOwnProperty.call(body.novel, 'isPublished')
      );
      const hasAnyMetaPatch =
        Boolean(nextTitle) ||
        nextChineseTitle !== undefined ||
        nextAuthor !== undefined ||
        nextRealmTag !== undefined ||
        nextSynopsis !== undefined ||
        hasNovelSlug ||
        hasSourceUrl ||
        hasPublished ||
        hasCoverField ||
        hasMediaField;
      const ownerUserId =
        body.ownerUserId?.trim() ||
        (pgPool ? await resolveDefaultOwnerPg(pgPool) : DEFAULT_WORKSPACE_USER_ID);

      if (!novelId || !hasAnyMetaPatch) {
        res.status(400).json({ error: 'Thiếu novelId hoặc dữ liệu cần cập nhật.' });
        return;
      }

      const now = Date.now();
      if (pgPool) {
        const client = await pgPool.connect();
        try {
          await client.query('begin');
          const sets: string[] = ['updated_at = $1'];
          const params: unknown[] = [now];
          let idx = 2;

          if (nextTitle) {
            sets.push(`title = $${idx++}`);
            params.push(nextTitle);
          }
          if (nextChineseTitle !== undefined) {
            sets.push(`chinese_title = $${idx++}`);
            params.push(nextChineseTitle);
          }
          if (nextAuthor !== undefined) {
            sets.push(`author = $${idx++}`);
            params.push(nextAuthor);
          }
          if (nextRealmTag !== undefined) {
            sets.push(`realm_tag = $${idx++}`);
            params.push(nextRealmTag);
          }
          if (nextSynopsis !== undefined) {
            sets.push(`synopsis = $${idx++}`);
            params.push(nextSynopsis);
          }
          if (hasNovelSlug) {
            sets.push(`novel_slug = $${idx++}`);
            params.push(body.novel?.novelSlug || null);
          }
          if (hasSourceUrl) {
            sets.push(`source_url = $${idx++}`);
            params.push(body.novel?.sourceUrl || null);
          }
          if (hasPublished) {
            sets.push(`is_published = $${idx++}`);
            params.push(Boolean(body.novel?.isPublished));
          }
          if (hasCoverField) {
            sets.push(`cover_image = $${idx++}`);
            params.push(body.novel?.coverImage || null);
            sets.push(`cover_width = $${idx++}`);
            params.push(
              typeof body.novel?.coverWidth === 'number' ? body.novel.coverWidth : null
            );
            sets.push(`cover_height = $${idx++}`);
            params.push(
              typeof body.novel?.coverHeight === 'number' ? body.novel.coverHeight : null
            );
          }

          params.push(novelId);
          await client.query(
            `update public.novels set ${sets.join(', ')} where id = $${idx}`,
            params
          );

          if (hasMediaField && body.novel?.media) {
            await client.query(
              `delete from public.novel_media where user_id = $1::uuid and novel_id = $2`,
              [ownerUserId, novelId]
            );
            const validMedia = body.novel.media.filter((m) => m?.id && m?.url);
            for (let mIdx = 0; mIdx < validMedia.length; mIdx += 1) {
              const m = validMedia[mIdx];
              await client.query(
                `insert into public.novel_media (
                   id, novel_id, user_id, image_url, width, height, caption, is_cover, sort_order, created_at
                 )
                 values ($1, $2, $3::uuid, $4, $5, $6, $7, $8, $9, $10)
                 on conflict (user_id, novel_id, id) do update set
                   image_url = excluded.image_url,
                   width = excluded.width,
                   height = excluded.height,
                   caption = excluded.caption,
                   is_cover = excluded.is_cover,
                   sort_order = excluded.sort_order`,
                [
                  m.id,
                  novelId,
                  ownerUserId,
                  m.url,
                  typeof m.width === 'number' ? m.width : null,
                  typeof m.height === 'number' ? m.height : null,
                  m.caption || '',
                  Boolean(m.isCover),
                  mIdx,
                  m.createdAt || now,
                ]
              );
            }
          }
          await client.query('commit');
        } catch (txErr) {
          await client.query('rollback').catch(() => {});
          throw txErr;
        } finally {
          client.release();
        }
      } else if (adminClient) {
        const patch: Record<string, unknown> = { updated_at: now };
        if (nextTitle) patch.title = nextTitle;
        if (nextChineseTitle !== undefined) patch.chinese_title = nextChineseTitle;
        if (nextAuthor !== undefined) patch.author = nextAuthor;
        if (nextRealmTag !== undefined) patch.realm_tag = nextRealmTag;
        if (nextSynopsis !== undefined) patch.synopsis = nextSynopsis;
        if (hasNovelSlug) patch.novel_slug = body.novel?.novelSlug || null;
        if (hasSourceUrl) patch.source_url = body.novel?.sourceUrl || null;
        if (hasPublished) patch.is_published = Boolean(body.novel?.isPublished);
        if (hasCoverField) {
          patch.cover_image = body.novel?.coverImage || null;
          patch.cover_width =
            typeof body.novel?.coverWidth === 'number' ? body.novel.coverWidth : null;
          patch.cover_height =
            typeof body.novel?.coverHeight === 'number' ? body.novel.coverHeight : null;
        }
        const { error } = await adminClient.from('novels').update(patch).eq('id', novelId);
        if (error) {
          res.status(500).json({ error: `Lỗi cập nhật truyện: ${error.message}` });
          return;
        }
        if (hasMediaField && body.novel?.media) {
          await adminClient
            .from('novel_media')
            .delete()
            .eq('user_id', ownerUserId)
            .eq('novel_id', novelId);
          const validMedia = body.novel.media.filter((m) => m?.id && m?.url);
          if (validMedia.length > 0) {
            const mediaRows = validMedia.map((m, mIdx) => ({
              id: m.id,
              novel_id: novelId,
              user_id: ownerUserId,
              image_url: m.url,
              width: typeof m.width === 'number' ? m.width : null,
              height: typeof m.height === 'number' ? m.height : null,
              caption: m.caption || '',
              is_cover: Boolean(m.isCover),
              sort_order: mIdx,
              created_at: m.createdAt || now,
            }));
            const { error: mErr } = await adminClient
              .from('novel_media')
              .upsert(mediaRows, { onConflict: 'user_id,novel_id,id' });
            if (mErr && !isMissingSchemaError(mErr)) {
              res.status(500).json({ error: `Lỗi cập nhật ảnh truyện: ${mErr.message}` });
              return;
            }
          }
        }
      }
      res.status(200).json({ updated: true, ...(nextTitle ? { title: nextTitle } : {}) });
      return;
    }

    if (action === 'delete_novel') {
      const novelId = body.novelId?.trim();
      if (!novelId) {
        res.status(400).json({ error: 'Thiếu novelId.' });
        return;
      }
      if (pgPool) {
        await pgPool.query(`delete from public.novels where id = $1`, [novelId]);
      } else if (adminClient) {
        const { error } = await adminClient.from('novels').delete().eq('id', novelId);
        if (error) {
          res.status(500).json({ error: `Lỗi xóa truyện: ${error.message}` });
          return;
        }
      }
      res.status(200).json({ deleted: true });
      return;
    }

    if (action === 'delete_chapter') {
      const novelId = body.novelId?.trim();
      const chapterId = body.chapterId?.trim();
      if (!novelId || !chapterId) {
        res.status(400).json({ error: 'Thiếu novelId hoặc chapterId.' });
        return;
      }
      if (pgPool) {
        await pgPool.query(
          `delete from public.chapters where novel_id = $1 and id = $2`,
          [novelId, chapterId]
        );
      } else if (adminClient) {
        const { error } = await adminClient
          .from('chapters')
          .delete()
          .eq('novel_id', novelId)
          .eq('id', chapterId);
        if (error) {
          res.status(500).json({ error: `Lỗi xóa chương: ${error.message}` });
          return;
        }
      }
      res.status(200).json({ deleted: true });
      return;
    }

    if (action === 'delete_chapters') {
      const novelId = body.novelId?.trim();
      const rawIds = Array.isArray(body.chapterIds) ? body.chapterIds : [];
      const chapterIds = Array.from(
        new Set(rawIds.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))
      );
      if (!novelId || chapterIds.length === 0) {
        res.status(400).json({ error: 'Thiếu novelId hoặc danh sách chapterIds.' });
        return;
      }
      const chunkSize = 200;
      if (pgPool) {
        for (let idx = 0; idx < chapterIds.length; idx += chunkSize) {
          const batch = chapterIds.slice(idx, idx + chunkSize);
          await pgPool.query(
            `delete from public.chapters where novel_id = $1 and id = any($2::text[])`,
            [novelId, batch]
          );
        }
      } else if (adminClient) {
        for (let idx = 0; idx < chapterIds.length; idx += chunkSize) {
          const batch = chapterIds.slice(idx, idx + chunkSize);
          const { error } = await adminClient
            .from('chapters')
            .delete()
            .eq('novel_id', novelId)
            .in('id', batch);
          if (error) {
            res.status(500).json({ error: `Lỗi xóa lô chương: ${error.message}` });
            return;
          }
        }
      }
      res.status(200).json({ deleted: true, count: chapterIds.length });
      return;
    }

    if (action === 'clear_chapters_field') {
      const novelId = body.novelId?.trim();
      const field = body.field;
      const rawIds = Array.isArray(body.chapterIds) ? body.chapterIds : [];
      const chapterIds = Array.from(
        new Set(rawIds.map((id) => (typeof id === 'string' ? id.trim() : '')).filter(Boolean))
      );
      if (!novelId || chapterIds.length === 0 || (field !== 'raw' && field !== 'translated')) {
        res.status(400).json({ error: 'Thiếu novelId, chapterIds hoặc field hợp lệ (raw/translated).' });
        return;
      }
      const column = field === 'raw' ? 'raw_text' : 'translated_text';
      const now = Date.now();
      const chunkSize = 200;
      if (pgPool) {
        for (let idx = 0; idx < chapterIds.length; idx += chunkSize) {
          const batch = chapterIds.slice(idx, idx + chunkSize);
          await pgPool.query(
            `update public.chapters set ${column} = '', updated_at = $3 where novel_id = $1 and id = any($2::text[])`,
            [novelId, batch, now]
          );
        }
      } else if (adminClient) {
        const patch =
          field === 'raw'
            ? { raw_text: '', updated_at: now }
            : { translated_text: '', updated_at: now };
        for (let idx = 0; idx < chapterIds.length; idx += chunkSize) {
          const batch = chapterIds.slice(idx, idx + chunkSize);
          const { error } = await adminClient
            .from('chapters')
            .update(patch)
            .eq('novel_id', novelId)
            .in('id', batch);
          if (error) {
            res.status(500).json({
              error: `Lỗi xóa ${field === 'raw' ? 'bản Raw' : 'bản dịch'}: ${error.message}`,
            });
            return;
          }
        }
      }
      res.status(200).json({ updated: true, field, count: chapterIds.length });
      return;
    }

    if (action === 'update_chapter_titles') {
      const novelId = body.novelId?.trim();
      const rawItems = Array.isArray(body.chapterTitles) ? body.chapterTitles : [];
      const items = rawItems
        .map((item) => ({
          id: typeof item?.id === 'string' ? item.id.trim() : '',
          title: typeof item?.title === 'string' ? item.title.trim() : '',
        }))
        .filter((item) => item.id && item.title);
      if (!novelId || items.length === 0) {
        res.status(400).json({ error: 'Thiếu novelId hoặc danh sách chapterTitles.' });
        return;
      }
      const now = Date.now();
      if (pgPool) {
        for (const item of items) {
          await pgPool.query(
            `update public.chapters set title = $3, updated_at = $4 where novel_id = $1 and id = $2`,
            [novelId, item.id, item.title, now]
          );
        }
      } else if (adminClient) {
        for (const item of items) {
          const { error } = await adminClient
            .from('chapters')
            .update({ title: item.title, updated_at: now })
            .eq('novel_id', novelId)
            .eq('id', item.id);
          if (error) {
            res.status(500).json({ error: `Lỗi cập nhật tiêu đề chương: ${error.message}` });
            return;
          }
        }
      }
      res.status(200).json({ updated: true, count: items.length });
      return;
    }

    if (action === 'sync_glossary') {
      const entries = Array.isArray(body.glossary) ? body.glossary : [];
      const now = Date.now();
      if (entries.length > 0) {
        if (pgPool) {
          const ownerUserId = await resolveDefaultOwnerPg(pgPool);
          for (const g of entries) {
            if (!g.hanzi?.trim() || !g.vietnamese?.trim()) continue;
            await pgPool.query(
              `insert into public.glossary_entries (
                 id, user_id, novel_id, hanzi, vietnamese, category, updated_at
               )
               values ($1, $2::uuid, $3, $4, $5, $6, $7)
               on conflict (user_id, id) do update set
                 novel_id = excluded.novel_id,
                 hanzi = excluded.hanzi,
                 vietnamese = excluded.vietnamese,
                 category = excluded.category,
                 updated_at = excluded.updated_at`,
              [
                g.id,
                ownerUserId,
                g.novelId || null,
                g.hanzi.trim(),
                g.vietnamese.trim(),
                g.category || 'Khác',
                now,
              ]
            );
          }
        } else if (adminClient) {
          const ownerUserId = await resolveDefaultOwnerSupabase(adminClient);
          const rows = entries.map((g) => ({
            id: g.id,
            user_id: ownerUserId,
            novel_id: g.novelId || null,
            hanzi: g.hanzi.trim(),
            vietnamese: g.vietnamese.trim(),
            category: g.category || 'Khác',
            updated_at: now,
          }));
          const { error } = await adminClient
            .from('glossary_entries')
            .upsert(rows, { onConflict: 'user_id,id' });
          if (error) {
            res.status(500).json({ error: `Lỗi đồng bộ từ điển: ${error.message}` });
            return;
          }
        }
      }
      res.status(200).json({ synced: entries.length });
      return;
    }

    if (action === 'delete_glossary') {
      const entryId = body.entryId?.trim();
      if (!entryId) {
        res.status(400).json({ error: 'Thiếu entryId.' });
        return;
      }
      if (pgPool) {
        await pgPool.query(`delete from public.glossary_entries where id = $1`, [entryId]);
      } else if (adminClient) {
        const { error } = await adminClient.from('glossary_entries').delete().eq('id', entryId);
        if (error) {
          res.status(500).json({ error: `Lỗi xóa mục từ điển: ${error.message}` });
          return;
        }
      }
      res.status(200).json({ deleted: true });
      return;
    }

    res.status(400).json({ error: 'Action không hợp lệ.' });
  } catch (err) {
    res.status(500).json({
      error: formatDbErrorMessage(err, 'Lỗi máy chủ khi đồng bộ truyện.'),
    });
  }
}
