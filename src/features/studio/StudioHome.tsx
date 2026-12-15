import { router } from 'expo-router';

import { useShellInset } from '@/ui/chrome';
import { Card } from '@/ui/Card';
import { Content } from '@/ui/Content';
import { ScreenHeader, Stack } from '@/ui/layout';
import { ListRow } from '@/ui/ListRow';
import { Screen } from '@/ui/Screen';
import { useI18n } from '@/ui/use-i18n';
import { STUDIO_PAGE_HEADERS } from '@/features/shell/studio-page-headers';

const HEADER = STUDIO_PAGE_HEADERS.studio;

/** The Studio screens, each its own route. They are not bottom tabs; 「我的」 opens this page. */
const STUDIO_ROUTES = [
  { href: '/ledger', zh: '记账', en: 'Ledger', subZh: '多账本、一句话记账、预算', subEn: 'Books, quick log, budget' },
  { href: '/study', zh: '学习角', en: 'Academy', subZh: '读本、闪卡、知识图谱', subEn: 'Reader, flashcards, graph' },
  { href: '/browser', zh: '浏览器', en: 'Browser', subZh: '检索、摘录转闪卡', subEn: 'Search, clip to flashcards' },
  { href: '/fitness', zh: '健身', en: 'Fitness', subZh: '分化处方、1RM、营养', subEn: 'Splits, 1RM, macros' },
] as const;

export function StudioHome() {
  const { t } = useI18n();
  const inset = useShellInset();
  return (
    <Screen>
      <Content width="wide" inset={inset}>
        <ScreenHeader title={t(HEADER.title.zh, HEADER.title.en)} />
        <Stack gap="md">
          <Card>
            {STUDIO_ROUTES.map((item, index) => (
              <ListRow
                key={item.href}
                label={t(item.zh, item.en)}
                subtitle={t(item.subZh, item.subEn)}
                meta="›"
                last={index === STUDIO_ROUTES.length - 1}
                onPress={() => router.push(item.href)}
              />
            ))}
          </Card>
        </Stack>
      </Content>
    </Screen>
  );
}
