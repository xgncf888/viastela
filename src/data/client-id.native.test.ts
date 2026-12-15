import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as expoCrypto from 'expo-crypto';

import { newClientId } from './client-id.native';

// The iOS and Android entry. expo-crypto is mocked (Jest runs in Node); the mock fills the buffer the way the native
// module does, here from Node's own secure random source. jest.mock is hoisted above the imports.
jest.mock('expo-crypto', () => ({ getRandomValues: jest.fn() }));

type Fill = (bytes: Uint8Array) => Uint8Array;
const getRandomValues = expoCrypto.getRandomValues as unknown as jest.Mock<Fill>;
const nodeFill: Fill = (bytes) => globalThis.crypto.getRandomValues(bytes as never) as unknown as Uint8Array;

beforeEach(() => {
  getRandomValues.mockImplementation(nodeFill);
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('newClientId (native: expo-crypto)', () => {
  it('takes its random bytes from expo-crypto getRandomValues', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    const id = newClientId('chat');
    expect(id).toMatch(/^chat-1766000000000-[0-9a-z]{12,}$/);
    expect(getRandomValues).toHaveBeenCalled();
  });

  it('works with no global crypto at all (the Hermes case) and never uses Math.random', () => {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    const random = jest.spyOn(Math, 'random');
    // Node's crypto was captured above (nodeFill resolves it on call), so keep a handle before hiding the global.
    const real = globalThis.crypto;
    getRandomValues.mockImplementation((bytes) => real.getRandomValues(bytes as never) as unknown as Uint8Array);
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true, writable: true });
    try {
      expect(newClientId('cap')).toMatch(/^cap-\d{13}-[0-9a-z]{12}$/);
    } finally {
      if (descriptor) Object.defineProperty(globalThis, 'crypto', descriptor);
    }
    expect(random).not.toHaveBeenCalled();
  });

  it('discards rejected bytes: a round of 252..255 is asked for again', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    let call = 0;
    getRandomValues.mockImplementation((bytes) => {
      call += 1;
      bytes.forEach((_, index) => {
        bytes[index] = call === 1 ? 255 : index;
      });
      return bytes;
    });
    expect(newClientId('cap')).toBe('cap-1766000000000-0123456789ab');
    expect(call).toBe(2);
  });

  it('gives 10,000 different ids inside one millisecond', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    const ids = new Set<string>();
    for (let index = 0; index < 10_000; index += 1) ids.add(newClientId('chat'));
    expect(ids.size).toBe(10_000);
  });
});
