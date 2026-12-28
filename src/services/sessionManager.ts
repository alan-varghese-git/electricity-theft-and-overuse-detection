import { AuthSession } from '../types';

/**
 * Single constant controlling the inactivity auto-logout duration.
 * Change this value to adjust how long an idle session remains active (default: 5 minutes).
 */
export const SESSION_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * Duration before auto-logout when the countdown warning is shown (30 seconds).
 */
export const SESSION_WARNING_BEFORE_MS = 30 * 1000;

export type AdminTab = 'grid' | 'topology' | 'incidents';
export type LogoutReason = 'manual' | 'expired';

export type AppRoute =
  | { view: 'login' }
  | { view: 'customer' }
  | { view: 'admin'; tab: AdminTab };

const STORAGE_KEYS = {
  LAST_ACTIVITY: 'enerstryx-last-activity-v1',
  ACTIVE_ROUTE: 'enerstryx-active-route-v1',
  LOGOUT_EVENT: 'enerstryx-logout-event-v1',
  LOGIN_EVENT: 'enerstryx-login-event-v1',
  EXPIRED_NOTICE: 'enerstryx-session-expired-notice-v1',
} as const;

// Clean up any legacy role/session cache from earlier versions so auth claims are never read from localStorage.
const LEGACY_SESSION_KEY = 'enerstryx-auth-session-v1';

const BROADCAST_CHANNEL_NAME = 'enerstryx-session-sync-v1';

export type CrossTabSessionMessage =
  | { type: 'ACTIVITY'; timestamp: number }
  | { type: 'LOGOUT'; reason: LogoutReason; timestamp: number }
  | { type: 'LOGIN'; timestamp: number };

let broadcastChannel: BroadcastChannel | null = null;
let authSignInInProgress = false;

export function setAuthSignInInProgress(inProgress: boolean): void {
  authSignInInProgress = inProgress;
}

export function isAuthSignInInProgress(): boolean {
  return authSignInInProgress;
}

export function purgeLegacyStoredSession(): void {
  try {
    localStorage.removeItem(LEGACY_SESSION_KEY);
  } catch {
    // ignore storage errors
  }
}

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null;
  }
  if (!broadcastChannel) {
    try {
      broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return broadcastChannel;
}

function postCrossTabMessage(message: CrossTabSessionMessage): void {
  const ch = getBroadcastChannel();
  if (!ch) return;
  try {
    ch.postMessage(message);
  } catch {
    // ignore channel posting errors
  }
}

export function getLastActivityTimestamp(): number | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.LAST_ACTIVITY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function isSessionExpired(nowMs: number = Date.now()): boolean {
  const lastActivity = getLastActivityTimestamp();
  if (lastActivity === null) return false;
  return nowMs - lastActivity >= SESSION_TIMEOUT_MS;
}

export function hasRecordedActivity(): boolean {
  return getLastActivityTimestamp() !== null;
}

export function getRemainingSessionMs(nowMs: number = Date.now()): number {
  const lastActivity = getLastActivityTimestamp();
  if (lastActivity === null) return SESSION_TIMEOUT_MS;
  return Math.max(0, SESSION_TIMEOUT_MS - (nowMs - lastActivity));
}

export function recordSessionActivity(broadcast = true): number {
  const now = Date.now();
  try {
    localStorage.setItem(STORAGE_KEYS.LAST_ACTIVITY, String(now));
  } catch {
    // ignore storage errors
  }
  if (broadcast) {
    postCrossTabMessage({ type: 'ACTIVITY', timestamp: now });
  }
  return now;
}

/**
 * Marks a newly verified Firebase Auth session as active for inactivity tracking.
 * Never persists role, claims, or user profile data in localStorage.
 */
export function markSessionStarted(broadcast = true): void {
  const now = Date.now();
  purgeLegacyStoredSession();
  try {
    localStorage.setItem(STORAGE_KEYS.LAST_ACTIVITY, String(now));
    localStorage.removeItem(STORAGE_KEYS.EXPIRED_NOTICE);
    if (broadcast) {
      localStorage.setItem(STORAGE_KEYS.LOGIN_EVENT, String(now));
    }
  } catch {
    // ignore storage errors
  }
  if (broadcast) {
    postCrossTabMessage({ type: 'LOGIN', timestamp: now });
  }
}

export function clearPersistedSession(reason: LogoutReason, broadcast = true): void {
  const now = Date.now();
  purgeLegacyStoredSession();
  try {
    localStorage.removeItem(STORAGE_KEYS.LAST_ACTIVITY);
    localStorage.removeItem(STORAGE_KEYS.ACTIVE_ROUTE);
    if (reason === 'expired') {
      localStorage.setItem(STORAGE_KEYS.EXPIRED_NOTICE, '1');
    } else {
      localStorage.removeItem(STORAGE_KEYS.EXPIRED_NOTICE);
    }
    if (broadcast) {
      localStorage.setItem(
        STORAGE_KEYS.LOGOUT_EVENT,
        JSON.stringify({ reason, timestamp: now })
      );
    }
  } catch {
    // ignore storage errors
  }
  if (broadcast) {
    postCrossTabMessage({ type: 'LOGOUT', reason, timestamp: now });
  }
}

export function consumeExpiredNoticeFlag(): boolean {
  try {
    const hasFlag = localStorage.getItem(STORAGE_KEYS.EXPIRED_NOTICE) === '1';
    if (hasFlag) {
      localStorage.removeItem(STORAGE_KEYS.EXPIRED_NOTICE);
    }
    return hasFlag;
  } catch {
    return false;
  }
}

export function clearExpiredNoticeFlag(): void {
  try {
    localStorage.removeItem(STORAGE_KEYS.EXPIRED_NOTICE);
  } catch {
    // ignore
  }
}

// --- Role-Protected Hash Routing Helpers ---

export function parseHashRoute(hash: string): AppRoute {
  const clean = hash.replace(/^#\/?/, '').trim().toLowerCase();
  if (clean === 'customer' || clean.startsWith('customer/')) {
    return { view: 'customer' };
  }
  if (clean === 'admin' || clean === 'admin/grid') {
    return { view: 'admin', tab: 'grid' };
  }
  if (clean === 'admin/topology') {
    return { view: 'admin', tab: 'topology' };
  }
  if (clean === 'admin/incidents') {
    return { view: 'admin', tab: 'incidents' };
  }
  return { view: 'login' };
}

export function formatHashRoute(route: AppRoute): string {
  if (route.view === 'customer') return '#/customer';
  if (route.view === 'admin') return `#/admin/${route.tab}`;
  return '#/login';
}

export function saveLastRouteForSession(route: AppRoute): void {
  if (route.view === 'login') return;
  try {
    localStorage.setItem(STORAGE_KEYS.ACTIVE_ROUTE, formatHashRoute(route));
  } catch {
    // ignore
  }
}

export function loadLastSavedRoute(): AppRoute | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_ROUTE);
    if (!raw) return null;
    const parsed = parseHashRoute(raw);
    return parsed.view === 'login' ? null : parsed;
  } catch {
    return null;
  }
}

/**
 * Resolves the permitted route for the given verified Firebase Auth session.
 * - Logged-out users are always forced to #/login.
 * - Consumers are strictly restricted to #/customer (never #/admin/*).
 * - Admins are strictly restricted to #/admin/{grid|topology|incidents}.
 */
export function resolveAuthorizedRoute(
  session: AuthSession | null,
  requestedHash: string,
  fallbackAdminTab: AdminTab = 'grid'
): AppRoute {
  if (!session) {
    return { view: 'login' };
  }

  const parsed = parseHashRoute(requestedHash);

  if (session.role === 'user') {
    return { view: 'customer' };
  }

  // Admin role (already verified via Firebase custom claim admin === true)
  if (parsed.view === 'admin') {
    return parsed;
  }

  const saved = loadLastSavedRoute();
  if (saved && saved.view === 'admin') {
    return saved;
  }

  return { view: 'admin', tab: fallbackAdminTab };
}

export function replaceBrowserRoute(route: AppRoute): void {
  if (typeof window === 'undefined') return;
  const targetHash = formatHashRoute(route);
  if (window.location.hash !== targetHash) {
    try {
      window.history.replaceState({ route: targetHash }, '', targetHash);
    } catch {
      window.location.hash = targetHash;
    }
  }
}

export function pushBrowserRoute(route: AppRoute): void {
  if (typeof window === 'undefined') return;
  const targetHash = formatHashRoute(route);
  if (window.location.hash !== targetHash) {
    try {
      window.history.pushState({ route: targetHash }, '', targetHash);
    } catch {
      window.location.hash = targetHash;
    }
  }
}

/**
 * Subscribes to cross-tab activity, login, and logout events via both BroadcastChannel and storage events.
 * Login sync only notifies other tabs to re-check Firebase Auth claims; it never trusts stored role data.
 */
export function subscribeCrossTabSessionEvents(handlers: {
  onActivity: (timestamp: number) => void;
  onLogout: (reason: LogoutReason) => void;
  onLogin: () => void;
}): () => void {
  const handleChannelMessage = (event: MessageEvent<CrossTabSessionMessage>) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'ACTIVITY') {
      handlers.onActivity(data.timestamp);
    } else if (data.type === 'LOGOUT') {
      handlers.onLogout(data.reason);
    } else if (data.type === 'LOGIN') {
      handlers.onLogin();
    }
  };

  const handleStorageEvent = (event: StorageEvent) => {
    if (event.storageArea !== localStorage) return;

    if (event.key === STORAGE_KEYS.LAST_ACTIVITY && event.newValue) {
      const ts = Number(event.newValue);
      if (Number.isFinite(ts) && ts > 0) {
        handlers.onActivity(ts);
      }
      return;
    }

    if (event.key === STORAGE_KEYS.LOGOUT_EVENT && event.newValue) {
      try {
        const parsed = JSON.parse(event.newValue) as { reason?: LogoutReason };
        handlers.onLogout(parsed.reason === 'expired' ? 'expired' : 'manual');
      } catch {
        handlers.onLogout('manual');
      }
      return;
    }

    if (event.key === STORAGE_KEYS.LOGIN_EVENT && event.newValue) {
      handlers.onLogin();
    }
  };

  const ch = getBroadcastChannel();
  ch?.addEventListener('message', handleChannelMessage);
  window.addEventListener('storage', handleStorageEvent);

  return () => {
    ch?.removeEventListener('message', handleChannelMessage);
    window.removeEventListener('storage', handleStorageEvent);
  };
}
