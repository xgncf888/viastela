import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { STUDIO_PAGE_HEADERS } from '@/features/shell/studio-page-headers';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyBrowserScreen = lazyStudio((mod) => mod.BrowserScreen, {
  frame: StudioPageFrame,
  header: STUDIO_PAGE_HEADERS.browser,
});

export default function BrowserRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyBrowserScreen />
    </Suspense>
  );
}
