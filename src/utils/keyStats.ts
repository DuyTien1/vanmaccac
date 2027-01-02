import type { AIProviderType } from '../types/xianxia';

export interface ProviderModelStat {
  key: string; // `${provider}:${model}`
  provider: AIProviderType;
  model: string;
  successCount: number;
  failCount: number;
  rateLimitCount: number;
  totalLatencyMs: number;
  lastUsedAt: number;
}

export interface KeyCooldownRecord {
  cooldownUntil: number;
  strikes: number;
  lastRateLimitAt: number;
}

export interface KeyHealthStat {
  key: string; // `${provider}:${maskedKey}`
  provider: 'gemini' | 'xingchi' | 'free_openai';
  maskedKey: string;
  totalCalls: number;
  successCount: number;
  errorCount: number;
  rateLimitCount: number;
  quotaErrorCount: number;
  consecutiveErrors: number;
  lastError?: string;
  lastErrorAt?: number;
  lastSuccessAt?: number;
  isolated?: boolean;
  isolatedReason?: string;
  isolatedAt?: number;
}

export interface AiPerformanceStore {
  models: Record<string, ProviderModelStat>;
  cooldowns: Record<string, KeyCooldownRecord>; // keyed by `${provider}:${maskedKey}`
  keys: Record<string, KeyHealthStat>; // keyed by `${provider}:${maskedKey}`
}

const STORAGE_STATS_KEY = 'vanmaccac_ai_perf_stats_v1';
const BASE_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 300_000;
const AUTO_ISOLATE_CONSECUTIVE_ERRORS = 5;

let cachedStore: AiPerformanceStore | null = null;
let flushTimer: number | null = null;

function readStore(): AiPerformanceStore {
  if (cachedStore) return cachedStore;
  try {
    const raw = localStorage.getItem(STORAGE_STATS_KEY);
    if (!raw) {
      cachedStore = { models: {}, cooldowns: {}, keys: {} };
      return cachedStore;
    }
    const parsed = JSON.parse(raw) as Partial<AiPerformanceStore>;
    cachedStore = {
      models: parsed.models && typeof parsed.models === 'object' ? parsed.models : {},
      cooldowns: parsed.cooldowns && typeof parsed.cooldowns === 'object' ? parsed.cooldowns : {},
      keys: parsed.keys && typeof parsed.keys === 'object' ? parsed.keys : {},
    };
    return cachedStore;
  } catch {
    cachedStore = { models: {}, cooldowns: {}, keys: {} };
    return cachedStore;
  }
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    if (!cachedStore) return;
    try {
      localStorage.setItem(STORAGE_STATS_KEY, JSON.stringify(cachedStore));
    } catch {
      // ignore storage quota errors
    }
  }, 400);
}

export function flushAiStatsNow(): void {
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (!cachedStore) return;
  try {
    localStorage.setItem(STORAGE_STATS_KEY, JSON.stringify(cachedStore));
  } catch {
    // ignore storage quota errors
  }
}

export function recordModelCallStat(params: {
  provider: AIProviderType;
  model: string;
  ok: boolean;
  latencyMs: number;
  rateLimited?: boolean;
}): void {
  const store = readStore();
  const id = `${params.provider}:${params.model}`;
  const prev = store.models[id] || {
    key: id,
    provider: params.provider,
    model: params.model,
    successCount: 0,
    failCount: 0,
    rateLimitCount: 0,
    totalLatencyMs: 0,
    lastUsedAt: 0,
  };
  if (params.ok) {
    prev.successCount += 1;
    prev.totalLatencyMs += Math.max(0, Math.round(params.latencyMs));
  } else {
    prev.failCount += 1;
    if (params.rateLimited) prev.rateLimitCount += 1;
  }
  prev.lastUsedAt = Date.now();
  store.models[id] = prev;
  scheduleFlush();
}

export function recordKeyCallStat(params: {
  provider: 'gemini' | 'xingchi' | 'free_openai';
  maskedKey: string;
  status: 'success' | 'quota_exhausted' | 'invalid' | 'error';
  rateLimited?: boolean;
  message?: string;
}): KeyHealthStat | null {
  if (!params.maskedKey) return null;
  const store = readStore();
  const id = `${params.provider}:${params.maskedKey}`;
  const now = Date.now();
  const prev: KeyHealthStat = store.keys[id] || {
    key: id,
    provider: params.provider,
    maskedKey: params.maskedKey,
    totalCalls: 0,
    successCount: 0,
    errorCount: 0,
    rateLimitCount: 0,
    quotaErrorCount: 0,
    consecutiveErrors: 0,
  };

  prev.totalCalls += 1;
  if (params.status === 'success') {
    prev.successCount += 1;
    prev.consecutiveErrors = 0;
    prev.lastSuccessAt = now;
  } else {
    prev.errorCount += 1;
    prev.consecutiveErrors += 1;
    prev.lastErrorAt = now;
    if (params.message) {
      prev.lastError = params.message.slice(0, 240);
    }
    if (params.rateLimited) {
      prev.rateLimitCount += 1;
    }
    if (params.status === 'quota_exhausted') {
      prev.quotaErrorCount += 1;
    }
    // Auto-quarantine locally after repeated consecutive hard errors so rotation stops hitting a broken key
    if (
      !prev.isolated &&
      (params.status === 'invalid' || prev.consecutiveErrors >= AUTO_ISOLATE_CONSECUTIVE_ERRORS)
    ) {
      prev.isolated = true;
      prev.isolatedAt = now;
      prev.isolatedReason =
        params.status === 'invalid'
          ? 'Tự cô lập: Key không hợp lệ'
          : `Tự cô lập: Lỗi ${prev.consecutiveErrors} lần liên tiếp`;
    }
  }

  store.keys[id] = prev;
  scheduleFlush();
  return { ...prev };
}

export function setKeyIsolatedLocal(
  provider: 'gemini' | 'xingchi' | 'free_openai',
  maskedKey: string,
  isolated: boolean,
  reason?: string
): void {
  if (!maskedKey) return;
  const store = readStore();
  const id = `${provider}:${maskedKey}`;
  const prev: KeyHealthStat = store.keys[id] || {
    key: id,
    provider,
    maskedKey,
    totalCalls: 0,
    successCount: 0,
    errorCount: 0,
    rateLimitCount: 0,
    quotaErrorCount: 0,
    consecutiveErrors: 0,
  };
  if (isolated) {
    prev.isolated = true;
    prev.isolatedAt = Date.now();
    prev.isolatedReason = (reason || 'Cô lập thủ công').slice(0, 180);
  } else {
    prev.isolated = false;
    prev.isolatedAt = undefined;
    prev.isolatedReason = undefined;
    prev.consecutiveErrors = 0;
  }
  store.keys[id] = prev;
  flushAiStatsNow();
}

export function isKeyIsolatedLocal(
  provider: 'gemini' | 'xingchi' | 'free_openai',
  maskedKey: string
): boolean {
  if (!maskedKey) return false;
  const store = readStore();
  return Boolean(store.keys[`${provider}:${maskedKey}`]?.isolated);
}

export function getKeyHealthStat(
  provider: 'gemini' | 'xingchi' | 'free_openai',
  maskedKey: string
): KeyHealthStat | null {
  if (!maskedKey) return null;
  const store = readStore();
  const rec = store.keys[`${provider}:${maskedKey}`];
  return rec ? { ...rec } : null;
}

export function resetKeyStatsLocal(
  provider: 'gemini' | 'xingchi' | 'free_openai',
  maskedKey?: string
): void {
  const store = readStore();
  if (maskedKey) {
    const id = `${provider}:${maskedKey}`;
    if (store.keys[id]) {
      store.keys[id] = {
        ...store.keys[id],
        totalCalls: 0,
        successCount: 0,
        errorCount: 0,
        rateLimitCount: 0,
        quotaErrorCount: 0,
        consecutiveErrors: 0,
        lastError: undefined,
        lastErrorAt: undefined,
      };
    }
    if (store.cooldowns[id]) {
      delete store.cooldowns[id];
    }
  } else {
    for (const [id, rec] of Object.entries(store.keys)) {
      if (rec.provider === provider) {
        store.keys[id] = {
          ...rec,
          totalCalls: 0,
          successCount: 0,
          errorCount: 0,
          rateLimitCount: 0,
          quotaErrorCount: 0,
          consecutiveErrors: 0,
          lastError: undefined,
          lastErrorAt: undefined,
        };
      }
    }
    for (const id of Object.keys(store.cooldowns)) {
      if (id.startsWith(`${provider}:`)) {
        delete store.cooldowns[id];
      }
    }
  }
  flushAiStatsNow();
}

export function removeKeyStatsLocal(
  provider: 'gemini' | 'xingchi' | 'free_openai',
  maskedKey: string
): void {
  if (!maskedKey) return;
  const store = readStore();
  const id = `${provider}:${maskedKey}`;
  delete store.keys[id];
  delete store.cooldowns[id];
  scheduleFlush();
}

export function recordKeyCooldown(
  provider: 'gemini' | 'xingchi' | 'free_openai',
  maskedKey: string,
  retryAfterMs?: number
): void {
  if (!maskedKey) return;
  const store = readStore();
  const id = `${provider}:${maskedKey}`;
  const now = Date.now();
  const prev = store.cooldowns[id];
  const strikes = prev && now - prev.lastRateLimitAt < 10 * 60_000 ? prev.strikes + 1 : 1;
  const duration =
    retryAfterMs && retryAfterMs > 0
      ? Math.min(MAX_COOLDOWN_MS, retryAfterMs)
      : Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * Math.pow(2, Math.min(strikes - 1, 3)));
  store.cooldowns[id] = {
    cooldownUntil: now + duration,
    strikes,
    lastRateLimitAt: now,
  };
  scheduleFlush();
}

export function clearKeyCooldown(
  provider: 'gemini' | 'xingchi' | 'free_openai',
  maskedKey: string
): void {
  if (!maskedKey) return;
  const store = readStore();
  const id = `${provider}:${maskedKey}`;
  if (store.cooldowns[id]) {
    delete store.cooldowns[id];
    scheduleFlush();
  }
}

export function getActiveCooldownUntil(
  provider: 'gemini' | 'xingchi' | 'free_openai',
  maskedKey: string
): number {
  const store = readStore();
  const rec = store.cooldowns[`${provider}:${maskedKey}`];
  if (!rec) return 0;
  return rec.cooldownUntil > Date.now() ? rec.cooldownUntil : 0;
}

export function getAiPerformanceSnapshot(): AiPerformanceStore {
  const store = readStore();
  const now = Date.now();
  const activeCooldowns: Record<string, KeyCooldownRecord> = {};
  for (const [k, rec] of Object.entries(store.cooldowns)) {
    if (rec.cooldownUntil > now) {
      activeCooldowns[k] = { ...rec };
    }
  }
  const clonedKeys: Record<string, KeyHealthStat> = {};
  for (const [k, rec] of Object.entries(store.keys)) {
    clonedKeys[k] = { ...rec };
  }
  return {
    models: { ...store.models },
    cooldowns: activeCooldowns,
    keys: clonedKeys,
  };
}

export function resetAllAiStats(): void {
  const store = readStore();
  cachedStore = { models: {}, cooldowns: {}, keys: store.keys };
  flushAiStatsNow();
}

export function clearAllKeyCooldowns(): void {
  const store = readStore();
  store.cooldowns = {};
  flushAiStatsNow();
}

export function countCooldownKeys(
  provider: 'gemini' | 'xingchi' | 'free_openai',
  maskedKeys: string[]
): { coolingCount: number; minRemainingSec: number } {
  if (maskedKeys.length === 0) return { coolingCount: 0, minRemainingSec: 0 };
  const store = readStore();
  const now = Date.now();
  let coolingCount = 0;
  let minUntil = Infinity;
  for (const masked of maskedKeys) {
    if (!masked) continue;
    const rec = store.cooldowns[`${provider}:${masked}`];
    if (rec && rec.cooldownUntil > now) {
      coolingCount++;
      if (rec.cooldownUntil < minUntil) minUntil = rec.cooldownUntil;
    }
  }
  return {
    coolingCount,
    minRemainingSec: minUntil < Infinity ? Math.max(1, Math.ceil((minUntil - now) / 1000)) : 0,
  };
}
