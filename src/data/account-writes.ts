/**
 * One switch for the cloud writes that must stop when this device leaves the account: the outbox pushes
 * (Studio and record) and the in-flight UI saves (weight / training / study). Closing it aborts requests in
 * flight and makes any new request start already aborted, so `fetch` never sends it. It reopens once the
 * sign-out has finished.
 *
 * The switch is closed only when we really leave: with nothing pending (N = 0), or after the person chose
 * 「仍然退出」. The normal push phase before that never aborts a UI save; a save still running at the deadline
 * is counted in N instead (see ui-saves.ts), so nothing the person saw as 「已记」 is aborted and lost.
 *
 * Known limit: aborting only cancels the request on this device. A request the server had already received
 * before the abort may still be committed; it then counts as synced, the same as if it had finished.
 * Nothing compensates for it with a cloud delete (the client role cannot delete, and a delete could wipe a
 * newer write from another device).
 */
let controller = new AbortController();

export function accountWriteSignal(): AbortSignal {
  return controller.signal;
}

/** True while the device is leaving: nothing may be enqueued or sent for the account. */
export function accountWritesClosed(): boolean {
  return controller.signal.aborted;
}

export function closeAccountWrites(): void {
  controller.abort();
}

export function reopenAccountWrites(): void {
  if (controller.signal.aborted) controller = new AbortController();
}

/** Aborts when any of `signals` aborts. (`AbortSignal.any` is not available on every runtime we ship.) */
export function anySignal(...signals: (AbortSignal | undefined)[]): AbortSignal {
  const present = signals.filter((signal): signal is AbortSignal => Boolean(signal));
  const merged = new AbortController();
  for (const signal of present) {
    if (signal.aborted) {
      merged.abort();
      return merged.signal;
    }
  }
  const onAbort = () => merged.abort();
  for (const signal of present) signal.addEventListener('abort', onAbort, { once: true });
  return merged.signal;
}

/** Attaches `signal` to a Supabase query builder (`.abortSignal`). Builders without it are returned as-is. */
export function withAbortSignal<T>(builder: T, signal: AbortSignal): T {
  const candidate = builder as T & { abortSignal?: (value: AbortSignal) => T };
  return typeof candidate.abortSignal === 'function' ? candidate.abortSignal(signal) : builder;
}
