import type {
  CoupleChatMessage,
  CoupleTeamProfile,
  LedgerAccountId,
  LedgerBook,
  LedgerTransaction,
  QuickLedgerPreset,
  RecurringLedgerRule,
  WealthPlanConfig,
} from './bookkeeping';
import type { PledgeVaultState, SanctuaryStageState, TimeCapsuleItem } from './life-gamification';
import type { HabitItem, LifeMilestone, OkrObjective } from './life-milestones-okr';
import type { MasteryGoal, TimeBlockItem } from './time-block-tracker';

export type StudioLedgerSettingsPayload = {
  monthlyBudgetCny: number;
  currencySymbol: string;
  ledgerBooks: LedgerBook[];
  recurringRules: RecurringLedgerRule[];
  wealthPlan: WealthPlanConfig;
  coupleProfile: CoupleTeamProfile;
  quickPresets: QuickLedgerPreset[];
  accountInitialBalances: Partial<Record<LedgerAccountId, number>>;
  chatMessages: CoupleChatMessage[];
  pledgeVault: PledgeVaultState;
  sanctuaryStage: SanctuaryStageState;
  timeCapsules: TimeCapsuleItem[];
};

export type StudioOutboxOp =
  | { kind: 'upsert_tx'; tx: LedgerTransaction }
  | { kind: 'delete_tx'; id: string }
  | { kind: 'upsert_settings'; settings: StudioLedgerSettingsPayload }
  | { kind: 'upsert_block'; block: TimeBlockItem }
  | { kind: 'delete_block'; id: string }
  | { kind: 'upsert_goal'; goal: MasteryGoal }
  | { kind: 'delete_goal'; id: string }
  | { kind: 'upsert_milestone'; milestone: LifeMilestone }
  | { kind: 'delete_milestone'; id: string }
  | { kind: 'upsert_okr'; objective: OkrObjective }
  | { kind: 'delete_okr'; id: string }
  | { kind: 'upsert_habit'; habit: HabitItem };

function opTargetKey(op: StudioOutboxOp): string {
  switch (op.kind) {
    case 'upsert_tx':
      return `tx:${op.tx.id}`;
    case 'delete_tx':
      return `tx:${op.id}`;
    case 'upsert_settings':
      return 'settings:singleton';
    case 'upsert_block':
      return `block:${op.block.id}`;
    case 'delete_block':
      return `block:${op.id}`;
    case 'upsert_goal':
      return `goal:${op.goal.id}`;
    case 'delete_goal':
      return `goal:${op.id}`;
    case 'upsert_milestone':
      return `milestone:${op.milestone.id}`;
    case 'delete_milestone':
      return `milestone:${op.id}`;
    case 'upsert_okr':
      return `okr:${op.objective.id}`;
    case 'delete_okr':
      return `okr:${op.id}`;
    case 'upsert_habit':
      return `habit:${op.habit.id}`;
  }
}

/**
 * Coalesces a new Studio mutation into the per-user offline outbox queue so repeated
 * edits to the same item or settings collapse to a single idempotent write.
 */
export function coalesceStudioOutboxOp(
  queue: readonly StudioOutboxOp[],
  next: StudioOutboxOp,
): StudioOutboxOp[] {
  const key = opTargetKey(next);
  const filtered = queue.filter((existing) => opTargetKey(existing) !== key);
  return [...filtered, next];
}

/**
 * The one definition of a recognized Studio outbox entry: an object with a string `kind`. Everything else in a
 * stored list is "unrecognized" (data on the device that this version cannot interpret). The push reader, the
 * write-backs and the sign-out count (classifyStudioOutboxItems) all use this, so they cannot drift apart.
 */
export function isStudioOutboxOp(item: unknown): item is StudioOutboxOp {
  return Boolean(item && typeof item === 'object' && typeof (item as { kind?: unknown }).kind === 'string');
}

/** Splits a stored list into the ops that can be pushed and the unrecognized entries, each in its original order. */
export function splitStudioOutboxItems(items: readonly unknown[]): { ops: StudioOutboxOp[]; unrecognized: unknown[] } {
  const ops: StudioOutboxOp[] = [];
  const unrecognized: unknown[] = [];
  for (const item of items) {
    if (isStudioOutboxOp(item)) ops.push(item);
    else unrecognized.push(item);
  }
  return { ops, unrecognized };
}

/**
 * The list to store: the unrecognized entries as one block at the front, in their original relative order and
 * unchanged (the same parsed values), then the ops. An empty result means the key may be removed.
 */
export function mergeStudioOutboxItems(unrecognized: readonly unknown[], ops: readonly StudioOutboxOp[]): unknown[] {
  return [...unrecognized, ...ops];
}

/** Lenient reader for the push path: empty, malformed or non-list input gives nothing on either side. */
export function parseStudioOutboxSplit(raw: string | null | undefined): { ops: StudioOutboxOp[]; unrecognized: unknown[] } {
  if (!raw) return { ops: [], unrecognized: [] };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { ops: [], unrecognized: [] };
    return splitStudioOutboxItems(parsed);
  } catch {
    return { ops: [], unrecognized: [] };
  }
}

export function parseStudioOutboxJson(raw: string | null | undefined): StudioOutboxOp[] {
  return parseStudioOutboxSplit(raw).ops;
}

/**
 * Overlays still-queued offline outbox mutations on top of fetched remote items
 * so an in-flight or offline edit/delete never regresses during background sync.
 */
export function overlayOutboxItems<T extends { id: string }>(
  remoteItems: readonly T[],
  upserts: readonly T[],
  deletedIds: ReadonlySet<string>,
  compare?: (a: T, b: T) => number,
): T[] {
  const byId = new Map<string, T>();
  for (const item of remoteItems) {
    if (!deletedIds.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  for (const item of upserts) {
    if (!deletedIds.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  const merged = [...byId.values()];
  return compare ? merged.sort(compare) : merged;
}
