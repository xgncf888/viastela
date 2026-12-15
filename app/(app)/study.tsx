import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyStudyScreen = lazyStudio((mod) => mod.StudyScreen, { frame: StudioPageFrame });

export default function StudyRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyStudyScreen />
    </Suspense>
  );
}
