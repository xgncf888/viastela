import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { router, usePathname } from 'expo-router';

import { brand } from '@/config/brand';
import {
  buildCharioteerPluginManifest,
  type CharioteerPluginManifest,
  detectRuntimeHostMode,
  type RuntimeHostMode,
} from '@/core/charioteer-plugin';
import { computeLocalDay, formatMonthDay } from '@/core/local-day';
import { isLocalOnlySession } from '@/data/auth';
import { useAuth } from '@/features/auth/AuthProvider';
import {
  closeRecordSheet,
  getRecordSheetSnapshot,
  openRecordSheet,
  type RecordSheetKind,
} from '@/features/record/record-sheet-store';
import { RecordSheet } from '@/features/record/RecordSheet';
import { useStudy } from '@/features/study/StudyProvider';
import { useTraining } from '@/features/training/TrainingProvider';
import { useWeight } from '@/features/weight/WeightProvider';
import {
  type NavIconKind,
  NavItem,
  ShellFrame,
  SidebarFrame,
  TabBar,
  useLayoutClass,
  useShellInset,
} from '@/ui/chrome';
import { DeletedRecordNotice } from '@/ui/deleted-record';
import { Row, Stack } from '@/ui/layout';
import { Text } from '@/ui/Text';
import { useTheme } from '@/ui/ThemeProvider';
import { theme } from '@/ui/theme';
import { useI18n } from '@/ui/use-i18n';

const LazyStudioShellOverlays = lazy(() => import('./StudioShellOverlays'));
const LazyStudioSyncBridge = lazy(() => import('./StudioSyncBridge'));

const TABS: readonly {
  id: 'today' | 'assets' | 'trend' | 'timeline' | 'me' | 'ledger' | 'study' | 'browser' | 'fitness';
  href: '/' | '/assets' | '/trend' | '/timeline' | '/me' | '/ledger' | '/study' | '/browser' | '/fitness';
  label: string;
  enLabel: string;
  icon: NavIconKind;
  shortcut: string;
  core: boolean;
}[] = [
  { id: 'today', href: '/', label: '今日', enLabel: 'Today', icon: 'today', shortcut: '⌘1', core: true },
  { id: 'assets', href: '/assets', label: '资产', enLabel: 'Assets', icon: 'assets', shortcut: '⌘2', core: true },
  { id: 'trend', href: '/trend', label: '趋势', enLabel: 'Trends', icon: 'trend', shortcut: '⌘3', core: true },
  { id: 'timeline', href: '/timeline', label: '时间线', enLabel: 'Timeline', icon: 'timeline', shortcut: '⌘4', core: true },
  { id: 'me', href: '/me', label: '我的', enLabel: 'Profile', icon: 'me', shortcut: '⌘5', core: true },
  { id: 'ledger', href: '/ledger', label: '记账', enLabel: 'Ledger', icon: 'ledger', shortcut: '⌘6', core: false },
  { id: 'study', href: '/study', label: '学习角', enLabel: 'Academy', icon: 'study', shortcut: '⌘7', core: false },
  { id: 'browser', href: '/browser', label: '浏览器', enLabel: 'Browser', icon: 'browser', shortcut: '⌘8', core: false },
  { id: 'fitness', href: '/fitness', label: '健身', enLabel: 'Fitness', icon: 'fitness', shortcut: '⌘9', core: false },
] as const;

const CORE_TABS = TABS.filter((item) => item.core);
const STUDIO_TABS = TABS.filter((item) => !item.core);

type TabId = (typeof TABS)[number]['id'];

function currentTab(pathname: string): TabId {
  if (pathname.startsWith('/ledger')) return 'ledger';
  if (pathname.startsWith('/study')) return 'study';
  if (pathname.startsWith('/browser')) return 'browser';
  if (pathname.startsWith('/fitness')) return 'fitness';
  if (pathname.startsWith('/assets')) return 'assets';
  if (pathname.startsWith('/trend')) return 'trend';
  if (pathname.startsWith('/timeline')) return 'timeline';
  if (pathname.startsWith('/me')) return 'me';
  return 'today';
}

type DesktopBridge = {
  openRecord: (kind?: RecordSheetKind) => void;
  closeRecord: () => void;
  navigate: (tabId: TabId) => void;
  openCommandPalette: () => void;
  openScopeModal: () => void;
};

type CharioteerPluginRuntimeBridge = {
  manifest: CharioteerPluginManifest;
  mode: RuntimeHostMode;
  activate: (hostContext?: unknown) => { status: 'activated'; pluginId: string };
  executeCommand: (commandId: string) => boolean;
};

function ShellSidebarContent({
  current,
  onSelectTab,
  onOpenPalette,
}: {
  current: TabId;
  onSelectTab: (tab: (typeof TABS)[number]) => void;
  onOpenPalette: () => void;
}) {
  const { color, scheme, toggleTheme } = useTheme();
  const { locale, toggleLocale, t } = useI18n();
  const isStudioRoute = STUDIO_TABS.some((item) => item.id === current);
  const [manualExpanded, setManualExpanded] = useState(false);
  const studioExpanded = isStudioRoute || manualExpanded;

  return (
    <SidebarFrame
      title={brand.webName}
      panel={
        <Stack gap="xs">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={studioExpanded ? t('收起工作室', 'Collapse Studio') : t('展开工作室', 'Expand Studio')}
            accessibilityState={{ expanded: studioExpanded }}
            onPress={() => setManualExpanded((prev) => (isStudioRoute ? false : !prev))}
            style={({ pressed }) => ({
              minHeight: theme.layout.controlMini,
              paddingHorizontal: theme.space.ms,
              paddingVertical: theme.space.xs,
              borderRadius: theme.radius.sm,
              borderWidth: theme.border.width,
              borderColor: isStudioRoute || studioExpanded ? color.accent : color.lineSoft,
              backgroundColor: pressed ? color.pressed : color.surface,
              justifyContent: 'center',
            })}
          >
            <Row justify="between" align="center" gap="xs">
              <Text variant="caption" style={{ fontWeight: theme.fontWeight.semibold }}>
                {t('✦ 工作室', '✦ Studio')}
              </Text>
              <Text variant="caption" tone="muted">
                {studioExpanded ? '▲' : '▼'}
              </Text>
            </Row>
          </Pressable>
          {studioExpanded ? (
            <Stack gap="xs">
              {STUDIO_TABS.map((tab) => (
                <NavItem
                  key={tab.id}
                  label={locale === 'en' ? tab.enLabel : tab.label}
                  selected={current === tab.id}
                  onPress={() => onSelectTab(tab)}
                />
              ))}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('打开指令台', 'Open Command Palette')}
                onPress={onOpenPalette}
                style={({ pressed }) => ({
                  minHeight: theme.layout.controlMini,
                  paddingHorizontal: theme.space.md,
                  borderRadius: theme.radius.sm,
                  backgroundColor: pressed ? color.pressed : 'transparent',
                  justifyContent: 'center',
                })}
              >
                <Text variant="caption" tone="muted">
                  {t('⌘P 指令台', '⌘P Palette')}
                </Text>
              </Pressable>
            </Stack>
          ) : null}
        </Stack>
      }
      footer={
        <Row justify="between" align="center" gap="xs" wrap>
          <Text variant="muted">{`${brand.webName} v1`}</Text>
          <Row gap="xs" align="center">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('切换主题', 'Toggle theme')}
              onPress={toggleTheme}
              style={{ paddingHorizontal: theme.space.xs, paddingVertical: theme.space.xs }}
            >
              <Text variant="caption" tone="muted">
                {scheme === 'dark' ? t('☀ 暖色', '☀ Warm') : t('✦ 暗金', '✦ Gold')}
              </Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('切换语言', 'Switch language')}
              onPress={toggleLocale}
              style={{ paddingHorizontal: theme.space.xs, paddingVertical: theme.space.xs }}
            >
              <Text variant="caption" tone="muted">
                {locale === 'zh' ? 'EN' : '中'}
              </Text>
            </Pressable>
          </Row>
        </Row>
      }
    >
      {CORE_TABS.map((tab) => (
        <NavItem
          key={tab.id}
          label={locale === 'en' ? tab.enLabel : tab.label}
          selected={current === tab.id}
          onPress={() => onSelectTab(tab)}
        />
      ))}
    </SidebarFrame>
  );
}

function ShellDeletedRecordBanner() {
  const weight = useWeight();
  const training = useTraining();
  const study = useStudy();
  return (
    <DeletedRecordNotice
      visible={weight.deletedNotice || training.deletedNotice || study.deletedNotice}
      onClose={() => {
        weight.dismissDeletedNotice();
        training.dismissDeletedNotice();
        study.dismissDeletedNotice();
      }}
    />
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { session } = useAuth();
  const { toggleTheme } = useTheme();
  const { locale, toggleLocale, t } = useI18n();
  const layout = useLayoutClass();
  const side = layout !== 'compact';
  const routeTab = currentTab(usePathname());
  const [armed, setArmed] = useState<{ id: TabId; route: TabId } | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [studioDrawerOpen, setStudioDrawerOpen] = useState(false);
  const [hostAttached, setHostAttached] = useState(false);
  const [readySessionUserId, setReadySessionUserId] = useState<string | null>(null);
  const current = armed && armed.route === routeTab ? armed.id : routeTab;
  const activeStudioTab = STUDIO_TABS.find((item) => item.id === current) ?? null;
  const cloudUserId = session?.userId && !isLocalOnlySession(session) ? session.userId : null;
  const syncBridgeReady = Boolean(cloudUserId && readySessionUserId === cloudUserId);

  useEffect(() => {
    if (!cloudUserId) return undefined;
    const timer = setTimeout(() => {
      setReadySessionUserId(cloudUserId);
    }, 280);
    return () => clearTimeout(timer);
  }, [cloudUserId]);

  const baseManifest = useMemo(
    () =>
      buildCharioteerPluginManifest({
        today: formatMonthDay(computeLocalDay(new Date(), 'Asia/Singapore', '04:00')),
        assets: '¥ 资产',
        trend: '⌘3',
        timeline: locale === 'en' ? 'Log' : '台账',
      }),
    [locale],
  );

  const runtimeMode: RuntimeHostMode = useMemo(() => {
    if (hostAttached) return 'charioteer-host';
    if (Platform.OS !== 'web' || typeof window === 'undefined') return 'standalone';
    const win = window as unknown as {
      __charioteerHost?: unknown;
      __charioteerPluginRegistry?: unknown;
      location?: { search?: string };
    };
    return detectRuntimeHostMode({
      hasHostGlobal: Boolean(win.__charioteerHost || win.__charioteerPluginRegistry),
      search: win.location?.search ?? '',
    });
  }, [hostAttached]);

  const executeCommandById = useCallback((commandId: string): boolean => {
    if (commandId.endsWith('.quickRecordWeight')) {
      openRecordSheet(undefined, 'weight');
      return true;
    }
    if (commandId.endsWith('.quickRecordTraining')) {
      openRecordSheet(undefined, 'training');
      return true;
    }
    if (commandId.endsWith('.quickRecordStudy')) {
      openRecordSheet(undefined, 'study');
      return true;
    }
    if (commandId.endsWith('.quickRecordJournal')) {
      openRecordSheet(undefined, 'block');
      return true;
    }
    if (commandId.endsWith('.quickRecordLedger')) {
      openRecordSheet(undefined, 'ledger');
      return true;
    }
    if (commandId.endsWith('.navigateToday')) {
      router.replace('/');
      return true;
    }
    if (commandId.endsWith('.navigateLedger')) {
      router.replace('/ledger');
      return true;
    }
    if (commandId.endsWith('.navigateStudy')) {
      router.replace('/study');
      return true;
    }
    if (commandId.endsWith('.navigateBrowser')) {
      router.replace('/browser');
      return true;
    }
    if (commandId.endsWith('.navigateFitness')) {
      router.replace('/fitness');
      return true;
    }
    if (commandId.endsWith('.navigateAssets')) {
      router.replace('/assets');
      return true;
    }
    if (commandId.endsWith('.navigateTrend')) {
      router.replace('/trend');
      return true;
    }
    if (commandId.endsWith('.navigateTimeline')) {
      router.replace('/timeline');
      return true;
    }
    if (commandId.endsWith('.navigateMe')) {
      router.replace('/me');
      return true;
    }
    return false;
  }, []);

  const go = useCallback(
    (tab: (typeof TABS)[number]) => {
      if (tab.id === current) return;
      setArmed({ id: tab.id, route: routeTab });
      router.replace(tab.href);
    },
    [current, routeTab],
  );

  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;
    const hostWindow = window as unknown as {
      __viastelaDesktop?: DesktopBridge;
      __charioteerPlugin?: CharioteerPluginRuntimeBridge;
      __charioteerPluginRegistry?: {
        registerPlugin?: (m: CharioteerPluginManifest, rt: unknown) => void;
      };
    };

    const desktopBridge: DesktopBridge = {
      openRecord: (kind = 'weight') => openRecordSheet(undefined, kind),
      closeRecord: () => closeRecordSheet(),
      navigate: (tabId) => {
        const target = TABS.find((item) => item.id === tabId);
        if (target) router.replace(target.href);
      },
      openCommandPalette: () => setPaletteOpen(true),
      openScopeModal: () => setScopeOpen(true),
    };

    const pluginRuntime: CharioteerPluginRuntimeBridge = {
      manifest: baseManifest,
      mode: runtimeMode,
      activate: () => {
        setHostAttached(true);
        return { status: 'activated', pluginId: baseManifest.id };
      },
      executeCommand: executeCommandById,
    };

    Reflect.set(hostWindow, '__viastelaDesktop', desktopBridge);
    Reflect.set(hostWindow, '__charioteerPlugin', pluginRuntime);

    try {
      hostWindow.__charioteerPluginRegistry?.registerPlugin?.(baseManifest, pluginRuntime);
    } catch {
      // Standalone mode if host registry is not attached.
    }

    const onMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        commandId?: string;
      } | null;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'charioteer:host-handshake') {
        setHostAttached(true);
        event.source?.postMessage?.(
          {
            source: baseManifest.id,
            type: 'charioteer:plugin-ready',
            manifest: baseManifest,
          },
          { targetOrigin: '*' },
        );
      } else if (data.type === 'charioteer:invoke-command' && typeof data.commandId === 'string') {
        executeCommandById(data.commandId);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (scopeOpen) {
          event.preventDefault();
          setScopeOpen(false);
          return;
        }
        if (paletteOpen) {
          event.preventDefault();
          setPaletteOpen(false);
          return;
        }
        if (studioDrawerOpen) {
          event.preventDefault();
          setStudioDrawerOpen(false);
          return;
        }
        if (getRecordSheetSnapshot().open) {
          event.preventDefault();
          closeRecordSheet();
          return;
        }
      }
      if (event.altKey && !event.metaKey && !event.ctrlKey && event.key.toLowerCase() === 'l') {
        event.preventDefault();
        toggleLocale();
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (mod && !event.altKey) {
        const lower = event.key.toLowerCase();
        if (!event.shiftKey && lower === 'k') {
          event.preventDefault();
          if (getRecordSheetSnapshot().open) closeRecordSheet();
          else openRecordSheet();
          return;
        }
        if (lower === 'p') {
          event.preventDefault();
          setPaletteOpen((open) => !open);
          return;
        }
        if (!event.shiftKey && lower === 'b') {
          event.preventDefault();
          setScopeOpen((open) => !open);
          return;
        }
        if (!event.shiftKey && lower === 't') {
          event.preventDefault();
          toggleTheme();
          return;
        }
        if (event.shiftKey && lower === 't') {
          event.preventDefault();
          openRecordSheet(undefined, 'training');
          return;
        }
        if (event.shiftKey && lower === 'l') {
          event.preventDefault();
          openRecordSheet(undefined, 'study');
          return;
        }
        if (event.shiftKey && lower === 'j') {
          event.preventDefault();
          openRecordSheet(undefined, 'block');
          return;
        }
        if (event.shiftKey && lower === 'b') {
          event.preventDefault();
          openRecordSheet(undefined, 'ledger');
          return;
        }
        if (!event.shiftKey) {
          const index = Number.parseInt(event.key, 10) - 1;
          if (index >= 0 && index < TABS.length) {
            const target = TABS[index];
            if (target) {
              event.preventDefault();
              router.replace(target.href);
            }
          }
        }
      }
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('keydown', onKeyDown);
      delete hostWindow.__viastelaDesktop;
      delete hostWindow.__charioteerPlugin;
    };
  }, [baseManifest, executeCommandById, paletteOpen, runtimeMode, scopeOpen, studioDrawerOpen, toggleLocale, toggleTheme]);

  const shouldMountOverlays = studioDrawerOpen || paletteOpen || scopeOpen;

  return (
    <ShellFrame
      sidebar={
        side ? (
          <ShellSidebarContent
            current={current}
            onSelectTab={go}
            onOpenPalette={() => setPaletteOpen(true)}
          />
        ) : null
      }
      bar={
        side ? null : (
          <TabBar>
            {CORE_TABS.map((tab) => (
              <NavItem
                key={tab.id}
                placement="tab"
                label={locale === 'en' ? tab.enLabel : tab.label}
                selected={current === tab.id}
                onPress={() => go(tab)}
              />
            ))}
            <NavItem
              placement="tab"
              allowRepeatPress
              label={
                activeStudioTab
                  ? `✦ ${locale === 'en' ? activeStudioTab.enLabel : activeStudioTab.label}`
                  : t('工作室', 'Studio')
              }
              selected={Boolean(activeStudioTab) || studioDrawerOpen}
              onPress={() => setStudioDrawerOpen((open) => !open)}
            />
          </TabBar>
        )
      }
    >
      {children}
      {shouldMountOverlays ? (
        <Suspense fallback={<View />}>
          <LazyStudioShellOverlays
            studioDrawerOpen={!side && studioDrawerOpen}
            paletteOpen={paletteOpen}
            scopeOpen={scopeOpen}
            runtimeMode={runtimeMode}
            onCloseStudioDrawer={() => setStudioDrawerOpen(false)}
            onOpenPalette={() => setPaletteOpen(true)}
            onClosePalette={() => setPaletteOpen(false)}
            onCloseScope={() => setScopeOpen(false)}
            onNavigateHref={(href) => {
              const target = TABS.find((tab) => tab.href === href);
              if (target) go(target);
            }}
            onExecuteCommandId={(commandId) => {
              executeCommandById(commandId);
            }}
          />
        </Suspense>
      ) : null}
      <RecordSheet />
      <ShellDeletedRecordBanner />
      {syncBridgeReady ? (
        <Suspense fallback={null}>
          <LazyStudioSyncBridge />
        </Suspense>
      ) : null}
    </ShellFrame>
  );
}

export { useShellInset };
