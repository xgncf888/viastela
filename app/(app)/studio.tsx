import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyStudioHome = lazyStudio((mod) => mod.StudioHome, { frame: StudioPageFrame });

export default function StudioRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyStudioHome />
    </Suspense>
  );
}
