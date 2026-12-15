import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyFitnessScreen = lazyStudio((mod) => mod.FitnessScreen, { frame: StudioPageFrame });

export default function FitnessRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyFitnessScreen />
    </Suspense>
  );
}
