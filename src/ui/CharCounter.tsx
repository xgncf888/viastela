import { StyleSheet } from 'react-native';

import { counterLabel } from '@/core/input-limits';

import { Text } from './Text';
import { theme } from './theme';
import { useTheme } from './ThemeProvider';

/**
 * Quiet "N/max" under the bottom-right corner of an input. Appears at 80% of the limit, stops at the limit,
 * and stays the same faint colour all the way (no red, no toast). Sits outside the input, so TextField is untouched.
 */
export function CharCounter({ value, max }: { value: string; max: number }) {
  const { color } = useTheme();
  const label = counterLabel(value, max);
  if (!label) return null;
  return (
    <Text variant="caption" style={[styles.counter, { color: color.textFaint }]} accessibilityLabel={`已输入 ${label} 字`}>
      {label}
    </Text>
  );
}

const styles = StyleSheet.create({
  counter: {
    alignSelf: 'flex-end',
    textAlign: 'right',
    marginTop: theme.space.xs,
  },
});
