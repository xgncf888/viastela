import { Fragment, Suspense, useEffect, useState } from 'react';

import { computeLocalDay, formatClock } from '@/core/local-day';
import { formatMonthDay, weekdayLabel } from '@/core/local-day-copy';
import { formatKg, summarizeWindow } from '@/core/weight-stats';
import { useRefreshOnFocus } from '@/data/refresh-on-focus';
import { openRecordSheet } from '@/features/record/record-sheet-store';
import { useLayoutClass, useShellInset } from '@/ui/chrome';
import { useOptionalStudy } from '@/features/study/StudyProvider';
import { useOptionalTraining } from '@/features/training/TrainingProvider';
import { AverageHeadline } from '@/features/weight/WeightSummary';
import { excludePending, LOADING_TEXT, weighInLabel } from '@/features/weight/weight-copy';
import { useWeight } from '@/features/weight/WeightProvider';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { weightAxis } from '@/ui/chart-ticks';
import { Content } from '@/ui/Content';
import { EmptyState } from '@/ui/EmptyState';
import { Callout, Columns, Divider, Row, ScreenHeader, Stack } from '@/ui/layout';
import { LineChart } from '@/ui/LineChart';
import { Screen } from '@/ui/Screen';
import { Text } from '@/ui/Text';
import { theme } from '@/ui/theme';
import { useI18n } from '@/ui/use-i18n';
import { StudioLoadingFallback, StudioSectionToggle } from '@/ui/WorkbenchPills';

import type { ReviewSlot } from '@/features/review/review-slot';

import { chartSeries } from './chart-model';
import { lazyStudio } from '@/features/shell/lazy-studio';

const LazyTrendStudioPanel = lazyStudio((mod) => mod.TrendStudioPanel, { silent: true });

const TREND_DESCRIPTION = '均重用每天最早的一笔。同一天更晚的记录是复测，不进均重。';
const TREND_DESCRIPTION_EN =
  'The average uses the first weigh-in of each day. Later weigh-ins on the same day are re-weighs and are not counted.';

function shortWeekday(localDay: string, isEn: boolean): string {
  const label = weekdayLabel(localDay);
  return isEn ? label.slice(0, 3) : label.replace('星期', '周');
}

export function TrendScreen({ review }: { review?: ReviewSlot } = {}) {
  const { ready, loadError, records, pendingDeleteIds, daySwitch, timeZone, reload, refreshing, refreshError } = useWeight();
  const training = useOptionalTraining();
  const study = useOptionalStudy();
  const inset = useShellInset();
  const layout = useLayoutClass();
  const { t, isEn } = useI18n();
  const [now, setNow] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [studioExpanded, setStudioExpanded] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useRefreshOnFocus(() => reload());

  const endDay = computeLocalDay(now, timeZone, daySwitch);
  const counted = excludePending(records, pendingDeleteIds);
  const countedTraining = excludePending(training?.sets ?? [], training?.pendingDeleteIds ?? new Set());
  const countedStudy = excludePending(study?.records ?? [], study?.pendingDeleteIds ?? new Set());
  const days = [...summarizeWindow(counted, endDay)].reverse();
  const series = chartSeries(counted, endDay);
  const startLabel = formatMonthDay(series.startDay);
  const endLabel = formatMonthDay(series.endDay);
  const ticks =
    series.points.length > 0 ? weightAxis(series.points.flatMap((point) => [point.raw, point.trend])) : undefined;
  const chartHeight = layout === 'expanded' ? theme.layout.chartTrend : theme.layout.chart;

  const rawValues = series.points.map((point) => point.raw);
  const minRaw = rawValues.length > 0 ? Math.min(...rawValues) : null;
  const maxRaw = rawValues.length > 0 ? Math.max(...rawValues) : null;
  const meanRaw =
    rawValues.length > 0 ? rawValues.reduce((sum, value) => sum + value, 0) / rawValues.length : null;

  const minPoint =
    series.points.length > 0
      ? series.points.reduce((best, cur) => (cur.raw < best.raw ? cur : best), series.points[0]!)
      : null;

  /** /review with no weigh-in in the 28 days (so none in the 7-day list either): one empty state for the whole block. */
  const reviewEmpty = Boolean(review) && ready && series.points.length === 0;

  return (
    <Screen>
      <Content width="wide" inset={inset}>
        {review ? (
          <review.Top
            {...review.nav}
            failed={ready && refreshError}
            refreshing={ready && refreshing}
            timeZone={timeZone}
            onRetry={() => void reload()}
          />
        ) : null}
        {review ? (
          reviewEmpty ? null : (
            <Text variant="muted">{t(TREND_DESCRIPTION, TREND_DESCRIPTION_EN)}</Text>
          )
        ) : (
          <ScreenHeader
            kicker={t('趋势', 'Trends')}
            title={t('近 7 日', 'Last 7 days')}
            subtitle={{
              failed: refreshError,
              refreshing,
              description: t(TREND_DESCRIPTION, TREND_DESCRIPTION_EN),
              timeZone,
              onRetry: () => void reload(),
            }}
          />
        )}
        {loadError ? (
          <Callout
            message={loadError}
            action={<Button label={t('重试', 'Retry')} variant="secondary" onPress={() => void reload()} />}
          />
        ) : null}

        {review && reviewEmpty ? (
          <Card>{review.empty(() => openRecordSheet())}</Card>
        ) : (
          <Columns
            main={
              <Stack gap="md">
                <AverageHeadline records={counted} endDay={endDay} />
                <Card>
                  <Row justify="between" align="center" gap="sm" wrap>
                    <Text variant="heading" testID="trend-card-title">{t('近 28 天走势', 'Last 28 days')}</Text>
                    <Text variant="caption">{`${startLabel} — ${endLabel}`}</Text>
                  </Row>
                  <Divider />
                  {!ready ? (review ? review.loading : <Text variant="muted">{LOADING_TEXT}</Text>) : null}
                  {ready && series.points.length === 0 && !review ? (
                    <EmptyState
                      title={t('还没有体重', 'No weigh-ins yet')}
                      description={t(
                        '记下体重后，这里会画出每天最早的体重，以及一条平滑趋势。',
                        'Log a weigh-in and this chart shows the first weight of each day, plus a smoothed trend.',
                      )}
                      action={<Button label={t('记录', 'Log')} variant="secondary" onPress={() => openRecordSheet()} />}
                    />
                  ) : null}
                  {ready && series.points.length > 0 ? (
                    <Stack gap="sm">
                      <LineChart
                        points={series.points}
                        ticks={ticks}
                        unit="kg"
                        height={chartHeight}
                        startLabel={startLabel}
                        endLabel={endLabel}
                        rawLabel={t('每日晨重', 'Daily morning weight')}
                        trendLabel={t('平滑趋势', 'Smoothed trend')}
                        activePointId={selectedDay}
                        onSelectPointId={setSelectedDay}
                        accessibilityLabel={t(
                          `近 28 天走势，${startLabel}至${endLabel}。圆点是每天最早的体重，虚线是平滑趋势，不是均重。`,
                          `Last 28 days, ${startLabel} to ${endLabel}. Dots are the first weight of each day. The dashed line is the smoothed trend, not the average.`,
                        )}
                      />
                      {meanRaw !== null && minRaw !== null && maxRaw !== null ? (
                        <Text variant="caption">
                          {t(
                            `28 天 均值 ${formatKg(meanRaw)} kg · 最低 ${formatKg(minRaw)} kg · 最高 ${formatKg(maxRaw)} kg`,
                            `28-day average ${formatKg(meanRaw)} kg · Low ${formatKg(minRaw)} kg · High ${formatKg(maxRaw)} kg`,
                          )}
                        </Text>
                      ) : null}
                      <Text variant="muted">
                        {t(
                          '圆点是每天最早的体重。虚线是指数平滑，不是另一条均重。',
                          'Dots are the first weight of each day. The dashed line is exponential smoothing, not another average.',
                        )}
                      </Text>
                    </Stack>
                  ) : null}
                </Card>
              </Stack>
            }
            aside={
              <Card>
                <Row justify="between" align="center">
                  <Text variant="heading">{t('近 7 日明细', 'Daily breakdown')}</Text>
                  <Text variant="caption">{t('按记账日倒序', 'Newest day first')}</Text>
                </Row>
                <Divider />
                {days.map((day, index) => (
                  <Fragment key={day.localDay}>
                    {index > 0 ? <Divider /> : null}
                    <Stack gap="xs">
                      <Row justify="between" align="center" gap="sm">
                        <Row gap="xs" align="center">
                          <Text variant="body">{formatMonthDay(day.localDay)}</Text>
                          <Text variant="caption">{shortWeekday(day.localDay, isEn)}</Text>
                        </Row>
                        {day.primary ? (
                          <Text variant="body">
                            {weighInLabel(0)} {formatKg(day.primary.weightKg)} kg ·{' '}
                            {formatClock(day.primary.recordedAt, day.primary.tz)}
                          </Text>
                        ) : (
                          <Text variant="muted">{t('无记录', 'No entry')}</Text>
                        )}
                      </Row>
                      {day.notes.map((note, noteIndex) => (
                        <Row key={note.id} justify="end">
                          <Text variant="muted">
                            {weighInLabel(noteIndex + 1)} {formatKg(note.weightKg)} kg ·{' '}
                            {formatClock(note.recordedAt, note.tz)}
                          </Text>
                        </Row>
                      ))}
                    </Stack>
                  </Fragment>
                ))}
              </Card>
            }
          />
        )}

        <StudioSectionToggle
          title={t('4D 跨维相关性洞察与年度 OKR 星图', '4D correlation insights and yearly OKR map')}
          badge={t(`训练 ${countedTraining.length} 组`, `${countedTraining.length} workout sets`)}
          expanded={studioExpanded}
          onToggle={() => setStudioExpanded((prev) => !prev)}
        />
        {studioExpanded ? (
          <Suspense fallback={<StudioLoadingFallback />}>
            <LazyTrendStudioPanel
              endDay={endDay}
              weights={counted}
              trainingSets={countedTraining}
              studyRecords={countedStudy}
              minPoint={minPoint}
              onSelectPointId={setSelectedDay}
            />
          </Suspense>
        ) : null}
      </Content>
    </Screen>
  );
}
