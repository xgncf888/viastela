import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';

import { closeAccountWrites, reopenAccountWrites } from './account-writes';
import { createMemoryLocalStore, setLocalStoreForTests } from './local-store';
import {
  clearRecordOutbox,
  pendingRecordOps,
  readRecordOutbox,
  recordOutboxEpoch,
  removeOutboxStudyRecord,
  removeOutboxTrainingSet,
  removeOutboxWeight,
  saveOutboxStudyRecord,
  saveOutboxTrainingSet,
  saveOutboxWeight,
  subscribeRecordOutbox,
} from './record-outbox';

/** Outbox changes by op key plus 1 per unreadable queue, through pendingRecordOps (what sign-out reads). */
async function outboxCount(userId: string | null): Promise<number> {
  const { keys, unknown } = await pendingRecordOps(userId);
  return keys.size + unknown;
}

describe('data/record-outbox', () => {
  beforeEach(() => {
    setLocalStoreForTests(createMemoryLocalStore());
  });

  afterEach(() => {
    setLocalStoreForTests(null);
  });

  it('isolates outbox entries by userId and cleans up on clearRecordOutbox', async () => {
    const weight = {
      id: 'w-1',
      weightKg: 74.2,
      recordedAt: '2026-10-31T08:00:00.000Z',
      tz: 'Asia/Singapore',
      localDay: '2026-10-31',
      updatedAt: '2026-10-31T08:00:00.000Z',
    };
    const set = {
      id: 't-1',
      exercise: '哑铃卧推',
      reps: 10,
      weightKg: 30,
      bandLevel: null,
      recordedAt: '2026-10-31T08:10:00.000Z',
      tz: 'Asia/Singapore',
      localDay: '2026-10-31',
      updatedAt: '2026-10-31T08:10:00.000Z',
    };
    const study = {
      id: 's-1',
      topic: 'System Design',
      durationMinutes: 30,
      note: null,
      recordedAt: '2026-10-31T08:30:00.000Z',
      tz: 'Asia/Singapore',
      localDay: '2026-10-31',
      updatedAt: '2026-10-31T08:30:00.000Z',
    };

    await saveOutboxWeight('user-a', weight);
    await saveOutboxTrainingSet('user-a', set);
    await saveOutboxStudyRecord('user-b', study);

    const outboxA = await readRecordOutbox('user-a');
    expect(outboxA.weights).toEqual([weight]);
    expect(outboxA.trainingSets).toEqual([set]);
    expect(outboxA.studyRecords).toEqual([]);

    const outboxB = await readRecordOutbox('user-b');
    expect(outboxB.studyRecords).toEqual([study]);

    await removeOutboxWeight('user-a', 'w-1');
    await removeOutboxTrainingSet('user-a', 't-1');
    expect(await readRecordOutbox('user-a')).toEqual({
      weights: [],
      trainingSets: [],
      studyRecords: [],
    });

    await clearRecordOutbox('user-b');
    expect((await readRecordOutbox('user-b')).studyRecords).toEqual([]);

    await saveOutboxStudyRecord('user-c', study);
    await removeOutboxStudyRecord('user-c', 's-1');
    expect((await readRecordOutbox('user-c')).studyRecords).toEqual([]);
  });

  it('counts what sign-out would drop: one user, or every user when there is no session', async () => {
    const weight = (id: string) => ({
      id,
      weightKg: 70,
      recordedAt: '2026-12-06T08:00:00.000Z',
      tz: 'Asia/Singapore',
      localDay: '2026-12-06',
      updatedAt: '2026-12-06T08:00:00.000Z',
    });
    const changes: number[] = [];
    const unsubscribe = subscribeRecordOutbox(() => changes.push(1));
    await saveOutboxWeight('user-a', weight('w-a1'));
    await saveOutboxWeight('user-a', weight('w-a2'));
    await saveOutboxWeight('user-b', weight('w-b1'));
    expect(await outboxCount('user-a')).toBe(2);
    expect(await outboxCount('user-b')).toBe(1);
    expect(await outboxCount('user-c')).toBe(0);
    // No user id reads no outbox (sign-out with no user id deletes none, so it counts none).
    expect(await outboxCount(null)).toBe(0);
    expect(changes.length).toBeGreaterThanOrEqual(3);
    await clearRecordOutbox('user-a');
    expect(await outboxCount('user-a')).toBe(0);
    expect(await outboxCount('user-b')).toBe(1);
    unsubscribe();
  });

  it('a removal that started before sign-out cleared the outbox does not write rows back', async () => {
    const weight = (id: string) => ({
      id,
      weightKg: 70,
      recordedAt: '2026-12-06T08:00:00.000Z',
      tz: 'Asia/Singapore',
      localDay: '2026-12-06',
      updatedAt: '2026-12-06T08:00:00.000Z',
    });
    await saveOutboxWeight('user-a', weight('w-1'));
    await saveOutboxWeight('user-a', weight('w-2'));
    const removing = removeOutboxWeight('user-a', 'w-1');
    await clearRecordOutbox('user-a');
    await removing;
    expect(await outboxCount('user-a')).toBe(0);
  });
  describe('late enqueue is dropped, never written', () => {
    const day = {
      recordedAt: '2026-12-06T08:00:00.000Z',
      tz: 'UTC',
      localDay: '2026-12-06',
      updatedAt: '2026-12-06T08:00:00.000Z',
    };
    const weight = { id: 'w-late', weightKg: 70.5, ...day };

    afterEach(() => reopenAccountWrites());

    it('while the device is leaving (account writes closed)', async () => {
      closeAccountWrites();
      await saveOutboxWeight('user-a', weight);
      await saveOutboxTrainingSet('user-a', { id: 't', exercise: '深蹲', reps: 5, weightKg: 20, bandLevel: null, ...day });
      await saveOutboxStudyRecord('user-a', { id: 's', topic: '测试', durationMinutes: 10, note: null, ...day });
      reopenAccountWrites();
      await expect(outboxCount('user-a')).resolves.toBe(0);
    });

    it('when the outbox was cleared after the save started (epoch changed)', async () => {
      const startedAt = recordOutboxEpoch();
      await clearRecordOutbox('user-a');
      await saveOutboxWeight('user-a', weight, startedAt);
      await expect(outboxCount('user-a')).resolves.toBe(0);
    });

    it('a normal enqueue (same epoch, device not leaving) is written', async () => {
      await saveOutboxWeight('user-a', weight, recordOutboxEpoch());
      await expect(outboxCount('user-a')).resolves.toBe(1);
    });
  });
});
