import type { ReactNode } from 'react';

import type { StudioPageHeader } from '@/features/shell/studio-page-headers';
import { useLayoutClass, useShellInset } from '@/ui/chrome';
import { Content } from '@/ui/Content';
import { ScreenHeader } from '@/ui/layout';
import { Screen } from '@/ui/Screen';
import { useI18n } from '@/ui/use-i18n';
import { CockpitPillPlaceholder } from '@/ui/WorkbenchPills';

const NO_RETRY = () => {};

function deviceTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * The page chrome a Studio route shows while it waits (chunk download, owner check) or when Studio fails, the real
 * screens bring their own. With `header` it draws the page's own header at its loaded height: title and description
 * at once, a blank placeholder for the owner-dependent right side (studio-page-headers.ts), so nothing moves when the
 * page arrives.
 */
export function StudioPageFrame({ children, header }: { children: ReactNode; header?: StudioPageHeader }) {
  const inset = useShellInset();
  const layout = useLayoutClass();
  const { t } = useI18n();
  const trailing = header?.trailing;
  const showTrailing = trailing ? trailing.when === 'always' || layout !== 'compact' : false;
  return (
    <Screen>
      <Content width="wide" inset={inset}>
        {header ? (
          <ScreenHeader
            title={t(header.title.zh, header.title.en)}
            trailing={trailing && showTrailing ? <CockpitPillPlaceholder sample={t(trailing.sample.zh, trailing.sample.en)} /> : undefined}
            subtitle={
              header.description
                ? { description: t(header.description.zh, header.description.en), timeZone: deviceTimeZone(), onRetry: NO_RETRY }
                : undefined
            }
          />
        ) : null}
        {children}
      </Content>
    </Screen>
  );
}
