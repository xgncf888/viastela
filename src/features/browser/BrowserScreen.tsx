import { router } from 'expo-router';

import { computeLocalDay } from '@/core/local-day';
import { openRecordSheet } from '@/features/record/record-sheet-store';
import { useLayoutClass, useShellInset } from '@/ui/chrome';
import { useStudy } from '@/features/study/StudyProvider';
import { useWeight } from '@/features/weight/WeightProvider';
import { Content } from '@/ui/Content';
import { Row, ScreenHeader, Stack } from '@/ui/layout';
import { ResearchBrowserHub } from '@/ui/ResearchBrowserHub';
import { Screen } from '@/ui/Screen';
import { useI18n } from '@/ui/use-i18n';
import { CockpitHeaderBar } from '@/ui/WorkbenchConsole';
import { STUDIO_PAGE_HEADERS } from '@/features/shell/studio-page-headers';

const HEADER = STUDIO_PAGE_HEADERS.browser;

export function BrowserScreen() {
  const { daySwitch, timeZone } = useWeight();
  const study = useStudy();
  const inset = useShellInset();
  const layout = useLayoutClass();
  const { t } = useI18n();

  const localDay = computeLocalDay(new Date(), timeZone, daySwitch);

  return (
    <Screen>
      <Content width="wide" inset={inset}>
        <ScreenHeader
          kicker={t('全网探索浏览器 · 多源直搜工作台', 'Multi-Engine Research Browser')}
          title={t(HEADER.title.zh, HEADER.title.en)}
          trailing={
            layout !== 'compact' ? (
              <Row gap="xs" align="center" wrap>
                <CockpitHeaderBar
                  hudText={t('7 大引擎直连 · 纸书净读', '7 Engines · Reader Mode')}
                  onOpenRecord={() => openRecordSheet(undefined, 'study')}
                />
              </Row>
            ) : null
          }
          subtitle={{
            description: t(HEADER.description.zh, HEADER.description.en),
            timeZone,
            onRetry: () => void study.reload(),
          }}
        />

        <Stack gap="md">
          <ResearchBrowserHub
            localDay={localDay}
            onSaveStudyRecord={(topic, durationMinutes, note) => {
              void study.saveRecord({ topic, durationMinutes, note });
            }}
            onJumpToStudyTab={() => router.replace('/study')}
          />
        </Stack>
      </Content>
    </Screen>
  );
}
