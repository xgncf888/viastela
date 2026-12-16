/**
 * Input length limits for free-text fields, counted in Unicode code points (not UTF-16 units, not bytes).
 * Pure TypeScript: shared by the input boxes (clamp on change) and the write functions (second check).
 *
 * Known gap (backlog): a code point is not a grapheme. Clamping can cut through a combined emoji
 * (ZWJ family, skin tone, flag) and leave its first part. Grapheme-aware clamping is not done here.
 */

/** Couple chat message, in code points. */
export const CHAT_MAX = 500;
/** Time capsule letter body, in code points. */
export const CAPSULE_MAX = 2000;
/** The counter shows from this share of the limit (400 of 500, 1,600 of 2,000). */
export const COUNTER_FROM = 0.8;

/** Code points in `text`. An emoji outside the BMP counts as 1, not 2. */
export function countCodePoints(text: string): number {
  return Array.from(text).length;
}

/** `text` cut to at most `max` code points. Shorter text comes back unchanged. */
export function clampToLimit(text: string, max: number): string {
  // UTF-16 length is never below the code point count, so a short string needs no scan.
  if (text.length <= max) return text;
  const points = Array.from(text);
  return points.length <= max ? text : points.slice(0, max).join('');
}

/** Count at which the counter appears. */
export function counterThreshold(max: number): number {
  return Math.ceil(max * COUNTER_FROM);
}

/** "N/max" once the text reaches 80% of the limit (stays at max/max at the limit), otherwise null. */
export function counterLabel(text: string, max: number): string | null {
  const used = countCodePoints(text);
  if (used < counterThreshold(max)) return null;
  return `${Math.min(used, max)}/${max}`;
}
