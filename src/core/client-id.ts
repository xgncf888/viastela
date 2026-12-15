/**
 * Client-generated ids for rows two devices can create at the same time (couple-chat messages, time capsules).
 *
 * Format: `<prefix>-<Date.now()>-<random>`, with at least 12 random base36 characters (about 62 bits). The old formats
 * (`chat-<ms>-<counter>`, `cap-<ms>-<3 chars>`) stay valid ids everywhere: nothing here rewrites or re-validates a stored id,
 * and `clientIdTimestamp` reads the time part of both the old and the new shape.
 *
 * Randomness comes from `crypto.getRandomValues` only. There is no Math.random fallback: when the platform has no secure
 * random source the call throws instead of quietly producing ids that two devices could repeat.
 */

const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Length of the random part of a new id. */
export const CLIENT_ID_RANDOM_LENGTH = 12;

/** Bytes 0..251 map to base36 evenly (252 = 7 x 36); 252..255 are discarded so no character is more likely than another. */
const ACCEPT_BELOW = 252;

function randomBase36(length: number): string {
  const cryptoApi = (globalThis as { crypto?: { getRandomValues?: <T extends Uint8Array>(array: T) => T } }).crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== 'function') {
    throw new Error('newClientId: crypto.getRandomValues is not available');
  }
  let out = '';
  const bytes = new Uint8Array(length * 2);
  while (out.length < length) {
    cryptoApi.getRandomValues(bytes);
    for (let index = 0; index < bytes.length && out.length < length; index += 1) {
      const byte = bytes[index] ?? 0;
      if (byte < ACCEPT_BELOW) out += BASE36[byte % 36];
    }
  }
  return out;
}

/** A new id such as `chat-1766000000000-k3x9q0a7m2zb`. The prefix may itself contain dashes (`chat-sys`). */
export function newClientId(prefix: string): string {
  return `${prefix}-${Date.now()}-${randomBase36(CLIENT_ID_RANDOM_LENGTH)}`;
}

const CLIENT_ID_SHAPE = /^(.*)-(\d{10,})-([0-9a-z]+)$/;

/**
 * The creation time (ms since the epoch) inside `<prefix>-<ms>-<rest>`, for old and new ids alike, or null when the id has
 * no such part (seed ids such as `cap-2026-yearend`, or any id from another source).
 */
export function clientIdTimestamp(id: string): number | null {
  const match = CLIENT_ID_SHAPE.exec(id);
  if (!match) return null;
  const ms = Number(match[2]);
  return Number.isSafeInteger(ms) ? ms : null;
}
