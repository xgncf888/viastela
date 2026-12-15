import './test-dom';

import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { act, createElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { Chip } from './Chip';
import { InteractionLockProvider } from './interaction-lock';
import { lightColor } from './theme';

type PressProps = {
  disabled?: boolean;
  accessibilityState?: { selected?: boolean; disabled?: boolean };
  onPress?: () => void;
  onHoverIn?: () => void;
  style?: (state: { pressed: boolean }) => unknown;
  children?: ReactNode;
};

// Every Pressable the Chips render, in order, so the test can press them the way a tap would.
const pressables: PressProps[] = [];

jest.mock('react-native', () => {
  // jest.mock factories cannot use ESM imports.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const web = require('react-native-web') as typeof import('react-native');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const react = require('react') as typeof import('react');
  function Pressable(props: PressProps) {
    pressables.push(props);
    return react.createElement(web.View, null, props.children);
  }
  return { ...web, Pressable };
});

const roots: Root[] = [];

function mount(node: ReactNode) {
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => {
    root.render(node);
  });
  roots.push(root);
}

function chips(locked: boolean, onPress: () => void, disabled = false): ReactNode {
  return createElement(
    InteractionLockProvider,
    { value: locked },
    createElement(Chip, { label: '暖纸', selected: true, segmented: true, onPress, disabled }),
    createElement(Chip, { label: '暗金', selected: false, segmented: true, onPress, disabled }),
    createElement(Chip, { label: '训练', selected: false, onPress, disabled }),
  );
}

function flatBackgrounds(style: unknown): unknown[] {
  if (Array.isArray(style)) return style.flatMap(flatBackgrounds);
  if (style && typeof style === 'object' && 'backgroundColor' in style) return [(style as { backgroundColor: unknown }).backgroundColor];
  return [];
}

beforeEach(() => {
  pressables.length = 0;
});

afterEach(() => {
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
});

test('signing out locks every Chip (segmented and plain): disabled, a11y disabled, and onPress itself refuses', () => {
  const onPress = jest.fn();
  mount(chips(true, onPress));
  expect(pressables).toHaveLength(3);
  for (const chip of pressables) {
    expect(chip.disabled).toBe(true);
    expect(chip.accessibilityState?.disabled).toBe(true);
    // Even if a platform delivered the press anyway, the handler returns before acting.
    act(() => chip.onPress?.());
  }
  expect(onPress).not.toHaveBeenCalled();
});

test('locked: no press feedback colour; the selected chip keeps its card look', () => {
  mount(chips(true, () => undefined));
  const [selected, unselected, plain] = pressables;
  expect(flatBackgrounds(selected.style?.({ pressed: true }))).not.toContain(lightColor.pressed);
  expect(flatBackgrounds(selected.style?.({ pressed: true }))).toContain(lightColor.card);
  expect(flatBackgrounds(unselected.style?.({ pressed: true }))).not.toContain(lightColor.pressed);
  expect(flatBackgrounds(plain.style?.({ pressed: true }))).not.toContain(lightColor.pressed);
});

test('a caller-side disabled locks the Chip too, and never unlocks a signing-out Chip', () => {
  const onPress = jest.fn();
  for (const [locked, disabled] of [[false, true], [true, false], [true, true]] as const) {
    pressables.length = 0;
    mount(chips(locked, onPress, disabled));
    for (const chip of pressables) {
      expect(chip.disabled).toBe(true);
      expect(chip.accessibilityState?.disabled).toBe(true);
      act(() => chip.onPress?.());
    }
  }
  expect(onPress).not.toHaveBeenCalled();
});

test('not signing out: every Chip is enabled, a11y not disabled, and a tap reaches onPress', () => {
  const onPress = jest.fn();
  mount(chips(false, onPress));
  expect(pressables).toHaveLength(3);
  for (const chip of pressables) {
    expect(chip.disabled).toBe(false);
    expect(chip.accessibilityState?.disabled).toBe(false);
    act(() => chip.onPress?.());
  }
  expect(onPress).toHaveBeenCalledTimes(3);
});
