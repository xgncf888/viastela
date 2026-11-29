import { lazy, Suspense } from 'react';

import { Screen } from '@/ui/Screen';

const LazyStudyScreen = lazy(() =>
  import('@/features/study/StudyScreen').then((mod) => ({ default: mod.StudyScreen })),
);

export default function StudyRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyStudyScreen />
    </Suspense>
  );
}
