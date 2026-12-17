import type {
  ActiveTimerSession,
  PomodoroPhase,
  TimeBlockCategory,
  TimeBlockItem,
} from './time-block-tracker';

export type PomodoroPreset = {
  id: 'classic-25' | 'deep-50' | 'sprint-15';
  focusMinutes: number;
  shortBreakMinutes: number;
  longBreakMinutes: number;
  labelZh: string;
  labelEn: string;
};

export const POMODORO_PRESETS: readonly PomodoroPreset[] = [
  {
    id: 'classic-25',
    focusMinutes: 25,
    shortBreakMinutes: 5,
    longBreakMinutes: 15,
    labelZh: '25/5 经典',
    labelEn: '25/5 Classic',
  },
  {
    id: 'deep-50',
    focusMinutes: 50,
    shortBreakMinutes: 10,
    longBreakMinutes: 20,
    labelZh: '50/10 深度',
    labelEn: '50/10 Deep',
  },
  {
    id: 'sprint-15',
    focusMinutes: 15,
    shortBreakMinutes: 3,
    longBreakMinutes: 10,
    labelZh: '15/3 轻量',
    labelEn: '15/3 Sprint',
  },
] as const;

export const LONG_BREAK_INTERVAL = 4;
export const MIN_POMODORO_MINUTES = 5;
export const MAX_POMODORO_MINUTES = 180;
export const POMODORO_NOTE_MARKER = '🍅 番茄专注';

export function clampPomodoroMinutes(minutes: number, fallback = 25): number {
  if (!Number.isFinite(minutes)) return fallback;
  return Math.max(MIN_POMODORO_MINUTES, Math.min(MAX_POMODORO_MINUTES, Math.round(minutes)));
}

export function isPomodoroMode(session: ActiveTimerSession): boolean {
  return session.mode === 'pomodoro' && (session.targetSeconds ?? 0) > 0;
}

export function resolvePomodoroPhase(session: ActiveTimerSession): PomodoroPhase {
  return session.phase ?? 'focus';
}

export function computeSessionElapsedSeconds(session: ActiveTimerSession, nowMs: number): number {
  const base = Math.max(0, Math.floor(session.accumulatedSeconds || 0));
  if (!session.isRunning || session.startedAtMs === null || !Number.isFinite(session.startedAtMs)) {
    return base;
  }
  const delta = Math.max(0, Math.floor((nowMs - session.startedAtMs) / 1000));
  return base + delta;
}

export function computePomodoroSnapshot(
  session: ActiveTimerSession,
  nowMs: number,
  localDay: string,
): {
  active: boolean;
  phase: PomodoroPhase;
  targetSeconds: number;
  elapsedSeconds: number;
  remainingSeconds: number;
  progress: number;
  isDue: boolean;
  completedToday: number;
} {
  const phase = resolvePomodoroPhase(session);
  const focusMin = clampPomodoroMinutes(session.focusMinutes ?? 25, 25);
  const defaultTarget =
    phase === 'short-break'
      ? Math.max(1, Math.round(session.shortBreakMinutes ?? 5)) * 60
      : phase === 'long-break'
        ? Math.max(1, Math.round(session.longBreakMinutes ?? 15)) * 60
        : focusMin * 60;
  const targetSeconds = isPomodoroMode(session) ? Math.max(60, Math.floor(session.targetSeconds!)) : defaultTarget;
  const elapsedSeconds = isPomodoroMode(session) ? computeSessionElapsedSeconds(session, nowMs) : 0;
  const remainingSeconds = Math.max(0, targetSeconds - elapsedSeconds);
  const progress = targetSeconds > 0 ? Math.min(1, Math.max(0, elapsedSeconds / targetSeconds)) : 0;
  const completedToday =
    session.pomodoroDay === localDay ? Math.max(0, Math.floor(session.completedPomodorosToday ?? 0)) : 0;

  return {
    active: isPomodoroMode(session) && (session.isRunning || elapsedSeconds > 0 || phase !== 'focus'),
    phase,
    targetSeconds,
    elapsedSeconds,
    remainingSeconds,
    progress,
    isDue: isPomodoroMode(session) && elapsedSeconds >= targetSeconds,
    completedToday,
  };
}

export function formatPomodoroCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function startPomodoroFocus(
  previous: ActiveTimerSession,
  input: {
    focusMinutes?: number;
    shortBreakMinutes?: number;
    longBreakMinutes?: number;
    title?: string;
    category?: TimeBlockCategory;
    goalId?: string | null;
    localDay: string;
    nowMs: number;
  },
): ActiveTimerSession {
  const focusMinutes = clampPomodoroMinutes(input.focusMinutes ?? previous.focusMinutes ?? 25, 25);
  const shortBreakMinutes = Math.max(1, Math.min(60, Math.round(input.shortBreakMinutes ?? previous.shortBreakMinutes ?? 5)));
  const longBreakMinutes = Math.max(5, Math.min(60, Math.round(input.longBreakMinutes ?? previous.longBreakMinutes ?? 15)));
  const completedToday =
    previous.pomodoroDay === input.localDay ? Math.max(0, Math.floor(previous.completedPomodorosToday ?? 0)) : 0;
  const cleanTitle = (input.title ?? previous.title).trim() || '番茄专注';

  return {
    ...previous,
    mode: 'pomodoro',
    phase: 'focus',
    isRunning: true,
    startedAtMs: input.nowMs,
    accumulatedSeconds: 0,
    targetSeconds: focusMinutes * 60,
    focusMinutes,
    shortBreakMinutes,
    longBreakMinutes,
    category: input.category ?? previous.category ?? 'study',
    title: cleanTitle,
    goalId: input.goalId !== undefined ? input.goalId : previous.goalId,
    completedPomodorosToday: completedToday,
    pomodoroDay: input.localDay,
  };
}

export function pausePomodoro(session: ActiveTimerSession, nowMs: number): ActiveTimerSession {
  if (!session.isRunning) return session;
  return {
    ...session,
    isRunning: false,
    startedAtMs: null,
    accumulatedSeconds: computeSessionElapsedSeconds(session, nowMs),
  };
}

export function resumePomodoro(session: ActiveTimerSession, nowMs: number): ActiveTimerSession {
  if (session.isRunning) return session;
  const focusMinutes = clampPomodoroMinutes(session.focusMinutes ?? 25, 25);
  return {
    ...session,
    mode: 'pomodoro',
    phase: resolvePomodoroPhase(session),
    targetSeconds: session.targetSeconds && session.targetSeconds > 0 ? session.targetSeconds : focusMinutes * 60,
    isRunning: true,
    startedAtMs: nowMs,
  };
}

export function resetPomodoro(session: ActiveTimerSession, localDay: string): ActiveTimerSession {
  const focusMinutes = clampPomodoroMinutes(session.focusMinutes ?? 25, 25);
  const completedToday =
    session.pomodoroDay === localDay ? Math.max(0, Math.floor(session.completedPomodorosToday ?? 0)) : 0;
  return {
    ...session,
    mode: 'pomodoro',
    phase: 'focus',
    isRunning: false,
    startedAtMs: null,
    accumulatedSeconds: 0,
    targetSeconds: focusMinutes * 60,
    focusMinutes,
    completedPomodorosToday: completedToday,
    pomodoroDay: localDay,
  };
}

export type PomodoroFocusCommit = {
  nextSession: ActiveTimerSession;
  committedMinutes: number;
  startMinute: number;
  endMinute: number;
  title: string;
  category: TimeBlockCategory;
  goalId: string | null;
  note: string;
  shouldLogStudy: boolean;
  nextBreakPhase: 'short-break' | 'long-break';
  nextBreakMinutes: number;
};

/**
 * Settles a completed (or manually finished early) focus Pomodoro, computing the exact minute-of-day
 * range for `time_blocks` + `study_records` and transitioning into short or long break.
 */
export function settleFocusPomodoro(
  session: ActiveTimerSession,
  options: {
    localDay: string;
    now: Date;
    autoStartBreak?: boolean;
  },
): PomodoroFocusCommit | null {
  const nowMs = options.now.getTime();
  const snap = computePomodoroSnapshot(session, nowMs, options.localDay);
  if (snap.phase !== 'focus') return null;

  // Use planned focus duration when countdown finished; otherwise round actual elapsed seconds (minimum 1 minute).
  const plannedMinutes = Math.max(1, Math.round(snap.targetSeconds / 60));
  const committedMinutes = snap.isDue
    ? plannedMinutes
    : Math.max(1, Math.min(plannedMinutes, Math.round(snap.elapsedSeconds / 60)));

  if (!snap.isDue && snap.elapsedSeconds < 60) {
    return null;
  }

  // Anchor end timestamp to actual completion moment when overdue while backgrounded.
  const overdueSeconds = snap.isDue ? Math.max(0, snap.elapsedSeconds - snap.targetSeconds) : 0;
  const finishDate = new Date(nowMs - overdueSeconds * 1000);
  const rawEndMin = finishDate.getHours() * 60 + finishDate.getMinutes();
  const endMinute = Math.max(1, Math.min(1440, rawEndMin === 0 ? committedMinutes : rawEndMin));
  const startMinute = Math.max(0, endMinute - committedMinutes);
  const finalEndMinute = Math.max(startMinute + 1, endMinute);

  const nextCompleted = snap.completedToday + 1;
  const isLongBreak = nextCompleted % LONG_BREAK_INTERVAL === 0;
  const nextBreakPhase: 'short-break' | 'long-break' = isLongBreak ? 'long-break' : 'short-break';
  const shortBreakMinutes = Math.max(1, Math.round(session.shortBreakMinutes ?? 5));
  const longBreakMinutes = Math.max(5, Math.round(session.longBreakMinutes ?? 15));
  const nextBreakMinutes = isLongBreak ? longBreakMinutes : shortBreakMinutes;
  const cleanTitle = session.title.trim() || '番茄专注';
  const category = session.category ?? 'study';
  const autoStart = options.autoStartBreak ?? true;

  const nextSession: ActiveTimerSession = {
    ...session,
    mode: 'pomodoro',
    phase: nextBreakPhase,
    isRunning: autoStart,
    startedAtMs: autoStart ? nowMs : null,
    accumulatedSeconds: 0,
    targetSeconds: nextBreakMinutes * 60,
    completedPomodorosToday: nextCompleted,
    pomodoroDay: options.localDay,
  };

  return {
    nextSession,
    committedMinutes: finalEndMinute - startMinute,
    startMinute,
    endMinute: finalEndMinute,
    title: cleanTitle,
    category,
    goalId: session.goalId ?? null,
    note: `${POMODORO_NOTE_MARKER} · 第 ${nextCompleted} 个番茄`,
    shouldLogStudy: category === 'study' || category === 'deep-work',
    nextBreakPhase,
    nextBreakMinutes,
  };
}

export function skipOrFinishBreak(
  session: ActiveTimerSession,
  options: { localDay: string; nowMs: number; autoStartFocus?: boolean },
): ActiveTimerSession {
  const focusMinutes = clampPomodoroMinutes(session.focusMinutes ?? 25, 25);
  const completedToday =
    session.pomodoroDay === options.localDay ? Math.max(0, Math.floor(session.completedPomodorosToday ?? 0)) : 0;
  const autoStart = options.autoStartFocus ?? false;
  return {
    ...session,
    mode: 'pomodoro',
    phase: 'focus',
    isRunning: autoStart,
    startedAtMs: autoStart ? options.nowMs : null,
    accumulatedSeconds: 0,
    targetSeconds: focusMinutes * 60,
    focusMinutes,
    completedPomodorosToday: completedToday,
    pomodoroDay: options.localDay,
  };
}

/**
 * Derives today's synced Pomodoro count and total focus minutes from cloud-synced `time_blocks`
 * (falling back to local session count when higher before blocks hydrate).
 */
export function summarizeTodayPomodoros(
  blocks: readonly TimeBlockItem[],
  localDay: string,
  session?: ActiveTimerSession,
): {
  pomodoroCount: number;
  pomodoroMinutes: number;
  totalFocusMinutes: number;
} {
  const todayBlocks = blocks.filter((b) => b.localDay === localDay && b.category !== 'rest');
  const pomoBlocks = todayBlocks.filter(
    (b) => (b.note ?? '').includes(POMODORO_NOTE_MARKER) || b.title.includes('番茄'),
  );
  const blockPomoCount = pomoBlocks.length;
  const sessionCount =
    session && session.pomodoroDay === localDay
      ? Math.max(0, Math.floor(session.completedPomodorosToday ?? 0))
      : 0;
  const pomodoroMinutes = pomoBlocks.reduce((sum, b) => sum + b.durationMinutes, 0);
  const totalFocusMinutes = todayBlocks.reduce((sum, b) => sum + b.durationMinutes, 0);

  return {
    pomodoroCount: Math.max(blockPomoCount, sessionCount),
    pomodoroMinutes,
    totalFocusMinutes,
  };
}
