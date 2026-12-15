/**
 * The first-screen half of Studio's sign-out duties.
 *
 * Studio code loads on demand (the single door is `import('@/features/studio')`). Sign-out must not depend on
 * that download having finished, so this tiny module is registered with auth.ts as soon as the signed-in layout loads
 * mounts and hands every duty to the real implementation once the chunk is in:
 *   - count  : unsynced Studio changes join the sign-out count (N);
 *   - flush  : the pre-sign-out push;
 *   - discard: 「仍然退出」 drops the queue;
 *   - clear  : after sign-out the device forgets this account's Studio data.
 * The queue itself lives in storage, so the count (N) is read from there and never waits for the chunk. Only a
 * queue that cannot be read at all is *unknown*: that counts as 1 (never 0) and the dialog uses the "unsynced
 * changes" wording without a number. The push needs the real code, so it waits for the chunk within the
 * pre-sign-out budget. discard and clear, when the chunk is not in, wipe the keys directly from the one list
 * (studio-storage-keys.ts), so the next account on this device cannot see them. The outbox goes by account:
 * the signed-out account's queue only, never another account's, and with no user id (expired session) no
 * queue at all.
 *
 * Imports: auth.ts, local-store.ts (already on the first screen) and the key list. Nothing from Studio, so this
 * file keeps Studio out of the shared chunk.
 */
import { registerSignOutCleanup, registerSignOutPending } from './auth';
import { localStore } from './local-store';
import { settlePersistedMirrorWrites } from './persisted-store';
import { classifyStudioOutboxItems, isStudioPendingUnknown, setStudioPendingUnknown } from './studio-pending-unknown';
import { isStudioOutboxKeyToClear, SIGN_OUT_CLEARED_KEYS } from './studio-storage-keys';
import type { StudioSignOutImpl } from './studio-sync-registry';


/** The one place Studio code is reached from here. Production: the single dynamic door. */
type StudioLoader = () => Promise<StudioSignOutImpl>;

let loader: StudioLoader = () => import('@/features/studio').then((mod) => mod.studioSignOut);
let loaded: StudioSignOutImpl | null = null;
let loading: Promise<StudioSignOutImpl> | null = null;
const loadListeners = new Set<() => void>();

function load(): Promise<StudioSignOutImpl> {
  if (loaded) return Promise.resolve(loaded);
  if (!loading) {
    const attempt = loader().then((impl) => {
      loaded = impl;
      for (const listener of [...loadListeners]) listener();
      return impl;
    });
    // A failed attempt is forgotten so the next call tries again.
    loading = attempt;
    attempt.catch(() => {
      if (loading === attempt) loading = null;
    });
  }
  return loading;
}

export { isStudioPendingUnknown };

/** Every key on this device, from localStorage (web) and the local store, once each. */
async function storageKeys(): Promise<string[]> {
  const keys = new Set<string>();
  try {
    if (typeof localStorage !== 'undefined') for (let idx = 0; idx < localStorage.length; idx += 1) keys.add(localStorage.key(idx) ?? '');
  } catch {
    // Ignore storage errors
  }
  try {
    for (const key of await (await localStore()).getAllKeys()) keys.add(key);
  } catch {
    // Ignore storage errors
  }
  return [...keys];
}

/** The Studio chunk is unavailable: drop every stored key that match accepts. */
async function removeKeys(match: (key: string) => boolean): Promise<void> {
  const doomed = (await storageKeys()).filter(match);
  try {
    for (const key of doomed) if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
  } catch {
    // Ignore storage errors
  }
  try {
    const store = await localStore();
    await Promise.all(doomed.map((key) => store.removeItem(key)));
  } catch {
    // Ignore storage errors
  }
}

/**
 * Unsynced Studio changes read from storage alone, so sign-out can tell the person how many there are even
 * while the Studio chunk is still downloading or failed. Same rule as the real reader (countStudioOutboxOps), both
 * through classifyStudioOutboxItems: an entry with a string kind is one change; entries without one are data we
 * cannot interpret and add 1 and flag the number unknown. Throws when storage cannot be read or a queue is not a
 * JSON array (broken JSON, {}, null): then the answer is "unknown" (1), never 0.
 * With no user id (e.g. an expired session) the answer is 0 on purpose: the count is what sign-out would drop,
 * and that sign-out drops no outbox (isStudioOutboxKeyToClear matches nothing), so no one is warned about
 * changes that stay on the device for their account's next sign-in.
 */
async function storedPendingCount(userId: string | null): Promise<number> {
  if (!userId) return 0;
  const store = await localStore();
  let total = 0;
  for (const key of (await storageKeys()).filter((k) => isStudioOutboxKeyToClear(k, userId))) {
    const raw = (typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null) ?? (await store.getItem(key));
    const items: unknown = raw === null ? [] : JSON.parse(raw);
    if (!Array.isArray(items)) throw new TypeError('unreadable Studio outbox');
    const { count, unknown } = classifyStudioOutboxItems(items);
    if (unknown) setStudioPendingUnknown(true);
    total += count;
  }
  return total;
}

let registered = false;

/** Tests hand in the real implementation (or a failing / slow one) instead of the dynamic import. */
export function setStudioSignOutLoaderForTests(next: StudioLoader | null): void {
  loader = next ?? (() => import('@/features/studio').then((mod) => mod.studioSignOut));
  loaded = null;
  loading = null;
  setStudioPendingUnknown(false);
  if (next) void load().catch(() => undefined);
}

export function ensureStudioSignOutHookRegistered(): void {
  if (registered) return;
  registered = true;
  // Start the one Studio download now (the sync bridge asks for the same chunk), so whether it is in yet
  // is answered by the loaded flag and discard / clear never have to guess.
  void load().catch(() => undefined);
  registerSignOutPending({
    pendingCount: async (userId) => {
      try {
        // The queue lives in storage, so the count does not wait for the Studio chunk.
        // Both counts raise the flag themselves when an entry cannot be interpreted; this count starts clean.
        setStudioPendingUnknown(false);
        return loaded ? await loaded.pendingCount(userId) : await storedPendingCount(userId);
      } catch {
        // Cannot read the queue: never "0", or sign-out would look safe.
        setStudioPendingUnknown(true);
        return 1;
      }
    },
    flush: async (userId, signal) => {
      // The pre-sign-out budget (and its abort) bounds the wait; a chunk that arrives after it is not used.
      const aborted = new Promise<null>((resolve) => {
        if (signal.aborted) resolve(null);
        signal.addEventListener('abort', () => resolve(null), { once: true });
      });
      const impl = await Promise.race([load(), aborted]);
      if (impl && !signal.aborted) await impl.flush(userId, signal);
    },
    // Nothing can be running before the chunk is in.
    settle: async () => {
      if (loaded) await loaded.settle();
    },
    discard: async (userId) => {
      // Not loaded: nothing of Studio is in memory, so the stored queue is all there is. No waiting.
      if (!loaded) {
        await removeKeys((key) => isStudioOutboxKeyToClear(key, userId));
        return;
      }
      await loaded.discard(userId);
    },
    subscribe: (listener) => {
      let off: (() => void) | undefined;
      const onLoaded = () => {
        loadListeners.delete(onLoaded);
        off = loaded?.subscribe(listener);
        listener(); // the chunk arrived late: tell the dialog to count again
      };
      if (loaded) off = loaded.subscribe(listener);
      else {
        loadListeners.add(onLoaded);
        void load().catch(() => undefined); // a failed first attempt is tried again
      }
      return () => {
        loadListeners.delete(onLoaded);
        off?.();
      };
    },
  });
  registerSignOutCleanup(async (userId) => {
    // Same rule as discard: without the chunk the stored keys are the only copy; do not make sign-out wait.
    if (!loaded) {
      await settlePersistedMirrorWrites();
      const fixed = new Set(SIGN_OUT_CLEARED_KEYS);
      await removeKeys((key) => fixed.has(key) || isStudioOutboxKeyToClear(key, userId));
      return;
    }
    await loaded.clear(userId);
  });
}
