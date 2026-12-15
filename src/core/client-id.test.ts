import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { CLIENT_ID_RANDOM_LENGTH, clientIdTimestamp, composeClientId } from './client-id';

afterEach(() => {
  jest.restoreAllMocks();
});

/** A deterministic byte source: round 1 returns `rounds[0]`, round 2 `rounds[1]`, ... (the last one repeats). */
function source(...rounds: ((index: number) => number)[]) {
  let call = 0;
  const fill = (bytes: Uint8Array) => {
    const round = rounds[Math.min(call, rounds.length - 1)] ?? (() => 0);
    call += 1;
    bytes.forEach((_, index) => {
      bytes[index] = round(index);
    });
  };
  return { fill, calls: () => call };
}

describe('composeClientId', () => {
  it('is prefix-ms-random with at least 12 base36 characters', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    const id = composeClientId('chat', source((i) => i * 7).fill);
    expect(id).toMatch(/^chat-1766000000000-[0-9a-z]{12,}$/);
    expect(id.split('-')[2]?.length).toBeGreaterThanOrEqual(CLIENT_ID_RANDOM_LENGTH);
  });

  it('keeps a prefix that has dashes', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    expect(composeClientId('chat-sys', source((i) => i).fill)).toMatch(/^chat-sys-1766000000000-[0-9a-z]{12}$/);
  });

  it('discards bytes 252..255 and maps 0..35 to 0-9a-z in order', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    // Round one is all rejected values; round two is 0, 1, 2, ... so the id spells out the alphabet.
    const bytes = source((i) => 252 + (i % 4), (i) => i);
    expect(composeClientId('cap', bytes.fill)).toBe('cap-1766000000000-0123456789ab');
    expect(bytes.calls()).toBe(2);
  });

  it('maps an accepted byte above 35 back into the alphabet (36 -> 0, 251 -> z)', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    const bytes = source((i) => (i === 0 ? 36 : 251));
    expect(composeClientId('cap', bytes.fill)).toBe('cap-1766000000000-0zzzzzzzzzzz');
  });

  it('does not use Math.random', () => {
    const random = jest.spyOn(Math, 'random');
    composeClientId('chat', source((i) => i).fill);
    expect(random).not.toHaveBeenCalled();
  });
});

describe('clientIdTimestamp', () => {
  it('reads the time of the old and the new formats', () => {
    expect(clientIdTimestamp('chat-1766000000000-3')).toBe(1766000000000);
    expect(clientIdTimestamp('chat-sys-1766000000001-12')).toBe(1766000000001);
    expect(clientIdTimestamp('cap-1766000000002-a7f')).toBe(1766000000002);
    expect(clientIdTimestamp('chat-1766000000003-k3x9q0a7m2zb')).toBe(1766000000003);
  });

  it('is not fooled by a random part made only of digits', () => {
    expect(clientIdTimestamp('chat-1766000000004-123456789012')).toBe(1766000000004);
  });

  it('returns null for seed ids and ids with no time part', () => {
    expect(clientIdTimestamp('chat-seed-1')).toBeNull();
    expect(clientIdTimestamp('chat-seed-2')).toBeNull();
    expect(clientIdTimestamp('cap-2026-yearend')).toBeNull();
    expect(clientIdTimestamp('cap-unlocked-milestone')).toBeNull();
    expect(clientIdTimestamp('')).toBeNull();
  });

  it('orders old and new ids of mixed shapes by time, then by id for a fixed tie-break', () => {
    const ids = [
      'chat-1766000000300-k3x9q0a7m2zb',
      'chat-1766000000100-2',
      'cap-1766000000200-abc',
      'chat-1766000000100-1',
    ];
    const sorted = [...ids].sort(
      (a, b) => (clientIdTimestamp(a) ?? 0) - (clientIdTimestamp(b) ?? 0) || a.localeCompare(b),
    );
    expect(sorted).toEqual([
      'chat-1766000000100-1',
      'chat-1766000000100-2',
      'cap-1766000000200-abc',
      'chat-1766000000300-k3x9q0a7m2zb',
    ]);
  });
});
