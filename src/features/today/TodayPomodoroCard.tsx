import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import {
  clampPomodoroMinutes,
  computePomodoroSnapshot,
  formatPomodoroCountdown,
  isPomodoroMode,
  pausePomodoro,
  POMODORO_PRESETS,
  resetPomodoro,
  resumePomodoro,
  settleFocusPomodoro,
  skipOrFinishBreak,
  startPomodoroFocus,
  summarizeTodayPomodoros,
} from '@/core/pomodoro';
import { formatMinuteOfDay, type ActiveTimerSession, type TimeBlockItem } from '@/core/time-block-tracker';
import { recordPledgeReward } from '@/data/life-gamification';
import { ensureStudioSyncRegistered } from '@/data/studio-sync-registry';
import {
  addTimeBlock,
  readActiveTimer,
  readTimeBlocks,
  subscribeTimeBlockStore,
  writeActiveTimer,
} from '@/data/time-block-tracker';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Chip } from '@/ui/Chip';
import { ChipGroup } from '@/ui/ChipGroup';
import { Divider, Row, Stack } from '@/ui/layout';
import { ProgressBar } from '@/ui/ProgressBar';
import { Text } from '@/ui/Text';
import { TextField } from '@/ui/TextField';
import { theme } from '@/ui/theme';
import { showToast } from '@/ui/toast';
import { useI18n } from '@/ui/use-i18n';

ensureStudioSyncRegistered();

function notifyPomodoroWeb(title: string, body: string): void {
  if (Platform.OS !== 'web' || typeof window === 'undefined' || !('Notification' in window)) return;
  if (window.Notification.permission === 'granted') {
    try {
      new window.Notification(title, { body });
    } catch {
      // Ignore browser notification restrictions.
    }
  }
}

export default function TodayPomodoroCard({
  accountingDay,
  recentTopics,
  onSaveStudy,
}: {
  accountingDay: string;
  recentTopics: readonly string[];
  onSaveStudy: (input: { topic: string; durationMinutes: number; note: string | null }) => Promise<unknown>;
}) {
  const { t } = useI18n();
  const [timer, setTimer] = useState<ActiveTimerSession>(readActiveTimer);
  const [blocks, setBlocks] = useState<TimeBlockItem[]>(readTimeBlocks);

  useEffect(() => {
    return subscribeTimeBlockStore(() => {
      setTimer(readActiveTimer());
      setBlocks(readTimeBlocks());
    });
  }, []);

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [selectedPresetId, setSelectedPresetId] = useState<'classic-25' | 'deep-50' | 'sprint-15' | 'custom'>('classic-25');
  const [customMinutesInput, setCustomMinutesInput] = useState('40');
  const [topicEditing, setTopicEditing] = useState(false);
  const [draftTopic, setDraftTopic] = useState('');
  const settlingStampRef = useRef<string | null>(null);
  const baseTitleRef = useRef<string | null>(null);

  const commitDueIfNeeded = useCallback(
    (checkTimeMs: number) => {
      const latest = readActiveTimer();
      const snap = computePomodoroSnapshot(latest, checkTimeMs, accountingDay);
      if (!snap.isDue) return;

      const stamp = `${latest.phase ?? 'focus'}:${latest.startedAtMs ?? 0}:${latest.accumulatedSeconds}`;
      if (settlingStampRef.current === stamp) return;
      settlingStampRef.current = stamp;

      if (snap.phase === 'focus') {
        const settled = settleFocusPomodoro(latest, {
          localDay: accountingDay,
          now: new Date(checkTimeMs),
          autoStartBreak: true,
        });
        if (!settled) return;

        writeActiveTimer(settled.nextSession);
        addTimeBlock({
          localDay: accountingDay,
          startMinute: settled.startMinute,
          endMinute: settled.endMinute,
          category: settled.category,
          title: settled.title,
          goalId: settled.goalId,
          note: settled.note,
        });
        if (settled.shouldLogStudy) {
          void onSaveStudy({
            topic: settled.title,
            durationMinutes: settled.committedMinutes,
            note: `${formatMinuteOfDay(settled.startMinute)}–${formatMinuteOfDay(settled.endMinute)} · ${settled.note}`,
          });
        }
        recordPledgeReward(`番茄专注：${settled.title} (${settled.committedMinutes}m)`, accountingDay);

        const breakText =
          settled.nextBreakPhase === 'long-break'
            ? t(`进入 ${settled.nextBreakMinutes} 分钟长休`, `Starting ${settled.nextBreakMinutes}m long break`)
            : t(`进入 ${settled.nextBreakMinutes} 分钟短休`, `Starting ${settled.nextBreakMinutes}m short break`);
        const msg = t(
          `🍅 已完成 ${settled.committedMinutes} 分钟专注「${settled.title}」，${breakText}`,
          `🍅 ${settled.committedMinutes}m focus "${settled.title}" logged. ${breakText}`,
        );
        showToast({ text: msg });
        notifyPomodoroWeb(t('番茄专注完成', 'Pomodoro complete'), msg);
      } else {
        const nextFocus = skipOrFinishBreak(latest, {
          localDay: accountingDay,
          nowMs: checkTimeMs,
          autoStartFocus: false,
        });
        writeActiveTimer(nextFocus);
        const msg = t('休息结束，随时开始下一个番茄', 'Break finished. Ready for the next Pomodoro.');
        showToast({ text: msg });
        notifyPomodoroWeb(t('番茄休息结束', 'Break complete'), msg);
      }
    },
    [accountingDay, onSaveStudy, t],
  );

  const pomoActive = isPomodoroMode(timer);

  useEffect(() => {
    if (!pomoActive) return undefined;
    const tick = () => {
      const current = Date.now();
      setNowMs(current);
      commitDueIfNeeded(current);
    };
    const immediate = setTimeout(tick, 0);
    const interval = timer.isRunning ? setInterval(tick, 1000) : null;
    if (Platform.OS === 'web' && typeof document !== 'undefined') {
      const onVisibility = () => {
        if (document.visibilityState === 'visible') tick();
      };
      document.addEventListener('visibilitychange', onVisibility);
      return () => {
        clearTimeout(immediate);
        if (interval) clearInterval(interval);
        document.removeEventListener('visibilitychange', onVisibility);
      };
    }
    return () => {
      clearTimeout(immediate);
      if (interval) clearInterval(interval);
    };
  }, [commitDueIfNeeded, pomoActive, timer.isRunning]);

  const snapshot = computePomodoroSnapshot(timer, nowMs, accountingDay);
  const stats = summarizeTodayPomodoros(blocks, accountingDay, timer);

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
    if (baseTitleRef.current === null) {
      baseTitleRef.current = document.title || '星途';
    }
    if (snapshot.active && timer.isRunning) {
      const phaseTag =
        snapshot.phase === 'focus'
          ? t('专注', 'Focus')
          : snapshot.phase === 'long-break'
            ? t('长休', 'Long break')
            : t('短休', 'Break');
      document.title = `🍅 ${formatPomodoroCountdown(snapshot.remainingSeconds)} · ${phaseTag}`;
    } else if (baseTitleRef.current) {
      document.title = baseTitleRef.current;
    }
    return () => {
      if (baseTitleRef.current) {
        document.title = baseTitleRef.current;
      }
    };
  }, [snapshot.active, snapshot.phase, snapshot.remainingSeconds, t, timer.isRunning]);

  const activePreset = POMODORO_PRESETS.find((p) => p.id === selectedPresetId) ?? POMODORO_PRESETS[0]!;
  const resolvedFocusMinutes =
    selectedPresetId === 'custom'
      ? clampPomodoroMinutes(Number.parseInt(customMinutesInput, 10), 25)
      : activePreset.focusMinutes;
  const effectiveTitle = draftTopic.trim() || timer.title.trim() || recentTopics[0] || t('深度专注', 'Deep focus');

  function handleStartFocus() {
    const startMs = Date.now();
    setNowMs(startMs);
    settlingStampRef.current = null;
    const next = startPomodoroFocus(timer, {
      focusMinutes: resolvedFocusMinutes,
      shortBreakMinutes: activePreset.shortBreakMinutes,
      longBreakMinutes: activePreset.longBreakMinutes,
      title: effectiveTitle,
      category: 'study',
      localDay: accountingDay,
      nowMs: startMs,
    });
    writeActiveTimer(next);
    setTopicEditing(false);
    showToast({
      text: t(
        `🍅 开始 ${resolvedFocusMinutes} 分钟专注：${effectiveTitle}`,
        `🍅 Started ${resolvedFocusMinutes}m Pomodoro: ${effectiveTitle}`,
      ),
    });
  }

  function handleTogglePause() {
    const current = Date.now();
    setNowMs(current);
    if (timer.isRunning) {
      writeActiveTimer(pausePomodoro(timer, current));
    } else {
      writeActiveTimer(resumePomodoro(timer, current));
    }
  }

  function handleEarlyFinish() {
    const current = Date.now();
    setNowMs(current);
    const settled = settleFocusPomodoro(timer, {
      localDay: accountingDay,
      now: new Date(current),
      autoStartBreak: true,
    });
    if (!settled) {
      showToast({
        text: t('专注满 1 分钟后即可结算写入时间块', 'Focus for at least 1 minute before logging'),
      });
      return;
    }
    writeActiveTimer(settled.nextSession);
    addTimeBlock({
      localDay: accountingDay,
      startMinute: settled.startMinute,
      endMinute: settled.endMinute,
      category: settled.category,
      title: settled.title,
      goalId: settled.goalId,
      note: settled.note,
    });
    if (settled.shouldLogStudy) {
      void onSaveStudy({
        topic: settled.title,
        durationMinutes: settled.committedMinutes,
        note: `${formatMinuteOfDay(settled.startMinute)}–${formatMinuteOfDay(settled.endMinute)} · ${settled.note}`,
      });
    }
    recordPledgeReward(`番茄专注：${settled.title} (${settled.committedMinutes}m)`, accountingDay);
    showToast({
      text: t(
        `🍅 已结算 ${settled.committedMinutes} 分钟专注「${settled.title}」，进入休息`,
        `🍅 Logged ${settled.committedMinutes}m focus "${settled.title}". Break started.`,
      ),
    });
  }

  function handleSkipBreak() {
    const current = Date.now();
    setNowMs(current);
    writeActiveTimer(
      skipOrFinishBreak(timer, {
        localDay: accountingDay,
        nowMs: current,
        autoStartFocus: false,
      }),
    );
  }

  function handleReset() {
    writeActiveTimer(resetPomodoro(timer, accountingDay));
  }

  const phaseTitle =
    snapshot.phase === 'long-break'
      ? t('长休恢复', 'Long break')
      : snapshot.phase === 'short-break'
        ? t('短休恢复', 'Short break')
        : t('番茄专注', 'Pomodoro');

  const summaryBadge =
    stats.pomodoroCount > 0
      ? t(
          `今日 ${stats.pomodoroCount} 个番茄 · ${stats.pomodoroMinutes} 分钟`,
          `${stats.pomodoroCount} Pomodoros · ${stats.pomodoroMinutes}m today`,
        )
      : t('专注自动记入学习与 24H 时间块', 'Auto-logs to study & 24H time blocks');

  return (
    <View testID="today-pomodoro-card">
      <Card>
        <Stack gap="sm">
          <Row justify="between" align="center" gap="sm" wrap>
            <Row gap="sm" align="center" wrap>
              <Text variant="heading">{phaseTitle}</Text>
              <Text variant="caption" tone="muted">
                {summaryBadge}
              </Text>
            </Row>
            {!snapshot.active ? (
              <Button
                label={topicEditing ? t('收起主题', 'Done') : `主题：${effectiveTitle}`}
                variant="ghost"
                onPress={() => {
                  if (!draftTopic) setDraftTopic(effectiveTitle);
                  setTopicEditing((open) => !open);
                }}
              />
            ) : (
              <Text variant="label" tone="accent">
                {timer.isRunning ? t('计时中', 'Running') : t('已暂停', 'Paused')}
              </Text>
            )}
          </Row>

          {snapshot.active ? (
            <Stack gap="sm">
              <Row justify="between" align="center" gap="sm" wrap>
                <Stack gap="xs">
                  <Text
                    variant="display"
                    style={{
                      fontFamily: theme.fontFamily.mono,
                      fontVariant: ['tabular-nums'],
                    }}
                  >
                    {formatPomodoroCountdown(snapshot.remainingSeconds)}
                  </Text>
                  <Text variant="caption" tone="muted">
                    {snapshot.phase === 'focus'
                      ? `${timer.title || effectiveTitle} · ${Math.round(snapshot.targetSeconds / 60)} min`
                      : t('起身活动一下，休息结束可继续下一轮专注', 'Stretch and rest before your next focus round')}
                  </Text>
                </Stack>
                <Row gap="xs" align="center" wrap>
                  <Button
                    label={timer.isRunning ? t('暂停番茄', 'Pause') : t('继续番茄', 'Resume')}
                    variant="secondary"
                    onPress={handleTogglePause}
                  />
                  {snapshot.phase === 'focus' ? (
                    <Button
                      label={t('完成专注', 'Finish focus')}
                      variant="secondary"
                      tone="accent"
                      disabled={snapshot.elapsedSeconds < 60}
                      onPress={handleEarlyFinish}
                    />
                  ) : (
                    <Button
                      label={t('跳过休息', 'Skip break')}
                      variant="secondary"
                      tone="accent"
                      onPress={handleSkipBreak}
                    />
                  )}
                  <Button label={t('放弃计时', 'Reset timer')} variant="ghost" onPress={handleReset} />
                </Row>
              </Row>
              <ProgressBar value={snapshot.progress} masked={false} />
            </Stack>
          ) : (
            <Stack gap="sm">
              <Divider />
              {topicEditing ? (
                <Stack gap="xs">
                  {recentTopics.length > 0 ? (
                    <ChipGroup>
                      {recentTopics.slice(0, 4).map((name) => (
                        <Chip
                          key={name}
                          label={name}
                          selected={draftTopic === name}
                          onPress={() => setDraftTopic(name)}
                        />
                      ))}
                    </ChipGroup>
                  ) : null}
                  <TextField
                    label={t('专注主题', 'Focus topic')}
                    value={draftTopic}
                    onChangeText={setDraftTopic}
                    placeholder={t('例如 AI Infra 论文精读', 'e.g. System architecture')}
                  />
                </Stack>
              ) : null}
              <Row justify="between" align="center" gap="sm" wrap>
                <ChipGroup segmented>
                  {POMODORO_PRESETS.map((preset) => (
                    <Chip
                      key={preset.id}
                      label={t(preset.labelZh, preset.labelEn)}
                      selected={selectedPresetId === preset.id}
                      onPress={() => setSelectedPresetId(preset.id)}
                    />
                  ))}
                  <Chip
                    label={t('自定义', 'Custom')}
                    selected={selectedPresetId === 'custom'}
                    onPress={() => setSelectedPresetId('custom')}
                  />
                </ChipGroup>
                <Button
                  label={t(`开始番茄 (${resolvedFocusMinutes}m)`, `Start Pomodoro (${resolvedFocusMinutes}m)`)}
                  variant="secondary"
                  tone="accent"
                  onPress={handleStartFocus}
                />
              </Row>
              {selectedPresetId === 'custom' ? (
                <TextField
                  label={t('专注时长（5–180 分钟）', 'Focus minutes (5–180)')}
                  value={customMinutesInput}
                  onChangeText={setCustomMinutesInput}
                  keyboardType="number-pad"
                  placeholder="40"
                />
              ) : null}
            </Stack>
          )}
        </Stack>
      </Card>
    </View>
  );
}
