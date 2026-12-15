import { getRandomValues } from 'expo-crypto';

import { composeClientId, type FillRandomBytes } from '@/core/client-id';

/**
 * iOS and Android: Hermes has no dependable global `crypto.getRandomValues`, so the random bytes come from expo-crypto's
 * native `getRandomValues`. Same format and same rejection sampling as the web file (both use composeClientId).
 */
const fillWithExpoCrypto: FillRandomBytes = (bytes) => {
  getRandomValues(bytes);
};

export function newClientId(prefix: string): string {
  return composeClientId(prefix, fillWithExpoCrypto);
}

// Real-device check (Expo Go / dev build only): one sample id in the Metro log, line starts with "[client-id]". Runs when
// this module loads (with the Studio chunk, after sign-in). `__DEV__` is false in a production bundle, so Metro removes it.
if (__DEV__) {
  console.log('[client-id]', newClientId('chat'));
}
