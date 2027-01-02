import { createClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import type { ApiRequestLike, ApiResponseLike } from './_aiHandlers.ts';

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function slugifyTitle(input: string): string {
  const cleaned = String(input || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return cleaned || 'truyen';
}

function getBaseOrigin(req: ApiRequestLike): string {
  const envUrl = (process.env.APP_URL || process.env.PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && /^https?:\/\//i.test(envUrl)) return envUrl;
  const protoHeader = req.headers?.['x-forwarded-proto'];
  const hostHeader = req.headers?.['x-forwarded-host'] || req.headers?.host;
  const proto = (Array.isArray(protoHeader) ? protoHeader[0] : protoHeader) || 'https';
  const host = (Array.isArray(hostHeader) ? hostHeader[0] : hostHeader) || '';
  if (host) return `${proto.split(',')[0].trim()}://${host.split(',')[0].trim()}`;
  return 'https://vanmaccac.app';
}

interface SitemapNovelRow {
  id: string;
  title: string;
  novel_slug?: string | null;
  updated_at?: number | string | null;
}

async function fetchPublishedNovelsForSitemap(): Promise<SitemapNovelRow[]> {
  const connStr = process.env.DATABASE_URL?.trim() || '';
  if (connStr) {
    const lower = connStr.toLowerCase();
    const useSsl = !(
      lower.includes('localhost') ||
      lower.includes('127.0.0.1') ||
      lower.includes('sslmode=disable')
    );
    const pool = new Pool({
      connectionString: connStr,
      ssl: useSsl ? { rejectUnauthorized: false } : false,
      max: 1,
      connectionTimeoutMillis: 6000,
    });
    try {
      const res = await pool.query(
        `select id, title, novel_slug, updated_at
           from public.novels
          where is_published = true
          order by updated_at desc
          limit 500`
      );
      return res.rows as SitemapNovelRow[];
    } catch {
      return [];
    } finally {
      await pool.end().catch(() => {});
    }
  }

  const rawUrl = process.env.VITE_SUPABASE_URL?.trim() || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (rawUrl && serviceKey) {
    try {
      const origin = new URL(rawUrl).origin;
      const client = createClient(origin, serviceKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data } = await client
        .from('novels')
        .select('id, title, novel_slug, updated_at')
        .eq('is_published', true)
        .order('updated_at', { ascending: false })
        .limit(500);
      return Array.isArray(data) ? (data as SitemapNovelRow[]) : [];
    } catch {
      return [];
    }
  }

  return [];
}

export async function buildSitemapXml(req: ApiRequestLike): Promise<string> {
  const origin = getBaseOrigin(req);
  const novels = await fetchPublishedNovelsForSitemap();
  const seen = new Set<string>();

  const urls: string[] = [
    `  <url>\n    <loc>${escapeXml(`${origin}/`)}</loc>\n    <changefreq>daily</changefreq>\n    <priority>1.0</priority>\n  </url>`,
  ];

  for (const n of novels) {
    const rawSlug = (n.novel_slug || '').trim().toLowerCase();
    const slug = rawSlug && /^[a-z0-9-]+$/.test(rawSlug) ? rawSlug : slugifyTitle(n.title || n.id);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const updatedMs = Number(n.updated_at) || Date.now();
    const lastmod = new Date(updatedMs).toISOString().slice(0, 10);
    urls.push(
      `  <url>\n    <loc>${escapeXml(`${origin}/truyen/${encodeURIComponent(slug)}`)}</loc>\n    <lastmod>${escapeXml(lastmod)}</lastmod>\n    <changefreq>weekly</changefreq>\n    <priority>0.8</priority>\n  </url>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>\n`;
}

export async function handleSitemapRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  const xml = await buildSitemapXml(req);
  res.setHeader?.('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader?.('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  const rawRes = res as unknown as { send?: (body: string) => void; status: (code: number) => ApiResponseLike };
  if (typeof rawRes.send === 'function') {
    rawRes.status(200);
    rawRes.send(xml);
    return;
  }
  res.status(200).json({ xml });
}
