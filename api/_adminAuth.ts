import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { IncomingMessage } from 'node:http';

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

export interface VerifiedAdminSession {
  username: string;
  expiresAt: number;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 24;
const EPHEMERAL_SESSION_SECRET = crypto.randomBytes(32).toString('hex');
const ADMIN_STORE_PATH = path.join(os.tmpdir(), 'vanmaccac-admin-cred.json');

let claimedCredentialCache: ClaimedAdminRecord | null = null;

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
    // Shared deterministically across all Vercel serverless functions and restarts
    return crypto
      .createHmac('sha256', 'vanmaccac-admin-session-v1')
      .update(`${envCreds.username}\0${envCreds.password}\0${process.env.VERCEL_PROJECT_ID || ''}`)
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

function issueAdminToken(username: string): { token: string; expiresAt: number } {
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const payload = {
    sub: username,
    role: 'admin' as const,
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

export function isAdminConfigured(): boolean {
  return Boolean(getEnvAdminCredentials() || getClaimedCredential());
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
      error: 'Phiên đăng nhập Admin đã hết hạn hoặc không hợp lệ. Vui lòng đăng nhập lại tài khoản Admin.',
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
  const claimed = !envConfigured && Boolean(getClaimedCredential());
  const needsSetup = !envConfigured && !claimed;
  const session = verifyAdminToken(req);

  res.status(200).json({
    needsSetup,
    envConfigured,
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

  if (getEnvAdminCredentials() || getClaimedCredential()) {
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

  const { salt, hashHex } = hashPasswordScrypt(password);
  const claimedSecret = crypto.randomBytes(32).toString('hex');
  saveClaimedCredential({
    username,
    salt,
    hashHex,
    sessionSecret: claimedSecret,
    createdAt: Date.now(),
  });

  const { token, expiresAt } = issueAdminToken(username);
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

  const envCreds = getEnvAdminCredentials();
  if (envCreds) {
    const userOk = timingSafeStringEqual(username, envCreds.username);
    const passOk = timingSafeStringEqual(password, envCreds.password);
    if (!userOk || !passOk) {
      res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu Admin không chính xác.' });
      return;
    }
    const { token, expiresAt } = issueAdminToken(envCreds.username);
    res.status(200).json({ token, username: envCreds.username, expiresAt });
    return;
  }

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

  const { token, expiresAt } = issueAdminToken(claimed.username);
  res.status(200).json({ token, username: claimed.username, expiresAt });
}
