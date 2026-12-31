import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import type { ApiRequestLike, ApiResponseLike } from './_aiHandlers.ts';
import { verifyAdminSessionFresh, type VerifiedAdminSession } from './_adminAuth.ts';

const SYNC_CODE_RE = /^VMC-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const MAX_PUSH_ITEMS = 100;

let cachedPool: Pool | null = null;
let cachedPoolUrl = '';
let schemaInitializedForUrl = '';

interface ProgressBody {
  action?: 'pull' | 'push' | 'account_pull' | 'account_push';
  syncCode?: string;
  items?: Array<{
    novelId?: string;
    progress?: Record<string, unknown>;
  }>;
}

function getPgPool(): Pool | null {
  const connStr = process.env.DATABASE_URL?.trim() || '';
  if (!connStr) return null;
  if (cachedPool && cachedPoolUrl === connStr) return cachedPool;
  if (cachedPool) {
    void cachedPool.end().catch(() => {});
  }
  cachedPoolUrl = connStr;
  schemaInitializedForUrl = '';
  const lower = connStr.toLowerCase();
  const useSsl = !(
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('sslmode=disable')
  );
  cachedPool = new Pool({
    connectionString: connStr,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: 3,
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

async function ensureSchemaPg(pool: Pool): Promise<void> {
  const connStr = process.env.DATABASE_URL?.trim() || '';
  if (!connStr || schemaInitializedForUrl === connStr) return;
  await pool.query(`
    create table if not exists public.reader_sync_progress (
      sync_code_hash text not null,
      novel_id text not null,
      progress jsonb not null default '{}'::jsonb,
      updated_at bigint not null default 0,
      primary key (sync_code_hash, novel_id)
    );
    create index if not exists idx_reader_sync_progress_updated
      on public.reader_sync_progress (updated_at);
  `);
  schemaInitializedForUrl = connStr;
}

function parseBody(req: ApiRequestLike): ProgressBody {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as ProgressBody;
    } catch {
      return {};
    }
  }
  return req.body as ProgressBody;
}

function normalizeAndHashCode(raw?: string): { normalized: string; hash: string } | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = cleaned.startsWith('VMC') ? cleaned.slice(3) : cleaned;
  if (body.length !== 8) return null;
  const normalized = `VMC-${body.slice(0, 4)}-${body.slice(4, 8)}`;
  if (!SYNC_CODE_RE.test(normalized)) return null;
  const hash = crypto.createHash('sha256').update(`vmc-reader-sync:${normalized}`).digest('hex');
  return { normalized, hash };
}

function deriveAdminProgressHash(session: VerifiedAdminSession): string {
  const ownerKey = session.uid
    ? `admin-uid:${session.uid}`
    : `admin-owner:${session.username.trim().toLowerCase()}`;
  return crypto.createHash('sha256').update(`vmc-admin-progress:${ownerKey}`).digest('hex');
}

function sanitizeProgress(novelId: string, raw: Record<string, unknown>): {
  progress: Record<string, unknown>;
  updatedAt: number;
} {
  const updatedAt = Math.max(0, Number(raw.updatedAt) || Date.now());
  const scrollByChapter: Record<string, number> = {};
  if (raw.scrollByChapter && typeof raw.scrollByChapter === 'object') {
    for (const [k, v] of Object.entries(raw.scrollByChapter as Record<string, unknown>)) {
      if (k && typeof v === 'number' && Number.isFinite(v)) {
        scrollByChapter[k.slice(0, 128)] = Math.min(100, Math.max(0, Math.round(v)));
      }
    }
  }
  const paraByChapter: Record<string, number> = {};
  if (raw.paraByChapter && typeof raw.paraByChapter === 'object') {
    for (const [k, v] of Object.entries(raw.paraByChapter as Record<string, unknown>)) {
      if (k && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        paraByChapter[k.slice(0, 128)] = Math.floor(v);
      }
    }
  }
  const readChapterIds = Array.isArray(raw.readChapterIds)
    ? Array.from(
        new Set(raw.readChapterIds.filter((x): x is string => typeof x === 'string' && Boolean(x)))
      ).slice(0, 5000)
    : [];
  const bookmarks = Array.isArray(raw.bookmarks) ? raw.bookmarks.slice(0, 500) : [];

  return {
    updatedAt,
    progress: {
      novelId,
      lastChapterId: typeof raw.lastChapterId === 'string' ? raw.lastChapterId.slice(0, 128) : '',
      scrollByChapter,
      paraByChapter,
      readChapterIds,
      bookmarks,
      updatedAt,
    },
  };
}

/**
 * Isolated reading progress cloud sync using public.reader_sync_progress:
 * - Guest Sync Code mode (`pull` / `push`): keyed by SHA-256("vmc-reader-sync:<VMC-XXXX-XXXX>").
 * - Authenticated Admin/RBAC mode (`account_pull` / `account_push`): keyed strictly by
 *   server-verified session SHA-256("vmc-admin-progress:<uid|owner>").
 * Never touches DEFAULT_WORKSPACE_USER_ID or lists other users' rows.
 */
export async function handleReaderProgressRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Chỉ hỗ trợ POST.' });
    return;
  }

  const body = parseBody(req);
  const action = body.action;
  const isAccountAction = action === 'account_pull' || action === 'account_push';
  const isPull = action === 'pull' || action === 'account_pull';
  const isPush = action === 'push' || action === 'account_push';

  if (!isPull && !isPush) {
    res.status(400).json({ error: 'Thao tác không hợp lệ.' });
    return;
  }

  let ownerHash = '';
  if (isAccountAction) {
    const { session } = await verifyAdminSessionFresh(req);
    if (!session) {
      res.status(401).json({
        error: 'Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.',
        code: 'ADMIN_AUTH_REQUIRED',
      });
      return;
    }
    ownerHash = deriveAdminProgressHash(session);
  } else {
    const parsed = normalizeAndHashCode(body.syncCode);
    if (!parsed) {
      res.status(400).json({ error: 'Mã đồng bộ không hợp lệ (định dạng: VMC-XXXX-XXXX).' });
      return;
    }
    ownerHash = parsed.hash;
  }

  const pgPool = getPgPool();
  const adminClient = pgPool ? null : getServiceRoleClient();
  if (!pgPool && !adminClient) {
    res.status(503).json({
      error: 'Máy chủ chưa cấu hình kết nối database cho tính năng đồng bộ tiến độ đọc.',
    });
    return;
  }

  try {
    if (pgPool) {
      await ensureSchemaPg(pgPool);
    }

    if (isPull) {
      const progressMap: Record<string, Record<string, unknown>> = {};
      if (pgPool) {
        const result = await pgPool.query<{
          novel_id: string;
          progress: Record<string, unknown> | null;
          updated_at: string | number;
        }>(
          `select novel_id, progress, updated_at
           from public.reader_sync_progress
           where sync_code_hash = $1`,
          [ownerHash]
        );
        for (const row of result.rows) {
          if (!row.novel_id || !row.progress || typeof row.progress !== 'object') continue;
          progressMap[row.novel_id] = {
            ...row.progress,
            novelId: row.novel_id,
            updatedAt: Number(row.updated_at) || Number(row.progress.updatedAt) || 0,
          };
        }
      } else if (adminClient) {
        const { data, error } = await adminClient
          .from('reader_sync_progress')
          .select('novel_id, progress, updated_at')
          .eq('sync_code_hash', ownerHash);
        if (error) {
          res.status(500).json({ error: 'Không thể đọc tiến độ từ máy chủ.' });
          return;
        }
        for (const row of (data || []) as Array<{
          novel_id: string;
          progress: Record<string, unknown> | null;
          updated_at: number | string;
        }>) {
          if (!row.novel_id || !row.progress || typeof row.progress !== 'object') continue;
          progressMap[row.novel_id] = {
            ...row.progress,
            novelId: row.novel_id,
            updatedAt: Number(row.updated_at) || Number(row.progress.updatedAt) || 0,
          };
        }
      }
      res.status(200).json({ progressMap });
      return;
    }

    if (isPush) {
      const rawItems = Array.isArray(body.items) ? body.items.slice(0, MAX_PUSH_ITEMS) : [];
      if (rawItems.length === 0) {
        res.status(200).json({ saved: 0 });
        return;
      }

      const validItems = rawItems
        .filter(
          (it): it is { novelId: string; progress: Record<string, unknown> } =>
            typeof it?.novelId === 'string' &&
            Boolean(it.novelId.trim()) &&
            Boolean(it.progress && typeof it.progress === 'object')
        )
        .map((it) => {
          const novelId = it.novelId.trim().slice(0, 128);
          const clean = sanitizeProgress(novelId, it.progress);
          return { novelId, progress: clean.progress, updatedAt: clean.updatedAt };
        });

      if (validItems.length === 0) {
        res.status(200).json({ saved: 0 });
        return;
      }

      if (pgPool) {
        const client = await pgPool.connect();
        try {
          await client.query('begin');
          for (const item of validItems) {
            await client.query(
              `insert into public.reader_sync_progress (sync_code_hash, novel_id, progress, updated_at)
               values ($1, $2, $3::jsonb, $4)
               on conflict (sync_code_hash, novel_id) do update set
                 progress = case
                   when excluded.updated_at >= public.reader_sync_progress.updated_at
                     then excluded.progress
                   else public.reader_sync_progress.progress
                 end,
                 updated_at = greatest(public.reader_sync_progress.updated_at, excluded.updated_at)`,
              [ownerHash, item.novelId, JSON.stringify(item.progress), item.updatedAt]
            );
          }
          await client.query('commit');
        } catch (err) {
          await client.query('rollback').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      } else if (adminClient) {
        const novelIds = validItems.map((it) => it.novelId);
        const existingRes = await adminClient
          .from('reader_sync_progress')
          .select('novel_id, updated_at')
          .eq('sync_code_hash', ownerHash)
          .in('novel_id', novelIds);
        const existingTs = new Map<string, number>();
        if (!existingRes.error && Array.isArray(existingRes.data)) {
          for (const row of existingRes.data as Array<{ novel_id: string; updated_at: number | string }>) {
            existingTs.set(row.novel_id, Number(row.updated_at) || 0);
          }
        }
        const rows = validItems
          .filter((item) => item.updatedAt >= (existingTs.get(item.novelId) || 0))
          .map((item) => ({
            sync_code_hash: ownerHash,
            novel_id: item.novelId,
            progress: item.progress,
            updated_at: item.updatedAt,
          }));
        if (rows.length > 0) {
          const { error } = await adminClient
            .from('reader_sync_progress')
            .upsert(rows, { onConflict: 'sync_code_hash,novel_id' });
          if (error) {
            res.status(500).json({ error: 'Không thể lưu tiến độ đọc lên máy chủ.' });
            return;
          }
        }
      }

      res.status(200).json({ saved: validItems.length });
      return;
    }

    res.status(400).json({ error: 'Thao tác không hợp lệ.' });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi máy chủ đồng bộ tiến độ đọc.',
    });
  }
}
