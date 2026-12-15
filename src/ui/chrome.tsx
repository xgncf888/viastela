import { useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BrandMark } from './BrandMark';
import { useInteractionLocked } from './interaction-lock';
import { layoutClassForWidth, type LayoutClass } from './layout-class';
import { createNavPress } from './nav-press';
import { NavIcon } from './NavIcon';
import { immediatePressProps, washPressStyle } from './press';
import { Text } from './Text';
import { theme } from './theme';
import { useTheme } from './ThemeProvider';
import { useReducedMotion } from './use-reduced-motion';

export type NavIconKind =
  | 'today'
  | 'ledger'
  | 'study'
  | 'browser'
  | 'fitness'
  | 'assets'
  | 'trend'
  | 'timeline'
  | 'me'
  | 'studio';
export type NavBadgeTone = 'live' | 'alert' | 'neutral' | 'shortcut';

/** Width only. Phones, split iPad, and a dragged browser window all follow the same cuts. */
export function useLayoutClass(): LayoutClass {
  const { width } = useWindowDimensions();
  return layoutClassForWidth(width);
}

export function useShellInset(): number {
  const layout = useLayoutClass();
  const insets = useSafeAreaInsets();
  if (layout !== 'compact') return theme.space.xl;
  return theme.layout.tabBar + theme.space.md + insets.bottom;
}

export function ShellFrame({
  sidebar,
  bar,
  children,
}: {
  sidebar?: ReactNode;
  bar?: ReactNode;
  children: ReactNode;
}) {
  const { color } = useTheme();
  const layout = useLayoutClass();
  return (
    <View style={[styles.root, { backgroundColor: color.paper }]}>
      {sidebar}
      <View style={styles.main}>
        <View style={layout === 'compact' ? styles.compactMain : styles.wideMain}>{children}</View>
      </View>
      {bar}
    </View>
  );
}

export function SidebarFrame({
  title,
  trailing,
  panel,
  footer,
  children,
}: {
  title: string;
  trailing?: ReactNode;
  panel?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const { color } = useTheme();
  const layout = useLayoutClass();
  const width = layout === 'medium' ? theme.layout.sidebarCompact : theme.layout.sidebar;

  return (
    <View
      style={[
        styles.sidebar,
        { width, backgroundColor: color.paper, borderRightColor: color.line },
      ]}
    >
      <View style={[styles.brandRow, { borderBottomColor: color.line }]}>
        <View style={styles.brandLeft}>
          <BrandMark />
          <Text variant="title" numberOfLines={1}>
            {title}
          </Text>
        </View>
        {trailing}
      </View>
      <View style={styles.sideNav}>{children}</View>
      {panel}
      {footer ? <View style={[styles.footer, { borderTopColor: color.line }]}>{footer}</View> : null}
    </View>
  );
}

export function NavGroupLabel({ label }: { label: string }) {
  return (
    <View style={styles.groupHeader}>
      <Text variant="caption" tone="muted" style={styles.groupHeaderText}>
        {label}
      </Text>
    </View>
  );
}

export function TabBar({ children }: { children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { color } = useTheme();
  return (
    <View
      style={[
        styles.bar,
        {
          paddingBottom:
            Platform.OS === 'web'
              ? (`env(safe-area-inset-bottom)` as unknown as number)
              : insets.bottom,
          backgroundColor: color.bar,
          borderTopColor: color.line,
        },
      ]}
    >
      <View style={styles.tabs}>{children}</View>
    </View>
  );
}

export function NavItem({
  label,
  icon,
  selected,
  onPress,
  placement = 'side',
  allowRepeatPress = false,
}: {
  label: string;
  icon?: NavIconKind;
  badge?: string;
  badgeTone?: NavBadgeTone;
  selected: boolean;
  onPress: () => void;
  placement?: 'side' | 'tab';
  allowRepeatPress?: boolean;
}) {
  const { color, press } = useTheme();
  const reducedMotion = useReducedMotion() === true;
  const side = placement === 'side';
  const presses = useRef(createNavPress());
  const [hovered, setHovered] = useState(false);
  const locked = useInteractionLocked();

  return (
    <Pressable
      {...immediatePressProps(Platform.OS === 'web')}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled: locked }}
      disabled={locked}
      aria-selected={Platform.OS === 'web' ? selected : undefined}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onPressIn={() => {
        if (locked) return;
        if (!selected || allowRepeatPress) presses.current.pressIn(onPress);
      }}
      onPress={() => {
        if (locked) return;
        if (!selected || allowRepeatPress) presses.current.press(onPress);
      }}
      onPressOut={() => {
        presses.current.cancel();
      }}
      style={({ pressed }) => [
        styles.nav,
        side ? styles.navSide : styles.navTab,
        side && selected ? { backgroundColor: color.fill } : null,
        !pressed && !selected && hovered && side ? { backgroundColor: color.fill } : null,
        washPressStyle(pressed, reducedMotion, press, color.pressed, Platform.OS === 'web'),
      ]}
    >
      <View
        style={[
          side ? styles.sideIndicator : styles.tabIndicator,
          { backgroundColor: selected ? color.ink : 'transparent' },
        ]}
      />
      {!side && icon ? <NavIcon kind={icon} color={selected ? color.ink : color.muted} selected={selected} /> : null}
      <Text
        variant="tab"
        tone={selected ? 'ink' : 'muted'}
        style={selected ? styles.navSelected : undefined}
        numberOfLines={1}
      >
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row' },
  main: { flex: 1 },
  compactMain: { flex: 1, width: '100%' },
  wideMain: {
    flex: 1,
    width: '100%',
    maxWidth: theme.layout.contentWide,
    alignSelf: 'center',
  },
  sidebar: {
    padding: theme.space.lg,
    gap: theme.space.md,
    borderRightWidth: theme.border.width,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space.sm,
    paddingBottom: theme.space.md,
    borderBottomWidth: theme.border.width,
  },
  brandLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.space.sm,
    flex: 1,
    minWidth: 0,
  },
  groupHeader: {
    paddingTop: theme.space.xs,
    paddingBottom: 2,
    paddingHorizontal: theme.space.sm,
  },
  groupHeaderText: {
    fontSize: 11,
    lineHeight: 14,
    fontWeight: theme.fontWeight.semibold,
  },
  sideNav: { gap: theme.space.xs, flex: 1 },
  footer: {
    paddingTop: theme.space.md,
    borderTopWidth: theme.border.width,
  },
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    borderTopWidth: theme.border.width,
  },
  tabs: { flexDirection: 'row', height: theme.layout.tabBar },
  nav: {
    minHeight: theme.layout.control,
    paddingHorizontal: theme.space.md,
    alignItems: 'center',
    justifyContent: 'center',
  },
  navSide: {
    flexDirection: 'row',
    alignSelf: 'stretch',
    justifyContent: 'flex-start',
    gap: theme.space.sm,
    borderRadius: theme.radius.sm,
  },
  navTab: {
    flex: 1,
    flexDirection: 'column',
    minHeight: theme.layout.tabBar,
    paddingHorizontal: theme.space.xs,
    gap: 2,
  },
  sideIndicator: {
    width: theme.border.indicator,
    height: theme.lineHeight.tab,
  },
  tabIndicator: {
    width: 28,
    height: theme.border.indicator,
    marginBottom: theme.space.xs,
  },
  navSelected: { fontWeight: theme.fontWeight.semibold },
});
