import { createElement } from 'react';
import { Platform, View } from 'react-native';

import type { NavIconKind } from './chrome';
import { theme } from './theme';

/** Line icons on a 24-unit box, one stroke weight (§5 tokens `stroke` / `strokeSelected`). */
export const NAV_ICON_PATHS: Record<NavIconKind, readonly string[]> = {
  today: [
    'M5.5 5h13A1.5 1.5 0 0 1 20 6.5v12a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 18.5v-12A1.5 1.5 0 0 1 5.5 5Z',
    'M4 10h16',
    'M8 3v4',
    'M16 3v4',
  ],
  assets: [
    'M4 7.5V17a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7a1 1 0 0 0-1-1H5.5A1.5 1.5 0 0 1 4 7.5Z',
    'M4 7.5A1.5 1.5 0 0 1 5.5 6H18a2 2 0 0 1 2 2v1',
    'M16 14h2',
  ],
  trend: ['M4 18l5-6 4 3 7-9', 'M15 6h5v5'],
  timeline: ['M9 5h11', 'M9 12h11', 'M9 19h11', 'M4.5 5h.01', 'M4.5 12h.01', 'M4.5 19h.01'],
  me: ['M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z', 'M4.5 20a7.5 7.5 0 0 1 15 0'],
  ledger: ['M6 4h11a2 2 0 0 1 2 2v14H8a2 2 0 0 1-2-2V4Z', 'M6 18a2 2 0 0 1 2-2h11'],
  study: ['M2.5 9.5 12 5l9.5 4.5L12 14Z', 'M6.5 11.7V16c0 1.4 2.5 2.5 5.5 2.5s5.5-1.1 5.5-2.5v-4.3'],
  browser: [
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Z',
    'M3 12h18',
    'M12 3c2.5 2.6 3.7 5.6 3.7 9S14.5 18.4 12 21c-2.5-2.6-3.7-5.6-3.7-9S9.5 5.6 12 3Z',
  ],
  fitness: ['M6 8v8', 'M18 8v8', 'M3.5 10v4', 'M20.5 10v4', 'M6 12h12'],
  studio: ['M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z'],
};

export function NavIcon({
  kind,
  color,
  selected = false,
  size = theme.layout.mark,
}: {
  kind: NavIconKind;
  color: string;
  selected?: boolean;
  size?: number;
}) {
  const strokeWidth = selected ? theme.layout.strokeSelected : theme.layout.stroke;
  const paths = NAV_ICON_PATHS[kind];
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: color,
    strokeWidth,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
  } as const;
  if (Platform.OS === 'web') {
    return createElement(
      'svg',
      { ...common, 'aria-hidden': true, 'data-component': 'NavIcon', style: { pointerEvents: 'none', flexShrink: 0 } },
      ...paths.map((d) => createElement('path', { key: d, d })),
    );
  }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { default: Svg, Path } = require('react-native-svg') as typeof import('react-native-svg');
  return (
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ width: size, height: size }}>
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        {paths.map((d) => (
          <Path key={d} d={d} stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
        ))}
      </Svg>
    </View>
  );
}
