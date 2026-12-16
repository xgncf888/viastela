import { StyleSheet, View } from 'react-native';

import { counterLabel } from '@/core/input-limits';

import { Text } from './Text';
import { theme } from './theme';
import { useTheme } from './ThemeProvider';

/**
 * Quiet "N/max" under the bottom-right corner of an input row. The row keeps its height from the first frame, so the text
 * appearing at 80% moves nothing below it. Faint colour all the way to the limit (no red, no toast); digits are tabular so
 * the number does not wobble. Sits outside the input, so TextField is untouched.
 */
export function CharCounter({ value, max }: { value: string; max: number }) {
  const { color } = useTheme();
  const label = counterLabel(value, max);
  return (
    <View style={styles.row}>
      {label ? (
        <Text variant="caption" style={[styles.counter, { color: color.textFaint }]} accessibilityLabel={`已输入 ${label} 字`}>
          {label}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: 'flex-end',
    height: theme.lineHeight.caption,
    marginTop: theme.space.xs,
  },
  counter: {
    textAlign: 'right',
    fontVariant: ['tabular-nums'],
  },
});
