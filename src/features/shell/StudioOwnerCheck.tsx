import { useEffect } from 'react';

import { syncStudioWithCloud } from '@/data/studio-sync';
import { ensureStudioSyncRegistered } from '@/data/studio-sync-registry';

/**
 * Rendered (as nothing) by a Studio page while the owner gate is closed (lazy-studio.tsx). Runs the sign-in owner
 * check itself, so a page whose Studio chunk came in on 「重试」 opens even when the sync bridge never loaded.
 * A sync already in flight is shared, not repeated.
 */
export default function StudioOwnerCheck() {
  useEffect(() => {
    ensureStudioSyncRegistered();
    void syncStudioWithCloud();
  }, []);
  return null;
}
