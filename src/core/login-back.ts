/** The two checks the /login screen itself makes. Kept tiny: they are part of its first load. */

/** sessionStorage key of the remembered return path (web). Shared so the signed-in layout can skip the lazy code when unset. */
export const LOGIN_RETURN_KEY = 'login-return';

/** `reason=expired` exactly. Any other value, or none, shows no notice. */
export function isExpiredReason(reason: unknown): boolean {
  return reason === 'expired';
}

/** 「返回」 shows only when there is a screen to go back to, and never for an expired session. */
export function shouldShowLoginBack(input: { expired: boolean; canGoBack: boolean }): boolean {
  return input.canGoBack && !input.expired;
}
