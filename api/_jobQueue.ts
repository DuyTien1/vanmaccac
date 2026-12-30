import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import type { ApiRequestLike, ApiResponseLike } from './_aiHandlers.ts';
import { requireAdminPermission } from './_adminAuth.ts';
import { DEFAULT_WORKSPACE_USER_ID } from './_novelSync.ts';

type JobStatus = 'pending' | 'locked' | 'done' | 'failed' | 'cancelled';

interface JobQueueBody {
  action?: 'list' | 'enqueue' | 'cancel' | 'retry' | 'claim_next' | 'complete' | 'fail';
  novelId?: string;
  novelSlug?: string | null;
  status?: JobStatus;
  limit?: number;
  jobId?: string;
  workerId?: string;
  staleMs?: number;
  maxAttempts?: number;
  priority?: number;
  chapters?: Array<{
    chapterId: string;
    chapterIndex?: number;
  }>;
  translatedText?: string;
  title?: string;
  error?: string;
}

export interface TranslationJobItem {
  id: string;
  novelId: string;
  chapterId: string;
  novelSlug: string | null;
  chapterIndex: number;
  status: JobStatus;
  priority: number;
  attempts: number;
  maxAttempts: number;
  lockedBy: string | null;
  lockedAt: number | null;
  lastError: string | null;
  updatedAt: number;
  createdAt: number;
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
  const useSsl =
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('sslmode=disable')
      ? false
      : { rejectUnauthorized: false };
  cachedPool = new Pool({
    connectionString: connStr,
    ssl: useSsl,
    max: 3,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 12000,
  });
  return cachedPool;
}

function getServiceRoleClient(): SupabaseClient | null {
  const raw = process.env.VITE_SUPABASE_URL?.trim() || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!raw || !serviceKey) return null;
  try {
    const url = new URL(raw).origin;
    return createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch {
    return null;
  }
}

function parseBody(req: ApiRequestLike): JobQueueBody {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as JobQueueBody;
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? (req.body as JobQueueBody) : {};
}

function isMissingJobsTableError(err: unknown): boolean {
  const msg = (
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err && 'message' in err
      ? String((err as { message?: unknown }).message || '')
      : ''
  ).toLowerCase();
  const code =
    typeof err === 'object' && err && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('translation_jobs') && msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function sanitizeId(val: unknown, maxLen = 128): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

const VALID_STATUSES = new Set<JobStatus>(['pending', 'locked', 'done', 'failed', 'cancelled']);

function mapPgRow(row: Record<string, unknown>): TranslationJobItem {
  return {
    id: String(row.id),
    novelId: String(row.novel_id),
    chapterId: String(row.chapter_id),
    novelSlug: row.novel_slug ? String(row.novel_slug) : null,
    chapterIndex: Number(row.chapter_index) || 0,
    status: VALID_STATUSES.has(row.status as JobStatus) ? (row.status as JobStatus) : 'pending',
    priority: Number(row.priority) || 0,
    attempts: Number(row.attempts) || 0,
    maxAttempts: Number(row.max_attempts) || 3,
    lockedBy: row.locked_by ? String(row.locked_by) : null,
    lockedAt: row.locked_at !== null && row.locked_at !== undefined ? Number(row.locked_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    updatedAt: Number(row.updated_at) || 0,
    createdAt: Number(row.created_at) || 0,
  };
}

export async function handleJobQueueRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const session = await requireAdminPermission(req, res, 'translator');
  if (!session) return;

  const body = parseBody(req);
  const action = body.action || 'list';

  const pgPool = getPgPool();
  const adminClient = getServiceRoleClient();
  if (!pgPool && !adminClient) {
    res.status(501).json({
      error:
        'Máy chủ chưa cấu hình DATABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY cho hàng đợi dịch nền.',
      code: 'SERVER_QUEUE_UNAVAILABLE',
    });
    return;
  }

  try {
    // ------------------------------------------------------------------
    // LIST & COUNTS
    // ------------------------------------------------------------------
    if (action === 'list') {
      const novelId = sanitizeId(body.novelId);
      const status = body.status && VALID_STATUSES.has(body.status) ? body.status : undefined;
      const limit = clampInt(body.limit, 1, 200, 60);

      if (pgPool) {
        const params: unknown[] = [];
        const clauses: string[] = [];
        if (novelId) {
          params.push(novelId);
          clauses.push(`novel_id = $${params.length}`);
        }
        const whereCount = clauses.length > 0 ? `where ${clauses.join(' and ')}` : '';
        const countRes = await pgPool.query<{ status: string; cnt: string }>(
          `select status, count(*)::text as cnt from public.translation_jobs ${whereCount} group by status`,
          params
        );

        const counts: Record<JobStatus, number> = {
          pending: 0,
          locked: 0,
          done: 0,
          failed: 0,
          cancelled: 0,
        };
        for (const r of countRes.rows) {
          if (VALID_STATUSES.has(r.status as JobStatus)) {
            counts[r.status as JobStatus] = Number(r.cnt) || 0;
          }
        }

        const listParams = [...params];
        const listClauses = [...clauses];
        if (status) {
          listParams.push(status);
          listClauses.push(`status = $${listParams.length}`);
        }
        listParams.push(limit);
        const listWhere = listClauses.length > 0 ? `where ${listClauses.join(' and ')}` : '';
        const listRes = await pgPool.query<Record<string, unknown>>(
          `select id, novel_id, chapter_id, novel_slug, chapter_index, status, priority, attempts, max_attempts, locked_by, locked_at, last_error, updated_at, created_at
           from public.translation_jobs
           ${listWhere}
           order by updated_at desc
           limit $${listParams.length}`,
          listParams
        );

        res.status(200).json({
          schemaMissing: false,
          counts,
          jobs: listRes.rows.map(mapPgRow),
        });
        return;
      }

      if (adminClient) {
        const statuses: JobStatus[] = ['pending', 'locked', 'done', 'failed', 'cancelled'];
        const counts: Record<JobStatus, number> = {
          pending: 0,
          locked: 0,
          done: 0,
          failed: 0,
          cancelled: 0,
        };
        for (const st of statuses) {
          let q = adminClient
            .from('translation_jobs')
            .select('id', { count: 'exact', head: true })
            .eq('status', st);
          if (novelId) q = q.eq('novel_id', novelId);
          const { count, error } = await q;
          if (error) throw error;
          counts[st] = count ?? 0;
        }

        let listQ = adminClient
          .from('translation_jobs')
          .select(
            'id, novel_id, chapter_id, novel_slug, chapter_index, status, priority, attempts, max_attempts, locked_by, locked_at, last_error, updated_at, created_at'
          )
          .order('updated_at', { ascending: false })
          .limit(limit);
        if (novelId) listQ = listQ.eq('novel_id', novelId);
        if (status) listQ = listQ.eq('status', status);
        const { data, error } = await listQ;
        if (error) throw error;

        res.status(200).json({
          schemaMissing: false,
          counts,
          jobs: (data || []).map((r) => mapPgRow(r as Record<string, unknown>)),
        });
        return;
      }
    }

    // ------------------------------------------------------------------
    // ENQUEUE CHAPTERS (deduplicated against active pending/locked jobs)
    // ------------------------------------------------------------------
    if (action === 'enqueue') {
      const novelId = sanitizeId(body.novelId);
      const novelSlug = body.novelSlug ? sanitizeId(body.novelSlug, 160) : null;
      const chapters = Array.isArray(body.chapters) ? body.chapters : [];
      const maxAttempts = clampInt(body.maxAttempts, 1, 10, 3);
      const priority = clampInt(body.priority, -100, 100, 0);
      if (!novelId || chapters.length === 0) {
        res.status(400).json({ error: 'Thiếu novelId hoặc danh sách chương.' });
        return;
      }

      const now = Date.now();
      const valid = chapters
        .slice(0, 500)
        .map((c) => ({
          chapterId: sanitizeId(c.chapterId),
          chapterIndex: clampInt(c.chapterIndex, 0, 100000, 0),
        }))
        .filter((c) => c.chapterId.length > 0);

      let enqueued = 0;

      if (pgPool) {
        const client = await pgPool.connect();
        try {
          await client.query('begin');
          for (const ch of valid) {
            const insertRes = await client.query(
              `insert into public.translation_jobs (
                 user_id, novel_id, chapter_id, novel_slug, chapter_index,
                 status, priority, attempts, max_attempts, created_at, updated_at
               )
               values ($1::uuid, $2, $3, $4, $5, 'pending', $6, 0, $7, $8, $8)
               on conflict do nothing`,
              [
                DEFAULT_WORKSPACE_USER_ID,
                novelId,
                ch.chapterId,
                novelSlug,
                ch.chapterIndex,
                priority,
                maxAttempts,
                now,
              ]
            );
            enqueued += insertRes.rowCount || 0;
          }
          await client.query('commit');
        } catch (err) {
          await client.query('rollback').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
        res.status(200).json({ enqueued, requested: valid.length });
        return;
      }

      if (adminClient) {
        const { data: existingRows, error: exErr } = await adminClient
          .from('translation_jobs')
          .select('chapter_id')
          .eq('novel_id', novelId)
          .in('status', ['pending', 'locked']);
        if (exErr) throw exErr;
        const activeSet = new Set(
          (existingRows || []).map((r: { chapter_id: string }) => r.chapter_id)
        );
        const rowsToInsert = valid
          .filter((ch) => !activeSet.has(ch.chapterId))
          .map((ch) => ({
            user_id: DEFAULT_WORKSPACE_USER_ID,
            novel_id: novelId,
            chapter_id: ch.chapterId,
            novel_slug: novelSlug,
            chapter_index: ch.chapterIndex,
            status: 'pending',
            priority,
            attempts: 0,
            max_attempts: maxAttempts,
            created_at: now,
            updated_at: now,
          }));
        if (rowsToInsert.length > 0) {
          const { error: insErr } = await adminClient
            .from('translation_jobs')
            .insert(rowsToInsert);
          if (insErr) throw insErr;
          enqueued = rowsToInsert.length;
        }
        res.status(200).json({ enqueued, requested: valid.length });
        return;
      }
    }

    // ------------------------------------------------------------------
    // RETRY FAILED JOBS
    // ------------------------------------------------------------------
    if (action === 'retry') {
      const novelId = sanitizeId(body.novelId);
      const jobId = sanitizeId(body.jobId);
      const now = Date.now();

      if (pgPool) {
        const result = jobId
          ? await pgPool.query(
              `update public.translation_jobs
               set status = 'pending', locked_by = null, locked_at = null, last_error = null, updated_at = $2
               where id = $1::uuid and status in ('failed', 'cancelled')`,
              [jobId, now]
            )
          : novelId
          ? await pgPool.query(
              `update public.translation_jobs
               set status = 'pending', locked_by = null, locked_at = null, last_error = null, updated_at = $2
               where novel_id = $1 and status = 'failed'`,
              [novelId, now]
            )
          : await pgPool.query(
              `update public.translation_jobs
               set status = 'pending', locked_by = null, locked_at = null, last_error = null, updated_at = $1
               where status = 'failed'`,
              [now]
            );
        res.status(200).json({ retried: result.rowCount || 0 });
        return;
      }

      if (adminClient) {
        let q = adminClient
          .from('translation_jobs')
          .update({
            status: 'pending',
            locked_by: null,
            locked_at: null,
            last_error: null,
            updated_at: now,
          });
        if (jobId) {
          q = q.eq('id', jobId).in('status', ['failed', 'cancelled']);
        } else {
          q = q.eq('status', 'failed');
          if (novelId) q = q.eq('novel_id', novelId);
        }
        const { data, error } = await q.select('id');
        if (error) throw error;
        res.status(200).json({ retried: data?.length ?? 0 });
        return;
      }
    }

    // ------------------------------------------------------------------
    // CANCEL PENDING JOBS
    // ------------------------------------------------------------------
    if (action === 'cancel') {
      const novelId = sanitizeId(body.novelId);
      const jobId = sanitizeId(body.jobId);
      const now = Date.now();

      if (pgPool) {
        const result = jobId
          ? await pgPool.query(
              `update public.translation_jobs
               set status = 'cancelled', locked_by = null, locked_at = null, updated_at = $2
               where id = $1::uuid and status in ('pending', 'locked')`,
              [jobId, now]
            )
          : novelId
          ? await pgPool.query(
              `update public.translation_jobs
               set status = 'cancelled', locked_by = null, locked_at = null, updated_at = $2
               where novel_id = $1 and status = 'pending'`,
              [novelId, now]
            )
          : null;
        if (!result) {
          res.status(400).json({ error: 'Thiếu jobId hoặc novelId.' });
          return;
        }
        res.status(200).json({ cancelled: result.rowCount || 0 });
        return;
      }

      if (adminClient) {
        if (!jobId && !novelId) {
          res.status(400).json({ error: 'Thiếu jobId hoặc novelId.' });
          return;
        }
        let q = adminClient
          .from('translation_jobs')
          .update({
            status: 'cancelled',
            locked_by: null,
            locked_at: null,
            updated_at: now,
          });
        if (jobId) {
          q = q.eq('id', jobId).in('status', ['pending', 'locked']);
        } else {
          q = q.eq('novel_id', novelId).eq('status', 'pending');
        }
        const { data, error } = await q.select('id');
        if (error) throw error;
        res.status(200).json({ cancelled: data?.length ?? 0 });
        return;
      }
    }

    // ------------------------------------------------------------------
    // CLAIM NEXT (atomic worker lock with stale lock recovery)
    // ------------------------------------------------------------------
    if (action === 'claim_next') {
      const workerId = sanitizeId(body.workerId, 80) || 'worker-default';
      const staleMs = clampInt(body.staleMs, 30_000, 3_600_000, 300_000);
      if (pgPool) {
        const result = await pgPool.query<Record<string, unknown>>(
          `select * from public.claim_next_translation_job($1, $2)`,
          [workerId, staleMs]
        );
        const row = result.rows[0];
        res.status(200).json({ job: row ? mapPgRow(row) : null });
        return;
      }
      if (adminClient) {
        const { data, error } = await adminClient.rpc('claim_next_translation_job', {
          p_worker_id: workerId,
          p_stale_ms: staleMs,
        });
        if (error) throw error;
        const first = Array.isArray(data) ? data[0] : data;
        res.status(200).json({
          job: first ? mapPgRow(first as Record<string, unknown>) : null,
        });
        return;
      }
    }

    // ------------------------------------------------------------------
    // COMPLETE JOB (save translated_text + bump revision + mark done)
    // ------------------------------------------------------------------
    if (action === 'complete') {
      const jobId = sanitizeId(body.jobId);
      const translatedText = typeof body.translatedText === 'string' ? body.translatedText : '';
      if (!jobId) {
        res.status(400).json({ error: 'Thiếu jobId.' });
        return;
      }
      if (!translatedText.trim()) {
        res.status(400).json({ error: 'Không thể hoàn tất job với bản dịch rỗng.' });
        return;
      }
      const now = Date.now();

      if (pgPool) {
        const client = await pgPool.connect();
        try {
          await client.query('begin');
          const jobRes = await client.query<{
            user_id: string;
            novel_id: string;
            chapter_id: string;
          }>(
            `select user_id, novel_id, chapter_id from public.translation_jobs where id = $1::uuid for update`,
            [jobId]
          );
          const job = jobRes.rows[0];
          if (!job) {
            await client.query('rollback');
            res.status(404).json({ error: 'Không tìm thấy job.' });
            return;
          }

          const updCh = await client.query<{ revision: number }>(
            `update public.chapters
             set translated_text = $4,
                 title = coalesce(nullif($5, ''), title),
                 translation_status = 'draft',
                 revision = coalesce(revision, 1) + 1,
                 updated_at = $6
             where user_id = $1::uuid and novel_id = $2 and id = $3
             returning revision`,
            [job.user_id, job.novel_id, job.chapter_id, translatedText, body.title || '', now]
          );
          const nextRev = updCh.rows[0]?.revision ?? 1;

          await client.query(
            `update public.translation_jobs
             set status = 'done', result_revision = $2, locked_by = null, locked_at = null, last_error = null, updated_at = $3
             where id = $1::uuid`,
            [jobId, nextRev, now]
          );
          await client.query('commit');
          res.status(200).json({ done: true, revision: nextRev });
          return;
        } catch (err) {
          await client.query('rollback').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      }

      if (adminClient) {
        const { data: job, error: jobErr } = await adminClient
          .from('translation_jobs')
          .select('user_id, novel_id, chapter_id')
          .eq('id', jobId)
          .maybeSingle();
        if (jobErr) throw jobErr;
        if (!job) {
          res.status(404).json({ error: 'Không tìm thấy job.' });
          return;
        }

        const { error: chErr } = await adminClient
          .from('chapters')
          .update({
            translated_text: translatedText,
            ...(body.title?.trim() ? { title: body.title.trim() } : {}),
            translation_status: 'draft',
            updated_at: now,
          })
          .eq('user_id', job.user_id)
          .eq('novel_id', job.novel_id)
          .eq('id', job.chapter_id);
        if (chErr) throw chErr;

        const { error: updErr } = await adminClient
          .from('translation_jobs')
          .update({
            status: 'done',
            locked_by: null,
            locked_at: null,
            last_error: null,
            updated_at: now,
          })
          .eq('id', jobId);
        if (updErr) throw updErr;

        res.status(200).json({ done: true });
        return;
      }
    }

    // ------------------------------------------------------------------
    // FAIL JOB (auto requeue until max_attempts)
    // ------------------------------------------------------------------
    if (action === 'fail') {
      const jobId = sanitizeId(body.jobId);
      const errMsg = sanitizeId(body.error || 'Lỗi không xác định', 500);
      if (!jobId) {
        res.status(400).json({ error: 'Thiếu jobId.' });
        return;
      }
      const now = Date.now();

      if (pgPool) {
        const result = await pgPool.query<{ status: string; attempts: number }>(
          `update public.translation_jobs
           set status = case when attempts >= max_attempts then 'failed' else 'pending' end,
               locked_by = null,
               locked_at = null,
               last_error = $2,
               updated_at = $3
           where id = $1::uuid
           returning status, attempts`,
          [jobId, errMsg, now]
        );
        if (!result.rows[0]) {
          res.status(404).json({ error: 'Không tìm thấy job.' });
          return;
        }
        res.status(200).json(result.rows[0]);
        return;
      }

      if (adminClient) {
        const { data: job, error: fetchErr } = await adminClient
          .from('translation_jobs')
          .select('attempts, max_attempts')
          .eq('id', jobId)
          .maybeSingle();
        if (fetchErr) throw fetchErr;
        if (!job) {
          res.status(404).json({ error: 'Không tìm thấy job.' });
          return;
        }
        const nextStatus: JobStatus =
          (Number(job.attempts) || 0) >= (Number(job.max_attempts) || 3) ? 'failed' : 'pending';
        const { error: updErr } = await adminClient
          .from('translation_jobs')
          .update({
            status: nextStatus,
            locked_by: null,
            locked_at: null,
            last_error: errMsg,
            updated_at: now,
          })
          .eq('id', jobId);
        if (updErr) throw updErr;
        res.status(200).json({ status: nextStatus, attempts: Number(job.attempts) || 0 });
        return;
      }
    }

    res.status(400).json({ error: 'Action hàng đợi không hợp lệ.' });
  } catch (err) {
    if (isMissingJobsTableError(err)) {
      if (action === 'list') {
        res.status(200).json({
          schemaMissing: true,
          counts: { pending: 0, locked: 0, done: 0, failed: 0, cancelled: 0 },
          jobs: [],
        });
        return;
      }
      res.status(409).json({
        error:
          'Bảng translation_jobs chưa tồn tại trên Supabase. Hãy chạy lại file supabase/shared_schema.sql trong SQL Editor.',
        code: 'SCHEMA_MISSING',
      });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi xử lý hàng đợi dịch nền.',
    });
  }
}
