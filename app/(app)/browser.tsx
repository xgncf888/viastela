import { lazy, Suspense } from 'react';

import { Screen } from '@/ui/Screen';

const LazyBrowserScreen = lazy(() =>
  import('@/features/browser/BrowserScreen').then((mod) => ({ default: mod.BrowserScreen })),
);

export default function BrowserRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyBrowserScreen />
    </Suspense>
  );
}
