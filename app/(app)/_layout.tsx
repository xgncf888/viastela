import { useEffect } from 'react';
import { Platform } from 'react-native';
import { router, Tabs, usePathname } from 'expo-router';

import { LOGIN_RETURN_KEY } from '@/core/login-back';
import { ensureStudioSignOutHookRegistered } from '@/data/studio-sign-out-hook';
import { AppShell } from '@/features/shell/AppShell';
import { tabNavigator } from '@/features/shell/tab-navigator';
import { useTheme } from '@/ui/ThemeProvider';

// Studio's sign-out duties (count, push, clear) must exist before its chunk has downloaded. Registered here, in
// the signed-in layout only (the /login bundle does not carry it).
ensureStudioSignOutHookRegistered();

export default function AppLayout() {
  const { color } = useTheme();
  const pathname = usePathname();
  // Signed in again after an expired session: go back to the page the person was on (a web OAuth round trip
  // reloads at /). The path is validated on read and used once. Only a visit that remembered one loads this code.
  useEffect(() => {
    if (Platform.OS === 'web' && !sessionStorage.getItem(LOGIN_RETURN_KEY)) return;
    void import('@/features/auth/LoginReturnUi')
      .then((ui) => {
        const next = ui.takeReturnPath();
        if (next && next.split(/[?#]/)[0] !== pathname) router.replace(next);
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on entering the signed-in layout
  }, []);
  return (
    <AppShell>
      <Tabs
              detachInactiveScreens={tabNavigator.detachInactiveScreens}
              tabBar={() => null}
              screenOptions={{
                headerShown: tabNavigator.headerShown,
                lazy: tabNavigator.lazy,
                animation: 'none',
                sceneStyle: { backgroundColor: color.paper },
              }}
            >
              <Tabs.Screen name="index" />
              <Tabs.Screen name="ledger" />
              <Tabs.Screen name="study" />
              <Tabs.Screen name="browser" />
              <Tabs.Screen name="fitness" />
              <Tabs.Screen name="assets" />
              <Tabs.Screen name="trend" />
              <Tabs.Screen name="timeline" />
              <Tabs.Screen name="me" />
              <Tabs.Screen name="studio" />
              <Tabs.Screen name="reminders" options={{ href: null }} />
              {/* Hidden: no entry in AppShell. Not href:null — in SDK 58 that marks the tab hidden and a direct visit redirects to /. */}
              <Tabs.Screen name="review" />
            </Tabs>
    </AppShell>
  );
}
