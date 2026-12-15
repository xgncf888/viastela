import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { tr } from '@/core/i18n';

import { useInteractionLocked } from './interaction-lock';
import { Card } from './Card';
import { Text } from './Text';
import { theme } from './theme';
import { useTheme } from './ThemeProvider';

export type TagChipTone = 'owner' | 'exec' | 'rev' | 'neutral' | 'pod';

/** Semantic status badge (`owner` terracotta, `exec` forest green, `rev` amber, `pod` bordered). */
export function TagChip({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: TagChipTone;
}) {
  const { color } = useTheme();
  const palette =
    tone === 'owner'
      ? { bg: color.accentSoft, fg: color.accent, border: 'transparent', weight: theme.fontWeight.semibold }
      : tone === 'exec'
        ? { bg: color.greenSoft, fg: color.green, border: 'transparent', weight: theme.fontWeight.semibold }
        : tone === 'rev'
          ? { bg: color.warningSoft, fg: color.warning, border: 'transparent', weight: theme.fontWeight.semibold }
          : tone === 'pod'
            ? { bg: color.surface, fg: color.muted, border: color.line, weight: theme.fontWeight.medium }
            : { bg: color.pill, fg: color.muted, border: 'transparent', weight: theme.fontWeight.medium };

  return (
    <View
      style={[
        styles.tagChip,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          borderWidth: tone === 'pod' ? theme.border.width : 0,
        },
      ]}
    >
      <Text
        variant="caption"
        style={[
          styles.tagChipText,
          { color: palette.fg, fontWeight: palette.weight },
        ]}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

/** Tactile capsule button (`default`, `primary`, `accent`, `green`, plus optional `active` and `shortcut` badge). */
export function CockpitPillButton({
  label,
  shortcut,
  active = false,
  variant = 'default',
  accessibilityLabel,
  onPress,
}: {
  label: string;
  shortcut?: string;
  active?: boolean;
  variant?: 'default' | 'primary' | 'accent' | 'green';
  accessibilityLabel?: string;
  onPress: () => void;
}) {
  const { color, scheme } = useTheme();
  const isDark = scheme === 'dark';
  const [hovered, setHovered] = useState(false);
  const resolvedVariant = active && variant === 'default' ? 'accent' : variant;
  const palette =
    resolvedVariant === 'primary'
      ? { bg: color.ink, fg: color.paper, border: color.ink }
      : resolvedVariant === 'accent'
        ? isDark
          ? {
              bg: hovered ? 'rgba(245, 185, 66, 0.25)' : 'rgba(245, 185, 66, 0.14)',
              fg: '#FDE68A',
              border: hovered ? '#FDE68A' : 'rgba(245, 185, 66, 0.55)',
            }
          : { bg: hovered ? color.accentHover : color.accent, fg: color.onToast, border: color.accent }
        : resolvedVariant === 'green'
          ? { bg: color.greenSoft, fg: color.green, border: color.green }
          : {
              bg: hovered ? color.fill : color.surface,
              fg: color.ink,
              border: hovered ? color.accent : color.line,
            };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.pillBtn,
        {
          borderRadius: 999,
          backgroundColor: pressed && resolvedVariant === 'default' ? color.pressed : palette.bg,
          borderColor: palette.border,
          opacity: pressed && resolvedVariant !== 'default' ? 0.88 : 1,
        },
      ]}
    >
      <Text
        variant="caption"
        style={[
          styles.pillBtnText,
          {
            color: palette.fg,
            fontWeight: resolvedVariant === 'default' ? theme.fontWeight.medium : theme.fontWeight.semibold,
          },
        ]}
      >
        {label}
      </Text>
      {shortcut ? (
        <View
          style={{
            paddingHorizontal: 5,
            paddingVertical: 1,
            borderRadius: 4,
            backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(38, 36, 31, 0.08)',
          }}
        >
          <Text
            variant="caption"
            style={{
              fontSize: 9.5,
              lineHeight: 12,
              fontFamily: theme.fontFamily.mono,
              color: palette.fg,
            }}
          >
            {shortcut}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/**
 * Compact 1-line progressive-disclosure bar for expanding secondary Studio / Sanctuary modules
 * without crowding the default first screen.
 */
export function StudioSectionToggle({
  title,
  badge,
  expanded,
  onToggle,
}: {
  title: string;
  badge?: string;
  expanded: boolean;
  onToggle: () => void;
}) {
  const { color } = useTheme();
  const locked = useInteractionLocked();
  return (
    <Pressable
      disabled={locked}
      accessibilityRole="button"
      accessibilityLabel={expanded ? tr(`收起 ${title}`, `Collapse ${title}`) : tr(`展开 ${title}`, `Expand ${title}`)}
      accessibilityState={{ expanded, disabled: locked }}
      onPress={onToggle}
      style={({ pressed }) => [
        styles.sectionToggle,
        {
          backgroundColor: pressed ? color.pressed : color.surface,
          borderColor: expanded ? color.accent : color.lineSoft,
        },
      ]}
    >
      <View style={styles.toggleRow}>
        <View style={styles.toggleLeft}>
          <Text variant="caption" style={{ fontWeight: theme.fontWeight.semibold }}>
            {`✦ ${title}`}
          </Text>
          {badge ? <TagChip label={badge} tone={expanded ? 'owner' : 'neutral'} /> : null}
        </View>
        <Text variant="caption" tone={expanded ? 'accent' : 'muted'}>
          {expanded ? tr('收起工作室 ▲', 'Hide ▲') : tr('展开工作室 ▼', 'Show ▼')}
        </Text>
      </View>
    </Pressable>
  );
}

/** A Studio wait (chunk download or owner check) shows its loading card only if it lasts longer than this. */
export const STUDIO_LOADING_DELAY_MS = 300;

/** The Studio loading card. Nothing for the first STUDIO_LOADING_DELAY_MS, so a quick load never flashes it. */
export function StudioLoadingFallback() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), STUDIO_LOADING_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  if (!shown) return null;
  return (
    <Card>
      <Text variant="muted">{tr('正在加载工作室模块…', 'Loading Studio…')}</Text>
    </Card>
  );
}

/**
 * A blank stand-in with a CockpitPillButton's box for `sample` (invisible, hidden from assistive tech), so a header
 * that waits for Studio keeps its loaded height and title wrap. No skeleton, nothing drawn.
 */
export function CockpitPillPlaceholder({ sample }: { sample: string }) {
  return (
    <View
      style={[styles.pillBtn, styles.pillPlaceholder]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
    >
      <Text variant="caption" style={[styles.pillBtnText, { fontWeight: theme.fontWeight.medium }]}>
        {sample}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tagChip: {
    height: 20,
    paddingHorizontal: 7,
    borderRadius: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagChipText: {
    fontFamily: theme.fontFamily.mono,
    fontSize: 10.5,
    lineHeight: 14,
  },
  pillBtn: {
    height: 28,
    paddingHorizontal: 11,
    borderRadius: theme.radius.sm,
    borderWidth: theme.border.width,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  pillBtnText: {
    fontSize: 12,
    lineHeight: 16,
  },
  pillPlaceholder: {
    borderColor: 'transparent',
    opacity: 0,
  },
  sectionToggle: {
    minHeight: 40,
    paddingHorizontal: theme.space.ms,
    paddingVertical: theme.space.xs,
    borderRadius: theme.radius.sm,
    borderWidth: theme.border.width,
    justifyContent: 'center',
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: theme.space.sm,
  },
  toggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: theme.space.xs,
  },
});
