import { LOGIN_RETURN_KEY as KEY } from '@/core/login-back';
import { safeReturnPath } from '@/core/login-return';

/** An unused return path stops counting after this long, so an abandoned one cannot surprise a later sign-in. */
export const RETURN_PATH_TTL_MS = 10 * 60 * 1000;
let memory: string | null = null;

function store(): Storage | null {
  return typeof sessionStorage === 'undefined' ? null : sessionStorage;
}

/**
 * Keeps where to land after sign-in. Memory covers native and same-page sign-in; sessionStorage covers the web OAuth
 * round trip (a full-page redirect away and back). It is never put into the OAuth `redirectTo`.
 */
export function rememberReturnPath(raw: unknown, now = Date.now()): void {
  const path = safeReturnPath(raw);
  memory = path && `${now}${path}`;
  if (memory) store()?.setItem(KEY, memory);
  else store()?.removeItem(KEY);
}

/** Validated again on every read, so a tampered stored value cannot become a redirect. */
export function peekReturnPath(now = Date.now()): string | null {
  const entry = memory ?? store()?.getItem(KEY) ?? '';
  const at = Number.parseInt(entry, 10);
  if (!(now - at < RETURN_PATH_TTL_MS && now >= at)) return null;
  return safeReturnPath(entry.slice(String(at).length));
}

export function clearReturnPath(): void {
  memory = null;
  store()?.removeItem(KEY);
}
