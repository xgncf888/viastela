import { expect, test } from '@jest/globals';

import {
  LOGIN_BACK_EN,
  LOGIN_BACK_ZH,
  LOGIN_EXPIRED_EN,
  LOGIN_EXPIRED_ZH,
  safeReturnPath,
} from './login-return';

test('safeReturnPath accepts only in-app paths', () => {
  expect(safeReturnPath('/timeline?x=1')).toBe('/timeline?x=1');
  expect(safeReturnPath('/')).toBe('/');
  expect(safeReturnPath('/account/delete')).toBe('/account/delete');
  expect(safeReturnPath('/loginx')).toBe('/loginx');
});

test.each([
  ['protocol-relative', '//evil.com'],
  ['absolute https', 'https://evil.com'],
  ['javascript scheme', 'javascript:alert(1)'],
  ['login itself', '/login'],
  ['login with query', '/login?reason=expired'],
  ['login with hash', '/login#x'],
  ['login trailing slash', '/login/'],
  ['login upper case', '/LOGIN'],
  ['login via dot segment', '/./login'],
  ['login via parent segment', '/timeline/../login'],
  ['login percent-encoded', '/%6Cogin'],
  ['backslash host', '/\\evil'],
  ['backslash host 2', '/\\evil.com'],
  ['encoded slash host', '/%2Fevil.com'],
  ['encoded backslash host', '/%5Cevil.com'],
  ['tab inside (browsers strip it)', '/\t/evil.com'],
  ['newline inside', '/\n/evil.com'],
  ['space', '/ /evil.com'],
  ['no leading slash', 'timeline'],
  ['relative', '../timeline'],
  ['bad percent encoding', '/%E0%A4%A'],
  ['empty', ''],
  ['undefined', undefined],
  ['null', null],
  ['array', ['/timeline']],
  ['number', 3],
])('safeReturnPath rejects %s', (_name, value) => {
  expect(safeReturnPath(value)).toBeNull();
});

test('copy is exact in both languages', () => {
  expect(LOGIN_EXPIRED_ZH).toBe('登录已过期，请重新登录。');
  expect(LOGIN_EXPIRED_EN).toBe('Your session expired. Please sign in again.');
  expect(LOGIN_BACK_ZH).toBe('‹ 返回');
  expect(LOGIN_BACK_EN).toBe('‹ Back');
});
