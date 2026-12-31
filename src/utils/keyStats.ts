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

export interface AiPerformanceStore {
  models: Record<string, ProviderModelStat>;
  cooldowns: Record<string, KeyCooldownRecord>; // keyed by `${provider}:${maskedKey}`
}

const STORAGE_STATS_KEY = 'vanmaccac_ai_perf_stats_v1';
const BASE_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 300_000;

let cachedStore: AiPerformanceStore | null = null;
let flushTimer: number | null = null;

function readStore(): AiPerformanceStore {
  if (cachedStore) return cachedStore;
  try {
    const raw = localStorage.getItem(STORAGE_STATS_KEY);
    if (!raw) {
      cachedStore = { models: {}, cooldowns: {} };
      return cachedStore;
    }
    const parsed = JSON.parse(raw) as Partial<AiPerformanceStore>;
    cachedStore = {
      models: parsed.models && typeof parsed.models === 'object' ? parsed.models : {},
      cooldowns: parsed.cooldowns && typeof parsed.cooldowns === 'object' ? parsed.cooldowns : {},
    };
    return cachedStore;
  } catch {
    cachedStore = { models: {}, cooldowns: {} };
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

export function clearKeyCooldown(provider: 'gemini' | 'xingchi' | 'free_openai', maskedKey: string): void {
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
  return {
    models: { ...store.models },
    cooldowns: activeCooldowns,
  };
}

export function resetAllAiStats(): void {
  cachedStore = { models: {}, cooldowns: {} };
  try {
    localStorage.removeItem(STORAGE_STATS_KEY);
  } catch {
    // ignore
  }
}

export function clearAllKeyCooldowns(): void {
  const store = readStore();
  store.cooldowns = {};
  scheduleFlush();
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

