import { describe, expect, it } from '@jest/globals';

import { StorageApiError, StorageClient, StorageDisabledError } from '@/lib/supabase-storage-stub';

type StubClient = Record<string, (...args: unknown[]) => unknown> & Record<string, unknown>;

describe('supabase-storage-stub', () => {
  it('can be constructed with supabase-js arguments (it builds one eagerly)', () => {
    expect(() => new StorageClient('http://127.0.0.1:54321/storage/v1', {}, fetch, {})).not.toThrow();
  });

  it('throws an explained error when any method is called', () => {
    const client = new StorageClient() as unknown as StubClient;
    expect(() => client.from('avatars')).toThrow(StorageDisabledError);
    expect(() => client.from('avatars')).toThrow(/disabled on web.*supabase-storage-stub/);
    expect(() => client.listBuckets()).toThrow(/accessed "listBuckets"/);
  });

  it('throws on plain property reads too, never returns undefined', () => {
    const client = new StorageClient() as unknown as StubClient;
    expect(() => client.url).toThrow(StorageDisabledError);
    expect(() => client.headers).toThrow(/disabled on web/);
  });

  it('does not break promise or JSON probing of the object', () => {
    const client = new StorageClient() as unknown as StubClient;
    expect(client.then).toBeUndefined();
    expect(JSON.stringify({ client })).toBe('{"client":{}}');
  });

  it('exposes the error class supabase-js re-exports', () => {
    const error = new StorageApiError('nope', 400, 'x');
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(400);
  });
});

describe('metro.config.js', () => {
  type Resolve = (context: unknown, name: string, platform: string | null) => { filePath?: string };
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { resolver } = require('../../metro.config.js') as { resolver: { resolveRequest: Resolve } };
  // Stands in for Metro's default resolution: the real module path, so a redirect is easy to tell apart.
  const context = {
    resolveRequest: (_c: unknown, name: string) => ({ type: 'sourceFile', filePath: `/real/${name}` }),
  };
  const resolve = (name: string, platform: string | null) => resolver.resolveRequest(context, name, platform).filePath;

  it('redirects @supabase/storage-js to the stub on web', () => {
    expect(resolve('@supabase/storage-js', 'web')).toMatch(/src\/lib\/supabase-storage-stub\.ts$/);
  });

  it('keeps the real @supabase/storage-js on ios, android and an unknown platform', () => {
    expect(resolve('@supabase/storage-js', 'ios')).toBe('/real/@supabase/storage-js');
    expect(resolve('@supabase/storage-js', 'android')).toBe('/real/@supabase/storage-js');
    expect(resolve('@supabase/storage-js', null)).toBe('/real/@supabase/storage-js');
  });

  it('does not redirect other modules, on web or elsewhere', () => {
    for (const platform of ['web', 'ios', 'android']) {
      expect(resolve('@supabase/auth-js', platform)).toBe('/real/@supabase/auth-js');
      expect(resolve('@supabase/storage-js/dist/main', platform)).toBe('/real/@supabase/storage-js/dist/main');
    }
  });
});
