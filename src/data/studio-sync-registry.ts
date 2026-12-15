import { resetKnowledgeGraphState } from '@/core/knowledge-graph-corner';

import type { SignOutPendingSource } from './auth';
import {
  applyRemoteBookkeepingState,
  readBookkeepingState,
  resetBookkeepingState,
} from './bookkeeping';
import {
  applyRemotePledgeVault,
  applyRemoteSanctuaryStageState,
  applyRemoteTimeCapsules,
  readPledgeVault,
  readSanctuaryStageState,
  readTimeCapsules,
  resetPledgeVault,
  resetSanctuaryStageState,
  resetTimeCapsules,
} from './life-gamification';
import {
  applyRemoteDailyHabits,
  applyRemoteLifeMilestones,
  applyRemoteOkrObjectives,
  readDailyHabits,
  readLifeMilestones,
  readOkrObjectives,
  resetDailyHabits,
  resetLifeMilestones,
  resetOkrObjectives,
} from './life-milestones-okr';
import {
  clearStudioOnSignOut,
  countStudioOutboxOps,
  discardStudioOutbox,
  flushStudioOutbox,
  registerStudioStateAccessors,
  settleStudioOutbox,
  subscribeStudioSyncStatus,
} from './studio-sync';
import {
  applyRemoteMasteryGoals,
  applyRemoteTimeBlocks,
  readMasteryGoals,
  readTimeBlocks,
  resetActiveTimer,
  resetMasteryGoals,
  resetTimeBlocks,
} from './time-block-tracker';
import { resetTimePricingConfig } from './time-pricing';

let initialized = false;

export function ensureStudioSyncRegistered(): void {
  if (initialized) return;
  initialized = true;
  registerStudioStateAccessors({
    readBookkeeping: readBookkeepingState,
    applyBookkeeping: applyRemoteBookkeepingState,
    resetBookkeeping: resetBookkeepingState,
    readPledgeVault,
    applyPledgeVault: applyRemotePledgeVault,
    resetPledgeVault,
    readSanctuaryStage: readSanctuaryStageState,
    applySanctuaryStage: applyRemoteSanctuaryStageState,
    resetSanctuaryStage: resetSanctuaryStageState,
    readTimeCapsules,
    applyTimeCapsules: applyRemoteTimeCapsules,
    resetTimeCapsules,
    readTimeBlocks,
    applyTimeBlocks: applyRemoteTimeBlocks,
    resetTimeBlocks,
    readMasteryGoals,
    applyMasteryGoals: applyRemoteMasteryGoals,
    resetMasteryGoals,
    readMilestones: readLifeMilestones,
    applyMilestones: applyRemoteLifeMilestones,
    resetMilestones: resetLifeMilestones,
    readOkrs: readOkrObjectives,
    applyOkrs: applyRemoteOkrObjectives,
    resetOkrs: resetOkrObjectives,
    readHabits: readDailyHabits,
    applyHabits: applyRemoteDailyHabits,
    resetHabits: resetDailyHabits,
    resetActiveTimer,
    resetAccountData: () => {
      resetTimePricingConfig();
      resetKnowledgeGraphState();
    },
  });
}

/**
 * What sign-out needs from Studio (see leaveDeviceSession). It is registered with auth.ts by the small
 * first-screen hook (studio-sign-out-hook.ts), which loads this through the Studio chunk, so the duties
 * exist even before the chunk has finished downloading. Nothing registers it from in here.
 */
export type StudioSignOutImpl = Required<SignOutPendingSource> & {
  clear: (userId: string | null) => Promise<void>;
};

export const studioSignOut: StudioSignOutImpl = {
  pendingCount: countStudioOutboxOps,
  flush: async (userId, signal) => {
    await flushStudioOutbox(userId, signal);
  },
  settle: settleStudioOutbox,
  discard: discardStudioOutbox,
  subscribe: subscribeStudioSyncStatus,
  clear: (userId) => clearStudioOnSignOut(userId),
};
