import { useState } from 'react';
import { View } from 'react-native';

import { openRecordSheet } from '@/features/record/record-sheet-store';
import { TimelineScreen } from '@/features/timeline/TimelineScreen';
import { TrendScreen } from '@/features/trend/TrendScreen';
import { Button } from '@/ui/Button';
import { Chip } from '@/ui/Chip';
import { ChipGroup } from '@/ui/ChipGroup';
import { EmptyState } from '@/ui/EmptyState';
import { headerSubtitleContent, Row, Stack } from '@/ui/layout';
import { RefreshStatus } from '@/ui/RefreshStatus';
import { Text } from '@/ui/Text';
import { useI18n } from '@/ui/use-i18n';

import type { ReviewNav, ReviewSlot, ReviewStatus, ReviewView } from './review-slot';

/**
 * The page title and the segmented switch, with the background-refresh status at the right end of the switch row.
 * The status is out of the description's way and takes no row of its own: it sits beside the switch, and while it is idle
 * it is an empty zero-width view, so nothing moves when it appears or goes away.
 */
function ReviewTop({ view, onViewChange, failed, refreshing, timeZone, onRetry }: ReviewNav & ReviewStatus) {
  const { t } = useI18n();
  return (
    <Stack gap="md">
      <Text variant="heading" accessibilityRole="header">
        {t('回顾', 'Review')}
      </Text>
      <Row justify="between" gap="sm" wrap>
        <ChipGroup segmented>
          <Chip label={t('趋势', 'Trend')} selected={view === 'trend'} segmented onPress={() => onViewChange('trend')} />
          <Chip label={t('时间线', 'Timeline')} selected={view === 'timeline'} segmented onPress={() => onViewChange('timeline')} />
        </ChipGroup>
        <RefreshStatus status={headerSubtitleContent({ failed, refreshing }).status} onRetry={onRetry} timeZone={timeZone} />
      </Row>
    </Stack>
  );
}

/**
 * Hidden route. Trend and timeline are the existing screens; the chips only decide which one is mounted.
 * It reads no Studio data itself. The Studio panels inside both screens stay behind their own lazyStudio owner gate.
 */
export function ReviewScreen() {
  const { t } = useI18n();
  const [view, setView] = useState<ReviewView>('trend');
  const nav: ReviewNav = { view, onViewChange: setView };

  const loading = <Text variant="muted">{t('读取中…', 'Loading…')}</Text>;

  const trendSlot: ReviewSlot = {
    nav,
    Top: ReviewTop,
    loading,
    empty: () => (
      <View testID="empty-trend">
        <EmptyState
          title={t('还没有体重', 'No weigh-ins yet')}
          description={t('记下体重后，这里会画出趋势。', 'Log a weigh-in and the trend shows up here.')}
          action={<Button label={t('记体重', 'Log weight')} onPress={() => openRecordSheet()} />}
        />
      </View>
    ),
  };
  const timelineSlot: ReviewSlot = {
    nav,
    Top: ReviewTop,
    loading,
    empty: (onCreate) => (
      <View testID="empty-timeline">
        <EmptyState
          title={t('还没有记录', 'Nothing here yet')}
          description=""
          action={<Button label={t('写一条日志', 'Write a note')} onPress={onCreate} />}
        />
      </View>
    ),
  };

  return view === 'trend' ? <TrendScreen review={trendSlot} /> : <TimelineScreen review={timelineSlot} />;
}
