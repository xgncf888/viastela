import { deviceWriteRefused, deviceWriteTicket, storageWriteRefused } from '@/core/device-leaving';

import { localStore } from './local-store';

export type PersistedStoreListener = () => void;

/** Mirror writes to the local store that have not finished yet (they run on a store that may be slow). */
const pendingMirrorWrites = new Set<Promise<void>>();

/**
 * Resolves once every mirror write started so far has finished (or after `maxMs`, so a stuck store cannot hold
 * sign-out). Sign-out awaits this before it deletes the stored keys: a write still on its way would otherwise land
 * after the delete and bring the key back.
 */
export async function settlePersistedMirrorWrites(maxMs = 2_000): Promise<void> {
  if (pendingMirrorWrites.size === 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, maxMs);
  });
  try {
    await Promise.race([Promise.allSettled([...pendingMirrorWrites]).then(() => undefined), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Each persisted store's default, by key, so the sign-in owner guard can tell a store with data from a reset one. */
const defaultsByKey = new Map<string, () => unknown>();

/** True when `raw` is exactly what this key's store writes on reset (its default, serialized). Unknown keys: false. */
export function isPersistedDefaultRaw(key: string, raw: string): boolean {
  const getDefault = defaultsByKey.get(key);
  if (!getDefault) return false;
  try {
    return raw === JSON.stringify(getDefault());
  } catch {
    return false;
  }
}

/** Every store made here: they all hold account data, so a finished sign-out forgets their memory copies at once. */
const createdStores = new Set<{ forget: () => void }>();

/**
 * Sign-out, after the stored keys are gone: every store drops its in-memory copy (the next read sees the empty
 * default) and tells its listeners. The resets during the leave were not stored (device-leaving.ts), so this is
 * what empties memory.
 */
export function forgetPersistedMemory(): void {
  for (const store of [...createdStores]) store.forget();
}

export type PersistedStoreBus = {
  subscribe: (listener: PersistedStoreListener) => () => void;
  emit: () => void;
};

export function createPersistedStoreBus(): PersistedStoreBus {
  const listeners = new Set<PersistedStoreListener>();
  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit() {
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

export type PersistedStore<T> = {
  readonly key: string;
  read: () => T;
  write: (next: T) => T;
  hydrate: () => Promise<T>;
  subscribe: (listener: PersistedStoreListener) => () => void;
};

/**
 * Creates a cross-platform persisted store that:
 * 1. Reads/writes synchronously against `localStorage` when available (Web/Desktop) and falls back to an in-memory mirror.
 * 2. Asynchronously mirrors writes and hydrates from `localStore()` (`AsyncStorage` on iOS/Android native or injected test store).
 * 3. Validates and normalizes parsed JSON through `normalize(parsed)` with a safe fallback to `getDefault()`.
 */
export function createPersistedStore<T>(options: {
  key: string;
  getDefault: () => T;
  normalize: (parsed: unknown) => T;
  bus?: PersistedStoreBus;
}): PersistedStore<T> {
  const { key, getDefault, normalize } = options;
  const bus = options.bus ?? createPersistedStoreBus();
  let memoryMirror: T | undefined;
  let lastRaw: string | null = null;
  defaultsByKey.set(key, getDefault);

  function parseRaw(raw: string | null): T {
    if (!raw) return getDefault();
    try {
      const parsed: unknown = JSON.parse(raw);
      return normalize(parsed);
    } catch {
      return getDefault();
    }
  }

  function read(): T {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(key);
        if (raw === null) {
          return memoryMirror !== undefined ? memoryMirror : getDefault();
        }
        if (raw === lastRaw && memoryMirror !== undefined) {
          return memoryMirror;
        }
        const value = parseRaw(raw);
        lastRaw = raw;
        memoryMirror = value;
        return value;
      }
    } catch {
      // Fall back to memory mirror
    }
    return memoryMirror !== undefined ? memoryMirror : getDefault();
  }

  function write(next: T): T {
    // One check for every write (core/device-leaving.ts storageWriteRefused): the device is leaving this account,
    // or the key is held (another account's data under local mode, core/storage-hold.ts). Neither memory nor
    // storage changes.
    const ticket = deviceWriteTicket();
    if (storageWriteRefused(key, ticket)) return read();
    const serialized = JSON.stringify(next);
    memoryMirror = next;
    lastRaw = serialized;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, serialized);
      }
    } catch {
      // Ignore synchronous quota errors
    }
    const mirrored: Promise<void> = localStore()
      .then((store) => (deviceWriteRefused(ticket) ? undefined : store.setItem(key, serialized)))
      .catch(() => {})
      .finally(() => {
        pendingMirrorWrites.delete(mirrored);
      });
    pendingMirrorWrites.add(mirrored);
    bus.emit();
    return next;
  }

  async function hydrate(): Promise<T> {
    const ticket = deviceWriteTicket();
    try {
      const store = await localStore();
      const raw = await store.getItem(key);
      // Read before or during a leave: that copy belongs to the account that is leaving; never adopt it.
      if (raw !== null && !deviceWriteRefused(ticket)) {
        const value = parseRaw(raw);
        memoryMirror = value;
        lastRaw = raw;
        try {
          if (typeof localStorage !== 'undefined' && localStorage.getItem(key) === null) {
            localStorage.setItem(key, raw);
          }
        } catch {
          // Ignore sync mirror errors
        }
        bus.emit();
        return value;
      }
    } catch {
      // Ignore async hydration errors
    }
    return read();
  }

  createdStores.add({
    forget() {
      memoryMirror = undefined;
      lastRaw = null;
      bus.emit();
    },
  });

  return {
    key,
    read,
    write,
    hydrate,
    subscribe: bus.subscribe,
  };
}
