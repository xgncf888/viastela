/**
 * Stand-in for `@supabase/storage-js` on web (see metro.config.js). The app never uses Supabase Storage, but
 * supabase-js builds a StorageClient eagerly in its constructor, so the real package (and iceberg-js behind
 * it) rode along in the first load of /login.
 *
 * Constructing the stub is allowed (supabase-js does it for every client). Touching anything on it is not:
 * reading any property, which includes `supabase.storage.from(...)`, throws a StorageDisabledError that says
 * why, instead of quietly returning undefined. Guarded by src/data/supabase-storage-stub.test.ts.
 */
export class StorageApiError extends Error {
  status: number;
  statusCode: string;
  constructor(message: string, status = 500, statusCode = 'storage_disabled') {
    super(message);
    this.name = 'StorageApiError';
    this.status = status;
    this.statusCode = statusCode;
  }
}

export const STORAGE_DISABLED_MESSAGE =
  'Supabase Storage is disabled on web: @supabase/storage-js is replaced by ' +
  'src/lib/supabase-storage-stub.ts (see metro.config.js). Remove the alias there before using storage.';

export class StorageDisabledError extends Error {
  constructor(property: string) {
    super(`${STORAGE_DISABLED_MESSAGE} (accessed "${property}")`);
    this.name = 'StorageDisabledError';
  }
}

// Keys that promise/JSON/inspection helpers probe on any object. Everything else is a real use.
const PASSTHROUGH = new Set<string>(['then', 'toJSON']);

export class StorageClient {
  constructor(..._args: unknown[]) {
    return new Proxy(this, {
      get(target, property, receiver) {
        if (typeof property === 'symbol' || PASSTHROUGH.has(property)) return Reflect.get(target, property, receiver);
        throw new StorageDisabledError(property);
      },
    });
  }
}
