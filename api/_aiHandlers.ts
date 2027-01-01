import dns from 'node:dns';
import https from 'node:https';
import type { IncomingMessage } from 'node:http';
import { GoogleGenAI } from '@google/genai';
import { isAdminConfigured, requireAdminPermission } from './_adminAuth.ts';
import {
  getKeyVaultHealthInfo,
  loadVaultExecutionKeys,
  recordVaultExecutionAttempts,
} from './_aiKeyVault.ts';
import {
  classifyGeminiError,
  classifyXingchiErrorDetailed,
  formatStandardizedErrorMessage,
  sanitizeErrorDetail,
  summarizeAttempts,
  type ClassifiedAiError,
} from './_aiErrors.ts';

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
  latencyMs?: number;
  rateLimited?: boolean;
  retryDelayMs?: number;
}

const SERVER_COOLDOWN_MS = 60_000;
const serverKeyCooldowns = new Map<string, number>();

function markServerKeyCooldown(provider: 'gemini' | 'xingchi', key: string, cooldownMs = SERVER_COOLDOWN_MS): void {
  const id = `${provider}:${maskApiKey(key)}`;
  if (serverKeyCooldowns.size > 400) {
    const now = Date.now();
    for (const [k, exp] of serverKeyCooldowns.entries()) {
      if (exp <= now) serverKeyCooldowns.delete(k);
    }
  }
  serverKeyCooldowns.set(id, Date.now() + cooldownMs);
}

function clearServerKeyCooldown(provider: 'gemini' | 'xingchi', key: string): void {
  serverKeyCooldowns.delete(`${provider}:${maskApiKey(key)}`);
}

function prioritizeHealthyKeys(
  provider: 'gemini' | 'xingchi',
  keys: ExecutionCandidateKey[]
): ExecutionCandidateKey[] {
  if (keys.length <= 1) return keys;
  const now = Date.now();
  const healthy: ExecutionCandidateKey[] = [];
  const cooling: Array<{ item: ExecutionCandidateKey; until: number }> = [];
  for (const item of keys) {
    const until = serverKeyCooldowns.get(`${provider}:${maskApiKey(item.key)}`) || 0;
    if (until > now) {
      cooling.push({ item, until });
    } else {
      if (until > 0) serverKeyCooldowns.delete(`${provider}:${maskApiKey(item.key)}`);
      healthy.push(item);
    }
  }
  cooling.sort((a, b) => a.until - b.until);
  return [...healthy, ...cooling.map((c) => c.item)];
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

// Strict error classification is centralized in ./_aiErrors.ts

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
  includeJsonContentType = true,
  acceptEventStream = false
): Record<string, string> {
  const headers: Record<string, string> = {};
  if (includeJsonContentType) {
    headers['Content-Type'] = 'application/json';
  }
  if (acceptEventStream) {
    headers['Accept'] = 'text/event-stream';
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

function extractSseText(rawText: string): { text: string; error?: string; incompleteReason?: string } {
  const lines = rawText.split(/\r?\n/);
  const deltas: string[] = [];
  let completedText = '';
  let sseError = '';
  let incompleteReason = '';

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
      } else if (evtType === 'response.failed' && evt.response && typeof evt.response === 'object') {
        const resp = evt.response as Record<string, unknown>;
        const errObj = resp.error as Record<string, unknown> | undefined;
        if (errObj && typeof errObj.message === 'string' && errObj.message) {
          sseError = errObj.message;
        } else if (!sseError) {
          sseError = 'Upstream trả về trạng thái response.failed.';
        }
      }

      if (evtType === 'response.incomplete' && evt.response && typeof evt.response === 'object') {
        const resp = evt.response as Record<string, unknown>;
        const details = resp.incomplete_details as Record<string, unknown> | undefined;
        if (details && typeof details.reason === 'string' && details.reason) {
          incompleteReason = details.reason;
        } else if (!incompleteReason) {
          incompleteReason = 'incomplete';
        }
        const extracted = extractResponsesText(resp);
        if (extracted && !completedText) {
          completedText = extracted;
        }
      }

      if (evtType === 'response.output_text.delta' && typeof evt.delta === 'string') {
        deltas.push(evt.delta);
      } else if (evtType === 'response.output_text.done' && typeof evt.text === 'string' && !completedText) {
        completedText = evt.text;
      } else if (evtType === 'response.completed' && evt.response && typeof evt.response === 'object') {
        const resp = evt.response as Record<string, unknown>;
        const details = resp.incomplete_details as Record<string, unknown> | undefined;
        if (details && typeof details.reason === 'string' && details.reason && !incompleteReason) {
          incompleteReason = details.reason;
        }
        const extracted = extractResponsesText(resp);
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
    incompleteReason: incompleteReason || undefined,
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
  timeoutMs: number,
  headerTimeoutMs?: number
): Promise<UpstreamHttpResponse> {
  return new Promise((resolve, reject) => {
    const reqHeaders: Record<string, string> = { ...headers };
    if (body !== undefined) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(body, 'utf8'));
    }
    if (resolvedIp) {
      reqHeaders['Host'] = targetUrl.host;
    }

    const idleTimeoutMs = Math.min(timeoutMs, 22000);
    const effectiveHeaderTimeoutMs =
      typeof headerTimeoutMs === 'number' && headerTimeoutMs > 0
        ? Math.min(timeoutMs, headerTimeoutMs)
        : timeoutMs;
    let settled = false;
    let gotResponse = false;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let headerTimer: ReturnType<typeof setTimeout> | null = null;
    const clearTimers = () => {
      clearTimeout(hardTimer);
      if (headerTimer) {
        clearTimeout(headerTimer);
        headerTimer = null;
      }
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
    };
    const finishError = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimers();
      (err as Error & { gotResponse?: boolean }).gotResponse = gotResponse;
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
        timeout: effectiveHeaderTimeoutMs,
      },
      (res) => {
        gotResponse = true;
        if (headerTimer) {
          clearTimeout(headerTimer);
          headerTimer = null;
        }
        const resetIdleTimer = () => {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            req.destroy(
              Object.assign(
                new Error(`Stream idle timeout sau ${Math.round(idleTimeoutMs / 1000)}s`),
                { code: 'ETIMEDOUT' }
              )
            );
          }, idleTimeoutMs);
        };
        resetIdleTimer();
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          resetIdleTimer();
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimers();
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

    if (effectiveHeaderTimeoutMs < timeoutMs) {
      headerTimer = setTimeout(() => {
        if (!gotResponse) {
          req.destroy(
            Object.assign(
              new Error(`Connect/TTFB timeout sau ${Math.round(effectiveHeaderTimeoutMs / 1000)}s`),
              { code: 'ETIMEDOUT' }
            )
          );
        }
      }, effectiveHeaderTimeoutMs);
    }

    const hardTimer = setTimeout(() => {
      req.destroy(
        Object.assign(new Error(`Request timeout sau ${Math.round(timeoutMs / 1000)}s`), {
          code: 'ETIMEDOUT',
        })
      );
    }, timeoutMs);

    req.on('timeout', () => {
      // Only abort on socket timeout before headers arrive; active streams are governed by idleTimer/hardTimer
      if (!gotResponse) {
        req.destroy(
          Object.assign(new Error(`Socket timeout khi kết nối ${resolvedIp || targetUrl.hostname}`), {
            code: 'ETIMEDOUT',
          })
        );
      }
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
    headerTimeoutMs?: number;
  }
): Promise<UpstreamHttpResponse> {
  const timeoutMs = options.timeoutMs ?? 45000;
  const deadline = Date.now() + timeoutMs;
  const parsed = new URL(targetUrl);

  let ipv4List: string[] = [];
  try {
    const records = await dns.promises.lookup(parsed.hostname, { all: true, family: 4 });
    ipv4List = records.map((r) => r.address).filter(Boolean);
  } catch {
    ipv4List = [];
  }

  let lastErr: unknown;
  const attempts: Array<string | undefined> =
    ipv4List.length > 0 ? ipv4List.slice(0, 3) : [undefined];

  for (const ip of attempts) {
    const remainingMs = deadline - Date.now();
    if (remainingMs < 2000) break;
    // Allow generous TTFB before CDN IP failover so slow reasoning/stream models aren't duplicated
    const maxHeaderWait = options.headerTimeoutMs ?? 14000;
    const headerTimeoutMs =
      attempts.length > 1 ? Math.min(remainingMs, maxHeaderWait) : remainingMs;
    try {
      return await singleHttpsRequest(
        parsed,
        ip,
        options.method,
        options.headers,
        options.body,
        remainingMs,
        headerTimeoutMs
      );
    } catch (err) {
      lastErr = err;
      // If upstream already responded and timed out mid-stream, do NOT retry the same generation on another CDN IP
      if ((err as { gotResponse?: boolean } | null)?.gotResponse) {
        break;
      }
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
    const dbEntries: ExecutionCandidateKey[] = [];
    dbKeys.forEach((item, idx) => {
      if (!dbEntries.some((k) => k.key === item.key)) {
        dbEntries.push({
          keyId: item.id,
          key: item.key,
          vaultIndex: idx,
          source: 'db',
        });
      }
    });
    if (dbEntries.length > 1) {
      const rawStart = Number(startIndex) || 0;
      const safeDbStart = ((Math.floor(rawStart) % dbEntries.length) + dbEntries.length) % dbEntries.length;
      ordered.push(...dbEntries.slice(safeDbStart), ...dbEntries.slice(0, safeDbStart));
    } else {
      ordered.push(...dbEntries);
    }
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

// Xingchi error classification is centralized in ./_aiErrors.ts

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
  if (!(await requireAdminPermission(req, res, 'translator'))) return;
  try {
    const body = parseJsonBody<{
      prompt?: string;
      systemInstruction?: string;
      model?: string;
      apiKeys?: string[];
      startIndex?: number;
      skipDbVault?: boolean;
      disableThinking?: boolean;
    }>(req);

    const {
      prompt,
      systemInstruction,
      model = 'gemini-4-hydrogen',
      apiKeys = [],
      startIndex = 0,
      skipDbVault = false,
      disableThinking,
    } = body;

    if (!prompt || typeof prompt !== 'string') {
      res.status(400).json({ error: 'Thiếu nội dung prompt gửi tới Gemini.' });
      return;
    }

    const isFlashLikeModel = /flash|lite/i.test(String(model));
    let shouldDisableThinking =
      typeof disableThinking === 'boolean' ? disableThinking : isFlashLikeModel;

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

    const dbEntries: ExecutionCandidateKey[] = [];
    dbKeys.forEach((item, idx) => {
      if (!dbEntries.some((k) => k.key === item.key)) {
        dbEntries.push({
          keyId: item.id,
          key: item.key,
          vaultIndex: idx,
          source: 'db',
        });
      }
    });
    if (dbEntries.length > 1) {
      const rawStart = Number(startIndex) || 0;
      const safeDbStart = ((Math.floor(rawStart) % dbEntries.length) + dbEntries.length) % dbEntries.length;
      orderedKeys.push(...dbEntries.slice(safeDbStart), ...dbEntries.slice(0, safeDbStart));
    } else {
      orderedKeys.push(...dbEntries);
    }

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
    let lastClassified: ClassifiedAiError | null = null;
    let consecutiveUnavailable = 0;

    const prioritizedGeminiKeys = prioritizeHealthyKeys('gemini', orderedKeys);
    for (const candidate of prioritizedGeminiKeys) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 3500) {
        lastStatus = 504;
        lastClassified = classifyGeminiError(
          `Hết ngân sách thời gian request (Vercel 60s limit) khi gọi Gemini (${model}).`,
          504
        );
        lastErrorMessage = lastClassified.rawDetail;
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'error',
          message: lastClassified.shortLabel,
        });
        break;
      }

      const perAttemptTimeoutMs = Math.min(42000, Math.max(5000, remainingMs - 2000));
      const controller = new AbortController();
      const abortTimer = setTimeout(() => controller.abort(), perAttemptTimeoutMs);
      const attemptStartedAt = Date.now();

      try {
        // Do not override User-Agent header for Google GenAI SDK requests
        const ai = new GoogleGenAI({
          apiKey: candidate.key,
          httpOptions: {
            timeout: perAttemptTimeoutMs,
          },
        });

        const invokeGenerate = (withThinkingZero: boolean) =>
          withTimeout(
            ai.models.generateContent({
              model,
              contents: prompt,
              config: {
                ...(systemInstruction ? { systemInstruction } : {}),
                ...(withThinkingZero ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
                abortSignal: controller.signal,
              },
            }),
            perAttemptTimeoutMs + 1500,
            `Gemini (${model}) phản hồi quá lâu (>${Math.round(perAttemptTimeoutMs / 1000)}s).`
          );

        let response;
        try {
          response = await invokeGenerate(shouldDisableThinking);
        } catch (firstErr) {
          const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          const isThinkingUnsupported =
            shouldDisableThinking &&
            /thinking|thinkingconfig|thinkingbudget|invalid_argument|unknown name|unsupported/i.test(
              errMsg
            ) &&
            /thinking/i.test(errMsg);
          if (isThinkingUnsupported) {
            shouldDisableThinking = false;
            response = await invokeGenerate(false);
          } else {
            throw firstErr;
          }
        }

        const text = response.text ?? '';
        const latencyMs = Date.now() - attemptStartedAt;
        clearServerKeyCooldown('gemini', candidate.key);
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'success',
          latencyMs,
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
          latencyMs,
          keyAttempts: attempts,
        });
        return;
      } catch (err) {
        const latencyMs = Date.now() - attemptStartedAt;
        const classified = classifyGeminiError(err);
        lastClassified = classified;
        lastStatus = classified.httpStatus || 502;
        lastErrorMessage = classified.rawDetail;

        const isTempRateLimit = classified.code === 'RATE_LIMITED_RPM';
        if (isTempRateLimit) {
          markServerKeyCooldown('gemini', candidate.key, classified.retryDelayMs || 35_000);
        } else if (classified.attemptStatus === 'quota_exhausted') {
          markServerKeyCooldown('gemini', candidate.key, 6 * 3600_000);
        }

        const attemptMessage = classified.rawDetail
          ? `${classified.shortLabel}: ${classified.rawDetail}`.slice(0, 220)
          : classified.shortLabel;

        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: classified.attemptStatus,
          message: attemptMessage,
          latencyMs,
          ...(isTempRateLimit
            ? { rateLimited: true, retryDelayMs: classified.retryDelayMs || 35_000 }
            : {}),
        });

        if (classified.code === 'UPSTREAM_UNAVAILABLE') {
          consecutiveUnavailable++;
        } else {
          consecutiveUnavailable = 0;
        }

        if (classified.stopRotation || consecutiveUnavailable >= 3) {
          break;
        }
      } finally {
        clearTimeout(abortTimer);
      }
    }

    if (!bypassDb) {
      await recordVaultAttemptsSafe('gemini', attempts);
    }

    const fallbackClassified =
      lastClassified || classifyGeminiError(lastErrorMessage, lastStatus);
    const summary = summarizeAttempts(attempts);
    const formattedError = formatStandardizedErrorMessage({
      provider: 'GEMINI',
      model,
      classified: fallbackClassified,
      attemptsCount: attempts.length,
      summary,
    });

    const isUpstreamKeyAuth = fallbackClassified.isKeyAuthError || lastStatus === 401;
    const responseStatus = lastStatus === 401 ? 403 : lastStatus;
    res.status(responseStatus).json({
      error: formattedError,
      code: isUpstreamKeyAuth ? 'UPSTREAM_AI_KEY_ERROR' : undefined,
      errorCode: fallbackClassified.code,
      httpStatus: fallbackClassified.httpStatus,
      reason: fallbackClassified.reason,
      rawDetail: fallbackClassified.rawDetail,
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
  if (!(await requireAdminPermission(req, res, 'translator'))) return;
  try {
    const body = parseJsonBody<{
      prompt?: string;
      systemInstruction?: string;
      baseUrl?: string;
      model?: string;
      wireApi?: 'responses' | 'chat';
      stream?: boolean;
      reasoningEffort?: 'auto' | 'none' | 'minimal' | 'low' | 'medium';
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
      stream: requestedStream,
      reasoningEffort = 'auto',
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

    const ALLOWED_REASONING = new Set(['none', 'minimal', 'low', 'medium']);
    const normalizedReasoning =
      typeof reasoningEffort === 'string' && ALLOWED_REASONING.has(reasoningEffort)
        ? reasoningEffort
        : '';
    // Default stream=true on xingchiapi.com because Xingchi rejects non-streaming calls with HTTP 403
    let preferStream = isXingchiHost ? requestedStream !== false : Boolean(requestedStream);
    let allowReasoningParam = Boolean(normalizedReasoning);

    const attempts: KeyAttempt[] = [];
    let lastStatus = 429;
    let lastErrorMessage = 'Tất cả XingchiAPI Key trong danh sách đều đã hết quota hoặc gặp lỗi.';
    let lastClassified: ClassifiedAiError | null = null;
    let groupModelRetryCount = 0;

    const prioritizedXingchiKeys = prioritizeHealthyKeys('xingchi', orderedKeys);
    for (let keyIdx = 0; keyIdx < prioritizedXingchiKeys.length; keyIdx++) {
      const candidate = prioritizedXingchiKeys[keyIdx];
      const hasMoreKeys = keyIdx < prioritizedXingchiKeys.length - 1;
      const remainingMs = deadline - Date.now();
      if (remainingMs < 4000) {
        lastStatus = 504;
        lastErrorMessage = `Hết thời gian chờ khi gọi XingchiAPI (${model}).`;
        break;
      }
      const perAttemptTimeoutMs = Math.max(8000, Math.min(42000, remainingMs - 2000));
      const attemptStartedAt = Date.now();

      const buildHeadersForMode = (useStream: boolean) =>
        buildXingchiHeaders(candidate.key, httpHeaders, true, useStream);

      const tryResponsesEndpoint = async (
        useListInput: boolean,
        useStream: boolean,
        includeReasoning: boolean
      ) => {
        const inputPayload = useListInput
          ? [
              {
                type: 'message',
                role: 'user',
                content: [{ type: 'input_text', text: prompt }],
              },
            ]
          : prompt;

        const payload: Record<string, unknown> = {
          model,
          instructions: systemInstruction || undefined,
          input: inputPayload,
          store: false,
          ...(useStream ? { stream: true } : {}),
          ...(includeReasoning && normalizedReasoning
            ? { reasoning: { effort: normalizedReasoning } }
            : {}),
        };

        return xingchiHttpRequest(`${cleanBase}/responses`, {
          method: 'POST',
          headers: buildHeadersForMode(useStream),
          body: JSON.stringify(payload),
          timeoutMs: Math.max(8000, Math.min(42000, deadline - Date.now() - 1500)),
          headerTimeoutMs: 14000,
        });
      };

      const tryChatEndpoint = async (useStream: boolean, includeReasoning: boolean) => {
        const messages = [
          ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
          { role: 'user', content: prompt },
        ];
        const payload: Record<string, unknown> = {
          model,
          messages,
          ...(useStream ? { stream: true } : {}),
          ...(includeReasoning && normalizedReasoning
            ? { reasoning_effort: normalizedReasoning }
            : {}),
        };
        return xingchiHttpRequest(`${cleanBase}/chat/completions`, {
          method: 'POST',
          headers: buildHeadersForMode(useStream),
          body: JSON.stringify(payload),
          timeoutMs: Math.max(8000, Math.min(42000, deadline - Date.now() - 1500)),
          headerTimeoutMs: 14000,
        });
      };

      const isStreamRequiredError = (status: number, text: string) =>
        (status === 400 || status === 403) &&
        /stream|流式|非流式|同步调用|non[- ]?stream/i.test(text);

      const isReasoningParamError = (status: number, text: string) =>
        status === 400 &&
        allowReasoningParam &&
        /reasoning|effort|unknown.*param|unsupported.*param|unrecognized/i.test(text);

      let upstream: UpstreamHttpResponse;
      try {
        let usedStream = preferStream;
        let usedListInput = true;
        upstream =
          effectiveWireApi === 'chat'
            ? await tryChatEndpoint(usedStream, allowReasoningParam)
            : await tryResponsesEndpoint(usedListInput, usedStream, allowReasoningParam);

        if (
          !upstream.ok &&
          effectiveWireApi === 'chat' &&
          (/\/v1\/responses|Responses API|chat\/completions/i.test(upstream.text) ||
            upstream.status === 404 ||
            upstream.status === 405)
        ) {
          usedListInput = true;
          upstream = await tryResponsesEndpoint(usedListInput, usedStream, allowReasoningParam);
        }

        // Graceful fallback if upstream rejects reasoning parameter with HTTP 400
        if (!upstream.ok && isReasoningParamError(upstream.status, upstream.text)) {
          allowReasoningParam = false;
          upstream =
            effectiveWireApi === 'chat' && !isXingchiHost
              ? await tryChatEndpoint(usedStream, false)
              : await tryResponsesEndpoint(usedListInput, usedStream, false);
        }

        // Auto-retry with stream=true for BOTH HTTP 400 and HTTP 403 (handles Chinese policy errors)
        if (!upstream.ok && !usedStream && isStreamRequiredError(upstream.status, upstream.text)) {
          usedStream = true;
          preferStream = true;
          upstream =
            effectiveWireApi === 'chat' && !isXingchiHost
              ? await tryChatEndpoint(true, allowReasoningParam)
              : await tryResponsesEndpoint(usedListInput, true, allowReasoningParam);
        }

        if (!upstream.ok && upstream.status === 400 && /input/i.test(upstream.text) && usedListInput) {
          usedListInput = false;
          upstream = await tryResponsesEndpoint(false, usedStream, allowReasoningParam);
        }

        if (
          !upstream.ok &&
          !isXingchiHost &&
          effectiveWireApi === 'responses' &&
          (upstream.status === 404 || upstream.status === 405)
        ) {
          const chatAttempt = await tryChatEndpoint(usedStream, allowReasoningParam);
          if (chatAttempt.ok || !/\/v1\/responses|Responses API/i.test(chatAttempt.text)) {
            upstream = chatAttempt;
          }
        }
      } catch (networkErr) {
        const msg = networkErr instanceof Error ? networkErr.message : String(networkErr);
        const classified = classifyXingchiErrorDetailed(502, msg);
        lastClassified = classified;
        lastStatus = classified.httpStatus;
        lastErrorMessage = classified.rawDetail;
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'error',
          message: msg.slice(0, 180),
          latencyMs: Date.now() - attemptStartedAt,
        });
        // Rotate to next key on transient network/timeout error if enough time budget remains
        if (hasMoreKeys && deadline - Date.now() > 6000) {
          continue;
        }
        if (!bypassDb) await recordVaultAttemptsSafe('xingchi', attempts);
        res.status(classified.httpStatus === 504 ? 504 : 502).json({
          error: formatStandardizedErrorMessage({
            provider: 'XINGCHI',
            model,
            classified,
            attemptsCount: attempts.length,
            summary: summarizeAttempts(attempts),
          }),
          errorCode: classified.code,
          keyAttempts: attempts,
        });
        return;
      }

      const rawText = upstream.text;
      const contentType = upstream.contentType;
      const latencyMs = Date.now() - attemptStartedAt;
      const isSsePayload =
        contentType.includes('text/event-stream') || /^event:\s|^data:\s/m.test(rawText);

      if (isSsePayload) {
        const sse = extractSseText(rawText);
        if (!upstream.ok || sse.error || !sse.text.trim()) {
          const errMsg =
            sse.error ||
            (!upstream.ok
              ? `XingchiAPI lỗi HTTP ${upstream.status}`
              : sse.incompleteReason
              ? `Luồng SSE kết thúc sớm (${sse.incompleteReason}), chưa nhận được bản dịch.`
              : 'Luồng SSE trả về nội dung rỗng.');
          const effectiveStatus = upstream.ok ? 502 : upstream.status;
          const classified = classifyXingchiErrorDetailed(effectiveStatus, errMsg);
          lastClassified = classified;
          lastStatus = classified.httpStatus;
          lastErrorMessage = classified.rawDetail;
          const isTempRateLimit = classified.code === 'RATE_LIMITED_RPM';
          if (isTempRateLimit) {
            markServerKeyCooldown('xingchi', candidate.key, classified.retryDelayMs || 35_000);
          } else if (classified.attemptStatus === 'quota_exhausted') {
            markServerKeyCooldown('xingchi', candidate.key, 6 * 3600_000);
          }
          attempts.push({
            keyId: candidate.keyId,
            index: candidate.vaultIndex,
            maskedKey: maskApiKey(candidate.key),
            source: candidate.source,
            status: classified.attemptStatus,
            message: `${classified.shortLabel}: ${classified.rawDetail}`.slice(0, 220),
            latencyMs,
            ...(isTempRateLimit
              ? { rateLimited: true, retryDelayMs: classified.retryDelayMs || 35_000 }
              : {}),
          });
          if (
            classified.code === 'MODEL_UNAVAILABLE' &&
            /in this group|configured account/i.test(classified.rawDetail) &&
            groupModelRetryCount < 1 &&
            hasMoreKeys
          ) {
            groupModelRetryCount++;
            continue;
          }
          if (classified.stopRotation) break;
          continue;
        }

        clearServerKeyCooldown('xingchi', candidate.key);
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'success',
          latencyMs,
        });
        if (!bypassDb) await recordVaultAttemptsSafe('xingchi', attempts);
        res.status(200).json({
          text: sse.text,
          model,
          provider: 'xingchi',
          usedKeyIndex: candidate.vaultIndex,
          usedSource: candidate.source,
          latencyMs,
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
          (rawText ? rawText.slice(0, 260) : '') ||
          `XingchiAPI lỗi HTTP ${upstream.status}`;
        const classified = classifyXingchiErrorDetailed(upstream.status, errMsg);
        lastClassified = classified;
        lastStatus = classified.httpStatus;
        lastErrorMessage = classified.rawDetail;
        const isTempRateLimit = classified.code === 'RATE_LIMITED_RPM';
        if (isTempRateLimit) {
          markServerKeyCooldown('xingchi', candidate.key, classified.retryDelayMs || 35_000);
        } else if (classified.attemptStatus === 'quota_exhausted') {
          markServerKeyCooldown('xingchi', candidate.key, 6 * 3600_000);
        }
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: classified.attemptStatus,
          message: `${classified.shortLabel}: ${classified.rawDetail}`.slice(0, 220),
          latencyMs,
          ...(isTempRateLimit
            ? { rateLimited: true, retryDelayMs: classified.retryDelayMs || 35_000 }
            : {}),
        });
        if (
          classified.code === 'MODEL_UNAVAILABLE' &&
          /in this group|configured account/i.test(classified.rawDetail) &&
          groupModelRetryCount < 1 &&
          hasMoreKeys
        ) {
          groupModelRetryCount++;
          continue;
        }
        if (classified.stopRotation) break;
        continue;
      }

      const text = jsonOk ? extractResponsesText(parsed) : rawText;
      if (!text.trim()) {
        const classified = classifyXingchiErrorDetailed(
          502,
          'XingchiAPI trả về phản hồi 200 nhưng nội dung rỗng.'
        );
        lastClassified = classified;
        lastStatus = classified.httpStatus;
        lastErrorMessage = classified.rawDetail;
        attempts.push({
          keyId: candidate.keyId,
          index: candidate.vaultIndex,
          maskedKey: maskApiKey(candidate.key),
          source: candidate.source,
          status: 'error',
          message: classified.rawDetail,
          latencyMs,
        });
        if (hasMoreKeys && perAttemptTimeoutMs >= 8000) continue;
        break;
      }

      clearServerKeyCooldown('xingchi', candidate.key);
      attempts.push({
        keyId: candidate.keyId,
        index: candidate.vaultIndex,
        maskedKey: maskApiKey(candidate.key),
        source: candidate.source,
        status: 'success',
        latencyMs,
      });
      if (!bypassDb) await recordVaultAttemptsSafe('xingchi', attempts);
      res.status(200).json({
        text,
        model,
        provider: 'xingchi',
        usedKeyIndex: candidate.vaultIndex,
        usedSource: candidate.source,
        latencyMs,
        keyAttempts: attempts,
      });
      return;
    }

    if (!bypassDb) await recordVaultAttemptsSafe('xingchi', attempts);

    const vaultAttempts = attempts.filter((a) => a.source === 'vault' || a.source === 'db');
    const displayAttempts = vaultAttempts.length > 0 ? vaultAttempts : attempts;
    const fallbackClassified =
      lastClassified || classifyXingchiErrorDetailed(lastStatus, lastErrorMessage);
    const summary = summarizeAttempts(displayAttempts);
    const formattedError = formatStandardizedErrorMessage({
      provider: 'XINGCHI',
      model,
      classified: fallbackClassified,
      attemptsCount: displayAttempts.length || orderedKeys.length,
      summary,
    });

    const isUpstreamKeyAuth = fallbackClassified.isKeyAuthError || lastStatus === 401;
    const responseStatus = lastStatus === 401 ? 403 : lastStatus;
    res.status(responseStatus).json({
      error: formattedError,
      code: isUpstreamKeyAuth ? 'UPSTREAM_AI_KEY_ERROR' : undefined,
      errorCode: fallbackClassified.code,
      httpStatus: fallbackClassified.httpStatus,
      rawDetail: fallbackClassified.rawDetail,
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
  if (!(await requireAdminPermission(req, res, ['translator', 'api']))) return;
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
        lastError = sanitizeErrorDetail(
          data.error?.message ||
            data.message ||
            rawText.slice(0, 220) ||
            `XingchiAPI lỗi HTTP ${upstream.status}`
        );
        continue;
      }

      const models = Array.isArray(data.data) ? data.data.map((m) => m.id).filter(Boolean) : [];
      res.status(200).json({ models });
      return;
    }

    const classified = classifyXingchiErrorDetailed(lastStatus, lastError);
    const responseStatus = lastStatus === 401 ? 403 : lastStatus;
    res.status(responseStatus).json({
      error: `[XINGCHI · MODELS · ${classified.code} · HTTP ${classified.httpStatus}] ${classified.rawDetail}`,
      code: classified.isKeyAuthError || lastStatus === 401 ? 'UPSTREAM_AI_KEY_ERROR' : undefined,
      errorCode: classified.code,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi kết nối danh mục model XingchiAPI.',
    });
  }
}

const DEFAULT_INDEX_TRANSLATE_BASE_URL = 'https://index-translate.bilibili.com/v1';
const DEFAULT_INDEX_TRANSLATE_MODEL = 'Index-Translate-35B-A3B';

function normalizeIndexTranslateChatUrl(rawBaseUrl: string): string {
  const parsed = validateExternalHttpsUrl(rawBaseUrl.trim() || DEFAULT_INDEX_TRANSLATE_BASE_URL);
  let cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath.endsWith('/chat/completions')) {
    if (!cleanPath || cleanPath === '/') {
      cleanPath = '/v1/chat/completions';
    } else if (cleanPath.endsWith('/v1')) {
      cleanPath = `${cleanPath}/chat/completions`;
    } else {
      cleanPath = `${cleanPath}/chat/completions`;
    }
  }
  return `${parsed.origin}${cleanPath}`;
}

export async function handleIndexTranslateRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  if (!(await requireAdminPermission(req, res, 'translator'))) {
    return;
  }

  try {
    const body = parseJsonBody<{
      prompt?: string;
      systemInstruction?: string;
      baseUrl?: string;
      model?: string;
      apiKey?: string;
      temperature?: number;
      maxTokensFactor?: number;
      topP?: number;
      repetitionPenalty?: number;
      disableThinking?: boolean;
      timeoutSec?: number;
    }>(req);

    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    const systemInstruction =
      typeof body.systemInstruction === 'string' ? body.systemInstruction.trim() : '';
    const model =
      typeof body.model === 'string' && body.model.trim()
        ? body.model.trim().slice(0, 120)
        : DEFAULT_INDEX_TRANSLATE_MODEL;
    const rawBaseUrl =
      typeof body.baseUrl === 'string' && body.baseUrl.trim()
        ? body.baseUrl.trim()
        : DEFAULT_INDEX_TRANSLATE_BASE_URL;
    const rawApiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    const rawTemp = Number(body.temperature);
    const temperature = Number.isFinite(rawTemp)
      ? Math.min(1.2, Math.max(0, rawTemp))
      : 0.25;
    const rawFactor = Number(body.maxTokensFactor);
    const maxTokensFactor = Number.isFinite(rawFactor)
      ? Math.min(3.0, Math.max(1.2, rawFactor))
      : 1.8;
    const rawTopP = Number(body.topP);
    const topP = Number.isFinite(rawTopP) ? Math.min(1.0, Math.max(0.5, rawTopP)) : undefined;
    const rawRepPenalty = Number(body.repetitionPenalty);
    const repetitionPenalty = Number.isFinite(rawRepPenalty)
      ? Math.min(1.3, Math.max(1.0, rawRepPenalty))
      : undefined;
    const disableThinking =
      typeof body.disableThinking === 'boolean' ? body.disableThinking : true;
    const rawTimeoutSec = Number(body.timeoutSec);

    if (!prompt.trim()) {
      res.status(400).json({ error: 'Thiếu nội dung prompt gửi tới Index-Translate.' });
      return;
    }

    let endpointUrl: string;
    try {
      endpointUrl = normalizeIndexTranslateChatUrl(rawBaseUrl);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Base URL Index-Translate không hợp lệ.',
      });
      return;
    }

    const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
    if (systemInstruction) {
      messages.push({ role: 'system', content: systemInstruction });
    }
    messages.push({ role: 'user', content: prompt });

    const isBilibiliPublic = endpointUrl.includes('index-translate.bilibili.com');
    const estimatedMaxTokens = Math.min(
      4096,
      Math.max(512, Math.ceil(prompt.length * maxTokensFactor))
    );

    const requestBodyObj: Record<string, unknown> = {
      model,
      messages,
      temperature,
      max_tokens: estimatedMaxTokens,
      // Stream SSE so upstream starts emitting tokens quickly and resets idle socket timer
      stream: true,
    };
    if (topP !== undefined && topP < 1.0) {
      requestBodyObj.top_p = Number(topP.toFixed(2));
    }
    if (repetitionPenalty !== undefined && repetitionPenalty > 1.0) {
      requestBodyObj.repetition_penalty = Number(repetitionPenalty.toFixed(2));
    }
    if (disableThinking) {
      requestBodyObj.chat_template_kwargs = { enable_thinking: false };
    }

    const payload = JSON.stringify(requestBodyObj);

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream, application/json',
      // Required by Bilibili Index-Translate WAF on the public preview endpoint
      'User-Agent': 'Index-Translate-Client/1.0',
    };
    if (rawApiKey) {
      headers['Authorization'] = `Bearer ${rawApiKey}`;
    } else if (isBilibiliPublic) {
      headers['Authorization'] = 'Bearer not-needed';
    }

    const requestedTimeoutMs = Number.isFinite(rawTimeoutSec)
      ? Math.round(Math.min(52, Math.max(15, rawTimeoutSec)) * 1000)
      : isBilibiliPublic
      ? 38000
      : 42000;

    // Keep total budget under Vercel Hobby's 60s hard ceiling; grant full decode window once connected
    const deadline = Date.now() + Math.min(53000, requestedTimeoutMs + (isBilibiliPublic ? 4000 : 8000));
    const maxAttempts = isBilibiliPublic ? 1 : 2;
    let lastStatus = 502;
    let lastErrorText = 'Index-Translate không phản hồi.';
    const startedAt = Date.now();

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const remainingMs = deadline - Date.now();
      if (remainingMs < 5000) {
        lastStatus = 504;
        lastErrorText = `Hết ngân sách thời gian request khi gọi Index-Translate (${model}).`;
        break;
      }

      const timeoutMs = Math.min(requestedTimeoutMs, Math.max(8000, remainingMs - 1500));
      const attemptStartedAt = Date.now();
      try {
        const upstream = await xingchiHttpRequest(endpointUrl, {
          method: 'POST',
          headers,
          body: payload,
          timeoutMs,
        });

        const rawText = upstream.text || '';
        const isTransient =
          upstream.status === 429 ||
          upstream.status === 502 ||
          upstream.status === 503 ||
          upstream.status === 504;

        if (!upstream.ok) {
          let errMsg = '';
          try {
            const parsedErr = JSON.parse(rawText) as {
              error?: { message?: string } | string;
              message?: string;
            };
            if (typeof parsedErr.error === 'string') {
              errMsg = parsedErr.error;
            } else if (parsedErr.error && typeof parsedErr.error.message === 'string') {
              errMsg = parsedErr.error.message;
            } else if (typeof parsedErr.message === 'string') {
              errMsg = parsedErr.message;
            }
          } catch {
            errMsg = '';
          }

          lastStatus = upstream.status;
          lastErrorText = sanitizeErrorDetail(
            errMsg || rawText.slice(0, 260) || `Index-Translate lỗi HTTP ${upstream.status}`
          );

          if (isTransient && attempt < maxAttempts && deadline - Date.now() > 8000) {
            await new Promise((resolve) => setTimeout(resolve, 900));
            continue;
          }
          break;
        }

        let text = '';
        if (rawText.trim().startsWith('data:')) {
          const sse = extractSseText(rawText);
          if (sse.error) {
            lastStatus = 502;
            lastErrorText = sanitizeErrorDetail(sse.error);
            break;
          }
          text = sse.text;
        } else {
          try {
            const data = JSON.parse(rawText) as Record<string, unknown>;
            text = extractResponsesText(data);
          } catch {
            lastStatus = 502;
            lastErrorText = sanitizeErrorDetail(
              `Index-Translate trả về dữ liệu không phải JSON hợp lệ: ${rawText.slice(0, 180)}`
            );
            break;
          }
        }

        if (!text.trim()) {
          lastStatus = 502;
          lastErrorText = 'Index-Translate trả về nội dung rỗng.';
          break;
        }

        const latencyMs = Date.now() - startedAt;
        // Approximate Vietnamese output tokens (~3.6 chars/token) for live benchmark readout
        const approxOutputTokens = Math.max(1, Math.round(text.length / 3.6));
        const estimatedTokPerSec =
          latencyMs > 0 ? Number(((approxOutputTokens * 1000) / latencyMs).toFixed(1)) : 0;

        res.status(200).json({
          text,
          provider: 'index_translate',
          model,
          latencyMs,
          completionChars: text.length,
          estimatedTokPerSec,
        });
        return;
      } catch (err) {
        const attemptElapsed = Date.now() - attemptStartedAt;
        lastStatus = 504;
        const rawErr = sanitizeErrorDetail(
          err instanceof Error ? err.message : 'Lỗi kết nối tới Index-Translate.'
        );
        lastErrorText = isBilibiliPublic
          ? `${rawErr} (Server công khai Bilibili thường chậm ~12–27 tok/s. Hãy giảm "Ký tự tối đa / mảnh" xuống 250–350 hoặc chuyển sang Index-Translate-2B / model dự phòng.)`
          : rawErr;
        // Fail fast on slow timeouts so client adaptive splitter can halve the chunk immediately
        if (attemptElapsed >= 10000) {
          break;
        }
        if (attempt < maxAttempts && deadline - Date.now() > 10000) {
          await new Promise((resolve) => setTimeout(resolve, 700));
          continue;
        }
        break;
      }
    }

    const codeLabel =
      lastStatus === 429
        ? 'QUOTA_EXHAUSTED'
        : lastStatus === 504
        ? 'TIMEOUT'
        : lastStatus === 401 || lastStatus === 403
        ? 'AUTH_ERROR'
        : 'UPSTREAM_ERROR';

    res.status(lastStatus).json({
      error: `[INDEX_TRANSLATE · ${codeLabel} · HTTP ${lastStatus}] ${lastErrorText}`,
      errorCode: codeLabel,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi nội bộ khi gọi Index-Translate.',
    });
  }
}

const DEFAULT_FREE_OPENAI_BASE_URL = 'https://api.siliconflow.cn/v1';
const DEFAULT_FREE_OPENAI_MODEL = 'tencent/Hunyuan-MT-7B';

function maskApiKeySafe(key: string): string {
  const clean = key.trim();
  if (clean.length <= 8) return `${clean.slice(0, 2)}***${clean.slice(-2)}`;
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

function normalizeOpenAIChatUrl(rawBaseUrl: string): string {
  const parsed = validateExternalHttpsUrl(rawBaseUrl.trim() || DEFAULT_FREE_OPENAI_BASE_URL);
  if (parsed.username || parsed.password) {
    throw new Error('URL endpoint không được chứa thông tin đăng nhập trực tiếp.');
  }
  let cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath.endsWith('/chat/completions')) {
    if (!cleanPath || cleanPath === '/') {
      cleanPath = '/v1/chat/completions';
    } else if (cleanPath.endsWith('/v1') || /\/v\d+$/.test(cleanPath)) {
      cleanPath = `${cleanPath}/chat/completions`;
    } else {
      cleanPath = `${cleanPath}/chat/completions`;
    }
  }
  return `${parsed.origin}${cleanPath}`;
}

export async function handleFreeOpenAIRequest(
  req: ApiRequestLike,
  res: ApiResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  if (!(await requireAdminPermission(req, res, 'translator'))) {
    return;
  }

  try {
    const body = parseJsonBody<{
      prompt?: string;
      systemInstruction?: string;
      baseUrl?: string;
      model?: string;
      apiKeys?: unknown;
      apiKey?: string;
      temperature?: number;
      startIndexOffset?: number;
      presetId?: string;
    }>(req);

    const prompt = typeof body.prompt === 'string' ? body.prompt : '';
    const systemInstruction =
      typeof body.systemInstruction === 'string' ? body.systemInstruction.trim() : '';
    const rawBaseUrl =
      typeof body.baseUrl === 'string' && body.baseUrl.trim()
        ? body.baseUrl.trim()
        : DEFAULT_FREE_OPENAI_BASE_URL;
    const model =
      typeof body.model === 'string' && body.model.trim()
        ? body.model.trim().slice(0, 140)
        : DEFAULT_FREE_OPENAI_MODEL;
    const rawTemp = Number(body.temperature);
    const temperature = Number.isFinite(rawTemp)
      ? Math.min(1.5, Math.max(0, rawTemp))
      : 0.25;
    const presetLabel =
      typeof body.presetId === 'string' && body.presetId.trim()
        ? body.presetId.trim().slice(0, 32).toUpperCase()
        : 'FREE_OPENAI';

    if (!prompt.trim()) {
      res.status(400).json({ error: 'Thiếu nội dung prompt gửi tới API miễn phí.' });
      return;
    }

    let endpointUrl: string;
    try {
      endpointUrl = normalizeOpenAIChatUrl(rawBaseUrl);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'Base URL không hợp lệ.',
      });
      return;
    }

    const parsedEndpoint = new URL(endpointUrl);
    const hostname = parsedEndpoint.hostname.toLowerCase();

    const collectedKeys: string[] = [];
    const seen = new Set<string>();
    const pushKey = (candidate: unknown) => {
      if (typeof candidate !== 'string') return;
      const clean = candidate.trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      collectedKeys.push(clean);
    };

    if (Array.isArray(body.apiKeys)) {
      for (const item of body.apiKeys) {
        if (typeof item === 'string') {
          pushKey(item);
        } else if (item && typeof item === 'object' && 'key' in item) {
          pushKey((item as { key?: unknown }).key);
        }
      }
    }
    pushKey(body.apiKey);

    // Allow empty key only for custom endpoints that do not require auth
    const keyList = collectedKeys.length > 0 ? collectedKeys.slice(0, 20) : [''];
    const rawOffset = Number(body.startIndexOffset);
    const startOffset =
      Number.isFinite(rawOffset) && keyList.length > 0
        ? ((Math.floor(rawOffset) % keyList.length) + keyList.length) % keyList.length
        : 0;
    const orderedIndices = keyList.map((_, i) => (startOffset + i) % keyList.length);

    const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
    if (systemInstruction) {
      messages.push({ role: 'system', content: systemInstruction });
    }
    messages.push({ role: 'user', content: prompt });

    const payload = JSON.stringify({
      model,
      messages,
      temperature,
      stream: false,
    });

    const isOpenRouter = hostname === 'openrouter.ai' || hostname.endsWith('.openrouter.ai');
    const isBilibiliIndex = hostname.includes('index-translate.bilibili.com');
    const maxTries = Math.min(orderedIndices.length, 6);
    const deadline = Date.now() + 50000;
    const startedAt = Date.now();
    const attempts: Array<{
      index: number;
      maskedKey: string;
      status: 'success' | 'quota_exhausted' | 'invalid' | 'error';
      message?: string;
      latencyMs: number;
      rateLimited?: boolean;
      retryDelayMs?: number;
    }> = [];

    let lastStatus = 502;
    let lastErrorText = 'API miễn phí không phản hồi.';
    let lastErrorCode = 'UPSTREAM_ERROR';

    for (let tryIdx = 0; tryIdx < maxTries; tryIdx += 1) {
      const keyIndex = orderedIndices[tryIdx];
      const currentKey = keyList[keyIndex];
      const masked = currentKey ? maskApiKeySafe(currentKey) : 'no-key';
      const remainingMs = deadline - Date.now();
      if (remainingMs < 4000) {
        lastStatus = 504;
        lastErrorCode = 'TIMEOUT';
        lastErrorText = `Hết thời gian chờ khi gọi ${presetLabel} (${model}).`;
        break;
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (currentKey) {
        headers['Authorization'] = `Bearer ${currentKey}`;
      } else if (isBilibiliIndex) {
        headers['Authorization'] = 'Bearer not-needed';
      }
      if (isBilibiliIndex) {
        headers['User-Agent'] = 'Index-Translate-Client/1.0';
      }
      if (isOpenRouter) {
        headers['HTTP-Referer'] = 'https://vanmaccac.app';
        headers['X-Title'] = 'Van Mac Cac';
      }

      const attemptStart = Date.now();
      const timeoutMs = Math.min(34000, Math.max(6000, remainingMs - 1500));

      try {
        const upstream = await xingchiHttpRequest(endpointUrl, {
          method: 'POST',
          headers,
          body: payload,
          timeoutMs,
        });

        const attemptLatency = Date.now() - attemptStart;
        const rawText = upstream.text || '';

        if (!upstream.ok) {
          let errMsg = '';
          try {
            const parsedErr = JSON.parse(rawText) as {
              error?: { message?: string } | string;
              message?: string;
            };
            if (typeof parsedErr.error === 'string') {
              errMsg = parsedErr.error;
            } else if (parsedErr.error && typeof parsedErr.error.message === 'string') {
              errMsg = parsedErr.error.message;
            } else if (typeof parsedErr.message === 'string') {
              errMsg = parsedErr.message;
            }
          } catch {
            errMsg = '';
          }

          const safeDetail = sanitizeErrorDetail(
            errMsg || rawText.slice(0, 260) || `HTTP ${upstream.status}`
          );
          lastStatus = upstream.status;
          lastErrorText = safeDetail;

          if (upstream.status === 429) {
            const classified = classifyXingchiErrorDetailed(upstream.status, safeDetail);
            const isTempRateLimit = classified.code === 'RATE_LIMITED_RPM';
            lastErrorCode = isTempRateLimit ? 'RATE_LIMITED_RPM' : 'QUOTA_EXHAUSTED';
            attempts.push({
              index: keyIndex,
              maskedKey: masked,
              status: classified.attemptStatus,
              message: `${classified.shortLabel}: ${classified.rawDetail}`.slice(0, 220),
              latencyMs: attemptLatency,
              ...(isTempRateLimit
                ? { rateLimited: true, retryDelayMs: classified.retryDelayMs || 35_000 }
                : {}),
            });
            if (tryIdx + 1 < maxTries) continue;
            break;
          }

          if (upstream.status === 401 || upstream.status === 403) {
            lastErrorCode = 'AUTH_ERROR';
            attempts.push({
              index: keyIndex,
              maskedKey: masked,
              status: 'invalid',
              message: safeDetail,
              latencyMs: attemptLatency,
            });
            if (tryIdx + 1 < maxTries) continue;
            break;
          }

          lastErrorCode = upstream.status === 504 ? 'TIMEOUT' : 'UPSTREAM_ERROR';
          attempts.push({
            index: keyIndex,
            maskedKey: masked,
            status: 'error',
            message: safeDetail,
            latencyMs: attemptLatency,
          });
          if (
            (upstream.status === 502 || upstream.status === 503 || upstream.status === 504) &&
            tryIdx + 1 < maxTries
          ) {
            continue;
          }
          break;
        }

        let text = '';
        if (rawText.trim().startsWith('data:')) {
          const sse = extractSseText(rawText);
          if (sse.error) {
            lastStatus = 502;
            lastErrorCode = 'UPSTREAM_ERROR';
            lastErrorText = sanitizeErrorDetail(sse.error);
            attempts.push({
              index: keyIndex,
              maskedKey: masked,
              status: 'error',
              message: lastErrorText,
              latencyMs: attemptLatency,
            });
            break;
          }
          text = sse.text;
        } else {
          try {
            const data = JSON.parse(rawText) as Record<string, unknown>;
            text = extractResponsesText(data);
          } catch {
            lastStatus = 502;
            lastErrorCode = 'UPSTREAM_ERROR';
            lastErrorText = sanitizeErrorDetail(
              `Endpoint trả về dữ liệu không phải JSON hợp lệ: ${rawText.slice(0, 180)}`
            );
            attempts.push({
              index: keyIndex,
              maskedKey: masked,
              status: 'error',
              message: lastErrorText,
              latencyMs: attemptLatency,
            });
            break;
          }
        }

        if (!text.trim()) {
          lastStatus = 502;
          lastErrorCode = 'UPSTREAM_ERROR';
          lastErrorText = `${presetLabel} trả về nội dung rỗng.`;
          attempts.push({
            index: keyIndex,
            maskedKey: masked,
            status: 'error',
            message: lastErrorText,
            latencyMs: attemptLatency,
          });
          break;
        }

        attempts.push({
          index: keyIndex,
          maskedKey: masked,
          status: 'success',
          latencyMs: attemptLatency,
        });

        res.status(200).json({
          text,
          provider: 'free_openai',
          model,
          usedKeyIndex: keyIndex,
          attempts,
          latencyMs: Date.now() - startedAt,
        });
        return;
      } catch (err) {
        const attemptLatency = Date.now() - attemptStart;
        lastStatus = 504;
        lastErrorCode = 'TIMEOUT';
        lastErrorText = sanitizeErrorDetail(
          err instanceof Error ? err.message : `Lỗi kết nối tới ${presetLabel}.`
        );
        attempts.push({
          index: keyIndex,
          maskedKey: masked,
          status: 'error',
          message: lastErrorText,
          latencyMs: attemptLatency,
        });
        if (tryIdx + 1 < maxTries && deadline - Date.now() > 8000) {
          continue;
        }
        break;
      }
    }

    res.status(lastStatus).json({
      error: `[${presetLabel} · ${lastErrorCode} · HTTP ${lastStatus}] ${lastErrorText}`,
      errorCode: lastErrorCode,
      attempts,
      latencyMs: Date.now() - startedAt,
    });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi nội bộ khi gọi API miễn phí.',
    });
  }
}
