import { isSupabaseConfigured } from '@/config/env';
import type {
  BookkeepingState,
  CoupleChatMessage,
  CoupleTeamProfile,
  LedgerAccountId,
  LedgerBook,
  LedgerCategoryId,
  LedgerEntryKind,
  LedgerOwnerId,
  LedgerTransaction,
  QuickLedgerPreset,
  RecurringLedgerRule,
  WealthPlanConfig,
} from '@/core/bookkeeping';
import type { PledgeVaultState, SanctuaryStageState, TimeCapsuleItem } from '@/core/life-gamification';
import type {
  HabitItem,
  LifeMilestone,
  MilestoneCategory,
  OkrCategory,
  OkrKeyResult,
  OkrObjective,
} from '@/core/life-milestones-okr';
import {
  coalesceStudioOutboxOp,
  mergeStudioOutboxItems,
  overlayOutboxItems,
  parseStudioOutboxSplit,
  type StudioLedgerSettingsPayload,
  type StudioOutboxOp,
} from '@/core/studio-outbox';
import { KEEP_LATEST } from '@/core/studio-merge';
import type { MasteryGoal, TimeBlockCategory, TimeBlockItem } from '@/core/time-block-tracker';

import { accountWriteSignal, accountWritesClosed, anySignal, withAbortSignal } from './account-writes';
import { getAuthenticatedRemoteSession, isLocalModeSelected, isLocalOnlySession, registerSignOutMemoryReset } from './auth';
import { getSupabase } from './client';
import type { Json } from './database.types';
import { deviceWriteRefused, deviceWriteTicket, storageWriteRefused } from '@/core/device-leaving';
import { liveRows } from './live-rows';
import { localStore } from './local-store';
import { buildDefaultKnowledgeState } from '@/core/knowledge-graph-corner';

import {
  createPersistedStoreBus,
  isPersistedDefaultRaw,
  settlePersistedMirrorWrites,
  type PersistedStoreListener,
} from './persisted-store';
import { holdStorageKeys } from '@/core/storage-hold';

import { setConfirmedStudioOwner, setStudioOwnerCheckFailed, setStudioOwnerHeld } from './studio-owner-gate';
import { classifyStudioOutboxItems, setStudioPendingUnknown } from './studio-pending-unknown';
import {
  ACCOUNT_DATA_KEYS,
  isStudioOrphanKey,
  SIGN_OUT_CLEARED_KEYS,
  STUDIO_ORPHAN_PREFIX,
  STUDIO_OUTBOX_PREFIX,
  STUDIO_OWNER_KEY,
  STUDIO_LOCAL_OWNER,
  STUDIO_QUARANTINE_KEYS,
  STUDIO_RESET_KEYS,
  STUDIO_STORE_KEYS,
  studioOrphanKey,
  type StudioResetKey,
} from './studio-storage-keys';

export type StudioSyncStatus = {
  mode: 'local' | 'synced' | 'syncing' | 'offline-queued';
  pendingCount: number;
  lastSyncedAt: string | null;
};

export type StudioSyncDriver = {
  isConfigured: () => boolean;
  isLocalMode: () => boolean;
  getSession: () => Promise<{ userId: string; email?: string | null } | null>;
  getClient: () => ReturnType<typeof getSupabase>;
};

let testDriver: StudioSyncDriver | null = null;

export function setStudioSyncDriverForTests(driver: StudioSyncDriver | null): void {
  testDriver = driver;
}

function activeDriver(): StudioSyncDriver {
  if (testDriver) return testDriver;
  return {
    isConfigured: isSupabaseConfigured,
    isLocalMode: isLocalModeSelected,
    getSession: async () => {
      const session = await getAuthenticatedRemoteSession();
      if (!session || isLocalOnlySession(session)) return null;
      return session;
    },
    getClient: getSupabase,
  };
}

const OUTBOX_PREFIX = STUDIO_OUTBOX_PREFIX;
const OWNER_KEY = STUDIO_OWNER_KEY;

const statusBus = createPersistedStoreBus();
let currentStatus: StudioSyncStatus = {
  mode: 'local',
  pendingCount: 0,
  lastSyncedAt: null,
};

let applyingRemotePatch = false;
let syncInFlight: Promise<void> | null = null;
let outboxChain: Promise<void> = Promise.resolve();
let hydratedUserId: string | null = null;
/**
 * Bumped by `clearStudioOnSignOut`. Work that started before a sign-out (a timed-out pre-sign-out
 * push, a background sync) must not write the outbox back or apply remote rows afterwards.
 */
let signOutEpoch = 0;

/**
 * Every sign-out (auth.ts clearDeviceForAccount), also one that used the key sweep because the sign-out hook had not
 * seen the chunk arrive while this module was already in memory: forget this session's memory as clearStudioOnSignOut does, so a same-page sign-in waits for its own owner
 * check (the gate is closed) and is not taken as already hydrated. The stored keys are the hook's to remove.
 */
function forgetStudioSessionMemory(): void {
  signOutEpoch += 1;
  hydratedUserId = null;
  setConfirmedStudioOwner(null);
  setStudioOwnerCheckFailed(null);
  setStudioOwnerHeld(null);
  holdStorageKeys(null);
}
registerSignOutMemoryReset(forgetStudioSessionMemory);

export function isStudioCloudHydrated(): boolean {
  return hydratedUserId !== null;
}

export async function waitForPendingStudioSync(): Promise<void> {
  await outboxChain;
  if (syncInFlight) {
    await syncInFlight;
  }
}

type StudioStateAccessors = {
  readBookkeeping: () => BookkeepingState;
  applyBookkeeping: (next: BookkeepingState) => void;
  resetBookkeeping: () => void;
  readPledgeVault: () => PledgeVaultState;
  applyPledgeVault: (next: PledgeVaultState) => void;
  resetPledgeVault: () => void;
  readSanctuaryStage: () => SanctuaryStageState;
  applySanctuaryStage: (next: SanctuaryStageState) => void;
  resetSanctuaryStage: () => void;
  readTimeCapsules: () => TimeCapsuleItem[];
  applyTimeCapsules: (next: TimeCapsuleItem[]) => void;
  resetTimeCapsules: () => void;
  readTimeBlocks: () => TimeBlockItem[];
  applyTimeBlocks: (next: TimeBlockItem[]) => void;
  resetTimeBlocks: () => void;
  readMasteryGoals: () => MasteryGoal[];
  applyMasteryGoals: (next: MasteryGoal[]) => void;
  resetMasteryGoals: () => void;
  readMilestones: () => LifeMilestone[];
  applyMilestones: (next: LifeMilestone[]) => void;
  resetMilestones: () => void;
  readOkrs: () => OkrObjective[];
  applyOkrs: (next: OkrObjective[]) => void;
  resetOkrs: () => void;
  readHabits: () => HabitItem[];
  applyHabits: (next: HabitItem[]) => void;
  resetHabits: () => void;
  /** The running timer is local only (not synced) but belongs to the account. */
  resetActiveTimer: () => void;
  /** The other per-account tools the owner guard resets (in memory; their stored copies go by key). */
  resetTimePricing: () => void;
  resetKnowledgeGraph: () => void;
};

let registeredAccessors: StudioStateAccessors | null = null;

export function registerStudioStateAccessors(accessors: StudioStateAccessors): void {
  registeredAccessors = accessors;
}

export function isApplyingRemoteStudioPatch(): boolean {
  return applyingRemotePatch;
}

function updateStatus(patch: Partial<StudioSyncStatus>): void {
  currentStatus = { ...currentStatus, ...patch };
  statusBus.emit();
}

export function getStudioSyncStatus(): StudioSyncStatus {
  return currentStatus;
}

export function subscribeStudioSyncStatus(listener: PersistedStoreListener): () => void {
  return statusBus.subscribe(listener);
}

function outboxKey(userId: string): string {
  return `${OUTBOX_PREFIX}${userId}`;
}

/**
 * What is stored in a user's outbox key, split once for every site that touches it (push, write-back after a
 * failure, key clearing after a success, enqueue, seeding): the ops that can be pushed, and the unrecognized
 * entries (no string kind, see isStudioOutboxOp) that must be kept as they are. Lenient: a key that cannot be read
 * or is not a list gives nothing on either side, as the push path always did.
 */
type StoredStudioOutbox = { ops: StudioOutboxOp[]; unrecognized: unknown[] };

async function readStoredStudioOutbox(userId: string): Promise<StoredStudioOutbox> {
  if (!userId.trim()) return { ops: [], unrecognized: [] };
  try {
    if (typeof localStorage !== 'undefined') {
      const syncRaw = localStorage.getItem(outboxKey(userId));
      if (syncRaw !== null) return parseStudioOutboxSplit(syncRaw);
    }
    const store = await localStore();
    return parseStudioOutboxSplit(await store.getItem(outboxKey(userId)));
  } catch {
    return { ops: [], unrecognized: [] };
  }
}

/** The ops that can be pushed (unrecognized entries are not part of this list). */
export async function readStudioOutbox(userId: string): Promise<StudioOutboxOp[]> {
  return (await readStoredStudioOutbox(userId)).ops;
}

/**
 * The one writer of an outbox key. It stores the unrecognized entries (as read, unchanged) as a block at the
 * front, then the ops; the key is removed only when that whole list is empty. Exported for the test that writes
 * through it directly (the device-leaving refusal lives here, not only in its callers).
 */
export async function writeStoredStudioOutbox(
  userId: string,
  ops: readonly StudioOutboxOp[],
  unrecognized: readonly unknown[],
): Promise<void> {
  if (!userId.trim()) return;
  const merged = mergeStudioOutboxItems(unrecognized, ops);
  const serialized = JSON.stringify(merged);
  // The device is leaving (or left since this write began): the queue is the cleanup's to drop, never to write.
  const ticket = deviceWriteTicket();
  if (merged.length > 0 && storageWriteRefused(outboxKey(userId), ticket)) return;
  try {
    if (typeof localStorage !== 'undefined') {
      if (merged.length === 0) localStorage.removeItem(outboxKey(userId));
      else localStorage.setItem(outboxKey(userId), serialized);
    }
  } catch {
    // Ignore sync storage quota errors
  }
  try {
    const store = await localStore();
    if (merged.length === 0) await store.removeItem(outboxKey(userId));
    else if (!storageWriteRefused(outboxKey(userId), ticket)) await store.setItem(outboxKey(userId), serialized);
  } catch {
    // Ignore async storage errors
  }
}

function readStoredOwner(): string | null {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(OWNER_KEY);
    }
  } catch {
    // Ignore
  }
  return null;
}

/**
 * Setting an owner is refused while the device is leaving, and on either path when a leave began after this call
 * started (the local-store write runs after an await). Removing it (`null`) is the cleanup and always runs.
 */
async function writeStoredOwner(userId: string | null, ticket: number = deviceWriteTicket()): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') {
      if (!userId) localStorage.removeItem(OWNER_KEY);
      else if (!storageWriteRefused(OWNER_KEY, ticket)) localStorage.setItem(OWNER_KEY, userId);
    }
  } catch {
    // Ignore
  }
  try {
    const store = await localStore();
    if (!userId) await store.removeItem(OWNER_KEY);
    else if (!storageWriteRefused(OWNER_KEY, ticket)) await store.setItem(OWNER_KEY, userId);
  } catch {
    // Ignore
  }
}

/** The stored owner: localStorage on web, else the local store (native keeps it there only). */
async function readStoredOwnerAnywhere(): Promise<string | null> {
  const synced = readStoredOwner();
  if (synced !== null) return synced;
  try {
    return await (await localStore()).getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

/** A stored copy as it is: localStorage first (web), else the local store. */
async function readRaw(key: string): Promise<string | null> {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(key);
      if (raw !== null) return raw;
    }
  } catch {
    // Fall through to the local store
  }
  try {
    return await (await localStore()).getItem(key);
  } catch {
    return null;
  }
}

/** Data, not a reset default: anything stored that is not exactly what the store writes on reset. */
function holdsData(key: string, raw: string | null): raw is string {
  if (raw === null) return false;
  if (isPersistedDefaultRaw(key, raw)) return false;
  if (key === ACCOUNT_DATA_KEYS.knowledgeGraph) return raw !== JSON.stringify(buildDefaultKnowledgeState());
  return true;
}

async function allStoredKeys(): Promise<Set<string>> {
  const keys = new Set<string>();
  try {
    if (typeof localStorage !== 'undefined') {
      for (let idx = 0; idx < localStorage.length; idx += 1) {
        const key = localStorage.key(idx);
        if (key) keys.add(key);
      }
    }
  } catch {
    // Ignore
  }
  try {
    for (const key of await (await localStore()).getAllKeys()) keys.add(key);
  } catch {
    // Ignore
  }
  return keys;
}

let lastOrphanStamp = 0;

/** A login stamp no earlier quarantine used, even two in the same millisecond. */
async function freshOrphanStamp(): Promise<number> {
  const taken = new Set<number>();
  for (const key of await allStoredKeys()) {
    if (!isStudioOrphanKey(key)) continue;
    const stamp = Number(key.slice(STUDIO_ORPHAN_PREFIX.length).split(':')[0]);
    if (Number.isFinite(stamp)) taken.add(stamp);
  }
  let stamp = Math.max(Date.now(), lastOrphanStamp + 1);
  while (taken.has(stamp)) stamp += 1;
  lastOrphanStamp = stamp;
  return stamp;
}

async function writeBoth(key: string, value: string): Promise<void> {
  if (typeof localStorage !== 'undefined') localStorage.setItem(key, value);
  await (await localStore()).setItem(key, value);
}

async function removeBoth(keys: readonly string[]): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') for (const key of keys) localStorage.removeItem(key);
  } catch {
    // Ignore
  }
  try {
    const store = await localStore();
    await Promise.all(keys.map((key) => store.removeItem(key)));
  } catch {
    // Ignore
  }
}

/**
 * Copies each store that holds data, byte for byte, to its own orphan key and reads every copy back. Throws (and the
 * caller leaves the stores alone) if any copy is missing or differs. Returns the orphan keys written.
 */
async function quarantineStores(held: readonly (readonly [string, string])[]): Promise<string[]> {
  const stamp = await freshOrphanStamp();
  const written: string[] = [];
  for (const [key, raw] of held) {
    const orphan = studioOrphanKey(stamp, key);
    await writeBoth(orphan, raw);
    written.push(orphan);
    if ((await readRaw(orphan)) !== raw) throw new Error('Studio quarantine copy did not read back');
  }
  return written;
}

/** How long the quarantine copy may take before the check gives up (and Studio shows its error state). */
export const STUDIO_QUARANTINE_TIMEOUT_MS = 8_000;
let quarantineTimeoutMs = STUDIO_QUARANTINE_TIMEOUT_MS;

/** Tests only: a shorter quarantine timeout (null restores the default). */
export function setStudioQuarantineTimeoutForTests(ms: number | null): void {
  quarantineTimeoutMs = ms ?? STUDIO_QUARANTINE_TIMEOUT_MS;
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Studio quarantine copy timed out')), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

/** Every store the guard covers back to empty: memory resets, then the stored copies removed. */
async function emptyActiveStores(): Promise<void> {
  hydratedUserId = null;
  resetAllLocalStudioStores();
  // The resets wrote defaults; the stored copies go too (the knowledge graph has no reset write of its own).
  await settlePersistedMirrorWrites();
  await removeBoth(STUDIO_RESET_KEYS);
}

export type StudioOwnerOutcome = 'same' | 'reset' | 'quarantined' | 'claimed' | 'local' | 'held';

/**
 * The owner guard for `target` (a user id, or STUDIO_LOCAL_OWNER in local mode). Before anything from local Studio
 * storage is shown or pushed:
 * - stored owner is `target`: nothing to do (`same`);
 * - stored owner is STUDIO_LOCAL_OWNER and an account signs in: the local-mode records are that person's; kept, and
 *   uploaded when the cloud is empty (`local`);
 * - an account signs in and the stored owner is another account: every covered store is emptied, nothing shown or
 *   uploaded (`reset`);
 * - local mode starts and the stored owner is an account (its session has most likely just expired; that account
 *   needs its data at its next sign-in): stores and owner stay exactly as they are, owner = local is not written, the
 *   gate is not confirmed. Studio stays closed (held), nothing is shown or pushed, and no write reaches those stores
 *   (core/storage-hold.ts). When that account signs in, the owner matches (`same`) (`held`);
 * - no stored owner but a store holds data (e.g. an interrupted sign-out): nobody may claim it, so it is neither
 *   shown, uploaded nor deleted. Each such store is copied byte for byte to an orphan key, the copy verified, then
 *   the stores are emptied (`quarantined`); with no data, `claimed`. Only then is owner = `target` written, so
 *   local records a later sign-in uploads (the `local` case) are only ever this device's local-mode records.
 * Except when held, the owner then becomes `target` and the gate opens. If the copy fails or times out, the stores and the owner key
 * stay as they are, the gate stays closed and records the failure (Studio shows its error state; 「重试」 runs this
 * again), and this throws so the caller pushes nothing.
 */
async function settleStudioOwner(target: string): Promise<StudioOwnerOutcome> {
  // A sign-out that begins while this check awaits storage makes it stale (device-leaving.ts): it must not write the
  // leaving account back as the owner, hold keys or open the gate after the cleanup.
  const ticket = deviceWriteTicket();
  // Called after a sign-out began (whoever the caller is): stop before anything is read, quarantined or written.
  if (deviceWriteRefused(ticket)) throw new StudioOwnerCheckStale();
  // An account signing in ends a local-mode hold; its own branch below decides what happens to the data.
  if (target !== STUDIO_LOCAL_OWNER) holdStorageKeys(null);
  const previousOwner = await readStoredOwnerAnywhere();
  let outcome: StudioOwnerOutcome;
  if (previousOwner === target) {
    outcome = 'same';
  } else if (previousOwner === STUDIO_LOCAL_OWNER) {
    outcome = 'local';
  } else if (previousOwner && target !== STUDIO_LOCAL_OWNER) {
    await emptyActiveStores();
    outcome = 'reset';
  } else if (previousOwner && target === STUDIO_LOCAL_OWNER) {
    if (deviceWriteRefused(ticket)) throw new StudioOwnerCheckStale();
    // Local mode over an account's data: untouched, unclaimed, unwritable, not shown, until that account is back.
    holdStorageKeys(STUDIO_RESET_KEYS);
    setStudioOwnerHeld(target);
    return 'held';
  } else {
    // No owner: whatever holds data is set aside byte for byte before `target` can claim the device.
    const held: [string, string][] = [];
    for (const key of STUDIO_QUARANTINE_KEYS) {
      const raw = await readRaw(key);
      if (holdsData(key, raw)) held.push([key, raw]);
    }
    if (held.length > 0) {
      try {
        await withTimeout(quarantineStores(held), quarantineTimeoutMs);
      } catch (error) {
        setStudioOwnerCheckFailed(target);
        throw error;
      }
      await emptyActiveStores();
      outcome = 'quarantined';
    } else {
      outcome = 'claimed';
    }
  }
  if (deviceWriteRefused(ticket)) throw new StudioOwnerCheckStale();
  if (previousOwner !== target) await writeStoredOwner(target, ticket);
  holdStorageKeys(null);
  setConfirmedStudioOwner(target);
  return outcome;
}

/** The owner check ran into a sign-out: nothing was written or confirmed; the caller stops (the device is leaving). */
export class StudioOwnerCheckStale extends Error {
  constructor() {
    super('Signed out during the Studio owner check');
    this.name = 'StudioOwnerCheckStale';
  }
}

let ownerCheck: { target: string; run: Promise<StudioOwnerOutcome> } | null = null;

/** One check per target at a time: the sync bridge and a waiting page may both ask. */
function runOwnerCheck(target: string): Promise<StudioOwnerOutcome> {
  if (ownerCheck && ownerCheck.target === target) return ownerCheck.run;
  const run = settleStudioOwner(target).finally(() => {
    if (ownerCheck?.run === run) ownerCheck = null;
  });
  ownerCheck = { target, run };
  return run;
}

/** The sign-in owner guard for `userId` (see settleStudioOwner). */
export function confirmStudioOwner(userId: string): Promise<StudioOwnerOutcome> {
  return runOwnerCheck(userId);
}

/** The local-mode owner guard: an account's data is reset, ownerless data quarantined, then owner = local. */
export function confirmLocalStudioOwner(): Promise<StudioOwnerOutcome> {
  return runOwnerCheck(STUDIO_LOCAL_OWNER);
}

/** The keys the owner guard's reset covers, from its own resetter table (tests compare it to the quarantine list). */
export function studioResetterKeys(): string[] {
  return registeredAccessors ? Object.keys(loginResetters(registeredAccessors)) : [];
}

function loginResetters(a: StudioStateAccessors): Record<StudioResetKey, () => void> {
  return {
    [STUDIO_STORE_KEYS.bookkeeping]: a.resetBookkeeping,
    [STUDIO_STORE_KEYS.pledgeVault]: a.resetPledgeVault,
    [STUDIO_STORE_KEYS.timeCapsules]: a.resetTimeCapsules,
    [STUDIO_STORE_KEYS.sanctuaryStage]: a.resetSanctuaryStage,
    [STUDIO_STORE_KEYS.milestones]: a.resetMilestones,
    [STUDIO_STORE_KEYS.okrs]: a.resetOkrs,
    [STUDIO_STORE_KEYS.habits]: a.resetHabits,
    [STUDIO_STORE_KEYS.timeBlocks]: a.resetTimeBlocks,
    [STUDIO_STORE_KEYS.masteryGoals]: a.resetMasteryGoals,
    [STUDIO_STORE_KEYS.activeTimer]: a.resetActiveTimer,
    [ACCOUNT_DATA_KEYS.timePricing]: a.resetTimePricing,
    [ACCOUNT_DATA_KEYS.knowledgeGraph]: a.resetKnowledgeGraph,
  };
}

function resetAllLocalStudioStores(): void {
  if (!registeredAccessors) return;
  applyingRemotePatch = true;
  try {
    const resetters = loginResetters(registeredAccessors);
    for (const key of STUDIO_RESET_KEYS) resetters[key]();
  } finally {
    applyingRemotePatch = false;
  }
}

export function buildCurrentSettingsPayload(): StudioLedgerSettingsPayload | null {
  if (!registeredAccessors) return null;
  const bk = registeredAccessors.readBookkeeping();
  return {
    monthlyBudgetCny: bk.monthlyBudgetCny,
    currencySymbol: bk.currencySymbol,
    ledgerBooks: bk.ledgerBooks ?? [],
    recurringRules: bk.recurringRules,
    wealthPlan: bk.wealthPlan,
    coupleProfile: bk.coupleProfile,
    quickPresets: bk.quickPresets ?? [],
    accountInitialBalances: bk.accountInitialBalances ?? {},
    chatMessages: bk.chatMessages ?? [],
    pledgeVault: registeredAccessors.readPledgeVault(),
    sanctuaryStage: registeredAccessors.readSanctuaryStage(),
    timeCapsules: registeredAccessors.readTimeCapsules(),
  };
}

/**
 * Enqueues a Studio mutation for the active remote user (if signed into cloud)
 * and flushes serialized in the background. Safe no-op in local mode or unrelated Jest tests.
 */
export function enqueueStudioMutation(op: StudioOutboxOp): void {
  if (applyingRemotePatch) return;
  if (
    !testDriver &&
    typeof process !== 'undefined' &&
    Boolean(process.env?.JEST_WORKER_ID)
  ) {
    return;
  }
  const drv = activeDriver();
  if (!drv.isConfigured() || drv.isLocalMode()) return;

  const startedAtEpoch = signOutEpoch;
  const ticket = deviceWriteTicket();
  outboxChain = outboxChain
    .then(async () => {
      const session = await drv.getSession();
      if (!session) {
        updateStatus({ mode: 'local', pendingCount: 0 });
        return;
      }
      // Late enqueue: the device is leaving, or the queue was dropped since this mutation was made.
      // Never written, so nothing of a discarded queue comes back as an orphan.
      if (accountWritesClosed() || startedAtEpoch !== signOutEpoch || deviceWriteRefused(ticket)) return;
      const existing = await readStoredStudioOutbox(session.userId);
      const nextQueue = coalesceStudioOutboxOp(existing.ops, op);
      await writeStoredStudioOutbox(session.userId, nextQueue, existing.unrecognized);
      updateStatus({ mode: 'syncing', pendingCount: nextQueue.length });
      await flushStudioOutboxInternal(session.userId);
    })
    .catch(() => {
      // Ignore unexpected background queue error; item stays persisted in outbox
    });
}

export function enqueueCurrentSettingsMutation(): void {
  if (applyingRemotePatch) return;
  const settings = buildCurrentSettingsPayload();
  if (!settings) return;
  enqueueStudioMutation({ kind: 'upsert_settings', settings });
}

function isAlreadyDeletedConstraintError(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  return error.code === 'P0001' || Boolean(error.message && error.message.includes('record deleted'));
}

async function executeSingleOutboxOp(userId: string, op: StudioOutboxOp, signal: AbortSignal): Promise<boolean> {
  const sb = activeDriver().getClient();
  try {
    switch (op.kind) {
      case 'upsert_tx': {
        const { tx } = op;
        const { error } = await withAbortSignal(
          sb.from('ledger_transactions').upsert(
            {
              user_id: userId,
              id: tx.id,
              kind: tx.kind,
              amount_cny: tx.amountCny,
              category_id: tx.categoryId,
              account_id: tx.accountId,
              to_account_id: tx.toAccountId ?? null,
              note: tx.note,
              local_day: tx.localDay,
              owner: tx.owner ?? 'me',
              ledger_id: tx.ledgerId ?? 'ledger-daily',
              recurring_rule_id: tx.recurringRuleId ?? null,
              created_at: tx.createdAt,
              deleted_at: null,
            },
            { onConflict: 'user_id,id' },
          ),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'delete_tx': {
        const { error } = await withAbortSignal(
          sb
            .from('ledger_transactions')
            .update({ deleted_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('id', op.id),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'upsert_settings': {
        const { settings } = op;
        const { error } = await withAbortSignal(
          sb.from('ledger_settings').upsert(
            {
              user_id: userId,
              monthly_budget_cny: Math.max(100, settings.monthlyBudgetCny || 6000),
              currency_symbol: settings.currencySymbol || '¥',
              ledger_books: settings.ledgerBooks as unknown as Json,
              recurring_rules: settings.recurringRules as unknown as Json,
              wealth_plan: settings.wealthPlan as unknown as Json,
              couple_profile: settings.coupleProfile as unknown as Json,
              quick_presets: settings.quickPresets as unknown as Json,
              account_initial_balances: settings.accountInitialBalances as unknown as Json,
              chat_messages: settings.chatMessages.slice(-KEEP_LATEST) as unknown as Json,
              pledge_vault: settings.pledgeVault as unknown as Json,
              sanctuary_stage: settings.sanctuaryStage as unknown as Json,
              time_capsules: settings.timeCapsules as unknown as Json,
            },
            { onConflict: 'user_id' },
          ),
          signal,
        );
        return !error;
      }
      case 'upsert_block': {
        const { block } = op;
        const { error } = await withAbortSignal(
          sb.from('time_blocks').upsert(
            {
              user_id: userId,
              id: block.id,
              local_day: block.localDay,
              start_minute: block.startMinute,
              end_minute: block.endMinute,
              duration_minutes: block.durationMinutes,
              category: block.category,
              title: block.title,
              goal_id: block.goalId,
              note: block.note,
              recorded_at: block.recordedAt,
              deleted_at: null,
            },
            { onConflict: 'user_id,id' },
          ),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'delete_block': {
        const { error } = await withAbortSignal(
          sb
            .from('time_blocks')
            .update({ deleted_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('id', op.id),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'upsert_goal': {
        const { goal } = op;
        const { error } = await withAbortSignal(
          sb.from('mastery_goals').upsert(
            {
              user_id: userId,
              id: goal.id,
              title: goal.title,
              category: goal.category,
              target_hours: goal.targetHours,
              daily_target_minutes: goal.dailyTargetMinutes,
              prior_hours: goal.priorHours,
              created_at: goal.createdAt,
              deleted_at: null,
            },
            { onConflict: 'user_id,id' },
          ),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'delete_goal': {
        const { error } = await withAbortSignal(
          sb
            .from('mastery_goals')
            .update({ deleted_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('id', op.id),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'upsert_milestone': {
        const { milestone } = op;
        const { error } = await withAbortSignal(
          sb.from('life_milestones').upsert(
            {
              user_id: userId,
              id: milestone.id,
              title: milestone.title,
              target_date: milestone.targetDate,
              category: milestone.category,
              recurring_annual: milestone.recurringAnnual,
              prep_note: milestone.prepNote,
              created_at: milestone.createdAt,
              deleted_at: null,
            },
            { onConflict: 'user_id,id' },
          ),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'delete_milestone': {
        const { error } = await withAbortSignal(
          sb
            .from('life_milestones')
            .update({ deleted_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('id', op.id),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'upsert_okr': {
        const { objective } = op;
        const { error } = await withAbortSignal(
          sb.from('okr_objectives').upsert(
            {
              user_id: userId,
              id: objective.id,
              period: objective.period,
              title: objective.title,
              category: objective.category,
              confidence: objective.confidence,
              key_results: objective.keyResults as unknown as Json,
              created_at: objective.createdAt,
              deleted_at: null,
            },
            { onConflict: 'user_id,id' },
          ),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'delete_okr': {
        const { error } = await withAbortSignal(
          sb
            .from('okr_objectives')
            .update({ deleted_at: new Date().toISOString() })
            .eq('user_id', userId)
            .eq('id', op.id),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
      case 'upsert_habit': {
        const { habit } = op;
        const { error } = await withAbortSignal(
          sb.from('habit_checkins').upsert(
            {
              user_id: userId,
              id: habit.id,
              title: habit.title,
              category: habit.category,
              weekly_target_days: habit.weeklyTargetDays,
              completed_days: habit.completedDays,
              deleted_at: null,
            },
            { onConflict: 'user_id,id' },
          ),
          signal,
        );
        return !error || isAlreadyDeletedConstraintError(error);
      }
    }
  } catch {
    return false;
  }
}

async function flushStudioOutboxInternal(userId: string, signal?: AbortSignal): Promise<StudioOutboxOp[]> {
  const epoch = signOutEpoch;
  const ticket = deviceWriteTicket();
  // Only the recognized ops are pushed. The unrecognized entries are never sent and never counted as synced; they
  // go back into the key with whatever is left (writeStoredStudioOutbox), and the key is removed only when empty.
  const { ops: queue, unrecognized } = await readStoredStudioOutbox(userId);
  if (epoch !== signOutEpoch) return [];
  if (queue.length === 0) {
    updateStatus({ mode: 'synced', pendingCount: 0, lastSyncedAt: new Date().toISOString() });
    return [];
  }
  const stop = anySignal(signal, accountWriteSignal());
  const remaining: StudioOutboxOp[] = [];
  for (const [index, op] of queue.entries()) {
    // Aborted (sign-out timed out or the person is leaving) or the queue was dropped: send nothing more.
    // The ops not sent stay queued, unless the queue was dropped (then nothing is written back below).
    if (stop.aborted || epoch !== signOutEpoch) {
      remaining.push(...queue.slice(index));
      break;
    }
    const ok = await executeSingleOutboxOp(userId, op, stop);
    if (!ok) {
      remaining.push(op);
    }
  }
  // The person signed out (and chose to drop the queue) while this push was in flight.
  if (epoch !== signOutEpoch || deviceWriteRefused(ticket)) return remaining;
  await writeStoredStudioOutbox(userId, remaining, unrecognized);
  updateStatus({
    mode: remaining.length === 0 ? 'synced' : 'offline-queued',
    pendingCount: remaining.length,
    lastSyncedAt: remaining.length === 0 ? new Date().toISOString() : currentStatus.lastSyncedAt,
  });
  return remaining;
}

export async function flushStudioOutbox(userId: string, signal?: AbortSignal): Promise<StudioOutboxOp[]> {
  let result: StudioOutboxOp[] = [];
  outboxChain = outboxChain.then(async () => {
    result = await flushStudioOutboxInternal(userId, signal);
  });
  await outboxChain;
  return result;
}

/**
 * Full bidirectional cloud sync for all Studio modules (bookkeeping, wish vault,
 * time blocks, mastery goals, life milestones, OKRs, and daily habits).
 */
export async function syncStudioWithCloud(): Promise<void> {
  const drv = activeDriver();
  if (registeredAccessors && drv.isLocalMode()) {
    // Local mode pushes nothing, but its owner check still runs: owner = local, and an account's data is not shown.
    try {
      await confirmLocalStudioOwner();
    } catch {
      // The gate records the failure; Studio shows its error state.
    }
    updateStatus({ mode: 'local', pendingCount: 0 });
    return;
  }
  if (!registeredAccessors || !drv.isConfigured()) {
    updateStatus({ mode: 'local', pendingCount: 0 });
    return;
  }
  if (syncInFlight) return syncInFlight;

  const epoch = signOutEpoch;
  // A sign-out since this sync began (with or without the Studio chunk, so with or without an epoch bump) makes it stale.
  const ticket = deviceWriteTicket();
  const stale = () => epoch !== signOutEpoch || deviceWriteRefused(ticket);
  syncInFlight = (async () => {
    try {
      const session = await drv.getSession();
      if (!session) {
        updateStatus({ mode: 'local', pendingCount: 0 });
        return;
      }
      // Signed out while the session was being read: that session is gone. Never write its id back as the owner.
      if (stale()) return;

      // The sign-in owner guard runs before anything is pushed or shown. If the quarantine copy fails, stop here:
      // the gate stays closed and nothing local is pushed.
      let ownerOutcome: Awaited<ReturnType<typeof confirmStudioOwner>>;
      try {
        ownerOutcome = await confirmStudioOwner(session.userId);
      } catch (error) {
        if (error instanceof StudioOwnerCheckStale) return;
        updateStatus({ mode: 'offline-queued' });
        return;
      }
      // Signed out during the owner check (epoch or device ticket): stop before anything is read, pushed or applied.
      if (stale()) return;

      const pendingBefore = await readStudioOutbox(session.userId);
      updateStatus({ mode: 'syncing', pendingCount: pendingBefore.length });

      const remainingOps = await flushStudioOutbox(session.userId);
      const sb = drv.getClient();

      const [txRes, settingsRes, blocksRes, goalsRes, msRes, okrRes, habitsRes] = await Promise.all([
        liveRows(sb.from('ledger_transactions').select('*'))
          .order('local_day', { ascending: false })
          .order('created_at', { ascending: false }),
        sb.from('ledger_settings').select('*').eq('user_id', session.userId).limit(1),
        liveRows(sb.from('time_blocks').select('*'))
          .order('local_day', { ascending: false })
          .order('start_minute', { ascending: true }),
        liveRows(sb.from('mastery_goals').select('*')),
        liveRows(sb.from('life_milestones').select('*')),
        liveRows(sb.from('okr_objectives').select('*')),
        liveRows(sb.from('habit_checkins').select('*')),
      ]);

      // Signed out while fetching: never apply this account's rows to the now signed-out device.
      if (stale()) return;

      // Guard against mocked non-array responses in unrelated E2E tests
      if (
        txRes.error ||
        blocksRes.error ||
        !Array.isArray(txRes.data) ||
        !Array.isArray(blocksRes.data) ||
        !Array.isArray(goalsRes.data) ||
        !Array.isArray(msRes.data) ||
        !Array.isArray(okrRes.data) ||
        !Array.isArray(habitsRes.data)
      ) {
        const currentRemaining = await readStudioOutbox(session.userId);
        updateStatus({
          mode: currentRemaining.length > 0 ? 'offline-queued' : 'synced',
          pendingCount: currentRemaining.length,
        });
        return;
      }

      const remoteTxs: LedgerTransaction[] = txRes.data.map((row) => ({
        id: row.id,
        kind: row.kind as LedgerEntryKind,
        amountCny: Number(row.amount_cny),
        categoryId: row.category_id as LedgerCategoryId,
        accountId: row.account_id as LedgerAccountId,
        toAccountId: (row.to_account_id ?? undefined) as LedgerAccountId | undefined,
        note: row.note,
        localDay: row.local_day,
        createdAt: row.created_at,
        owner: (row.owner || 'me') as LedgerOwnerId,
        ledgerId: row.ledger_id || 'ledger-daily',
        recurringRuleId: row.recurring_rule_id ?? undefined,
      }));

      const remoteBlocks: TimeBlockItem[] = blocksRes.data.map((row) => ({
        id: row.id,
        localDay: row.local_day,
        startMinute: row.start_minute,
        endMinute: row.end_minute,
        durationMinutes: row.duration_minutes,
        category: row.category as TimeBlockCategory,
        title: row.title,
        goalId: row.goal_id,
        note: row.note,
        recordedAt: row.recorded_at,
      }));

      const remoteGoals: MasteryGoal[] = goalsRes.data.map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category as TimeBlockCategory,
        targetHours: Number(row.target_hours),
        dailyTargetMinutes: row.daily_target_minutes,
        priorHours: Number(row.prior_hours),
        createdAt: row.created_at,
      }));

      const remoteMilestones: LifeMilestone[] = msRes.data.map((row) => ({
        id: row.id,
        title: row.title,
        targetDate: row.target_date,
        category: row.category as MilestoneCategory,
        recurringAnnual: row.recurring_annual,
        prepNote: row.prep_note,
        createdAt: row.created_at,
      }));

      const remoteOkrs: OkrObjective[] = okrRes.data.map((row) => ({
        id: row.id,
        period: row.period,
        title: row.title,
        category: row.category as OkrCategory,
        confidence: row.confidence,
        keyResults: Array.isArray(row.key_results) ? (row.key_results as unknown as OkrKeyResult[]) : [],
        createdAt: row.created_at,
      }));

      const remoteHabits: HabitItem[] = habitsRes.data.map((row) => ({
        id: row.id,
        title: row.title,
        category: row.category as OkrCategory,
        weeklyTargetDays: row.weekly_target_days,
        completedDays: Array.isArray(row.completed_days) ? row.completed_days : [],
      }));

      const rawSettings = Array.isArray(settingsRes.data) ? settingsRes.data[0] : settingsRes.data;
      const remoteSettingsRow =
        rawSettings && typeof rawSettings === 'object' && typeof rawSettings.user_id === 'string'
          ? rawSettings
          : null;

      // First-time cloud seed: if the user's cloud tables are empty and this device already has
      // user-entered Studio data from before cloud sync, upload it once instead of wiping it.
      const cloudEmpty =
        remoteTxs.length === 0 &&
        !remoteSettingsRow &&
        remoteBlocks.length === 0 &&
        remoteGoals.length === 0 &&
        remoteMilestones.length === 0 &&
        remoteOkrs.length === 0 &&
        remoteHabits.length === 0;

      const localBk = registeredAccessors.readBookkeeping();
      const localBlocks = registeredAccessors.readTimeBlocks();
      const localVault = registeredAccessors.readPledgeVault();

      if (
        cloudEmpty &&
        ownerOutcome !== 'reset' &&
        (localBk.transactions.length > 0 || localBlocks.length > 0 || localVault.ledger.length > 0)
      ) {
        const seedOps: StudioOutboxOp[] = [
          ...localBk.transactions.map((tx): StudioOutboxOp => ({ kind: 'upsert_tx', tx })),
          ...localBlocks.map((block): StudioOutboxOp => ({ kind: 'upsert_block', block })),
        ];
        const settingsPayload = buildCurrentSettingsPayload();
        if (settingsPayload) {
          seedOps.push({ kind: 'upsert_settings', settings: settingsPayload });
        }
        // Seeding replaces the ops; the unrecognized entries stay in the key.
        const { unrecognized } = await readStoredStudioOutbox(session.userId);
        await writeStoredStudioOutbox(session.userId, [...remainingOps, ...seedOps], unrecognized);
        await flushStudioOutbox(session.userId);
        hydratedUserId = session.userId;
        return;
      }

      // Overlay any remaining offline outbox mutations on top of fetched remote state
      const txUpserts = remainingOps
        .filter((op): op is Extract<StudioOutboxOp, { kind: 'upsert_tx' }> => op.kind === 'upsert_tx')
        .map((op) => op.tx);
      const txDeletes = new Set(
        remainingOps
          .filter((op): op is Extract<StudioOutboxOp, { kind: 'delete_tx' }> => op.kind === 'delete_tx')
          .map((op) => op.id),
      );
      const mergedTxs = overlayOutboxItems(remoteTxs, txUpserts, txDeletes, (a, b) =>
        b.localDay.localeCompare(a.localDay) || b.createdAt.localeCompare(a.createdAt),
      );

      const blockUpserts = remainingOps
        .filter((op): op is Extract<StudioOutboxOp, { kind: 'upsert_block' }> => op.kind === 'upsert_block')
        .map((op) => op.block);
      const blockDeletes = new Set(
        remainingOps
          .filter((op): op is Extract<StudioOutboxOp, { kind: 'delete_block' }> => op.kind === 'delete_block')
          .map((op) => op.id),
      );
      const mergedBlocks = overlayOutboxItems(remoteBlocks, blockUpserts, blockDeletes, (a, b) =>
        a.startMinute - b.startMinute,
      );

      const pendingSettings = remainingOps.find(
        (op): op is Extract<StudioOutboxOp, { kind: 'upsert_settings' }> => op.kind === 'upsert_settings',
      )?.settings;

      applyingRemotePatch = true;
      try {
        const curBk = registeredAccessors.readBookkeeping();
        if (pendingSettings) {
          registeredAccessors.applyBookkeeping({
            ...curBk,
            monthlyBudgetCny: pendingSettings.monthlyBudgetCny,
            currencySymbol: pendingSettings.currencySymbol,
            ledgerBooks: pendingSettings.ledgerBooks,
            recurringRules: pendingSettings.recurringRules,
            wealthPlan: pendingSettings.wealthPlan,
            coupleProfile: pendingSettings.coupleProfile,
            quickPresets: pendingSettings.quickPresets,
            accountInitialBalances: pendingSettings.accountInitialBalances,
            chatMessages: pendingSettings.chatMessages,
            transactions: mergedTxs,
          });
          registeredAccessors.applyPledgeVault(pendingSettings.pledgeVault);
          registeredAccessors.applySanctuaryStage(pendingSettings.sanctuaryStage);
          registeredAccessors.applyTimeCapsules(pendingSettings.timeCapsules);
        } else if (remoteSettingsRow) {
          registeredAccessors.applyBookkeeping({
            monthlyBudgetCny: Number(remoteSettingsRow.monthly_budget_cny) || curBk.monthlyBudgetCny,
            currencySymbol: remoteSettingsRow.currency_symbol || curBk.currencySymbol,
            ledgerBooks:
              Array.isArray(remoteSettingsRow.ledger_books) && remoteSettingsRow.ledger_books.length > 0
                ? (remoteSettingsRow.ledger_books as unknown as LedgerBook[])
                : curBk.ledgerBooks,
            recurringRules:
              Array.isArray(remoteSettingsRow.recurring_rules) && remoteSettingsRow.recurring_rules.length > 0
                ? (remoteSettingsRow.recurring_rules as unknown as RecurringLedgerRule[])
                : curBk.recurringRules,
            wealthPlan:
              remoteSettingsRow.wealth_plan && typeof remoteSettingsRow.wealth_plan === 'object'
                ? ({ ...curBk.wealthPlan, ...(remoteSettingsRow.wealth_plan as unknown as Partial<WealthPlanConfig>) })
                : curBk.wealthPlan,
            coupleProfile:
              remoteSettingsRow.couple_profile && typeof remoteSettingsRow.couple_profile === 'object'
                ? ({ ...curBk.coupleProfile, ...(remoteSettingsRow.couple_profile as unknown as Partial<CoupleTeamProfile>) })
                : curBk.coupleProfile,
            quickPresets:
              Array.isArray(remoteSettingsRow.quick_presets) && remoteSettingsRow.quick_presets.length > 0
                ? (remoteSettingsRow.quick_presets as unknown as QuickLedgerPreset[])
                : curBk.quickPresets,
            accountInitialBalances:
              remoteSettingsRow.account_initial_balances && typeof remoteSettingsRow.account_initial_balances === 'object'
                ? (remoteSettingsRow.account_initial_balances as unknown as Partial<Record<LedgerAccountId, number>>)
                : curBk.accountInitialBalances,
            chatMessages: Array.isArray(remoteSettingsRow.chat_messages)
              ? (remoteSettingsRow.chat_messages as unknown as CoupleChatMessage[])
              : curBk.chatMessages,
            transactions: mergedTxs,
          });
          if (
            remoteSettingsRow.pledge_vault &&
            typeof remoteSettingsRow.pledge_vault === 'object' &&
            Object.keys(remoteSettingsRow.pledge_vault as object).length > 0
          ) {
            registeredAccessors.applyPledgeVault(
              remoteSettingsRow.pledge_vault as unknown as PledgeVaultState,
            );
          }
          if (
            remoteSettingsRow.sanctuary_stage &&
            typeof remoteSettingsRow.sanctuary_stage === 'object' &&
            Object.keys(remoteSettingsRow.sanctuary_stage as object).length > 0
          ) {
            registeredAccessors.applySanctuaryStage(
              remoteSettingsRow.sanctuary_stage as unknown as SanctuaryStageState,
            );
          }
          if (Array.isArray(remoteSettingsRow.time_capsules) && remoteSettingsRow.time_capsules.length > 0) {
            registeredAccessors.applyTimeCapsules(
              remoteSettingsRow.time_capsules as unknown as TimeCapsuleItem[],
            );
          }
        } else {
          registeredAccessors.applyBookkeeping({
            ...curBk,
            transactions: mergedTxs,
          });
        }

        registeredAccessors.applyTimeBlocks(mergedBlocks);

        const goalUpserts = remainingOps
          .filter((op): op is Extract<StudioOutboxOp, { kind: 'upsert_goal' }> => op.kind === 'upsert_goal')
          .map((op) => op.goal);
        const goalDeletes = new Set(
          remainingOps
            .filter((op): op is Extract<StudioOutboxOp, { kind: 'delete_goal' }> => op.kind === 'delete_goal')
            .map((op) => op.id),
        );
        if (remoteGoals.length > 0 || goalUpserts.length > 0 || goalDeletes.size > 0) {
          const baseGoals = remoteGoals.length > 0 ? remoteGoals : registeredAccessors.readMasteryGoals();
          registeredAccessors.applyMasteryGoals(overlayOutboxItems(baseGoals, goalUpserts, goalDeletes));
        }

        const msUpserts = remainingOps
          .filter((op): op is Extract<StudioOutboxOp, { kind: 'upsert_milestone' }> => op.kind === 'upsert_milestone')
          .map((op) => op.milestone);
        const msDeletes = new Set(
          remainingOps
            .filter((op): op is Extract<StudioOutboxOp, { kind: 'delete_milestone' }> => op.kind === 'delete_milestone')
            .map((op) => op.id),
        );
        if (remoteMilestones.length > 0 || msUpserts.length > 0 || msDeletes.size > 0) {
          const baseMs = remoteMilestones.length > 0 ? remoteMilestones : registeredAccessors.readMilestones();
          registeredAccessors.applyMilestones(overlayOutboxItems(baseMs, msUpserts, msDeletes));
        }

        const okrUpserts = remainingOps
          .filter((op): op is Extract<StudioOutboxOp, { kind: 'upsert_okr' }> => op.kind === 'upsert_okr')
          .map((op) => op.objective);
        const okrDeletes = new Set(
          remainingOps
            .filter((op): op is Extract<StudioOutboxOp, { kind: 'delete_okr' }> => op.kind === 'delete_okr')
            .map((op) => op.id),
        );
        if (remoteOkrs.length > 0 || okrUpserts.length > 0 || okrDeletes.size > 0) {
          const baseOkrs = remoteOkrs.length > 0 ? remoteOkrs : registeredAccessors.readOkrs();
          registeredAccessors.applyOkrs(overlayOutboxItems(baseOkrs, okrUpserts, okrDeletes));
        }

        const habitUpserts = remainingOps
          .filter((op): op is Extract<StudioOutboxOp, { kind: 'upsert_habit' }> => op.kind === 'upsert_habit')
          .map((op) => op.habit);
        if (remoteHabits.length > 0 || habitUpserts.length > 0) {
          const baseHabits = remoteHabits.length > 0 ? remoteHabits : registeredAccessors.readHabits();
          registeredAccessors.applyHabits(overlayOutboxItems(baseHabits, habitUpserts, new Set()));
        }
      } finally {
        applyingRemotePatch = false;
      }

      hydratedUserId = session.userId;
      updateStatus({
        mode: remainingOps.length > 0 ? 'offline-queued' : 'synced',
        pendingCount: remainingOps.length,
        lastSyncedAt: remainingOps.length === 0 ? new Date().toISOString() : currentStatus.lastSyncedAt,
      });
    } finally {
      syncInFlight = null;
    }
  })();

  return syncInFlight;
}

/**
 * Clears local Studio mirrors and outbox on sign-out so a subsequent user on the
 * same device cannot view the previous person's ledger, time blocks, or OKRs.
 */
export async function clearStudioOnSignOut(userId?: string | null): Promise<void> {
  signOutEpoch += 1;
  hydratedUserId = null;
  setConfirmedStudioOwner(null);
  setStudioOwnerCheckFailed(null);
  setStudioOwnerHeld(null);
  holdStorageKeys(null);
  resetAllLocalStudioStores();
  await writeStoredOwner(null);
  updateStatus({ mode: 'local', pendingCount: 0, lastSyncedAt: null });
  // The resets' mirror writes may still be on their way to a slow store; let them land first, or they land after the delete.
  await settlePersistedMirrorWrites();
  try {
    // Memory is back to the defaults above; now the stored copies go, from the same list the key sweep uses
    // (studio-storage-keys.ts). The resets' own mirror writes were queued before this point, so they land first.
    // The outbox: this account's only; with no user id (expired session) none, so unsynced changes are kept.
    const keys = [...SIGN_OUT_CLEARED_KEYS, ...(userId ? [outboxKey(userId)] : [])];
    if (typeof localStorage !== 'undefined') for (const k of keys) localStorage.removeItem(k);
    const store = await localStore();
    await Promise.all(keys.map((k) => store.removeItem(k)));
  } catch {
    // Ignore storage clear errors during sign-out
  }
}

/** Resolves once no outbox push queued so far is still running. */
export async function settleStudioOutbox(): Promise<void> {
  await outboxChain.catch(() => undefined);
}

/**
 * 「仍然退出」: drops this user's outbox before sign-out. With `null` (no user id, e.g. an expired session)
 * it drops nothing: those changes stay on the device. Bumping the epoch makes any push that is still unwinding
 * stop and never write the queue back.
 */
export async function discardStudioOutbox(userId: string | null): Promise<void> {
  signOutEpoch += 1;
  if (!userId) return;
  const keys = [outboxKey(userId)];
  try {
    if (typeof localStorage !== 'undefined') for (const k of keys) localStorage.removeItem(k);
    const store = await localStore();
    await Promise.all(keys.map((k) => store.removeItem(k)));
  } catch {
    // Ignore storage errors; the full sign-out clear runs again afterwards.
  }
  updateStatus({ pendingCount: 0 });
}

/**
 * Unsynced Studio ops that sign-out would drop: that user's queue. With `null` (no live session) it is 0,
 * because that sign-out drops no queue. With a user id the queue is read strictly: one that cannot be read
 * (storage throws, broken JSON, valid JSON that is not a list) throws instead of counting 0, so the sign-out
 * hook counts it as 1 and marks the number unknown. A list with entries that have no string kind counts its
 * readable entries plus 1 for the rest and flags the number unknown (classifyStudioOutboxItems).
 * (The push path reads the same list leniently and keeps the unrecognized entries: readStoredStudioOutbox.)
 */
export async function countStudioOutboxOps(userId: string | null): Promise<number> {
  if (!userId) return 0;
  let raw: string | null = null;
  if (typeof localStorage !== 'undefined') raw = localStorage.getItem(outboxKey(userId));
  if (raw === null) raw = await (await localStore()).getItem(outboxKey(userId));
  const items: unknown = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(items)) throw new TypeError('unreadable Studio outbox');
  // An entry without a string kind is data we cannot interpret: the count includes the readable ones, and the
  // number is flagged unknown (never 0, never a silently skipped entry). The hook resets the flag before each count.
  const { count, unknown } = classifyStudioOutboxItems(items);
  if (unknown) setStudioPendingUnknown(true);
  return count;
}
