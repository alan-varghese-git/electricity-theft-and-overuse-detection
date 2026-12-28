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
  SESSION: 'enerstryx-auth-session-v1',
  LAST_ACTIVITY: 'enerstryx-last-activity-v1',
  ACTIVE_ROUTE: 'enerstryx-active-route-v1',
  LOGOUT_EVENT: 'enerstryx-logout-event-v1',
  EXPIRED_NOTICE: 'enerstryx-session-expired-notice-v1',
} as const;

const BROADCAST_CHANNEL_NAME = 'enerstryx-session-sync-v1';

export type CrossTabSessionMessage =
  | { type: 'ACTIVITY'; timestamp: number }
  | { type: 'LOGOUT'; reason: LogoutReason; timestamp: number }
  | { type: 'LOGIN'; session: AuthSession; timestamp: number };

let broadcastChannel: BroadcastChannel | null = null;
let adminSignInInProgress = false;

export function setAdminSignInInProgress(inProgress: boolean): void {
  adminSignInInProgress = inProgress;
}

export function isAdminSignInInProgress(): boolean {
  return adminSignInInProgress;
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
  if (lastActivity === null) return true;
  return nowMs - lastActivity >= SESSION_TIMEOUT_MS;
}

export function getRemainingSessionMs(nowMs: number = Date.now()): number {
  const lastActivity = getLastActivityTimestamp();
  if (lastActivity === null) return 0;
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
 * Strips any sensitive fields and stores only safe session metadata (never passwords or PINs).
 */
function sanitizeSession(session: AuthSession): AuthSession {
  return {
    id: session.id,
    role: session.role,
    subjectId: session.subjectId,
    displayName: session.displayName,
    subtitle: session.subtitle,
    authMethod: session.authMethod,
    ...(session.firebaseUid ? { firebaseUid: session.firebaseUid } : {}),
    status: session.status,
    createdAt: session.createdAt,
    lastActiveAt: session.lastActiveAt,
  };
}

export function savePersistedSession(session: AuthSession, broadcast = true): void {
  const safeSession = sanitizeSession(session);
  const now = Date.now();
  try {
    localStorage.setItem(STORAGE_KEYS.SESSION, JSON.stringify(safeSession));
    localStorage.setItem(STORAGE_KEYS.LAST_ACTIVITY, String(now));
    localStorage.removeItem(STORAGE_KEYS.EXPIRED_NOTICE);
  } catch {
    // ignore storage errors
  }
  if (broadcast) {
    postCrossTabMessage({ type: 'LOGIN', session: safeSession, timestamp: now });
  }
}

export function readRawPersistedSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SESSION);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (
      parsed &&
      typeof parsed.id === 'string' &&
      (parsed.role === 'admin' || parsed.role === 'user') &&
      typeof parsed.subjectId === 'string' &&
      typeof parsed.displayName === 'string' &&
      parsed.status === 'active'
    ) {
      return sanitizeSession(parsed as AuthSession);
    }
  } catch {
    // ignore malformed storage
  }
  return null;
}

/**
 * Loads the persisted session ONLY if it has not exceeded SESSION_TIMEOUT_MS.
 * If a session exists in storage but is expired, clears it immediately without restarting it.
 */
export function restoreValidSession(): {
  session: AuthSession | null;
  expiredOnLoad: boolean;
} {
  const stored = readRawPersistedSession();
  if (!stored) {
    return { session: null, expiredOnLoad: false };
  }

  if (isSessionExpired(Date.now())) {
    clearPersistedSession('expired', false);
    return { session: null, expiredOnLoad: true };
  }

  return { session: stored, expiredOnLoad: false };
}

export function clearPersistedSession(reason: LogoutReason, broadcast = true): void {
  const now = Date.now();
  try {
    localStorage.removeItem(STORAGE_KEYS.SESSION);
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
 * Resolves the permitted route for the given session, enforcing strict role-based access control.
 * - Logged-out users are always forced to #/login.
 * - Customers are strictly restricted to #/customer (never #/admin/*).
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

  // Admin role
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
 */
export function subscribeCrossTabSessionEvents(handlers: {
  onActivity: (timestamp: number) => void;
  onLogout: (reason: LogoutReason) => void;
  onLogin: (session: AuthSession) => void;
}): () => void {
  const handleChannelMessage = (event: MessageEvent<CrossTabSessionMessage>) => {
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'ACTIVITY') {
      handlers.onActivity(data.timestamp);
    } else if (data.type === 'LOGOUT') {
      handlers.onLogout(data.reason);
    } else if (data.type === 'LOGIN' && data.session) {
      handlers.onLogin(sanitizeSession(data.session));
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

    if (event.key === STORAGE_KEYS.SESSION) {
      if (!event.newValue) {
        const expired = localStorage.getItem(STORAGE_KEYS.EXPIRED_NOTICE) === '1';
        handlers.onLogout(expired ? 'expired' : 'manual');
      } else {
        const synced = readRawPersistedSession();
        if (synced && !isSessionExpired()) {
          handlers.onLogin(synced);
        }
      }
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
