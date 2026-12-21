import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Pool } from 'pg';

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
  last_login_at: number | string | null;
  created_at: number | string | null;
  updated_at: number | string | null;
}

export interface AdminUserPublic {
  id: string;
  username: string;
  displayName: string;
  isActive: boolean;
  lastLoginAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface VerifiedAdminSession {
  username: string;
  expiresAt: number;
  uid?: string;
  source?: 'env' | 'db' | 'claimed';
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24;
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const ADMIN_STORE_PATH = path.join(os.tmpdir(), 'vanmaccac-admin-cred.json');
const USERNAME_RE = /^[a-zA-Z0-9._-]{3,64}$/;

let claimedCredentialCache: ClaimedAdminRecord | null = null;
let cachedAuthPool: Pool | null = null;
let cachedAuthPoolUrl = '';
let cachedHasDbUsers: { value: boolean; checkedAt: number } | null = null;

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

function isMissingAdminUsersTableError(err: unknown): boolean {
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
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    (msg.includes('admin_users') && msg.includes('does not exist')) ||
    msg.includes('schema cache')
  );
}

function mapAdminUserPublic(row: DbAdminUserRow): AdminUserPublic {
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: row.display_name ? String(row.display_name) : '',
    isActive: Boolean(row.is_active),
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

  // Stable deterministic secret derived from server-only DB credentials when multi-admin DB users are used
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
  meta?: { uid?: string; source?: 'env' | 'db' | 'claimed' }
): { token: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const payload = {
    sub: username,
    role: 'admin' as const,
    ...(meta?.uid ? { uid: meta.uid } : {}),
    ...(meta?.source ? { src: meta.source } : {}),
    iat: now,
    exp: expiresAt,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encodedPayload);
  return {
    token: `${encodedPayload}.${sig}`,
    expiresAt,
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
    const res = await pgPool.query<DbAdminUserRow>(
      `select id, username, display_name, password_salt, password_hash, is_active, last_login_at, created_at, updated_at
       from public.admin_users
       where lower(username) = $1
       limit 1`,
      [clean]
    );
    return res.rows[0] ?? null;
  }
  if (adminClient) {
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
  displayName: string
): Promise<AdminUserPublic> {
  const { salt, hashHex } = hashPasswordScrypt(password);
  const now = Date.now();
  const pgPool = getAuthPgPool();
  const adminClient = getAuthServiceRoleClient();
  if (pgPool) {
    const res = await pgPool.query<DbAdminUserRow>(
      `insert into public.admin_users (
         username, display_name, password_salt, password_hash, is_active, created_at, updated_at
       )
       values ($1, $2, $3, $4, true, $5, $5)
       returning id, username, display_name, password_salt, password_hash, is_active, last_login_at, created_at, updated_at`,
      [username, displayName, salt, hashHex, now]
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
        created_at: now,
        updated_at: now,
      })
      .select(
        'id, username, display_name, password_salt, password_hash, is_active, last_login_at, created_at, updated_at'
      )
      .single();
    if (error) throw error;
    cachedHasDbUsers = { value: true, checkedAt: Date.now() };
    return mapAdminUserPublic(data as DbAdminUserRow);
  }
  throw new Error('Chưa cấu hình kết nối database phía máy chủ.');
}

async function listDbAdminUsers(): Promise<AdminUserPublic[]> {
  const pgPool = getAuthPgPool();
  const adminClient = getAuthServiceRoleClient();
  if (pgPool) {
    const res = await pgPool.query<DbAdminUserRow>(
      `select id, username, display_name, password_salt, password_hash, is_active, last_login_at, created_at, updated_at
       from public.admin_users
       order by created_at asc`
    );
    return res.rows.map(mapAdminUserPublic);
  }
  if (adminClient) {
    const { data, error } = await adminClient
      .from('admin_users')
      .select(
        'id, username, display_name, password_salt, password_hash, is_active, last_login_at, created_at, updated_at'
      )
      .order('created_at', { ascending: true });
    if (error) throw error;
    return ((data || []) as DbAdminUserRow[]).map(mapAdminUserPublic);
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
      exp?: unknown;
    };
    if (
      parsed.role === 'admin' &&
      typeof parsed.sub === 'string' &&
      parsed.sub.trim().length > 0 &&
      typeof parsed.exp === 'number' &&
      parsed.exp > Date.now()
    ) {
      return {
        username: parsed.sub,
        expiresAt: parsed.exp,
        ...(typeof parsed.uid === 'string' ? { uid: parsed.uid } : {}),
        ...(parsed.src === 'env' || parsed.src === 'db' || parsed.src === 'claimed'
          ? { source: parsed.src }
          : {}),
      };
    }
  } catch {
    return null;
  }

  return null;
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
        'Phiên đăng nhập Admin đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại tài khoản Admin.',
      code: 'ADMIN_AUTH_REQUIRED',
    });
    return null;
  }
  return session;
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
  const session = verifyAdminToken(req);

  res.status(200).json({
    needsSetup,
    envConfigured,
    dbUsersConfigured: dbHasUsers,
    authenticated: Boolean(session),
    username: session?.username ?? null,
    expiresAt: session?.expiresAt ?? null,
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
  if (password.length < 6 || password.length > 128) {
    res.status(400).json({ error: 'Mật khẩu Admin phải từ 6 đến 128 ký tự.' });
    return;
  }

  // Prefer persisting the first admin account permanently inside public.admin_users if available
  if (hasAdminDbBackend()) {
    try {
      const created = await createDbAdminUser(username, password, 'Quản trị viên');
      const { token, expiresAt } = issueAdminToken(created.username, {
        uid: created.id,
        source: 'db',
      });
      res.status(201).json({
        token,
        username: created.username,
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

  const { token, expiresAt } = issueAdminToken(username, { source: 'claimed' });
  res.status(201).json({
    token,
    username,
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

  const body = parseJsonBody<{ username?: string; password?: string }>(req);
  const username = typeof body.username === 'string' ? body.username.trim() : '';
  const password = typeof body.password === 'string' ? body.password : '';

  if (!username || !password) {
    res.status(400).json({ error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu Admin.' });
    return;
  }

  // 1. Check master env account first (never locks out owner)
  const envCreds = getEnvAdminCredentials();
  if (envCreds) {
    const userOk = timingSafeStringEqual(username, envCreds.username);
    const passOk = timingSafeStringEqual(password, envCreds.password);
    if (userOk && passOk) {
      const { token, expiresAt } = issueAdminToken(envCreds.username, { source: 'env' });
      res.status(200).json({ token, username: envCreds.username, expiresAt });
      return;
    }
  }

  // 2. Check multi-admin accounts stored in Supabase (`public.admin_users`)
  if (hasAdminDbBackend()) {
    try {
      const dbUser = await findDbAdminByUsername(username);
      if (dbUser) {
        if (!dbUser.is_active) {
          res.status(403).json({ error: 'Tài khoản Admin này hiện đang bị tạm khóa.' });
          return;
        }
        const passOk = verifyPasswordScrypt(password, dbUser.password_salt, dbUser.password_hash);
        if (!passOk) {
          res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu Admin không chính xác.' });
          return;
        }
        void touchDbAdminLastLogin(dbUser.id);
        const { token, expiresAt } = issueAdminToken(dbUser.username, {
          uid: dbUser.id,
          source: 'db',
        });
        res.status(200).json({ token, username: dbUser.username, expiresAt });
        return;
      }
      if (envCreds || (await hasAnyDbAdminUsers())) {
        res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu Admin không chính xác.' });
        return;
      }
    } catch (err) {
      if (!isMissingAdminUsersTableError(err)) {
        res.status(500).json({
          error: err instanceof Error ? err.message : 'Lỗi kiểm tra tài khoản Admin.',
        });
        return;
      }
    }
  }

  if (envCreds) {
    res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu Admin không chính xác.' });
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
    res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu Admin không chính xác.' });
    return;
  }

  const { token, expiresAt } = issueAdminToken(claimed.username, { source: 'claimed' });
  res.status(200).json({ token, username: claimed.username, expiresAt });
}

type AdminUsersActionBody = {
  action?: 'list' | 'create' | 'reset_password' | 'toggle_active' | 'delete';
  id?: string;
  username?: string;
  displayName?: string;
  password?: string;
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

  const session = requireAdminAuth(req, res);
  if (!session) return;

  const envCreds = getEnvAdminCredentials();
  if (!hasAdminDbBackend()) {
    res.status(501).json({
      error:
        'Máy chủ chưa cấu hình DATABASE_URL hoặc SUPABASE_SERVICE_ROLE_KEY để quản lý nhiều tài khoản Admin.',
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

      if (!USERNAME_RE.test(username)) {
        res.status(400).json({
          error:
            'Username phải dài 3–64 ký tự và chỉ gồm chữ cái không dấu, số, dấu chấm (.), gạch dưới (_) hoặc gạch ngang (-).',
        });
        return;
      }
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Mật khẩu phải từ 6 đến 128 ký tự.' });
        return;
      }

      const existing = await findDbAdminByUsername(username);
      if (existing) {
        res.status(409).json({ error: `Tài khoản "${username}" đã tồn tại.` });
        return;
      }

      const created = await createDbAdminUser(username, password, displayName);
      res.status(201).json({ user: created });
      return;
    }

    const targetId = typeof body.id === 'string' ? body.id.trim() : '';
    if (!targetId) {
      res.status(400).json({ error: 'Thiếu id tài khoản Admin.' });
      return;
    }

    const pgPool = getAuthPgPool();
    const adminClient = getAuthServiceRoleClient();

    if (action === 'reset_password') {
      const password = typeof body.password === 'string' ? body.password : '';
      if (password.length < 6 || password.length > 128) {
        res.status(400).json({ error: 'Mật khẩu mới phải từ 6 đến 128 ký tự.' });
        return;
      }
      const { salt, hashHex } = hashPasswordScrypt(password);
      const now = Date.now();
      if (pgPool) {
        const result = await pgPool.query(
          `update public.admin_users set password_salt = $2, password_hash = $3, updated_at = $4 where id = $1::uuid`,
          [targetId, salt, hashHex, now]
        );
        if ((result.rowCount || 0) === 0) {
          res.status(404).json({ error: 'Không tìm thấy tài khoản Admin.' });
          return;
        }
      } else if (adminClient) {
        const { data, error } = await adminClient
          .from('admin_users')
          .update({ password_salt: salt, password_hash: hashHex, updated_at: now })
          .eq('id', targetId)
          .select('id');
        if (error) throw error;
        if (!data || data.length === 0) {
          res.status(404).json({ error: 'Không tìm thấy tài khoản Admin.' });
          return;
        }
      }
      res.status(200).json({ updated: true });
      return;
    }

    if (action === 'toggle_active') {
      const nextActive = Boolean(body.isActive);
      if (!nextActive && session.uid === targetId) {
        res.status(400).json({ error: 'Không thể tự khóa tài khoản đang đăng nhập.' });
        return;
      }
      if (!nextActive && !envCreds) {
        const allUsers = await listDbAdminUsers();
        const remainingActive = allUsers.filter((u) => u.isActive && u.id !== targetId);
        if (remainingActive.length === 0) {
          res.status(400).json({
            error: 'Phải giữ lại ít nhất 1 tài khoản Admin đang hoạt động.',
          });
          return;
        }
      }
      const now = Date.now();
      if (pgPool) {
        await pgPool.query(
          `update public.admin_users set is_active = $2, updated_at = $3 where id = $1::uuid`,
          [targetId, nextActive, now]
        );
      } else if (adminClient) {
        const { error } = await adminClient
          .from('admin_users')
          .update({ is_active: nextActive, updated_at: now })
          .eq('id', targetId);
        if (error) throw error;
      }
      cachedHasDbUsers = null;
      res.status(200).json({ updated: true, isActive: nextActive });
      return;
    }

    if (action === 'delete') {
      if (session.uid === targetId) {
        res.status(400).json({ error: 'Không thể tự xóa tài khoản đang đăng nhập.' });
        return;
      }
      if (!envCreds) {
        const allUsers = await listDbAdminUsers();
        const remainingActive = allUsers.filter((u) => u.isActive && u.id !== targetId);
        if (remainingActive.length === 0) {
          res.status(400).json({
            error: 'Phải giữ lại ít nhất 1 tài khoản Admin đang hoạt động.',
          });
          return;
        }
      }
      if (pgPool) {
        await pgPool.query(`delete from public.admin_users where id = $1::uuid`, [targetId]);
      } else if (adminClient) {
        const { error } = await adminClient.from('admin_users').delete().eq('id', targetId);
        if (error) throw error;
      }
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
