/**
 * One rule for sign-out (Mason's P0 follow-up): the device stops persisting account data the moment its cleanup
 * begins, and the person reaches /login only once that cleanup has finished.
 *
 * While the device is leaving (or the cleanup failed and is waiting for 「重试」 or the next start), these writes
 * are dropped instead of stored: persisted-store writes (memory, localStorage and the local-store mirror),
 * writeStoredOwner (both paths) and every outbox write (Studio and record). A write that started before the leave
 * and lands after it (a slow local-store mirror, an owner write held on a slow store) is dropped too: a write takes a
 * ticket when it starts and is refused when a leave began since, even if that leave has already finished.
 * Removals are never refused: they are the cleanup.
 *
 * The owner guard's write hold (core/storage-hold.ts: another account's Studio data under local mode) is the other
 * reason a write is dropped. storageWriteRefused is the one check every write function asks; both reasons leave
 * memory and storage unchanged. Pure core module: persisted-store, studio-sync, record-outbox, auth and the knowledge
 * graph all read it.
 */
import { isStorageKeyHeld } from './storage-hold';

export type DeviceLeavingState = 'idle' | 'leaving' | 'failed';

let state: DeviceLeavingState = 'idle';
let generation = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

/** Cleanup begins: from here on nothing of the account is stored on this device. */
export function beginDeviceLeaving(): void {
  generation += 1;
  state = 'leaving';
  emit();
}

/** The cleanup threw or left account data behind: stay closed until 「重试」 or the next start finishes it. */
export function failDeviceLeaving(): void {
  state = 'failed';
  emit();
}

/** The cleanup finished: writes are stored again (a write that started during the leave still is not). */
export function endDeviceLeaving(): void {
  state = 'idle';
  emit();
}

export function deviceLeavingState(): DeviceLeavingState {
  return state;
}

export function isDeviceLeaving(): boolean {
  return state !== 'idle';
}

/** Taken when a write starts. Pass it to `deviceWriteRefused` before each storage step of that write. */
export function deviceWriteTicket(): number {
  return generation;
}

/** True when the write that took `ticket` must not be stored: the device is leaving, or a leave began since. */
export function deviceWriteRefused(ticket: number): boolean {
  return state !== 'idle' || ticket !== generation;
}

export function subscribeDeviceLeaving(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The one write check (inside persisted-store.write, writeKnowledgeGraphState, writeStoredOwner and the outbox
 * writes): refused while the device is leaving or since a leave began after the ticket was taken, or while the key
 * is held by the owner guard. Removals never ask: they are the cleanup.
 */
export function storageWriteRefused(key: string, ticket: number): boolean {
  return deviceWriteRefused(ticket) || isStorageKeyHeld(key);
}
