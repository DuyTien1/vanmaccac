export interface RuntimeErrorEvent {
  id: string;
  kind: 'error' | 'rejection';
  message: string;
  source?: string;
  ts: number;
}

export interface WebVitalsSnapshot {
  fcpMs?: number;
  lcpMs?: number;
  cls?: number;
  updatedAt: number;
}

export type BackupFrequency = 'daily' | 'weekly' | 'monthly';

export interface BackupScheduleState {
  frequency: BackupFrequency;
  lastBackupAt: number | null;
  lastRestoreTestAt: number | null;
}

const STORAGE_OPS_ERRORS_KEY = 'vanmaccac_ops_errors_v1';
const STORAGE_BACKUP_SCHEDULE_KEY = 'vanmaccac_backup_schedule_v1';
const MAX_ERRORS = 40;

let latestVitals: WebVitalsSnapshot = { updatedAt: 0 };
let monitorInstalled = false;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage errors
  }
}

export function loadOpsErrors(): RuntimeErrorEvent[] {
  const arr = readJson<unknown>(STORAGE_OPS_ERRORS_KEY, []);
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((e): e is RuntimeErrorEvent => Boolean(e && typeof e === 'object' && 'id' in e))
    .sort((a, b) => b.ts - a.ts);
}

export function clearOpsErrors(): void {
  writeJson(STORAGE_OPS_ERRORS_KEY, []);
}

function recordOpsError(event: Omit<RuntimeErrorEvent, 'id' | 'ts'>): void {
  const entry: RuntimeErrorEvent = {
    ...event,
    id: `err-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    message: event.message.slice(0, 260),
    source: event.source?.slice(0, 120),
    ts: Date.now(),
  };
  writeJson(STORAGE_OPS_ERRORS_KEY, [entry, ...loadOpsErrors()].slice(0, MAX_ERRORS));
}

export function getWebVitalsSnapshot(): WebVitalsSnapshot {
  return { ...latestVitals };
}

export function installOpsMonitoring(): void {
  if (monitorInstalled || typeof window === 'undefined') return;
  monitorInstalled = true;

  window.addEventListener('error', (ev) => {
    if (ev.filename && ev.filename.startsWith('chrome-extension://')) return;
    recordOpsError({
      kind: 'error',
      message: ev.message || 'Lỗi runtime không xác định',
      source: ev.filename ? `${ev.filename.split('/').pop() || ev.filename}:${ev.lineno || 0}` : undefined,
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
        ? reason
        : 'Promise bị từ chối không được bắt lỗi';
    recordOpsError({ kind: 'rejection', message: msg });
  });

  if (typeof PerformanceObserver !== 'undefined') {
    try {
      const fcpObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === 'first-contentful-paint') {
            latestVitals = { ...latestVitals, fcpMs: Math.round(entry.startTime), updatedAt: Date.now() };
          }
        }
      });
      fcpObs.observe({ type: 'paint', buffered: true });
    } catch {
      // ignore unsupported observer
    }

    try {
      const lcpObs = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) {
          latestVitals = { ...latestVitals, lcpMs: Math.round(last.startTime), updatedAt: Date.now() };
        }
      });
      lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
    } catch {
      // ignore unsupported observer
    }

    try {
      let clsSum = 0;
      const clsObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const ls = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
          if (!ls.hadRecentInput && typeof ls.value === 'number') {
            clsSum += ls.value;
          }
        }
        latestVitals = { ...latestVitals, cls: Math.round(clsSum * 1000) / 1000, updatedAt: Date.now() };
      });
      clsObs.observe({ type: 'layout-shift', buffered: true });
    } catch {
      // ignore unsupported observer
    }
  }
}

export function loadBackupSchedule(): BackupScheduleState {
  const saved = readJson<Partial<BackupScheduleState>>(STORAGE_BACKUP_SCHEDULE_KEY, {});
  const frequency: BackupFrequency =
    saved.frequency === 'daily' || saved.frequency === 'monthly' ? saved.frequency : 'weekly';
  return {
    frequency,
    lastBackupAt: typeof saved.lastBackupAt === 'number' ? saved.lastBackupAt : null,
    lastRestoreTestAt:
      typeof saved.lastRestoreTestAt === 'number' ? saved.lastRestoreTestAt : null,
  };
}

export function saveBackupSchedule(next: BackupScheduleState): void {
  writeJson(STORAGE_BACKUP_SCHEDULE_KEY, next);
}

export function isBackupDue(schedule: BackupScheduleState): boolean {
  if (!schedule.lastBackupAt) return true;
  const elapsedMs = Date.now() - schedule.lastBackupAt;
  const days = schedule.frequency === 'daily' ? 1 : schedule.frequency === 'monthly' ? 30 : 7;
  return elapsedMs > days * 86_400_000;
}
