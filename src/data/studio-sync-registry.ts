import { registerSignOutCleanup, registerSignOutPending } from './auth';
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
  resetMasteryGoals,
  resetTimeBlocks,
} from './time-block-tracker';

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
  });
  // Sign-out pushes the outbox first and refuses to clear it silently (see leaveDeviceSession).
  registerSignOutPending({
    pendingCount: countStudioOutboxOps,
    flush: async (userId, signal) => {
      await flushStudioOutbox(userId, signal);
    },
    settle: settleStudioOutbox,
    discard: discardStudioOutbox,
    subscribe: subscribeStudioSyncStatus,
  });
  registerSignOutCleanup((userId) => clearStudioOnSignOut(userId));
}
