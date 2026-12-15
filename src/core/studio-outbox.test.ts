import { describe, expect, test } from '@jest/globals';

import {
  DEFAULT_COUPLE_PROFILE,
  DEFAULT_LEDGER_BOOKS,
  DEFAULT_RECURRING_RULES,
  DEFAULT_WEALTH_PLAN,
  type LedgerTransaction,
} from './bookkeeping';
import {
  DEFAULT_PLEDGE_VAULT,
  DEFAULT_SANCTUARY_STAGE_STATE,
} from './life-gamification';
import {
  coalesceStudioOutboxOp,
  isStudioOutboxOp,
  mergeStudioOutboxItems,
  overlayOutboxItems,
  parseStudioOutboxJson,
  parseStudioOutboxSplit,
  splitStudioOutboxItems,
  type StudioLedgerSettingsPayload,
  type StudioOutboxOp,
} from './studio-outbox';
import type { TimeBlockItem } from './time-block-tracker';

function sampleTx(id: string, amountCny: number, localDay = '2026-11-29'): LedgerTransaction {
  return {
    id,
    kind: 'expense',
    amountCny,
    categoryId: 'coffee',
    accountId: 'wechat',
    note: `咖啡-${id}`,
    localDay,
    createdAt: `${localDay}T09:00:00.000Z`,
    owner: 'me',
    ledgerId: 'ledger-daily',
  };
}

function sampleSettings(monthlyBudgetCny: number): StudioLedgerSettingsPayload {
  return {
    monthlyBudgetCny,
    currencySymbol: '¥',
    ledgerBooks: [...DEFAULT_LEDGER_BOOKS],
    recurringRules: [...DEFAULT_RECURRING_RULES],
    wealthPlan: { ...DEFAULT_WEALTH_PLAN },
    coupleProfile: { ...DEFAULT_COUPLE_PROFILE },
    quickPresets: [],
    accountInitialBalances: {},
    chatMessages: [],
    pledgeVault: { ...DEFAULT_PLEDGE_VAULT },
    sanctuaryStage: { ...DEFAULT_SANCTUARY_STAGE_STATE },
    timeCapsules: [],
  };
}

function sampleBlock(id: string, startMinute: number): TimeBlockItem {
  return {
    id,
    localDay: '2026-11-29',
    startMinute,
    endMinute: startMinute + 45,
    durationMinutes: 45,
    category: 'deep-work',
    title: `深度专注-${id}`,
    goalId: null,
    note: null,
    recordedAt: '2026-11-29T10:00:00.000Z',
  };
}

describe('studio-outbox pure operations', () => {
  test('coalesceStudioOutboxOp collapses repeated upserts and replaces upsert with delete for the same entity', () => {
    let queue: StudioOutboxOp[] = [];
    queue = coalesceStudioOutboxOp(queue, { kind: 'upsert_tx', tx: sampleTx('tx-1', 18) });
    queue = coalesceStudioOutboxOp(queue, { kind: 'upsert_tx', tx: sampleTx('tx-2', 32) });
    queue = coalesceStudioOutboxOp(queue, { kind: 'upsert_tx', tx: sampleTx('tx-1', 26) });
    expect(queue).toHaveLength(2);
    expect(queue[0]).toEqual({ kind: 'upsert_tx', tx: sampleTx('tx-2', 32) });
    expect(queue[1]).toEqual({ kind: 'upsert_tx', tx: sampleTx('tx-1', 26) });

    queue = coalesceStudioOutboxOp(queue, { kind: 'delete_tx', id: 'tx-1' });
    expect(queue).toEqual([
      { kind: 'upsert_tx', tx: sampleTx('tx-2', 32) },
      { kind: 'delete_tx', id: 'tx-1' },
    ]);
  });

  test('coalesceStudioOutboxOp collapses singleton settings updates while keeping distinct blocks', () => {
    let queue: StudioOutboxOp[] = [];
    queue = coalesceStudioOutboxOp(queue, { kind: 'upsert_settings', settings: sampleSettings(5000) });
    queue = coalesceStudioOutboxOp(queue, { kind: 'upsert_block', block: sampleBlock('tb-1', 540) });
    queue = coalesceStudioOutboxOp(queue, { kind: 'upsert_settings', settings: sampleSettings(8000) });
    expect(queue).toHaveLength(2);
    expect(queue[0]?.kind).toBe('upsert_block');
    expect(queue[1]).toEqual({ kind: 'upsert_settings', settings: sampleSettings(8000) });
  });

  test('overlayOutboxItems applies pending upserts, removes deleted IDs, and preserves custom sort', () => {
    const remote = [
      sampleTx('tx-a', 15, '2026-11-28'),
      sampleTx('tx-b', 45, '2026-11-29'),
      sampleTx('tx-c', 88, '2026-11-29'),
    ];
    const upserts = [
      sampleTx('tx-b', 52, '2026-11-29'),
      sampleTx('tx-d', 19, '2026-11-30'),
    ];
    const deleted = new Set(['tx-c']);

    const merged = overlayOutboxItems(remote, upserts, deleted, (a, b) =>
      b.localDay.localeCompare(a.localDay) || a.id.localeCompare(b.id),
    );

    expect(merged.map((t) => ({ id: t.id, amount: t.amountCny }))).toEqual([
      { id: 'tx-d', amount: 19 },
      { id: 'tx-b', amount: 52 },
      { id: 'tx-a', amount: 15 },
    ]);
  });

  test('parseStudioOutboxJson safely handles empty, malformed, and non-array inputs', () => {
    expect(parseStudioOutboxJson(null)).toEqual([]);
    expect(parseStudioOutboxJson('')).toEqual([]);
    expect(parseStudioOutboxJson('{bad json')).toEqual([]);
    expect(parseStudioOutboxJson('{"not":"an-array"}')).toEqual([]);

    const valid = JSON.stringify([
      { kind: 'delete_tx', id: 'tx-9' },
      null,
      42,
      { missingKind: true },
    ]);
    expect(parseStudioOutboxJson(valid)).toEqual([{ kind: 'delete_tx', id: 'tx-9' }]);
  });

  test('one definition of "recognized": split, merge and the lenient reader agree, and the sign-out classifier uses it', () => {
    const del = { kind: 'delete_tx', id: 'tx-9' };
    const ups = { kind: 'delete_block', id: 'b-1' };
    const items: unknown[] = [{ id: 'x' }, del, null, { kind: 5 }, ups, 42, 'text', []];

    expect(items.map(isStudioOutboxOp)).toEqual([false, true, false, false, true, false, false, false]);
    const { ops, unrecognized } = splitStudioOutboxItems(items);
    expect(ops).toEqual([del, ups]);
    expect(unrecognized).toEqual([{ id: 'x' }, null, { kind: 5 }, 42, 'text', []]);
    // Merged: the unrecognized block first, in their order, then the ops.
    expect(mergeStudioOutboxItems(unrecognized, ops)).toEqual([...unrecognized, del, ups]);
    expect(mergeStudioOutboxItems([], [])).toEqual([]);
    expect(parseStudioOutboxSplit(JSON.stringify(items))).toEqual({ ops, unrecognized });
    expect(parseStudioOutboxJson(JSON.stringify(items))).toEqual(ops);
    expect(parseStudioOutboxSplit('{bad json')).toEqual({ ops: [], unrecognized: [] });
    expect(parseStudioOutboxSplit('{"not":"an-array"}')).toEqual({ ops: [], unrecognized: [] });
    expect(parseStudioOutboxSplit(null)).toEqual({ ops: [], unrecognized: [] });
  });
});
