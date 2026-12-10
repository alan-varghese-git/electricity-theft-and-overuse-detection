/**
 * Authoritative Google Time Service
 *
 * Synchronizes the application clock with Google's servers (backed by Google Public NTP)
 * and anchors elapsed time to the browser's monotonic `performance.now()` clock so local
 * device/system clock drift or manual clock changes never affect simulation or telemetry time.
 */

interface GoogleTimeAnchor {
  googleEpochMs: number;
  monotonicMs: number;
  source: 'googleapis' | 'dns.google';
}

export interface GoogleTimeSyncResult {
  synced: boolean;
  googleEpochMs: number;
  source: 'googleapis' | 'dns.google' | 'fallback';
  rttMs: number;
}

type SyncListener = (result: GoogleTimeSyncResult) => void;

let anchor: GoogleTimeAnchor | null = null;
let inFlightSync: Promise<GoogleTimeSyncResult> | null = null;
let initialized = false;
const listeners = new Set<SyncListener>();

const RESYNC_INTERVAL_MS = 5 * 60 * 1000; // Re-sync with Google every 5 minutes
const FETCH_TIMEOUT_MS = 6000;

function notifyListeners(result: GoogleTimeSyncResult) {
  listeners.forEach((fn) => {
    try {
      fn(result);
    } catch {
      // ignore listener errors
    }
  });
}

async function fetchGoogleHeaderTime(
  url: string,
  headerNames: string[],
  source: 'googleapis' | 'dns.google'
): Promise<{ googleEpochMs: number; monotonicMs: number; rttMs: number; source: 'googleapis' | 'dns.google' }> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const t0 = performance.now();
    const res = await fetch(url, {
      method: 'GET',
      mode: 'cors',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
    const t1 = performance.now();

    let rawHeader: string | null = null;
    for (const name of headerNames) {
      const value = res.headers.get(name);
      if (value) {
        rawHeader = value;
        break;
      }
    }

    if (!rawHeader) {
      throw new Error(`Missing timestamp header from ${source}`);
    }

    const parsedMs = Date.parse(rawHeader);
    if (!Number.isFinite(parsedMs)) {
      throw new Error(`Invalid timestamp header "${rawHeader}" from ${source}`);
    }

    const rttMs = Math.max(0, t1 - t0);
    // HTTP Date headers have 1-second resolution; center quantization (+500ms) and compensate half RTT.
    const googleEpochMs = Math.round(parsedMs + rttMs / 2 + 500);

    return {
      googleEpochMs,
      monotonicMs: t1,
      rttMs: Math.round(rttMs),
      source,
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

/**
 * Fetches fresh authoritative UTC time from Google's servers and updates the monotonic anchor.
 */
export async function syncGoogleTime(): Promise<GoogleTimeSyncResult> {
  if (inFlightSync) return inFlightSync;

  inFlightSync = (async () => {
    const bust = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

    const attempts: Array<() => Promise<{ googleEpochMs: number; monotonicMs: number; rttMs: number; source: 'googleapis' | 'dns.google' }>> = [
      // Primary: Google APIs OAuth certs endpoint (mirrors any Origin + exposes Date header via CORS)
      () =>
        fetchGoogleHeaderTime(
          `https://www.googleapis.com/oauth2/v3/certs?_ts=${bust}`,
          ['date'],
          'googleapis'
        ),
      // Secondary: Google Public DNS over HTTPS (CORS * + CORS-safelisted Expires header matching Google UTC)
      () =>
        fetchGoogleHeaderTime(
          `https://dns.google/resolve?name=time.google.com&type=A&ct=application/dns-json&_ts=${bust}`,
          ['date', 'expires'],
          'dns.google'
        ),
    ];

    for (const attempt of attempts) {
      try {
        const synced = await attempt();
        anchor = {
          googleEpochMs: synced.googleEpochMs,
          monotonicMs: synced.monotonicMs,
          source: synced.source,
        };
        const result: GoogleTimeSyncResult = {
          synced: true,
          googleEpochMs: synced.googleEpochMs,
          source: synced.source,
          rttMs: synced.rttMs,
        };
        notifyListeners(result);
        return result;
      } catch {
        // Try next Google endpoint
      }
    }

    const fallbackResult: GoogleTimeSyncResult = {
      synced: anchor !== null,
      googleEpochMs: getGoogleNowMs(),
      source: anchor ? anchor.source : 'fallback',
      rttMs: 0,
    };
    return fallbackResult;
  })().finally(() => {
    inFlightSync = null;
  });

  return inFlightSync;
}

/**
 * Starts automatic Google Time synchronization (initial boot, periodic refresh, tab resume, and reconnect).
 */
export function ensureGoogleTimeSync(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  void syncGoogleTime();

  window.setInterval(() => {
    if (navigator.onLine) {
      void syncGoogleTime();
    }
  }, RESYNC_INTERVAL_MS);

  window.addEventListener('online', () => {
    void syncGoogleTime();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && navigator.onLine) {
      void syncGoogleTime();
    }
  });
}

/**
 * Returns the current Google-synced epoch timestamp in milliseconds.
 * Anchored to `performance.now()` so local system clock changes do not skew it.
 */
export function getGoogleNowMs(): number {
  if (typeof window !== 'undefined' && !initialized) {
    ensureGoogleTimeSync();
  }
  if (anchor) {
    return Math.round(anchor.googleEpochMs + (performance.now() - anchor.monotonicMs));
  }
  return Date.now();
}

/**
 * Returns a Date instance representing the current authoritative Google Time.
 */
export function getGoogleNow(): Date {
  return new Date(getGoogleNowMs());
}

/**
 * Indicates whether the clock has successfully synchronized with Google's servers.
 */
export function isGoogleTimeSynced(): boolean {
  return anchor !== null;
}

/**
 * Subscribes to Google Time sync completions so UI clocks snap immediately when sync resolves.
 */
export function subscribeGoogleTimeSync(listener: SyncListener): () => void {
  if (typeof window !== 'undefined' && !initialized) {
    ensureGoogleTimeSync();
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
