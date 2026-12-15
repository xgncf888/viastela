/** Where a person goes after signing in again. Pure rules, no storage. Loaded on demand, not with /login. */

export const LOGIN_EXPIRED_ZH = '登录已过期，请重新登录。';
export const LOGIN_EXPIRED_EN = 'Your session expired. Please sign in again.';
export const LOGIN_BACK_ZH = '‹ 返回';
export const LOGIN_BACK_EN = '‹ Back';

/**
 * An in-app path to land on after sign-in, or null (the caller then goes to Today).
 * Checked after one percent-decoding, so encoded tricks count too. Rejected: not starting with `/`, `//` (also
 * `/%2F`), a backslash, any control or space character, dot segments, and `/login` itself (with or without a
 * query). The same rule guards `?next=`, a `viastela://` deep link and the value read back from storage.
 */
export function safeReturnPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw[0] !== '/' || raw.length > 2048) return null;
  try {
    return /[\\\u0000-\u0020\u007f]|^\/(\/|login(\/|$|[?#]))|(^|\/)\.\.?(\/|$|[?#])/i.test(decodeURIComponent(raw)) ? null : raw;
  } catch {
    return null;
  }
}
