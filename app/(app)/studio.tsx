import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { STUDIO_PAGE_HEADERS } from '@/features/shell/studio-page-headers';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyStudioHome = lazyStudio((mod) => mod.StudioHome, {
  frame: StudioPageFrame,
  header: STUDIO_PAGE_HEADERS.studio,
});

export default function StudioRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyStudioHome />
    </Suspense>
  );
}
