import type { WeightRecord } from '@/core/weight-stats';
import { Card } from '@/ui/Card';
import { Text } from '@/ui/Text';
import { useI18n } from '@/ui/use-i18n';

import { averageCaption } from './weight-copy';

export function AverageHeadline({ records, endDay }: { records: readonly WeightRecord[]; endDay: string }) {
  const { t } = useI18n();
  const caption = averageCaption(records, endDay);
  const insufficient = caption.status === 'insufficient';
  return (
    <Card>
      <Text variant="muted">{t('7 日均重', '7-day average')}</Text>
      <Text variant={insufficient ? 'heading' : 'display'}>
        {caption.headline}
      </Text>
      <Text variant="muted">{caption.detail}</Text>
    </Card>
  );
}
