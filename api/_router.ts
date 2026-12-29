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
  handleAdminSetupRequest,
  handleAdminStatusRequest,
  handleAdminUsersRequest,
} from './_adminAuth.ts';
import { handleAiKeysRequest } from './_aiKeyVault.ts';
import { handleJobQueueRequest } from './_jobQueue.ts';
import { handleNovelSyncRequest } from './_novelSync.ts';
import { handlePublicCatalogRequest } from './_publicCatalog.ts';
import { handleReaderProgressRequest } from './_readerProgress.ts';

export interface UnifiedApiRequest extends ApiRequestLike {
  originalUrl?: string;
  url?: string;
  query?: Record<string, unknown>;
}

type RouteHandler = (req: ApiRequestLike, res: ApiResponseLike) => Promise<void> | void;

const API_ROUTES: Record<string, RouteHandler> = {
  'health': handleHealthRequest,
  'admin/status': handleAdminStatusRequest,
  'admin/setup': handleAdminSetupRequest,
  'admin/login': handleAdminLoginRequest,
  'admin/users': handleAdminUsersRequest,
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
};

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

  await handler(req, res);
}
