import { Children, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { Button } from './Button';
import { useLayoutClass } from './chrome';
import { Card, cardSurfaceStyle } from './Card';
import { Row, Stack } from './layout';
import { immediatePressProps, pressTransition } from './press';
import { Text } from './Text';
import { theme as baseTheme } from './theme';
import { useTheme } from './ThemeProvider';
import { useReducedMotion } from './use-reduced-motion';

/** Summary card. A pressable card's accessible name is the summary, for example `深蹲 4 组 · 卧推 3 组`. */
export function StatusCard({
  title,
  summary,
  hint,
  actionLabel,
  actionAccessibilityLabel,
  onPress,
  onAction,
}: {
  title?: string;
  summary: string;
  hint?: string;
  actionLabel?: string;
  actionAccessibilityLabel?: string;
  onPress?: () => void;
  onAction?: () => void;
}) {
  const theme = useTheme();
  const reducedMotion = useReducedMotion() === true;
  const [hovered, setHovered] = useState(false);
  const content = (
    <>
      {title ? <Text variant="label">{title}</Text> : null}
      <Row justify="between" align="center" gap="sm">
        <View style={styles.summaryWrap}>
          <Text variant="heading">{summary}</Text>
        </View>
        {hint ? <Text variant="muted">{hint}</Text> : null}
        {actionLabel && onAction ? (
          <Button
            label={actionLabel}
            accessibilityLabel={actionAccessibilityLabel ?? actionLabel}
            variant="secondary"
            size="mini"
            onPress={onAction}
          />
        ) : null}
      </Row>
    </>
  );
  if (!onPress) {
    return (
      <View style={styles.frame}>
        <Card>{content}</Card>
      </View>
    );
  }
  return (
    <Pressable
      {...immediatePressProps(Platform.OS === 'web')}
      accessibilityRole="button"
      accessibilityLabel={summary}
      onPress={onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed }) => [
        styles.frame,
        styles.pressCard,
        cardSurfaceStyle(
          pressed ? theme.color.pressed : hovered ? theme.color.fill : theme.color.card,
          theme.color.line,
        ),
        pressTransition(pressed, reducedMotion, theme.press, Platform.OS === 'web'),
      ]}
    >
      {content}
    </Pressable>
  );
}

/** Three status cards: a column below desktop, a row from the desktop breakpoint up. */
export function CardRow({ children }: { children: ReactNode }) {
  const layout = useLayoutClass();
  const items = Children.toArray(children);
  if (layout !== 'expanded') return <Stack gap="md">{items}</Stack>;
  return (
    <View style={styles.row}>
      {items.map((child, index) => (
        <View key={index} style={styles.cell}>
          {child}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: {
    flexGrow: 1,
    flexShrink: 1,
  },
  summaryWrap: {
    flex: 1,
    minWidth: 0,
  },
  pressCard: {
    borderRadius: baseTheme.radius.card,
    padding: baseTheme.space.md,
    gap: baseTheme.space.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: baseTheme.space.md,
  },
  cell: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: baseTheme.space.xxl,
  },
});
