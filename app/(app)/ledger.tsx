import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyLedgerScreen = lazyStudio((mod) => mod.LedgerScreen, { frame: StudioPageFrame });

export default function LedgerRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyLedgerScreen />
    </Suspense>
  );
}
