import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import type { ApiRequestLike, ApiResponseLike } from './_aiHandlers.ts';

interface StatsRequestLike extends ApiRequestLike {
  originalUrl?: string;
  url?: string;
  query?: Record<string, unknown>;
}

let cachedPool: Pool | null = null;
let cachedPoolUrl = '';

function getPgPool(): Pool | null {
  const connStr = process.env.DATABASE_URL?.trim() || '';
  if (!connStr) return null;
  if (cachedPool && cachedPoolUrl === connStr) return cachedPool;
  if (cachedPool) void cachedPool.end().catch(() => {});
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
    max: 3,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  return cachedPool;
}

function getServiceClient(): SupabaseClient | null {
  const rawUrl = process.env.VITE_SUPABASE_URL?.trim() || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!rawUrl || !serviceKey) return null;
  try {
    return createClient(new URL(rawUrl).origin, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch {
    return null;
  }
}

function readQueryParam(req: StatsRequestLike, key: string): string {
  const val = req.query?.[key];
  if (typeof val === 'string') return val.trim();
  if (Array.isArray(val) && typeof val[0] === 'string') return val[0].trim();
  const rawUrl = req.originalUrl || req.url || '';
  if (rawUrl) {
    try {
      return (new URL(rawUrl, 'https://localhost').searchParams.get(key) || '').trim();
    } catch {
      return '';
    }
  }
  return '';
}

export async function handleStatsSummaryRequest(
  req: StatsRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  const updatedAt = Date.now();
  const pgPool = getPgPool();
  if (pgPool) {
    try {
      const novelRes = await pgPool.query<{ count: string }>(
        `select count(*)::text as count from public.novels`
      );
      const chRes = await pgPool.query<{
        total_chapters: string;
        total_raw: string;
        total_translated: string;
      }>(
        `select
           count(*)::text as total_chapters,
           count(*) filter (where length(trim(coalesce(raw_text, ''))) > 0)::text as total_raw,
           count(*) filter (where length(trim(coalesce(translated_text, ''))) > 0)::text as total_translated
         from public.chapters`
      );
      const row = chRes.rows[0];
      const totalChapters = Number(row?.total_chapters || 0);
      const totalRaw = Number(row?.total_raw || 0);
      const totalTranslated = Number(row?.total_translated || 0);
      const pending = Math.max(0, totalRaw - totalTranslated);
      res.status(200).json({
        ok: true,
        source: 'cloud_pg',
        novelCount: Number(novelRes.rows[0]?.count || 0),
        totalChapters,
        totalRaw,
        totalTranslated,
        pending,
        reviewed: 0,
        updatedAt,
      });
      return;
    } catch {
      // fall through to Supabase REST
    }
  }

  const supabase = getServiceClient();
  if (supabase) {
    try {
      const { count: novelCount } = await supabase
        .from('novels')
        .select('id', { count: 'exact', head: true });
      const { count: totalChapters } = await supabase
        .from('chapters')
        .select('id', { count: 'exact', head: true });
      const { count: totalTranslated } = await supabase
        .from('chapters')
        .select('id', { count: 'exact', head: true })
        .neq('translated_text', '');
      const { count: totalRaw } = await supabase
        .from('chapters')
        .select('id', { count: 'exact', head: true })
        .neq('raw_text', '');

      const safeRaw = Number(totalRaw || 0);
      const safeTrans = Number(totalTranslated || 0);
      res.status(200).json({
        ok: true,
        source: 'cloud_supabase',
        novelCount: Number(novelCount || 0),
        totalChapters: Number(totalChapters || 0),
        totalRaw: safeRaw,
        totalTranslated: safeTrans,
        pending: Math.max(0, safeRaw - safeTrans),
        reviewed: 0,
        updatedAt,
      });
      return;
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Không thể lấy thống kê từ cloud.',
      });
      return;
    }
  }

  res.status(200).json({
    ok: false,
    configured: false,
    source: 'unconfigured',
    updatedAt,
  });
}

export async function handleNovelStatsRequest(
  req: StatsRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  const novelId = readQueryParam(req, 'novelId');
  if (!novelId || novelId.length > 160) {
    res.status(400).json({ error: 'Thiếu novelId hợp lệ.' });
    return;
  }

  const updatedAt = Date.now();
  const pgPool = getPgPool();
  if (pgPool) {
    try {
      const chRes = await pgPool.query<{
        total_chapters: string;
        total_raw: string;
        total_translated: string;
      }>(
        `select
           count(*)::text as total_chapters,
           count(*) filter (where length(trim(coalesce(raw_text, ''))) > 0)::text as total_raw,
           count(*) filter (where length(trim(coalesce(translated_text, ''))) > 0)::text as total_translated
         from public.chapters
         where novel_id = $1`,
        [novelId]
      );
      const row = chRes.rows[0];
      const totalRaw = Number(row?.total_raw || 0);
      const totalTranslated = Number(row?.total_translated || 0);
      res.status(200).json({
        ok: true,
        novelId,
        totalChapters: Number(row?.total_chapters || 0),
        totalRaw,
        totalTranslated,
        pending: Math.max(0, totalRaw - totalTranslated),
        reviewed: 0,
        updatedAt,
      });
      return;
    } catch {
      // fall through
    }
  }

  const supabase = getServiceClient();
  if (supabase) {
    try {
      const { count: totalChapters } = await supabase
        .from('chapters')
        .select('id', { count: 'exact', head: true })
        .eq('novel_id', novelId);
      const { count: totalRaw } = await supabase
        .from('chapters')
        .select('id', { count: 'exact', head: true })
        .eq('novel_id', novelId)
        .neq('raw_text', '');
      const { count: totalTranslated } = await supabase
        .from('chapters')
        .select('id', { count: 'exact', head: true })
        .eq('novel_id', novelId)
        .neq('translated_text', '');
      const safeRaw = Number(totalRaw || 0);
      const safeTrans = Number(totalTranslated || 0);
      res.status(200).json({
        ok: true,
        novelId,
        totalChapters: Number(totalChapters || 0),
        totalRaw: safeRaw,
        totalTranslated: safeTrans,
        pending: Math.max(0, safeRaw - safeTrans),
        reviewed: 0,
        updatedAt,
      });
      return;
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Không thể lấy thống kê truyện.',
      });
      return;
    }
  }

  res.status(200).json({
    ok: false,
    configured: false,
    updatedAt,
  });
}
