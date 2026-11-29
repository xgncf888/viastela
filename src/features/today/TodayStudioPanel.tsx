import { lazy, Suspense, useState } from 'react';
import { Platform, View } from 'react-native';

import { detectRuntimeHostMode } from '@/core/charioteer-plugin';
import { shiftLocalDay } from '@/core/local-day';
import type { StudyRecord } from '@/core/study';
import type { TrainingSet } from '@/core/training';
import { recordsOnDay, type WeightRecord } from '@/core/weight-stats';
import { ensureStudioSyncRegistered } from '@/data/studio-sync-registry';
import { openRecordSheet, type RecordSheetKind } from '@/features/record/record-sheet-store';
import { Stack } from '@/ui/layout';
import { LifeSynergyPlaygroundHub } from '@/ui/LifeSynergyPlaygroundHub';
import { OneTapSmartFlowCard } from '@/ui/OneTapSmartFlowCard';
import { IsometricStudioStage, type SpatialModuleFilter } from '@/ui/IsometricStudioStage';

ensureStudioSyncRegistered();

const LazyTimeBlockMasteryHub = lazy(() =>
  import('@/ui/TimeBlockMasteryHub').then((m) => ({ default: m.TimeBlockMasteryHub })),
);
const LazyWearableSyncHub = lazy(() =>
  import('@/ui/WearableSyncHub').then((m) => ({ default: m.WearableSyncHub })),
);
const LazyLifeMilestonesOkrHub = lazy(() =>
  import('@/ui/LifeMilestonesOkrHub').then((m) => ({ default: m.LifeMilestonesOkrHub })),
);

export default function TodayStudioPanel({
  accountingDay,
  latestWeightKg,
  loggedCount,
  weightRecords,
  trainingSets,
  studyRecords,
  todayWeightCount,
  todayTrainingCount,
  todayTrainingVolumeKg,
  todayStudyCount,
  todayStudyMinutes,
  onSaveWeight,
  onSaveStudy,
  onSaveWorkout,
}: {
  accountingDay: string;
  latestWeightKg: number | null;
  loggedCount: number;
  weightRecords: readonly WeightRecord[];
  trainingSets: readonly TrainingSet[];
  studyRecords: readonly StudyRecord[];
  todayWeightCount: number;
  todayTrainingCount: number;
  todayTrainingVolumeKg: number;
  todayStudyCount: number;
  todayStudyMinutes: number;
  onSaveWeight: (kg: number) => Promise<unknown>;
  onSaveStudy: (input: { topic: string; durationMinutes: number; note: string | null }) => Promise<unknown>;
  onSaveWorkout: (input: {
    exercise: string;
    reps: number;
    weightKg: number | null;
    bandLevel: string | null;
  }) => Promise<unknown>;
}) {
  const [activeModuleFilter, setActiveModuleFilter] = useState<SpatialModuleFilter>('all');

  const activeWeightDays = Array.from({ length: 7 }, (_, index) => {
    const dayKey = shiftLocalDay(accountingDay, -(6 - index));
    return recordsOnDay(weightRecords, dayKey).length > 0 ? 1 : 0;
  }).reduce<number>((sum, val) => sum + val, 0);

  const hostMode =
    Platform.OS === 'web' && typeof window !== 'undefined'
      ? detectRuntimeHostMode({
          hasHostGlobal: Boolean(
            (window as unknown as { __charioteerHost?: unknown }).__charioteerHost,
          ),
          search: window.location?.search ?? '',
        })
      : 'standalone';

  const openScope = () => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const bridge = (
      window as unknown as {
        __viastelaDesktop?: { openScopeModal?: () => void };
      }
    ).__viastelaDesktop;
    bridge?.openScopeModal?.();
  };

  return (
    <Stack gap="md">
      <View testID="today-workbench-console"><IsometricStudioStage
        mode={hostMode}
        localDay={accountingDay}
        latestWeightKg={latestWeightKg}
        loggedCount={loggedCount}
        activeWeightDays={activeWeightDays}
        trainingSetsCount={todayTrainingCount}
        trainingVolumeKg={todayTrainingVolumeKg}
        studyMinutes={todayStudyMinutes}
        studyCount={todayStudyCount}
        activeModuleFilter={activeModuleFilter}
        onSelectModuleFilter={setActiveModuleFilter}
        onQuickWeight={() => openRecordSheet(latestWeightKg ?? undefined, 'weight')}
        onQuickTraining={() => openRecordSheet(undefined, 'training')}
        onQuickStudy={() => openRecordSheet(undefined, 'study')}
        onQuickJournal={() => openRecordSheet(undefined, 'block')}
        onOpenScope={openScope}
        onInstantSaveWeight={(kg) => void onSaveWeight(kg)}
        onInstantSaveStudy={(input) =>
          void onSaveStudy({
            topic: input.subject,
            durationMinutes: input.durationMinutes,
            note: input.note,
          })
        }
        onInstantSaveWorkout={(input) =>
          void onSaveWorkout({
            exercise: input.exercise,
            reps: input.reps,
            weightKg: input.weightKg,
            bandLevel: null,
          })
        }
      /></View>

      <OneTapSmartFlowCard
        localDay={accountingDay}
        lastWeightKg={latestWeightKg}
        hasWeightToday={todayWeightCount > 0}
        hasFocusToday={todayStudyCount > 0}
        hasWorkoutToday={todayTrainingCount > 0}
        onOneTapSaveWeight={(kg) => void onSaveWeight(kg)}
        onOneTapSaveStudy={onSaveStudy}
        onOneTapSaveWorkout={onSaveWorkout}
        onOpenCustomSheet={(kind: RecordSheetKind) => openRecordSheet(latestWeightKg ?? undefined, kind)}
      />

      {activeModuleFilter === 'focus' ? (
        <Suspense fallback={null}><LazyTimeBlockMasteryHub
          localDay={accountingDay}
          onSyncStudyRecord={onSaveStudy}
          onSyncTrainingSet={onSaveWorkout}
        /></Suspense>
      ) : null}

      {activeModuleFilter === 'vitality' ? (
        <Suspense fallback={null}><LazyWearableSyncHub
          latestWeightKg={latestWeightKg ?? undefined}
          localDay={accountingDay}
          onSyncWorkoutSet={onSaveWorkout}
          onSyncWeightKg={onSaveWeight}
        /></Suspense>
      ) : null}

      {activeModuleFilter === 'wishes' ? (
        <Stack gap="md">
          <Suspense fallback={null}><LazyLifeMilestonesOkrHub
            localDay={accountingDay}
            latestWeightKg={latestWeightKg}
            totalWorkoutSets={trainingSets.length}
            totalStudyHours={studyRecords.reduce((sum, item) => sum + item.durationMinutes, 0) / 60}
          /></Suspense>
          <LifeSynergyPlaygroundHub
            localDay={accountingDay}
            weightRecords={weightRecords}
            trainingSets={trainingSets}
            studyRecords={studyRecords}
          />
        </Stack>
      ) : null}
    </Stack>
  );
}
