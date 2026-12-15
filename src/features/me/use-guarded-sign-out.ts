import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';

import { countPendingForSignOut, signOut, subscribeSignOutPending } from '@/data/auth';
import { ensureRecordSignOutRegistered } from '@/data/record-sign-out';
import { isStudioPendingUnknown } from '@/data/studio-pending-unknown';
import { showToast } from '@/ui/toast';

export const SIGN_OUT_KEEP_LABEL = '先不退出';
const UNSYNCED_BODY = '这些改动只存在这台设备上，现在退出会丢失。连上网络后再点一次「退出登录」，会先同步再退出。';

/**
 * `pending` is null when Studio's queue could not be read (its chunk is not loaded), so no honest number
 * exists. The wording is Hazel's; the body, the keep button and the dialog behaviour are the same.
 */
export function unsyncedSignOutCopy(pending: number | null) {
  if (pending === null) {
    return {
      title: '还有没同步的改动',
      body: UNSYNCED_BODY,
      keep: SIGN_OUT_KEEP_LABEL,
      discard: '仍然退出，丢弃未同步的改动',
    };
  }
  return {
    title: `还有 ${pending} 条没同步`,
    body: UNSYNCED_BODY,
    keep: SIGN_OUT_KEEP_LABEL,
    discard: `仍然退出，丢弃 ${pending} 条`,
  };
}

/** `syncing`: pre-sign-out push (≤ 8 s). `blocked`: dialog open. `leaving`: signing out. */
export type GuardedSignOutPhase = 'idle' | 'syncing' | 'blocked' | 'leaving';

/**
 * 「退出登录」 that never silently drops unsynced data: push first, and when something is still
 * pending, hold the person on the page with a live count until they keep it or confirm dropping it.
 */
export function useGuardedSignOut() {
  const [phase, setPhase] = useState<GuardedSignOutPhase>('idle');
  const [pending, setPending] = useState<number | null>(0);
  const busy = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const run = useCallback(async (discardPending: boolean) => {
    if (busy.current) return;
    busy.current = true;
    // Registered on first use: the record outbox joins the push and the pending count.
    ensureRecordSignOutRegistered();
    setPhase(discardPending ? 'leaving' : 'syncing');
    try {
      const result = await signOut({ discardPending });
      if (!mounted.current) return;
      if (result.status === 'blocked') {
        setPending(isStudioPendingUnknown() ? null : result.pending);
        setPhase('blocked');
      } else {
        setPhase('idle');
      }
    } catch {
      if (!mounted.current) return;
      setPhase('idle');
      showToast({ text: '退出失败，请重试', tone: 'error' });
    } finally {
      busy.current = false;
    }
  }, []);

  // Live N: when the queue drains while the dialog is open (background sync caught up), sign out.
  useEffect(() => {
    if (phase !== 'blocked') return undefined;
    let alive = true;
    const recount = () => {
      void countPendingForSignOut().then((next) => {
        if (!alive) return;
        if (next === 0) {
          alive = false;
          void run(false);
          return;
        }
        setPending(isStudioPendingUnknown() ? null : next);
      });
    };
    const unsubscribe = subscribeSignOutPending(recount);
    recount();
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [phase, run]);

  // Default focus on 「先不退出」 (web). Native dialogs have no focus ring to place.
  useEffect(() => {
    if (phase !== 'blocked' || Platform.OS !== 'web' || typeof document === 'undefined') return undefined;
    const timer = setTimeout(() => {
      const keep = document.querySelector<HTMLElement>(
        `[role="dialog"] [role="button"][aria-label="${SIGN_OUT_KEEP_LABEL}"]`,
      );
      keep?.focus();
    }, 0);
    return () => clearTimeout(timer);
  }, [phase]);

  return {
    phase,
    pending,
    start: () => void run(false),
    keep: () => setPhase((current) => (current === 'blocked' ? 'idle' : current)),
    discard: () => void run(true),
  };
}
