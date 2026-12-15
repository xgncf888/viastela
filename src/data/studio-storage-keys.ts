/**
 * Where Studio keeps its data on this device. One place, so the sign-out clear that runs when the Studio
 * chunk could not be loaded (studio-sign-out-hook.ts) wipes exactly what the real clear would. This file
 * has no imports on purpose: the first screen loads it.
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

/** Per-account unsynced Studio changes: this prefix plus the user id. */
export const STUDIO_OUTBOX_PREFIX = 'viastela.studio-outbox.v1.';
/** Which account the Studio mirrors on this device belong to. */
export const STUDIO_OWNER_KEY = 'viastela.studio-owner.v1';

/** Every fixed key (not the per-account outbox keys). */
export const STUDIO_FIXED_KEYS: readonly string[] = [...Object.values(STUDIO_STORE_KEYS), STUDIO_OWNER_KEY];
