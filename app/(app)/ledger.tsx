import { lazy, Suspense } from 'react';

import { Screen } from '@/ui/Screen';

const LazyLedgerScreen = lazy(() =>
  import('@/features/ledger/LedgerScreen').then((mod) => ({ default: mod.LedgerScreen })),
);

export default function LedgerRoute() {
  return (
    <Suspense fallback={<Screen><></></Screen>}>
      <LazyLedgerScreen />
    </Suspense>
  );
}
