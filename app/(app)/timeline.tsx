import { lazy, Suspense } from 'react';

// Loaded through the shared door so the screen is not duplicated into __common (see features/review/door.ts).
const Screen = lazy(() => import('@/features/review/door').then((mod) => ({ default: mod.TimelineScreen })));

export default function Route() {
  return (
    <Suspense fallback={null}>
      <Screen />
    </Suspense>
  );
}
