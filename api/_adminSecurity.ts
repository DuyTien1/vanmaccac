import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { Pool } from 'pg';

export interface SecurityRequestLike {
  method?: string;
  body?: unknown;
  headers?: IncomingMessage['headers'];
  ip?: string;
  socket?: { remoteAddress?: string };
}

export interface AdminAuditEntry {
  id: string;
  actor: string;
  action: string;
  target: string;
  detail: string;
  ip: string;
  createdAt: number;
}

export interface AdminSessionRecord {
  sid: string;
  username: string;
  userAgent: string;
  ip: string;
  createdAt: number;
  lastSeenAt: number;
  revokedAt: number | null;
}

export interface TotpRecord {
  username: string;
  enabled: boolean;
  secretEnc: string;
  updatedAt: number;
}

const LOCKOUT_MAX_FAILS = 5;
const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;
const MAX_MEM_AUDIT_LOGS = 250;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

let securityPool: Pool | null = null;
let securityPoolUrl = '';
let tablesEnsured = false;

const memLockouts = new Map<string, { fails: number; firstFailAt: number; lockedUntil: number }>();
const memAuditLogs: AdminAuditEntry[] = [];
const memSessions = new Map<string, AdminSessionRecord>();
const memTotp = new Map<string, TotpRecord>();

function getPgPool(): Pool | null {
  const connStr = process.env.DATABASE_URL?.trim() || '';
  if (!connStr) return null;
  if (securityPool && securityPoolUrl === connStr) return securityPool;
  if (securityPool) void securityPool.end().catch(() => {});
  securityPoolUrl = connStr;
  const lower = connStr.toLowerCase();
  const useSsl =
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('sslmode=disable')
      ? false
      : { rejectUnauthorized: false };
  securityPool = new Pool({
    connectionString: connStr,
    ssl: useSsl,
    max: 2,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
  return securityPool;
}

async function ensureTables(): Promise<Pool | null> {
  const pool = getPgPool();
  if (!pool) return null;
  if (tablesEnsured) return pool;
  try {
    await pool.query(`
      create table if not exists public.admin_audit_logs (
        id text primary key,
        actor text not null,
        action text not null,
        target text not null default '',
        detail text not null default '',
        ip text not null default '',
        created_at bigint not null
      );
      create index if not exists idx_admin_audit_logs_created_at
        on public.admin_audit_logs (created_at desc);

      create table if not exists public.admin_sessions (
        sid text primary key,
        username text not null,
        user_agent text not null default '',
        ip text not null default '',
        created_at bigint not null,
        last_seen_at bigint not null,
        revoked_at bigint
      );
      create index if not exists idx_admin_sessions_username
        on public.admin_sessions (lower(username));

      create table if not exists public.admin_login_attempts (
        attempt_key text primary key,
        fails integer not null default 0,
        first_fail_at bigint not null,
        locked_until bigint not null default 0
      );

      create table if not exists public.admin_user_2fa (
        username text primary key,
        enabled boolean not null default false,
        secret_enc text not null,
        updated_at bigint not null
      );
    `);
    tablesEnsured = true;
  } catch {
    // Gracefully fall back to in-memory store if DDL permissions are unavailable
    return null;
  }
  return pool;
}

export function extractRequestIp(req: SecurityRequestLike): string {
  const fwd = req.headers?.['x-forwarded-for'];
  const fwdStr = Array.isArray(fwd) ? fwd[0] : fwd;
  if (typeof fwdStr === 'string' && fwdStr.trim()) {
    return fwdStr.split(',')[0].trim().slice(0, 64);
  }
  if (typeof req.ip === 'string' && req.ip.trim()) return req.ip.trim().slice(0, 64);
  if (typeof req.socket?.remoteAddress === 'string' && req.socket.remoteAddress.trim()) {
    return req.socket.remoteAddress.trim().slice(0, 64);
  }
  return 'unknown';
}

export function extractUserAgent(req: SecurityRequestLike): string {
  const ua = req.headers?.['user-agent'];
  const str = Array.isArray(ua) ? ua[0] : ua;
  return typeof str === 'string' ? str.trim().slice(0, 180) : '';
}

function getTotpEncryptionKey(): Buffer {
  const seed =
    process.env.ADMIN_SESSION_SECRET?.trim() ||
    process.env.API_KEY_ENCRYPTION_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.ADMIN_PASSWORD?.trim() ||
    'vanmaccac-ephemeral-totp-key-v1';
  return crypto.createHash('sha256').update(`vmc-totp-aes-v1\0${seed}`).digest();
}

function encryptSecret(plaintext: string): string {
  const key = getTotpEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${enc.toString('base64url')}`;
}

function decryptSecret(encoded: string): string | null {
  try {
    const parts = encoded.split('.');
    if (parts.length !== 3) return null;
    const key = getTotpEncryptionKey();
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const enc = Buffer.from(parts[2], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/* ==================== RFC 6238 TOTP (zero external deps) ==================== */

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpAuthUri(username: string, secret: string, issuer = 'Van Mac Cac'): string {
  const label = encodeURIComponent(`${issuer}:${username}`);
  const params = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30',
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

function hotp(secretBase32: string, counter: number): string {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  let c = Math.floor(counter);
  for (let i = 7; i >= 0; i--) {
    buf[i] = c & 0xff;
    c = Math.floor(c / 256);
  }
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(secretBase32: string, code: string, nowMs = Date.now()): boolean {
  const clean = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(clean)) return false;
  const step = Math.floor(nowMs / 30_000);
  const codeBuf = Buffer.from(clean, 'utf8');
  for (let delta = -1; delta <= 1; delta++) {
    const candidate = Buffer.from(hotp(secretBase32, step + delta), 'utf8');
    if (candidate.length === codeBuf.length && crypto.timingSafeEqual(candidate, codeBuf)) {
      return true;
    }
  }
  return false;
}

export async function getUserTotpStatus(username: string): Promise<{ enabled: boolean; configured: boolean }> {
  const key = username.trim().toLowerCase();
  const pool = await ensureTables();
  if (pool) {
    try {
      const r = await pool.query<{ enabled: boolean }>(
        `select enabled from public.admin_user_2fa where username = $1 limit 1`,
        [key]
      );
      if (r.rows.length > 0) {
        return { enabled: Boolean(r.rows[0].enabled), configured: true };
      }
      return { enabled: false, configured: false };
    } catch {
      // fall through
    }
  }
  const rec = memTotp.get(key);
  return { enabled: Boolean(rec?.enabled), configured: Boolean(rec) };
}

export async function getUserTotpSecretIfEnabled(username: string): Promise<string | null> {
  const key = username.trim().toLowerCase();
  const pool = await ensureTables();
  if (pool) {
    try {
      const r = await pool.query<{ enabled: boolean; secret_enc: string }>(
        `select enabled, secret_enc from public.admin_user_2fa where username = $1 limit 1`,
        [key]
      );
      if (r.rows[0]?.enabled && r.rows[0].secret_enc) {
        return decryptSecret(r.rows[0].secret_enc);
      }
      return null;
    } catch {
      // fall through
    }
  }
  const rec = memTotp.get(key);
  if (rec?.enabled) return decryptSecret(rec.secretEnc);
  return null;
}

export async function getUserTotpPendingSecret(username: string): Promise<string | null> {
  const key = username.trim().toLowerCase();
  const pool = await ensureTables();
  if (pool) {
    try {
      const r = await pool.query<{ secret_enc: string }>(
        `select secret_enc from public.admin_user_2fa where username = $1 limit 1`,
        [key]
      );
      return r.rows[0]?.secret_enc ? decryptSecret(r.rows[0].secret_enc) : null;
    } catch {
      // fall through
    }
  }
  const rec = memTotp.get(key);
  return rec ? decryptSecret(rec.secretEnc) : null;
}

export async function saveUserTotpRecord(
  username: string,
  secretPlain: string,
  enabled: boolean
): Promise<void> {
  const key = username.trim().toLowerCase();
  const secretEnc = encryptSecret(secretPlain);
  const now = Date.now();
  memTotp.set(key, { username: key, enabled, secretEnc, updatedAt: now });
  const pool = await ensureTables();
  if (pool) {
    try {
      await pool.query(
        `insert into public.admin_user_2fa (username, enabled, secret_enc, updated_at)
         values ($1, $2, $3, $4)
         on conflict (username) do update set
           enabled = excluded.enabled,
           secret_enc = excluded.secret_enc,
           updated_at = excluded.updated_at`,
        [key, enabled, secretEnc, now]
      );
    } catch {
      // keep in-memory record
    }
  }
}

export async function disableUserTotp(username: string): Promise<void> {
  const key = username.trim().toLowerCase();
  memTotp.delete(key);
  const pool = await ensureTables();
  if (pool) {
    try {
      await pool.query(`delete from public.admin_user_2fa where username = $1`, [key]);
    } catch {
      // ignore
    }
  }
}

/* ==================== Persistent Login Lockout ==================== */

function makeAttemptKey(username: string, ip: string): string {
  return `${username.trim().toLowerCase()}::${ip.trim()}`;
}

export async function checkLoginLockout(
  username: string,
  ip: string
): Promise<{ locked: boolean; retryAfterSec: number }> {
  const now = Date.now();
  const key = makeAttemptKey(username, ip);
  const pool = await ensureTables();
  if (pool) {
    try {
      const r = await pool.query<{ locked_until: string }>(
        `select locked_until from public.admin_login_attempts where attempt_key = $1 limit 1`,
        [key]
      );
      const lockedUntil = Number(r.rows[0]?.locked_until || 0);
      if (lockedUntil > now) {
        return { locked: true, retryAfterSec: Math.ceil((lockedUntil - now) / 1000) };
      }
      return { locked: false, retryAfterSec: 0 };
    } catch {
      // fall back to mem
    }
  }
  const entry = memLockouts.get(key);
  if (entry && entry.lockedUntil > now) {
    return { locked: true, retryAfterSec: Math.ceil((entry.lockedUntil - now) / 1000) };
  }
  return { locked: false, retryAfterSec: 0 };
}

export async function recordLoginFailure(
  username: string,
  ip: string
): Promise<{ locked: boolean; fails: number; retryAfterSec: number }> {
  const now = Date.now();
  const key = makeAttemptKey(username, ip);
  const prev = memLockouts.get(key);
  const freshWindow = !prev || now - prev.firstFailAt > LOCKOUT_WINDOW_MS;
  const fails = freshWindow ? 1 : prev.fails + 1;
  const firstFailAt = freshWindow ? now : prev.firstFailAt;
  const lockedUntil = fails >= LOCKOUT_MAX_FAILS ? now + LOCKOUT_DURATION_MS : 0;
  memLockouts.set(key, { fails, firstFailAt, lockedUntil });

  const pool = await ensureTables();
  if (pool) {
    try {
      const r = await pool.query<{ fails: number; locked_until: string }>(
        `insert into public.admin_login_attempts (attempt_key, fails, first_fail_at, locked_until)
         values ($1, 1, $2, 0)
         on conflict (attempt_key) do update set
           fails = case when ($2 - public.admin_login_attempts.first_fail_at) > $3 then 1 else public.admin_login_attempts.fails + 1 end,
           first_fail_at = case when ($2 - public.admin_login_attempts.first_fail_at) > $3 then $2 else public.admin_login_attempts.first_fail_at end,
           locked_until = case
             when (case when ($2 - public.admin_login_attempts.first_fail_at) > $3 then 1 else public.admin_login_attempts.fails + 1 end) >= $4
               then $2 + $5
             else 0
           end
         returning fails, locked_until`,
        [key, now, LOCKOUT_WINDOW_MS, LOCKOUT_MAX_FAILS, LOCKOUT_DURATION_MS]
      );
      const rowFails = Number(r.rows[0]?.fails || fails);
      const rowLocked = Number(r.rows[0]?.locked_until || lockedUntil);
      return {
        locked: rowLocked > now,
        fails: rowFails,
        retryAfterSec: rowLocked > now ? Math.ceil((rowLocked - now) / 1000) : 0,
      };
    } catch {
      // fall through
    }
  }
  return {
    locked: lockedUntil > now,
    fails,
    retryAfterSec: lockedUntil > now ? Math.ceil((lockedUntil - now) / 1000) : 0,
  };
}

export async function clearLoginFailures(username: string, ip: string): Promise<void> {
  const key = makeAttemptKey(username, ip);
  memLockouts.delete(key);
  const pool = await ensureTables();
  if (pool) {
    try {
      await pool.query(`delete from public.admin_login_attempts where attempt_key = $1`, [key]);
    } catch {
      // ignore
    }
  }
}

/* ==================== Audit Log ==================== */

export async function recordAdminAuditLog(entry: {
  actor: string;
  action: string;
  target?: string;
  detail?: string;
  ip?: string;
}): Promise<void> {
  const row: AdminAuditEntry = {
    id: `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    actor: (entry.actor || 'system').slice(0, 80),
    action: entry.action.slice(0, 64),
    target: (entry.target || '').slice(0, 120),
    detail: (entry.detail || '').slice(0, 300),
    ip: (entry.ip || '').slice(0, 64),
    createdAt: Date.now(),
  };
  memAuditLogs.unshift(row);
  if (memAuditLogs.length > MAX_MEM_AUDIT_LOGS) {
    memAuditLogs.length = MAX_MEM_AUDIT_LOGS;
  }
  const pool = await ensureTables();
  if (pool) {
    try {
      await pool.query(
        `insert into public.admin_audit_logs (id, actor, action, target, detail, ip, created_at)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [row.id, row.actor, row.action, row.target, row.detail, row.ip, row.createdAt]
      );
    } catch {
      // keep in-memory entry
    }
  }
}

export async function listAdminAuditLogs(limit = 60): Promise<AdminAuditEntry[]> {
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const pool = await ensureTables();
  if (pool) {
    try {
      const r = await pool.query<{
        id: string;
        actor: string;
        action: string;
        target: string;
        detail: string;
        ip: string;
        created_at: string;
      }>(
        `select id, actor, action, target, detail, ip, created_at
         from public.admin_audit_logs
         order by created_at desc
         limit $1`,
        [safeLimit]
      );
      return r.rows.map((row) => ({
        id: row.id,
        actor: row.actor,
        action: row.action,
        target: row.target,
        detail: row.detail,
        ip: row.ip,
        createdAt: Number(row.created_at) || 0,
      }));
    } catch {
      // fall back to mem
    }
  }
  return memAuditLogs.slice(0, safeLimit);
}

/* ==================== Active Sessions & Remote Revoke ==================== */

export async function registerAdminSession(params: {
  sid: string;
  username: string;
  userAgent: string;
  ip: string;
}): Promise<void> {
  const now = Date.now();
  const row: AdminSessionRecord = {
    sid: params.sid,
    username: params.username,
    userAgent: params.userAgent.slice(0, 180),
    ip: params.ip.slice(0, 64),
    createdAt: now,
    lastSeenAt: now,
    revokedAt: null,
  };
  memSessions.set(params.sid, row);
  const pool = await ensureTables();
  if (pool) {
    try {
      await pool.query(
        `insert into public.admin_sessions (sid, username, user_agent, ip, created_at, last_seen_at, revoked_at)
         values ($1, $2, $3, $4, $5, $6, null)
         on conflict (sid) do update set last_seen_at = excluded.last_seen_at`,
        [row.sid, row.username, row.userAgent, row.ip, row.createdAt, row.lastSeenAt]
      );
    } catch {
      // keep in memory
    }
  }
}

export async function isAdminSessionRevoked(sid?: string): Promise<boolean> {
  if (!sid) return false;
  const mem = memSessions.get(sid);
  if (mem?.revokedAt) return true;
  const pool = await ensureTables();
  if (pool) {
    try {
      const r = await pool.query<{ revoked_at: string | null }>(
        `select revoked_at from public.admin_sessions where sid = $1 limit 1`,
        [sid]
      );
      if (r.rows[0]?.revoked_at) {
        if (mem) mem.revokedAt = Number(r.rows[0].revoked_at);
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

export async function listAdminSessions(username?: string): Promise<AdminSessionRecord[]> {
  const pool = await ensureTables();
  if (pool) {
    try {
      const r = username
        ? await pool.query<{
            sid: string;
            username: string;
            user_agent: string;
            ip: string;
            created_at: string;
            last_seen_at: string;
            revoked_at: string | null;
          }>(
            `select sid, username, user_agent, ip, created_at, last_seen_at, revoked_at
             from public.admin_sessions
             where lower(username) = $1
             order by created_at desc
             limit 50`,
            [username.trim().toLowerCase()]
          )
        : await pool.query<{
            sid: string;
            username: string;
            user_agent: string;
            ip: string;
            created_at: string;
            last_seen_at: string;
            revoked_at: string | null;
          }>(
            `select sid, username, user_agent, ip, created_at, last_seen_at, revoked_at
             from public.admin_sessions
             order by created_at desc
             limit 80`
          );
      return r.rows.map((row) => ({
        sid: row.sid,
        username: row.username,
        userAgent: row.user_agent,
        ip: row.ip,
        createdAt: Number(row.created_at) || 0,
        lastSeenAt: Number(row.last_seen_at) || 0,
        revokedAt: row.revoked_at ? Number(row.revoked_at) : null,
      }));
    } catch {
      // fall back to mem
    }
  }
  return Array.from(memSessions.values())
    .filter((s) => !username || s.username.toLowerCase() === username.trim().toLowerCase())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, 50);
}

export async function revokeAdminSession(sid: string): Promise<boolean> {
  const now = Date.now();
  const mem = memSessions.get(sid);
  if (mem) mem.revokedAt = now;
  const pool = await ensureTables();
  if (pool) {
    try {
      const r = await pool.query(
        `update public.admin_sessions set revoked_at = $2 where sid = $1 and revoked_at is null`,
        [sid, now]
      );
      return (r.rowCount ?? 0) > 0 || Boolean(mem);
    } catch {
      return Boolean(mem);
    }
  }
  return Boolean(mem);
}
