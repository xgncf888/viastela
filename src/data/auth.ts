import type { Session } from '@supabase/supabase-js';

import { configuredSupabaseUrl, isSupabaseConfigured, saveCustomSupabaseEnv } from '@/config/env';
import {
  hasStoredRemoteSession,
  isLocalOfflineUser,
  LOCAL_OFFLINE_EMAIL,
  LOCAL_OFFLINE_USER_ID,
  storedTokenIsLocalUser,
  supabaseAuthStorageKey,
} from '@/core/local-session';

import { closeAccountWrites, reopenAccountWrites } from './account-writes';
import { countUiSaves } from './ui-saves';
import { getSupabase, resetSupabaseClient } from './client';
import { clearLocalDb } from './local-db';
import { localStore } from './local-store';
import { currentOrigin, oauthRedirectTo, type OAuthProvider } from './oauth';
import { clearQuoteCache } from './quoteCache';
import { clearAllRecordOutboxes, clearRecordOutbox } from './record-outbox';
import { clearServiceWorkerRuntimeCache } from './runtime-cache';
import { isAnyStudioOutboxKey, isStudioOrphanKey, SIGN_OUT_CLEARED_KEYS } from './studio-storage-keys';

export type AuthSession = {
  userId: string;
  email: string | null;
};

const LEGACY_STANDALONE_DB_KEY = 'viastela.desktop.standalone.db.v1';
/** `fresh` is set only when the person just finished a sign-in (email code), not on a token refresh. */
export type AuthEmitMeta = { fresh?: boolean };
type AuthListener = (session: AuthSession | null, meta?: AuthEmitMeta) => void;

const localModeListeners = new Set<AuthListener>();
const signOutCleanups = new Set<(userId: string | null) => Promise<void>>();

export function registerSignOutCleanup(fn: (userId: string | null) => Promise<void>): void {
  signOutCleanups.add(fn);
}

/** Pre-sign-out push budget. Only this one push uses it; background sync keeps its own rules. */
export const SIGN_OUT_FLUSH_TIMEOUT_MS = 8_000;

/**
 * A local queue that would be wiped on sign-out (Studio outbox, record outbox).
 * `pendingCount(null)` means there is no live cloud session: it counts no outbox, because that sign-out
 * deletes none (the changes stay on the device for the account's next sign-in), so nobody is warned about them.
 * (The Studio outbox is then 0; record saves still on the wire are still counted.)
 */
export type SignOutPendingSource = {
  pendingCount: (userId: string | null) => Promise<number>;
  /**
   * One push attempt for `userId`'s queue. No retries. Every request carries `signal`, and the push checks it
   * (and its own clear epoch) before each item, so after an abort nothing more is sent.
   */
  flush: (userId: string, signal: AbortSignal) => Promise<void>;
  /** Resolves once no push for this queue is still running (aborted pushes unwind quickly). */
  settle?: () => Promise<void>;
  /** Drops the queue before sign-out (「仍然退出」). `null`: nothing (no user id means no outbox is deleted). */
  discard?: (userId: string | null) => Promise<void>;
  /** Fires whenever the queue may have changed, so the sign-out dialog can show a live count. */
  subscribe?: (listener: () => void) => () => void;
};

const signOutPendingSources = new Set<SignOutPendingSource>();

export function registerSignOutPending(source: SignOutPendingSource): () => void {
  signOutPendingSources.add(source);
  return () => {
    signOutPendingSources.delete(source);
  };
}

export async function countSignOutPending(userId: string | null): Promise<number> {
  const counts = await Promise.all(
    [...signOutPendingSources].map((source) => source.pendingCount(userId).catch(() => 1)),
  );
  return counts.reduce((sum, value) => sum + value, 0);
}

/** Live count for the signed-in person (0 when there is no session id: that sign-out drops no queue). */
export async function countPendingForSignOut(): Promise<number> {
  return countSignOutPending(await sessionUserId());
}

export function subscribeSignOutPending(listener: () => void): () => void {
  const unsubs = [...signOutPendingSources].flatMap((source) => (source.subscribe ? [source.subscribe(listener)] : []));
  return () => {
    for (const unsub of unsubs) unsub();
  };
}

/** How long sign-out waits for an aborted push to unwind before it goes on. Aborted fetches reject at once. */
const SIGN_OUT_SETTLE_MS = 2_000;

async function withinMs(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  try {
    await Promise.race([work.then(() => undefined, () => undefined), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Waits (bounded) until no queue has a push running. */
async function settlePendingPushes(): Promise<void> {
  await withinMs(
    Promise.all([...signOutPendingSources].map((source) => (source.settle ? source.settle() : Promise.resolve()))),
    SIGN_OUT_SETTLE_MS,
  );
}

/**
 * Push every queue once. After `timeoutMs` the push is aborted (not just no longer awaited): requests in
 * flight are cancelled and no further item is sent, so nothing from this attempt can land after the dialog.
 */
async function flushPendingWithTimeout(userId: string, timeoutMs: number): Promise<void> {
  const controller = new AbortController();
  const flushes = Promise.all(
    [...signOutPendingSources].map((source) => source.flush(userId, controller.signal).catch(() => undefined)),
  );
  await withinMs(flushes, timeoutMs);
  controller.abort();
  await withinMs(flushes, SIGN_OUT_SETTLE_MS);
}

export type SignOutResult = { status: 'signed-out' } | { status: 'blocked'; pending: number };

export type LeaveDeviceSessionOptions = {
  /** The person confirmed 「仍然退出」 (or the account is already deleted): skip the push and drop the queues. */
  discardPending?: boolean;
  timeoutMs?: number;
};

let activeAuthSession: AuthSession | null | undefined;

function toAuthSession(session: Session | null): AuthSession | null {
  if (!session?.user?.id) return null;
  return { userId: session.user.id, email: session.user.email ?? null };
}

export function isLocalOnlySession(session: AuthSession | null): boolean {
  if (!session) return false;
  return isLocalOfflineUser(session.userId, session.email);
}

function readStorageItem(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Cloud session stored under the current client's real auth key. */
export function hasStoredCloudSession(): boolean {
  return hasStoredRemoteSession(readStorageItem, configuredSupabaseUrl());
}

function locationHasAuthCallback(): boolean {
  const loc = (globalThis as { location?: { search?: string; hash?: string } }).location;
  if (!loc) return false;
  const search = loc.search ?? '';
  const hash = loc.hash ?? '';
  try {
    if (new URLSearchParams(search).has('code')) return true;
  } catch {
    return false;
  }
  return hash.includes('access_token=') || hash.includes('code=');
}

/**
 * Local mode is on only after the person taps the dev-build button.
 * Home-screen, native-shell, and packaged-scheme launches never turn it on.
 * Production builds ignore the flag.
 */
export function isLocalModeSelected(): boolean {
  if (!__DEV__) return false;
  return readStorageItem('viastela.local_mode') === '1';
}

function buildLocalAuthSession(): AuthSession {
  return { userId: LOCAL_OFFLINE_USER_ID, email: LOCAL_OFFLINE_EMAIL };
}

function clearLocalModeFlag(): void {
  if (!__DEV__) return;
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem('viastela.local_mode');
  } catch {
    // Ignore storage errors
  }
}

export const NOT_SIGNED_IN = 'Not signed in';

let explicitLeave = false;
let holdApp = false;
let sawCloudSession = false;

export function readHoldApp(): boolean {
  return holdApp;
}

export function writeHoldApp(next: boolean): void {
  holdApp = next;
}

export function readSawCloudSession(): boolean {
  return sawCloudSession;
}

export function rememberCloudSession(): void {
  sawCloudSession = true;
}

export function beginExplicitLeave(): void {
  explicitLeave = true;
  sawCloudSession = false;
  holdApp = false;
}

export function takeExplicitLeave(): boolean {
  const leaving = explicitLeave;
  explicitLeave = false;
  return leaving;
}

const reauthListeners = new Set<() => void>();

export function noteSessionExpired(): void {
  for (const listener of reauthListeners) listener();
}

export function subscribeSessionExpired(listener: () => void): () => void {
  reauthListeners.add(listener);
  return () => reauthListeners.delete(listener);
}

export function isSignedOutError(error: unknown): boolean {
  return error instanceof Error && error.message === NOT_SIGNED_IN;
}

function publish(next: AuthSession | null, meta?: AuthEmitMeta): void {
  activeAuthSession = next;
  for (const listener of localModeListeners) listener(next, meta);
}

/** Called only after a completed sign-in, so the provider can tell it from a token refresh. */
function publishRemoteSession(session: Session | null): void {
  const next = toAuthSession(session);
  if (!next || isLocalOnlySession(next)) return;
  clearLocalModeFlag();
  publish(next, { fresh: true });
}

/**
 * Returns the authenticated remote Supabase session if and only if a cloud
 * session exists. Local mode and a signed-out browser get null, so data
 * modules do not issue remote requests.
 */
export async function getAuthenticatedRemoteSession(): Promise<AuthSession | null> {
  if (!isSupabaseConfigured()) return null;
  const cloudStored = hasStoredCloudSession();
  const callback = locationHasAuthCallback();
  if (isLocalModeSelected() && !cloudStored && !callback) return null;
  if (!cloudStored && !callback) return null;
  try {
    const { data, error } = await getSupabase().auth.getSession();
    if (error || !data.session) return null;
    const session = toAuthSession(data.session);
    if (!session || isLocalOnlySession(session)) return null;
    clearLocalModeFlag();
    return session;
  } catch {
    return null;
  }
}

export async function requireRemoteUserId(): Promise<string> {
  const session = await getAuthenticatedRemoteSession();
  if (!session || isLocalOnlySession(session)) {
    throw new Error(NOT_SIGNED_IN);
  }
  return session.userId;
}

export function applyCustomSupabaseConfig(url: string, anonKey: string): boolean {
  const saved = saveCustomSupabaseEnv(url, anonKey);
  if (!saved) return false;
  resetSupabaseClient();
  return true;
}

export function enterLocalMode(): AuthSession | null {
  if (!__DEV__ || hasStoredCloudSession()) return null;
  const session = buildLocalAuthSession();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('viastela.desktop.signed_out');
      localStorage.setItem('viastela.local_mode', '1');
    }
  } catch {
    // Ignore storage errors
  }
  publish(session);
  return session;
}

export function subscribeAuth(listener: AuthListener): () => void {
  const emit = (next: AuthSession | null, meta?: AuthEmitMeta) => {
    activeAuthSession = next;
    listener(next, meta);
  };
  localModeListeners.add(emit);

  if (!isSupabaseConfigured()) {
    emit(isLocalModeSelected() ? buildLocalAuthSession() : null);
    return () => {
      localModeListeners.delete(emit);
    };
  }

  const cloudStored = hasStoredCloudSession();
  const callback = locationHasAuthCallback();
  // No stored cloud session: stay on the login screen or in dev local mode
  // without constructing the Supabase client, so nothing calls the network.
  // A later OTP verify publishes the session itself.
  if (!cloudStored && !callback) {
    emit(isLocalModeSelected() ? buildLocalAuthSession() : null);
    return () => {
      localModeListeners.delete(emit);
    };
  }

  const supabase = getSupabase();
  let active = true;
  void supabase.auth
    .getSession()
    .then(({ data }) => {
      if (!active) return;
      const realSession = toAuthSession(data.session);
      if (realSession && !isLocalOnlySession(realSession)) {
        clearLocalModeFlag();
        emit(realSession);
        return;
      }
      if (isLocalModeSelected()) {
        emit(buildLocalAuthSession());
        return;
      }
      emit(null);
    })
    .catch(() => {
      if (!active) return;
      emit(isLocalModeSelected() ? buildLocalAuthSession() : null);
    });

  const { data } = supabase.auth.onAuthStateChange((_event, session) => {
    const realSession = toAuthSession(session);
    if (realSession && !isLocalOnlySession(realSession)) {
      clearLocalModeFlag();
      emit(realSession);
      return;
    }
    if (isLocalModeSelected()) {
      emit(buildLocalAuthSession());
      return;
    }
    emit(null);
  });

  return () => {
    active = false;
    localModeListeners.delete(emit);
    data.subscription.unsubscribe();
  };
}

export async function requestEmailOtp(email: string): Promise<void> {
  const { error } = await getSupabase().auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  });
  if (error) throw error;
}

export async function verifyEmailOtp(email: string, token: string): Promise<void> {
  const { data, error } = await getSupabase().auth.verifyOtp({
    email,
    token,
    type: 'email',
  });
  if (error) throw error;
  if (data.session) {
    publishRemoteSession(data.session);
    return;
  }
  const { data: fresh } = await getSupabase().auth.getSession();
  publishRemoteSession(fresh.session);
}

export async function currentAccessToken(): Promise<string | null> {
  const session = await getAuthenticatedRemoteSession();
  if (!session || isLocalOnlySession(session)) return null;
  const { data, error } = await getSupabase().auth.getSession();
  if (error || !data.session?.access_token) return null;
  return data.session.access_token;
}

export async function signInWithProvider(provider: OAuthProvider, returnPath?: string): Promise<void> {
  const redirectTo = oauthRedirectTo(currentOrigin(), returnPath);
  const { error } = await getSupabase().auth.signInWithOAuth({
    provider,
    options: redirectTo ? { redirectTo } : undefined,
  });
  if (error) throw error;
}

async function sessionUserId(): Promise<string | null> {
  const session = await getAuthenticatedRemoteSession();
  return session?.userId ?? null;
}

/**
 * Signs this device out without silently losing unsynced data:
 * 1. While the token still exists, push every pending queue once (at most `timeoutMs`, no retries).
 * 2. If anything is still pending, stop and return `blocked` with the count. Nothing is signed out or cleared.
 *    Saves still on the wire (UI saves) are waited for in step 1 and counted here; they are never aborted by it.
 * 3. Otherwise (or with `discardPending`): abort every account write and wait for it to unwind, drop the
 *    queues (discard only), call `auth.signOut()`, then clear this device. The clears are in `finally`,
 *    so a thrown sign-out still drops that user's prices and queues.
 */
export async function leaveDeviceSession(
  userId: string | null,
  authSignOut: () => Promise<void>,
  options: LeaveDeviceSessionOptions = {},
): Promise<SignOutResult> {
  if (!options.discardPending) {
    if (userId) await flushPendingWithTimeout(userId, options.timeoutMs ?? SIGN_OUT_FLUSH_TIMEOUT_MS);
    const pending = await countSignOutPending(userId);
    if (pending > 0) return { status: 'blocked', pending };
  }
  // Leaving. Order matters (P0 sign-out race): abort every account write in flight and refuse new ones,
  // wait for the pushes to unwind, drop the queues, and only then sign out. No request for this account
  // is sent after this point. (A request the server received before the abort counts as synced; see
  // account-writes.ts.)
  // A UI save that started while we were counting is still on the wire: closing now would abort it and lose
  // what the person saw as 「已记」. This check is synchronous with the close, so nothing can slip in between.
  if (!options.discardPending) {
    const late = countUiSaves();
    if (late > 0) return { status: 'blocked', pending: Math.max(late, await countSignOutPending(userId)) };
  }
  closeAccountWrites();
  try {
    await settlePendingPushes();
    if (options.discardPending) {
      await Promise.all(
        [...signOutPendingSources].map((source) => (source.discard ? source.discard(userId).catch(() => undefined) : undefined)),
      );
    }
    // Mark the leave only once we are really leaving, so a blocked attempt never leaves the flag stuck.
    beginExplicitLeave();
    try {
      await authSignOut();
    } catch (error) {
      // No null emit will consume the flag when sign-out fails; a later real expiry must not read as explicit.
      takeExplicitLeave();
      throw error;
    } finally {
      await clearServiceWorkerRuntimeCache();
      await Promise.all([...signOutCleanups].map((fn) => fn(userId)));
      if (userId) {
        await clearQuoteCache(userId);
        await clearRecordOutbox(userId);
      } else {
        // No user id (e.g. an expired session): no outbox is deleted; another account cannot read this one's key.
        await clearQuoteCache();
      }
    }
  } finally {
    reopenAccountWrites();
  }
  return { status: 'signed-out' };
}

/** Leaves dev local mode and keeps the on-device records. */
export async function leaveLocalMode(): Promise<void> {
  if (!__DEV__) return;
  beginExplicitLeave();
  clearLocalModeFlag();
  publish(null);
}

/** Clears both local stores and any device-only session, then leaves local mode. */
export async function clearLocalModeData(): Promise<void> {
  if (!__DEV__) return;
  await clearLocalDb();
  await Promise.all([...signOutCleanups].map((fn) => fn(null)));
  // The cleanups above leave every outbox alone with no user id; this dev-only wipe is the one place that drops them all.
  await clearAllRecordOutboxes();
  try {
    const store = await localStore();
    // Also the quarantined Studio copies (studio-sync.ts confirmStudioOwner): sign-out never removes them, this wipe does.
    for (const key of await store.getAllKeys()) {
      if (isAnyStudioOutboxKey(key) || isStudioOrphanKey(key)) await store.removeItem(key);
    }
  } catch {
    // Ignore storage errors
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem('viastela.local_mode');
      localStorage.removeItem('viastela.desktop.signed_out');
      localStorage.removeItem(LEGACY_STANDALONE_DB_KEY);
      // Same list as the sign-out clear, even when no cleanup is registered (signed-in layout never mounted).
      for (const key of SIGN_OUT_CLEARED_KEYS) localStorage.removeItem(key);
      for (let idx = localStorage.length - 1; idx >= 0; idx -= 1) {
        const key = localStorage.key(idx);
        if (key && (isAnyStudioOutboxKey(key) || isStudioOrphanKey(key))) localStorage.removeItem(key);
      }
      const keys = new Set([
        supabaseAuthStorageKey(configuredSupabaseUrl()),
        supabaseAuthStorageKey('http://127.0.0.1:54321'),
      ]);
      for (const key of keys) {
        if (storedTokenIsLocalUser(localStorage.getItem(key))) localStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore storage errors
  }
  publish(null);
}

/**
 * 「退出登录」. Pushes pending queues first and returns `blocked` when some could not be pushed;
 * pass `discardPending` only after the person confirmed dropping them.
 */
export async function signOut(options: { discardPending?: boolean; timeoutMs?: number } = {}): Promise<SignOutResult> {
  if (__DEV__ && (isLocalOnlySession(activeAuthSession ?? null) || isLocalModeSelected())) {
    await leaveLocalMode();
    return { status: 'signed-out' };
  }
  const userId = await sessionUserId();
  const result = await leaveDeviceSession(
    userId,
    async () => {
      const { error } = await getSupabase().auth.signOut();
      if (!error) return;
      // Offline: the global revoke cannot reach the server. Still end the session on this device.
      const local = await getSupabase().auth.signOut({ scope: 'local' });
      if (local.error) throw error;
    },
    options,
  );
  // Without an auth subscription (no stored session at boot) nobody hears SIGNED_OUT; publish it ourselves.
  if (result.status === 'signed-out' && activeAuthSession) publish(null);
  return result;
}

/** Device-only sign-out after account deletion: the cloud rows are gone, so queues are dropped without a push. */
export async function signOutLocal(): Promise<void> {
  const userId = await sessionUserId();
  await leaveDeviceSession(
    userId,
    async () => {
      const { error } = await getSupabase().auth.signOut({ scope: 'local' });
      if (error) throw error;
    },
    { discardPending: true },
  );
}
