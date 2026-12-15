import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { CLIENT_ID_RANDOM_LENGTH, clientIdTimestamp, newClientId } from './client-id';

const cryptoDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');

function setCrypto(value: unknown): void {
  Object.defineProperty(globalThis, 'crypto', { value, configurable: true, writable: true });
}

afterEach(() => {
  jest.restoreAllMocks();
  if (cryptoDescriptor) Object.defineProperty(globalThis, 'crypto', cryptoDescriptor);
});

describe('newClientId', () => {
  it('is prefix-ms-random with at least 12 base36 characters', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    const id = newClientId('chat');
    expect(id).toMatch(/^chat-1766000000000-[0-9a-z]{12,}$/);
    expect(id.split('-')[2]?.length).toBeGreaterThanOrEqual(CLIENT_ID_RANDOM_LENGTH);
  });

  it('keeps a prefix that has dashes', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    expect(newClientId('chat-sys')).toMatch(/^chat-sys-1766000000000-[0-9a-z]{12}$/);
  });

  it('gives 10,000 different ids inside one millisecond', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    const ids = new Set<string>();
    for (let index = 0; index < 10_000; index += 1) ids.add(newClientId('chat'));
    expect(ids.size).toBe(10_000);
  });

  it('discards bytes 252..255 and maps 0..35 to 0-9a-z in order', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    let call = 0;
    setCrypto({
      getRandomValues: (bytes: Uint8Array) => {
        call += 1;
        // First round is all rejected values; the second is 0, 1, 2, ... so the id spells out the alphabet.
        bytes.forEach((_, index) => {
          bytes[index] = call === 1 ? 252 + (index % 4) : index;
        });
        return bytes;
      },
    });
    expect(newClientId('cap')).toBe('cap-1766000000000-0123456789ab');
    expect(call).toBe(2);
  });

  it('maps an accepted byte above 35 back into the alphabet (36 -> 0, 251 -> z)', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    setCrypto({
      getRandomValues: (bytes: Uint8Array) => {
        bytes.fill(251);
        bytes[0] = 36;
        return bytes;
      },
    });
    expect(newClientId('cap')).toBe('cap-1766000000000-0zzzzzzzzzzz');
  });

  it('throws, and does not fall back to Math.random, when there is no crypto', () => {
    const random = jest.spyOn(Math, 'random');
    setCrypto(undefined);
    expect(() => newClientId('chat')).toThrow('crypto.getRandomValues');
    setCrypto({});
    expect(() => newClientId('chat')).toThrow('crypto.getRandomValues');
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

  it('returns null for seeds and ids with no time part', () => {
    expect(clientIdTimestamp('chat-seed-1')).toBeNull();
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
