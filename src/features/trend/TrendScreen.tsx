import { Fragment, Suspense, useEffect, useState } from 'react';

import { computeLocalDay, formatClock, formatMonthDay, weekdayLabel } from '@/core/local-day';
import { formatKg, summarizeWindow } from '@/core/weight-stats';
import { useRefreshOnFocus } from '@/data/refresh-on-focus';
import { openRecordSheet } from '@/features/record/record-sheet-store';
import { useLayoutClass, useShellInset } from '@/ui/chrome';
import { useOptionalStudy } from '@/features/study/StudyProvider';
import { useOptionalTraining } from '@/features/training/TrainingProvider';
import { AverageHeadline } from '@/features/weight/WeightSummary';
import { excludePending, loadingText, weighInLabel } from '@/features/weight/weight-copy';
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
import { useI18n } from '@/ui/use-i18n';
import { theme } from '@/ui/theme';
import { StudioLoadingFallback, StudioSectionToggle } from '@/ui/WorkbenchPills';

import type { ReviewSlot } from '@/features/review/review-slot';

import { chartSeries } from './chart-model';
import { lazyStudio } from '@/features/shell/lazy-studio';

const LazyTrendStudioPanel = lazyStudio((mod) => mod.TrendStudioPanel, { silent: true });

const TREND_DESCRIPTION = '均重用每天最早的一笔。同一天更晚的记录是复测，不进均重。';

function shortWeekday(localDay: string): string {
  return weekdayLabel(localDay).replace('星期', '周');
}

export function TrendScreen({ review }: { review?: ReviewSlot } = {}) {
  const { ready, loadError, records, pendingDeleteIds, daySwitch, timeZone, reload, refreshing, refreshError } = useWeight();
  const training = useOptionalTraining();
  const study = useOptionalStudy();
  const inset = useShellInset();
  const layout = useLayoutClass();
  // Subscribe so loadingText() re-renders when the language changes.
  useI18n();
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
            <Text variant="muted">{TREND_DESCRIPTION}</Text>
          )
        ) : (
          <ScreenHeader
            kicker="趋势"
            title="近 7 日"
            subtitle={{
              failed: refreshError,
              refreshing,
              description: TREND_DESCRIPTION,
              timeZone,
              onRetry: () => void reload(),
            }}
          />
        )}
        {loadError ? (
          <Callout
            message={loadError}
            action={<Button label="重试" variant="secondary" onPress={() => void reload()} />}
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
                    <Text variant="heading">近 28 天走势</Text>
                    <Text variant="caption">{`${startLabel} — ${endLabel}`}</Text>
                  </Row>
                  <Divider />
                  {!ready ? (review ? review.loading : <Text variant="muted">{loadingText()}</Text>) : null}
                  {ready && series.points.length === 0 && !review ? (
                    <EmptyState
                      title="还没有体重"
                      description="记下体重后，这里会画出每天最早的体重，以及一条平滑趋势。"
                      action={<Button label="记录" variant="secondary" onPress={() => openRecordSheet()} />}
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
                        rawLabel="每日晨重"
                        trendLabel="平滑趋势"
                        activePointId={selectedDay}
                        onSelectPointId={setSelectedDay}
                        accessibilityLabel={`近 28 天走势，${startLabel}至${endLabel}。圆点是每天最早的体重，虚线是平滑趋势，不是均重。`}
                      />
                      {meanRaw !== null && minRaw !== null && maxRaw !== null ? (
                        <Text variant="caption">
                          {`28 天 均值 ${formatKg(meanRaw)} kg · 最低 ${formatKg(minRaw)} kg · 最高 ${formatKg(maxRaw)} kg`}
                        </Text>
                      ) : null}
                      <Text variant="muted">圆点是每天最早的体重。虚线是指数平滑，不是另一条均重。</Text>
                    </Stack>
                  ) : null}
                </Card>
              </Stack>
            }
            aside={
              <Card>
                <Row justify="between" align="center">
                  <Text variant="heading">近 7 日明细</Text>
                  <Text variant="caption">按记账日倒序</Text>
                </Row>
                <Divider />
                {days.map((day, index) => (
                  <Fragment key={day.localDay}>
                    {index > 0 ? <Divider /> : null}
                    <Stack gap="xs">
                      <Row justify="between" align="center" gap="sm">
                        <Row gap="xs" align="center">
                          <Text variant="body">{formatMonthDay(day.localDay)}</Text>
                          <Text variant="caption">{shortWeekday(day.localDay)}</Text>
                        </Row>
                        {day.primary ? (
                          <Text variant="body">
                            {weighInLabel(0)} {formatKg(day.primary.weightKg)} kg ·{' '}
                            {formatClock(day.primary.recordedAt, day.primary.tz)}
                          </Text>
                        ) : (
                          <Text variant="muted">无记录</Text>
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
          title="4D 跨维相关性洞察与年度 OKR 星图"
          badge={`训练 ${countedTraining.length} 组`}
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
