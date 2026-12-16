import { tr } from '@/core/i18n';
import { lastNLocalDays } from '@/core/local-day';
import { earliestPerDay, formatKg, recordsOnDay, sevenDayAverageView, type WeightRecord } from '@/core/weight-stats';

export const LOADING_TEXT = '读取中';
export const TODAY_EMPTY_TITLE = '今天还没有记录';

export type AverageCaptionStatus = 'insufficient' | 'value';

export type AverageCaption = {
  /** Which headline is shown. Components pick the type style from this, never by comparing copy. */
  status: AverageCaptionStatus;
  headline: string;
  detail: string;
};

export type WeightColumnPhase = 'dash' | 'skeleton' | 'wait' | 'content';

/**
 * Today weight column and the 7-day average (§17.2). An error or the load-gate
 * timeout is a muted dash, not a second error card. The skeleton waits until
 * the gate says it is on screen, and leaves as soon as the gate times out.
 */
export function weightColumnPhase(input: {
  ready: boolean;
  failed: boolean;
  showSkeleton: boolean;
  timedOut: boolean;
}): WeightColumnPhase {
  if (input.failed || input.timedOut) return 'dash';
  if (!input.ready && input.showSkeleton) return 'skeleton';
  if (!input.ready) return 'wait';
  return 'content';
}

/** What 今日 may show before the list arrives. The empty title stays hidden until ready. */
export function todayReadout(
  ready: boolean,
  todayCount: number,
): { loading: string | null; emptyTitle: string | null } {
  if (!ready) return { loading: tr(LOADING_TEXT, 'Loading'), emptyTitle: null };
  if (todayCount === 0) return { loading: null, emptyTitle: tr(TODAY_EMPTY_TITLE, 'Nothing logged today') };
  return { loading: null, emptyTitle: null };
}

export function recordedDaysInWeek(records: readonly WeightRecord[], endDay: string): number {
  const window = new Set(lastNLocalDays(endDay, 7));
  return earliestPerDay(records.filter((record) => window.has(record.localDay))).length;
}

/** 「读取中」 in the current language. Call it while rendering a component that follows the language switch. */
export function loadingText(): string {
  return tr(LOADING_TEXT, 'Loading');
}

export function averageCaption(records: readonly WeightRecord[], endDay: string): AverageCaption {
  const view = sevenDayAverageView(records, endDay);
  if (view.status === 'insufficient') {
    const count = recordedDaysInWeek(records, endDay);
    return {
      status: 'insufficient',
      headline: tr('数据不足', 'Not enough data'),
      detail: tr(`近 7 天有 ${count} 天记录，满 4 天后显示均重`, `${count} of 7 days logged · need 4`),
    };
  }
  return {
    status: 'value',
    headline: formatKg(view.kilograms),
    detail: tr('kg · 每天最早的一笔，没有记录的日子不计入', 'kg · first weigh-in of each day'),
  };
}

/** First row of a local day is the morning weigh-in. Later rows that day are repeats. */
export function weighInLabel(index: number): string {
  return index === 0 ? tr('晨重', 'Morning') : tr('复测', 'Re-weigh');
}

/** Pending deletes stay in memory for undo and stay out of numbering and the average. */
export function excludePending<T extends { id: string }>(
  records: readonly T[],
  pendingIds: ReadonlySet<string>,
): readonly T[] {
  if (pendingIds.size === 0) return records;
  return records.filter((record) => !pendingIds.has(record.id));
}

export function labelsForDay(records: readonly WeightRecord[], localDay: string): string[] {
  return recordsOnDay(records, localDay).map((_, index) => weighInLabel(index));
}
