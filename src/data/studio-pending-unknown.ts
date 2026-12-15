/**
 * Whether the last sign-out count could not read the Studio queue (so the number would be a guess).
 * Set by studio-sign-out-hook.ts, read by the sign-out dialog. Its own file so the hook is only pulled in by the app shell.
 */
let unknown = false;

export function isStudioPendingUnknown(): boolean {
  return unknown;
}

export function setStudioPendingUnknown(next: boolean): void {
  unknown = next;
}
