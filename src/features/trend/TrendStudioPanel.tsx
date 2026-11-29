import { View } from 'react-native';

import { computeCrossModuleCorrelations } from '@/core/correlation-insights';
import type { StudyRecord } from '@/core/study';
import type { TrainingSet } from '@/core/training';
import { formatKg, type WeightRecord } from '@/core/weight-stats';
import { readBookkeepingState } from '@/data/bookkeeping';
import { Card } from '@/ui/Card';
import { Row, Stack } from '@/ui/layout';
import { LifeMilestonesOkrHub } from '@/ui/LifeMilestonesOkrHub';
import { Text } from '@/ui/Text';
import { useTheme } from '@/ui/ThemeProvider';
import { theme } from '@/ui/theme';
import { useI18n } from '@/ui/use-i18n';
import { CockpitPillButton, TagChip } from '@/ui/WorkbenchPills';

export default function TrendStudioPanel({
  endDay,
  weights,
  trainingSets,
  studyRecords,
  minPoint,
  onSelectPointId,
}: {
  endDay: string;
  weights: readonly WeightRecord[];
  trainingSets: readonly TrainingSet[];
  studyRecords: readonly StudyRecord[];
  minPoint: { id: string; raw: number } | null;
  onSelectPointId: (id: string) => void;
}) {
  const { color } = useTheme();
  const { t } = useI18n();
  const totalStudyMins = studyRecords.reduce((sum, item) => sum + item.durationMinutes, 0);
  const correlations = computeCrossModuleCorrelations({
    endDay,
    windowDays: 14,
    weights,
    trainingSets,
    studyRecords,
    transactions: readBookkeepingState().transactions,
  });

  return (
    <Stack gap="md">
      <Card>
        <Stack gap="sm">
          <Row justify="between" align="center" gap="sm" wrap>
            <Row gap="sm" align="center" wrap>
              <Text variant="label" style={{ fontWeight: theme.fontWeight.semibold }}>
                {t('4D 跨维相关性洞察引擎 (Body × Workout × Focus × Spend)', '4D Cross-Module Correlation Engine')}
              </Text>
              <TagChip label={`晨重 ${weights.length} 笔`} tone="owner" />
              <TagChip label={`训练 ${trainingSets.length} 组`} tone="exec" />
              <TagChip label={`专注 ${totalStudyMins} min`} tone="pod" />
            </Row>
            {minPoint ? (
              <CockpitPillButton
                label={`定位最低点 ${formatKg(minPoint.raw)} kg`}
                onPress={() => onSelectPointId(minPoint.id)}
              />
            ) : null}
          </Row>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: theme.space.sm }}>
            {correlations.cards.map((card) => (
              <View
                key={card.id}
                style={{
                  flexGrow: 1,
                  flexBasis: theme.layout.sidebar,
                  padding: theme.space.sm,
                  borderRadius: theme.radius.sm,
                  borderWidth: theme.border.width,
                  borderColor: color.lineSoft,
                  backgroundColor: color.surface,
                  gap: theme.space.xs,
                }}
              >
                <Row justify="between" align="center" gap="xs">
                  <Text variant="caption" style={{ fontWeight: theme.fontWeight.semibold }}>
                    {t(card.titleZh, card.titleEn)}
                  </Text>
                  <TagChip label={card.metricBadge} tone={card.tone} />
                </Row>
                <Text variant="caption" tone="muted">
                  {t(card.detailZh, card.detailEn)}
                </Text>
              </View>
            ))}
          </View>
        </Stack>
      </Card>
      <LifeMilestonesOkrHub
        localDay={endDay}
        latestWeightKg={weights[0]?.weightKg ?? null}
        totalWorkoutSets={trainingSets.length}
        totalStudyHours={totalStudyMins / 60}
      />
    </Stack>
  );
}
