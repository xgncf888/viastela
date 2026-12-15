import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { STUDIO_PAGE_HEADERS } from '@/features/shell/studio-page-headers';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyFitnessScreen = lazyStudio((mod) => mod.FitnessScreen, {
  frame: StudioPageFrame,
  header: STUDIO_PAGE_HEADERS.fitness,
});

export default function FitnessRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyFitnessScreen />
    </Suspense>
  );
}
