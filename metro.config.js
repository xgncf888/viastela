const path = require('path');
const { getDefaultConfig } = require('expo/metro-config');

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname);

// Web only: Supabase Storage is not used. supabase-js builds a StorageClient in its constructor, so without this
// the whole package (plus iceberg-js) is downloaded on /login. The stub throws if anything ever touches it.
// iOS and Android bundles keep the real package. Guarded by src/data/supabase-storage-stub.test.ts.
const storageStub = path.resolve(__dirname, 'src/lib/supabase-storage-stub.ts');
const upstreamResolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (platform === 'web' && moduleName === '@supabase/storage-js') {
    return { type: 'sourceFile', filePath: storageStub };
  }
  return (upstreamResolve ?? context.resolveRequest)(context, moduleName, platform);
};

module.exports = config;
