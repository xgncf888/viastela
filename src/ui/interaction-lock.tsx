import { createContext, useContext } from 'react';

/**
 * While true, every shared Button (and the tab bar, and a Dialog's dismiss) is disabled: the app is signing out and
 * must not go back to, or act on, the account that is leaving. The provider sits at the root; a region that must stay
 * usable (the one 「重试」 after a failed sign-out) wraps itself in `InteractionLockProvider value={false}`.
 */
const InteractionLockContext = createContext(false);

export const InteractionLockProvider = InteractionLockContext.Provider;

export function useInteractionLocked(): boolean {
  return useContext(InteractionLockContext);
}
