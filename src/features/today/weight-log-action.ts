import { tr } from '@/core/i18n';
import { formatKg, latestRecord, type WeightRecord } from '@/core/weight-stats';

export type WeightLogAction =
  | { kind: 'log'; label: string; presetKg: undefined }
  | { kind: 'repeat'; label: string; presetKg: number };

/**
 * The one weight button on 今日: 「记一笔」 with an empty sheet when there is no weight at all, otherwise
 * 「再记 X kg」 preset with the newest weight. `records` is what WeightProvider holds, which is read only
 * through liveRows() (listWeightRecords + latestWeightRecord), so a soft-deleted newest weight is not in it
 * and the button falls back to the newest weight that is still live.
 */
export function weightLogAction(records: readonly WeightRecord[]): WeightLogAction {
  const last = latestRecord(records);
  if (!last) return { kind: 'log', label: tr('记一笔', 'Log'), presetKg: undefined };
  return {
    kind: 'repeat',
    label: tr(`再记 ${formatKg(last.weightKg)} kg`, `Repeat ${formatKg(last.weightKg)} kg`),
    presetKg: last.weightKg,
  };
}
