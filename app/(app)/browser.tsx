import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyBrowserScreen = lazyStudio((mod) => mod.BrowserScreen, { frame: StudioPageFrame });

export default function BrowserRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyBrowserScreen />
    </Suspense>
  );
}
