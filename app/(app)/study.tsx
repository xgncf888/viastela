import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { STUDIO_PAGE_HEADERS } from '@/features/shell/studio-page-headers';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyStudyScreen = lazyStudio((mod) => mod.StudyScreen, {
  frame: StudioPageFrame,
  header: STUDIO_PAGE_HEADERS.study,
});

export default function StudyRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyStudyScreen />
    </Suspense>
  );
}
