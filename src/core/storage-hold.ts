/**
 * Storage keys the app must not write right now. Set by the Studio owner guard (data/studio-sync.ts) while local mode
 * runs on a device whose Studio data belongs to an account (owner = that account, no session): those stores stay
 * exactly as the account left them, so nothing local mixes into them. The persisted stores and the knowledge graph
 * check this before every write. Pure module, no imports.
 */
let heldKeys: ReadonlySet<string> = new Set();

export function holdStorageKeys(keys: Iterable<string> | null): void {
  heldKeys = new Set(keys ?? []);
}

export function isStorageKeyHeld(key: string): boolean {
  return heldKeys.has(key);
}
