import { useEffect, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { cardSurfaceStyle } from './Card';
import { useInteractionLocked } from './interaction-lock';
import { Stack } from './layout';
import { Text } from './Text';
import { theme as baseTheme } from './theme';
import { useTheme } from './ThemeProvider';
import { holdToasts } from './toast';

export function Dialog({
  visible,
  title,
  body,
  onClose,
  children,
}: {
  visible: boolean;
  title: string;
  body: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  // Signing out: Esc and the backdrop do nothing, there is no way back to the leaving account (interaction-lock.tsx).
  const locked = useInteractionLocked();
  const close = locked ? () => undefined : onClose;
  // New toasts wait until the dialog closes, so nothing pops up over (or competes with) the question.
  useEffect(() => (visible ? holdToasts() : undefined), [visible]);
  // Modal renders at the app root above everything (web: a portal on <body>; native: its own window):
  // page < toast < backdrop < card. No fade, so it is never caught half-transparent over the page.
  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={close}>
      <View style={styles.root}>
        <Pressable
          accessibilityLabel="关闭"
          style={[styles.backdrop, { backgroundColor: theme.color.overlay }]}
          disabled={locked}
          onPress={close}
        />
        <View
          accessibilityLabel={title}
          role="dialog"
          style={[
            styles.card,
            cardSurfaceStyle(theme.color.card, theme.color.line),
            { backgroundColor: theme.color.surface },
          ]}
        >
          <Stack gap="sm">
            <Text variant="heading" accessibilityRole="header">
              {title}
            </Text>
            <Text variant="body">{body}</Text>
          </Stack>
          <Stack gap="sm">{children}</Stack>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: baseTheme.space.lg,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  card: {
    position: 'relative',
    zIndex: 1,
    width: '100%',
    maxWidth: baseTheme.layout.auth,
    borderRadius: baseTheme.radius.card,
    padding: baseTheme.space.lg,
    gap: baseTheme.space.lg,
  },
});
