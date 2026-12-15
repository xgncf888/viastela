/**
 * Client-generated ids for rows two devices can create at the same time (couple-chat messages, time capsules).
 *
 * Format: `<prefix>-<Date.now()>-<random>`, with at least 12 random base36 characters (about 62 bits). The old formats
 * (`chat-<ms>-<counter>`, `cap-<ms>-<3 chars>`) stay valid ids everywhere: nothing here rewrites or re-validates a stored id.
 *
 * This file is the platform-free half. The random bytes come from the platform, so `newClientId` itself lives in
 * `src/data/client-id.ts` (web: `globalThis.crypto.getRandomValues`) and `src/data/client-id.native.ts` (iOS and Android:
 * `expo-crypto`), both built on `composeClientId` below. src/core cannot import Expo (eslint), hence the split.
 * There is no Math.random fallback anywhere.
 */

const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';

/** Length of the random part of a new id. */
export const CLIENT_ID_RANDOM_LENGTH = 12;

/** Bytes 0..251 map to base36 evenly (252 = 7 x 36); 252..255 are discarded so no character is more likely than another. */
const ACCEPT_BELOW = 252;

/** Fills the whole array with cryptographically secure random bytes. */
export type FillRandomBytes = (bytes: Uint8Array) => void;

function randomBase36(length: number, fill: FillRandomBytes): string {
  let out = '';
  const bytes = new Uint8Array(length * 2);
  while (out.length < length) {
    fill(bytes);
    for (let index = 0; index < bytes.length && out.length < length; index += 1) {
      const byte = bytes[index] ?? 0;
      if (byte < ACCEPT_BELOW) out += BASE36[byte % 36];
    }
  }
  return out;
}

/** An id such as `chat-1766000000000-k3x9q0a7m2zb`, with random bytes from `fill`. The prefix may contain dashes (`chat-sys`). */
export function composeClientId(prefix: string, fill: FillRandomBytes): string {
  return `${prefix}-${Date.now()}-${randomBase36(CLIENT_ID_RANDOM_LENGTH, fill)}`;
}

const CLIENT_ID_SHAPE = /^(.*)-(\d{10,})-([0-9a-z]+)$/;

/**
 * The creation time (ms since the epoch) inside `<prefix>-<ms>-<rest>`, for old and new ids alike, or null when the id has
 * no such part.
 *
 * Seed ids return null on purpose: `chat-seed-*` and the two default capsules in DEFAULT_TIME_CAPSULES
 * (`cap-2026-yearend`, `cap-unlocked-milestone`). Rule for the merge PRs that follow: a seed id never takes part in the
 * merge, is never uploaded, and counts neither toward the 60 kept nor toward the "earlier messages were cleared" number N.
 */
export function clientIdTimestamp(id: string): number | null {
  const match = CLIENT_ID_SHAPE.exec(id);
  if (!match) return null;
  const ms = Number(match[2]);
  return Number.isSafeInteger(ms) ? ms : null;
}
