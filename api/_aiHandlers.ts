import dns from 'node:dns';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import { GoogleGenAI } from '@google/genai';
import { isAdminConfigured, requireAdminAuth } from './_adminAuth.ts';
import {
  getKeyVaultHealthInfo,
  loadVaultExecutionKeys,
  recordVaultExecutionAttempts,
} from './_aiKeyVault.ts';

try {
  dns.setDefaultResultOrder('ipv4first');
} catch {
  // ignore in restricted runtimes
}

export interface ApiRequestLike {
  method?: string;
  body?: unknown;
  headers?: IncomingMessage['headers'];
}

export interface ApiResponseLike {
  status: (code: number) => ApiResponseLike;
  json: (payload: unknown) => void;
  setHeader?: (name: string, value: string) => void;
}

export interface KeyAttempt {
  keyId?: string;
  index: number;
  maskedKey: string;
  source: 'db' | 'vault' | 'server_env';
  status: 'success' | 'quota_exhausted' | 'invalid' | 'error';
  message?: string;
}

function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 10) return '***';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, fallbackMessage: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(fallbackMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function recordVaultAttemptsSafe(provider: 'gemini' | 'xingchi', attempts: KeyAttempt[]): Promise<void> {
  if (attempts.length === 0) return;
  try {
    await withTimeout(
      recordVaultExecutionAttempts(provider, attempts),
      3500,
      'recordVaultExecutionAttempts timeout'
    );
  } catch {
    // Non-fatal: never block or crash API response if DB status logging is slow
  }
}

function isModelNotFoundError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    lower.includes('model not found') ||
    lower.includes('is not found for api version') ||
    lower.includes('not supported for generatecontent') ||
    (lower.includes('404') && lower.includes('model'))
  );
}

function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  );
}

function isInvalidKeyError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  const lower = msg.toLowerCase();
  return (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied') ||
    lower.includes('403') ||
    lower.includes('401') ||
    lower.includes('unauthorized')
  );
}

export function validateExternalHttpsUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('URL không hợp lệ.');
  }

  const host = parsed.hostname.toLowerCase();
  const isLocal =
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host === '0.0.0.0';

  if (parsed.protocol !== 'https:') {
    throw new Error('Endpoint API phải sử dụng giao thức HTTPS.');
  }
  if (
    isLocal ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.') ||
    host.endsWith('.internal') ||
    host.endsWith('.local') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    throw new Error('Không cho phép truy cập địa chỉ mạng nội bộ.');
  }

  return parsed;
}

function parseJsonBody<T extends Record<string, unknown>>(req: ApiRequestLike): T {
  if (!req.body) return {} as T;
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body) as T;
    } catch {
      return {} as T;
    }
  }
  if (typeof req.body === 'object') {
    return req.body as T;
  }
  return {} as T;
}

function extractResponsesText(payload: Record<string, unknown>): string {
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text;
  }
  if (Array.isArray(payload.output)) {
    const chunks: string[] = [];
    for (const item of payload.output) {
      if (item && typeof item === 'object') {
        const obj = item as Record<string, unknown>;
        if (typeof obj.text === 'string') {
          chunks.push(obj.text);
        }
        if (Array.isArray(obj.content)) {
          for (const part of obj.content) {
            if (part && typeof part === 'object') {
              const p = part as Record<string, unknown>;
              if (typeof p.text === 'string') {
                chunks.push(p.text);
              }
            }
          }
        }
      }
    }
    if (chunks.length > 0) {
      return chunks.join('\n');
    }
  }
  if (Array.isArray(payload.choices) && payload.choices.length > 0) {
    const first = payload.choices[0] as Record<string, unknown>;
    const msg = first.message as Record<string, unknown> | undefined;
    if (msg && typeof msg.content === 'string') {
      return msg.content;
    }
    if (typeof first.text === 'string') {
      return first.text;
    }
  }
  return '';
}

function buildXingchiHeaders(
  token: string,
  httpHeaders?: Record<string, string>,
  includeJsonContentType = true
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  headers['Authorization'] = `Bearer ${token}`;

  let hasUserAgent = false;
  let hasOriginator = false;

  if (httpHeaders && typeof httpHeaders === 'object') {
    for (const [k, v] of Object.entries(httpHeaders)) {
      if (typeof k === 'string' && typeof v === 'string' && k.trim()) {
        const key = k.trim();
        const lower = key.toLowerCase();
        if (lower === 'host' || lower === 'content-length') continue;
        if (lower === 'user-agent') hasUserAgent = true;
        if (lower === 'originator') hasOriginator = true;
        headers[key] = v;
      }
    }
  }

  if (!hasUserAgent) {
    headers['User-Agent'] = 'codex_cli_rs/0.155.0 (Linux; x86_64)';
  }
  if (!hasOriginator) {
    headers['originator'] = 'codex_cli_rs';
  }

  return headers;
}

function extractSseText(rawText: string): { text: string; error?: string } {
  const lines = rawText.split(/\r?\n/);
  const deltas: string[] = [];
  let completedText = '';
  let sseError = '';

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) continue;
    const dataStr = trimmed.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') continue;

    try {
      const evt = JSON.parse(dataStr) as Record<string, unknown>;
      const evtType = typeof evt.type === 'string' ? evt.type : '';

      if (evtType === 'error' || evt.error) {
        const errObj = (evt.error as Record<string, unknown> | undefined) ?? evt;
        if (typeof errObj.message === 'string' && errObj.message) {
          sseError = errObj.message;
        }
      }

      if (evtType === 'response.output_text.delta' && typeof evt.delta === 'string') {
        deltas.push(evt.delta);
      } else if (evtType === 'response.output_text.done' && typeof evt.text === 'string' && !completedText) {
        completedText = evt.text;
      } else if (evtType === 'response.completed' && evt.response && typeof evt.response === 'object') {
        const extracted = extractResponsesText(evt.response as Record<string, unknown>);
        if (extracted) {
          completedText = extracted;
        }
      } else if (Array.isArray(evt.choices) && evt.choices.length > 0) {
        const first = evt.choices[0] as Record<string, unknown>;
        const delta = first.delta as Record<string, unknown> | undefined;
        if (delta && typeof delta.content === 'string') {
          deltas.push(delta.content);
        }
      }
    } catch {
      // Ignore non-JSON SSE control frames
    }
  }

  return {
    text: completedText || deltas.join(''),
    error: sseError || undefined,
  };
}

interface UpstreamHttpResponse {
  ok: boolean;
  status: number;
  contentType: string;
  text: string;
}

function formatNetworkError(err: unknown, targetUrl: string): string {
  const e = err as (Error & { code?: string; cause?: { code?: string; message?: string } }) | undefined;
  const code = e?.code || e?.cause?.code || '';
  const detail = e?.cause?.message || e?.message || String(err);
  let host = targetUrl;
  try {
    host = new URL(targetUrl).host;
  } catch {
    // ignore
  }
  const codePart = code ? ` [${code}]` : '';
  return `Không thể kết nối tới ${host}${codePart}: ${detail}.`;
}

function singleHttpsRequest(
  targetUrl: URL,
  resolvedIp: string | undefined,
  method: 'GET' | 'POST',
  headers: Record<string, string>,
  body: string | undefined,
  timeoutMs: number
): Promise<UpstreamHttpResponse> {
  return new Promise((resolve, reject) => {
    const reqHeaders: Record<string, string> = { ...headers };
    if (body !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
    }
    if (resolvedIp) {
      reqHeaders['Host'] = targetUrl.host;
    }

    let settled = false;
    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(hardTimer);
      reject(err);
    };

    const req = https.request(
      {
        host: resolvedIp || targetUrl.hostname,
        port: targetUrl.port ? Number(targetUrl.port) : 443,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method,
        headers: reqHeaders,
        family: resolvedIp ? undefined : 4,
        servername: targetUrl.hostname,
        timeout: Math.min(timeoutMs, 15000),
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(hardTimer);
          const status = res.statusCode ?? 500;
          const contentTypeHeader = res.headers['content-type'];
          const contentType = Array.isArray(contentTypeHeader)
            ? contentTypeHeader.join(', ')
            : contentTypeHeader || '';
          resolve({
            ok: status >= 200 && status < 300,
            status,
            contentType,
            text: Buffer.concat(chunks).toString('utf8'),
          });
        });
        res.on('error', (err) => finishError(err));
      }
    );

    const hardTimer = setTimeout(() => {
      req.destroy(
        Object.assign(new Error(`Request timeout sau ${Math.round(timeoutMs / 1000)}s`), {
          code: 'ETIMEDOUT',
        })
      );
    }, timeoutMs);

    req.on('timeout', () => {
      req.destroy(
        Object.assign(new Error(`Socket timeout khi kết nối ${resolvedIp || targetUrl.hostname}`), {
          code: 'ETIMEDOUT',
        })
      );
    });
    req.on('error', (err) => finishError(err));

    if (body !== undefined) {
      req.write(body, 'utf8');
    }
    req.end();
  });
}

async function xingchiHttpRequest(
  targetUrl: string,
  options: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  }
): Promise<UpstreamHttpResponse> {
  const timeoutMs = options.timeoutMs ?? 45000;
  const parsed = new URL(targetUrl);

  let ipv4List: string[] = [];
  try {
    const records = await dns.promises.lookup(parsed.hostname, { all: true, family: 4 });
    ipv4List = records.map((r) => r.address).filter(Boolean);
  } catch {
    ipv4List = [];
  }

  let lastErr: unknown;
  const attempts: Array<string | undefined> = ipv4List.length > 0 ? ipv4List : [undefined];
  const perIpTimeout = attempts.length > 1 ? Math.min(timeoutMs, 15000) : timeoutMs;

  for (const ip of attempts) {
    try {
      return await singleHttpsRequest(parsed, ip, options.method, options.headers, options.body, perIpTimeout);
    } catch (err) {
      lastErr = err;
    }
  }

  throw new Error(formatNetworkError(lastErr, targetUrl));
}

interface ExecutionCandidateKey {
  keyId?: string;
  key: string;
  vaultIndex: number;
  source: 'db' | 'vault' | 'server_env';
}

async function buildOrderedXingchiKeys(
  apiKeys: unknown,
  bearerToken: unknown,
  startIndex: unknown,
  skipDbVault = false
): Promise<ExecutionCandidateKey[]> {
  const ordered: ExecutionCandidateKey[] = [];

  if (!skipDbVault) {
    const dbKeys = await loadVaultExecutionKeys('xingchi');
    dbKeys.forEach((item, idx) => {
      if (!ordered.some((k) => k.key === item.key)) {
        ordered.push({
          keyId: item.id,
          key: item.key,
          vaultIndex: idx,
          source: 'db',
        });
      }
    });
  }

  const legacyKeys: ExecutionCandidateKey[] = [];
  if (Array.isArray(apiKeys)) {
    apiKeys.forEach((raw, idx) => {
      if (typeof raw === 'string' && raw.trim().length > 0) {
        const trimmed = raw.trim();
        if (!ordered.some((k) => k.key === trimmed) && !legacyKeys.some((k) => k.key === trimmed)) {
          legacyKeys.push({ key: trimmed, vaultIndex: idx, source: 'vault' });
        }
      }
    });
  }

  if (typeof bearerToken === 'string' && bearerToken.trim().length > 0) {
    const tokens = bearerToken
      .split(/[\r\n,;|\s]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    for (const token of tokens) {
      if (!ordered.some((k) => k.key === token) && !legacyKeys.some((k) => k.key === token)) {
        legacyKeys.push({
          key: token,
          vaultIndex: legacyKeys.length === 0 ? 0 : -1,
          source: 'vault',
        });
      }
    }
  }

  if (legacyKeys.length > 0) {
    const safeStart = Math.max(0, Math.min(Number(startIndex) || 0, legacyKeys.length - 1));
    const rotatedLegacy = [...legacyKeys.slice(safeStart), ...legacyKeys.slice(0, safeStart)];
    ordered.push(...rotatedLegacy);
  }

  const envKey = process.env.XINGCHI_API_KEY;
  if (envKey && envKey.trim() && !ordered.some((k) => k.key === envKey.trim())) {
    ordered.push({ key: envKey.trim(), vaultIndex: -1, source: 'server_env' });
  }

  return ordered;
}

function classifyXingchiError(status: number, message: string): 'quota_exhausted' | 'invalid' | 'error' {
  const lower = message.toLowerCase();
  if (
    status === 429 ||
    status === 402 ||
    lower.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many requests') ||
    lower.includes('insufficient') ||
    lower.includes('exceeded') ||
    lower.includes('balance') ||
    lower.includes('credit')
  ) {
    return 'quota_exhausted';
  }
  if (
    status === 401 ||
    status === 403 ||
    lower.includes('invalid_api_key') ||
    lower.includes('incorrect api key') ||
    lower.includes('api key') ||
    lower.includes('unauthorized') ||
    lower.includes('permission') ||
    lower.includes('revoked') ||
    lower.includes('expired')
  ) {
    return 'invalid';
  }
  return 'error';
}

export async function handleHealthRequest(req: ApiRequestLike, res: ApiResponseLike): Promise<void> {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  const vaultHealth = getKeyVaultHealthInfo();
  res.status(200).json({
    ok: true,
    hasServerGeminiKey: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'),
    hasServerXingchiKey: Boolean(process.env.XINGCHI_API_KEY),
    hasSupabaseEnv: Boolean(process.env.VITE_SUPABASE_URL && process.env.VITE_SUPABASE_ANON_KEY),
    ...vaultHealth,
    adminConfigured: isAdminConfigured(),
  });
}

export async function handleGeminiRequest(req: ApiRequestLike, res: ApiResponseLike): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  if (!requireAdminAuth(req, res)) return;
  try {
    const body = parseJsonBody<{
      prompt?: string;
      systemInstruction?: string;
      model?: string;
      apiKeys?: string[];
      startIndex?: number;
      skipDbVault?: boolean;
    }>(req);

    const {
      prompt,
      systemInstruction,
      model = 'gemini-4-hydrogen',
      apiKeys = [],
      startIndex = 0,
      skipDbVault = false,
    } = body;

    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Thiếu nội dung prompt gửi tới Gemini.' });
      return;
    }

    const deadline = Date.now() + 48000;
    const hasClientKeys =
      Array.isArray(apiKeys) && apiKeys.some((raw) => typeof raw === 'string' && raw.trim().length > 0);
    const bypassDb = Boolean(skipDbVault && hasClientKeys);

    let dbKeys: Awaited<ReturnType<typeof loadVaultExecutionKeys>> = [];
    if (!bypassDb) {
      try {
        dbKeys = await withTimeout(
          loadVaultExecutionKeys('gemini'),
          7000,
          'Tải Gemini key từ Database quá thời gian.'
        );
      } catch {
        dbKeys = [];
      }
    }

    const orderedKeys: ExecutionCandidateKey[] = [];

    dbKeys.forEach((item, idx) => {
      if (!orderedKeys.some((k) => k.key === item.key)) {
        orderedKeys.push({
          keyId: item.id,
          key: item.key,
          vaultIndex: idx,
          source: 'db',
        });
      }
    });

    const legacyKeys: ExecutionCandidateKey[] = [];
    if (Array.isArray(apiKeys)) {
      apiKeys.forEach((raw, idx) => {
        if (typeof raw === 'string' && raw.trim().length > 0) {
          const trimmed = raw.trim();
          if (!orderedKeys.some((k) => k.key === trimmed) && !legacyKeys.some((k) => k.key === trimmed)) {
            legacyKeys.push({ key: trimmed, vaultIndex: idx, source: 'vault' });
          }
        }
      });
    }

    if (legacyKeys.length > 0) {
      const safeStart = Math.max(0, Math.min(Number(startIndex) || 0, legacyKeys.length - 1));
      orderedKeys.push(...legacyKeys.slice(safeStart), ...legacyKeys.slice(0, safeStart));
    }

    const envKey = process.env.GEMINI_API_KEY;
    if (envKey && envKey !== 'MY_GEMINI_API_KEY' && !orderedKeys.some((k) => k.key === envKey)) {
      orderedKeys.push({ key: envKey, vaultIndex: -1, source: 'server_env' });
    }

    if (orderedKeys.length === 0) {
      res.status(400).json({
        error: 'Chưa có Gemini API Key nào khả dụng. Hãy import danh sách key vào Kho Key Gemini hoặc cấu hình GEMINI_API_KEY.',
      });
      return;
    }

    const attempts: KeyAttempt[] = [];
    let lastErrorMessage = 'Tất cả Gemini API Key trong danh sách đều đã hết quota hoặc gặp lỗi.';
    let lastStatus = 429;
    let modelNotFound = false;

    for (const candidate of orderedKeys) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 3500) {
        lastStatus = 504;
        lastErrorMessage = `Hết thời gian chờ máy chủ (timeout) khi gọi Gemini model "${model}". Hãy chia nhỏ đoạn văn hoặc kiểm tra model/key.`;
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'error',
          message: 'Hết ngân sách thời gian request (Vercel 60s limit).',
        });
        break;
      }

      const perAttemptTimeoutMs = Math.min(28000, Math.max(5000, remainingMs - 2000));
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), perAttemptTimeoutMs);

      try {
        const ai = new GoogleGenAI({
          apiKey: candidate.key,
          httpOptions: {
            timeout: perAttemptTimeoutMs,
            headers: {
              'User-Agent': 'vanmaccac-app',
            },
          },
        });

        const response = await withTimeout(
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              ...(systemInstruction ? { systemInstruction } : {}),
              abortSignal: controller.signal,
            },
          }),
          perAttemptTimeoutMs + 1500,
          `Gemini (${model}) phản hồi quá lâu (>${Math.round(perAttemptTimeoutMs / 1000)}s).`
        );

        const text = response.text ?? '';
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'success',
        });

        if (!bypassDb) {
          await recordVaultAttemptsSafe('gemini', attempts);
        }

        res.status(200).json({
          text,
          model,
          provider: 'gemini',
          usedKeyIndex: candidate.vaultIndex,
          usedSource: candidate.source,
          keyAttempts: attempts,
        });
        return;
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const msg =
          rawMsg.includes('abort') || rawMsg.toLowerCase().includes('aborted')
            ? `Gemini (${model}) quá thời gian chờ (${Math.round(perAttemptTimeoutMs / 1000)}s).`
            : rawMsg;
        lastErrorMessage = msg;

        if (isQuotaError(err)) {
          lastStatus = 429;
          attempts.push({
            keyId: candidate.keyId,
            index: candidate.vaultIndex,
            maskedKey: maskApiKey(candidate.key),
            source: candidate.source,
            status: 'quota_exhausted',
            message: 'Hết quota (429 / RESOURCE_EXHAUSTED)',
          });
          continue;
        }
        if (isInvalidKeyError(err)) {
          lastStatus = 401;
          attempts.push({
            keyId: candidate.keyId,
            index: candidate.vaultIndex,
            maskedKey: maskApiKey(candidate.key),
            source: candidate.source,
            status: 'invalid',
            message: 'Key không hợp lệ hoặc bị từ chối (401/403)',
          });
          continue;
        }
        if (isModelNotFoundError(err)) {
          lastStatus = 404;
          modelNotFound = true;
          attempts.push({
            keyId: candidate.keyId,
            index: candidate.vaultIndex,
            maskedKey: maskApiKey(candidate.key),
            source: candidate.source,
            status: 'error',
            message: `Model "${model}" không tồn tại hoặc không hỗ trợ generateContent.`,
          });
          break;
        }
        lastStatus = msg.includes('quá thời gian') || msg.includes('quá lâu') ? 504 : 502;
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'error',
          message: msg.slice(0, 180),
        });
      } finally {
        clearTimeout(abortTimer);
      }
    }

    if (!bypassDb) {
      await recordVaultAttemptsSafe('gemini', attempts);
    }

    const lastDetail =
      attempts[attempts.length - 1]?.message || lastErrorMessage;
    const responseStatus = lastStatus === 401 ? 403 : lastStatus;
    res.status(responseStatus).json({
      error: modelNotFound
        ? `Gemini model "${model}" không khả dụng (${lastDetail}). Hãy đổi sang model Gemini hợp lệ trong Cài đặt AI.`
        : attempts.length > 1
        ? `Tất cả ${attempts.length} Gemini API Key đều gặp lỗi (${lastDetail}).`
        : lastDetail,
      code: lastStatus === 401 ? 'UPSTREAM_AI_KEY_ERROR' : undefined,
      keyAttempts: attempts,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi server khi gọi Gemini.',
    });
  }
}

export async function handleXingchiRequest(req: ApiRequestLike, res: ApiResponseLike): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  if (!requireAdminAuth(req, res)) return;
  try {
    const body = parseJsonBody<{
      prompt?: string;
      systemInstruction?: string;
      baseUrl?: string;
      model?: string;
      wireApi?: 'responses' | 'chat';
      bearerToken?: string;
      apiKeys?: string[];
      startIndex?: number;
      httpHeaders?: Record<string, string>;
      skipDbVault?: boolean;
    }>(req);

    const {
      prompt,
      systemInstruction,
      baseUrl = 'https://api.xingchiapi.com/v1',
      model = 'gpt-6.1-sol',
      wireApi = 'responses',
      bearerToken,
      apiKeys = [],
      startIndex = 0,
      httpHeaders = { 'x-openai-actor-authorization': 'local-image-extension' },
      skipDbVault = false,
    } = body;

    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Thiếu nội dung prompt gửi tới XingchiAPI.' });
      return;
    }

    const deadline = Date.now() + 48000;
    const hasClientKeys =
      (Array.isArray(apiKeys) && apiKeys.some((raw) => typeof raw === 'string' && raw.trim().length > 0)) ||
      (typeof bearerToken === 'string' && bearerToken.trim().length > 0);
    const bypassDb = Boolean(skipDbVault && hasClientKeys);
    let orderedKeys: ExecutionCandidateKey[] = [];
    try {
      orderedKeys = await withTimeout(
        buildOrderedXingchiKeys(apiKeys, bearerToken, startIndex, bypassDb),
        7000,
        'Tải XingchiAPI key từ Database quá thời gian.'
      );
    } catch {
      orderedKeys = await buildOrderedXingchiKeys(apiKeys, bearerToken, startIndex, true).catch(() => []);
    }
    if (orderedKeys.length === 0) {
      res.status(400).json({
        error: 'Chưa có XingchiAPI Key nào khả dụng. Hãy import danh sách key vào Kho Key XingchiAPI hoặc cấu hình XINGCHI_API_KEY.',
      });
      return;
    }

    const parsedBaseUrl = validateExternalHttpsUrl(baseUrl.replace(/\/+$/, ''));
    let normalizedPath = parsedBaseUrl.pathname.replace(/\/+$/, '');
    if (normalizedPath.endsWith('/responses')) {
      normalizedPath = normalizedPath.slice(0, -'/responses'.length);
    } else if (normalizedPath.endsWith('/chat/completions')) {
      normalizedPath = normalizedPath.slice(0, -'/chat/completions'.length);
    }
    const isXingchiHost = parsedBaseUrl.hostname.toLowerCase().includes('xingchiapi.com');
    if (!normalizedPath && isXingchiHost) {
      normalizedPath = '/v1';
    }
    const cleanBase = `${parsedBaseUrl.origin}${normalizedPath}`;
    const effectiveWireApi: 'responses' | 'chat' = isXingchiHost
      ? 'responses'
      : wireApi === 'chat'
      ? 'chat'
      : 'responses';

    const attempts: KeyAttempt[] = [];
    let lastStatus = 429;
    let lastErrorMessage = 'Tất cả XingchiAPI Key trong danh sách đều đã hết quota hoặc gặp lỗi.';

    for (const candidate of orderedKeys) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 4000) {
        lastStatus = 504;
        lastErrorMessage = `Hết thời gian chờ khi gọi XingchiAPI (${model}).`;
        break;
      }
      const perAttemptTimeoutMs = Math.max(8000, Math.min(26000, remainingMs - 2000));
      const headers = buildXingchiHeaders(candidate.key, httpHeaders, true);

      const tryResponsesEndpoint = async (useListInput: boolean, stream: boolean) => {
        const inputPayload = useListInput
          ? [
              {
                type: 'message',
                role: 'user',
                content: [{ type: 'input_text', text: prompt }],
              },
            ]
          : prompt;

        return xingchiHttpRequest(`${cleanBase}/responses`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            instructions: systemInstruction || undefined,
            input: inputPayload,
            store: false,
            ...(stream ? { stream: true } : {}),
          }),
          timeoutMs: perAttemptTimeoutMs,
        });
      };

      const tryChatEndpoint = async () => {
        const messages = [
          ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
          { role: 'user', content: prompt },
        ];
        return xingchiHttpRequest(`${cleanBase}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            messages,
          }),
          timeoutMs: perAttemptTimeoutMs,
        });
      };

      let upstream: UpstreamHttpResponse;
      try {
        upstream =
          effectiveWireApi === 'chat'
            ? await tryChatEndpoint()
            : await tryResponsesEndpoint(true, false);

        if (
          !upstream.ok &&
          effectiveWireApi === 'chat' &&
          (/\/v1\/responses|Responses API|chat\/completions/i.test(upstream.text) ||
            upstream.status === 404 ||
            upstream.status === 405)
        ) {
          upstream = await tryResponsesEndpoint(true, false);
        }

        if (!upstream.ok && upstream.status === 400) {
          const errPreview = upstream.text;
          if (/stream/i.test(errPreview)) {
            upstream = await tryResponsesEndpoint(true, true);
          } else if (/input/i.test(errPreview)) {
            upstream = await tryResponsesEndpoint(false, false);
          }
        }

        if (
          !upstream.ok &&
          !isXingchiHost &&
          effectiveWireApi === 'responses' &&
          (upstream.status === 404 || upstream.status === 405)
        ) {
          const chatAttempt = await tryChatEndpoint();
          if (chatAttempt.ok || !/\/v1\/responses|Responses API/i.test(chatAttempt.text)) {
            upstream = chatAttempt;
          }
        }
      } catch (networkErr) {
        const msg = networkErr instanceof Error ? networkErr.message : String(networkErr);
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'error',
          message: msg.slice(0, 180),
        });
        if (!bypassDb) await recordVaultAttemptsSafe('xingchi', attempts);
        res.status(502).json({
          error: msg,
          keyAttempts: attempts,
        });
        return;
      }

      const rawText = upstream.text;
      const contentType = upstream.contentType;

      if (contentType.includes('text/event-stream') || /^event:\s|^data:\s/m.test(rawText)) {
        const sse = extractSseText(rawText);
        if (!upstream.ok || sse.error) {
          const errMsg = sse.error || `XingchiAPI lỗi HTTP ${upstream.status}`;
          const errKind = classifyXingchiError(upstream.status, errMsg);
          lastStatus = upstream.ok ? 502 : upstream.status;
          lastErrorMessage = errMsg;
          attempts.push({
            keyId: candidate.keyId,
            index: candidate.vaultIndex,
            maskedKey: maskApiKey(candidate.key),
            source: candidate.source,
            status: errKind,
            message: errMsg.slice(0, 180),
          });
          continue;
        }

        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'success',
        });
        if (!bypassDb) await recordVaultAttemptsSafe('xingchi', attempts);
        res.status(200).json({
          text: sse.text,
          model,
          provider: 'xingchi',
          usedKeyIndex: candidate.vaultIndex,
          usedSource: candidate.source,
          keyAttempts: attempts,
        });
        return;
      }

      let parsed: Record<string, unknown> = {};
      let jsonOk = true;
      try {
        parsed = JSON.parse(rawText) as Record<string, unknown>;
      } catch {
        jsonOk = false;
      }

      if (!upstream.ok) {
        const errObj = parsed.error as Record<string, unknown> | undefined;
        const errMsg =
          (errObj && typeof errObj.message === 'string' && errObj.message) ||
          (typeof parsed.message === 'string' && parsed.message) ||
          (rawText ? rawText.slice(0, 220) : '') ||
          `XingchiAPI lỗi HTTP ${upstream.status}`;
        const errKind = classifyXingchiError(upstream.status, errMsg);
        lastStatus = upstream.status;
        lastErrorMessage = errMsg;
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: errKind,
          message: errMsg.slice(0, 180),
        });
        continue;
      }

      const text = jsonOk ? extractResponsesText(parsed) : rawText;
      attempts.push({
        keyId: candidate.keyId,
        index: candidate.vaultIndex,
        maskedKey: maskApiKey(candidate.key),
        source: candidate.source,
        status: 'success',
      });
      if (!bypassDb) await recordVaultAttemptsSafe('xingchi', attempts);
      res.status(200).json({
        text,
        model,
        provider: 'xingchi',
        usedKeyIndex: candidate.vaultIndex,
        usedSource: candidate.source,
        keyAttempts: attempts,
      });
      return;
    }

    if (!bypassDb) await recordVaultAttemptsSafe('xingchi', attempts);

    const vaultAttempts = attempts.filter((a) => a.source === 'vault' || a.source === 'db');
    const primaryErr =
      (vaultAttempts.length > 0 ? vaultAttempts[vaultAttempts.length - 1]?.message : undefined) ||
      lastErrorMessage;
    const isDedicatedGroupBalance = /insufficient dedicated balance for this group/i.test(primaryErr);
    const isServiceUnavailable =
      lastStatus === 503 || /service temporarily unavailable|overloaded|bad gateway/i.test(primaryErr);
    const errHint = isDedicatedGroupBalance
      ? `${primaryErr} — Nhóm token hoặc model đang chọn đã hết số dư riêng trên XingchiAPI; hãy thử đổi model (gpt-6.1-sol / gpt-6.3-astra), kiểm tra Group của key trên XingchiAPI hoặc bật Model phụ dự phòng`
      : isServiceUnavailable
      ? `${primaryErr} — Máy chủ XingchiAPI đang tạm thời gián đoạn/quá tải với model "${model}". Hãy thử chuyển sang model khác (ví dụ gpt-6.1-sol) hoặc dùng Model phụ Gemini.`
      : primaryErr;
    const displayCount = vaultAttempts.length > 0 ? vaultAttempts.length : orderedKeys.length;

    const responseStatus = lastStatus === 401 ? 403 : lastStatus;
    res.status(responseStatus).json({
      error:
        displayCount === 1
          ? errHint
          : `Tất cả ${displayCount} XingchiAPI Key đều gặp lỗi (${errHint}).`,
      code: lastStatus === 401 ? 'UPSTREAM_AI_KEY_ERROR' : undefined,
      keyAttempts: attempts,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Không thể kết nối tới XingchiAPI.',
    });
  }
}

export async function handleXingchiModelsRequest(req: ApiRequestLike, res: ApiResponseLike): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  if (!requireAdminAuth(req, res)) return;
  try {
    const body = parseJsonBody<{
      modelCatalogUrl?: string;
      bearerToken?: string;
      apiKeys?: string[];
      startIndex?: number;
      httpHeaders?: Record<string, string>;
      skipDbVault?: boolean;
    }>(req);

    const {
      modelCatalogUrl = 'https://api.xingchiapi.com/v1/models',
      bearerToken,
      apiKeys = [],
      startIndex = 0,
      httpHeaders = { 'x-openai-actor-authorization': 'local-image-extension' },
      skipDbVault = false,
    } = body;

    const hasClientKeys =
      (Array.isArray(apiKeys) && apiKeys.some((raw) => typeof raw === 'string' && raw.trim().length > 0)) ||
      (typeof bearerToken === 'string' && bearerToken.trim().length > 0);
    const orderedKeys = await buildOrderedXingchiKeys(
      apiKeys,
      bearerToken,
      startIndex,
      Boolean(skipDbVault && hasClientKeys)
    );
    if (orderedKeys.length === 0) {
      res.status(400).json({ error: 'Cần ít nhất 1 XingchiAPI Key để tải danh sách model.' });
      return;
    }

    const safeUrl = validateExternalHttpsUrl(modelCatalogUrl).toString();
    let lastStatus = 400;
    let lastError = 'Không thể lấy danh sách model từ XingchiAPI.';

    for (const candidate of orderedKeys) {
      const headers = buildXingchiHeaders(candidate.key, httpHeaders, false);
      const upstream = await xingchiHttpRequest(safeUrl, {
        method: 'GET',
        headers,
        timeoutMs: 20000,
      });

      const rawText = upstream.text;
      let data: { data?: Array<{ id: string; owned_by?: string }>; error?: { message?: string }; message?: string } = {};
      try {
        data = JSON.parse(rawText) as typeof data;
      } catch {
        // non-json
      }

      if (!upstream.ok) {
        lastStatus = upstream.status;
        lastError =
          data.error?.message ||
          data.message ||
          rawText.slice(0, 200) ||
          `XingchiAPI lỗi HTTP ${upstream.status}`;
        continue;
      }

      const models = Array.isArray(data.data) ? data.data.map((m) => m.id).filter(Boolean) : [];
      res.status(200).json({ models });
      return;
    }

    const responseStatus = lastStatus === 401 ? 403 : lastStatus;
    res.status(responseStatus).json({
      error: lastError,
      code: lastStatus === 401 ? 'UPSTREAM_AI_KEY_ERROR' : undefined,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi kết nối danh mục model XingchiAPI.',
    });
  }
}
