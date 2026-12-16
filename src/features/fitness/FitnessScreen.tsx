import { useMemo } from 'react';

import { computeLocalDay } from '@/core/local-day';
import { trainingSetsOnDay } from '@/core/training';
import { latestRecord } from '@/core/weight-stats';
import { openRecordSheet } from '@/features/record/record-sheet-store';
import { RecordEmpty } from '@/features/record/RecordEmpty';
import { recordEmptyView } from '@/features/record/record-empty-view';
import { useLayoutClass, useShellInset } from '@/ui/chrome';
import { useTraining } from '@/features/training/TrainingProvider';
import { excludePending } from '@/features/weight/weight-copy';
import { useWeight } from '@/features/weight/WeightProvider';
import { Content } from '@/ui/Content';
import { FitnessStudioHub } from '@/ui/FitnessStudioHub';
import { Row, ScreenHeader } from '@/ui/layout';
import { Screen } from '@/ui/Screen';
import { useI18n } from '@/ui/use-i18n';
import { CockpitHeaderBar } from '@/ui/WorkbenchConsole';
import { STUDIO_PAGE_HEADERS } from '@/features/shell/studio-page-headers';

const HEADER = STUDIO_PAGE_HEADERS.fitness;

export function FitnessScreen() {
  const weight = useWeight();
  const training = useTraining();
  const inset = useShellInset();
  const layout = useLayoutClass();
  const { t } = useI18n();

  const localDay = computeLocalDay(new Date(), weight.timeZone, weight.daySwitch);
  const countedSets = useMemo(
    () => excludePending(training.sets, training.pendingDeleteIds),
    [training.sets, training.pendingDeleteIds],
  );
  const todaySets = useMemo(
    () => trainingSetsOnDay(countedSets, localDay),
    [countedSets, localDay],
  );
  const countedWeights = useMemo(
    () => excludePending(weight.records, weight.pendingDeleteIds),
    [weight.records, weight.pendingDeleteIds],
  );
  const latestWeightRec = useMemo(() => latestRecord(countedWeights), [countedWeights]);

  return (
    <Screen>
      <Content width="wide" inset={inset}>
        <ScreenHeader
          kicker={t('力量与体能训练舱 · 独立健身工作台', 'Strength & Conditioning Cockpit')}
          title={t(HEADER.title.zh, HEADER.title.en)}
          trailing={
            layout !== 'compact' ? (
              <Row gap="xs" align="center" wrap>
                <CockpitHeaderBar
                  hudText={t(`今日已完成 ${todaySets.length} 组`, `Today ${todaySets.length} sets`)}
                  onOpenRecord={() => openRecordSheet(undefined, 'training')}
                />
              </Row>
            ) : null
          }
          subtitle={{
            description: t(HEADER.description.zh, HEADER.description.en),
            timeZone: weight.timeZone,
            onRetry: () => void training.reload(),
          }}
        />

        <FitnessStudioHub
          localDay={localDay}
          todaySets={todaySets}
          allSets={countedSets}
          latestWeightKg={latestWeightRec?.weightKg ?? null}
          emptySets={
            <RecordEmpty
              kind="training"
              view={recordEmptyView({
                ready: training.ready,
                loadError: training.loadError,
                totalCount: countedSets.length,
                todayCount: todaySets.length,
              })}
            />
          }
          onSaveSet={(input) => {
            void training.saveSet(input);
          }}
          onDeleteSet={(id) => {
            training.scheduleDelete(id);
          }}
        />
      </Content>
    </Screen>
  );
}
