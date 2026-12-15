import { splitStudioOutboxItems } from '@/core/studio-outbox';

/**
 * Whether the last sign-out count could not read the Studio queue (so the number would be a guess).
 * Set by studio-sign-out-hook.ts, read by the sign-out dialog. Its own file so the hook is only pulled in by the app shell.
 */
let unknown = false;

/**
 * The one rule for counting a stored Studio outbox list at sign-out, used by both the loaded count
 * (countStudioOutboxOps) and the not-loaded one (the hook's storedPendingCount), so they cannot drift apart.
 * An entry with a string kind is one change. An entry without one is data on the device that cannot be
 * interpreted: the person is told "unsynced changes, number unknown" (unknown = true), and those entries together
 * add one to N, so N is never 0 while the queue is not empty. Valid entries keep their own count.
 *   [valid x2]            -> { count: 2, unknown: false }
 *   [kind-less]           -> { count: 1, unknown: true }
 *   [valid x2, kind-less] -> { count: 3, unknown: true }
 */
export function classifyStudioOutboxItems(items: readonly unknown[]): { count: number; unknown: boolean } {
  // "Unrecognized" is defined once, in splitStudioOutboxItems (src/core/studio-outbox.ts), which the push path uses too.
  const { ops, unrecognized } = splitStudioOutboxItems(items);
  const unreadable = unrecognized.length > 0;
  return { count: ops.length + (unreadable ? 1 : 0), unknown: unreadable };
}

export function isStudioPendingUnknown(): boolean {
  return unknown;
}

export function setStudioPendingUnknown(next: boolean): void {
  unknown = next;
}
