import { describe, expect, it } from '@jest/globals';

import { recordEmptyView } from '@/features/record/record-empty-view';

const base = { ready: true, loadError: null, totalCount: 0, todayCount: 0 };

describe('recordEmptyView', () => {
  it('is never empty while loading, even with no rows yet', () => {
    expect(recordEmptyView({ ...base, ready: false })).toBe('wait');
    expect(recordEmptyView({ ...base, ready: false, totalCount: 5 })).toBe('wait');
  });

  it('is an error, not empty, after a failed load (ready is already true then)', () => {
    expect(recordEmptyView({ ...base, loadError: '读取失败' })).toBe('error');
    expect(recordEmptyView({ ...base, loadError: '读取失败', totalCount: 3, todayCount: 1 })).toBe('error');
  });

  it('is empty only when ready, loaded, and there is no record of that kind at all', () => {
    expect(recordEmptyView(base)).toBe('empty');
  });

  it('is one grey line when there are older records but none today, and nothing otherwise', () => {
    expect(recordEmptyView({ ...base, totalCount: 4 })).toBe('today-empty');
    expect(recordEmptyView({ ...base, totalCount: 4, todayCount: 2 })).toBe('none');
  });
});
