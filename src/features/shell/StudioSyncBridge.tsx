import { useEffect, useRef } from 'react';

import { useRefreshOnFocus } from '@/data/refresh-on-focus';
import { syncStudioWithCloud } from '@/data/studio-sync';
import { ensureStudioSyncRegistered } from '@/data/studio-sync-registry';
import { useAuth } from '@/features/auth/AuthProvider';

ensureStudioSyncRegistered();

const FOCUS_SYNC_COOLDOWN_MS = 10_000;

export default function StudioSyncBridge() {
  const { session } = useAuth();
  const lastSyncMs = useRef(0);

  useEffect(() => {
    if (!session?.userId) return undefined;
    lastSyncMs.current = Date.now();
    void syncStudioWithCloud();

    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
      return undefined;
    }
    const onOnline = () => {
      lastSyncMs.current = Date.now();
      void syncStudioWithCloud();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [session?.userId]);

  useRefreshOnFocus(async () => {
    if (!session?.userId) return;
    const now = Date.now();
    if (now - lastSyncMs.current < FOCUS_SYNC_COOLDOWN_MS) return;
    lastSyncMs.current = now;
    await syncStudioWithCloud();
  });

  return null;
}
