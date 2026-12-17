import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { requireAdminAuth } from './_adminAuth.ts';

export type VaultProvider = 'gemini' | 'xingchi';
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
  activeProvider: VaultProvider;
  autoFallback: boolean;
  primarySlot: { provider: VaultProvider; model: string };
  secondarySlot: { provider: VaultProvider; model: string } | null;
  geminiModel: string;
  xingchi: {
    baseUrl: string;
    modelCatalogUrl: string;
    model: string;
    wireApi: 'responses' | 'chat';
    httpHeaders: Record<string, string>;
    discoveredModels: string[];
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
  last_used_at: number | null;
  created_at: number | null;
}

const AES_ALGO = 'aes-256-gcm';
const IV_BYTES = 12;

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 10) return '***';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

function getSupabaseCredentials(): { url: string; serviceRoleKey: string } | null {
  const url =
    process.env.SUPABASE_URL?.trim() ||
    process.env.VITE_SUPABASE_URL?.trim() ||
    '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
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

function getDedicatedEncryptionSecret(): string {
  return process.env.API_KEY_ENCRYPTION_SECRET?.trim() || '';
}

function getServiceFallbackSecret(): string {
  return process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
}

function deriveAesKey(secret: string, versionTag: 'v1' | 'v1s'): Buffer {
  return crypto
    .createHmac('sha256', `vanmaccac-key-vault-${versionTag}`)
    .update(secret, 'utf8')
    .digest();
}

export function getKeyVaultHealthInfo(): {
  hasSupabaseServiceRole: boolean;
  hasDedicatedEncryptionSecret: boolean;
  hasKeyVaultEncryption: boolean;
} {
  const hasSupabaseServiceRole = Boolean(getSupabaseCredentials());
  const hasDedicatedEncryptionSecret = getDedicatedEncryptionSecret().length >= 16;
  const hasFallbackSecret = getServiceFallbackSecret().length >= 24;
  return {
    hasSupabaseServiceRole,
    hasDedicatedEncryptionSecret,
    hasKeyVaultEncryption:
      hasSupabaseServiceRole && (hasDedicatedEncryptionSecret || hasFallbackSecret),
  };
}

export function encryptApiKey(plaintext: string): string {
  const clean = plaintext.trim();
  if (!clean) {
    throw new Error('API Key trống, không thể mã hóa.');
  }

  const dedicated = getDedicatedEncryptionSecret();
  const fallback = getServiceFallbackSecret();
  let versionTag: 'v1' | 'v1s';
  let secret: string;

  if (dedicated.length >= 16) {
    versionTag = 'v1';
    secret = dedicated;
  } else if (fallback.length >= 24) {
    versionTag = 'v1s';
    secret = fallback;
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
  if (versionTag !== 'v1' && versionTag !== 'v1s') {
    throw new Error('Phiên bản mã hóa API Key không được hỗ trợ.');
  }

  const secret =
    versionTag === 'v1' ? getDedicatedEncryptionSecret() : getServiceFallbackSecret();

  if (!secret) {
    throw new Error(
      versionTag === 'v1'
        ? 'Thiếu API_KEY_ENCRYPTION_SECRET trên máy chủ để giải mã API Key.'
        : 'Thiếu SUPABASE_SERVICE_ROLE_KEY trên máy chủ để giải mã API Key.'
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
  const secret = getServiceFallbackSecret() || getDedicatedEncryptionSecret();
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

function normalizeProvider(raw: unknown): VaultProvider {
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
      : 'gemini-4-hydrogen';

  let secondarySlot: { provider: VaultProvider; model: string } | null = null;
  if (obj.secondarySlot && typeof obj.secondarySlot === 'object') {
    const rawSec = obj.secondarySlot as Record<string, unknown>;
    const secProvider = normalizeProvider(rawSec.provider);
    const secModel =
      typeof rawSec.model === 'string' && rawSec.model.trim()
        ? rawSec.model.trim()
        : secProvider === 'xingchi'
        ? 'gpt-6.1-sol'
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
        // Never allow Authorization headers to be saved in public settings JSON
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
    },
  };
}

async function fetchPublicKeysList(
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

async function fetchSavedAiSettings(supabase: SupabaseClient): Promise<VaultSettingsPayload | null> {
  const { data, error } = await supabase
    .from('ai_settings')
    .select('active_provider, auto_fallback, primary_slot, secondary_slot, gemini_model, xingchi_config')
    .eq('id', 'default')
    .maybeSingle();

  if (error || !data) return null;

  return sanitizeSettingsPayload({
    activeProvider: data.active_provider,
    autoFallback: data.auto_fallback,
    primarySlot: data.primary_slot,
    secondarySlot: data.secondary_slot,
    geminiModel: data.gemini_model,
    xingchi: data.xingchi_config,
  });
}

async function ensureActiveKeyExists(supabase: SupabaseClient, provider: VaultProvider): Promise<void> {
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

/**
 * Load & decrypt active/ready keys from DB for server-side AI execution only.
 * Plaintext keys never leave the server process.
 */
export async function loadVaultExecutionKeys(
  provider: VaultProvider
): Promise<VaultDecryptedKey[]> {
  const supabase = getServiceRoleClient();
  if (!supabase) return [];

  const { data, error } = await supabase
    .from('ai_provider_keys')
    .select('id, provider, masked, encrypted_key, status, usage_count, created_at')
    .eq('provider', provider)
    .neq('status', 'invalid')
    .order('created_at', { ascending: true });

  if (error || !data) return [];

  const rows = data as DbKeyRow[];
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
      // Ignore keys whose decryption fails cleanly rather than leaking raw error
    }
  }

  return decrypted;
}

/**
 * Persist key rotation outcomes directly back into Supabase PostgreSQL.
 */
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

  const supabase = getServiceRoleClient();
  if (!supabase) return;

  const now = Date.now();
  const successAttempt = vaultAttempts.find((a) => a.status === 'success' && a.keyId);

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

  await ensureActiveKeyExists(supabase, provider);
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
  if (!requireAdminAuth(req, res)) return;

  const method = (req.method || 'GET').toUpperCase();
  const health = getKeyVaultHealthInfo();
  const supabase = getServiceRoleClient();

  if (!supabase) {
    res.status(method === 'GET' ? 200 : 503).json({
      configured: false,
      encryptionReady: false,
      missingTable: false,
      hasSupabaseServiceRole: health.hasSupabaseServiceRole,
      hasDedicatedEncryptionSecret: health.hasDedicatedEncryptionSecret,
      geminiKeys: [],
      xingchiKeys: [],
      settings: null,
      error:
        method === 'GET'
          ? undefined
          : 'Máy chủ chưa cấu hình SUPABASE_SERVICE_ROLE_KEY nên chưa thể lưu API Key vào Database.',
    });
    return;
  }

  try {
    if (method === 'GET') {
      const { keys, missingTable } = await fetchPublicKeysList(supabase);
      const settings = missingTable ? null : await fetchSavedAiSettings(supabase);
      res.status(200).json({
        configured: true,
        encryptionReady: health.hasKeyVaultEncryption,
        missingTable,
        hasSupabaseServiceRole: health.hasSupabaseServiceRole,
        hasDedicatedEncryptionSecret: health.hasDedicatedEncryptionSecret,
        geminiKeys: keys.filter((k) => k.provider === 'gemini'),
        xingchiKeys: keys.filter((k) => k.provider === 'xingchi'),
        settings,
      });
      return;
    }

    if (method === 'POST' || method === 'PATCH') {
      const body = parseJsonBody<{
        action?: 'import' | 'set_status' | 'reset_all' | 'save_settings';
        provider?: VaultProvider;
        keys?: string[];
        label?: string;
        activateFirst?: boolean;
        id?: string;
        status?: VaultKeyStatus;
        settings?: unknown;
      }>(req);

      const action = body.action || (method === 'PATCH' ? 'set_status' : 'import');

      if (action === 'save_settings') {
        const sanitized = sanitizeSettingsPayload(body.settings);
        if (!sanitized) {
          res.status(400).json({ error: 'Dữ liệu cấu hình AI không hợp lệ.' });
          return;
        }
        const now = Date.now();
        const { error } = await supabase.from('ai_settings').upsert(
          {
            id: 'default',
            active_provider: sanitized.activeProvider,
            auto_fallback: sanitized.autoFallback,
            primary_slot: sanitized.primarySlot,
            secondary_slot: sanitized.secondarySlot,
            gemini_model: sanitized.geminiModel,
            xingchi_config: sanitized.xingchi,
            updated_at: now,
          },
          { onConflict: 'id' }
        );
        if (error) {
          if (isMissingSchemaError(error)) {
            res.status(409).json({
              missingTable: true,
              error: 'Bảng ai_settings chưa tồn tại. Vui lòng chạy lại file supabase/schema.sql.',
            });
            return;
          }
          res.status(500).json({ error: `Không thể lưu cấu hình AI: ${error.message}` });
          return;
        }
        res.status(200).json({ ok: true, settings: sanitized });
        return;
      }

      const provider = normalizeProvider(body.provider);

      if (action === 'import') {
        if (!health.hasKeyVaultEncryption) {
          res.status(500).json({
            error:
              'Máy chủ chưa cấu hình API_KEY_ENCRYPTION_SECRET hoặc SUPABASE_SERVICE_ROLE_KEY để mã hóa key.',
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

        const { data: existingData, error: existingErr } = await supabase
          .from('ai_provider_keys')
          .select('id, key_fingerprint, status')
          .eq('provider', provider);

        if (existingErr) {
          if (isMissingSchemaError(existingErr)) {
            res.status(409).json({
              missingTable: true,
              error:
                'Bảng ai_provider_keys chưa tồn tại trong Supabase. Vui lòng chạy supabase/schema.sql trong SQL Editor.',
            });
            return;
          }
          res.status(500).json({ error: `Lỗi kiểm tra kho key: ${existingErr.message}` });
          return;
        }

        const existingRows = (existingData || []) as Array<{
          id: string;
          key_fingerprint: string;
          status: VaultKeyStatus;
        }>;
        const existingFpMap = new Map(existingRows.map((r) => [r.key_fingerprint, r]));
        const hasActive = existingRows.some((r) => r.status === 'active');

        const now = Date.now();
        const label = typeof body.label === 'string' ? body.label.trim().slice(0, 80) : '';
        const activateFirst = Boolean(body.activateFirst);

        const rowsToInsert: Array<Record<string, unknown>> = [];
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

        if (activateFirst && (rowsToInsert.length > 0 || existingMatchedId)) {
          await supabase
            .from('ai_provider_keys')
            .update({ status: 'ready', updated_at: now })
            .eq('provider', provider)
            .eq('status', 'active');

          if (rowsToInsert.length === 0 && existingMatchedId) {
            await supabase
              .from('ai_provider_keys')
              .update({ status: 'active', last_error: null, updated_at: now })
              .eq('id', existingMatchedId);
          }
        }

        if (rowsToInsert.length > 0) {
          const { error: insertErr } = await supabase
            .from('ai_provider_keys')
            .insert(rowsToInsert);
          if (insertErr) {
            res.status(500).json({ error: `Không thể lưu key vào Database: ${insertErr.message}` });
            return;
          }
        }

        const { keys } = await fetchPublicKeysList(supabase, provider);
        res.status(200).json({
          ok: true,
          provider,
          addedCount: rowsToInsert.length,
          skippedCount,
          keys,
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
        if (nextStatus === 'active') {
          await supabase
            .from('ai_provider_keys')
            .update({ status: 'ready', updated_at: now })
            .eq('provider', provider)
            .eq('status', 'active')
            .neq('id', keyId);
        }

        const { error: updateErr } = await supabase
          .from('ai_provider_keys')
          .update({
            status: nextStatus,
            last_error: nextStatus === 'active' || nextStatus === 'ready' ? null : undefined,
            updated_at: now,
          })
          .eq('id', keyId)
          .eq('provider', provider);

        if (updateErr) {
          res.status(500).json({ error: `Không thể cập nhật trạng thái key: ${updateErr.message}` });
          return;
        }

        const { keys } = await fetchPublicKeysList(supabase, provider);
        res.status(200).json({ ok: true, provider, keys });
        return;
      }

      if (action === 'reset_all') {
        const now = Date.now();
        const { error: resetErr } = await supabase
          .from('ai_provider_keys')
          .update({ status: 'ready', last_error: null, updated_at: now })
          .eq('provider', provider);

        if (resetErr) {
          res.status(500).json({ error: `Không thể khôi phục kho key: ${resetErr.message}` });
          return;
        }

        await ensureActiveKeyExists(supabase, provider);
        const { keys } = await fetchPublicKeysList(supabase, provider);
        res.status(200).json({ ok: true, provider, keys });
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
      const provider = normalizeProvider(body.provider || getQueryParam(req, 'provider'));

      if (mode === 'single') {
        if (!id) {
          res.status(400).json({ error: 'Thiếu ID của key cần xóa.' });
          return;
        }
        const { error } = await supabase
          .from('ai_provider_keys')
          .delete()
          .eq('id', id)
          .eq('provider', provider);
        if (error) {
          res.status(500).json({ error: `Không thể xóa key: ${error.message}` });
          return;
        }
      } else if (mode === 'exhausted') {
        const { error } = await supabase
          .from('ai_provider_keys')
          .delete()
          .eq('provider', provider)
          .in('status', ['quota_exhausted', 'invalid']);
        if (error) {
          res.status(500).json({ error: `Không thể dọn key lỗi/hết quota: ${error.message}` });
          return;
        }
      } else if (mode === 'all') {
        const { error } = await supabase
          .from('ai_provider_keys')
          .delete()
          .eq('provider', provider);
        if (error) {
          res.status(500).json({ error: `Không thể xóa toàn bộ key: ${error.message}` });
          return;
        }
      }

      await ensureActiveKeyExists(supabase, provider);
      const { keys } = await fetchPublicKeysList(supabase, provider);
      res.status(200).json({ ok: true, provider, keys });
      return;
    }

    res.status(405).json({ error: 'Method Not Allowed' });
  } catch (err) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi máy chủ khi xử lý Kho Key Database.',
    });
  }
}
