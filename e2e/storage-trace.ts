/**
 * E2E-only localStorage tracer (race investigation: keys left behind after sign-out). Production code is not touched.
 * Enabled only with STORAGE_TRACE=1; a normal run does not install anything.
 *
 * What it records, per page: every localStorage setItem / removeItem / clear (key, time, new value cut to 160 chars,
 * Error().stack) and two marks the spec sets: 'cleanup-start' (just before 「仍然退出」 is pressed) and 'b-signin'
 * (the next account starts signing in). Per test it writes one JSON file into $TRACE_OUT (default test-results/storage-trace)
 * and prints one `[TRACE-SUMMARY]` line:
 *   writesAfterCleanupStart  every set between the two marks
 *   writesAfterClear         the ones that set a key AFTER the sign-out had already removed that key (a write that
 *                            brought a deleted key back). Target: 0.
 * Values are made-up e2e data. Keys outside the app's own (viastela.*) are logged without a value.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import type { Page, TestInfo } from '@playwright/test';

export const STORAGE_TRACE = process.env.STORAGE_TRACE === '1';

type Ev = { n: number; t: number; op: 'set' | 'remove' | 'clear' | 'mark'; key: string; value?: string; stack?: string };
const traces = new WeakMap<Page, Ev[]>();

export async function installStorageTrace(page: Page): Promise<void> {
  if (!STORAGE_TRACE || traces.has(page)) return;
  const events: Ev[] = [];
  traces.set(page, events);
  await page.exposeFunction('__lsTraceSink', (ev: Omit<Ev, 'n'>) => {
    events.push({ n: events.length, ...ev });
  });
  await page.addInitScript(() => {
    const w = window as unknown as { __lsTraceInstalled?: boolean; __lsTraceSink: (ev: unknown) => void; __lsMark: (name: string) => void };
    if (w.__lsTraceInstalled) return;
    w.__lsTraceInstalled = true;
    const proto = Storage.prototype;
    const rawSet = proto.setItem;
    const rawRemove = proto.removeItem;
    const rawClear = proto.clear;
    const send = (op: string, key: string, value?: string) => {
      try {
        const stack = (new Error().stack ?? '').split('\n').slice(2, 14).map((line) => line.trim().replace(/^at /, '')).join(' | ');
        const shown = key.startsWith('viastela.') ? value : undefined;
        w.__lsTraceSink({ t: Date.now(), op, key, value: shown === undefined ? undefined : shown.slice(0, 160) + (shown.length > 160 ? '…(' + shown.length + ')' : ''), stack });
      } catch {
        // tracing must never break the page
      }
    };
    proto.setItem = function (this: Storage, key: string, value: string) {
      if (this === window.localStorage) send('set', String(key), String(value));
      return rawSet.call(this, key, value);
    };
    proto.removeItem = function (this: Storage, key: string) {
      if (this === window.localStorage) send('remove', String(key));
      return rawRemove.call(this, key);
    };
    proto.clear = function (this: Storage) {
      if (this === window.localStorage) send('clear', '*');
      return rawClear.call(this);
    };
    w.__lsMark = (name: string) => {
      // The Studio keys on the device at this moment (key:length), so a later leftover can be compared with what was there before.
      const present: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && key.startsWith('viastela.')) present.push(key + ':' + (localStorage.getItem(key) ?? '').length);
      }
      w.__lsTraceSink({ t: Date.now(), op: 'mark', key: name, value: present.join(', ') });
    };
  });
}

/**
 * Deterministic version of the race (STORAGE_TRACE=1 and TRACE_DELAY_CACHES_MS=<ms>): CacheStorage.keys() answers late.
 * Sign-out runs clearServiceWorkerRuntimeCache() (caches.keys) after auth.signOut() and BEFORE the Studio / key-sweep
 * cleanups, so a slow cache lookup is exactly a slow machine: the app is already on /login while the cleanup has not started.
 */
export async function installSlowCacheLookup(page: Page): Promise<void> {
  const ms = Number(process.env.TRACE_DELAY_CACHES_MS ?? '0');
  if (!STORAGE_TRACE || !(ms > 0)) return;
  await page.addInitScript((delay) => {
    if (typeof CacheStorage === 'undefined') return;
    const rawKeys = CacheStorage.prototype.keys;
    CacheStorage.prototype.keys = async function (this: CacheStorage) {
      const keys = await rawKeys.call(this);
      await new Promise((resolve) => setTimeout(resolve, delay));
      return keys;
    };
  }, ms);
}

export async function traceMark(page: Page, name: 'cleanup-start' | 'b-signin'): Promise<void> {
  if (!STORAGE_TRACE || !traces.has(page)) return;
  await page.evaluate((n) => (window as unknown as { __lsMark: (m: string) => void }).__lsMark(n), name);
}

/** The first app frame of a stack: the bundle function that called localStorage (not the wrapper, not AsyncStorage glue). */
function caller(stack = ''): string {
  const frames = stack.split(' | ').filter((f) => !/__lsTrace|Storage\.(setItem|removeItem|clear)|node_modules\/@react-native-async-storage/.test(f));
  const named = frames.find((f) => /\b(write|writeStoredOwner|hydrate|persisted|studio|bookkeeping|timeblocks|pledge)/i.test(f)) ?? frames[0] ?? '?';
  return named.replace(/https?:\/\/[^/]+/, '');
}

export type LeftoverDump = { key: string; bytes: number; hasMarker: boolean; hasUserA: boolean; shape: string; value: string };

export async function dumpLeftovers(page: Page, marker: string, userA: string): Promise<LeftoverDump[]> {
  return page.evaluate(
    ({ marker: m, userA: a }) => {
      const out: { key: string; bytes: number; hasMarker: boolean; hasUserA: boolean; shape: string; value: string }[] = [];
      const shapeOf = (raw: string): string => {
        try {
          const v: unknown = JSON.parse(raw);
          if (Array.isArray(v)) return 'array(' + v.length + ')';
          if (v && typeof v === 'object') return '{' + Object.entries(v).map(([k, x]) => k + ':' + (Array.isArray(x) ? 'array(' + x.length + ')' : typeof x)).join(', ') + '}';
          return typeof v;
        } catch {
          return 'raw string(' + raw.length + ')';
        }
      };
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (!key || !/^viastela\.(studio-|bookkeeping|pledge_vault|time_capsules|sanctuary_stage|life_milestones|okr_objectives|daily_habits|timeblocks|mastery_goals|active_timer)/.test(key)) continue;
        const value = localStorage.getItem(key) ?? '';
        out.push({ key, bytes: value.length, hasMarker: value.includes(m), hasUserA: value.includes(a), shape: key.endsWith('owner.v1') ? 'user id' : shapeOf(value), value: key.endsWith('owner.v1') ? value : value.slice(0, 400) });
      }
      return out;
    },
    { marker, userA },
  );
}

export function summarize(events: Ev[]) {
  const start = events.find((e) => e.op === 'mark' && e.key === 'cleanup-start');
  if (!start) return null;
  const end = events.find((e) => e.op === 'mark' && e.key === 'b-signin');
  const window_ = events.filter((e) => e.n > start.n && (!end || e.n < end.n) && e.op !== 'mark');
  const removed = new Set<string>();
  const after: Ev[] = [];
  for (const e of window_) {
    if (e.op === 'remove' || e.op === 'clear') removed.add(e.key);
    else if (e.op === 'set' && removed.has(e.key)) after.push(e);
  }
  const group = (list: Ev[]) => {
    const m = new Map<string, number>();
    for (const e of list) m.set(e.key + ' <= ' + caller(e.stack), (m.get(e.key + ' <= ' + caller(e.stack)) ?? 0) + 1);
    return Object.fromEntries([...m.entries()].sort());
  };
  return {
    writesAfterCleanupStart: window_.filter((e) => e.op === 'set').length,
    writesAfterClear: after.length,
    afterClearByKeyAndCaller: group(after),
    afterCleanupStartByKeyAndCaller: group(window_.filter((e) => e.op === 'set')),
    afterClearEvents: after.map((e) => ({ n: e.n, msAfterStart: e.t - start.t, key: e.key, value: e.value, stack: e.stack })),
  };
}

/** Call from test.afterEach: writes the JSON and prints the one-line summary. */
export async function finishStorageTrace(page: Page, testInfo: TestInfo, leftovers: LeftoverDump[] | null = null): Promise<void> {
  const events = traces.get(page);
  if (!STORAGE_TRACE || !events) return;
  const summary = summarize(events);
  // A leftover seen at the assertion: wait, then look again. Do the keys go away by themselves (cleanup was still running) or stay?
  let later: LeftoverDump[] | null = null;
  let lateEvents: Ev[] = [];
  if (leftovers && leftovers.length > 0 && summary !== null) {
    const before = events.length;
    await page.waitForTimeout(3_000);
    lateEvents = events.slice(before);
    later = await dumpLeftovers(page, 'x', 'x').catch(() => null);
  }
  const dir = process.env.TRACE_OUT ?? path.join('test-results', 'storage-trace');
  mkdirSync(dir, { recursive: true });
  const name = testInfo.titlePath.slice(-1)[0].slice(0, 40).replace(/\W+/g, '_') + '-L' + testInfo.line + '-' + testInfo.testId.slice(-8) + '-r' + testInfo.repeatEachIndex;
  writeFileSync(path.join(dir, name + '.json'), JSON.stringify({ title: testInfo.title, status: testInfo.status, summary, leftovers, leftoversAfter3s: later, eventsAfterAssertion: lateEvents, events }, null, 1));
  console.log('[TRACE-SUMMARY] ' + JSON.stringify({ test: name, status: testInfo.status, ...(summary ? { writesAfterCleanupStart: summary.writesAfterCleanupStart, writesAfterClear: summary.writesAfterClear, byKeyAndCaller: summary.afterClearByKeyAndCaller } : { noSignOut: true }), leftoverKeys: leftovers?.map((l) => l.key), leftoverKeysAfter3s: later?.map((l) => l.key), ownerIsA: leftovers?.some((l) => l.key.endsWith('studio-owner.v1') && l.hasUserA), markerInLeftovers: leftovers?.some((l) => l.hasMarker) }));
}
