import { useCallback, useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  StyleSheet,
  TextInput,
  type LayoutChangeEvent,
  type StyleProp,
  type TextInputContentSizeChangeEvent,
  type TextInputProps,
  type TextStyle,
} from 'react-native';

import { theme } from './theme';
import { useTheme } from './ThemeProvider';

type Props = Omit<TextInputProps, 'multiline' | 'numberOfLines' | 'style' | 'onContentSizeChange'> & {
  /** Rows shown when empty. */
  minLines: number;
  /** Rows before the box stops growing and scrolls inside. */
  maxLines: number;
  /** Text size and line height, from theme.font / theme.lineHeight. Row height is fixed by lineHeight. */
  fontSize: number;
  lineHeight: number;
  style?: StyleProp<TextStyle>;
};

/**
 * A multi-line text box that grows with its content between minLines and maxLines, then scrolls inside.
 * TextField is single-line (fixed 38 high), so this sits beside it with the same look: border, surface and
 * focus colours come from the theme. Callers may override colours through `style`; height is always computed here.
 */
export function GrowingTextInput({ minLines, maxLines, fontSize, lineHeight, style, value, onFocus, onBlur, onLayout, ...rest }: Props) {
  const { color } = useTheme();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(false);
  const [width, setWidth] = useState(0);
  const chrome = 2 * (theme.space.sm + theme.border.width);
  const minHeight = minLines * lineHeight + chrome;
  const maxHeight = maxLines * lineHeight + chrome;
  const clamp = useCallback((h: number) => Math.min(maxHeight, Math.max(minHeight, Math.ceil(h))), [maxHeight, minHeight]);
  const [height, setHeight] = useState(minHeight);

  // Web: a textarea's scrollHeight never drops below its current height, so measure it once as 'auto'.
  useLayoutEffect(() => {
    if (Platform.OS !== 'web') return;
    const node = inputRef.current as unknown as HTMLElement | null;
    if (!node?.style) return;
    const previous = node.style.height;
    node.style.height = 'auto';
    const measured = node.scrollHeight + 2 * theme.border.width;
    node.style.height = previous;
    setHeight(clamp(measured));
  }, [value, width, clamp]);

  // Native: content size excludes padding and border.
  const onContentSizeChange = (event: TextInputContentSizeChangeEvent) => {
    if (Platform.OS === 'web') return;
    setHeight(clamp(event.nativeEvent.contentSize.height + chrome));
  };

  return (
    <TextInput
      ref={inputRef}
      {...rest}
      value={value}
      multiline
      numberOfLines={minLines}
      onContentSizeChange={onContentSizeChange}
      onLayout={(event: LayoutChangeEvent) => {
        setWidth(Math.round(event.nativeEvent.layout.width));
        onLayout?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      placeholderTextColor={rest.placeholderTextColor ?? color.textFaint}
      selectionColor={color.accent}
      scrollEnabled={height >= maxHeight}
      style={[
        styles.input,
        // Web: the browser's default focus ring is replaced by the accent border below. Callers may still override via `style`.
        Platform.OS === 'web' ? webNoOutline : null,
        {
          borderColor: focused ? color.accent : color.line,
          backgroundColor: focused ? color.card : color.surface,
          color: color.ink,
        },
        style,
        { fontSize, lineHeight, height },
      ]}
    />
  );
}

// react-native-web accepts outlineStyle; RN's TextStyle type does not list it.
const webNoOutline = { outlineStyle: 'none' } as unknown as TextStyle;

const styles = StyleSheet.create({
  input: {
    borderRadius: theme.radius.sm,
    borderWidth: theme.border.width,
    paddingHorizontal: theme.space.ms,
    paddingVertical: theme.space.sm,
    textAlignVertical: 'top',
  },
});
