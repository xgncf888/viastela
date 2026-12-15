/**
 * The one list of what sign-out removes from this device: Studio's keys and the other per-account tools'.
 * The only file allowed to spell these keys (eslint: no-restricted-syntax), so every sign-out clear (the real
 * Studio clear, the key sweep when the Studio chunk could not be loaded, and clearLocalModeData) wipes exactly
 * the same list. This file has no imports on purpose: the first screen loads it.
 *
 * Not account data, so sign-out keeps them: device preferences (theme, language, market colours and refresh
 * rate) and the market quote cache.
 */
export const STUDIO_STORE_KEYS = {
  bookkeeping: 'viastela.bookkeeping.v1',
  pledgeVault: 'viastela.pledge_vault.v1',
  timeCapsules: 'viastela.time_capsules.v1',
  sanctuaryStage: 'viastela.sanctuary_stage.v1',
  milestones: 'viastela.life_milestones.v1',
  okrs: 'viastela.okr_objectives.v1',
  habits: 'viastela.daily_habits.v1',
  timeBlocks: 'viastela.timeblocks.v1',
  masteryGoals: 'viastela.mastery_goals.v1',
  activeTimer: 'viastela.active_timer.v1',
} as const;

/** One account's data outside Studio sync. */
export const ACCOUNT_DATA_KEYS = {
  wearableTelemetry: 'viastela.wearable.telemetry.v1',
  wearableHrHistory: 'viastela.wearable.hr_history.v1',
  wearableGrants: 'viastela.wearable.grants.v1',
  wearableAutosyncDay: 'viastela.wearable.autosync_day.v1',
  knowledgeGraph: 'viastela.knowledge_graph.v1',
  timePricing: 'viastela.time_pricing.v1',
  marketWatchlist: 'viastela.market.watchlist.v1',
  marketFinnhubKey: 'viastela.market.finnhub_key.v1',
} as const;

/** Per-account unsynced Studio changes: this prefix plus the user id. */
export const STUDIO_OUTBOX_PREFIX = 'viastela.studio-outbox.v1.';
/** Which account the Studio mirrors on this device belong to. */
export const STUDIO_OWNER_KEY = 'viastela.studio-owner.v1';

/**
 * Quarantined Studio data: `<prefix><login ms>:<original key>`, a byte-identical copy of a store found with no owner
 * at sign-in (studio-sync.ts confirmStudioOwner). Not shown, not pushed, not counted at sign-out, and not removed by
 * sign-out: it is not the signed-out account's. Only clearLocalModeData (dev-only) deletes it.
 */
export const STUDIO_ORPHAN_PREFIX = 'viastela.studio-orphan.v1:';

export function studioOrphanKey(stamp: number, originalKey: string): string {
  return `${STUDIO_ORPHAN_PREFIX}${stamp}:${originalKey}`;
}

export function isStudioOrphanKey(key: string): boolean {
  return key.startsWith(STUDIO_ORPHAN_PREFIX);
}

/**
 * Set when a sign-out starts clearing this device and removed once it has finished. A start that finds it finishes
 * the cleanup before anything renders (auth.ts finishInterruptedSignOut). Not account data and not in the cleared list:
 * it is what says the list still has to go.
 */
export const SIGN_OUT_PENDING_KEY = 'viastela.signout-pending.v1';

/** Every fixed Studio key (not the per-account outbox keys). */
export const STUDIO_FIXED_KEYS: readonly string[] = [...Object.values(STUDIO_STORE_KEYS), STUDIO_OWNER_KEY];

/** The stored owner of Studio data recorded in local mode (no account). Never a user id. */
export const STUDIO_LOCAL_OWNER = 'local';

/**
 * THE list of stores the owner guard empties (studio-sync.ts loginResetters must reset exactly these: its type is a
 * Record over this list) and therefore quarantines: every Studio store plus the two account tools the reset covers,
 * time pricing and the knowledge graph. Wearable and market data are not in it (not reset at sign-in).
 */
export const STUDIO_RESET_KEYS = [
  STUDIO_STORE_KEYS.bookkeeping,
  STUDIO_STORE_KEYS.pledgeVault,
  STUDIO_STORE_KEYS.timeCapsules,
  STUDIO_STORE_KEYS.sanctuaryStage,
  STUDIO_STORE_KEYS.milestones,
  STUDIO_STORE_KEYS.okrs,
  STUDIO_STORE_KEYS.habits,
  STUDIO_STORE_KEYS.timeBlocks,
  STUDIO_STORE_KEYS.masteryGoals,
  STUDIO_STORE_KEYS.activeTimer,
  ACCOUNT_DATA_KEYS.timePricing,
  ACCOUNT_DATA_KEYS.knowledgeGraph,
] as const;

export type StudioResetKey = (typeof STUDIO_RESET_KEYS)[number];

/** Compile-time: every Studio store is in the reset list. */
const EVERY_STUDIO_STORE_IS_RESET: readonly StudioResetKey[] = Object.values(STUDIO_STORE_KEYS);
void EVERY_STUDIO_STORE_IS_RESET;

/** What a sign-in with no stored owner quarantines when any of it holds data: the same list the reset empties. */
export const STUDIO_QUARANTINE_KEYS: readonly StudioResetKey[] = STUDIO_RESET_KEYS;

/** Every fixed key sign-out removes. The outbox goes by account: see isStudioOutboxKeyToClear. */
export const SIGN_OUT_CLEARED_KEYS: readonly string[] = [...STUDIO_FIXED_KEYS, ...Object.values(ACCOUNT_DATA_KEYS)];

/**
 * The outbox keys a sign-out clears. An outbox key is the prefix plus the user id, so: that account's queue
 * only. With `null` (no user id, e.g. an expired session) nothing matches: those are changes the person saw
 * as saved, and another account cannot read this account's key anyway. Only `isAnyStudioOutboxKey` clears
 * every account's queue, and only clearLocalModeData (dev-only) uses it.
 */
export function isStudioOutboxKeyToClear(key: string, userId: string | null): boolean {
  return userId ? key === STUDIO_OUTBOX_PREFIX + userId : false;
}

/** Any account's outbox key. Only clearLocalModeData (dev-only) may use this to wipe every queue. */
export function isAnyStudioOutboxKey(key: string): boolean {
  return key.startsWith(STUDIO_OUTBOX_PREFIX);
}
