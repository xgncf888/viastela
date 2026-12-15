import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';

type Load = typeof import('./login-return');

const store = new Map<string, string>();
const host = globalThis as unknown as { sessionStorage?: unknown };

async function load(): Promise<Load> {
  jest.resetModules();
  return import('./login-return');
}

beforeEach(() => {
  store.clear();
  host.sessionStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  };
});
afterEach(() => {
  delete host.sessionStorage;
});

test('a return path survives a full-page OAuth round trip, is used once, and is then gone', async () => {
  const before = await load();
  before.rememberReturnPath('/timeline?x=1');
  expect(before.peekReturnPath()).toBe('/timeline?x=1');
  // The page reloads: module memory is lost, sessionStorage is not.
  const after = await load();
  expect(after.peekReturnPath()).toBe('/timeline?x=1');
  after.clearReturnPath();
  expect(after.peekReturnPath()).toBeNull();
  expect(store.size).toBe(0);
  expect((await load()).peekReturnPath()).toBeNull();
});

test('an unsafe value is never stored', async () => {
  const mod = await load();
  for (const bad of ['//evil.com', 'https://evil.com', '/login', '/login?reason=expired', undefined]) {
    mod.rememberReturnPath(bad);
    expect(mod.peekReturnPath()).toBeNull();
    expect(store.size).toBe(0);
  }
});

test('a tampered stored value is rejected when read back', async () => {
  for (const bad of ['//evil.com', 'https://evil.com', '/\\evil', '/login']) {
    store.set('login-return', bad);
    expect((await load()).peekReturnPath()).toBeNull();
  }
});

test('remembering an unsafe value drops an earlier safe one', async () => {
  const mod = await load();
  mod.rememberReturnPath('/timeline');
  mod.rememberReturnPath('//evil.com');
  expect(mod.peekReturnPath()).toBeNull();
  expect((await load()).peekReturnPath()).toBeNull();
});

test('works without sessionStorage (native)', async () => {
  delete host.sessionStorage;
  const mod = await load();
  mod.rememberReturnPath('/me');
  expect(mod.peekReturnPath()).toBe('/me');
  mod.clearReturnPath();
  expect(mod.peekReturnPath()).toBeNull();
});

test('an old return path stops counting', async () => {
  const mod = await load();
  mod.rememberReturnPath('/me', 1_000);
  expect(mod.peekReturnPath(1_000 + mod.RETURN_PATH_TTL_MS - 1)).toBe('/me');
  expect(mod.peekReturnPath(1_000 + mod.RETURN_PATH_TTL_MS)).toBeNull();
  expect(mod.peekReturnPath(999)).toBeNull();
});
