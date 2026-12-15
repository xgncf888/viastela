#!/usr/bin/env node
/**
 * Bundle budget gate (`npm run check:bundle`).
 *
 * What it measures: every JavaScript file a signed-out visitor's browser actually downloads when it opens
 * /login (390x844, fresh profile, service worker blocked), each compressed on its own with brotli quality 11,
 * then summed. It needs an export first (`npm run export:web`, dist/) and a Chromium from
 * `npx playwright install chromium`.
 *
 * Budget: scripts/bundle-budget.json -> loginBrotliBytes. The limit is the measured size at the commit that
 * last lowered it. It may only go down: a change that grows the first load has to shrink something else.
 *
 *   node scripts/check-bundle.mjs            check against the budget (exit 1 when over)
 *   node scripts/check-bundle.mjs --print    print the measurement only
 *   DIST_DIR=other node scripts/check-bundle.mjs   measure another export (default: dist)
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';
import { chromium } from '@playwright/test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BUDGET_FILE = path.join(ROOT, 'scripts', 'bundle-budget.json');
const dist = path.resolve(ROOT, process.env.DIST_DIR ?? 'dist');
const printOnly = process.argv.includes('--print');

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function serve() {
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1');
      let pathname = decodeURIComponent(url.pathname);
      if (pathname.endsWith('/')) pathname += 'index.html';
      const filePath = path.normalize(path.join(dist, pathname));
      if (!filePath.startsWith(dist)) return void response.writeHead(403).end();
      let body;
      let ext;
      try {
        body = await readFile(filePath);
        ext = path.extname(filePath);
      } catch {
        body = await readFile(path.join(dist, 'index.html'));
        ext = '.html';
      }
      response.writeHead(200, { 'content-type': types[ext] ?? 'application/octet-stream' });
      response.end(body);
    } catch {
      response.writeHead(500).end('failed to read export');
    }
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function brotli(buffer) {
  return brotliCompressSync(buffer, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_SIZE_HINT]: buffer.length,
    },
  }).length;
}

export async function measureLoginBundle() {
  const server = await serve();
  const { port } = server.address();
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const files = new Map();
    const pending = [];
    page.on('response', (response) => {
      const url = new URL(response.url());
      if (url.hostname !== '127.0.0.1' || !url.pathname.endsWith('.js')) return;
      pending.push(
        response.body().then((body) => files.set(url.pathname, { raw: body.length, br: brotli(body) })),
      );
    });
    await page.goto('http://127.0.0.1:' + port + '/login', { waitUntil: 'networkidle' });
    await page.getByRole('button').first().waitFor({ timeout: 15_000 }).catch(() => {});
    await page.waitForTimeout(1500);
    await Promise.all(pending);
    const rows = [...files.entries()].sort((a, b) => b[1].br - a[1].br);
    return {
      path: new URL(page.url()).pathname,
      rows,
      raw: rows.reduce((sum, [, f]) => sum + f.raw, 0),
      br: rows.reduce((sum, [, f]) => sum + f.br, 0),
    };
  } finally {
    await browser.close();
    server.close();
  }
}

const result = await measureLoginBundle();
if (result.path !== '/login') {
  console.error('check:bundle expected a signed-out visit to stay on /login, got ' + result.path);
  process.exit(2);
}
for (const [name, f] of result.rows) {
  console.log(String(f.br).padStart(9) + ' br ' + String(f.raw).padStart(9) + ' raw  ' + name);
}
console.log('files: ' + result.rows.length + ', raw ' + result.raw + ' B, brotli ' + result.br + ' B');
if (printOnly) process.exit(0);

const { loginBrotliBytes } = JSON.parse(await readFile(BUDGET_FILE, 'utf8'));
if (result.br > loginBrotliBytes) {
  console.error(
    'check:bundle FAILED: /login downloads ' + result.br + ' B br, budget is ' + loginBrotliBytes +
      ' B (+' + (result.br - loginBrotliBytes) + '). Shrink the first load; do not raise the budget.',
  );
  process.exit(1);
}
console.log('check:bundle ok: ' + result.br + ' B <= budget ' + loginBrotliBytes + ' B (' + (loginBrotliBytes - result.br) + ' B headroom)');
