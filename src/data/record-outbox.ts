import {
  EMPTY_OUTBOX,
  parseOutboxJson,
  removeOutboxItem,
  upsertOutboxItem,
  type OutboxSnapshot,
} from '@/core/record-outbox';
import type { StudyRecord } from '@/core/study';
import type { TrainingSet } from '@/core/training';
import type { WeightRecord } from '@/core/weight-stats';

import { accountWritesClosed } from './account-writes';
import { localStore } from './local-store';
import { createPersistedStoreBus, type PersistedStoreListener } from './persisted-store';

export type { OutboxSnapshot } from '@/core/record-outbox';

const PREFIX = 'viastela.record-outbox.v1.';
const bus = createPersistedStoreBus();
/** Bumped by `clearRecordOutbox`, so a read-modify-write that started before sign-out cannot write rows back. */
let clearEpoch = 0;

/** Fires after any outbox write or clear. The sign-out dialog uses it for a live count. */
export function subscribeRecordOutbox(listener: PersistedStoreListener): () => void {
  return bus.subscribe(listener);
}

export function recordOutboxKey(userId: string): string {
  if (userId.trim().length === 0) throw new Error('userId is required');
  return `${PREFIX}${userId}`;
}

export async function readRecordOutbox(userId: string): Promise<OutboxSnapshot> {
  if (userId.trim().length === 0) return EMPTY_OUTBOX;
  try {
    const store = await localStore();
    const raw = await store.getItem(recordOutboxKey(userId));
    return parseOutboxJson(raw);
  } catch {
    return EMPTY_OUTBOX;
  }
}

async function writeRecordOutbox(userId: string, snapshot: OutboxSnapshot): Promise<void> {
  if (userId.trim().length === 0) return;
  try {
    const store = await localStore();
    const isEmpty =
      snapshot.weights.length === 0 &&
      snapshot.trainingSets.length === 0 &&
      snapshot.studyRecords.length === 0;
    if (isEmpty) {
      await store.removeItem(recordOutboxKey(userId));
    } else {
      await store.setItem(recordOutboxKey(userId), JSON.stringify(snapshot));
    }
  } catch {
    // Storage write failures must not crash the UI.
  }
  bus.emit();
}

async function mutateRecordOutbox(
  userId: string,
  next: (current: OutboxSnapshot) => OutboxSnapshot,
  admit: () => boolean = () => true,
): Promise<void> {
  const epoch = clearEpoch;
  if (!admit()) return;
  const current = await readRecordOutbox(userId);
  if (epoch !== clearEpoch || !admit()) return;
  await writeRecordOutbox(userId, next(current));
}

/**
 * A late enqueue is dropped, never written: once the device is leaving (`closeAccountWrites`), or when the
 * outbox was cleared since the save started (`startedAtEpoch`). That closes the orphan window after 「仍然退出」.
 */
function enqueueAllowed(startedAtEpoch: number | undefined): () => boolean {
  return () => !accountWritesClosed() && (startedAtEpoch === undefined || startedAtEpoch === clearEpoch);
}

function snapshotSize(snapshot: OutboxSnapshot): number {
  return snapshot.weights.length + snapshot.trainingSets.length + snapshot.studyRecords.length;
}

/**
 * Records that failed to save for a network reason and would be dropped by sign-out.
 * `null` (no live session) counts every account's outbox, because that sign-out clears all of them.
 */
export async function countRecordOutbox(userId: string | null): Promise<number> {
  if (userId) return snapshotSize(await readRecordOutbox(userId));
  try {
    const store = await localStore();
    const keys = (await store.getAllKeys()).filter((key) => key.startsWith(PREFIX));
    const sizes = await Promise.all(keys.map(async (key) => snapshotSize(parseOutboxJson(await store.getItem(key)))));
    return sizes.reduce((sum, value) => sum + value, 0);
  } catch {
    return 0;
  }
}

export async function saveOutboxWeight(userId: string, record: WeightRecord, startedAtEpoch?: number): Promise<void> {
  await mutateRecordOutbox(
    userId,
    (current) => ({
      ...current,
      weights: upsertOutboxItem(current.weights, record),
    }),
    enqueueAllowed(startedAtEpoch),
  );
}

export async function removeOutboxWeight(userId: string, id: string): Promise<void> {
  await mutateRecordOutbox(userId, (current) => ({
    ...current,
    weights: removeOutboxItem(current.weights, id),
  }));
}

export async function saveOutboxTrainingSet(userId: string, set: TrainingSet, startedAtEpoch?: number): Promise<void> {
  await mutateRecordOutbox(
    userId,
    (current) => ({
      ...current,
      trainingSets: upsertOutboxItem(current.trainingSets, set),
    }),
    enqueueAllowed(startedAtEpoch),
  );
}

export async function removeOutboxTrainingSet(userId: string, id: string): Promise<void> {
  await mutateRecordOutbox(userId, (current) => ({
    ...current,
    trainingSets: removeOutboxItem(current.trainingSets, id),
  }));
}

export async function saveOutboxStudyRecord(userId: string, record: StudyRecord, startedAtEpoch?: number): Promise<void> {
  await mutateRecordOutbox(
    userId,
    (current) => ({
      ...current,
      studyRecords: upsertOutboxItem(current.studyRecords, record),
    }),
    enqueueAllowed(startedAtEpoch),
  );
}

export async function removeOutboxStudyRecord(userId: string, id: string): Promise<void> {
  await mutateRecordOutbox(userId, (current) => ({
    ...current,
    studyRecords: removeOutboxItem(current.studyRecords, id),
  }));
}

/** Bumped by every clear; a push that started before a clear must stop. */
export function recordOutboxEpoch(): number {
  return clearEpoch;
}

export async function clearRecordOutbox(userId?: string): Promise<void> {
  clearEpoch += 1;
  try {
    const store = await localStore();
    if (userId === undefined) {
      const keys = await store.getAllKeys();
      await Promise.all(keys.filter((key) => key.startsWith(PREFIX)).map((key) => store.removeItem(key)));
      return;
    }
    if (userId.trim().length === 0) return;
    await store.removeItem(recordOutboxKey(userId));
  } catch {
    // Ignore storage clear errors during sign-out.
  } finally {
    bus.emit();
  }
}
