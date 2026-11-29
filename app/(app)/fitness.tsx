import { lazy, Suspense } from 'react';

import { Screen } from '@/ui/Screen';

const LazyFitnessScreen = lazy(() =>
  import('@/features/fitness/FitnessScreen').then((mod) => ({ default: mod.FitnessScreen })),
);

export default function FitnessRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyFitnessScreen />
    </Suspense>
  );
}
