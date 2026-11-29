import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const { stampHtml } = require('./stamp-pwa-html.js');

const outDir = path.resolve('.expo/dist-dev');
execFileSync('npx', ['expo', 'export', '--platform', 'web', '--dev', '--clear', '--output-dir', outDir], {
  stdio: 'inherit',
  env: { ...process.env, VIASTELA_DEV_WEB_EXPORT: '1' },
});

const htmlPath = path.join(outDir, 'index.html');
if (fs.existsSync(htmlPath)) {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const stamped = stampHtml(html);
  if (stamped !== html) fs.writeFileSync(htmlPath, stamped);
}

const swPath = path.resolve('public/sw.js');
if (fs.existsSync(swPath)) {
  const source = fs.readFileSync(swPath, 'utf8');
  const restored = source.replace(
    /const CACHE_NAME = 'shell-static-[^']*';/,
    "const CACHE_NAME = 'shell-static-v1';",
  );
  if (restored !== source) fs.writeFileSync(swPath, restored);
}

process.env.DIST_DIR = outDir;
process.env.PORT = process.env.PORT ?? '4174';
await import('./serve-web.mjs');
