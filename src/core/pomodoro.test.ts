import { describe, expect, it } from '@jest/globals';

import {
  computePomodoroSnapshot,
  formatPomodoroCountdown,
  pausePomodoro,
  POMODORO_NOTE_MARKER,
  resetPomodoro,
  resumePomodoro,
  settleFocusPomodoro,
  skipOrFinishBreak,
  startPomodoroFocus,
  summarizeTodayPomodoros,
} from './pomodoro';
import type { ActiveTimerSession, TimeBlockItem } from './time-block-tracker';

const BASE_SESSION: ActiveTimerSession = {
  isRunning: false,
  startedAtMs: null,
  accumulatedSeconds: 0,
  category: 'study',
  title: 'AI Infra 精读',
  goalId: 'goal-ai-infra',
};

describe('pomodoro core state machine', () => {
  it('tracks wall-clock countdown accurately across background sleep and pause/resume', () => {
    const t0 = new Date('2026-12-17T09:00:00.000Z').getTime();
    const started = startPomodoroFocus(BASE_SESSION, {
      focusMinutes: 25,
      shortBreakMinutes: 5,
      longBreakMinutes: 15,
      title: '系统架构设计',
      localDay: '2026-12-17',
      nowMs: t0,
    });

    expect(formatPomodoroCountdown(computePomodoroSnapshot(started, t0, '2026-12-17').remainingSeconds)).toBe('25:00');

    // 10 minutes later
    const t10m = t0 + 10 * 60 * 1000;
    const paused = pausePomodoro(started, t10m);
    const pausedSnap = computePomodoroSnapshot(paused, t10m + 5 * 60 * 1000, '2026-12-17');
    expect(pausedSnap.remainingSeconds).toBe(15 * 60);
    expect(pausedSnap.isDue).toBe(false);

    // Resume and sleep 16 minutes in background -> immediately due
    const tResume = t10m + 5 * 60 * 1000;
    const resumed = resumePomodoro(paused, tResume);
    const dueSnap = computePomodoroSnapshot(resumed, tResume + 16 * 60 * 1000, '2026-12-17');
    expect(dueSnap.remainingSeconds).toBe(0);
    expect(dueSnap.isDue).toBe(true);
    expect(dueSnap.progress).toBe(1);
  });

  it('commits exact planned minutes when due even after background overshoot and transitions to short/long breaks', () => {
    const startDate = new Date(2026, 11, 17, 10, 0, 0); // 10:00 local
    let session = startPomodoroFocus(BASE_SESSION, {
      focusMinutes: 25,
      shortBreakMinutes: 5,
      longBreakMinutes: 15,
      title: '论文精读',
      category: 'study',
      localDay: '2026-12-17',
      nowMs: startDate.getTime(),
    });

    // Device wakes up 30 minutes later (5 minutes overdue); finish time must anchor to 10:25, not 10:30
    const wakeDate = new Date(startDate.getTime() + 30 * 60 * 1000);
    const firstCommit = settleFocusPomodoro(session, {
      localDay: '2026-12-17',
      now: wakeDate,
    });

    expect(firstCommit).not.toBeNull();
    expect(firstCommit!.committedMinutes).toBe(25);
    expect(firstCommit!.startMinute).toBe(10 * 60);
    expect(firstCommit!.endMinute).toBe(10 * 60 + 25);
    expect(firstCommit!.shouldLogStudy).toBe(true);
    expect(firstCommit!.nextBreakPhase).toBe('short-break');
    expect(firstCommit!.nextBreakMinutes).toBe(5);
    expect(firstCommit!.note).toContain(POMODORO_NOTE_MARKER);

    // Advance to the 4th Pomodoro -> triggers 15m long break
    session = {
      ...firstCommit!.nextSession,
      completedPomodorosToday: 3,
      pomodoroDay: '2026-12-17',
    };
    session = skipOrFinishBreak(session, {
      localDay: '2026-12-17',
      nowMs: wakeDate.getTime(),
      autoStartFocus: true,
    });
    const fourthDone = new Date(wakeDate.getTime() + 25 * 60 * 1000);
    const fourthCommit = settleFocusPomodoro(session, {
      localDay: '2026-12-17',
      now: fourthDone,
    });
    expect(fourthCommit!.nextBreakPhase).toBe('long-break');
    expect(fourthCommit!.nextBreakMinutes).toBe(15);
    expect(fourthCommit!.nextSession.completedPomodorosToday).toBe(4);
  });

  it('refuses accidental < 60s early finish, allows >= 1m early finish, and summarizes cloud-synced blocks', () => {
    const t0 = new Date(2026, 11, 17, 14, 0, 0).getTime();
    const started = startPomodoroFocus(BASE_SESSION, {
      focusMinutes: 25,
      localDay: '2026-12-17',
      nowMs: t0,
    });

    expect(
      settleFocusPomodoro(started, {
        localDay: '2026-12-17',
        now: new Date(t0 + 20 * 1000),
      }),
    ).toBeNull();

    const earlyCommit = settleFocusPomodoro(started, {
      localDay: '2026-12-17',
      now: new Date(t0 + 8 * 60 * 1000),
    });
    expect(earlyCommit).not.toBeNull();
    expect(earlyCommit!.committedMinutes).toBe(8);

    const reset = resetPomodoro(earlyCommit!.nextSession, '2026-12-17');
    expect(reset.isRunning).toBe(false);
    expect(reset.phase).toBe('focus');
    expect(reset.completedPomodorosToday).toBe(1);

    const syncedBlocks: TimeBlockItem[] = [
      {
        id: 'tb-1',
        localDay: '2026-12-17',
        startMinute: 600,
        endMinute: 625,
        durationMinutes: 25,
        category: 'study',
        title: 'AI Infra',
        goalId: null,
        note: `${POMODORO_NOTE_MARKER} · 第 1 个番茄`,
        recordedAt: '2026-12-17T02:25:00.000Z',
      },
      {
        id: 'tb-2',
        localDay: '2026-12-17',
        startMinute: 630,
        endMinute: 680,
        durationMinutes: 50,
        category: 'deep-work',
        title: '核心架构编码',
        goalId: null,
        note: `${POMODORO_NOTE_MARKER} · 第 2 个番茄`,
        recordedAt: '2026-12-17T03:20:00.000Z',
      },
    ];
    const stats = summarizeTodayPomodoros(syncedBlocks, '2026-12-17', reset);
    expect(stats.pomodoroCount).toBe(2);
    expect(stats.pomodoroMinutes).toBe(75);
    expect(stats.totalFocusMinutes).toBe(75);
  });
});
