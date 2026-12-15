import { composeClientId, type FillRandomBytes } from '@/core/client-id';

/**
 * Web (and Jest): random bytes from `globalThis.crypto.getRandomValues`, which every supported browser has. The iOS and
 * Android build uses client-id.native.ts instead (Metro picks it by extension), so this file, and `expo-crypto`, are
 * never in the other platform's bundle. If this platform really has no secure random source it throws: there is no
 * Math.random fallback, because ids that two devices could repeat are the bug this function exists to remove.
 */
const fillWithWebCrypto: FillRandomBytes = (bytes) => {
  const cryptoApi = (globalThis as { crypto?: { getRandomValues?: <T extends Uint8Array>(array: T) => T } }).crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('newClientId: crypto.getRandomValues is not available');
  }
  cryptoApi.getRandomValues(bytes);
};

export function newClientId(prefix: string): string {
  return composeClientId(prefix, fillWithWebCrypto);
}
