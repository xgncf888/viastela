import { accountWriteSignal, anySignal } from './account-writes';

/**
 * In-flight UI saves (weight / training / study), tracked so that signing out can wait for them and count
 * them. A save the person saw as 「已记」 but that is still on the wire is not synced yet: sign-out waits for
 * it inside the shared budget, and if it is still running at the deadline it counts in N (the dialog).
 * Only 「仍然退出」 (or leaving with nothing pending) aborts them.
 */
type Save = { controller: AbortController; done: Promise<void> };

const saves = new Set<Save>();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of [...listeners]) listener();
}

/**
 * Runs one UI save with its own abort signal (plus the account-write switch). `run` should handle its own
 * failures (a failed save goes into the record outbox, which it awaits); the returned promise never rejects
 * and settles only after that is done, so the count never dips to 0 between "failed" and "queued".
 */
export function trackUiSave(run: (signal: AbortSignal) => Promise<void>): Promise<void> {
  const save: Save = { controller: new AbortController(), done: Promise.resolve() };
  saves.add(save);
  save.done = (async () => {
    try {
      await run(anySignal(save.controller.signal, accountWriteSignal()));
    } catch {
      // The caller reports its own failures.
    } finally {
      saves.delete(save);
      emit();
    }
  })();
  emit();
  return save.done;
}

export function countUiSaves(): number {
  return saves.size;
}

/** Resolves once every save tracked so far (and any started meanwhile) has settled. */
export async function settleUiSaves(): Promise<void> {
  while (saves.size > 0) await Promise.all([...saves].map((save) => save.done));
}

/** 「仍然退出」: cancel every save still on the wire. */
export function abortUiSaves(): void {
  for (const save of saves) save.controller.abort();
}

export function subscribeUiSaves(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
