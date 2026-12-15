import { RECORD_DELETED, weightSaveOutcome } from '@/core/weight-write';

import { accountWriteSignal, anySignal } from './account-writes';
import { registerSignOutPending } from './auth';
import {
  clearRecordOutbox,
  pendingRecordOps,
  readRecordOutbox,
  recordOutboxEpoch,
  removeOutboxStudyRecord,
  removeOutboxTrainingSet,
  removeOutboxWeight,
  subscribeRecordOutbox,
} from './record-outbox';
import { upsertStudyRecord } from './study';
import { upsertTrainingSet } from './training';
import { abortUiSaves, settleUiSaves, subscribeUiSaves, uiSaveKeys } from './ui-saves';
import { upsertWeightRecord } from './weights';

/** One upload attempt. Saved (or already deleted in the cloud) leaves the outbox; anything else stays. */
async function pushOnce(upload: () => Promise<void>, drop: () => Promise<void>): Promise<void> {
  try {
    await upload();
  } catch (error) {
    if (weightSaveOutcome(error) !== RECORD_DELETED) return;
  }
  await drop();
}

let inFlight: Promise<void> = Promise.resolve();

/**
 * Pushes weight / training / study rows that failed to save for a network reason (the record outbox),
 * once each, in order. Sequential on purpose: each removal is a read-modify-write of one storage key.
 *
 * Every request carries `signal` (and the account-write switch). Before each row it stops when the push
 * was aborted or the outbox was cleared since it started, so no row is sent after 「仍然退出」.
 */
export async function flushRecordOutbox(userId: string, signal?: AbortSignal): Promise<void> {
  const run = (async () => {
    const epoch = recordOutboxEpoch();
    const stop = anySignal(signal, accountWriteSignal());
    const outbox = await readRecordOutbox(userId);
    const halted = () => stop.aborted || epoch !== recordOutboxEpoch();
    const steps: (() => Promise<void>)[] = [
      ...outbox.weights.map((record) => () =>
        pushOnce(() => upsertWeightRecord(record, stop), () => removeOutboxWeight(userId, record.id)),
      ),
      ...outbox.trainingSets.map((set) => () =>
        pushOnce(() => upsertTrainingSet(set, stop), () => removeOutboxTrainingSet(userId, set.id)),
      ),
      ...outbox.studyRecords.map((record) => () =>
        pushOnce(() => upsertStudyRecord(record, stop), () => removeOutboxStudyRecord(userId, record.id)),
      ),
    ];
    for (const step of steps) {
      if (halted()) return;
      await step();
    }
  })();
  inFlight = inFlight.then(() => run.catch(() => undefined));
  await run;
}

/** Resolves once no record push started so far is still running. */
export function settleRecordOutbox(): Promise<void> {
  return inFlight;
}

let registered = false;

/**
 * The merged flush: every part runs to the end even when another fails (a failing outbox push must not cut the
 * wait for UI saves short), then the first failure is passed on.
 */
export async function settleAll(parts: readonly Promise<unknown>[]): Promise<void> {
  const failed = (await Promise.allSettled(parts)).find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

/**
 * Unsynced record changes, each counted once by op key. A change can be in both places at the same time (a
 * failed save is queued in the outbox before its UI save finishes; a retry of a queued row is on the wire
 * while the row is still queued), and adding the two counts would show it twice. A queue that cannot be read
 * adds 1 (never 0); it cannot be matched to a save, so it is not de-duplicated. With no user id (expired
 * session) the outbox part is 0, because that sign-out deletes no outbox; saves still on the wire count.
 */
export async function countRecordPending(userId: string | null): Promise<number> {
  // UI saves first, then the outbox: a save moves to the outbox before it leaves the UI set, so reading in
  // this order never sees it in neither.
  const keys = uiSaveKeys();
  const outbox = await pendingRecordOps(userId);
  for (const key of outbox.keys) keys.add(key);
  return keys.size + outbox.unknown;
}

/** Lets 「退出登录」 push the record outbox before signing out and block when it cannot. */
export function ensureRecordSignOutRegistered(): void {
  if (registered) return;
  registered = true;
  // One source for both, so N counts by op id. The outbox is pushed; UI saves still on the wire (shown as
  // 「已记」, not yet in the cloud and not yet in the outbox) are only waited for, inside the same budget; one
  // still running at the deadline stays in N and the dialog. Only discard (or leaving with N = 0) aborts them.
  // A failed save is queued in the record outbox before it counts as finished.
  registerSignOutPending({
    pendingCount: countRecordPending,
    flush: async (userId, signal) => {
      await settleAll([flushRecordOutbox(userId, signal), settleUiSaves()]);
    },
    settle: async () => {
      await Promise.all([settleRecordOutbox(), settleUiSaves()]);
    },
    discard: async (userId) => {
      abortUiSaves();
      // No user id (expired session): the saves are aborted, but no outbox is deleted.
      if (userId) await clearRecordOutbox(userId);
    },
    subscribe: (listener) => {
      const offOutbox = subscribeRecordOutbox(listener);
      const offSaves = subscribeUiSaves(listener);
      return () => {
        offOutbox();
        offSaves();
      };
    },
  });
}
