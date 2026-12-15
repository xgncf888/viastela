import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { computeMonthlyBookkeepingSummary } from '@/core/bookkeeping';
import { computeLocalDay } from '@/core/local-day';
import { readBookkeepingState, subscribeBookkeepingStore } from '@/data/bookkeeping';
import { syncStudioWithCloud } from '@/data/studio-sync';
import { ensureStudioSyncRegistered } from '@/data/studio-sync-registry';
import { openRecordSheet } from '@/features/record/record-sheet-store';
import { useLayoutClass, useShellInset } from '@/ui/chrome';
import { useWeight } from '@/features/weight/WeightProvider';
import { BookkeepingLedgerHub } from '@/ui/BookkeepingLedgerHub';
import { Content } from '@/ui/Content';
import { ScreenHeader } from '@/ui/layout';
import { Screen } from '@/ui/Screen';
import { useI18n } from '@/ui/use-i18n';
import { CockpitHeaderBar } from '@/ui/WorkbenchConsole';
import { STUDIO_PAGE_HEADERS } from '@/features/shell/studio-page-headers';

const HEADER = STUDIO_PAGE_HEADERS.ledger;

ensureStudioSyncRegistered();

export function LedgerScreen() {
  const { daySwitch, timeZone } = useWeight();
  const inset = useShellInset();
  const layout = useLayoutClass();
  const { t } = useI18n();
  const bkState = useSyncExternalStore(
    subscribeBookkeepingStore,
    readBookkeepingState,
    readBookkeepingState,
  );

  const localDay = computeLocalDay(new Date(), timeZone, daySwitch);
  const summary = computeMonthlyBookkeepingSummary(bkState, localDay);

  const openDesktopBridge = (action: 'palette' | 'scope') => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    const bridge = (
      window as unknown as {
        __viastelaDesktop?: {
          openCommandPalette?: () => void;
          openScopeModal?: () => void;
        };
      }
    ).__viastelaDesktop;
    if (action === 'palette') bridge?.openCommandPalette?.();
    else bridge?.openScopeModal?.();
  };

  return (
    <Screen>
      <Content width="wide" inset={inset}>
        <ScreenHeader
          kicker={t('记账', 'Bookkeeping')}
          title={t(HEADER.title.zh, HEADER.title.en)}
          trailing={
            layout !== 'compact' ? (
              <CockpitHeaderBar
                hudText={t(
                  `今日可花 ¥${summary.dailySafeToSpendCny} · 本月已支 ¥${summary.totalExpenseCny.toFixed(0)}`,
                  `Safe ¥${summary.dailySafeToSpendCny}/d · Spent ¥${summary.totalExpenseCny.toFixed(0)}`,
                )}
                onOpenRecord={() => openRecordSheet()}
                onOpenPalette={() => openDesktopBridge('palette')}
                onOpenScope={() => openDesktopBridge('scope')}
              />
            ) : undefined
          }
          subtitle={{
            description: t(HEADER.description.zh, HEADER.description.en),
            timeZone,
            onRetry: () => {
              void syncStudioWithCloud();
            },
          }}
        />
        <BookkeepingLedgerHub localDay={localDay} />
      </Content>
    </Screen>
  );
}
