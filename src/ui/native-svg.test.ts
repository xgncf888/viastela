import { expect, jest, test } from '@jest/globals';

jest.mock('react-native-svg', () => ({
  __esModule: true,
  default: () => null,
  Circle: () => null,
  Line: () => null,
  Path: () => null,
  Polyline: () => null,
}));

// The web twin only exists to keep react-native-svg out of the /login bundle. If a name is added to one file and
// not the other, web would render `undefined` as a component the moment a native branch is shared.
test('native-svg.web exports exactly what native-svg exports', async () => {
  const native = await import('./native-svg');
  const web = await import('./native-svg.web');
  expect(Object.keys(web).sort()).toEqual(Object.keys(native).sort());
  for (const name of Object.keys(web)) expect(typeof (web as Record<string, unknown>)[name]).toBe('function');
});
