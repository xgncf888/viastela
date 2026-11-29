import { describe, expect, it } from '@jest/globals';

declare const require: (id: string) => {
  existsSync: (path: string) => boolean;
  readFileSync: (path: string, encoding: 'utf8') => string;
  statSync: (path: string) => { size: number };
};
declare const __dirname: string;

const { existsSync, readFileSync, statSync } = require('node:fs');
const rootDir = `${__dirname}/../..`;

describe('Expo Web foundation & packaging release gates', () => {
  it('enforces official Expo Web bundler without custom Vite or web-shims compatibility layer', () => {
    expect(existsSync(`${rootDir}/vite.config.ts`)).toBe(false);
    expect(existsSync(`${rootDir}/src/main.tsx`)).toBe(false);
    expect(existsSync(`${rootDir}/src/lib/web-shims`)).toBe(false);
    expect(existsSync(`${rootDir}/src/ui/dom.tsx`)).toBe(false);

    const pkg = JSON.parse(readFileSync(`${rootDir}/package.json`, 'utf8')) as {
      main?: string;
      scripts?: Record<string, string>;
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    expect(pkg.main).toBe('expo-router/entry');
    expect(pkg.scripts?.['export:web']).toContain('expo export --platform web');
    expect(pkg.scripts?.web).toBe('expo start --web');
    expect(pkg.dependencies?.['react-native-web']).toBeDefined();
    expect(pkg.devDependencies?.vite).toBeUndefined();
  });

  it('enforces zero demo/mock seed data in build-macos-app.mjs when present', () => {
    const macScript = `${rootDir}/scripts/build-macos-app.mjs`;
    if (existsSync(macScript)) {
      const src = readFileSync(macScript, 'utf8');
      expect(src).not.toContain('w-seed-6');
      expect(src).not.toContain('acc-seed-1');
      expect(src).not.toContain('hold-seed-1');
    }
    expect(existsSync(`${rootDir}/public/pwa-head.js`)).toBe(false);
  });

  it('enforces tracked valid manifest.webmanifest, non-greedy vercel.json SPA rewrite, and externalized island PNGs', () => {
    const gitignore = readFileSync(`${rootDir}/.gitignore`, 'utf8');
    expect(gitignore).not.toContain('manifest.webmanifest');

    const manifestPath = `${rootDir}/public/manifest.webmanifest`;
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      name?: string;
      short_name?: string;
      start_url?: string;
      icons?: unknown[];
    };
    expect(manifest.short_name).toBe('星途');
    expect(manifest.start_url).toBe('/');
    expect(Array.isArray(manifest.icons) && manifest.icons.length).toBeGreaterThanOrEqual(4);

    const vercel = JSON.parse(readFileSync(`${rootDir}/vercel.json`, 'utf8')) as {
      rewrites?: { source: string; destination: string }[];
    };
    const sourcePattern = vercel.rewrites?.[0]?.source ?? '';
    expect(sourcePattern).not.toBe('/(.*)');
    const re = new RegExp(`^${sourcePattern}$`);
    for (const staticPath of [
      '/_expo/static/js/web/entry-123.js',
      '/manifest.webmanifest',
      '/sw.js',
      '/pwa-head.js',
      '/version.json',
      '/favicon.ico',
      '/favicon.svg',
      '/icons/icon-192.png',
      '/islands/focus.png',
      '/crayonbox/01-inventor-boy.webp',
      '/assets/index.js',
      '/.well-known/assetlinks.json',
    ]) {
      expect(re.test(staticPath)).toBe(false);
    }
    for (const spaPath of ['/', '/login', '/today', '/assets', '/trend', '/timeline', '/me']) {
      expect(re.test(spaPath)).toBe(true);
    }

    const islandPath = `${rootDir}/src/ui/island-assets.ts`;
    if (existsSync(islandPath)) {
      const islandSrc = readFileSync(islandPath, 'utf8');
      expect(islandSrc).not.toContain('data:image/png;base64,');
    }
  });

  it('enforces valid iOS .mobileconfig when present (PayloadVersion=1, FullScreen=true, HTTPS URL, compact icon)', () => {
    const mcPath = `${rootDir}/releases/viastela-ios.mobileconfig`;
    if (!existsSync(mcPath)) return;
    const mcText = readFileSync(mcPath, 'utf8');
    expect(mcText).not.toContain('data:text/html');
    expect(mcText).toContain('<key>FullScreen</key>\n      <true/>');
    const versions = [...mcText.matchAll(/<key>PayloadVersion<\/key>\s*<integer>(\d+)<\/integer>/g)].map(
      (m) => m[1],
    );
    expect(versions).toEqual(['1', '1']);
    expect(statSync(mcPath).size).toBeLessThan(350 * 1024);
  });

  it('enforces custom-scheme crossorigin stripping and clean Expo Web dist output', () => {
    const apkPath = `${rootDir}/scripts/build-android-apk.mjs`;
    if (existsSync(apkPath)) {
      const apkSrc = readFileSync(apkPath, 'utf8');
      expect(apkSrc).toContain('patchAndroidClassesDexCacheDir');
    }

    const stampSrc = readFileSync(`${rootDir}/scripts/stamp-pwa-html.js`, 'utf8');
    expect(stampSrc).toContain('crossorigin');
    expect(stampSrc).not.toContain('src="/pwa-head.js"');

    const gates = readFileSync(`${rootDir}/scripts/check-release-gates.mjs`, 'utf8');
    expect(gates).toContain('dist/pwa-head.js must not be emitted');
    expect(gates).toContain('must not reference /pwa-head.js');
    if (existsSync(`${rootDir}/dist/index.html`)) {
      expect(existsSync(`${rootDir}/dist/pwa-head.js`)).toBe(false);
      expect(readFileSync(`${rootDir}/dist/index.html`, 'utf8').match(/pwa-head\.js/g) ?? []).toHaveLength(0);
    }
  });
});
