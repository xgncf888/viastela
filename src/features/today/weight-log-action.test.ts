import { describe, expect, it } from '@jest/globals';

import type { WeightRecord } from '@/core/weight-stats';
import { weightLogAction } from '@/features/today/weight-log-action';

type StoredRow = WeightRecord & { deletedAt: string | null };

function stored(id: string, day: string, weightKg: number, deletedAt: string | null = null): StoredRow {
  const recordedAt = `${day}T08:15:00.000Z`;
  return { id, weightKg, recordedAt, tz: 'UTC', localDay: day, updatedAt: recordedAt, deletedAt };
}

/**
 * What the app receives: the data layer reads weight_records only through liveRows() (`deleted_at is null`),
 * so the rows handed to the screen are the stored rows without the soft-deleted ones.
 */
function asReadThroughLiveRows(rows: readonly StoredRow[]): WeightRecord[] {
  return rows.filter((row) => row.deletedAt === null).map(({ deletedAt: _deletedAt, ...record }) => record);
}

describe('weightLogAction', () => {
  it('is 记一笔 with an empty sheet when there is no weight at all', () => {
    expect(weightLogAction([])).toEqual({ kind: 'log', label: '记一笔', presetKg: undefined });
  });

  it('is 再记 X kg preset with the newest weight, not the first or the heaviest', () => {
    const records = asReadThroughLiveRows([
      stored('w-1', '2026-10-20', 70),
      stored('w-3', '2026-10-26', 66.2),
      stored('w-2', '2026-10-23', 72.4),
    ]);
    expect(weightLogAction(records)).toEqual({ kind: 'repeat', label: '再记 66.2 kg', presetKg: 66.2 });
  });

  it('falls back to the newest weight still live when the newest one is soft-deleted', () => {
    const records = asReadThroughLiveRows([
      stored('w-1', '2026-10-20', 70),
      stored('w-2', '2026-10-23', 72.4),
      stored('w-3', '2026-10-26', 66.2, '2026-10-26T10:00:00.000Z'),
    ]);
    const action = weightLogAction(records);
    expect(action).toEqual({ kind: 'repeat', label: '再记 72.4 kg', presetKg: 72.4 });
    expect(action.label).not.toContain('66.2');
  });

  it('is 记一笔 when the newest weight is soft-deleted and no other weight is live', () => {
    const records = asReadThroughLiveRows([
      stored('w-1', '2026-10-20', 70, '2026-10-21T10:00:00.000Z'),
      stored('w-2', '2026-10-26', 66.2, '2026-10-26T10:00:00.000Z'),
    ]);
    expect(weightLogAction(records)).toEqual({ kind: 'log', label: '记一笔', presetKg: undefined });
  });
});
