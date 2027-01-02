import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';
import {
  buildOtpAuthUri,
  checkLoginLockout,
  clearLoginFailures,
  disableUserTotp,
  extractRequestIp,
  extractUserAgent,
  generateTotpSecret,
  getUserTotpPendingSecret,
  getUserTotpSecretIfEnabled,
  getUserTotpStatus,
  isAdminSessionRevoked,
  listAdminAuditLogs,
  listAdminSessions,
  recordAdminAuditLog,
  recordLoginFailure,
  registerAdminSession,
  revokeAdminSession,
  saveUserTotpRecord,
  verifyTotpCode,
} from './_adminSecurity.ts';

export type AdminPermission = 'editor' | 'translator' | 'api';
export const ALL_ADMIN_PERMISSIONS: readonly AdminPermission[] = [
  'editor',
  'translator',
  'api',
] as const;

export interface AuthRequestLike {
  method?: string;
  body?: unknown;
  headers?: IncomingMessage['headers'];
}

export interface AuthResponseLike {
  status: (code: number) => AuthResponseLike;
  json: (payload: unknown) => void;
}

interface ClaimedAdminRecord {
  username: string;
  salt: string;
  hashHex: string;
  sessionSecret?: string;
  createdAt: number;
}

interface DbAdminUserRow {
  id: string;
  username: string;
  display_name: string | null;
  password_salt: string;
  password_hash: string;
  is_active: boolean;
  permissions?: string[] | null;
  is_owner?: boolean | null;
  token_version?: number | string | null;
  last_login_at: number | string | null;
  created_at: number | string | null;
  updated_at: number | string | null;
}

export interface AdminUserPublic {
  id: string;
  username: string;
  displayName: string;
  isActive: boolean;
  permissions: AdminPermission[];
  isOwner: boolean;
  lastLoginAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface VerifiedAdminSession {
  username: string;
  expiresAt: number;
  uid?: string;
  source?: 'env' | 'db' | 'claimed';
  isOwner: boolean;
  permissions: AdminPermission[];
  tokenVersion: number;
  sid?: string;
}

interface CachedDbUserState {
  isActive: boolean;
  isOwner: boolean;
  permissions: AdminPermission[];
  tokenVersion: number;
  checkedAt: number;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24;
const USER_STATE_CACHE_TTL_MS = 30_000;
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const ADMIN_STORE_PATH = path.join(os.tmpdir(), 'vanmaccac-admin-cred.json');
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,64}$/;

let claimedCredentialCache: ClaimedAdminRecord | null = null;
let cachedAuthPool: Pool | null = null;
let cachedAuthPoolUrl = '';
let cachedHasDbUsers: { value: boolean; checkedAt: number } | null = null;
let adminColumnsEnsured = false;
let rbacColumnsSupportedInSupabase: boolean | null = null;
const userStateCache = new Map<string, CachedDbUserState>();

export function sanitizePermissions(input: unknown): AdminPermission[] {
  if (!Array.isArray(input)) return [];
  const allowed = new Set<string>(ALL_ADMIN_PERMISSIONS);
  const picked = new Set<AdminPermission>();
  for (const item of input) {
    if (typeof item === 'string' && allowed.has(item)) {
      picked.add(item as AdminPermission);
    }
  }
  return ALL_ADMIN_PERMISSIONS.filter((p) => picked.has(p));
}

export function hasSessionPermission(
  session: Pick<VerifiedAdminSession, 'isOwner' | 'permissions'> | null | undefined,
  perm: AdminPermission
): boolean {
  if (!session) return false;
  if (session.isOwner) return true;
  return session.permissions.includes(perm);
}

export function hasAnySessionPermission(
  session: Pick<VerifiedAdminSession, 'isOwner' | 'permissions'> | null | undefined,
  perms: readonly AdminPermission[]
): boolean {
  if (!session) return false;
  if (session.isOwner) return true;
  return perms.some((p) => session.permissions.includes(p));
}

export function invalidateAdminUserCache(uid?: string): void {
  if (uid) {
    userStateCache.delete(uid);
  } else {
    userStateCache.clear();
  }
}

function getAuthPgPool(): Pool | null {
  const connStr = process.env.DATABASE_URL?.trim() || '';
  if (!connStr) return null;
  if (cachedAuthPool && cachedAuthPoolUrl === connStr) return cachedAuthPool;
  if (cachedAuthPool) {
    void cachedAuthPool.end().catch(() => {});
  }
  cachedAuthPoolUrl = connStr;
  const lower = connStr.toLowerCase();
  const useSsl =
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('sslmode=disable')
      ? false
      : { rejectUnauthorized: false };
  cachedAuthPool = new Pool({
    connectionString: connStr,
    ssl: useSsl,
    max: 3,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 12000,
  });
  return cachedAuthPool;
}

function getAuthServiceRoleClient(): SupabaseClient | null {
  const raw = process.env.VITE_SUPABASE_URL?.trim() || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!raw || !serviceKey) return null;
  try {
    const url = new URL(raw).origin;
    return createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  } catch {
    return null;
  }
}

function hasAdminDbBackend(): boolean {
  return Boolean(getAuthPgPool() || getAuthServiceRoleClient());
}

function getErrorText(err: unknown): { msg: string; code: string } {
  const msg = (
    err instanceof Error
      ? err.message
      : typeof err === 'object' && err && 'message' in err
      ? String((err as { message?: unknown }).message || '')
      : ''
  ).toLowerCase();
  const code =
    typeof err === 'object' && err && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  return { msg, code };
}

function isMissingAdminUsersTableError(err: unknown): boolean {
  const { msg, code } = getErrorText(err);
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('admin_users') && msg.includes('does not exist')) ||
    msg.includes('could not find the table')
  );
}

function isMissingRbacColumnError(err: unknown): boolean {
  const { msg, code } = getErrorText(err);
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('permissions') ||
    msg.includes('is_owner') ||
    msg.includes('token_version')
  );
}

async function ensureAdminUsersColumnsPg(pgPool: Pool): Promise<void> {
  if (adminColumnsEnsured) return;
  try {
    await pgPool.query(
      `alter table public.admin_users
         add column if not exists permissions text[] not null default '{}'::text[],
         add column if not exists is_owner boolean not null default false,
         add column if not exists token_version integer not null default 1`
    );
    await pgPool.query(
      `update public.admin_users
         set is_owner = true,
             permissions = array['editor', 'translator', 'api']::text[]
       where id = (select id from public.admin_users order by created_at asc limit 1)
         and not exists (select 1 from public.admin_users where is_owner = true)`
    );
    adminColumnsEnsured = true;
    rbacColumnsSupportedInSupabase = true;
  } catch (err) {
    if (!isMissingAdminUsersTableError(err)) {
      throw err;
    }
  }
}

function normalizeDbRowPermissions(row: DbAdminUserRow, fallbackOwner = false): {
  isOwner: boolean;
  permissions: AdminPermission[];
  tokenVersion: number;
} {
  const isOwner = Boolean(row.is_owner ?? fallbackOwner);
  const permissions = isOwner
    ? [...ALL_ADMIN_PERMISSIONS]
    : sanitizePermissions(row.permissions);
  const tvRaw = Number(row.token_version);
  const tokenVersion = Number.isFinite(tvRaw) && tvRaw >= 1 ? Math.floor(tvRaw) : 1;
  return { isOwner, permissions, tokenVersion };
}

function mapAdminUserPublic(row: DbAdminUserRow, fallbackOwner = false): AdminUserPublic {
  const { isOwner, permissions } = normalizeDbRowPermissions(row, fallbackOwner);
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: row.display_name ? String(row.display_name) : '',
    isActive: Boolean(row.is_active),
    permissions,
    isOwner,
    lastLoginAt:
      row.last_login_at !== null && row.last_login_at !== undefined
        ? Number(row.last_login_at)
        : null,
    createdAt: Number(row.created_at) || 0,
    updatedAt: Number(row.updated_at) || 0,
  };
}

function getEnvAdminCredentials(): { username: string; password: string } | null {
  const password = process.env.ADMIN_PASSWORD?.trim() || '';
  if (!password) return null;
  const username = process.env.ADMIN_USERNAME?.trim() || 'admin';
  return { username, password };
}

function getClaimedCredential(): ClaimedAdminRecord | null {
  if (claimedCredentialCache) return claimedCredentialCache;
  try {
    if (!fs.existsSync(ADMIN_STORE_PATH)) return null;
    const raw = fs.readFileSync(ADMIN_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ClaimedAdminRecord>;
    if (
      typeof parsed.username === 'string' &&
      parsed.username.trim().length >= 3 &&
      typeof parsed.salt === 'string' &&
      parsed.salt.length >= 16 &&
      typeof parsed.hashHex === 'string' &&
      parsed.hashHex.length === 128
    ) {
      claimedCredentialCache = {
        username: parsed.username.trim(),
        salt: parsed.salt,
        hashHex: parsed.hashHex,
        sessionSecret:
          typeof parsed.sessionSecret === 'string' && parsed.sessionSecret.length >= 32
            ? parsed.sessionSecret
            : undefined,
        createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      };
      return claimedCredentialCache;
    }
  } catch {
    // ignore malformed or inaccessible cache file
  }
  return null;
}

function getSessionSecret(): string {
  const explicit = process.env.ADMIN_SESSION_SECRET?.trim();
  if (explicit) return explicit;

  const envCreds = getEnvAdminCredentials();
  if (envCreds) {
    return crypto
      .createHmac('sha256', 'vanmaccac-admin-session-v1')
      .update(`${envCreds.username}\0${envCreds.password}\0${process.env.VERCEL_PROJECT_ID || ''}`)
      .digest('hex');
  }

  const dbSecretSeed =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.API_KEY_ENCRYPTION_SECRET?.trim() ||
    '';
  if (dbSecretSeed) {
    return crypto
      .createHmac('sha256', 'vanmaccac-admin-db-session-v1')
      .update(`${dbSecretSeed}\0${process.env.VERCEL_PROJECT_ID || ''}`)
      .digest('hex');
  }

  const claimed = getClaimedCredential();
  if (claimed?.sessionSecret) {
    return claimed.sessionSecret;
  }

  return EPHEMERAL_SESSION_SECRET;
}

function saveClaimedCredential(record: ClaimedAdminRecord): void {
  claimedCredentialCache = record;
  try {
    fs.writeFileSync(ADMIN_STORE_PATH, JSON.stringify(record), {
      encoding: 'utf8',
      mode: 0o600,
    });
  } catch {
    // Fallback to in-memory cache when filesystem tmp is read-only
  }
}

export function clearClaimedCredentialForTests(): void {
  claimedCredentialCache = null;
  userStateCache.clear();
  try {
    if (fs.existsSync(ADMIN_STORE_PATH)) {
      fs.unlinkSync(ADMIN_STORE_PATH);
    }
  } catch {
    // ignore
  }
}

function timingSafeStringEqual(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a, 'utf8').digest();
  const hashB = crypto.createHash('sha256').update(b, 'utf8').digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

function hashPasswordScrypt(password: string): { salt: string; hashHex: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64);
  return {
    salt,
    hashHex: derived.toString('hex'),
  };
}

function verifyPasswordScrypt(password: string, salt: string, expectedHashHex: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

function parseJsonBody<T extends Record<string, unknown>>(req: AuthRequestLike): T {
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

function signPayload(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', getSessionSecret())
    .update(encodedPayload)
    .digest('base64url');
}

function issueAdminToken(
  username: string,
  meta: {
    uid?: string;
    source: 'env' | 'db' | 'claimed';
    isOwner: boolean;
    permissions: AdminPermission[];
    tokenVersion?: number;
    sid?: string;
  }
): { token: string; expiresAt: number; sid: string } {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const sid = meta.sid || `sid_${crypto.randomBytes(12).toString('hex')}`;
  const effectivePermissions = meta.isOwner
    ? [...ALL_ADMIN_PERMISSIONS]
    : sanitizePermissions(meta.permissions);
  const payload = {
    sub: username,
    role: 'admin' as const,
    ...(meta.uid ? { uid: meta.uid } : {}),
    src: meta.source,
    own: meta.isOwner,
    perms: effectivePermissions,
    tv: meta.tokenVersion ?? 1,
    sid,
    iat: now,
    exp: expiresAt,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encodedPayload);
  return {
    token: `${encodedPayload}.${sig}`,
    expiresAt,
    sid,
  };
}

async function hasAnyDbAdminUsers(forceRefresh = false): Promise<boolean> {
  if (!hasAdminDbBackend()) return false;
  if (
    !forceRefresh &&
    cachedHasDbUsers &&
    Date.now() - cachedHasDbUsers.checkedAt < 15_000
  ) {
    return cachedHasDbUsers.value;
  }
  const pgPool = getAuthPgPool();
  const adminClient = getAuthServiceRoleClient();
  try {
    if (pgPool) {
      const res = await pgPool.query<{ cnt: string }>(
        `select count(*)::text as cnt from public.admin_users where is_active = true`
      );
      const val = (Number(res.rows[0]?.cnt) || 0) > 0;
      cachedHasDbUsers = { value: val, checkedAt: Date.now() };
      return val;
    }
    if (adminClient) {
      const { count, error } = await adminClient
        .from('admin_users')
        .select('id', { count: 'exact', head: true })
        .eq('is_active', true);
      if (error) {
        if (isMissingAdminUsersTableError(error)) {
          cachedHasDbUsers = { value: false, checkedAt: Date.now() };
          return false;
        }
        throw error;
      }
      const val = (count ?? 0) > 0;
      cachedHasDbUsers = { value: val, checkedAt: Date.now() };
      return val;
    }
  } catch (err) {
    if (isMissingAdminUsersTableError(err)) {
      cachedHasDbUsers = { value: false, checkedAt: Date.now() };
      return false;
    }
  }
  return false;
}

async function findDbAdminByUsername(username: string): Promise<DbAdminUserRow | null> {
  const clean = username.trim().toLowerCase();
  if (!clean) return null;
  const pgPool = getAuthPgPool();
  const adminClient = getAuthServiceRoleClient();
  if (pgPool) {
    await ensureAdminUsersColumnsPg(pgPool);
    const res = await pgPool.query<DbAdminUserRow>(
      `select id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at
       from public.admin_users
       where lower(username) = $1
       limit 1`,
      [clean]
    );
    return res.rows[0] ?? null;
  }
  if (adminClient) {
    if (rbacColumnsSupportedInSupabase !== false) {
      const { data, error } = await adminClient
        .from('admin_users')
        .select(
          'id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at'
        )
        .ilike('username', clean)
        .limit(1)
        .maybeSingle();
      if (!error) {
        rbacColumnsSupportedInSupabase = true;
        return (data as DbAdminUserRow | null) ?? null;
      }
      if (!isMissingRbacColumnError(error)) throw error;
      rbacColumnsSupportedInSupabase = false;
    }
    const { data, error } = await adminClient
      .from('admin_users')
      .select(
        'id, username, display_name, password_salt, password_hash, is_active, last_login_at, created_at, updated_at'
      )
      .ilike('username', clean)
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    return (data as DbAdminUserRow | null) ?? null;
  }
  return null;
}

async function findDbAdminById(id: string): Promise<DbAdminUserRow | null> {
  const pgPool = getAuthPgPool();
  const adminClient = getAuthServiceRoleClient();
  if (pgPool) {
    await ensureAdminUsersColumnsPg(pgPool);
    const res = await pgPool.query<DbAdminUserRow>(
      `select id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at
       from public.admin_users
       where id = $1::uuid
       limit 1`,
      [id]
    );
    return res.rows[0] ?? null;
  }
  if (adminClient) {
    if (rbacColumnsSupportedInSupabase !== false) {
      const { data, error } = await adminClient
        .from('admin_users')
        .select(
          'id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at'
        )
        .eq('id', id)
        .maybeSingle();
      if (!error) {
        rbacColumnsSupportedInSupabase = true;
        return (data as DbAdminUserRow | null) ?? null;
      }
      if (!isMissingRbacColumnError(error)) throw error;
      rbacColumnsSupportedInSupabase = false;
    }
    const { data, error } = await adminClient
      .from('admin_users')
      .select(
        'id, username, display_name, password_salt, password_hash, is_active, last_login_at, created_at, updated_at'
      )
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return (data as DbAdminUserRow | null) ?? null;
  }
  return null;
}

async function getCachedDbUserState(uid: string): Promise<CachedDbUserState | null> {
  const cached = userStateCache.get(uid);
  if (cached && Date.now() - cached.checkedAt < USER_STATE_CACHE_TTL_MS) {
    return cached;
  }
  try {
    const row = await findDbAdminById(uid);
    if (!row) {
      userStateCache.delete(uid);
      return null;
    }
    const fallbackOwner = rbacColumnsSupportedInSupabase === false && !getEnvAdminCredentials();
    const norm = normalizeDbRowPermissions(row, fallbackOwner);
    const state: CachedDbUserState = {
      isActive: Boolean(row.is_active),
      isOwner: norm.isOwner,
      permissions: norm.permissions,
      tokenVersion: norm.tokenVersion,
      checkedAt: Date.now(),
    };
    userStateCache.set(uid, state);
    return state;
  } catch {
    // On transient DB hiccup, keep cached state if any; otherwise deny safely
    return cached ?? null;
  }
}

async function touchDbAdminLastLogin(id: string): Promise<void> {
  const now = Date.now();
  const pgPool = getAuthPgPool();
  const adminClient = getAuthServiceRoleClient();
  try {
    if (pgPool) {
      await pgPool.query(
        `update public.admin_users set last_login_at = $2, updated_at = $2 where id = $1::uuid`,
        [id, now]
      );
    } else if (adminClient) {
      await adminClient
        .from('admin_users')
        .update({ last_login_at: now, updated_at: now })
        .eq('id', id);
    }
  } catch {
    // non-fatal login timestamp update
  }
}

async function createDbAdminUser(
  username: string,
  password: string,
  displayName: string,
  options?: { isOwner?: boolean; permissions?: AdminPermission[] }
): Promise<AdminUserPublic> {
  const { salt, hashHex } = hashPasswordScrypt(password);
  const now = Date.now();
  const isOwner = Boolean(options?.isOwner);
  const permissions = isOwner
    ? [...ALL_ADMIN_PERMISSIONS]
    : sanitizePermissions(options?.permissions);
  const pgPool = getAuthPgPool();
  const adminClient = getAuthServiceRoleClient();
  if (pgPool) {
    await ensureAdminUsersColumnsPg(pgPool);
    const res = await pgPool.query<DbAdminUserRow>(
      `insert into public.admin_users (
         username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, created_at, updated_at
       )
       values ($1, $2, $3, $4, true, $5::text[], $6, 1, $7, $7)
       returning id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at`,
      [username, displayName, salt, hashHex, permissions, isOwner, now]
    );
    cachedHasDbUsers = { value: true, checkedAt: Date.now() };
    return mapAdminUserPublic(res.rows[0]);
  }
  if (adminClient) {
    const { data, error } = await adminClient
      .from('admin_users')
      .insert({
        username,
        display_name: displayName,
        password_salt: salt,
        password_hash: hashHex,
        is_active: true,
        permissions,
        is_owner: isOwner,
        token_version: 1,
        created_at: now,
        updated_at: now,
      })
      .select(
        'id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at'
      )
      .single();
    if (error) {
      if (isMissingRbacColumnError(error)) {
        rbacColumnsSupportedInSupabase = false;
        throw new Error(
          'Bảng public.admin_users thiếu cột phân quyền (permissions, is_owner, token_version). Hãy chạy lại file supabase/shared_schema.sql trong SQL Editor.'
        );
      }
      throw error;
    }
    rbacColumnsSupportedInSupabase = true;
    cachedHasDbUsers = { value: true, checkedAt: Date.now() };
    return mapAdminUserPublic(data as DbAdminUserRow);
  }
  throw new Error('Chưa cấu hình kết nối database phía máy chủ.');
}

async function listDbAdminUsers(): Promise<AdminUserPublic[]> {
  const pgPool = getAuthPgPool();
  const adminClient = getAuthServiceRoleClient();
  if (pgPool) {
    await ensureAdminUsersColumnsPg(pgPool);
    const res = await pgPool.query<DbAdminUserRow>(
      `select id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at
       from public.admin_users
       order by is_owner desc, created_at asc`
    );
    return res.rows.map((row) => mapAdminUserPublic(row));
  }
  if (adminClient) {
    if (rbacColumnsSupportedInSupabase !== false) {
      const { data, error } = await adminClient
        .from('admin_users')
        .select(
          'id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at'
        )
        .order('is_owner', { ascending: false })
        .order('created_at', { ascending: true });
      if (!error) {
        rbacColumnsSupportedInSupabase = true;
        return ((data || []) as DbAdminUserRow[]).map((row) => mapAdminUserPublic(row));
      }
      if (!isMissingRbacColumnError(error)) throw error;
      rbacColumnsSupportedInSupabase = false;
    }
    const { data, error } = await adminClient
      .from('admin_users')
      .select(
        'id, username, display_name, password_salt, password_hash, is_active, last_login_at, created_at, updated_at'
      )
      .order('created_at', { ascending: true });
    if (error) throw error;
    const rows = (data || []) as DbAdminUserRow[];
    const noEnv = !getEnvAdminCredentials();
    return rows.map((row, idx) => mapAdminUserPublic(row, noEnv && idx === 0));
  }
  throw new Error('Chưa cấu hình kết nối database phía máy chủ.');
}

export function isAdminConfigured(): boolean {
  return Boolean(
    getEnvAdminCredentials() || getClaimedCredential() || hasAdminDbBackend()
  );
}

function extractAdminToken(req: AuthRequestLike): string | null {
  const rawAuthHeader = req.headers?.authorization ?? req.headers?.Authorization;
  const authHeader = Array.isArray(rawAuthHeader) ? rawAuthHeader[0] : rawAuthHeader;
  if (typeof authHeader === 'string') {
    const match = authHeader.trim().match(/^Bearer\s+(.+)$/i);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }

  const rawCustomHeader = req.headers?.['x-admin-token'] ?? req.headers?.['X-Admin-Token'];
  const customHeader = Array.isArray(rawCustomHeader) ? rawCustomHeader[0] : rawCustomHeader;
  if (typeof customHeader === 'string' && customHeader.trim()) {
    return customHeader.trim();
  }

  return null;
}

/**
 * Synchronous HMAC token verification (< 1ms).
 * For legacy tokens issued before RBAC rollout (missing `own`/`perms`), grants full owner rights
 * only when source is 'env' or 'claimed' (or missing source from old single-admin setup).
 */
export function verifyAdminToken(req: AuthRequestLike): VerifiedAdminSession | null {
  if (!isAdminConfigured()) return null;

  const token = extractAdminToken(req);
  if (!token) return null;

  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0 || dotIdx === token.length - 1) return null;

  const encodedPayload = token.slice(0, dotIdx);
  const providedSig = token.slice(dotIdx + 1);
  if (!encodedPayload || !providedSig || providedSig.includes('.')) return null;

  const expectedSig = signPayload(encodedPayload);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (providedBuf.length !== expectedBuf.length) return null;
  if (!crypto.timingSafeEqual(providedBuf, expectedBuf)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, 'base64url').toString('utf8')
    ) as {
      sub?: unknown;
      role?: unknown;
      uid?: unknown;
      src?: unknown;
      own?: unknown;
      perms?: unknown;
      tv?: unknown;
      sid?: unknown;
      exp?: unknown;
    };
    if (
      parsed.role === 'admin' &&
      typeof parsed.sub === 'string' &&
      parsed.sub.trim().length > 0 &&
      typeof parsed.exp === 'number' &&
      parsed.exp > Date.now()
    ) {
      const source =
        parsed.src === 'env' || parsed.src === 'db' || parsed.src === 'claimed'
          ? parsed.src
          : undefined;
      const isOwner =
        source === 'env' || source === 'claimed'
          ? true
          : typeof parsed.own === 'boolean'
          ? parsed.own
          : false;
      const permissions = isOwner
        ? [...ALL_ADMIN_PERMISSIONS]
        : sanitizePermissions(parsed.perms);
      const tvNum = Number(parsed.tv);
      const tokenVersion = Number.isFinite(tvNum) && tvNum >= 1 ? Math.floor(tvNum) : 1;

      return {
        username: parsed.sub,
        expiresAt: parsed.exp,
        ...(typeof parsed.uid === 'string' ? { uid: parsed.uid } : {}),
        ...(typeof parsed.sid === 'string' ? { sid: parsed.sid } : {}),
        ...(source ? { source } : {}),
        isOwner,
        permissions,
        tokenVersion,
      };
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Verifies token signature AND validates live DB permissions/active state through a 30s RAM cache.
 * When owner updates permissions, locks, or deletes a user, cache is invalidated immediately so
 * changes take effect right away with near-zero DB overhead.
 */
export async function verifyAdminSessionFresh(
  req: AuthRequestLike
): Promise<{ session: VerifiedAdminSession | null; code?: 'PERMISSION_CHANGED' }> {
  const tokenSession = verifyAdminToken(req);
  if (!tokenSession) return { session: null };

  if (tokenSession.sid && (await isAdminSessionRevoked(tokenSession.sid))) {
    return { session: null };
  }

  if (
    tokenSession.source === 'env' ||
    tokenSession.source === 'claimed' ||
    !tokenSession.uid
  ) {
    return { session: tokenSession };
  }

  const live = await getCachedDbUserState(tokenSession.uid);
  if (!live || !live.isActive) {
    return { session: null };
  }

  if (live.tokenVersion !== tokenSession.tokenVersion) {
    return {
      session: {
        ...tokenSession,
        isOwner: live.isOwner,
        permissions: live.isOwner ? [...ALL_ADMIN_PERMISSIONS] : live.permissions,
        tokenVersion: live.tokenVersion,
      },
      code: 'PERMISSION_CHANGED',
    };
  }

  return {
    session: {
      ...tokenSession,
      isOwner: live.isOwner,
      permissions: live.isOwner ? [...ALL_ADMIN_PERMISSIONS] : live.permissions,
      tokenVersion: live.tokenVersion,
    },
  };
}

export function requireAdminAuth(
  req: AuthRequestLike,
  res: AuthResponseLike
): VerifiedAdminSession | null {
  if (!isAdminConfigured()) {
    res.status(401).json({
      error:
        'Máy chủ chưa cấu hình ADMIN_USERNAME / ADMIN_PASSWORD hoặc phiên thiết lập tạm đã khởi động lại. Vui lòng đăng nhập Admin lại.',
      code: 'ADMIN_NOT_CONFIGURED',
    });
    return null;
  }
  const session = verifyAdminToken(req);
  if (!session) {
    res.status(401).json({
      error:
        'Phiên đăng nhập đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại.',
      code: 'ADMIN_AUTH_REQUIRED',
    });
    return null;
  }
  return session;
}

export async function requireAdminSessionFresh(
  req: AuthRequestLike,
  res: AuthResponseLike
): Promise<VerifiedAdminSession | null> {
  if (!isAdminConfigured()) {
    res.status(401).json({
      error:
        'Máy chủ chưa cấu hình ADMIN_USERNAME / ADMIN_PASSWORD hoặc phiên thiết lập tạm đã khởi động lại. Vui lòng đăng nhập Admin lại.',
      code: 'ADMIN_NOT_CONFIGURED',
    });
    return null;
  }
  const { session } = await verifyAdminSessionFresh(req);
  if (!session) {
    res.status(401).json({
      error:
        'Phiên đăng nhập đã hết hạn, bị khóa hoặc không hợp lệ. Vui lòng đăng nhập lại.',
      code: 'ADMIN_AUTH_REQUIRED',
    });
    return null;
  }
  return session;
}

export async function requireAdminPermission(
  req: AuthRequestLike,
  res: AuthResponseLike,
  required: AdminPermission | readonly AdminPermission[]
): Promise<VerifiedAdminSession | null> {
  const session = await requireAdminSessionFresh(req, res);
  if (!session) return null;

  const list: AdminPermission[] = Array.isArray(required)
    ? [...required]
    : [required as AdminPermission];
  if (hasAnySessionPermission(session, list)) {
    return session;
  }

  const labelMap: Record<AdminPermission, string> = {
    editor: 'Biên tập',
    translator: 'Dịch thuật',
    api: 'Cấu hình API',
  };
  const needed = list.map((p) => labelMap[p] || p).join(' hoặc ');
  res.status(403).json({
    error: `Tài khoản này chưa được cấp quyền "${needed}". Vui lòng liên hệ tài khoản Admin mặc định để bật quyền.`,
    code: 'PERMISSION_DENIED',
    required: list,
    permissions: session.permissions,
    isOwner: session.isOwner,
  });
  return null;
}

export async function requireAdminOwner(
  req: AuthRequestLike,
  res: AuthResponseLike
): Promise<VerifiedAdminSession | null> {
  const session = await requireAdminSessionFresh(req, res);
  if (!session) return null;

  if (session.isOwner) return session;

  res.status(403).json({
    error:
      'Chỉ tài khoản Admin mặc định (tối cao) mới có quyền quản lý tài khoản và phân quyền.',
    code: 'OWNER_ONLY',
    permissions: session.permissions,
    isOwner: false,
  });
  return null;
}

export async function handleAdminStatusRequest(
  req: AuthRequestLike,
  res: AuthResponseLike
): Promise<void> {
  if (req.method && req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const envConfigured = Boolean(getEnvAdminCredentials());
  const dbHasUsers = await hasAnyDbAdminUsers();
  const claimed = !envConfigured && !dbHasUsers && Boolean(getClaimedCredential());
  const needsSetup = !envConfigured && !dbHasUsers && !claimed;
  const { session, code } = await verifyAdminSessionFresh(req);

  res.status(200).json({
    needsSetup,
    envConfigured,
    dbUsersConfigured: dbHasUsers,
    authenticated: Boolean(session),
    username: session?.username ?? null,
    isOwner: session?.isOwner ?? false,
    permissions: session
      ? session.isOwner
        ? [...ALL_ADMIN_PERMISSIONS]
        : session.permissions
      : [],
    expiresAt: session?.expiresAt ?? null,
    ...(code ? { permissionChanged: true } : {}),
  });
}

export async function handleAdminSetupRequest(
  req: AuthRequestLike,
  res: AuthResponseLike
): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const dbHasUsers = await hasAnyDbAdminUsers(true);
  if (getEnvAdminCredentials() || dbHasUsers || getClaimedCredential()) {
    res.status(409).json({
      error: 'Tài khoản Admin đã được cấu hình. Vui lòng dùng biểu mẫu đăng nhập.',
    });
    return;
  }

  const body = parseJsonBody<{ username?: string; password?: string }>(req);
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (username.length < 3 || username.length > 64) {
    res.status(400).json({ error: 'Tên tài khoản Admin phải từ 3 đến 64 ký tự.' });
    return;
  }
  if (password.length < 12 || password.length > 128) {
    res.status(400).json({ error: 'Mật khẩu Admin phải từ 12 đến 128 ký tự.' });
    return;
  }

  // First admin created during setup is permanently the immutable owner
  if (hasAdminDbBackend()) {
    try {
      const created = await createDbAdminUser(username, password, 'Admin mặc định', {
        isOwner: true,
        permissions: [...ALL_ADMIN_PERMISSIONS],
      });
      const { token, expiresAt } = issueAdminToken(created.username, {
        uid: created.id,
        source: 'db',
        isOwner: true,
        permissions: [...ALL_ADMIN_PERMISSIONS],
        tokenVersion: 1,
      });
      res.status(201).json({
        token,
        username: created.username,
        isOwner: true,
        permissions: [...ALL_ADMIN_PERMISSIONS],
        expiresAt,
        needsSetup: false,
      });
      return;
    } catch (err) {
      if (!isMissingAdminUsersTableError(err)) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Không thể lưu tài khoản Admin vào database.',
        });
        return;
      }
    }
  }

  const { salt, hashHex } = hashPasswordScrypt(password);
  const claimedSecret = crypto.randomBytes(32).toString('hex');
  saveClaimedCredential({
    username,
    salt,
    hashHex,
    sessionSecret: claimedSecret,
    createdAt: Date.now(),
  });

  const { token, expiresAt } = issueAdminToken(username, {
    source: 'claimed',
    isOwner: true,
    permissions: [...ALL_ADMIN_PERMISSIONS],
    tokenVersion: 1,
  });
  res.status(201).json({
    token,
    username,
    isOwner: true,
    permissions: [...ALL_ADMIN_PERMISSIONS],
    expiresAt,
    needsSetup: false,
  });
}

export async function handleAdminLoginRequest(
  req: AuthRequestLike,
  res: AuthResponseLike
): Promise<void> {
  if (req.method && req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const body = parseJsonBody<{ username?: string; password?: string; totpCode?: string }>(req);
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';
  const totpCode = typeof body.totpCode === 'string' ? body.totpCode.trim() : '';
  const reqIp = extractRequestIp(req as unknown as Parameters<typeof extractRequestIp>[0]);
  const reqUa = extractUserAgent(req as unknown as Parameters<typeof extractUserAgent>[0]);

  if (!username || !password) {
    res.status(400).json({ error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' });
    return;
  }

  const lockout = await checkLoginLockout(username, reqIp);
  if (lockout.locked) {
    const mins = Math.max(1, Math.ceil(lockout.retryAfterSec / 60));
    res.status(429).json({
      error: `Tài khoản tạm bị khóa do đăng nhập sai nhiều lần. Vui lòng thử lại sau ${mins} phút.`,
      code: 'LOGIN_LOCKED',
      retryAfterSec: lockout.retryAfterSec,
    });
    return;
  }

  const checkTotpAndFinalize = async (
    targetUsername: string,
    meta: {
      uid?: string;
      source: 'env' | 'db' | 'claimed';
      isOwner: boolean;
      permissions: AdminPermission[];
      tokenVersion: number;
    }
  ): Promise<boolean> => {
    const secret = await getUserTotpSecretIfEnabled(targetUsername);
    if (secret) {
      if (!totpCode) {
        res.status(401).json({
          requires2fa: true,
          error: 'Tài khoản đã bật 2FA. Vui lòng nhập mã xác thực 6 số.',
        });
        return false;
      }
      if (!verifyTotpCode(secret, totpCode)) {
        const fail = await recordLoginFailure(username, reqIp);
        void recordAdminAuditLog({
          actor: targetUsername,
          action: 'login_2fa_failed',
          detail: `Sai mã 2FA (lần ${fail.fails})`,
          ip: reqIp,
        });
        res.status(401).json({
          requires2fa: true,
          error: 'Mã xác thực 2FA không chính xác hoặc đã hết hạn.',
        });
        return false;
      }
    }
    await clearLoginFailures(username, reqIp);
    const { token, expiresAt, sid } = issueAdminToken(targetUsername, meta);
    await registerAdminSession({ sid, username: targetUsername, userAgent: reqUa, ip: reqIp });
    void recordAdminAuditLog({
      actor: targetUsername,
      action: 'login_success',
      detail: `Đăng nhập thành công (${meta.source}${secret ? ', 2FA' : ''})`,
      ip: reqIp,
    });
    res.status(200).json({
      token,
      username: targetUsername,
      isOwner: meta.isOwner,
      permissions: meta.permissions,
      expiresAt,
      sid,
    });
    return true;
  };

  // 1. Master env account always holds immutable full owner permissions
  const envCreds = getEnvAdminCredentials();
  if (envCreds) {
    const userOk = timingSafeStringEqual(username, envCreds.username);
    const passOk = timingSafeStringEqual(password, envCreds.password);
    if (userOk && passOk) {
      await checkTotpAndFinalize(envCreds.username, {
        source: 'env',
        isOwner: true,
        permissions: [...ALL_ADMIN_PERMISSIONS],
        tokenVersion: 1,
      });
      return;
    }
  }

  // 2. DB accounts stored in Supabase (`public.admin_users`)
  if (hasAdminDbBackend()) {
    try {
      const dbUser = await findDbAdminByUsername(username);
      if (dbUser) {
        if (!dbUser.is_active) {
          res.status(403).json({ error: 'Tài khoản này hiện đang bị tạm khóa.' });
          return;
        }
        const passOk = verifyPasswordScrypt(password, dbUser.password_salt, dbUser.password_hash);
        if (!passOk) {
          const fail = await recordLoginFailure(username, reqIp);
          void recordAdminAuditLog({
            actor: username,
            action: 'login_failed',
            detail: `Sai mật khẩu (lần ${fail.fails})`,
            ip: reqIp,
          });
          res.status(401).json({
            error: fail.locked
              ? 'Đăng nhập sai 5 lần liên tiếp. Tài khoản tạm khóa 15 phút.'
              : 'Tên đăng nhập hoặc mật khẩu không chính xác.',
          });
          return;
        }
        const fallbackOwner = rbacColumnsSupportedInSupabase === false && !envCreds;
        const norm = normalizeDbRowPermissions(dbUser, fallbackOwner);
        void touchDbAdminLastLogin(dbUser.id);
        userStateCache.set(dbUser.id, {
          isActive: true,
          isOwner: norm.isOwner,
          permissions: norm.permissions,
          tokenVersion: norm.tokenVersion,
          checkedAt: Date.now(),
        });
        await checkTotpAndFinalize(dbUser.username, {
          uid: dbUser.id,
          source: 'db',
          isOwner: norm.isOwner,
          permissions: norm.permissions,
          tokenVersion: norm.tokenVersion,
        });
        return;
      }
      if (envCreds || (await hasAnyDbAdminUsers())) {
        await recordLoginFailure(username, reqIp);
        void recordAdminAuditLog({ actor: username, action: 'login_failed', detail: 'Không tồn tại tài khoản', ip: reqIp });
        res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' });
        return;
      }
    } catch (err) {
      if (!isMissingAdminUsersTableError(err)) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Lỗi kiểm tra tài khoản.',
        });
        return;
      }
    }
  }

  if (envCreds) {
    await recordLoginFailure(username, reqIp);
    void recordAdminAuditLog({ actor: username, action: 'login_failed', detail: 'Sai tài khoản master', ip: reqIp });
    res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' });
    return;
  }

  // 3. Fallback single claimed account when DB table is unavailable
  const claimed = getClaimedCredential();
  if (!claimed) {
    res.status(409).json({
      error: 'Chưa có tài khoản Admin. Vui lòng thiết lập tài khoản Admin lần đầu.',
      needsSetup: true,
    });
    return;
  }

  const userOk = timingSafeStringEqual(username, claimed.username);
  const passOk = verifyPasswordScrypt(password, claimed.salt, claimed.hashHex);
  if (!userOk || !passOk) {
    await recordLoginFailure(username, reqIp);
    res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' });
    return;
  }

  await checkTotpAndFinalize(claimed.username, {
    source: 'claimed',
    isOwner: true,
    permissions: [...ALL_ADMIN_PERMISSIONS],
    tokenVersion: 1,
  });
}

type AdminUsersActionBody = {
  action?:
    | 'list'
    | 'create'
    | 'update_permissions'
    | 'reset_password'
    | 'toggle_active'
    | 'delete';
  id?: string;
  username?: string;
  displayName?: string;
  password?: string;
  permissions?: unknown;
  isActive?: boolean;
};

export async function handleAdminUsersRequest(
  req: AuthRequestLike,
  res: AuthResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  // Strictly immutable owner only — even users with 'api' permission cannot manage roles/users
  const session = await requireAdminOwner(req, res);
  if (!session) return;

  const envCreds = getEnvAdminCredentials();
  if (!hasAdminDbBackend()) {
    res.status(501).json({
      error:
        'Máy chủ chưa cấu hình DATABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY để quản lý nhiều tài khoản.',
      code: 'ADMIN_DB_UNAVAILABLE',
    });
    return;
  }

  const body = parseJsonBody<AdminUsersActionBody>(req);
  const action = body.action || 'list';

  try {
    if (action === 'list') {
      const users = await listDbAdminUsers();
      res.status(200).json({
        schemaMissing: false,
        rbacColumnsMissing: rbacColumnsSupportedInSupabase === false,
        envMasterUsername: envCreds?.username ?? null,
        currentUsername: session.username,
        currentUid: session.uid ?? null,
        users,
      });
      return;
    }

    if (action === 'create') {
      const username = typeof body.username === 'string' ? body.username.trim() : '';
      const displayName =
        typeof body.displayName === 'string' ? body.displayName.trim().slice(0, 80) : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const permissions = sanitizePermissions(body.permissions);

      if (!USERNAME_RE.test(username)) {
        res.status(400).json({
          error:
            'Username phải dài 3–64 ký tự và chỉ gồm chữ cái không dấu, số, dấu chấm (.), gạch dưới (_) hoặc gạch ngang (-).',
        });
        return;
      }
      if (password.length < 12 || password.length > 128) {
        res.status(400).json({ error: 'Mật khẩu phải từ 12 đến 128 ký tự.' });
        return;
      }

      const existing = await findDbAdminByUsername(username);
      if (existing) {
        res.status(409).json({ error: `Tài khoản "${username}" đã tồn tại.` });
        return;
      }

      const created = await createDbAdminUser(username, password, displayName, {
        isOwner: false,
        permissions,
      });
      res.status(201).json({ user: created });
      return;
    }

    const targetId = typeof body.id === 'string' ? body.id.trim() : '';
    if (!targetId) {
      res.status(400).json({ error: 'Thiếu id tài khoản.' });
      return;
    }
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId)) {
      res.status(400).json({ error: 'Id tài khoản không hợp lệ.' });
      return;
    }

    const targetRow = await findDbAdminById(targetId);
    if (!targetRow) {
      res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
      return;
    }

    const targetIsOwner = Boolean(targetRow.is_owner);
    const pgPool = getAuthPgPool();
    const adminClient = getAuthServiceRoleClient();

    if (action === 'update_permissions') {
      if (targetIsOwner) {
        res.status(403).json({
          error:
            'Tài khoản Admin mặc định (tối cao) luôn có toàn bộ quyền và không thể chỉnh sửa hoặc loại bỏ quyền.',
        });
        return;
      }
      const nextPermissions = sanitizePermissions(body.permissions);
      const nextTv = Math.max(1, Number(targetRow.token_version) || 1) + 1;
      const now = Date.now();

      if (pgPool) {
        await ensureAdminUsersColumnsPg(pgPool);
        const result = await pgPool.query<DbAdminUserRow>(
          `update public.admin_users
             set permissions = $2::text[],
                 token_version = $3,
                 updated_at = $4
           where id = $1::uuid and is_owner = false
           returning id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at`,
          [targetId, nextPermissions, nextTv, now]
        );
        if (result.rows.length === 0) {
          res.status(403).json({ error: 'Không thể chỉnh sửa quyền tài khoản Admin mặc định.' });
          return;
        }
        invalidateAdminUserCache(targetId);
        res.status(200).json({ user: mapAdminUserPublic(result.rows[0]) });
        return;
      }

      if (adminClient) {
        const { data, error } = await adminClient
          .from('admin_users')
          .update({
            permissions: nextPermissions,
            token_version: nextTv,
            updated_at: now,
          })
          .eq('id', targetId)
          .eq('is_owner', false)
          .select(
            'id, username, display_name, password_salt, password_hash, is_active, permissions, is_owner, token_version, last_login_at, created_at, updated_at'
          )
          .maybeSingle();
        if (error) {
          if (isMissingRbacColumnError(error)) {
            res.status(409).json({
              error:
                'Bảng public.admin_users thiếu cột phân quyền. Hãy chạy lại file supabase/shared_schema.sql trong SQL Editor.',
              code: 'SCHEMA_MISSING',
            });
            return;
          }
          throw error;
        }
        if (!data) {
          res.status(403).json({ error: 'Không thể chỉnh sửa quyền tài khoản Admin mặc định.' });
          return;
        }
        invalidateAdminUserCache(targetId);
        res.status(200).json({ user: mapAdminUserPublic(data as DbAdminUserRow) });
        return;
      }
    }

    if (action === 'reset_password') {
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 12 || password.length > 128) {
        res.status(400).json({ error: 'Mật khẩu mới phải từ 12 đến 128 ký tự.' });
        return;
      }
      const { salt, hashHex } = hashPasswordScrypt(password);
      const nextTv = Math.max(1, Number(targetRow.token_version) || 1) + 1;
      const now = Date.now();
      if (pgPool) {
        await ensureAdminUsersColumnsPg(pgPool);
        await pgPool.query(
          `update public.admin_users set password_salt = $2, password_hash = $3, token_version = $4, updated_at = $5 where id = $1::uuid`,
          [targetId, salt, hashHex, nextTv, now]
        );
      } else if (adminClient) {
        const updatePayload: Record<string, unknown> = {
          password_salt: salt,
          password_hash: hashHex,
          updated_at: now,
          ...(rbacColumnsSupportedInSupabase !== false ? { token_version: nextTv } : {}),
        };
        const { error } = await adminClient
          .from('admin_users')
          .update(updatePayload)
          .eq('id', targetId);
        if (error) throw error;
      }
      invalidateAdminUserCache(targetId);
      res.status(200).json({ updated: true });
      return;
    }

    if (action === 'toggle_active') {
      const nextActive = Boolean(body.isActive);
      if (!nextActive && targetIsOwner) {
        res.status(403).json({
          error: 'Không thể tạm khóa tài khoản Admin mặc định (tối cao).',
        });
        return;
      }
      if (!nextActive && session.uid === targetId) {
        res.status(400).json({ error: 'Không thể tự khóa tài khoản đang đăng nhập.' });
        return;
      }
      if (!nextActive && !envCreds) {
        const allUsers = await listDbAdminUsers();
        const remainingActive = allUsers.filter((u) => u.isActive && u.id !== targetId);
        if (remainingActive.length === 0) {
          res.status(400).json({
            error: 'Phải giữ lại ít nhất 1 tài khoản đang hoạt động.',
          });
          return;
        }
      }
      const nextTv = Math.max(1, Number(targetRow.token_version) || 1) + 1;
      const now = Date.now();
      if (pgPool) {
        await ensureAdminUsersColumnsPg(pgPool);
        await pgPool.query(
          `update public.admin_users set is_active = $2, token_version = $3, updated_at = $4 where id = $1::uuid`,
          [targetId, nextActive, nextTv, now]
        );
      } else if (adminClient) {
        const updatePayload: Record<string, unknown> = {
          is_active: nextActive,
          updated_at: now,
          ...(rbacColumnsSupportedInSupabase !== false ? { token_version: nextTv } : {}),
        };
        const { error } = await adminClient
          .from('admin_users')
          .update(updatePayload)
          .eq('id', targetId);
        if (error) throw error;
      }
      invalidateAdminUserCache(targetId);
      cachedHasDbUsers = null;
      res.status(200).json({ updated: true, isActive: nextActive });
      return;
    }

    if (action === 'delete') {
      if (targetIsOwner) {
        res.status(403).json({
          error: 'Không thể xóa tài khoản Admin mặc định (tối cao).',
        });
        return;
      }
      if (session.uid === targetId) {
        res.status(400).json({ error: 'Không thể tự xóa tài khoản đang đăng nhập.' });
        return;
      }
      if (!envCreds) {
        const allUsers = await listDbAdminUsers();
        const remainingActive = allUsers.filter((u) => u.isActive && u.id !== targetId);
        if (remainingActive.length === 0) {
          res.status(400).json({
            error: 'Phải giữ lại ít nhất 1 tài khoản đang hoạt động.',
          });
          return;
        }
      }
      if (pgPool) {
        await pgPool.query(`delete from public.admin_users where id = $1::uuid and is_owner = false`, [
          targetId,
        ]);
      } else if (adminClient) {
        const { error } = await adminClient
          .from('admin_users')
          .delete()
          .eq('id', targetId)
          .eq('is_owner', false);
        if (error) throw error;
      }
      invalidateAdminUserCache(targetId);
      cachedHasDbUsers = null;
      res.status(200).json({ deleted: true });
      return;
    }

    res.status(400).json({ error: 'Action không hợp lệ.' });
  } catch (err) {
    if (isMissingAdminUsersTableError(err)) {
      if (action === 'list') {
        res.status(200).json({
          schemaMissing: true,
          envMasterUsername: envCreds?.username ?? null,
          currentUsername: session.username,
          currentUid: session.uid ?? null,
          users: [],
        });
        return;
      }
      res.status(409).json({
        error:
          'Bảng admin_users chưa tồn tại trên Supabase. Hãy chạy lại file supabase/shared_schema.sql trong SQL Editor.',
        code: 'SCHEMA_MISSING',
      });
      return;
    }
    const pgCode =
      typeof err === 'object' && err && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (pgCode === '23505') {
      res.status(409).json({ error: 'Tên đăng nhập này đã tồn tại.' });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Lỗi xử lý tài khoản Admin.',
    });
  }
}

export async function handleAdminSecurityRequest(
  req: AuthRequestLike,
  res: AuthResponseLike
): Promise<void> {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }
  const session = await requireAdminSessionFresh(req, res);
  if (!session) return;

  const body = parseJsonBody<{
    action?:
      | 'audit_logs'
      | 'sessions'
      | 'revoke_session'
      | 'totp_status'
      | 'totp_setup'
      | 'totp_enable'
      | 'totp_disable';
    sid?: string;
    code?: string;
    limit?: number;
  }>(req);
  const action = body.action || 'audit_logs';
  const reqIp = extractRequestIp(req as unknown as Parameters<typeof extractRequestIp>[0]);

  if (action === 'totp_status') {
    const status = await getUserTotpStatus(session.username);
    res.status(200).json({ ok: true, username: session.username, ...status });
    return;
  }

  if (action === 'totp_setup') {
    const secret = generateTotpSecret();
    await saveUserTotpRecord(session.username, secret, false);
    const otpauthUri = buildOtpAuthUri(session.username, secret);
    void recordAdminAuditLog({
      actor: session.username,
      action: 'totp_setup_initiated',
      ip: reqIp,
    });
    res.status(200).json({ ok: true, secret, otpauthUri });
    return;
  }

  if (action === 'totp_enable') {
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const secret = await getUserTotpPendingSecret(session.username);
    if (!secret) {
      res.status(400).json({ error: 'Chưa khởi tạo mã 2FA. Hãy nhấn tạo mã mới trước.' });
      return;
    }
    if (!verifyTotpCode(secret, code)) {
      res.status(400).json({ error: 'Mã 6 số không đúng. Hãy kiểm tra đồng hồ thiết bị.' });
      return;
    }
    await saveUserTotpRecord(session.username, secret, true);
    void recordAdminAuditLog({
      actor: session.username,
      action: 'totp_enabled',
      detail: 'Đã bật xác thực 2 bước TOTP',
      ip: reqIp,
    });
    res.status(200).json({ ok: true, enabled: true });
    return;
  }

  if (action === 'totp_disable') {
    const code = typeof body.code === 'string' ? body.code.trim() : '';
    const secret = await getUserTotpSecretIfEnabled(session.username);
    if (secret && !verifyTotpCode(secret, code)) {
      res.status(400).json({ error: 'Vui lòng nhập mã 6 số hiện tại để tắt 2FA.' });
      return;
    }
    await disableUserTotp(session.username);
    void recordAdminAuditLog({
      actor: session.username,
      action: 'totp_disabled',
      detail: 'Đã tắt xác thực 2 bước TOTP',
      ip: reqIp,
    });
    res.status(200).json({ ok: true, enabled: false });
    return;
  }

  if (action === 'audit_logs') {
    if (!session.isOwner) {
      res.status(403).json({ error: 'Chỉ Admin tối cao mới xem được nhật ký hệ thống.' });
      return;
    }
    const logs = await listAdminAuditLogs(Number(body.limit) || 60);
    res.status(200).json({ ok: true, logs });
    return;
  }

  if (action === 'sessions') {
    const sessions = await listAdminSessions(session.isOwner ? undefined : session.username);
    res.status(200).json({ ok: true, currentSid: session.sid ?? null, sessions });
    return;
  }

  if (action === 'revoke_session') {
    const sid = typeof body.sid === 'string' ? body.sid.trim() : '';
    if (!sid) {
      res.status(400).json({ error: 'Thiếu mã phiên (sid).' });
      return;
    }
    if (!session.isOwner) {
      const ownSessions = await listAdminSessions(session.username);
      if (!ownSessions.some((s) => s.sid === sid)) {
        res.status(403).json({ error: 'Không có quyền thu hồi phiên này.' });
        return;
      }
    }
    await revokeAdminSession(sid);
    void recordAdminAuditLog({
      actor: session.username,
      action: 'session_revoked',
      target: sid,
      ip: reqIp,
    });
    res.status(200).json({ ok: true, revoked: true, sid });
    return;
  }

  res.status(400).json({ error: 'Action bảo mật không hợp lệ.' });
}

