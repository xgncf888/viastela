import { Suspense } from 'react';

import { lazyStudio } from '@/features/shell/lazy-studio';
import { STUDIO_PAGE_HEADERS } from '@/features/shell/studio-page-headers';
import { StudioPageFrame } from '@/features/shell/StudioPageFrame';
import { Screen } from '@/ui/Screen';

const LazyLedgerScreen = lazyStudio((mod) => mod.LedgerScreen, {
  frame: StudioPageFrame,
  header: STUDIO_PAGE_HEADERS.ledger,
});

export default function LedgerRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyLedgerScreen />
    </Suspense>
  );
}
