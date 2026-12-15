import { useState } from 'react';
import { View } from 'react-native';

import { openRecordSheet } from '@/features/record/record-sheet-store';
import { TimelineScreen } from '@/features/timeline/TimelineScreen';
import { TrendScreen } from '@/features/trend/TrendScreen';
import { Button } from '@/ui/Button';
import { Chip } from '@/ui/Chip';
import { ChipGroup } from '@/ui/ChipGroup';
import { EmptyState } from '@/ui/EmptyState';
import { headerSubtitleContent, Stack } from '@/ui/layout';
import { RefreshStatus } from '@/ui/RefreshStatus';
import { Text } from '@/ui/Text';
import { useI18n } from '@/ui/use-i18n';

import type { ReviewSlot, ReviewSubtitle } from './review-slot';

type ReviewView = 'trend' | 'timeline';

/**
 * No second title under the chips. Like the ScreenHeader line it replaces, a failure or a refresh takes the place of the
 * description, but the description wraps (the header line is cut to one). With no description the line stays one caption
 * tall and blank, so the filter chips under the timeline's chips do not jump when a refresh starts.
 */
function ReviewHeader({ description, failed, refreshing, timeZone, onRetry }: ReviewSubtitle) {
  const { status } = headerSubtitleContent({ failed, refreshing });
  if (status === 'idle' && description) return <Text variant="muted">{description}</Text>;
  return <RefreshStatus status={status} onRetry={onRetry} timeZone={timeZone} />;
}

/**
 * Hidden route. Trend and timeline are the existing screens; the chips only decide which one is mounted.
 * It reads no Studio data itself. The Studio panels inside both screens stay behind their own lazyStudio owner gate.
 */
export function ReviewScreen() {
  const { t } = useI18n();
  const [view, setView] = useState<ReviewView>('trend');

  const top = (
    <Stack gap="md">
      <Text variant="heading" accessibilityRole="header">
        {t('回顾', 'Review')}
      </Text>
      <ChipGroup segmented>
        <Chip label={t('趋势', 'Trend')} selected={view === 'trend'} segmented onPress={() => setView('trend')} />
        <Chip label={t('时间线', 'Timeline')} selected={view === 'timeline'} segmented onPress={() => setView('timeline')} />
      </ChipGroup>
    </Stack>
  );
  const loading = <Text variant="muted">{t('读取中…', 'Loading…')}</Text>;

  const trendSlot: ReviewSlot = {
    top,
    Header: ReviewHeader,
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
    top,
    Header: ReviewHeader,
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
