import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';

import { cardSurfaceStyle } from './Card';
import { useInteractionLocked } from './interaction-lock';
import { washPressStyle } from './press';
import { Text } from './Text';
import { theme } from './theme';
import { useTheme } from './ThemeProvider';
import { useReducedMotion } from './use-reduced-motion';

export function Chip({
  label,
  selected,
  segmented = false,
  disabled = false,
  onPress,
}: {
  label: string;
  selected: boolean;
  segmented?: boolean;
  /** Caller-side disable; the sign-out lock applies on top of it (either one locks the chip). */
  disabled?: boolean;
  onPress: () => void;
}) {
  const { color, press } = useTheme();
  const reducedMotion = useReducedMotion() === true;
  const [hovered, setHovered] = useState(false);
  // Signing out: no chip acts on the account that is leaving (same rule as Button and ListRow).
  const interactionLocked = useInteractionLocked();
  const inactive = disabled || interactionLocked;
  // Locked: no hover wash and no press feedback; selected keeps its look, unselected stays muted. No opacity.
  const hot = hovered && !inactive;
  const handlePress = () => {
    if (inactive) return;
    onPress();
  };

  if (segmented) {
    return (
      <Pressable
        accessibilityRole="button"
        aria-selected={selected}
        accessibilityState={{ selected, disabled: inactive }}
        disabled={inactive}
        onPress={handlePress}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={({ pressed: rawPressed }) => {
          const pressed = rawPressed && !inactive;
          return [
            styles.segmentedChip,
            washPressStyle(pressed, reducedMotion, press, color.pressed, Platform.OS === 'web'),
            selected ? cardSurfaceStyle(color.card, color.line) : null,
            {
              backgroundColor: pressed
                ? color.pressed
                : selected
                  ? color.card
                  : hot
                    ? color.fill
                    : 'transparent',
            },
          ];
        }}
      >
        <View
          style={[
            styles.segDot,
            { backgroundColor: selected ? color.accent : 'transparent' },
          ]}
        />
        <Text
          variant="caption"
          tone={selected ? 'ink' : 'muted'}
          style={selected ? styles.segmentedSelectedLabel : styles.segmentedLabel}
        >
          {label}
        </Text>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      aria-selected={selected}
      accessibilityState={{ selected, disabled: inactive }}
      disabled={inactive}
      onPress={handlePress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={({ pressed: rawPressed }) => {
        const pressed = rawPressed && !inactive;
        return [
          styles.chip,
          selected ? cardSurfaceStyle(color.card, color.line) : null,
          {
            backgroundColor: selected ? color.card : hot ? color.fill : color.paperDeep,
            borderColor: selected ? color.accent : color.line,
          },
          washPressStyle(pressed, reducedMotion, press, color.pressed, Platform.OS === 'web'),
        ];
      }}
    >
      <View
        style={[
          styles.segDot,
          { backgroundColor: selected ? color.accent : 'transparent' },
        ]}
      />
      <Text variant="caption" tone={selected ? 'ink' : 'muted'} style={selected ? styles.selectedLabel : styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: 32,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderWidth: theme.border.width,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  segmentedChip: {
    minHeight: 30,
    borderRadius: 7,
    paddingHorizontal: 12,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  segDot: {
    width: 5,
    height: 5,
    borderRadius: theme.radius.pill,
  },
  label: {
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: theme.fontWeight.medium,
  },
  selectedLabel: {
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: theme.fontWeight.semibold,
  },
  segmentedLabel: {
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: theme.fontWeight.medium,
  },
  segmentedSelectedLabel: {
    fontSize: 12.5,
    lineHeight: 16,
    fontWeight: theme.fontWeight.semibold,
  },
});
