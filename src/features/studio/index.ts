/**
 * The Studio bundle boundary.
 *
 * Every Studio screen, panel and overlay is reached through ONE dynamic import of this file
 * (`import('@/features/studio')`), never from a static import and never from a second dynamic target.
 * Metro hoists any module that two async chunks both reach into `__common`, which every page downloads,
 * so a Studio module with two entry points leaks into the first load (that is how ~700 KB of Studio code
 * ended up in __common). Keep this the only door; `npm run check:bundle` fails when the first load grows.
 */
export { StudioHome } from './StudioHome';
export { LedgerScreen } from '@/features/ledger/LedgerScreen';
export { StudyScreen } from '@/features/study/StudyScreen';
export { BrowserScreen } from '@/features/browser/BrowserScreen';
export { FitnessScreen } from '@/features/fitness/FitnessScreen';
export { default as TodayPomodoroCard } from '@/features/today/TodayPomodoroCard';
export { default as TodayStudioPanel } from '@/features/today/TodayStudioPanel';
export { default as AssetsStudioPanel } from '@/features/assets/AssetsStudioPanel';
export { default as TrendStudioPanel } from '@/features/trend/TrendStudioPanel';
export { default as TimelineStudioPanel } from '@/features/timeline/TimelineStudioPanel';
export { default as MeStudioPanel, exportPersonalBackupPayload } from '@/features/me/MeStudioPanel';
export { default as RecordStudioTabs } from '@/features/record/RecordStudioTabs';
export { default as StudioShellOverlays } from '@/features/shell/StudioShellOverlays';
export { default as StudioSyncBridge } from '@/features/shell/StudioSyncBridge';
export { default as StudioOwnerCheck } from '@/features/shell/StudioOwnerCheck';
export { studioSignOut } from '@/data/studio-sync-registry';
