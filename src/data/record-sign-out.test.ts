import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';

import { recordOpKey } from '@/core/record-outbox';

import { accountWriteSignal, closeAccountWrites, reopenAccountWrites } from './account-writes';
import { clearLocalModeData, leaveDeviceSession } from './auth';
import { createMemoryLocalStore, localStore, setLocalStoreForTests } from './local-store';
import {
  clearRecordOutbox,
  pendingRecordOps,
  recordOutboxKey,
  saveOutboxStudyRecord,
  saveOutboxTrainingSet,
  recordOutboxEpoch,
  saveOutboxWeight,
} from './record-outbox';
import {
  countRecordPending,
  ensureRecordSignOutRegistered,
  flushRecordOutbox,
  settleAll,
  settleRecordOutbox,
} from './record-sign-out';
import { abortUiSaves, countUiSaves, settleUiSaves, trackUiSave } from './ui-saves';

/** Outbox changes by op key plus 1 per unreadable queue, through pendingRecordOps (what sign-out reads). */
async function outboxCount(userId: string | null): Promise<number> {
  const { keys, unknown } = await pendingRecordOps(userId);
  return keys.size + unknown;
}

/** Uploads that reached the "server" (not cancelled first), in order. */
const landed: string[] = [];
/** Uploads that left the client. */
const sent: string[] = [];
let gate: Promise<void> | null = null;

function fakeUpload(kind: string) {
  return async (record: { id: string }, signal?: AbortSignal) => {
    if (signal?.aborted) throw new Error('AbortError');
    sent.push(`${kind}:${record.id}`);
    if (gate) {
      await Promise.race([
        gate,
        new Promise<void>((resolve) => signal?.addEventListener('abort', () => resolve(), { once: true })),
      ]);
    }
    if (signal?.aborted) throw new Error('AbortError');
    landed.push(`${kind}:${record.id}`);
  };
}

jest.mock('./weights', () => ({ upsertWeightRecord: (...args: unknown[]) => uploads.weight(...(args as [never])) }));
jest.mock('./training', () => ({ upsertTrainingSet: (...args: unknown[]) => uploads.training(...(args as [never])) }));
jest.mock('./study', () => ({ upsertStudyRecord: (...args: unknown[]) => uploads.study(...(args as [never])) }));

const uploads = {
  weight: fakeUpload('weight'),
  training: fakeUpload('training'),
  study: fakeUpload('study'),
};

const user = 'user-a';
const day = { recordedAt: '2026-12-06T08:00:00.000Z', tz: 'UTC', localDay: '2026-12-06', updatedAt: '2026-12-06T08:00:00.000Z' };

async function queueThree(): Promise<void> {
  await saveOutboxWeight(user, { id: 'w-1', weightKg: 70.1, ...day });
  await saveOutboxTrainingSet(user, { id: 't-1', exercise: '深蹲', reps: 8, weightKg: 40, bandLevel: null, ...day });
  await saveOutboxStudyRecord(user, { id: 's-1', topic: '测试主题', durationMinutes: 30, note: null, ...day });
}

async function untilSent(count: number): Promise<void> {
  while (sent.length < count) await new Promise((resolve) => setTimeout(resolve, 1));
}

function hold(): () => void {
  let release: () => void = () => {};
  gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  return () => {
    gate = null;
    release();
  };
}

describe('flushRecordOutbox: abort and clear epoch', () => {
  beforeEach(() => {
    setLocalStoreForTests(createMemoryLocalStore());
    landed.length = 0;
    sent.length = 0;
    gate = null;
  });

  afterEach(() => {
    reopenAccountWrites();
    setLocalStoreForTests(null);
  });

  it('pushes each row once, in order, and empties the outbox', async () => {
    await queueThree();
    await flushRecordOutbox(user);
    expect(landed).toEqual(['weight:w-1', 'training:t-1', 'study:s-1']);
    await expect(outboxCount(user)).resolves.toBe(0);
  });

  it('abort cancels the row in flight and sends no further row; every row stays queued', async () => {
    await queueThree();
    const release = hold();
    const controller = new AbortController();
    const pushing = flushRecordOutbox(user, controller.signal);
    await untilSent(1);
    controller.abort();
    release();
    await pushing;
    expect(sent).toEqual(['weight:w-1']);
    expect(landed).toEqual([]);
    await expect(outboxCount(user)).resolves.toBe(3);
  });

  it('closing account writes (leaving the device) aborts a push that has no signal of its own', async () => {
    await queueThree();
    const release = hold();
    const pushing = flushRecordOutbox(user);
    await untilSent(1);
    closeAccountWrites();
    release();
    await pushing;
    await settleRecordOutbox();
    expect(sent).toEqual(['weight:w-1']);
    expect(landed).toEqual([]);
  });

  it('a clear (「仍然退出」) mid-push stops before the next row and does not bring the queue back', async () => {
    await queueThree();
    const release = hold();
    const pushing = flushRecordOutbox(user);
    await untilSent(1);
    await clearRecordOutbox(user);
    release();
    await pushing;
    // The row already on the wire reached the server before the clear (counts as synced); nothing after it.
    expect(sent).toEqual(['weight:w-1']);
    await expect(outboxCount(user)).resolves.toBe(0);
  });

  it('settleRecordOutbox resolves only after the running push has unwound', async () => {
    await queueThree();
    const release = hold();
    const controller = new AbortController();
    const pushing = flushRecordOutbox(user, controller.signal);
    let settled = false;
    void settleRecordOutbox().then(() => {
      settled = true;
    });
    await untilSent(1);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(settled).toBe(false);
    controller.abort();
    await pushing;
    await settleRecordOutbox();
    expect(settled).toBe(true);
    release();
  });
});

describe('leaving with a UI save still on the wire (B1): counted, never silently aborted', () => {
  const noopSignOut = async () => {};

  /** What the record store does for one save: tracked; a failure is queued in the outbox before it finishes. */
  function uiSave(id: string, upload: (signal: AbortSignal) => Promise<void>): Promise<void> {
    const startedAt = recordOutboxEpoch();
    return trackUiSave(recordOpKey('weight', id), async (signal) => {
      try {
        await upload(signal);
      } catch {
        await saveOutboxWeight(user, { id, weightKg: 72.4, ...day }, startedAt);
      }
    });
  }

  beforeEach(() => {
    setLocalStoreForTests(createMemoryLocalStore());
    ensureRecordSignOutRegistered();
    landed.length = 0;
    sent.length = 0;
    gate = null;
  });

  afterEach(async () => {
    abortUiSaves();
    await settleUiSaves();
    reopenAccountWrites();
    setLocalStoreForTests(null);
  });

  it('a save that finishes inside the budget lets sign-out go ahead', async () => {
    const release = hold();
    void uiSave('w-fast', fakeUpload('weight').bind(null, { id: 'w-fast' }) as never);
    const leaving = leaveDeviceSession(user, noopSignOut, { timeoutMs: 2_000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    release();
    await expect(leaving).resolves.toEqual({ status: 'signed-out' });
    expect(landed).toEqual(['weight:w-fast']);
  });

  it('a save still on the wire at the deadline is counted (N=1), not aborted, and N falls to 0 when it lands', async () => {
    const signals: AbortSignal[] = [];
    const wire = gateOf();
    void uiSave('w-slow', async (signal) => {
      signals.push(signal);
      await wire.promise;
    });
    await expect(leaveDeviceSession(user, noopSignOut, { timeoutMs: 40 })).resolves.toEqual({
      status: 'blocked',
      pending: 1,
    });
    expect(signals[0].aborted).toBe(false);
    expect(accountWriteSignal().aborted).toBe(false);
    expect(countUiSaves()).toBe(1);
    wire.open();
    await settleUiSaves();
    expect(countUiSaves()).toBe(0);
    await expect(outboxCount(user)).resolves.toBe(0);
    await expect(leaveDeviceSession(user, noopSignOut, { timeoutMs: 40 })).resolves.toEqual({ status: 'signed-out' });
  });

  it('a save that fails inside the budget moves to the record outbox and stays counted (blocked, N=1)', async () => {
    const wire = gateOf();
    void uiSave('w-fail', async () => {
      await wire.promise;
      throw new Error('503');
    });
    const leaving = leaveDeviceSession(user, noopSignOut, { timeoutMs: 2_000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    wire.open();
    await expect(leaving).resolves.toEqual({ status: 'blocked', pending: 1 });
    await expect(outboxCount(user)).resolves.toBe(1);
  });

  it('「仍然退出」 aborts the save, waits for it, and its failure is not queued as an orphan', async () => {
    const signals: AbortSignal[] = [];
    const wire = gateOf();
    void uiSave('w-discard', async (signal) => {
      signals.push(signal);
      await Promise.race([wire.promise, new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('AbortError'))))]);
    });
    await expect(leaveDeviceSession(user, noopSignOut, { timeoutMs: 40 })).resolves.toMatchObject({ status: 'blocked' });
    await expect(leaveDeviceSession(user, noopSignOut, { discardPending: true })).resolves.toEqual({ status: 'signed-out' });
    expect(signals[0].aborted).toBe(true);
    expect(countUiSaves()).toBe(0);
    await expect(outboxCount(user)).resolves.toBe(0);
  });

  it('a save that starts after the leave began is refused up front and its enqueue dropped', async () => {
    closeAccountWrites();
    let aborted: boolean | null = null;
    await uiSave('w-late', async (signal) => {
      aborted = signal.aborted;
      throw new Error('AbortError');
    });
    expect(aborted).toBe(true);
    reopenAccountWrites();
    await expect(outboxCount(user)).resolves.toBe(0);
  });

  it('no session id at sign-out (expired): a save on the wire blocks the leave, and when it fails it lands in its OWN account\'s outbox, never lost, never in another key', async () => {
    // The save was started by user-a (owner captured at save start, as in use-optimistic-record-store); user-b has a queue of their own.
    const other = 'user-b';
    await saveOutboxWeight(other, { id: 'w-b', weightKg: 60, ...day });
    const signals: AbortSignal[] = [];
    const wire = gateOf();
    void uiSave('w-null-fail', async (signal) => {
      signals.push(signal);
      await wire.promise;
      throw new Error('503');
    });
    const authSignOut = jest.fn(async () => undefined);

    // With no user id nothing can be pushed and no outbox counts, but the save on the wire still does: sign-out does not proceed or abort it.
    await expect(leaveDeviceSession(null, authSignOut)).resolves.toEqual({ status: 'blocked', pending: 1 });
    expect(authSignOut).not.toHaveBeenCalled();
    expect(signals[0].aborted).toBe(false);
    expect(accountWriteSignal().aborted).toBe(false);

    // The save fails after the session is gone: it is queued under the account that made it.
    wire.open();
    await settleUiSaves();
    const store = await localStore();
    const outboxKeys = (await store.getAllKeys()).filter((key) => key.startsWith('viastela.record-outbox')).sort();
    expect(outboxKeys).toEqual([recordOutboxKey(user), recordOutboxKey(other)].sort());
    await expect(outboxCount(user)).resolves.toBe(1);
    await expect(outboxCount(other)).resolves.toBe(1);

    // Still no user id: the queued changes are not counted (nothing is deleted), so sign-out goes ahead and keeps every queue.
    await expect(leaveDeviceSession(null, authSignOut)).resolves.toEqual({ status: 'signed-out' });
    expect(authSignOut).toHaveBeenCalledTimes(1);
    expect((await store.getAllKeys()).filter((key) => key.startsWith('viastela.record-outbox')).sort()).toEqual(outboxKeys);
  });

  it('no session id: 「仍然退出」 aborts the saves but deletes no record outbox; with a user id only that account\'s goes', async () => {
    const other = 'user-b';
    await saveOutboxWeight(user, { id: 'w-a', weightKg: 70, ...day });
    await saveOutboxTrainingSet(other, { id: 't-b', exercise: '深蹲', reps: 8, weightKg: 40, bandLevel: null, ...day });
    const signals: AbortSignal[] = [];
    const wire = gateOf();
    void uiSave('w-discard-null', async (signal) => {
      signals.push(signal);
      await Promise.race([wire.promise, new Promise((_r, reject) => signal.addEventListener('abort', () => reject(new Error('AbortError'))))]);
    });
    const store = await localStore();
    const outboxKeys = async () => (await store.getAllKeys()).filter((key) => key.startsWith('viastela.record-outbox')).sort();

    await expect(leaveDeviceSession(null, async () => undefined, { discardPending: true })).resolves.toEqual({ status: 'signed-out' });
    expect(signals[0].aborted).toBe(true);
    expect(await outboxKeys()).toEqual([recordOutboxKey(user), recordOutboxKey(other)].sort());
    await expect(outboxCount(user)).resolves.toBe(1);
    await expect(outboxCount(other)).resolves.toBe(1);

    // A normal sign-out of user-a (discard or not) drops only user-a's queue.
    await expect(leaveDeviceSession(user, async () => undefined, { discardPending: true })).resolves.toEqual({ status: 'signed-out' });
    expect(await outboxKeys()).toEqual([recordOutboxKey(other)]);
  });

  it('no session id with only a queue (no save on the wire): N is 0, sign-out goes ahead, no outbox is deleted', async () => {
    await saveOutboxWeight(user, { id: 'w-a', weightKg: 70, ...day });
    await saveOutboxWeight('user-b', { id: 'w-b', weightKg: 60, ...day });
    await expect(countRecordPending(null)).resolves.toBe(0);
    await expect(leaveDeviceSession(null, async () => undefined)).resolves.toEqual({ status: 'signed-out' });
    await expect(outboxCount(user)).resolves.toBe(1);
    await expect(outboxCount('user-b')).resolves.toBe(1);
  });

  it('clearAllRecordOutboxes (clearLocalModeData, dev-only) is the one wipe of every account\'s outbox', async () => {
    await saveOutboxWeight(user, { id: 'w-a', weightKg: 70, ...day });
    await saveOutboxWeight('user-b', { id: 'w-b', weightKg: 60, ...day });
    await clearLocalModeData();
    const store = await localStore();
    expect((await store.getAllKeys()).filter((key) => key.startsWith('viastela.record-outbox'))).toEqual([]);
  });
});

describe('N counts each change once (outbox + UI saves, by op id)', () => {
  const weight = { id: 'w-1', weightKg: 70.1, ...day };

  beforeEach(() => {
    setLocalStoreForTests(createMemoryLocalStore());
  });

  afterEach(async () => {
    abortUiSaves();
    await settleUiSaves();
    setLocalStoreForTests(null);
  });

  it('(a) the same change in the outbox and still tracked as a UI save counts once', async () => {
    const wire = gateOf();
    // The failed save is queued, but its UI save has not finished yet (and a retry of a queued row looks the same).
    await saveOutboxWeight(user, weight);
    void trackUiSave(recordOpKey('weight', 'w-1'), async () => wire.promise);
    await expect(outboxCount(user)).resolves.toBe(1);
    expect(countUiSaves()).toBe(1);
    await expect(countRecordPending(user)).resolves.toBe(1);
    await expect(countRecordPending(null)).resolves.toBe(1);
    wire.open();
  });

  it('(a) a different change on the wire still adds, and the same id of another kind is another change', async () => {
    const wire = gateOf();
    await saveOutboxWeight(user, weight);
    void trackUiSave(recordOpKey('weight', 'w-1'), async () => wire.promise);
    void trackUiSave(recordOpKey('weight', 'w-2'), async () => wire.promise);
    void trackUiSave(recordOpKey('study', 'w-1'), async () => wire.promise);
    await expect(countRecordPending(user)).resolves.toBe(3);
    wire.open();
  });

  it('(b) a change only in the outbox, or only on the wire, counts 1', async () => {
    await saveOutboxWeight(user, weight);
    await expect(countRecordPending(user)).resolves.toBe(1);
    await clearRecordOutbox(user);
    await expect(countRecordPending(user)).resolves.toBe(0);
    const wire = gateOf();
    void trackUiSave(recordOpKey('weight', 'w-1'), async () => wire.promise);
    await expect(countRecordPending(user)).resolves.toBe(1);
    wire.open();
  });

  it('(c) an unreadable queue counts 1, never 0, and is added to what can be matched', async () => {
    const store = createMemoryLocalStore();
    setLocalStoreForTests(store);
    await store.setItem(`viastela.record-outbox.v1.${user}`, '{not json');
    await expect(countRecordPending(user)).resolves.toBe(1);
    const wire = gateOf();
    void trackUiSave(recordOpKey('weight', 'w-1'), async () => wire.promise);
    await expect(countRecordPending(user)).resolves.toBe(2);
    wire.open();
  });

  it('(c) a storage that throws counts 1 for a user; with no user id nothing is read, so 0', async () => {
    const store = createMemoryLocalStore();
    setLocalStoreForTests({
      ...store,
      getItem: async () => {
        throw new Error('storage down');
      },
      getAllKeys: async () => {
        throw new Error('storage down');
      },
    });
    await expect(countRecordPending(user)).resolves.toBe(1);
    await expect(countRecordPending(null)).resolves.toBe(0);
  });

  it.each(['{}', 'null', '[]', '123', '"x"', '{"weights":{}}'])('(d) valid JSON %s that is not a queue counts 1', async (raw) => {
    const store = createMemoryLocalStore();
    setLocalStoreForTests(store);
    await store.setItem(`viastela.record-outbox.v1.${user}`, raw);
    await expect(countRecordPending(user)).resolves.toBe(1);
    // No user id: sign-out deletes no outbox, so an unreadable one is not counted either.
    await expect(countRecordPending(null)).resolves.toBe(0);
  });

  it('through sign-out: a save that failed (queued, still tracked) blocks with N = 1, not 2', async () => {
    ensureRecordSignOutRegistered();
    const wire = gateOf();
    await saveOutboxWeight(user, weight);
    void trackUiSave(recordOpKey('weight', 'w-1'), async () => wire.promise);
    await expect(leaveDeviceSession(user, async () => {}, { timeoutMs: 40 })).resolves.toEqual({
      status: 'blocked',
      pending: 1,
    });
    wire.open();
  });
});

function gateOf(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('merged flush (settleAll): one failing part does not drop the others', () => {
  it('waits for every part even after one has failed, then passes the first failure on', async () => {
    const late = gateOf();
    let lateDone = false;
    let settled = false;
    const run = settleAll([
      Promise.reject(new Error('outbox push failed')),
      late.promise.then(() => {
        lateDone = true;
      }),
    ]).finally(() => {
      settled = true;
    });
    run.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    late.open();
    await expect(run).rejects.toThrow('outbox push failed');
    expect(lateDone).toBe(true);
  });

  it('resolves when every part succeeds', async () => {
    await expect(settleAll([Promise.resolve(), Promise.resolve(1)])).resolves.toBeUndefined();
  });

  it('through the registered source: a UI save still on the wire is waited for by the pre-sign-out push', async () => {
    setLocalStoreForTests(createMemoryLocalStore());
    ensureRecordSignOutRegistered();
    const wire = gateOf();
    void trackUiSave(recordOpKey('weight', 'w-merged'), async () => wire.promise);
    const leaving = leaveDeviceSession(user, async () => undefined, { timeoutMs: 2_000 });
    await new Promise((resolve) => setTimeout(resolve, 20));
    wire.open();
    await expect(leaving).resolves.toEqual({ status: 'signed-out' });
    setLocalStoreForTests(null);
  });
});
