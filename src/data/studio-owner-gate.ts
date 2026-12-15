/**
 * Whose local Studio data this device has confirmed for the current session (the owner guard's gate).
 *
 * The stored Studio mirrors may be another account's, or nobody's. Until studio-sync.ts has checked the stored owner
 * against the session (resetting or quarantining what is not this session's), no Studio screen or panel may render
 * local Studio data: lazy-studio.tsx waits on this gate. The key a session needs confirmed:
 * - a signed-in account: its user id;
 * - the local-mode session: STUDIO_LOCAL_OWNER (whatever is not owner = local is quarantined first, not shown);
 * - nobody signed in, or no cloud configured outside local mode: nothing to wait for.
 * When the check fails (the quarantine copy could not be made), the gate stays closed and records the failure, so
 * Studio shows its error state with 「重试」 instead of waiting forever.
 *
 * First-screen module: imports only the env flag, auth.ts and the key list, never Studio code.
 */
import { isSupabaseConfigured } from '@/config/env';

import { isLocalOnlySession, type AuthSession } from './auth';
import { STUDIO_LOCAL_OWNER } from './studio-storage-keys';

let confirmedKey: string | null = null;
let failedKey: string | null = null;
let heldKey: string | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

export function getConfirmedStudioOwner(): string | null {
  return confirmedKey;
}

export function getFailedStudioOwnerCheck(): string | null {
  return failedKey;
}

export function getHeldStudioOwnerCheck(): string | null {
  return heldKey;
}

/**
 * Local mode on a device whose Studio data is an account's (studio-sync.ts `held`): the gate stays closed for
 * `key` and Studio says so instead of loading. null when that ends (the account signs in, or sign-out).
 */
export function setStudioOwnerHeld(key: string | null): void {
  if (heldKey === key) return;
  heldKey = key;
  emit();
}

/** studio-sync.ts sets this after the owner check; sign-out sets null. Confirming clears an earlier failure. */
export function setConfirmedStudioOwner(key: string | null): void {
  if (confirmedKey === key && (key === null || (failedKey === null && heldKey === null))) return;
  confirmedKey = key;
  if (key !== null) {
    failedKey = null;
    heldKey = null;
  }
  emit();
}

/** The owner check for `key` could not finish safely (studio-sync.ts). */
export function setStudioOwnerCheckFailed(key: string | null): void {
  if (failedKey === key) return;
  failedKey = key;
  emit();
}

/** 「重试」: forget the failure, so Studio waits again and runs the check again (lazy-studio.tsx StudioOwnerCheck). */
export function retryStudioOwnerCheck(): void {
  setStudioOwnerCheckFailed(null);
}

export function subscribeStudioOwnerGate(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The owner this session needs confirmed, or null when Studio need not wait. */
export function studioOwnerGateKey(session: AuthSession | null): string | null {
  if (!session) return null;
  if (isLocalOnlySession(session)) return STUDIO_LOCAL_OWNER;
  if (!isSupabaseConfigured()) return null;
  return session.userId;
}

/** Whether Studio may render this device's local Studio data for `session`. */
export function isStudioOwnerGateOpen(session: AuthSession | null, confirmed: string | null = confirmedKey): boolean {
  const key = studioOwnerGateKey(session);
  return key === null || confirmed === key;
}

/** Whether Studio is held closed for `session` (local mode over an account's data). */
export function isStudioOwnerHeld(session: AuthSession | null, held: string | null = heldKey): boolean {
  const key = studioOwnerGateKey(session);
  return key !== null && held === key;
}

/** Whether the owner check for `session` failed (and Studio should show its error state). */
export function isStudioOwnerCheckFailed(session: AuthSession | null, failed: string | null = failedKey): boolean {
  const key = studioOwnerGateKey(session);
  return key !== null && failed === key;
}
