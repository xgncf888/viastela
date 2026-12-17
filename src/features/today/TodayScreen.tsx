import { Fragment, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import {
  computeLocalDay,
  formatClock,
  isBeforeDaySwitch,
  parseDaySwitch,
  shiftLocalDay,
} from '@/core/local-day';
import { formatMonthDay, weekdayLabel } from '@/core/local-day-copy';
import { studyDaySummary, studyDetail, studyRecordsOnDay, type StudyRecord } from '@/core/study';
import { formatTrainingLoad, trainingDaySummary, trainingSetsOnDay, type TrainingSet } from '@/core/training';
import { formatKg, latestRecord, recordsOnDay, type WeightRecord } from '@/core/weight-stats';
import { unsavedRecordCount, SESSION_EXPIRED_ACTION, SESSION_EXPIRED_BANNER } from '@/core/unsaved-login-copy';
import { useRefreshOnFocus } from '@/data/refresh-on-focus';
import { useAuth } from '@/features/auth/AuthProvider';
import { openRecordSheet } from '@/features/record/record-sheet-store';
import { MonthEndNotice } from '@/features/today/MonthEndNotice';
import { weightLogAction } from '@/features/today/weight-log-action';
import { useLayoutClass, useShellInset } from '@/ui/chrome';
import { useStudy } from '@/features/study/StudyProvider';
import { useTraining } from '@/features/training/TrainingProvider';
import {
  todayNoWeightText,
  averageCaption,
  excludePending,
  todayEmptyView,
  todayReadout,
  weighInLabel,
  weightColumnPhase,
} from '@/features/weight/weight-copy';
import { useWeight } from '@/features/weight/WeightProvider';
import { BrandMark } from '@/ui/BrandMark';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Content } from '@/ui/Content';
import { EmptyState } from '@/ui/EmptyState';
import { Divider, Row, ScreenHeader, Stack } from '@/ui/layout';
import { LoadingRegion } from '@/ui/LoadingRegion';
import { Screen } from '@/ui/Screen';
import { SetRow } from '@/ui/SetRow';
import { skeletonHiddenProps, SkeletonDisplay, SkeletonLedger, SkeletonText } from '@/ui/Skeleton';
import { CardRow, StatusCard } from '@/ui/StatusCard';
import { Text } from '@/ui/Text';
import { useTheme } from '@/ui/ThemeProvider';
import { theme } from '@/ui/theme';
import { useI18n } from '@/ui/use-i18n';
import { useLoadGate } from '@/ui/use-load-gate';
import { StudioLoadingFallback, StudioSectionToggle } from '@/ui/WorkbenchPills';
import { lazyStudio } from '@/features/shell/lazy-studio';

const LazyTodayPomodoroCard = lazyStudio((mod) => mod.TodayPomodoroCard, { silent: true });
const LazyTodayStudioPanel = lazyStudio((mod) => mod.TodayStudioPanel, { silent: true });

function shortWeekday(localDay: string, isEn: boolean): string {
  const label = weekdayLabel(localDay);
  return isEn ? label.slice(0, 3) : label.replace('星期', '周');
}

function nightLine(daySwitch: string, t: (zh: string, en: string) => string): string {
  const { hour } = parseDaySwitch(daySwitch);
  return t(`凌晨 ${hour} 点前的记录算作前一天`, `Entries before ${String(hour).padStart(2, '0')}:00 count toward yesterday`);
}

export function TodayScreen() {
  const { t, isEn } = useI18n();
  const { needsReauth, requestLogin } = useAuth();
  const {
    ready,
    loadError,
    records,
    failedIds,
    refreshing,
    refreshError,
    daySwitch,
    timeZone,
    reload,
    retry,
    dismiss,
    scheduleDelete,
    pendingDeleteIds,
    saveWeight,
  } = useWeight();
  const training = useTraining();
  const study = useStudy();
  const inset = useShellInset();
  const layout = useLayoutClass();
  const [now, setNow] = useState(() => new Date());
  const [trainingDetail, setTrainingDetail] = useState(false);
  const [studyOpen, setStudyOpen] = useState(false);
  const [studioExpanded, setStudioExpanded] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const weightGate = useLoadGate(!ready, loadAttempt);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);

  useRefreshOnFocus(async () => {
    await Promise.all([reload(), training.reload(), study.reload()]);
  });

  const accounting = computeLocalDay(now, timeZone, daySwitch);
  const beforeSwitch = isBeforeDaySwitch(now, timeZone, daySwitch);
  const counted = excludePending(records, pendingDeleteIds);
  const countedTraining = excludePending(training.sets, training.pendingDeleteIds);
  const countedStudy = excludePending(study.records, study.pendingDeleteIds);
  const today = recordsOnDay(records, accounting);
  const visibleToday = recordsOnDay(counted, accounting);
  const last = latestRecord(records);
  const weightAction = weightLogAction(records);
  const trainingToday = trainingSetsOnDay(countedTraining, accounting);
  const studyToday = studyRecordsOnDay(countedStudy, accounting);
  const readout = todayReadout(ready, today.length, beforeSwitch);
  const emptyView = todayEmptyView({
    ready,
    weightTodayCount: today.length,
    othersReady: training.ready && study.ready,
    othersFailed: training.loadError !== null || study.loadError !== null,
    trainingTodayCount: trainingToday.length,
    studyTodayCount: studyToday.length,
  });
  const trainingTitle = beforeSwitch
    ? t(`${formatMonthDay(accounting)}的训练`, `${formatMonthDay(accounting)} workout`)
    : t('今天的训练', "Today's workout");
  const studyTitle = beforeSwitch
    ? t(`${formatMonthDay(accounting)}的学习`, `${formatMonthDay(accounting)} study`)
    : t('今天的学习', "Today's study");
  const allLogged = visibleToday.length > 0 && trainingToday.length > 0 && studyToday.length > 0;
  // The expired banner lives on Today, so Today is where signing in again returns to.
  const signInAgain = () => {
    void import('@/features/auth/LoginReturnUi').then((ui) => ui.rememberReturnPath('/')).catch(() => undefined);
    requestLogin();
  };
  const expiredBanner =
    needsReauth && unsavedRecordCount([failedIds, training.failedIds, study.failedIds]) > 0 ? (
      <Banner
        message={t(SESSION_EXPIRED_BANNER, 'Your sign-in expired. These records are not saved yet')}
        action={<Button label={t(SESSION_EXPIRED_ACTION, 'Sign in again')} variant="secondary" onPress={signInAgain} />}
      />
    ) : null;
  const loggedCount =
    (visibleToday.length > 0 ? 1 : 0) + (trainingToday.length > 0 ? 1 : 0) + (studyToday.length > 0 ? 1 : 0);

  const trainingVolumeKg = trainingToday.reduce(
    (sum, item) => sum + (item.weightKg ?? 0) * item.reps,
    0,
  );
  const studyMinutesToday = studyToday.reduce((sum, item) => sum + item.durationMinutes, 0);

  return (
    <Screen>
      <Content width="wide" inset={inset}>
        {expiredBanner}
        <ScreenHeader
          kicker={t('今日', 'Today')}
          title={`${formatMonthDay(accounting)} ${shortWeekday(accounting, isEn)}`}
          trailing={layout === 'compact' ? <BrandMark /> : undefined}
          subtitle={{
            failed: refreshError || training.refreshError || study.refreshError,
            refreshing: refreshing || training.refreshing || study.refreshing,
            hint: beforeSwitch ? nightLine(daySwitch, t) : null,
            description: allLogged ? t('今天都记完了', 'All three logged today') : null,
            timeZone,
            onRetry: () => {
              void reload();
              void training.reload();
              void study.reload();
            },
          }}
        />

        <Stack gap="md">
          <AverageBlock
            records={counted}
            endDay={accounting}
            ready={ready}
            failed={loadError !== null}
            showSkeleton={weightGate.showSkeleton}
            timedOut={weightGate.timedOut}
          />
          <RecordEntry />
          <MonthEndNotice timeZone={timeZone} />
          <LoadingRegion
            name="今日"
            loading={!ready}
            error={loadError !== null}
            onRetry={() => {
              setLoadAttempt((current) => current + 1);
              void reload();
            }}
            skeleton={
              <Stack gap="sm">
                <Divider />
                <SkeletonLedger lines={3} />
              </Stack>
            }
          >
            <Stack gap="md">
              <View testID="today-records">
                <Stack gap="sm">
                  <Row justify="between" align="center" gap="sm">
                    <Row gap="sm" align="center">
                      <Text variant="heading">{beforeSwitch ? t(`${formatMonthDay(accounting)}的记录`, `${formatMonthDay(accounting)} records`) : t('今天的记录', "Today's records")}</Text>
                      {loggedCount > 0 && !allLogged ? (
                        <Text variant="label">{t(`已记 ${loggedCount}/3`, `${loggedCount}/3 logged`)}</Text>
                      ) : null}
                    </Row>
                    {last && today.length > 0 ? (
                      <Button
                        label={t(`再记 ${formatKg(last.weightKg)} kg`, `Repeat ${formatKg(last.weightKg)} kg`)}
                        variant="secondary"
                        onPress={() => openRecordSheet(last.weightKg)}
                      />
                    ) : null}
                  </Row>
                  <Divider />
                  {emptyView === 'page-empty' && readout.emptyTitle ? (
                    <View testID="empty-today">
                      <EmptyState
                        title={readout.emptyTitle}
                        action={
                          <Button
                            label={weightAction.label}
                            variant="secondary"
                            onPress={() => openRecordSheet(weightAction.presetKg)}
                          />
                        }
                      />
                    </View>
                  ) : null}
                  {emptyView === 'weight-missing' ? (
                    <Stack gap="md">
                      <View testID="today-weight-missing">
                        <Text variant="muted">{todayNoWeightText(beforeSwitch)}</Text>
                      </View>
                      <Button
                        label={weightAction.label}
                        variant="secondary"
                        onPress={() => openRecordSheet(weightAction.presetKg)}
                      />
                    </Stack>
                  ) : null}
                  {visibleToday.map((record, index) => {
                    const failed = failedIds.has(record.id);
                    return (
                      <Fragment key={record.id}>
                        {index > 0 ? <Divider /> : null}
                        <Stack gap="xs">
                          <Row justify="between" align="center" gap="sm">
                            <Row gap="md" align="center">
                              <Text variant="label">{weighInLabel(index)}</Text>
                              <Text variant="body">
                                {formatKg(record.weightKg)} kg · {formatClock(record.recordedAt, record.tz)}
                              </Text>
                            </Row>
                            {failed ? null : (
                              <Button label={t('删除', 'Delete')} variant="ghost" onPress={() => scheduleDelete(record.id)} />
                            )}
                          </Row>
                          {failed ? (
                            <FailedSaveRow
                              onRetry={() => void retry(record.id)}
                              onDismiss={() => dismiss(record.id)}
                            />
                          ) : null}
                        </Stack>
                      </Fragment>
                    );
                  })}
                </Stack>
              </View>

              {layout === 'expanded' ? (
                <WeeklyRhythmCard
                  endDay={accounting}
                  weightRecords={counted}
                  trainingSets={countedTraining}
                  studyRecords={countedStudy}
                />
              ) : null}
            </Stack>
          </LoadingRegion>
        </Stack>

        <CardRow>
          <WeightColumn
            ready={ready}
            failed={loadError !== null}
            showSkeleton={weightGate.showSkeleton}
            timedOut={weightGate.timedOut}
            recorded={visibleToday.length > 0}
            summary={visibleToday[0] ? `${formatKg(visibleToday[0].weightKg)} kg` : t('未记录', 'Not logged')}
            hint={visibleToday[0] ? formatClock(visibleToday[0].recordedAt, visibleToday[0].tz) : undefined}
          />
          <Stack gap="sm">
            <Text variant="heading">{trainingTitle}</Text>
            <LoadingRegion
              name="训练记录"
              loading={!training.ready}
              error={training.loadError !== null}
              onRetry={() => void training.reload()}
              skeleton={
                <Card>
                  <SkeletonText lines={2} />
                </Card>
              }
            >
              {trainingToday.length === 0 ? (
                <StatusCard summary={t('未记录', 'Not logged')} actionLabel={t('记一笔', 'Log')} onAction={() => openRecordSheet(undefined, 'training')} />
              ) : (
                <StatusCard
                  summary={trainingDaySummary(trainingToday)}
                  hint={trainingDetail ? t('收起', 'Hide') : t('查看每组', 'Show sets')}
                  onPress={() => setTrainingDetail((open) => !open)}
                />
              )}
            </LoadingRegion>
          </Stack>
          <Stack gap="sm">
            <Text variant="heading">{studyTitle}</Text>
            <LoadingRegion
              name="学习记录"
              loading={!study.ready}
              error={study.loadError !== null}
              onRetry={() => void study.reload()}
              skeleton={
                <Card>
                  <SkeletonText lines={2} />
                </Card>
              }
            >
              {studyToday.length === 0 ? (
                <StatusCard summary={t('未记录', 'Not logged')} actionLabel={t('记一笔', 'Log')} onAction={() => openRecordSheet(undefined, 'study')} />
              ) : (
                <StatusCard
                  summary={studyDaySummary(studyToday)}
                  hint={studyOpen ? t('收起', 'Hide') : t('查看记录', 'Show records')}
                  onPress={() => setStudyOpen((open) => !open)}
                />
              )}
            </LoadingRegion>
          </Stack>
        </CardRow>

        {trainingDetail
          ? trainingToday.map((set) => {
              const failed = training.failedIds.has(set.id);
              return (
                <SetRow
                  key={set.id}
                  title={set.exercise}
                  detail={t(`${set.reps} 次 · ${formatTrainingLoad(set)}`, `${set.reps} reps · ${formatTrainingLoad(set)}`)}
                  onDelete={failed ? undefined : () => training.scheduleDelete(set.id)}
                >
                  {failed ? (
                    <FailedSaveRow
                      onRetry={() => void training.retry(set.id)}
                      onDismiss={() => training.dismiss(set.id)}
                    />
                  ) : null}
                </SetRow>
              );
            })
          : null}
        {studyOpen
          ? studyToday.map((record) => {
              const failed = study.failedIds.has(record.id);
              return (
                <SetRow
                  key={record.id}
                  title={record.topic}
                  detail={studyDetail(record)}
                  onDelete={failed ? undefined : () => study.scheduleDelete(record.id)}
                >
                  {failed ? (
                    <FailedSaveRow
                      onRetry={() => void study.retry(record.id)}
                      onDismiss={() => study.dismiss(record.id)}
                    />
                  ) : null}
                </SetRow>
              );
            })
          : null}

        <Suspense fallback={null}>
          <LazyTodayPomodoroCard
            accountingDay={accounting}
            recentTopics={study.recentTopics}
            onSaveStudy={(input) => study.saveRecord(input)}
          />
        </Suspense>

        <StudioSectionToggle
          title={t('工作室', 'Studio')}
          badge={`${loggedCount}/3`}
          expanded={studioExpanded}
          onToggle={() => setStudioExpanded((prev) => !prev)}
        />
        {studioExpanded ? (
          <Suspense fallback={<StudioLoadingFallback />}>
            <LazyTodayStudioPanel
              accountingDay={accounting}
              latestWeightKg={last?.weightKg ?? null}
              loggedCount={loggedCount}
              weightRecords={counted}
              trainingSets={countedTraining}
              studyRecords={countedStudy}
              todayWeightCount={visibleToday.length}
              todayTrainingCount={trainingToday.length}
              todayTrainingVolumeKg={trainingVolumeKg}
              todayStudyCount={studyToday.length}
              todayStudyMinutes={studyMinutesToday}
              onSaveWeight={(kg) => saveWeight(kg)}
              onSaveStudy={(input) => study.saveRecord(input)}
              onSaveWorkout={(input) => training.saveSet(input)}
            />
          </Suspense>
        ) : null}
      </Content>
    </Screen>
  );
}

function FailedSaveRow({
  onRetry,
  onDismiss,
}: {
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  return (
    <Row gap="xs" align="center" wrap>
      <Text variant="muted" tone="danger">
        {t('未保存 ·', 'Not saved ·')}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t('重试', 'Retry')}
        onPress={onRetry}
        style={{
          minHeight: theme.layout.control,
          minWidth: theme.layout.control,
          justifyContent: 'center',
        }}
      >
        <Text variant="muted" tone="accent">
          {t('重试', 'Retry')}
        </Text>
      </Pressable>
      <Button label={t('放弃', 'Discard')} variant="ghost" onPress={onDismiss} />
    </Row>
  );
}

function RhythmMarker({ recorded }: { recorded: boolean }) {
  const { color } = useTheme();
  return (
    <View
      style={{
        width: theme.layout.dotLast,
        height: theme.layout.dotLast,
        borderRadius: theme.radius.pill,
        backgroundColor: recorded ? color.ink : 'transparent',
        borderWidth: recorded ? 0 : theme.border.width,
        borderColor: color.line,
      }}
    />
  );
}

function WeeklyRhythmCard({
  endDay,
  weightRecords,
  trainingSets,
  studyRecords,
}: {
  endDay: string;
  weightRecords: readonly WeightRecord[];
  trainingSets: readonly TrainingSet[];
  studyRecords: readonly StudyRecord[];
}) {
  const { color } = useTheme();
  const { t, isEn } = useI18n();
  const [selectedDay, setSelectedDay] = useState<string>(endDay);

  const days = Array.from({ length: 7 }, (_, index) => {
    const dayKey = shiftLocalDay(endDay, -(6 - index));
    const dayWeights = recordsOnDay(weightRecords, dayKey);
    const dayTraining = trainingSetsOnDay(trainingSets, dayKey);
    const dayStudy = studyRecordsOnDay(studyRecords, dayKey);
    const studyMinutes = dayStudy.reduce((sum, item) => sum + item.durationMinutes, 0);
    return {
      dayKey,
      hasWeight: dayWeights.length > 0,
      trainingCount: dayTraining.length,
      studyCount: dayStudy.length,
      studyMinutes,
    };
  });

  const activeDay = days.find((item) => item.dayKey === selectedDay) ?? days[days.length - 1];
  const activeWeightDays = days.filter((item) => item.hasWeight).length;
  const totalSets = days.reduce((sum, item) => sum + item.trainingCount, 0);
  const totalStudyMin = days.reduce((sum, item) => sum + item.studyMinutes, 0);

  const rows: { key: 'weight' | 'training' | 'study'; label: string; isRecorded: (day: (typeof days)[number]) => boolean }[] = [
    { key: 'weight', label: t('晨重', 'Weight'), isRecorded: (day) => day.hasWeight },
    { key: 'training', label: t('训练', 'Training'), isRecorded: (day) => day.trainingCount > 0 },
    { key: 'study', label: t('学习', 'Study'), isRecorded: (day) => day.studyCount > 0 },
  ];

  return (
    <View testID="today-weekly-rhythm">
      <Card>
        <Row justify="between" align="center" gap="sm" wrap>
          <Row gap="sm" align="center">
            <Text variant="heading">{t('近 7 天', 'Last 7 days')}</Text>
            <Text variant="caption">
              {t(
                `晨重 ${activeWeightDays}/7 · 训练 ${totalSets} 组 · 学习 ${totalStudyMin} 分钟`,
                `Weight ${activeWeightDays}/7 · Training ${totalSets} sets · Study ${totalStudyMin} min`,
              )}
            </Text>
          </Row>
          <Row gap="md" align="center">
            <Row gap="xs" align="center">
              <RhythmMarker recorded />
              <Text variant="caption">{t('已记', 'Logged')}</Text>
            </Row>
            <Row gap="xs" align="center">
              <RhythmMarker recorded={false} />
              <Text variant="caption">{t('未记', 'Missed')}</Text>
            </Row>
          </Row>
        </Row>
        <Divider />
        <Stack gap="xs">
          <Row justify="between" align="center" gap="xs">
            <View style={{ width: theme.layout.timeColumn }} />
            {days.map((item) => {
              const isToday = item.dayKey === endDay;
              const isSelected = activeDay?.dayKey === item.dayKey;
              return (
                <Pressable
                  key={item.dayKey}
                  accessibilityRole="button"
                  accessibilityLabel={`${formatMonthDay(item.dayKey)} ${shortWeekday(item.dayKey, isEn)}`}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => setSelectedDay(item.dayKey)}
                  style={{
                    flex: 1,
                    minWidth: theme.layout.control,
                    minHeight: theme.layout.control,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: theme.radius.sm,
                    backgroundColor: isSelected ? color.fill : 'transparent',
                  }}
                >
                  <Text variant="caption">{shortWeekday(item.dayKey, isEn)}</Text>
                  <Text variant="label" tone={isToday ? 'ink' : 'muted'}>
                    {isToday ? t('今日', 'Today') : item.dayKey.slice(8)}
                  </Text>
                </Pressable>
              );
            })}
          </Row>
          {rows.map((row) => (
            <Fragment key={row.key}>
              <Divider />
              <Row justify="between" align="center" gap="xs">
                <View style={{ width: theme.layout.timeColumn, justifyContent: 'center' }}>
                  <Text variant="caption">{row.label}</Text>
                </View>
                {days.map((item) => {
                  const recorded = row.isRecorded(item);
                  const isSelected = activeDay?.dayKey === item.dayKey;
                  return (
                    <Pressable
                      key={`${row.key}-${item.dayKey}`}
                      accessibilityRole="button"
                      accessibilityLabel={`${formatMonthDay(item.dayKey)} ${row.label} ${recorded ? t('已记', 'Logged') : t('未记', 'Missed')}`}
                      accessibilityState={{ selected: isSelected }}
                      onPress={() => setSelectedDay(item.dayKey)}
                      style={{
                        flex: 1,
                        minWidth: theme.layout.control,
                        minHeight: theme.layout.control,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: theme.radius.sm,
                        backgroundColor: isSelected ? color.fill : 'transparent',
                      }}
                    >
                      <RhythmMarker recorded={recorded} />
                    </Pressable>
                  );
                })}
              </Row>
            </Fragment>
          ))}
        </Stack>
        {activeDay ? (
          <View
            style={{
              paddingHorizontal: theme.space.ms,
              paddingVertical: theme.space.xs,
              borderRadius: theme.radius.sm,
              borderWidth: theme.border.width,
              borderColor: color.line,
              backgroundColor: color.fill,
            }}
          >
            <Row justify="between" align="center" gap="sm" wrap>
              <Text variant="caption">{`${formatMonthDay(activeDay.dayKey)} ${shortWeekday(activeDay.dayKey, isEn)}`}</Text>
              <Text variant="caption">
                {t(
                  `晨重 ${activeDay.hasWeight ? '已记' : '未记'} · 训练 ${activeDay.trainingCount} 组 · 学习 ${activeDay.studyMinutes > 0 ? `${activeDay.studyMinutes} 分钟` : activeDay.studyCount > 0 ? `${activeDay.studyCount} 项` : '0 分钟'}`,
                  `Weight ${activeDay.hasWeight ? 'logged' : 'missed'} · Training ${activeDay.trainingCount} sets · Study ${activeDay.studyMinutes > 0 ? `${activeDay.studyMinutes} min` : activeDay.studyCount > 0 ? `${activeDay.studyCount} items` : '0 min'}`,
                )}
              </Text>
            </Row>
          </View>
        ) : null}
      </Card>
    </View>
  );
}

function RecordEntry() {
  const { t } = useI18n();
  return <Button label={t('记录', 'Log')} fill onPress={() => openRecordSheet()} />;
}

/**
 * Title, display line, and detail line on every phase, so the record button
 * under this card does not move. The wait phase keeps the skeleton's space
 * without painting it. 「数据不足」 uses heading type inside the display line.
 */
function AverageBlock({
  records,
  endDay,
  ready,
  failed,
  showSkeleton,
  timedOut,
}: {
  records: Parameters<typeof averageCaption>[0];
  endDay: string;
  ready: boolean;
  failed: boolean;
  showSkeleton: boolean;
  timedOut: boolean;
}) {
  const { t } = useI18n();
  const phase = weightColumnPhase({ ready, failed, showSkeleton, timedOut });
  const caption = averageCaption(records, endDay);
  const insufficient = caption.headline === t('数据不足', 'Not enough data');
  const value =
    phase === 'content' ? (
      <Text variant={insufficient ? 'heading' : 'display'}>{caption.headline}</Text>
    ) : phase === 'skeleton' ? (
      <SkeletonDisplay />
    ) : phase === 'dash' ? (
      <Text variant="muted">—</Text>
    ) : null;
  const detail =
    phase === 'content' ? (
      <Text variant="muted" style={{ lineHeight: theme.lineHeight.sm }}>{caption.detail}</Text>
    ) : phase === 'skeleton' ? (
      <SkeletonText lines={1} variant="muted" />
    ) : null;
  return (
    <Card>
      <View style={{ minHeight: averageBlockBodyHeight(), gap: theme.space.sm }}>
        <LineBox height={theme.lineHeight.sm}>
          <Text variant="muted" style={{ lineHeight: theme.lineHeight.sm }}>{t('7 日均重', '7-day average')}</Text>
        </LineBox>
        <LineBox height={theme.lineHeight.display} hidden={phase === 'wait' || phase === 'skeleton'}>
          {value}
        </LineBox>
        <LineBox height={theme.lineHeight.sm} hidden={phase !== 'content'}>
          {detail}
        </LineBox>
      </View>
    </Card>
  );
}

/** Title line, display line, and detail line, plus the two gaps between them. */
function averageBlockBodyHeight(): number {
  return theme.lineHeight.sm + theme.space.sm + theme.lineHeight.display + theme.space.sm + theme.lineHeight.sm;
}

function LineBox({
  height,
  hidden = false,
  children,
}: {
  height: number;
  hidden?: boolean;
  children?: ReactNode;
}) {
  return (
    <View style={{ height, justifyContent: 'center' }} {...(hidden ? skeletonHiddenProps : undefined)}>
      {children}
    </View>
  );
}

function WeightColumn({
  ready,
  failed,
  showSkeleton,
  timedOut,
  recorded,
  summary,
  hint,
}: {
  ready: boolean;
  failed: boolean;
  showSkeleton: boolean;
  timedOut: boolean;
  recorded: boolean;
  summary: string;
  hint?: string;
}) {
  const { t } = useI18n();
  const phase = weightColumnPhase({ ready, failed, showSkeleton, timedOut });
  return (
    <View testID="today-weight-column">
      <Stack gap="sm">
        <Text variant="heading">{t('体重', 'Weight')}</Text>
        {phase === 'dash' ? (
          <Card>
            <Text variant="muted">—</Text>
          </Card>
        ) : null}
        {phase === 'skeleton' ? (
          <Card>
            <SkeletonText lines={2} />
          </Card>
        ) : null}
        {phase === 'content' && !recorded ? (
          <StatusCard summary={t('未记录', 'Not logged')} actionLabel={t('记一笔', 'Log')} onAction={() => openRecordSheet()} />
        ) : null}
        {phase === 'content' && recorded ? <StatusCard summary={summary} hint={hint} /> : null}
      </Stack>
    </View>
  );
}
