/**
 * The one dynamic entry for the trend and timeline screens and the /review page that hosts both.
 * /trend, /timeline and /review each load it with `import('@/features/review/door')`. A screen that two
 * route chunks import statically is hoisted by Metro into __common, which every page downloads.
 */
export { TimelineScreen } from '@/features/timeline/TimelineScreen';
export { TrendScreen } from '@/features/trend/TrendScreen';
export { ReviewScreen } from './ReviewScreen';
