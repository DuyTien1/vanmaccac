import {
  handleFreeOpenAIRequest,
  handleGeminiRequest,
  handleHealthRequest,
  handleIndexTranslateRequest,
  handleXingchiModelsRequest,
  handleXingchiRequest,
  type ApiRequestLike,
  type ApiResponseLike,
} from './_aiHandlers.ts';
import {
  handleAdminLoginRequest,
  handleAdminSecurityRequest,
  handleAdminSetupRequest,
  handleAdminStatusRequest,
  handleAdminUsersRequest,
} from './_adminAuth.ts';
import { handleAiKeysRequest } from './_aiKeyVault.ts';
import { handleJobQueueRequest } from './_jobQueue.ts';
import { handleNovelSyncRequest } from './_novelSync.ts';
import { handlePublicCatalogRequest } from './_publicCatalog.ts';
import { handleReaderProgressRequest } from './_readerProgress.ts';
import { handleNovelStatsRequest, handleStatsSummaryRequest } from './_stats.ts';
import { handleSitemapRequest } from './_sitemap.ts';

export interface UnifiedApiRequest extends ApiRequestLike {
  originalUrl?: string;
  url?: string;
  query?: Record<string, unknown>;
  socket?: { remoteAddress?: string };
  ip?: string;
}

type RouteHandler = (req: ApiRequestLike, res: ApiResponseLike) => Promise<void> | void;

const API_ROUTES: Record<string, RouteHandler> = {
  'health': handleHealthRequest,
  'admin/status': handleAdminStatusRequest,
  'admin/setup': handleAdminSetupRequest,
  'admin/login': handleAdminLoginRequest,
  'admin/users': handleAdminUsersRequest,
  'admin/security': handleAdminSecurityRequest,
  'ai/gemini': handleGeminiRequest,
  'ai/xingchi': handleXingchiRequest,
  'ai/xingchi/models': handleXingchiModelsRequest,
  'ai/index-translate': handleIndexTranslateRequest,
  'ai/free-openai': handleFreeOpenAIRequest,
  'ai/keys': handleAiKeysRequest,
  'jobs/queue': handleJobQueueRequest,
  'novels/sync': handleNovelSyncRequest,
  'public/catalog': handlePublicCatalogRequest,
  'reader/progress': handleReaderProgressRequest,
  'stats/summary': handleStatsSummaryRequest,
  'novels/stats': handleNovelStatsRequest,
  'sitemap': handleSitemapRequest,
};

interface RateLimitRule {
  max: number;
  windowMs: number;
}

const RATE_LIMIT_RULES: Record<string, RateLimitRule> = {
  'admin/login': { max: 12, windowMs: 60_000 },
  'admin/setup': { max: 8, windowMs: 60_000 },
  'admin/users': { max: 40, windowMs: 60_000 },
  'admin/security': { max: 40, windowMs: 60_000 },
  'ai/keys': { max: 30, windowMs: 60_000 },
  'reader/progress': { max: 90, windowMs: 60_000 },
  'public/catalog': { max: 180, windowMs: 60_000 },
  'sitemap': { max: 60, windowMs: 60_000 },
};

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();
const MAX_RATE_BUCKETS = 5000;

function getClientIp(req: UnifiedApiRequest): string {
  const fwd = req.headers?.['x-forwarded-for'];
  const fwdStr = Array.isArray(fwd) ? fwd[0] : fwd;
  if (typeof fwdStr === 'string' && fwdStr.trim()) {
    return fwdStr.split(',')[0].trim().slice(0, 64);
  }
  if (typeof req.ip === 'string' && req.ip.trim()) {
    return req.ip.trim().slice(0, 64);
  }
  const remote = req.socket?.remoteAddress;
  if (typeof remote === 'string' && remote.trim()) {
    return remote.trim().slice(0, 64);
  }
  return 'unknown';
}

function checkRateLimit(routeKey: string, req: UnifiedApiRequest): { allowed: boolean; retryAfterSec: number } {
  const rule = RATE_LIMIT_RULES[routeKey];
  if (!rule) return { allowed: true, retryAfterSec: 0 };

  const now = Date.now();
  if (rateBuckets.size > MAX_RATE_BUCKETS) {
    for (const [k, v] of rateBuckets.entries()) {
      if (v.resetAt <= now) rateBuckets.delete(k);
    }
    if (rateBuckets.size > MAX_RATE_BUCKETS) {
      rateBuckets.clear();
    }
  }

  const key = `${routeKey}::${getClientIp(req)}`;
  const existing = rateBuckets.get(key);
  if (!existing || existing.resetAt <= now) {
    rateBuckets.set(key, { count: 1, resetAt: now + rule.windowMs });
    return { allowed: true, retryAfterSec: 0 };
  }

  if (existing.count >= rule.max) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec };
  }

  existing.count += 1;
  return { allowed: true, retryAfterSec: 0 };
}

function normalizeRouteKey(raw: string): string {
  return raw
    .split('?')[0]
    .replace(/^\/+/, '')
    .replace(/^api\/+/, '')
    .replace(/\/+$/, '')
    .trim();
}

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function resolveApiRouteKey(req: UnifiedApiRequest): string {
  // 1. Explicit rewrite query parameter from vercel.json: /api/(.*) -> /api/index?__route=$1
  const queryRoute = req.query?.__route;
  if (typeof queryRoute === 'string' && queryRoute.trim()) {
    const cleaned = normalizeRouteKey(safeDecodeSegment(queryRoute));
    if (cleaned && cleaned !== 'index') return cleaned;
  } else if (Array.isArray(queryRoute) && queryRoute.length > 0) {
    const joined = queryRoute.filter((s): s is string => typeof s === 'string').join('/');
    const cleaned = normalizeRouteKey(safeDecodeSegment(joined));
    if (cleaned && cleaned !== 'index') return cleaned;
  }

  // 2. Fallback to originalUrl (Express app.use('/api', ...)) or raw req.url
  const rawUrl = (typeof req.originalUrl === 'string' && req.originalUrl) || req.url || '';
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl, 'https://localhost');
      const paramRoute = parsed.searchParams.get('__route');
      if (paramRoute && paramRoute.trim()) {
        const cleaned = normalizeRouteKey(paramRoute);
        if (cleaned && cleaned !== 'index') return cleaned;
      }
      const fromPath = normalizeRouteKey(parsed.pathname);
      if (fromPath && fromPath !== 'index') return fromPath;
    } catch {
      const fromRaw = normalizeRouteKey(rawUrl);
      if (fromRaw && fromRaw !== 'index') return fromRaw;
    }
  }

  return '';
}

export async function dispatchApiRequest(
  req: UnifiedApiRequest,
  res: ApiResponseLike
): Promise<void> {
  res.setHeader?.('X-Content-Type-Options', 'nosniff');

  const routeKey = resolveApiRouteKey(req);
  const handler = Object.prototype.hasOwnProperty.call(API_ROUTES, routeKey)
    ? API_ROUTES[routeKey]
    : undefined;

  if (!handler) {
    res.status(404).json({
      error: routeKey
        ? `Không tìm thấy API endpoint: /api/${routeKey}`
        : 'Không tìm thấy API endpoint.',
    });
    return;
  }

  const rate = checkRateLimit(routeKey, req);
  if (!rate.allowed) {
    res.setHeader?.('Retry-After', String(rate.retryAfterSec));
    res.status(429).json({
      error: `Bạn gửi yêu cầu quá nhanh. Vui lòng thử lại sau ${rate.retryAfterSec} giây.`,
      code: 'RATE_LIMITED',
      retryAfterSec: rate.retryAfterSec,
    });
    return;
  }

  await handler(req, res);
}
