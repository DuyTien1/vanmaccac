import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import {
  hasSessionPermission,
  requireAdminPermission,
} from './_adminAuth.ts';
import { classifyGeminiError, classifyXingchiErrorDetailed } from './_aiErrors.ts';

export type VaultProvider = 'gemini' | 'xingchi';
export type SettingsProvider = VaultProvider | 'index_translate' | 'free_openai';
export type VaultKeyStatus = 'active' | 'ready' | 'quota_exhausted' | 'invalid';

export interface VaultRequestLike {
  method?: string;
  body?: unknown;
  query?: Record<string, unknown>;
  url?: string;
  headers?: IncomingMessage['headers'];
}

export interface VaultResponseLike {
  status: (code: number) => VaultResponseLike;
  json: (payload: unknown) => void;
}

export interface VaultKeyPublic {
  id: string;
  provider: VaultProvider;
  label: string;
  masked: string;
  status: VaultKeyStatus;
  usageCount: number;
  lastError?: string;
  lastUsedAt?: number;
  createdAt: number;
  source: 'db';
}

export interface VaultDecryptedKey {
  id: string;
  provider: VaultProvider;
  key: string;
  masked: string;
  status: VaultKeyStatus;
  usageCount: number;
}

export interface VaultSettingsPayload {
  activeProvider: SettingsProvider;
  autoFallback: boolean;
  primarySlot: { provider: SettingsProvider; model: string };
  secondarySlot: { provider: SettingsProvider; model: string } | null;
  geminiModel: string;
  xingchi: {
    baseUrl: string;
    modelCatalogUrl: string;
    model: string;
    wireApi: 'responses' | 'chat';
    httpHeaders: Record<string, string>;
    discoveredModels: string[];
    stream?: boolean;
    reasoningEffort?: 'auto' | 'none' | 'minimal' | 'low' | 'medium';
  };
  indexTranslate: {
    baseUrl: string;
    model: string;
    temperature: number;
    chunkChars: number;
    unlockSafetyCap?: boolean;
    maxLeftoverHanzi?: number;
    contextChars?: number;
    promptFormat?: 'standard' | 'inst_trans';
    maxConcurrency?: number;
    adaptiveThrottle?: boolean;
    timeoutSec?: number;
    maxSplitDepth?: 0 | 1 | 2;
    maxTokensFactor?: number;
    topP?: number;
    repetitionPenalty?: number;
    disableThinking?: boolean;
  };
  freeOpenAI: {
    presetId: string;
    baseUrl: string;
    model: string;
    temperature: number;
    chunkChars: number;
    profiles: Record<
      string,
      { baseUrl: string; model: string; temperature: number; chunkChars: number }
    >;
  };
}

interface DbKeyRow {
  id: string;
  provider: VaultProvider;
  label: string | null;
  masked: string;
  encrypted_key?: string;
  status: VaultKeyStatus;
  usage_count: number | null;
  last_error: string | null;
  last_used_at: number | string | null;
  created_at: number | string | null;
}

const AES_ALGO = 'aes-256-gcm';
const IV_BYTES = 12;

let cachedVaultPool: Pool | null = null;
let cachedVaultPoolUrl = '';
let vaultSchemaInitializedForUrl = '';

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function getNormalizedSupabaseUrl(): string {
  const raw = cleanEnvValue(process.env.VITE_SUPABASE_URL);
  if (!raw) return '';
  try {
    return new URL(raw).origin;
  } catch {
    return '';
  }
}

function getServiceRoleKey(): string {
  return cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function getDatabaseUrl(): string {
  return cleanEnvValue(process.env.DATABASE_URL);
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 10) return '***';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

function getSupabaseCredentials(): { url: string; serviceRoleKey: string } | null {
  const url = getNormalizedSupabaseUrl();
  const serviceRoleKey = getServiceRoleKey();
  if (!url || !serviceRoleKey) return null;
  return { url, serviceRoleKey };
}

function getServiceRoleClient(): SupabaseClient | null {
  const creds = getSupabaseCredentials();
  if (!creds) return null;
  return createClient(creds.url, creds.serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function shouldUseSslForPg(connectionString: string): boolean | { rejectUnauthorized: boolean } {
  const lower = connectionString.toLowerCase();
  if (
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('sslmode=disable')
  ) {
    return false;
  }
  return { rejectUnauthorized: false };
}

function getPgPool(): Pool | null {
  const connStr = getDatabaseUrl();
  if (!connStr) return null;
  if (cachedVaultPool && cachedVaultPoolUrl === connStr) {
    return cachedVaultPool;
  }
  if (cachedVaultPool) {
    void cachedVaultPool.end().catch(() => {});
  }
  cachedVaultPoolUrl = connStr;
  vaultSchemaInitializedForUrl = '';
  cachedVaultPool = new Pool({
    connectionString: connStr,
    ssl: shouldUseSslForPg(connStr),
    max: 4,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  return cachedVaultPool;
}

async function ensureVaultSchemaPg(pool: Pool): Promise<void> {
  const connStr = getDatabaseUrl();
  if (vaultSchemaInitializedForUrl === connStr) return;

  const client = await pool.connect();
  try {
    await client.query(`
      create table if not exists public.ai_provider_keys (
        id uuid primary key default gen_random_uuid(),
        provider text not null check (provider in ('gemini', 'xingchi')),
        label text not null default '',
        masked text not null,
        encrypted_key text not null,
        key_fingerprint text not null,
        status text not null default 'ready' check (status in ('active', 'ready', 'quota_exhausted', 'invalid')),
        usage_count integer not null default 0,
        last_error text,
        last_used_at bigint,
        created_at bigint not null default (extract(epoch from now()) * 1000)::bigint,
        updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
      );

      create unique index if not exists idx_ai_provider_keys_fingerprint
        on public.ai_provider_keys (provider, key_fingerprint);

      create index if not exists idx_ai_provider_keys_provider_status
        on public.ai_provider_keys (provider, status, created_at);

      create table if not exists public.ai_settings (
        id text primary key default 'default',
        active_provider text not null default 'gemini' check (active_provider in ('gemini', 'xingchi', 'index_translate', 'free_openai')),
        auto_fallback boolean not null default true,
        primary_slot jsonb not null default '{"provider":"gemini","model":"gemini-4-hydrogen"}'::jsonb,
        secondary_slot jsonb default '{"provider":"gemini","model":"gemini-3.5-flash-lite"}'::jsonb,
        gemini_model text not null default 'gemini-4-hydrogen',
        xingchi_config jsonb not null default '{}'::jsonb,
        index_translate_config jsonb not null default '{}'::jsonb,
        free_openai_config jsonb not null default '{}'::jsonb,
        updated_at bigint not null default (extract(epoch from now()) * 1000)::bigint
      );

      alter table public.ai_settings
        add column if not exists index_translate_config jsonb not null default '{}'::jsonb;
      alter table public.ai_settings
        add column if not exists free_openai_config jsonb not null default '{}'::jsonb;
      alter table public.ai_settings
        drop constraint if exists ai_settings_active_provider_check;
      alter table public.ai_settings
        add constraint ai_settings_active_provider_check
        check (active_provider in ('gemini', 'xingchi', 'index_translate', 'free_openai'));

      alter table public.ai_provider_keys enable row level security;
      alter table public.ai_settings enable row level security;
      revoke all on public.ai_provider_keys, public.ai_settings from anon, authenticated;
    `);
    vaultSchemaInitializedForUrl = connStr;
  } finally {
    client.release();
  }
}

function getDedicatedEncryptionSecret(): string {
  return cleanEnvValue(process.env.API_KEY_ENCRYPTION_SECRET);
}

function getServiceFallbackSecret(): string {
  return getServiceRoleKey();
}

function getDbFallbackSecret(): string {
  return getDatabaseUrl();
}

function deriveAesKey(secret: string, versionTag: 'v1' | 'v1s' | 'v1d'): Buffer {
  return crypto
    .createHmac('sha256', `vanmaccac-key-vault-${versionTag}`)
    .update(secret, 'utf8')
    .digest();
}

export function getKeyVaultHealthInfo(): {
  hasSupabaseUrl: boolean;
  hasServiceRoleKey: boolean;
  hasDatabaseUrl: boolean;
  hasSupabaseServiceRole: boolean;
  hasDedicatedEncryptionSecret: boolean;
  hasKeyVaultEncryption: boolean;
} {
  const hasSupabaseUrl = Boolean(getNormalizedSupabaseUrl());
  const hasServiceRoleKey = Boolean(getServiceRoleKey());
  const hasDatabaseUrl = Boolean(getDatabaseUrl());
  const hasSupabaseServiceRole = hasSupabaseUrl && hasServiceRoleKey;
  const hasBackend = hasSupabaseServiceRole || hasDatabaseUrl;

  const hasDedicatedEncryptionSecret = getDedicatedEncryptionSecret().length >= 16;
  const hasFallbackSecret = getServiceFallbackSecret().length >= 24 || getDbFallbackSecret().length >= 24;

  return {
    hasSupabaseUrl,
    hasServiceRoleKey,
    hasDatabaseUrl,
    hasSupabaseServiceRole,
    hasDedicatedEncryptionSecret,
    hasKeyVaultEncryption: hasBackend && (hasDedicatedEncryptionSecret || hasFallbackSecret),
  };
}

export function encryptApiKey(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) {
    throw new Error('API Key trống, không thể mã hóa.');
  }

  const dedicated = getDedicatedEncryptionSecret();
  const serviceFallback = getServiceFallbackSecret();
  const dbFallback = getDbFallbackSecret();
  let versionTag: 'v1' | 'v1s' | 'v1d';
  let secret: string;

  if (dedicated.length >= 16) {
    versionTag = 'v1';
    secret = dedicated;
  } else if (serviceFallback.length >= 24) {
    versionTag = 'v1s';
    secret = serviceFallback;
  } else if (dbFallback.length >= 24) {
    versionTag = 'v1d';
    secret = dbFallback;
  } else {
    throw new Error(
      'Máy chủ chưa cấu hình API_KEY_ENCRYPTION_SECRET (tối thiểu 16 ký tự) hoặc SUPABASE_SERVICE_ROLE_KEY để mã hóa API Key.'
    );
  }

  const aesKey = deriveAesKey(secret, versionTag);
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(AES_ALGO, aesKey, iv);
  const ciphertext = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `enc:${versionTag}:${iv.toString('base64url')}:${authTag.toString('base64url')}:${ciphertext.toString('base64url')}`;
}

export function decryptApiKey(encoded: string): string {
  const parts = encoded.split(':');
  if (parts.length !== 5 || parts[0] !== 'enc') {
    throw new Error('Định dạng bản mã API Key không hợp lệ.');
  }

  const versionTag = parts[1];
  if (versionTag !== 'v1' && versionTag !== 'v1s' && versionTag !== 'v1d') {
    throw new Error('Phiên bản mã hóa API Key không được hỗ trợ.');
  }

  const secret =
    versionTag === 'v1'
      ? getDedicatedEncryptionSecret()
      : versionTag === 'v1s'
      ? getServiceFallbackSecret()
      : getDbFallbackSecret();

  if (!secret) {
    throw new Error(
      versionTag === 'v1'
        ? 'Thiếu API_KEY_ENCRYPTION_SECRET trên máy chủ để giải mã API Key.'
        : versionTag === 'v1s'
        ? 'Thiếu SUPABASE_SERVICE_ROLE_KEY trên máy chủ để giải mã API Key.'
        : 'Thiếu DATABASE_URL trên máy chủ để giải mã API Key.'
    );
  }

  const iv = Buffer.from(parts[2], 'base64url');
  const authTag = Buffer.from(parts[3], 'base64url');
  const ciphertext = Buffer.from(parts[4], 'base64url');

  const aesKey = deriveAesKey(secret, versionTag);
  const decipher = crypto.createDecipheriv(AES_ALGO, aesKey, iv);
  decipher.setAuthTag(authTag);

  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  return plain;
}

function computeKeyFingerprint(plaintext: string): string {
  const secret =
    getServiceFallbackSecret() || getDedicatedEncryptionSecret() || getDbFallbackSecret();
  if (!secret) {
    throw new Error('Thiếu khóa bí mật máy chủ để tạo fingerprint API Key.');
  }
  return crypto
    .createHmac('sha256', 'vanmaccac-key-fingerprint-v1')
    .update(`${secret}\0${plaintext.trim()}`, 'utf8')
    .digest('hex');
}

function isMissingSchemaError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  const msg = (err.message || '').toLowerCase();
  return (
    err.code === '42703' ||
    err.code === '42P01' ||
    err.code === 'PGRST204' ||
    err.code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('schema cache')
  );
}

function parseJsonBody<T extends Record<string, unknown>>(req: VaultRequestLike): T {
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

function toPublicKey(row: DbKeyRow): VaultKeyPublic {
  return {
    id: row.id,
    provider: row.provider,
    label: row.label || '',
    masked: row.masked,
    status: row.status,
    usageCount: Number(row.usage_count ?? 0),
    lastError: row.last_error || undefined,
    lastUsedAt: row.last_used_at ? Number(row.last_used_at) : undefined,
    createdAt: Number(row.created_at ?? Date.now()),
    source: 'db',
  };
}

function normalizeProvider(raw: unknown): SettingsProvider {
  if (raw === 'xingchi') return 'xingchi';
  if (raw === 'index_translate') return 'index_translate';
  if (raw === 'free_openai') return 'free_openai';
  return 'gemini';
}

function normalizeVaultProvider(raw: unknown): VaultProvider {
  return raw === 'xingchi' ? 'xingchi' : 'gemini';
}

function sanitizeSettingsPayload(raw: unknown): VaultSettingsPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const activeProvider = normalizeProvider(obj.activeProvider);
  const autoFallback = obj.autoFallback !== false;

  const rawPrimary = (obj.primarySlot || {}) as Record<string, unknown>;
  const primaryProvider = normalizeProvider(rawPrimary.provider ?? activeProvider);
  const primaryModel =
    typeof rawPrimary.model === 'string' && rawPrimary.model.trim()
      ? rawPrimary.model.trim()
      : primaryProvider === 'xingchi'
      ? 'gpt-6.1-sol'
      : primaryProvider === 'index_translate'
      ? 'Index-Translate-35B-A3B'
      : primaryProvider === 'free_openai'
      ? 'tencent/Hunyuan-MT-7B'
      : 'gemini-4-hydrogen';

  let secondarySlot: { provider: SettingsProvider; model: string } | null = null;
  if (obj.secondarySlot && typeof obj.secondarySlot === 'object') {
    const rawSec = obj.secondarySlot as Record<string, unknown>;
    const secProvider = normalizeProvider(rawSec.provider);
    const secModel =
      typeof rawSec.model === 'string' && rawSec.model.trim()
        ? rawSec.model.trim()
        : secProvider === 'xingchi'
        ? 'gpt-6.1-sol'
        : secProvider === 'index_translate'
        ? 'Index-Translate-35B-A3B'
        : secProvider === 'free_openai'
        ? 'tencent/Hunyuan-MT-7B'
        : 'gemini-3.5-flash-lite';
    secondarySlot = { provider: secProvider, model: secModel };
  }

  const geminiModel =
    typeof obj.geminiModel === 'string' && obj.geminiModel.trim()
      ? obj.geminiModel.trim()
      : 'gemini-4-hydrogen';

  const rawXingchi = (obj.xingchi || {}) as Record<string, unknown>;
  const safeHeaders: Record<string, string> = {};
  if (rawXingchi.httpHeaders && typeof rawXingchi.httpHeaders === 'object') {
    for (const [k, v] of Object.entries(rawXingchi.httpHeaders as Record<string, unknown>)) {
      if (typeof k === 'string' && typeof v === 'string' && k.trim()) {
        if (k.trim().toLowerCase() === 'authorization') continue;
        safeHeaders[k.trim()] = v;
      }
    }
  }

  const discoveredModels = Array.isArray(rawXingchi.discoveredModels)
    ? Array.from(
        new Set(
          rawXingchi.discoveredModels
            .filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
            .map((m) => m.trim())
            .slice(0, 80)
        )
      )
    : [];

  const rawIndex = (obj.indexTranslate || {}) as Record<string, unknown>;
  const rawTemp = Number(rawIndex.temperature);
  const rawChunk = Number(rawIndex.chunkChars);

  const rawFree = (obj.freeOpenAI || {}) as Record<string, unknown>;
  const rawFreeTemp = Number(rawFree.temperature);
  const rawFreeChunk = Number(rawFree.chunkChars);
  const ALLOWED_FREE_PRESETS = new Set([
    'siliconflow',
    'zhipu',
    'openrouter',
    'modelscope',
    'nvidia',
    'sambanova',
    'custom',
  ]);
  const freePresetId =
    typeof rawFree.presetId === 'string' && ALLOWED_FREE_PRESETS.has(rawFree.presetId)
      ? rawFree.presetId
      : 'siliconflow';
  const freeProfiles: Record<
    string,
    { baseUrl: string; model: string; temperature: number; chunkChars: number }
  > = {};
  if (rawFree.profiles && typeof rawFree.profiles === 'object') {
    for (const [k, v] of Object.entries(rawFree.profiles as Record<string, unknown>)) {
      if (!ALLOWED_FREE_PRESETS.has(k) || !v || typeof v !== 'object') continue;
      const pv = v as Record<string, unknown>;
      const pTemp = Number(pv.temperature);
      const pChunk = Number(pv.chunkChars);
      freeProfiles[k] = {
        baseUrl: typeof pv.baseUrl === 'string' ? pv.baseUrl.trim() : '',
        model: typeof pv.model === 'string' ? pv.model.trim() : '',
        temperature: Number.isFinite(pTemp) ? Math.min(1.5, Math.max(0, pTemp)) : 0.25,
        chunkChars: Number.isFinite(pChunk)
          ? Math.min(8000, Math.max(600, Math.round(pChunk)))
          : 2400,
      };
    }
  }

  return {
    activeProvider,
    autoFallback,
    primarySlot: { provider: primaryProvider, model: primaryModel },
    secondarySlot,
    geminiModel,
    xingchi: {
      baseUrl:
        typeof rawXingchi.baseUrl === 'string' && rawXingchi.baseUrl.trim()
          ? rawXingchi.baseUrl.trim()
          : 'https://api.xingchiapi.com/v1',
      modelCatalogUrl:
        typeof rawXingchi.modelCatalogUrl === 'string' && rawXingchi.modelCatalogUrl.trim()
          ? rawXingchi.modelCatalogUrl.trim()
          : 'https://api.xingchiapi.com/v1/models',
      model:
        typeof rawXingchi.model === 'string' && rawXingchi.model.trim()
          ? rawXingchi.model.trim()
          : 'gpt-6.1-sol',
      wireApi: rawXingchi.wireApi === 'chat' ? 'chat' : 'responses',
      httpHeaders: safeHeaders,
      discoveredModels,
      stream: typeof rawXingchi.stream === 'boolean' ? rawXingchi.stream : true,
      reasoningEffort:
        rawXingchi.reasoningEffort === 'none' ||
        rawXingchi.reasoningEffort === 'minimal' ||
        rawXingchi.reasoningEffort === 'low' ||
        rawXingchi.reasoningEffort === 'medium'
          ? rawXingchi.reasoningEffort
          : 'auto',
    },
    indexTranslate: (() => {
      const clampNum = (val: unknown, min: number, max: number, fallback: number): number => {
        const n = Number(val);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
      };
      const rawSplit = Number(rawIndex.maxSplitDepth);
      const maxSplitDepth: 0 | 1 | 2 = rawSplit === 0 ? 0 : rawSplit === 2 ? 2 : 1;
      return {
        baseUrl:
          typeof rawIndex.baseUrl === 'string' && rawIndex.baseUrl.trim()
            ? rawIndex.baseUrl.trim()
            : 'https://index-translate.bilibili.com/v1',
        model:
          typeof rawIndex.model === 'string' && rawIndex.model.trim()
            ? rawIndex.model.trim()
            : 'Index-Translate-35B-A3B',
        temperature: Number.isFinite(rawTemp) ? Math.min(1.2, Math.max(0, rawTemp)) : 0.25,
        chunkChars: Number.isFinite(rawChunk)
          ? Math.min(6000, Math.max(180, Math.round(rawChunk)))
          : 350,
        unlockSafetyCap: Boolean(rawIndex.unlockSafetyCap),
        maxLeftoverHanzi: Math.round(clampNum(rawIndex.maxLeftoverHanzi, 0, 50, 0)),
        contextChars: Math.round(clampNum(rawIndex.contextChars, 0, 800, 320)),
        promptFormat: rawIndex.promptFormat === 'inst_trans' ? 'inst_trans' : 'standard',
        maxConcurrency: Math.round(clampNum(rawIndex.maxConcurrency, 1, 8, 3)),
        adaptiveThrottle:
          typeof rawIndex.adaptiveThrottle === 'boolean' ? rawIndex.adaptiveThrottle : true,
        timeoutSec: Math.round(clampNum(rawIndex.timeoutSec, 15, 55, 38)),
        maxSplitDepth,
        maxTokensFactor: Number(clampNum(rawIndex.maxTokensFactor, 1.2, 3.0, 1.8).toFixed(2)),
        topP: Number(clampNum(rawIndex.topP, 0.5, 1.0, 0.9).toFixed(2)),
        repetitionPenalty: Number(clampNum(rawIndex.repetitionPenalty, 1.0, 1.3, 1.05).toFixed(2)),
        disableThinking:
          typeof rawIndex.disableThinking === 'boolean' ? rawIndex.disableThinking : true,
      };
    })(),
    freeOpenAI: {
      presetId: freePresetId,
      baseUrl:
        typeof rawFree.baseUrl === 'string' && rawFree.baseUrl.trim()
          ? rawFree.baseUrl.trim()
          : 'https://api.siliconflow.cn/v1',
      model:
        typeof rawFree.model === 'string' && rawFree.model.trim()
          ? rawFree.model.trim()
          : 'tencent/Hunyuan-MT-7B',
      temperature: Number.isFinite(rawFreeTemp) ? Math.min(1.5, Math.max(0, rawFreeTemp)) : 0.25,
      chunkChars: Number.isFinite(rawFreeChunk)
        ? Math.min(8000, Math.max(600, Math.round(rawFreeChunk)))
        : 2400,
      profiles: freeProfiles,
    },
  };
}

// ---------------------------------------------------------------------------
// Supabase Service Role helpers
// ---------------------------------------------------------------------------
async function fetchPublicKeysListSupabase(
  supabase: SupabaseClient,
  provider?: VaultProvider
): Promise<{
  keys: VaultKeyPublic[];
  missingTable: boolean;
}> {
  let query = supabase
    .from('ai_provider_keys')
    .select('id, provider, label, masked, status, usage_count, last_error, last_used_at, created_at')
    .order('created_at', { ascending: true });

  if (provider) {
    query = query.eq('provider', provider);
  }

  const { data, error } = await query;
  if (error) {
    if (isMissingSchemaError(error)) {
      return { keys: [], missingTable: true };
    }
    throw new Error(`Không thể đọc kho API Key: ${error.message}`);
  }

  const keys = ((data || []) as DbKeyRow[]).map(toPublicKey);
  return { keys, missingTable: false };
}

async function fetchSavedAiSettingsSupabase(
  supabase: SupabaseClient
): Promise<VaultSettingsPayload | null> {
  let { data, error } = await supabase
    .from('ai_settings')
    .select(
      'active_provider, auto_fallback, primary_slot, secondary_slot, gemini_model, xingchi_config, index_translate_config, free_openai_config'
    )
    .eq('id', 'default')
    .maybeSingle();

  if (error && error.message?.includes('free_openai_config')) {
    const legacy = await supabase
      .from('ai_settings')
      .select(
        'active_provider, auto_fallback, primary_slot, secondary_slot, gemini_model, xingchi_config, index_translate_config'
      )
      .eq('id', 'default')
      .maybeSingle();
    data = legacy.data
      ? ({ ...legacy.data, free_openai_config: {} } as typeof data)
      : null;
    error = legacy.error;
  }

  if (error && error.message?.includes('index_translate_config')) {
    const legacy = await supabase
      .from('ai_settings')
      .select(
        'active_provider, auto_fallback, primary_slot, secondary_slot, gemini_model, xingchi_config'
      )
      .eq('id', 'default')
      .maybeSingle();
    data = legacy.data
      ? ({ ...legacy.data, index_translate_config: {}, free_openai_config: {} } as typeof data)
      : null;
    error = legacy.error;
  }

  if (error || !data) return null;

  return sanitizeSettingsPayload({
    activeProvider: data.active_provider,
    autoFallback: data.auto_fallback,
    primarySlot: data.primary_slot,
    secondarySlot: data.secondary_slot,
    geminiModel: data.gemini_model,
    xingchi: data.xingchi_config,
    indexTranslate: data.index_translate_config,
    freeOpenAI: data.free_openai_config,
  });
}

async function ensureActiveKeyExistsSupabase(
  supabase: SupabaseClient,
  provider: VaultProvider
): Promise<void> {
  const { data } = await supabase
    .from('ai_provider_keys')
    .select('id, status')
    .eq('provider', provider)
    .order('created_at', { ascending: true });

  const rows = (data || []) as Array<{ id: string; status: VaultKeyStatus }>;
  if (rows.length === 0) return;
  if (rows.some((r) => r.status === 'active')) return;

  const nextReady = rows.find((r) => r.status === 'ready');
  if (!nextReady) return;

  await supabase
    .from('ai_provider_keys')
    .update({ status: 'active', updated_at: Date.now() })
    .eq('id', nextReady.id);
}

// ---------------------------------------------------------------------------
// PostgreSQL (`DATABASE_URL`) helpers
// ---------------------------------------------------------------------------
async function fetchPublicKeysListPg(
  pool: Pool,
  provider?: VaultProvider
): Promise<VaultKeyPublic[]> {
  await ensureVaultSchemaPg(pool);
  const res = provider
    ? await pool.query<DbKeyRow>(
        `select id, provider, label, masked, status, usage_count, last_error, last_used_at, created_at
         from public.ai_provider_keys
         where provider = $1
         order by created_at asc`,
        [provider]
      )
    : await pool.query<DbKeyRow>(
        `select id, provider, label, masked, status, usage_count, last_error, last_used_at, created_at
         from public.ai_provider_keys
         order by created_at asc`
      );
  return res.rows.map(toPublicKey);
}

async function fetchSavedAiSettingsPg(pool: Pool): Promise<VaultSettingsPayload | null> {
  await ensureVaultSchemaPg(pool);
  const res = await pool.query<{
    active_provider: string;
    auto_fallback: boolean;
    primary_slot: unknown;
    secondary_slot: unknown;
    gemini_model: string;
    xingchi_config: unknown;
    index_translate_config: unknown;
    free_openai_config: unknown;
  }>(
    `select active_provider, auto_fallback, primary_slot, secondary_slot, gemini_model, xingchi_config, index_translate_config, free_openai_config
     from public.ai_settings
     where id = 'default'
     limit 1`
  );
  const data = res.rows[0];
  if (!data) return null;

  return sanitizeSettingsPayload({
    activeProvider: data.active_provider,
    autoFallback: data.auto_fallback,
    primarySlot: data.primary_slot,
    secondarySlot: data.secondary_slot,
    geminiModel: data.gemini_model,
    xingchi: data.xingchi_config,
    indexTranslate: data.index_translate_config,
    freeOpenAI: data.free_openai_config,
  });
}

async function ensureActiveKeyExistsPg(pool: Pool, provider: VaultProvider): Promise<void> {
  const res = await pool.query<{ id: string; status: VaultKeyStatus }>(
    `select id, status
     from public.ai_provider_keys
     where provider = $1
     order by created_at asc`,
    [provider]
  );
  if (res.rows.length === 0) return;
  if (res.rows.some((r) => r.status === 'active')) return;
  const nextReady = res.rows.find((r) => r.status === 'ready');
  if (!nextReady) return;

  await pool.query(
    `update public.ai_provider_keys set status = 'active', updated_at = $1 where id = $2`,
    [Date.now(), nextReady.id]
  );
}

// ---------------------------------------------------------------------------
// Public runtime key loader & attempt recorder (Server-only execution)
// ---------------------------------------------------------------------------
function decryptSortedRows(rows: DbKeyRow[]): VaultDecryptedKey[] {
  const rank = (status: VaultKeyStatus): number => {
    if (status === 'active') return 0;
    if (status === 'ready') return 1;
    return 2;
  };
  rows.sort((a, b) => rank(a.status) - rank(b.status));

  const decrypted: VaultDecryptedKey[] = [];
  for (const row of rows) {
    if (!row.encrypted_key) continue;
    try {
      const key = decryptApiKey(row.encrypted_key);
      if (key.trim()) {
        decrypted.push({
          id: row.id,
          provider: row.provider,
          key: key.trim(),
          masked: row.masked,
          status: row.status,
          usageCount: Number(row.usage_count ?? 0),
        });
      }
    } catch {
      // Ignore keys whose decryption fails cleanly
    }
  }
  return decrypted;
}

export async function loadVaultExecutionKeys(
  provider: VaultProvider
): Promise<VaultDecryptedKey[]> {
  const supabase = getServiceRoleClient();
  if (supabase) {
    const { data, error } = await supabase
      .from('ai_provider_keys')
      .select('id, provider, masked, encrypted_key, status, usage_count, created_at')
      .eq('provider', provider)
      .neq('status', 'invalid')
      .order('created_at', { ascending: true });

    if (!error && data) {
      return decryptSortedRows(data as DbKeyRow[]);
    }
  }

  const pgPool = getPgPool();
  if (pgPool) {
    try {
      await ensureVaultSchemaPg(pgPool);
      const res = await pgPool.query<DbKeyRow>(
        `select id, provider, masked, encrypted_key, status, usage_count, created_at
         from public.ai_provider_keys
         where provider = $1 and status <> 'invalid'
         order by created_at asc`,
        [provider]
      );
      return decryptSortedRows(res.rows);
    } catch {
      return [];
    }
  }

  return [];
}

export async function recordVaultExecutionAttempts(
  provider: VaultProvider,
  attempts: Array<{
    keyId?: string;
    status: 'success' | 'quota_exhausted' | 'invalid' | 'error';
    message?: string;
  }>
): Promise<void> {
  const vaultAttempts = attempts.filter((a) => Boolean(a.keyId));
  if (vaultAttempts.length === 0) return;

  const now = Date.now();
  const successAttempt = vaultAttempts.find((a) => a.status === 'success' && a.keyId);

  const supabase = getServiceRoleClient();
  if (supabase) {
    try {
      if (successAttempt?.keyId) {
        await supabase
          .from('ai_provider_keys')
          .update({ status: 'ready', updated_at: now })
          .eq('provider', provider)
          .eq('status', 'active')
          .neq('id', successAttempt.keyId);

        const { data: currentRow } = await supabase
          .from('ai_provider_keys')
          .select('usage_count')
          .eq('id', successAttempt.keyId)
          .maybeSingle();

        const nextCount = Number((currentRow as { usage_count?: number } | null)?.usage_count ?? 0) + 1;

        await supabase
          .from('ai_provider_keys')
          .update({
            status: 'active',
            usage_count: nextCount,
            last_used_at: now,
            last_error: null,
            updated_at: now,
          })
          .eq('id', successAttempt.keyId);
      }

      for (const att of vaultAttempts) {
        if (!att.keyId || att.status === 'success') continue;
        const patch: Record<string, unknown> = {
          last_error: att.message ? att.message.slice(0, 240) : null,
          updated_at: now,
        };
        if (att.status === 'quota_exhausted') {
          patch.status = 'quota_exhausted';
        } else if (att.status === 'invalid') {
          patch.status = 'invalid';
        }
        await supabase.from('ai_provider_keys').update(patch).eq('id', att.keyId);
      }

      await ensureActiveKeyExistsSupabase(supabase, provider);
      return;
    } catch {
      // Fallback to pgPool if configured
    }
  }

  const pgPool = getPgPool();
  if (pgPool) {
    try {
      if (successAttempt?.keyId) {
        await pgPool.query(
          `update public.ai_provider_keys
           set status = 'ready', updated_at = $1
           where provider = $2 and status = 'active' and id <> $3::uuid`,
          [now, provider, successAttempt.keyId]
        );
        await pgPool.query(
          `update public.ai_provider_keys
           set status = 'active',
               usage_count = coalesce(usage_count, 0) + 1,
               last_used_at = $1,
               last_error = null,
               updated_at = $1
           where id = $2::uuid`,
          [now, successAttempt.keyId]
        );
      }

      for (const att of vaultAttempts) {
        if (!att.keyId || att.status === 'success') continue;
        const errText = att.message ? att.message.slice(0, 240) : null;
        if (att.status === 'quota_exhausted' || att.status === 'invalid') {
          await pgPool.query(
            `update public.ai_provider_keys
             set status = $1, last_error = $2, updated_at = $3
             where id = $4::uuid`,
            [att.status, errText, now, att.keyId]
          );
        } else {
          await pgPool.query(
            `update public.ai_provider_keys
             set last_error = $1, updated_at = $2
             where id = $3::uuid`,
            [errText, now, att.keyId]
          );
        }
      }

      await ensureActiveKeyExistsPg(pgPool, provider);
    } catch {
      // ignore non-fatal telemetry update failure
    }
  }
}

function getQueryParam(req: VaultRequestLike, name: string): string {
  if (req.query && req.query[name] !== undefined) {
    const val = req.query[name];
    if (Array.isArray(val)) {
      return typeof val[0] === 'string' ? val[0] : '';
    }
    return typeof val === 'string' ? val : '';
  }
  if (req.url) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      return parsed.searchParams.get(name) || '';
    } catch {
      return '';
    }
  }
  return '';
}

export async function handleAiKeysRequest(
  req: VaultRequestLike,
  res: VaultResponseLike
): Promise<void> {
  const method = (req.method || 'GET').toUpperCase();
  // Read-only AI readiness is allowed for 'translator' (redacted); full config & mutations require 'api'
  const session = await requireAdminPermission(
    req,
    res,
    method === 'GET' ? ['api', 'translator'] : 'api'
  );
  if (!session) return;
  const canConfigApi = hasSessionPermission(session, 'api');

  const health = getKeyVaultHealthInfo();
  const supabase = getServiceRoleClient();
  const pgPool = getPgPool();

  if (!supabase && !pgPool) {
    res.status(method === 'GET' ? 200 : 503).json({
      configured: false,
      mode: 'none',
      encryptionReady: false,
      missingTable: false,
      ...(canConfigApi ? health : { redacted: true }),
      geminiKeys: [],
      xingchiKeys: [],
      settings: null,
      error:
        method === 'GET'
          ? undefined
          : 'Máy chủ chưa nhận được SUPABASE_SERVICE_ROLE_KEY (+ VITE_SUPABASE_URL) hoặc DATABASE_URL. Nếu bạn vừa thêm biến trên Vercel, hãy bấm Redeploy.',
    });
    return;
  }

  // Decide backend: try Supabase Service Role first if present; fallback to pgPool if needed
  const usePgFallback = async <T>(
    supabaseFn: (client: SupabaseClient) => Promise<T>,
    pgFn: (pool: Pool) => Promise<T>
  ): Promise<{ result: T; mode: 'service_role' | 'postgres' }> => {
    if (supabase) {
      try {
        const result = await supabaseFn(supabase);
        return { result, mode: 'service_role' };
      } catch (supaErr) {
        if (pgPool) {
          const result = await pgFn(pgPool);
          return { result, mode: 'postgres' };
        }
        throw supaErr;
      }
    }
    const result = await pgFn(pgPool!);
    return { result, mode: 'postgres' };
  };

  try {
    if (method === 'GET') {
      const { result, mode } = await usePgFallback(
        async (client) => {
          const list = await fetchPublicKeysListSupabase(client);
          if (list.missingTable && pgPool) {
            // Auto-create schema via pgPool if available!
            const pgKeys = await fetchPublicKeysListPg(pgPool);
            const pgSettings = await fetchSavedAiSettingsPg(pgPool);
            return { keys: pgKeys, missingTable: false, settings: pgSettings };
          }
          const settings = list.missingTable ? null : await fetchSavedAiSettingsSupabase(client);
          return { keys: list.keys, missingTable: list.missingTable, settings };
        },
        async (pool) => {
          const keys = await fetchPublicKeysListPg(pool);
          const settings = await fetchSavedAiSettingsPg(pool);
          return { keys, missingTable: false, settings };
        }
      );

      if (!canConfigApi) {
        // Safe redacted status for 'translator' users without exposing keys, masks, headers, or env metadata
        const hasGeminiReady = result.keys.some(
          (k) => k.provider === 'gemini' && (k.status === 'active' || k.status === 'ready')
        );
        const hasXingchiReady = result.keys.some(
          (k) => k.provider === 'xingchi' && (k.status === 'active' || k.status === 'ready')
        );
        const safeSettings = result.settings
          ? {
              activeProvider: result.settings.activeProvider,
              autoFallback: result.settings.autoFallback,
              primarySlot: result.settings.primarySlot,
              secondarySlot: result.settings.secondarySlot,
              geminiModel: result.settings.geminiModel,
              xingchi: {
                model: result.settings.xingchi?.model,
                wireApi: result.settings.xingchi?.wireApi,
              },
              indexTranslate: {
                model: result.settings.indexTranslate?.model,
                temperature: result.settings.indexTranslate?.temperature,
                chunkChars: result.settings.indexTranslate?.chunkChars,
                maxConcurrency: result.settings.indexTranslate?.maxConcurrency,
                promptFormat: result.settings.indexTranslate?.promptFormat,
              },
              freeOpenAI: result.settings.freeOpenAI
                ? {
                    presetId: result.settings.freeOpenAI.presetId,
                    model: result.settings.freeOpenAI.model,
                    temperature: result.settings.freeOpenAI.temperature,
                    chunkChars: result.settings.freeOpenAI.chunkChars,
                  }
                : undefined,
            }
          : null;
        res.status(200).json({
          configured: true,
          redacted: true,
          mode,
          encryptionReady: health.hasKeyVaultEncryption,
          missingTable: result.missingTable,
          availableProviders: {
            gemini: hasGeminiReady,
            xingchi: hasXingchiReady,
          },
          hasSupabaseServiceRole: false,
          hasDedicatedEncryptionSecret: false,
          geminiKeys: [],
          xingchiKeys: [],
          settings: safeSettings,
        });
        return;
      }

      res.status(200).json({
        configured: true,
        mode,
        encryptionReady: health.hasKeyVaultEncryption,
        missingTable: result.missingTable,
        ...health,
        geminiKeys: result.keys.filter((k) => k.provider === 'gemini'),
        xingchiKeys: result.keys.filter((k) => k.provider === 'xingchi'),
        settings: result.settings,
      });
      return;
    }

    if (method === 'POST' || method === 'PATCH') {
      const body = parseJsonBody<{
        action?: 'import' | 'set_status' | 'reset_all' | 'save_settings' | 'export_local_cache' | 'test_keys';
        provider?: VaultProvider;
        keys?: string[];
        label?: string;
        activateFirst?: boolean;
        id?: string;
        status?: VaultKeyStatus;
        settings?: unknown;
        geminiKeys?: Array<{ id?: string; key: string; masked?: string }>;
        xingchiKeys?: Array<{ id?: string; key: string; masked?: string }>;
        geminiModel?: string;
        xingchiBaseUrl?: string;
        xingchiModel?: string;
      }>(req);

      const action = body.action || (method === 'PATCH' ? 'set_status' : 'import');

      if (action === 'save_settings') {
        const sanitized = sanitizeSettingsPayload(body.settings);
        if (!sanitized) {
          res.status(400).json({ error: 'Dữ liệu cấu hình AI không hợp lệ.' });
          return;
        }
        const now = Date.now();

        const outcome = await usePgFallback(
          async (client) => {
            const { error } = await client.from('ai_settings').upsert(
              {
                id: 'default',
                active_provider: sanitized.activeProvider,
                auto_fallback: sanitized.autoFallback,
                primary_slot: sanitized.primarySlot,
                secondary_slot: sanitized.secondarySlot,
                gemini_model: sanitized.geminiModel,
                xingchi_config: sanitized.xingchi,
                index_translate_config: sanitized.indexTranslate,
                free_openai_config: sanitized.freeOpenAI,
                updated_at: now,
              },
              { onConflict: 'id' }
            );
            if (error) {
              if (isMissingSchemaError(error)) {
                return { missingTable: true as const };
              }
              if (error.message?.includes('free_openai_config')) {
                const retry = await client.from('ai_settings').upsert(
                  {
                    id: 'default',
                    active_provider:
                      sanitized.activeProvider === 'free_openai'
                        ? 'gemini'
                        : sanitized.activeProvider,
                    auto_fallback: sanitized.autoFallback,
                    primary_slot: sanitized.primarySlot,
                    secondary_slot: sanitized.secondarySlot,
                    gemini_model: sanitized.geminiModel,
                    xingchi_config: sanitized.xingchi,
                    index_translate_config: sanitized.indexTranslate,
                    updated_at: now,
                  },
                  { onConflict: 'id' }
                );
                if (!retry.error) {
                  return { missingTable: false as const };
                }
              }
              if (
                error.message?.includes('index_translate_config') ||
                error.message?.includes('free_openai_config') ||
                error.message?.includes('ai_settings_active_provider_check')
              ) {
                throw new Error(
                  'Bảng ai_settings cần cập nhật schema mới. Vui lòng chạy lại supabase/shared_schema.sql trong Supabase SQL Editor.'
                );
              }
              throw new Error(`Không thể lưu cấu hình AI: ${error.message}`);
            }
            return { missingTable: false as const };
          },
          async (pool) => {
            await ensureVaultSchemaPg(pool);
            await pool.query(
              `insert into public.ai_settings (
                 id, active_provider, auto_fallback, primary_slot, secondary_slot,
                 gemini_model, xingchi_config, index_translate_config, free_openai_config, updated_at
               )
               values ('default', $1, $2, $3::jsonb, $4::jsonb, $5, $6::jsonb, $7::jsonb, $8::jsonb, $9)
               on conflict (id) do update set
                 active_provider = excluded.active_provider,
                 auto_fallback = excluded.auto_fallback,
                 primary_slot = excluded.primary_slot,
                 secondary_slot = excluded.secondary_slot,
                 gemini_model = excluded.gemini_model,
                 xingchi_config = excluded.xingchi_config,
                 index_translate_config = excluded.index_translate_config,
                 free_openai_config = excluded.free_openai_config,
                 updated_at = excluded.updated_at`,
              [
                sanitized.activeProvider,
                sanitized.autoFallback,
                JSON.stringify(sanitized.primarySlot),
                sanitized.secondarySlot ? JSON.stringify(sanitized.secondarySlot) : null,
                sanitized.geminiModel,
                JSON.stringify(sanitized.xingchi),
                JSON.stringify(sanitized.indexTranslate),
                JSON.stringify(sanitized.freeOpenAI),
                now,
              ]
            );
            return { missingTable: false as const };
          }
        );

        if (outcome.result.missingTable) {
          res.status(409).json({
            missingTable: true,
            error:
              'Bảng ai_settings chưa tồn tại. Vui lòng chạy file supabase/shared_schema.sql trong SQL Editor.',
          });
          return;
        }

        res.status(200).json({ ok: true, settings: sanitized });
        return;
      }

      if (
        (body.provider as unknown) === 'index_translate' ||
        (body.provider as unknown) === 'free_openai'
      ) {
        res.status(400).json({ error: 'Provider này chỉ lưu API Key cục bộ trên trình duyệt.' });
        return;
      }
      const provider = normalizeVaultProvider(body.provider);

      if (action === 'import') {
        if (!health.hasKeyVaultEncryption) {
          res.status(500).json({
            error:
              'Máy chủ chưa cấu hình API_KEY_ENCRYPTION_SECRET (tối thiểu 16 ký tự) hoặc SUPABASE_SERVICE_ROLE_KEY để mã hóa key.',
          });
          return;
        }

        const rawKeys = Array.isArray(body.keys) ? body.keys : [];
        const uniqueInputKeys: string[] = [];
        const seenPlain = new Set<string>();
        for (const item of rawKeys) {
          if (typeof item !== 'string') continue;
          const clean = item.trim();
          if (clean.length < 12 || clean.length > 512) continue;
          if (!seenPlain.has(clean)) {
            seenPlain.add(clean);
            uniqueInputKeys.push(clean);
          }
          if (uniqueInputKeys.length >= 200) break;
        }

        if (uniqueInputKeys.length === 0) {
          res.status(400).json({ error: 'Không có API Key hợp lệ nào để lưu (tối thiểu 12 ký tự).' });
          return;
        }

        const now = Date.now();
        const label = typeof body.label === 'string' ? body.label.trim().slice(0, 80) : '';
        const activateFirst = Boolean(body.activateFirst);

        const buildInsertPlan = (
          existingRows: Array<{ id: string; key_fingerprint: string; status: VaultKeyStatus }>
        ) => {
          const existingFpMap = new Map(existingRows.map((r) => [r.key_fingerprint, r]));
          const hasActive = existingRows.some((r) => r.status === 'active');

          const rowsToInsert: Array<{
            provider: VaultProvider;
            label: string;
            masked: string;
            encrypted_key: string;
            key_fingerprint: string;
            status: VaultKeyStatus;
            usage_count: number;
            created_at: number;
            updated_at: number;
          }> = [];
          let existingMatchedId: string | null = null;
          let skippedCount = 0;

          uniqueInputKeys.forEach((plainKey, idx) => {
            const fp = computeKeyFingerprint(plainKey);
            const existing = existingFpMap.get(fp);
            if (existing) {
              skippedCount++;
              if (idx === 0) existingMatchedId = existing.id;
              return;
            }

            const shouldBeActive =
              activateFirst ? idx === 0 : !hasActive && rowsToInsert.length === 0;

            rowsToInsert.push({
              provider,
              label,
              masked: maskApiKey(plainKey),
              encrypted_key: encryptApiKey(plainKey),
              key_fingerprint: fp,
              status: shouldBeActive ? 'active' : 'ready',
              usage_count: 0,
              created_at: now + rowsToInsert.length,
              updated_at: now,
            });
          });

          return { rowsToInsert, existingMatchedId, skippedCount };
        };

        const outcome = await usePgFallback(
          async (client) => {
            const { data: existingData, error: existingErr } = await client
              .from('ai_provider_keys')
              .select('id, key_fingerprint, status')
              .eq('provider', provider);

            if (existingErr) {
              if (isMissingSchemaError(existingErr)) {
                if (pgPool) {
                  throw new Error('RETRY_PG_MISSING_TABLE');
                }
                return { missingTable: true as const, addedCount: 0, skippedCount: 0, keys: [] };
              }
              throw new Error(`Lỗi kiểm tra kho key: ${existingErr.message}`);
            }

            const { rowsToInsert, existingMatchedId, skippedCount } = buildInsertPlan(
              (existingData || []) as Array<{
                id: string;
                key_fingerprint: string;
                status: VaultKeyStatus;
              }>
            );

            if (activateFirst && (rowsToInsert.length > 0 || existingMatchedId)) {
              await client
                .from('ai_provider_keys')
                .update({ status: 'ready', updated_at: now })
                .eq('provider', provider)
                .eq('status', 'active');

              if (rowsToInsert.length === 0 && existingMatchedId) {
                await client
                  .from('ai_provider_keys')
                  .update({ status: 'active', last_error: null, updated_at: now })
                  .eq('id', existingMatchedId);
              }
            }

            if (rowsToInsert.length > 0) {
              const { error: insertErr } = await client
                .from('ai_provider_keys')
                .insert(rowsToInsert);
              if (insertErr) {
                throw new Error(`Không thể lưu key vào Database: ${insertErr.message}`);
              }
            }

            const { keys } = await fetchPublicKeysListSupabase(client, provider);
            return {
              missingTable: false as const,
              addedCount: rowsToInsert.length,
              skippedCount,
              keys,
            };
          },
          async (pool) => {
            await ensureVaultSchemaPg(pool);
            const existingRes = await pool.query<{
              id: string;
              key_fingerprint: string;
              status: VaultKeyStatus;
            }>(
              `select id, key_fingerprint, status
               from public.ai_provider_keys
               where provider = $1`,
              [provider]
            );

            const { rowsToInsert, existingMatchedId, skippedCount } = buildInsertPlan(
              existingRes.rows
            );

            const client = await pool.connect();
            try {
              await client.query('begin');
              if (activateFirst && (rowsToInsert.length > 0 || existingMatchedId)) {
                await client.query(
                  `update public.ai_provider_keys
                   set status = 'ready', updated_at = $1
                   where provider = $2 and status = 'active'`,
                  [now, provider]
                );
                if (rowsToInsert.length === 0 && existingMatchedId) {
                  await client.query(
                    `update public.ai_provider_keys
                     set status = 'active', last_error = null, updated_at = $1
                     where id = $2::uuid`,
                    [now, existingMatchedId]
                  );
                }
              }

              for (const row of rowsToInsert) {
                await client.query(
                  `insert into public.ai_provider_keys (
                     provider, label, masked, encrypted_key, key_fingerprint,
                     status, usage_count, created_at, updated_at
                   )
                   values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
                  [
                    row.provider,
                    row.label,
                    row.masked,
                    row.encrypted_key,
                    row.key_fingerprint,
                    row.status,
                    row.usage_count,
                    row.created_at,
                    row.updated_at,
                  ]
                );
              }
              await client.query('commit');
            } catch (txErr) {
              await client.query('rollback').catch(() => {});
              throw txErr;
            } finally {
              client.release();
            }

            const keys = await fetchPublicKeysListPg(pool, provider);
            return {
              missingTable: false as const,
              addedCount: rowsToInsert.length,
              skippedCount,
              keys,
            };
          }
        );

        if (outcome.result.missingTable) {
          res.status(409).json({
            missingTable: true,
            error:
              'Bảng ai_provider_keys chưa tồn tại trong Supabase. Vui lòng chạy supabase/shared_schema.sql trong SQL Editor.',
          });
          return;
        }

        res.status(200).json({
          ok: true,
          provider,
          addedCount: outcome.result.addedCount,
          skippedCount: outcome.result.skippedCount,
          keys: outcome.result.keys,
        });
        return;
      }

      if (action === 'set_status') {
        const keyId = typeof body.id === 'string' ? body.id.trim() : '';
        const nextStatus = body.status;
        if (
          !keyId ||
          (nextStatus !== 'active' &&
            nextStatus !== 'ready' &&
            nextStatus !== 'quota_exhausted' &&
            nextStatus !== 'invalid')
        ) {
          res.status(400).json({ error: 'Thiếu ID key hoặc trạng thái cập nhật không hợp lệ.' });
          return;
        }

        const now = Date.now();
        const outcome = await usePgFallback(
          async (client) => {
            if (nextStatus === 'active') {
              await client
                .from('ai_provider_keys')
                .update({ status: 'ready', updated_at: now })
                .eq('provider', provider)
                .eq('status', 'active')
                .neq('id', keyId);
            }

            const { error: updateErr } = await client
              .from('ai_provider_keys')
              .update({
                status: nextStatus,
                last_error: nextStatus === 'active' || nextStatus === 'ready' ? null : undefined,
                updated_at: now,
              })
              .eq('id', keyId)
              .eq('provider', provider);

            if (updateErr) {
              throw new Error(`Không thể cập nhật trạng thái key: ${updateErr.message}`);
            }

            const { keys } = await fetchPublicKeysListSupabase(client, provider);
            return keys;
          },
          async (pool) => {
            await ensureVaultSchemaPg(pool);
            if (nextStatus === 'active') {
              await pool.query(
                `update public.ai_provider_keys
                 set status = 'ready', updated_at = $1
                 where provider = $2 and status = 'active' and id <> $3::uuid`,
                [now, provider, keyId]
              );
            }
            if (nextStatus === 'active' || nextStatus === 'ready') {
              await pool.query(
                `update public.ai_provider_keys
                 set status = $1, last_error = null, updated_at = $2
                 where id = $3::uuid and provider = $4`,
                [nextStatus, now, keyId, provider]
              );
            } else {
              await pool.query(
                `update public.ai_provider_keys
                 set status = $1, updated_at = $2
                 where id = $3::uuid and provider = $4`,
                [nextStatus, now, keyId, provider]
              );
            }
            return fetchPublicKeysListPg(pool, provider);
          }
        );

        res.status(200).json({ ok: true, provider, keys: outcome.result });
        return;
      }

      if (action === 'reset_all') {
        const now = Date.now();
        const outcome = await usePgFallback(
          async (client) => {
            const { error: resetErr } = await client
              .from('ai_provider_keys')
              .update({ status: 'ready', last_error: null, updated_at: now })
              .eq('provider', provider);

            if (resetErr) {
              throw new Error(`Không thể khôi phục kho key: ${resetErr.message}`);
            }

            await ensureActiveKeyExistsSupabase(client, provider);
            const { keys } = await fetchPublicKeysListSupabase(client, provider);
            return keys;
          },
          async (pool) => {
            await ensureVaultSchemaPg(pool);
            await pool.query(
              `update public.ai_provider_keys
               set status = 'ready', last_error = null, updated_at = $1
               where provider = $2`,
              [now, provider]
            );
            await ensureActiveKeyExistsPg(pool, provider);
            return fetchPublicKeysListPg(pool, provider);
          }
        );

        res.status(200).json({ ok: true, provider, keys: outcome.result });
        return;
      }

      if (action === 'export_local_cache') {
        const [geminiKeys, xingchiKeys] = await Promise.all([
          loadVaultExecutionKeys('gemini'),
          loadVaultExecutionKeys('xingchi'),
        ]);
        res.status(200).json({
          ok: true,
          syncedAt: Date.now(),
          geminiKeys: geminiKeys.map((k) => ({
            id: k.id,
            key: k.key,
            masked: k.masked,
            status: k.status,
            usageCount: k.usageCount,
          })),
          xingchiKeys: xingchiKeys.map((k) => ({
            id: k.id,
            key: k.key,
            masked: k.masked,
            status: k.status,
            usageCount: k.usageCount,
          })),
        });
        return;
      }

      if (action === 'test_keys') {
        const formatMask = (raw: string, fallback?: string): string => {
          if (fallback && fallback.trim()) return fallback.trim();
          const t = raw.trim();
          if (t.length <= 10) return '***';
          return `${t.slice(0, 6)}...${t.slice(-4)}`;
        };

        const bodyGemini = Array.isArray(body.geminiKeys)
          ? body.geminiKeys
              .filter((item) => item && typeof item.key === 'string' && item.key.trim().length >= 8)
              .slice(0, 40)
              .map((item, idx) => ({
                id: item.id || `local-gemini-${idx}`,
                key: item.key.trim(),
                masked: formatMask(item.key, item.masked),
              }))
          : null;

        const bodyXingchi = Array.isArray(body.xingchiKeys)
          ? body.xingchiKeys
              .filter((item) => item && typeof item.key === 'string' && item.key.trim().length >= 8)
              .slice(0, 40)
              .map((item, idx) => ({
                id: item.id || `local-xingchi-${idx}`,
                key: item.key.trim(),
                masked: formatMask(item.key, item.masked),
              }))
          : null;

        const useProvidedKeys = bodyGemini !== null || bodyXingchi !== null;
        const [geminiList, xingchiList] = useProvidedKeys
          ? [bodyGemini || [], bodyXingchi || []]
          : await Promise.all([
              loadVaultExecutionKeys('gemini').then((list) =>
                list.slice(0, 40).map((k) => ({ id: k.id, key: k.key, masked: k.masked }))
              ),
              loadVaultExecutionKeys('xingchi').then((list) =>
                list.slice(0, 40).map((k) => ({ id: k.id, key: k.key, masked: k.masked }))
              ),
            ]);

        const geminiModel =
          typeof body.geminiModel === 'string' && body.geminiModel.trim()
            ? body.geminiModel.trim()
            : 'gemini-3.5-flash-lite';

        let xingchiModelsUrl = 'https://api.xingchiapi.com/v1/models';
        if (typeof body.xingchiBaseUrl === 'string' && body.xingchiBaseUrl.trim()) {
          try {
            const parsed = new URL(body.xingchiBaseUrl.trim());
            const host = parsed.hostname.toLowerCase();
            const isPrivate =
              host === 'localhost' ||
              host === '127.0.0.1' ||
              host === '::1' ||
              host.startsWith('10.') ||
              host.startsWith('192.168.') ||
              host.startsWith('169.254.') ||
              /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
            if (parsed.protocol === 'https:' && !isPrivate) {
              let p = parsed.pathname.replace(/\/+$/, '');
              if (p.endsWith('/responses')) p = p.slice(0, -'/responses'.length);
              if (p.endsWith('/chat/completions')) p = p.slice(0, -'/chat/completions'.length);
              if (!p.endsWith('/models')) {
                p = p.endsWith('/v1') ? `${p}/models` : `${p}/v1/models`;
              }
              xingchiModelsUrl = `${parsed.origin}${p}`;
            }
          } catch {
            // keep default URL
          }
        }

        type KeyTestItem = {
          provider: VaultProvider;
          id: string;
          masked: string;
          status: 'ok' | 'quota_exhausted' | 'invalid' | 'unavailable_503' | 'timeout' | 'error';
          latencyMs: number;
          message: string;
        };

        const fetchWithAbort = async (url: string, init: RequestInit, timeoutMs = 9000) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), timeoutMs);
          try {
            return await fetch(url, { ...init, signal: controller.signal });
          } finally {
            clearTimeout(timer);
          }
        };

        const testGeminiKey = async (item: {
          id: string;
          key: string;
          masked: string;
        }): Promise<KeyTestItem> => {
          const started = Date.now();
          try {
            const genUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
              geminiModel
            )}:generateContent?key=${encodeURIComponent(item.key)}`;
            const resp = await fetchWithAbort(genUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                contents: [{ parts: [{ text: 'ok' }] }],
                generationConfig: { maxOutputTokens: 2, temperature: 0 },
              }),
            });
            const latencyMs = Date.now() - started;

            if (resp.ok) {
              return {
                provider: 'gemini',
                id: item.id,
                masked: item.masked,
                status: 'ok',
                latencyMs,
                message: `Sống (${geminiModel})`,
              };
            }

            if (resp.status === 404) {
              const listResp = await fetchWithAbort(
                `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(item.key)}`,
                { method: 'GET' }
              );
              const totalMs = Date.now() - started;
              if (listResp.ok) {
                return {
                  provider: 'gemini',
                  id: item.id,
                  masked: item.masked,
                  status: 'ok',
                  latencyMs: totalMs,
                  message: `Key hợp lệ (model ${geminiModel} không hỗ trợ)`,
                };
              }
              const listErrText = await listResp.text().catch(() => '');
              const listClassified = classifyGeminiError(listErrText, listResp.status);
              return {
                provider: 'gemini',
                id: item.id,
                masked: item.masked,
                status:
                  listClassified.code === 'QUOTA_EXHAUSTED'
                    ? 'quota_exhausted'
                    : listClassified.attemptStatus === 'invalid'
                    ? 'invalid'
                    : listClassified.code === 'UPSTREAM_UNAVAILABLE'
                    ? 'unavailable_503'
                    : 'error',
                latencyMs: totalMs,
                message: `[${listClassified.code}] ${listClassified.shortLabel}${
                  listClassified.rawDetail ? ` — ${listClassified.rawDetail}` : ''
                }`.slice(0, 220),
              };
            }

            const errText = await resp.text().catch(() => '');
            const classified = classifyGeminiError(errText, resp.status);
            const testStatus: KeyTestItem['status'] =
              classified.code === 'QUOTA_EXHAUSTED'
                ? 'quota_exhausted'
                : classified.attemptStatus === 'invalid'
                ? 'invalid'
                : classified.code === 'UPSTREAM_UNAVAILABLE'
                ? 'unavailable_503'
                : classified.code === 'TIMEOUT'
                ? 'timeout'
                : 'error';
            return {
              provider: 'gemini',
              id: item.id,
              masked: item.masked,
              status: testStatus,
              latencyMs,
              message: `[${classified.code}] ${classified.shortLabel}${
                classified.rawDetail ? ` — ${classified.rawDetail}` : ''
              }`.slice(0, 220),
            };
          } catch (err) {
            const latencyMs = Date.now() - started;
            const isAbort = err instanceof Error && err.name === 'AbortError';
            return {
              provider: 'gemini',
              id: item.id,
              masked: item.masked,
              status: isAbort ? 'timeout' : 'error',
              latencyMs,
              message: isAbort
                ? 'Quá thời gian chờ (9s)'
                : err instanceof Error
                ? err.message.slice(0, 120)
                : 'Lỗi kết nối',
            };
          }
        };

        const testXingchiKey = async (item: {
          id: string;
          key: string;
          masked: string;
        }): Promise<KeyTestItem> => {
          const started = Date.now();
          try {
            const resp = await fetchWithAbort(xingchiModelsUrl, {
              method: 'GET',
              headers: {
                Authorization: `Bearer ${item.key}`,
                Accept: 'application/json',
              },
            });
            const latencyMs = Date.now() - started;

            if (resp.ok) {
              return {
                provider: 'xingchi',
                id: item.id,
                masked: item.masked,
                status: 'ok',
                latencyMs,
                message: 'Sống (kết nối API thành công)',
              };
            }
            const errText = await resp.text().catch(() => '');
            const classified = classifyXingchiErrorDetailed(resp.status, errText);
            const testStatus: KeyTestItem['status'] =
              classified.code === 'QUOTA_EXHAUSTED' || classified.code === 'BALANCE_EXHAUSTED'
                ? 'quota_exhausted'
                : classified.attemptStatus === 'invalid'
                ? 'invalid'
                : classified.code === 'UPSTREAM_UNAVAILABLE'
                ? 'unavailable_503'
                : classified.code === 'TIMEOUT'
                ? 'timeout'
                : 'error';
            return {
              provider: 'xingchi',
              id: item.id,
              masked: item.masked,
              status: testStatus,
              latencyMs,
              message: `[${classified.code}] ${classified.shortLabel}${
                classified.rawDetail ? ` — ${classified.rawDetail}` : ''
              }`.slice(0, 220),
            };
          } catch (err) {
            const latencyMs = Date.now() - started;
            const isAbort = err instanceof Error && err.name === 'AbortError';
            return {
              provider: 'xingchi',
              id: item.id,
              masked: item.masked,
              status: isAbort ? 'timeout' : 'error',
              latencyMs,
              message: isAbort
                ? 'Quá thời gian chờ (9s)'
                : err instanceof Error
                ? err.message.slice(0, 120)
                : 'Lỗi kết nối',
            };
          }
        };

        const settled = await Promise.allSettled([
          ...geminiList.map((k) => testGeminiKey(k)),
          ...xingchiList.map((k) => testXingchiKey(k)),
        ]);

        const results: KeyTestItem[] = settled
          .filter((r): r is PromiseFulfilledResult<KeyTestItem> => r.status === 'fulfilled')
          .map((r) => r.value);

        res.status(200).json({
          ok: true,
          testedAt: Date.now(),
          source: useProvidedKeys ? 'local_cache' : 'db',
          results,
        });
        return;
      }

      res.status(400).json({ error: 'Hành động không được hỗ trợ.' });
      return;
    }

    if (method === 'DELETE') {
      const body = parseJsonBody<{
        mode?: 'single' | 'exhausted' | 'all';
        id?: string;
        provider?: VaultProvider;
      }>(req);

      const mode =
        body.mode ||
        (getQueryParam(req, 'mode') as 'single' | 'exhausted' | 'all' | '') ||
        'single';
      const id = body.id || getQueryParam(req, 'id');
      const rawProvider = body.provider || getQueryParam(req, 'provider');
      if (rawProvider === 'index_translate' || rawProvider === 'free_openai') {
        res.status(400).json({ error: 'Provider này chỉ lưu API Key cục bộ trên trình duyệt.' });
        return;
      }
      const provider = normalizeVaultProvider(rawProvider);

      if (mode === 'single' && !id) {
        res.status(400).json({ error: 'Thiếu ID của key cần xóa.' });
        return;
      }

      const outcome = await usePgFallback(
        async (client) => {
          if (mode === 'single') {
            const { error } = await client
              .from('ai_provider_keys')
              .delete()
              .eq('id', id)
              .eq('provider', provider);
            if (error) throw new Error(`Không thể xóa key: ${error.message}`);
          } else if (mode === 'exhausted') {
            const { error } = await client
              .from('ai_provider_keys')
              .delete()
              .eq('provider', provider)
              .in('status', ['quota_exhausted', 'invalid']);
            if (error) throw new Error(`Không thể dọn key lỗi/hết quota: ${error.message}`);
          } else if (mode === 'all') {
            const { error } = await client
              .from('ai_provider_keys')
              .delete()
              .eq('provider', provider);
            if (error) throw new Error(`Không thể xóa toàn bộ key: ${error.message}`);
          }
          await ensureActiveKeyExistsSupabase(client, provider);
          const { keys } = await fetchPublicKeysListSupabase(client, provider);
          return keys;
        },
        async (pool) => {
          await ensureVaultSchemaPg(pool);
          if (mode === 'single') {
            await pool.query(
              `delete from public.ai_provider_keys where id = $1::uuid and provider = $2`,
              [id, provider]
            );
          } else if (mode === 'exhausted') {
            await pool.query(
              `delete from public.ai_provider_keys
               where provider = $1 and status in ('quota_exhausted', 'invalid')`,
              [provider]
            );
          } else if (mode === 'all') {
            await pool.query(`delete from public.ai_provider_keys where provider = $1`, [provider]);
          }
          await ensureActiveKeyExistsPg(pool, provider);
          return fetchPublicKeysListPg(pool, provider);
        }
      );

      res.status(200).json({ ok: true, provider, keys: outcome.result });
      return;
    }

    res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi máy chủ khi xử lý Kho Key Database.',
    });
  }
}
