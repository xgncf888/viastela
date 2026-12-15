import { expect, test } from '@jest/globals';

import { isExpiredReason, shouldShowLoginBack } from './login-back';

test('only reason=expired shows the notice', () => {
  expect(isExpiredReason('expired')).toBe(true);
  for (const other of [undefined, '', 'Expired', 'expired ', 'other', ['expired'], null]) expect(isExpiredReason(other)).toBe(false);
});

test('back shows only with somewhere to go, never for an expired session', () => {
  expect(shouldShowLoginBack({ expired: false, canGoBack: true })).toBe(true);
  expect(shouldShowLoginBack({ expired: false, canGoBack: false })).toBe(false);
  expect(shouldShowLoginBack({ expired: true, canGoBack: true })).toBe(false);
  expect(shouldShowLoginBack({ expired: true, canGoBack: false })).toBe(false);
});
