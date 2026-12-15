import { router } from 'expo-router';

import { Card } from '@/ui/Card';
import { ListRow } from '@/ui/ListRow';
import { useI18n } from '@/ui/use-i18n';

/** 「我的」 top entry. One row, no solid accent; it opens the Studio home. */
export function StudioEntry() {
  const { t } = useI18n();
  return (
    <Card>
      <ListRow
        last
        label={t('✦ 工作室', '✦ Studio')}
        meta="›"
        accessibilityLabel={t('工作室', 'Studio')}
        onPress={() => router.push('/studio')}
      />
    </Card>
  );
}
