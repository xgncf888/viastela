import { RECORD_DELETED, weightSaveOutcome } from '@/core/weight-write';

import { accountWriteSignal, anySignal } from './account-writes';
import { registerSignOutPending } from './auth';
import {
  clearRecordOutbox,
  countRecordOutbox,
  readRecordOutbox,
  recordOutboxEpoch,
  removeOutboxStudyRecord,
  removeOutboxTrainingSet,
  removeOutboxWeight,
  subscribeRecordOutbox,
} from './record-outbox';
import { upsertStudyRecord } from './study';
import { upsertTrainingSet } from './training';
import { abortUiSaves, countUiSaves, settleUiSaves, subscribeUiSaves } from './ui-saves';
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

/** Lets 「退出登录」 push the record outbox before signing out and block when it cannot. */
export function ensureRecordSignOutRegistered(): void {
  if (registered) return;
  registered = true;
  registerSignOutPending({
    pendingCount: countRecordOutbox,
    flush: flushRecordOutbox,
    settle: settleRecordOutbox,
    discard: (userId) => (userId ? clearRecordOutbox(userId) : clearRecordOutbox()),
    subscribe: subscribeRecordOutbox,
  });
  // UI saves still on the wire (shown as 「已记」, not yet in the cloud and not yet in the outbox). The push
  // phase only waits for them, inside the same budget; one still running at the deadline stays in N and the
  // dialog. Only discard (or leaving with N = 0) aborts them. A failed save is queued in the record outbox
  // before it counts as finished, and that count takes over.
  registerSignOutPending({
    pendingCount: async () => countUiSaves(),
    flush: async () => {
      await settleUiSaves();
    },
    settle: settleUiSaves,
    discard: async () => {
      abortUiSaves();
    },
    subscribe: subscribeUiSaves,
  });
}
