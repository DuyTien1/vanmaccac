import React from 'react';

const RELOAD_GUARD_KEY = 'vmc_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 20_000;

export function isChunkLoadError(error: unknown): boolean {
  const message =
    typeof error === 'string'
      ? error
      : error instanceof Error
      ? `${error.name} ${error.message}`
      : String(error ?? '');
  return (
    /Failed to fetch dynamically imported module/i.test(message) ||
    /Importing a module script failed/i.test(message) ||
    /error loading dynamically imported module/i.test(message) ||
    /Loading chunk [\w-]+ failed/i.test(message) ||
    /ChunkLoadError/i.test(message)
  );
}

async function refreshServiceWorkerAndCaches(): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(
        regs.map(async (reg) => {
          try {
            await reg.update();
            reg.waiting?.postMessage({ type: 'SKIP_WAITING' });
          } catch {
            // ignore SW update failures
          }
        })
      );
    }
  } catch {
    // ignore SW restrictions
  }
}

export function reloadForNewAppVersion(options?: { force?: boolean }): boolean {
  if (typeof window === 'undefined') return false;
  const force = Boolean(options?.force);

  if (!force) {
    try {
      const lastRaw = window.sessionStorage.getItem(RELOAD_GUARD_KEY);
      const lastAt = lastRaw ? Number(lastRaw) : 0;
      if (Number.isFinite(lastAt) && Date.now() - lastAt < RELOAD_COOLDOWN_MS) {
        return false;
      }
      window.sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
    } catch {
      return false;
    }
  } else {
    try {
      window.sessionStorage.removeItem(RELOAD_GUARD_KEY);
    } catch {
      // ignore storage restrictions
    }
  }

  void refreshServiceWorkerAndCaches().finally(() => {
    window.location.reload();
  });
  return true;
}

export function lazyWithRetry<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      const mod = await importer();
      return mod;
    } catch (err) {
      if (isChunkLoadError(err) && reloadForNewAppVersion()) {
        // Hold Suspense fallback briefly while the browser reloads to fetch the fresh HTML + chunks
        return await new Promise<{ default: T }>(() => {});
      }
      throw err;
    }
  });
}
