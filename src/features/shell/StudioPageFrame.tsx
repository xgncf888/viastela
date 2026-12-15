import type { ReactNode } from 'react';

import { useShellInset } from '@/features/shell/AppShell';
import { Content } from '@/ui/Content';
import { Screen } from '@/ui/Screen';

/** The page chrome around the "Studio didn't load" card on a Studio route (the real screens bring their own). */
export function StudioPageFrame({ children }: { children: ReactNode }) {
  const inset = useShellInset();
  return (
    <Screen>
      <Content width="wide" inset={inset}>
        {children}
      </Content>
    </Screen>
  );
}
