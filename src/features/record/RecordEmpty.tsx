import { View } from 'react-native';

import { openRecordSheet } from '@/features/record/record-sheet-store';
import type { RecordEmptyView } from '@/features/record/record-empty-view';
import { Banner } from '@/ui/Banner';
import { Button } from '@/ui/Button';
import { EmptyState } from '@/ui/EmptyState';
import { LOAD_ERROR_TEXT } from '@/ui/LoadingRegion';
import { Text } from '@/ui/Text';
import { useI18n } from '@/ui/use-i18n';

export type RecordEmptyKind = 'training' | 'study';

const COPY = {
  training: {
    title: ['还没有训练记录', 'No workouts yet'],
    action: ['记训练', 'Log workout'],
    today: ['今天还没有训练记录', 'No workout logged today'],
  },
  study: {
    title: ['还没有学习记录', 'No study logged yet'],
    action: ['记学习', 'Log study'],
    today: ['今天还没有学习记录', 'No study logged today'],
  },
} as const;

/** Empty slot of a record list on a page that already has other content, so the one button is `secondary`. */
export function RecordEmpty({ kind, view }: { kind: RecordEmptyKind; view: RecordEmptyView }) {
  const { t } = useI18n();
  const copy = COPY[kind];
  if (view === 'error') return <Banner message={t(LOAD_ERROR_TEXT, 'Could not load. Check your connection and try again')} />;
  if (view === 'empty') {
    return (
      <View testID={`empty-${kind}`}>
        <EmptyState
          title={t(copy.title[0], copy.title[1])}
          action={<Button label={t(copy.action[0], copy.action[1])} variant="secondary" onPress={() => openRecordSheet(undefined, kind)} />}
        />
      </View>
    );
  }
  if (view === 'today-empty') {
    return (
      <View testID={`empty-${kind}-today`}>
        <Text variant="muted">{t(copy.today[0], copy.today[1])}</Text>
      </View>
    );
  }
  return null;
}
