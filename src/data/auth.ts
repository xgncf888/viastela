import type { Session } from '@supabase/supabase-js';

import { configuredSupabaseUrl, isSupabaseConfigured, saveCustomSupabaseEnv } from '@/config/env';
import { holdStorageKeys } from '@/core/storage-hold';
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
import {
  beginDeviceLeaving,
  deviceLeavingState,
  endDeviceLeaving,
  failDeviceLeaving,
  isDeviceLeaving,
  subscribeDeviceLeaving,
} from '@/core/device-leaving';
import { clearLocalDb } from './local-db';
import { localStore } from './local-store';
import { currentOrigin, oauthRedirectTo, type OAuthProvider } from './oauth';
import { forgetPersistedMemory } from './persisted-store';
import { clearQuoteCache } from './quoteCache';
import { clearAllRecordOutboxes, clearRecordOutbox, recordOutboxKey } from './record-outbox';
import { clearServiceWorkerRuntimeCache } from './runtime-cache';
import {
  isAnyStudioOutboxKey,
  isStudioOrphanKey,
  isStudioOutboxKeyToClear,
  SIGN_OUT_CLEARED_KEYS,
  SIGN_OUT_PENDING_KEY,
} from './studio-storage-keys';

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
      // Signing out: the signed-out state is published by leaveDeviceSession once the cleanup has finished.
      if (isDeviceLeaving()) return;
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
    // SIGNED_OUT arrives while auth.signOut() runs, before this device is cleared. Publishing it now would take the
    // person to /login with the account's data still on the device (P0 sign-out race); leaveDeviceSession publishes it
    // once the cleanup has finished.
    if (isDeviceLeaving()) return;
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
 * The sign-out cleanup threw, or account data was still on the device after it. The device stays in the leaving
 * state (nothing of the account is stored, /login is not shown) until 「重试」 or the next start finishes it.
 */
export class SignOutCleanupError extends Error {
  readonly keysLeft: readonly string[];

  constructor(keysLeft: readonly string[], cause?: unknown) {
    super(keysLeft.length > 0 ? 'Sign-out cleanup left account data: ' + keysLeft.join(', ') : 'Sign-out cleanup failed');
    this.name = 'SignOutCleanupError';
    this.keysLeft = keysLeft;
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}

export function isSignOutCleanupError(error: unknown): error is SignOutCleanupError {
  return error instanceof SignOutCleanupError;
}

/**
 * What the sign-out buttons show: `syncing` from the tap through the pre-sign-out push, `leaving` from the moment
 * the device starts leaving until the signed-out state is published, `failed` while a cleanup that failed waits
 * for 「重试」. Every button on screen is disabled unless idle.
 */
export type SignOutUiState = 'idle' | 'syncing' | 'leaving' | 'failed';

let signOutBusy = false;
const signOutUiListeners = new Set<() => void>();

function setSignOutBusy(next: boolean): void {
  if (signOutBusy === next) return;
  signOutBusy = next;
  for (const listener of [...signOutUiListeners]) listener();
}

export function signOutUiState(): SignOutUiState {
  const leaving = deviceLeavingState();
  if (leaving === 'failed') return 'failed';
  if (leaving === 'leaving') return 'leaving';
  return signOutBusy ? 'syncing' : 'idle';
}

export function subscribeSignOutUi(listener: () => void): () => void {
  signOutUiListeners.add(listener);
  const off = subscribeDeviceLeaving(listener);
  return () => {
    signOutUiListeners.delete(listener);
    off();
  };
}

/**
 * The "a sign-out started and has not finished clearing this device" marker. Written before auth.signOut() runs,
 * removed once the cleanup has finished. A start that finds it reruns the cleanup before anything renders
 * (finishInterruptedSignOut). The value is the account whose outbox goes (`null`: none, as with an expired session).
 */
type SignOutMarker = { userId: string | null };

/** The leaving account, in memory too, for when the marker cannot be written or read back. */
let leavingUserId: string | null = null;

async function writeSignOutMarker(userId: string | null): Promise<void> {
  const raw = JSON.stringify({ userId } satisfies SignOutMarker);
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(SIGN_OUT_PENDING_KEY, raw);
  } catch {
    // Ignore storage errors; the local store below is the native copy.
  }
  try {
    await (await localStore()).setItem(SIGN_OUT_PENDING_KEY, raw);
  } catch {
    // Ignore storage errors
  }
}

async function readSignOutMarker(): Promise<SignOutMarker | null> {
  let raw: string | null = null;
  try {
    if (typeof localStorage !== 'undefined') raw = localStorage.getItem(SIGN_OUT_PENDING_KEY);
  } catch {
    raw = null;
  }
  try {
    if (raw === null) raw = await (await localStore()).getItem(SIGN_OUT_PENDING_KEY);
  } catch {
    // Ignore storage errors
  }
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const userId = (parsed as { userId?: unknown } | null)?.userId;
    return { userId: typeof userId === 'string' && userId.trim() ? userId : null };
  } catch {
    // Unreadable: clear the fixed keys and keep every outbox (the safe side, same as an expired session).
    return { userId: null };
  }
}

async function clearSignOutMarker(): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') localStorage.removeItem(SIGN_OUT_PENDING_KEY);
  } catch {
    // Ignore storage errors
  }
  try {
    await (await localStore()).removeItem(SIGN_OUT_PENDING_KEY);
  } catch {
    // Ignore storage errors
  }
}

/** The keys this sign-out removes: the one list plus the leaving account's outboxes (none without a user id). */
function isAccountKeyToClear(key: string, userId: string | null): boolean {
  if (SIGN_OUT_CLEARED_KEYS.includes(key)) return true;
  if (!userId) return false;
  return isStudioOutboxKeyToClear(key, userId) || key === recordOutboxKey(userId);
}

/** Every stored key (localStorage and the local store) that sign-out should have removed. Unreadable storage is reported, never 0. */
async function accountKeysLeft(userId: string | null): Promise<string[]> {
  const left = new Set<string>();
  try {
    if (typeof localStorage !== 'undefined') {
      for (let idx = 0; idx < localStorage.length; idx += 1) {
        const key = localStorage.key(idx);
        if (key && isAccountKeyToClear(key, userId)) left.add(key);
      }
    }
  } catch {
    left.add('(localStorage unreadable)');
  }
  try {
    for (const key of await (await localStore()).getAllKeys()) if (isAccountKeyToClear(key, userId)) left.add(key);
  } catch {
    left.add('(local store unreadable)');
  }
  return [...left];
}

/** Removes the one list directly, whatever cleanups are registered (the Studio chunk or the signed-in layout may never have loaded). */
async function sweepAccountKeys(userId: string | null): Promise<void> {
  const doomed = await accountKeysLeft(userId);
  if (typeof localStorage !== 'undefined') for (const key of doomed) localStorage.removeItem(key);
  const store = await localStore();
  await Promise.all(doomed.map((key) => store.removeItem(key)));
}

/**
 * Clears this device of the leaving account, in this order: the registered duties (Studio: memory, keys, owner; with
 * none registered, as at app start, a direct sweep of the one key list), the record outbox and the quote cache, the in-memory store copies, and only
 * then the service worker cache (slow: caches.keys() must never hold up the data clear). Every step runs even if
 * an earlier one throws. It succeeds only when no account key is left on the device; otherwise it throws
 * SignOutCleanupError.
 */
/**
 * In-memory session state that must not outlive a sign-out whatever path the clear took (studio-sync.ts registers the
 * owner gate and its hydrated account when it loads). Run by every cleanup, after the registered cleanups.
 */
const signOutMemoryResets = new Set<() => void>();

export function registerSignOutMemoryReset(reset: () => void): void {
  signOutMemoryResets.add(reset);
}

async function clearDeviceForAccount(userId: string | null): Promise<void> {
  const failures: unknown[] = [];
  const step = async (work: () => Promise<void>): Promise<void> => {
    try {
      await work();
    } catch (error) {
      failures.push(error);
    }
  };
  await Promise.all([...signOutCleanups].map((fn) => step(() => fn(userId))));
  // Nothing registered (app start, before the signed-in layout mounts): remove the one list directly.
  if (signOutCleanups.size === 0) await step(() => sweepAccountKeys(userId));
  if (userId) {
    await step(() => clearQuoteCache(userId));
    await step(() => clearRecordOutbox(userId));
  } else {
    // No user id (e.g. an expired session): no outbox is deleted; another account cannot read this one's key.
    await step(() => clearQuoteCache());
  }
  forgetPersistedMemory();
  for (const reset of signOutMemoryResets) await step(async () => reset());
  // The owner guard's local-mode hold ends with the account's data (with or without the Studio chunk loaded): the
  // next owner check starts from a cleared device.
  holdStorageKeys(null);
  await step(() => clearServiceWorkerRuntimeCache());
  const left = await accountKeysLeft(userId);
  if (failures.length > 0 || left.length > 0) throw new SignOutCleanupError(left, failures[0]);
}

/** Cleanup finished: forget the marker, store again, then (and only then) tell the app it is signed out. */
async function finishLeave(publishSignedOut: boolean): Promise<void> {
  await clearSignOutMarker();
  leavingUserId = null;
  endDeviceLeaving();
  if (publishSignedOut) publish(null);
}

/**
 * Signs this device out without silently losing unsynced data:
 * 1. While the token still exists, push every pending queue once (at most `timeoutMs`, no retries).
 * 2. If anything is still pending, stop and return `blocked` with the count. Nothing is signed out or cleared.
 *    Saves still on the wire (UI saves) are waited for in step 1 and counted here; they are never aborted by it.
 * 3. Otherwise (or with `discardPending`): leave: the marker is written and the device-leaving state starts (nothing of the account is
 *    stored from here on), writes are aborted and the queues dropped, `auth.signOut()` runs, and the device is cleared (clearDeviceForAccount). The signed-out
 *    state, and with it /login, is published only after that. A thrown sign-out still clears the device.
 * 4. If the cleanup fails, this throws SignOutCleanupError and the device stays leaving: no /login, nothing stored,
 *    「重试」 (retrySignOutCleanup) or the next start (finishInterruptedSignOut) finishes it.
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
  // The leave begins (Mason): first the marker (so an interrupted leave is finished at the next start), then the
  // device-leaving state, so nothing of this account is stored from here on, then the writes in flight are aborted.
  leavingUserId = userId;
  await writeSignOutMarker(userId);
  beginDeviceLeaving();
  closeAccountWrites();
  let signOutError: unknown = null;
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
      signOutError = error;
    }
    try {
      await clearDeviceForAccount(userId);
    } catch (error) {
      failDeviceLeaving();
      throw error;
    }
    // A failed auth.signOut() leaves the session in place: the app is not told it is signed out.
    await finishLeave(signOutError === null);
  } finally {
    reopenAccountWrites();
  }
  if (signOutError !== null) throw signOutError;
  return { status: 'signed-out' };
}

/** 「重试」 after a failed cleanup: runs the whole cleanup again for the same account, then publishes signed-out. */
export async function retrySignOutCleanup(): Promise<void> {
  if (deviceLeavingState() !== 'failed') return;
  const marker = await readSignOutMarker();
  const userId = marker ? marker.userId : leavingUserId;
  setSignOutBusy(true);
  beginDeviceLeaving();
  closeAccountWrites();
  try {
    await clearDeviceForAccount(userId);
  } catch (error) {
    failDeviceLeaving();
    throw error;
  } finally {
    reopenAccountWrites();
    setSignOutBusy(false);
  }
  await finishLeave(true);
}

/** `none`: no interrupted sign-out. `cleaned`: one was found and finished. `failed`: still not clean (marker kept). */
export type InterruptedSignOutResult = 'none' | 'cleaned' | 'failed';

/**
 * App start, before anything renders (local mode too): a sign-out that was interrupted (page closed or reloaded, app
 * killed, cleanup threw) left the marker. Finish it: the stored session goes too (the person had asked to sign out),
 * then the device is cleared of that account. If it still fails, the marker stays, the device stays leaving (nothing
 * stored, nothing pushed) and the app shows the failure state with 「重试」 (retrySignOutCleanup).
 * No marker means no sign-out: an account's data without a session (an expired session) is left alone here.
 */
export async function finishInterruptedSignOut(): Promise<InterruptedSignOutResult> {
  const marker = await readSignOutMarker();
  if (!marker) return 'none';
  leavingUserId = marker.userId;
  beginDeviceLeaving();
  closeAccountWrites();
  try {
    const sessionKeys = new Set([
      supabaseAuthStorageKey(configuredSupabaseUrl()),
      supabaseAuthStorageKey('http://127.0.0.1:54321'),
    ]);
    try {
      if (typeof localStorage !== 'undefined') for (const key of sessionKeys) localStorage.removeItem(key);
      const store = await localStore();
      await Promise.all([...sessionKeys].map((key) => store.removeItem(key)));
    } catch {
      // Ignore storage errors; the cleanup below is what must not be skipped.
    }
    await clearDeviceForAccount(marker.userId);
  } catch {
    failDeviceLeaving();
    return 'failed';
  } finally {
    reopenAccountWrites();
  }
  await finishLeave(false);
  return 'cleaned';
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
  // Synchronous with the tap: every button is disabled before anything else runs.
  setSignOutBusy(true);
  try {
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
    // leaveDeviceSession already published signed-out (only after the cleanup); this is a no-op safety net.
    if (result.status === 'signed-out' && activeAuthSession) publish(null);
    return result;
  } finally {
    setSignOutBusy(false);
  }
}

/** Device-only sign-out after account deletion: the cloud rows are gone, so queues are dropped without a push. */
export async function signOutLocal(): Promise<void> {
  setSignOutBusy(true);
  try {
    const userId = await sessionUserId();
    await leaveDeviceSession(
      userId,
      async () => {
        const { error } = await getSupabase().auth.signOut({ scope: 'local' });
        if (error) throw error;
      },
      { discardPending: true },
    );
  } finally {
    setSignOutBusy(false);
  }
}
