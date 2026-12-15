import { afterEach, describe, expect, it, jest } from '@jest/globals';

import { newClientId } from './client-id';

afterEach(() => {
  jest.restoreAllMocks();
});

describe('newClientId (web: globalThis.crypto)', () => {
  it('is prefix-ms-random with at least 12 base36 characters', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    expect(newClientId('chat')).toMatch(/^chat-1766000000000-[0-9a-z]{12,}$/);
    expect(newClientId('chat-sys')).toMatch(/^chat-sys-1766000000000-[0-9a-z]{12,}$/);
  });

  it('gives 10,000 different ids inside one millisecond', () => {
    jest.spyOn(Date, 'now').mockReturnValue(1766000000000);
    const ids = new Set<string>();
    for (let index = 0; index < 10_000; index += 1) ids.add(newClientId('chat'));
    expect(ids.size).toBe(10_000);
  });

  it('reads its bytes from crypto.getRandomValues and never from Math.random', () => {
    const random = jest.spyOn(Math, 'random');
    const spy = jest.spyOn(globalThis.crypto, 'getRandomValues');
    newClientId('cap');
    expect(spy).toHaveBeenCalled();
    expect(random).not.toHaveBeenCalled();
  });
});
