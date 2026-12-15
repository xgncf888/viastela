import { afterEach, describe, expect, it } from '@jest/globals';

import { closeAccountWrites, reopenAccountWrites } from './account-writes';
import { abortUiSaves, countUiSaves, settleUiSaves, subscribeUiSaves, trackUiSave, uiSaveKeys } from './ui-saves';

function gate(): { promise: Promise<void>; open: () => void } {
  let open: () => void = () => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

describe('data/ui-saves: in-flight UI saves are tracked', () => {
  afterEach(async () => {
    abortUiSaves();
    await settleUiSaves();
    reopenAccountWrites();
  });

  it('counts a save from the moment it starts until it settles, and never rejects', async () => {
    const hold = gate();
    const saving = trackUiSave('weight:w', async () => hold.promise);
    expect(countUiSaves()).toBe(1);
    hold.open();
    await saving;
    expect(countUiSaves()).toBe(0);

    await expect(
      trackUiSave('weight:w', async () => {
        throw new Error('boom');
      }),
    ).resolves.toBeUndefined();
    expect(countUiSaves()).toBe(0);
    await expect(trackUiSave('weight:w', () => { throw new Error('sync boom'); })).resolves.toBeUndefined();
    expect(countUiSaves()).toBe(0);
  });

  it('counts distinct changes: two saves of one record count once, and uiSaveKeys lists them', async () => {
    const first = gate();
    const second = gate();
    const third = gate();
    void trackUiSave('weight:w', async () => first.promise);
    void trackUiSave('weight:w', async () => second.promise);
    void trackUiSave('study:w', async () => third.promise);
    expect(countUiSaves()).toBe(2);
    expect([...uiSaveKeys()].sort()).toEqual(['study:w', 'weight:w']);
    first.open();
    second.open();
    third.open();
    await settleUiSaves();
    expect(countUiSaves()).toBe(0);
  });

  it('settleUiSaves waits for every save, including one started meanwhile', async () => {
    const first = gate();
    const second = gate();
    void trackUiSave('weight:w', async () => first.promise);
    let settled = false;
    const waiting = settleUiSaves().then(() => {
      settled = true;
    });
    void trackUiSave('weight:w2', async () => second.promise);
    first.open();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(settled).toBe(false);
    second.open();
    await waiting;
    expect(settled).toBe(true);
  });

  it('only abortUiSaves (or closing account writes) aborts a save; waiting never does', async () => {
    const signals: AbortSignal[] = [];
    const hold = gate();
    void trackUiSave('weight:w', async (signal) => {
      signals.push(signal);
      await hold.promise;
    });
    void settleUiSaves();
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(signals[0].aborted).toBe(false);
    abortUiSaves();
    expect(signals[0].aborted).toBe(true);
    hold.open();
    await settleUiSaves();

    const second: AbortSignal[] = [];
    const hold2 = gate();
    void trackUiSave('weight:w', async (signal) => {
      second.push(signal);
      await hold2.promise;
    });
    closeAccountWrites();
    expect(second[0].aborted).toBe(true);
    hold2.open();
  });

  it('a save that starts while the device is leaving starts already aborted', async () => {
    closeAccountWrites();
    let aborted: boolean | null = null;
    await trackUiSave('weight:w', async (signal) => {
      aborted = signal.aborted;
    });
    expect(aborted).toBe(true);
  });

  it('notifies subscribers on start and finish, so the dialog count is live', async () => {
    let calls = 0;
    const unsubscribe = subscribeUiSaves(() => {
      calls += 1;
    });
    await trackUiSave('weight:w', async () => {});
    expect(calls).toBe(2);
    unsubscribe();
    await trackUiSave('weight:w', async () => {});
    expect(calls).toBe(2);
  });
});
