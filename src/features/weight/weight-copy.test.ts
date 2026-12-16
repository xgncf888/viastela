import { afterEach, describe, expect, it } from '@jest/globals';

import { getAppLocale, setAppLocale } from '@/core/i18n';
import type { WeightRecord } from '@/core/weight-stats';
import {
  LOADING_TEXT,
  PAST_DAY_EMPTY_TITLE,
  TODAY_EMPTY_TITLE,
  averageCaption,
  excludePending,
  loadingText,
  labelsForDay,
  todayEmptyView,
  todayNoWeightText,
  todayReadout,
  weightColumnPhase,
} from '@/features/weight/weight-copy';

function record(id: string, localDay: string, weightKg: number, hour: number): WeightRecord {
  return {
    id,
    weightKg,
    recordedAt: `${localDay}T${String(hour).padStart(2, '0')}:00:00.000Z`,
    tz: 'UTC',
    localDay,
    updatedAt: `${localDay}T${String(hour).padStart(2, '0')}:00:00.000Z`,
  };
}

describe('today weight column', () => {
  it('waits, then shows two skeleton lines, and a failure is a dash', () => {
    expect(weightColumnPhase({ ready: false, failed: false, showSkeleton: false, timedOut: false })).toBe('wait');
    expect(weightColumnPhase({ ready: false, failed: false, showSkeleton: true, timedOut: false })).toBe('skeleton');
    expect(weightColumnPhase({ ready: true, failed: true, showSkeleton: true, timedOut: false })).toBe('dash');
    expect(weightColumnPhase({ ready: true, failed: false, showSkeleton: false, timedOut: false })).toBe('content');
  });

  it('a load-gate timeout replaces the skeleton with a dash, and the next attempt can show it again', () => {
    expect(weightColumnPhase({ ready: false, failed: false, showSkeleton: true, timedOut: true })).toBe('dash');
    expect(weightColumnPhase({ ready: false, failed: false, showSkeleton: false, timedOut: true })).toBe('dash');
    expect(weightColumnPhase({ ready: false, failed: false, showSkeleton: false, timedOut: false })).toBe('wait');
    expect(weightColumnPhase({ ready: false, failed: false, showSkeleton: true, timedOut: false })).toBe('skeleton');
    expect(weightColumnPhase({ ready: true, failed: false, showSkeleton: false, timedOut: false })).toBe('content');
  });
});

describe('today loading', () => {
  it('shows only 读取中 while loading and never the empty title', () => {
    const view = todayReadout(false, 0);
    const text = view.loading ?? view.emptyTitle ?? '';
    expect(text).toBe('读取中');
    expect(text).toBe(LOADING_TEXT);
    expect(text).not.toContain(TODAY_EMPTY_TITLE);
    expect(text).not.toContain('今天还没有记录');
    expect(view.emptyTitle).toBeNull();
  });

  it('shows 今天还没有记录 only once ready and only when today has no record', () => {
    expect(todayReadout(true, 0)).toEqual({ loading: null, emptyTitle: '今天还没有记录' });
    expect(todayReadout(true, 0).emptyTitle).toBe(TODAY_EMPTY_TITLE);
    expect(todayReadout(true, 1)).toEqual({ loading: null, emptyTitle: null });
  });
});

describe('seven day headline', () => {
  it('says 数据不足 when 2 of the last 7 days have a record', () => {
    const records = [record('a', '2026-10-26', 70.2, 8), record('b', '2026-10-27', 70.4, 8)];
    const caption = averageCaption(records, '2026-10-27');
    expect(caption.headline).toBe('数据不足');
    expect(caption.detail).toContain('近 7 天有 2 天记录');
    expect(caption.detail).toBe('近 7 天有 2 天记录，满 4 天后显示均重');
  });

  it('labels a same-day second entry 复测', () => {
    const records = [record('a', '2026-10-27', 70.4, 8), record('b', '2026-10-27', 70.9, 12)];
    expect(labelsForDay(records, '2026-10-27')).toEqual(['晨重', '复测']);
  });

  it('drops a pending delete before numbering and the 7-day average', () => {
    const records = [
      record('a', '2026-10-24', 70, 8),
      record('b', '2026-10-25', 70, 8),
      record('c', '2026-10-26', 70, 8),
      record('d', '2026-10-27', 70, 8),
      record('e', '2026-10-27', 80, 12),
    ];
    const withoutMorning = excludePending(records, new Set(['d']));
    expect(labelsForDay(withoutMorning, '2026-10-27')).toEqual(['晨重']);
    expect(averageCaption(withoutMorning, '2026-10-27').headline).toBe('72.5');
    const withoutToday = excludePending(records, new Set(['d', 'e']));
    expect(averageCaption(withoutToday, '2026-10-27').headline).toBe('数据不足');
    expect(averageCaption(records, '2026-10-27').headline).toBe('70.0');
  });
});

describe('today empty title on a past accounting day', () => {
  it('says 这天没有记录 when the accounting day is not today, and keeps 今天还没有记录 otherwise', () => {
    expect(todayReadout(true, 0, true)).toEqual({ loading: null, emptyTitle: '这天没有记录' });
    expect(todayReadout(true, 0, true).emptyTitle).toBe(PAST_DAY_EMPTY_TITLE);
    expect(todayReadout(true, 0, false).emptyTitle).toBe(TODAY_EMPTY_TITLE);
    expect(todayReadout(true, 1, true)).toEqual({ loading: null, emptyTitle: null });
    expect(todayReadout(false, 0, true)).toEqual({ loading: '读取中', emptyTitle: null });
  });
});

const emptyBase = {
  ready: true,
  weightTodayCount: 0,
  othersReady: true,
  othersFailed: false,
  trainingTodayCount: 0,
  studyTodayCount: 0,
};

describe('todayEmptyView', () => {
  it('is the page empty state only when weight, training and study are all empty today', () => {
    expect(todayEmptyView(emptyBase)).toBe('page-empty');
  });

  it('is one grey line in the weight area when training or study is logged today but weight is not', () => {
    expect(todayEmptyView({ ...emptyBase, trainingTodayCount: 1 })).toBe('weight-missing');
    expect(todayEmptyView({ ...emptyBase, studyTodayCount: 2 })).toBe('weight-missing');
    expect(todayEmptyView({ ...emptyBase, trainingTodayCount: 1, studyTodayCount: 1 })).toBe('weight-missing');
  });

  it('shows nothing in the weight area once today has a weight', () => {
    expect(todayEmptyView({ ...emptyBase, weightTodayCount: 1 })).toBe('none');
    expect(todayEmptyView({ ...emptyBase, weightTodayCount: 1, trainingTodayCount: 1 })).toBe('none');
  });

  it('is never the page empty state while loading or after a failed load', () => {
    expect(todayEmptyView({ ...emptyBase, ready: false })).toBe('none');
    expect(todayEmptyView({ ...emptyBase, othersReady: false })).toBe('none');
    expect(todayEmptyView({ ...emptyBase, othersFailed: true })).toBe('none');
  });
});

describe('todayNoWeightText', () => {
  afterEach(() => {
    setAppLocale('zh');
  });

  it('says 今天还没有记体重 / No weight logged today after the day switch (pastDay false)', () => {
    expect(todayNoWeightText(false)).toBe('今天还没有记体重');
    expect(todayNoWeightText()).toBe('今天还没有记体重');
    setAppLocale('en');
    expect(todayNoWeightText(false)).toBe('No weight logged today');
  });

  it('says 这天还没有记体重 / No weight logged this day before the day switch (pastDay true)', () => {
    expect(todayNoWeightText(true)).toBe('这天还没有记体重');
    setAppLocale('en');
    expect(todayNoWeightText(true)).toBe('No weight logged this day');
  });
});

describe('average caption status and loading text follow the language', () => {
  const twoDays = [record('a', '2026-10-26', 70.2, 8), record('b', '2026-10-27', 70.4, 8)];
  const fourDays = [
    record('a', '2026-10-24', 70, 8),
    record('b', '2026-10-25', 70, 8),
    record('c', '2026-10-26', 70, 8),
    record('d', '2026-10-27', 70, 8),
  ];
  const before = getAppLocale();
  afterEach(() => setAppLocale(before));

  it('marks 数据不足 / Not enough data as insufficient in zh and en', () => {
    setAppLocale('zh');
    expect(averageCaption(twoDays, '2026-10-27')).toMatchObject({ status: 'insufficient', headline: '数据不足' });
    setAppLocale('en');
    expect(averageCaption(twoDays, '2026-10-27')).toMatchObject({ status: 'insufficient', headline: 'Not enough data' });
  });

  it('marks a shown average as value in zh and en', () => {
    setAppLocale('zh');
    expect(averageCaption(fourDays, '2026-10-27')).toMatchObject({ status: 'value', headline: '70.0' });
    setAppLocale('en');
    expect(averageCaption(fourDays, '2026-10-27')).toMatchObject({ status: 'value', headline: '70.0' });
  });

  it('loadingText is 读取中 in zh and Loading in en', () => {
    setAppLocale('zh');
    expect(loadingText()).toBe('读取中');
    setAppLocale('en');
    expect(loadingText()).toBe('Loading');
  });
});
