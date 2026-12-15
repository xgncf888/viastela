import { useCallback, useMemo } from 'react';
import { Platform } from 'react-native';

import {
  buildCharioteerPluginManifest,
  type CharioteerCommandContribution,
  type RuntimeHostMode,
} from '@/core/charioteer-plugin';
import { computeLocalDay } from '@/core/local-day';
import { formatMonthDay } from '@/core/local-day-copy';
import type { OmnibarIntent } from '@/core/omnibar';
import { useStudy } from '@/features/study/StudyProvider';
import { useTraining } from '@/features/training/TrainingProvider';
import { useWeight } from '@/features/weight/WeightProvider';
import { executeParsedOmnibarIntent } from '@/ui/CharioteerMobileCockpit';
import { showToast } from '@/ui/toast';
import { useI18n } from '@/ui/use-i18n';
import { WorkbenchCommandPalette, WorkbenchScopeModal } from '@/ui/WorkbenchConsole';

export default function StudioShellOverlays({
  paletteOpen,
  scopeOpen,
  runtimeMode,
  onClosePalette,
  onCloseScope,
  onNavigateHref,
  onExecuteCommandId,
}: {
  paletteOpen: boolean;
  scopeOpen: boolean;
  runtimeMode: RuntimeHostMode;
  onClosePalette: () => void;
  onCloseScope: () => void;
  onNavigateHref: (href: string) => void;
  onExecuteCommandId: (commandId: string) => void;
}) {
  const { locale, t } = useI18n();
  const weight = useWeight();
  const training = useTraining();
  const study = useStudy();

  const manifest = useMemo(
    () =>
      buildCharioteerPluginManifest({
        today: formatMonthDay(computeLocalDay(new Date(), weight.timeZone, weight.daySwitch)),
        assets: '¥ 资产',
        trend: '⌘3',
        timeline: locale === 'en' ? 'Log' : '台账',
      }),
    [locale, weight.daySwitch, weight.timeZone],
  );

  const handleExecuteOmnibar = useCallback(
    (intent: OmnibarIntent) => {
      onClosePalette();
      const accountingDay = computeLocalDay(new Date(), weight.timeZone, weight.daySwitch);
      executeParsedOmnibarIntent(
        intent,
        accountingDay,
        {
          onSaveWeight: (kg) => void weight.saveWeight(kg),
          onSaveWorkout: (input) => {
            for (let i = 0; i < input.setsCount; i += 1) {
              void training.saveSet({
                exercise: input.exercise,
                reps: input.reps,
                weightKg: input.weightKg,
                bandLevel: null,
              });
            }
          },
          onSaveStudy: (input) => void study.saveRecord(input),
        },
        t,
      );
    },
    [onClosePalette, study, t, training, weight],
  );

  async function copyPluginManifest() {
    const json = JSON.stringify(manifest, null, 2);
    if (Platform.OS === 'web' && typeof navigator !== 'undefined' && navigator.clipboard) {
      await navigator.clipboard.writeText(json);
      showToast({
        text: t('已复制星途工作台配置清单', 'Copied workbench manifest'),
      });
      onClosePalette();
      onCloseScope();
    }
  }

  return (
    <>
      <WorkbenchCommandPalette
        visible={paletteOpen}
        mode={runtimeMode}
        manifest={manifest}
        onClose={onClosePalette}
        onExecuteCommand={(cmd: CharioteerCommandContribution) => {
          onClosePalette();
          onExecuteCommandId(cmd.id);
        }}
        onExecuteOmnibar={handleExecuteOmnibar}
        onCopyManifest={() => void copyPluginManifest()}
      />

      <WorkbenchScopeModal
        visible={scopeOpen}
        mode={runtimeMode}
        manifest={manifest}
        onClose={onCloseScope}
        onCopyManifest={() => void copyPluginManifest()}
      />
    </>
  );
}
