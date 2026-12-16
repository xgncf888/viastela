import { describe, expect, it } from '@jest/globals';

import {
  CAPSULE_MAX,
  CHAT_MAX,
  clampToLimit,
  counterLabel,
  counterThreshold,
  countCodePoints,
} from './input-limits';

describe('limits', () => {
  it('has the agreed values', () => {
    expect(CHAT_MAX).toBe(500);
    expect(CAPSULE_MAX).toBe(2000);
    expect(counterThreshold(CHAT_MAX)).toBe(400);
    expect(counterThreshold(CAPSULE_MAX)).toBe(1600);
  });
});

describe('countCodePoints', () => {
  it('counts code points, not UTF-16 units', () => {
    expect(countCodePoints('')).toBe(0);
    expect(countCodePoints('abc')).toBe(3);
    expect(countCodePoints('星途')).toBe(2);
    expect(countCodePoints('😀')).toBe(1);
    expect('😀'.length).toBe(2);
    expect(countCodePoints('a😀b')).toBe(3);
  });

  it('counts each part of a combined emoji (grapheme cut is a backlog item)', () => {
    // man + ZWJ + woman + ZWJ + girl = 5 code points, one glyph
    expect(countCodePoints('👨\u200d👩\u200d👧')).toBe(5);
  });
});

describe('clampToLimit', () => {
  it('leaves text at or under the limit untouched', () => {
    expect(clampToLimit('abc', 5)).toBe('abc');
    expect(clampToLimit('abcde', 5)).toBe('abcde');
    expect(clampToLimit('', 5)).toBe('');
  });

  it('cuts a pasted over-long text to exactly the limit', () => {
    const pasted = '字'.repeat(CHAT_MAX + 120);
    const out = clampToLimit(pasted, CHAT_MAX);
    expect(countCodePoints(out)).toBe(CHAT_MAX);
    expect(pasted.startsWith(out)).toBe(true);
    expect(countCodePoints(clampToLimit('x'.repeat(5000), CAPSULE_MAX))).toBe(CAPSULE_MAX);
  });

  it('keeps one emoji pasted at position 499 (count 500) and cuts the rest', () => {
    const base = 'a'.repeat(CHAT_MAX - 1);
    const one = clampToLimit(base + '😀', CHAT_MAX);
    expect(one).toBe(base + '😀');
    expect(countCodePoints(one)).toBe(CHAT_MAX);
    const two = clampToLimit(base + '😀😀', CHAT_MAX);
    expect(countCodePoints(two)).toBe(CHAT_MAX);
    expect(two).toBe(base + '😀');
  });

  it('counts emoji already in the text before the cut', () => {
    const text = '😀'.repeat(CHAT_MAX + 10);
    const out = clampToLimit(text, CHAT_MAX);
    expect(countCodePoints(out)).toBe(CHAT_MAX);
    expect(out.length).toBe(CHAT_MAX * 2);
  });

  it('never leaves half a surrogate pair', () => {
    const out = clampToLimit('a😀b', 2);
    expect(out).toBe('a😀');
    expect(/[\ud800-\udbff](?![\udc00-\udfff])/.test(out)).toBe(false);
  });

  it('is idempotent', () => {
    const once = clampToLimit('😀'.repeat(900), CHAT_MAX);
    expect(clampToLimit(once, CHAT_MAX)).toBe(once);
  });
});

describe('counterLabel', () => {
  it('is hidden below 80%', () => {
    expect(counterLabel('', CHAT_MAX)).toBeNull();
    expect(counterLabel('a'.repeat(399), CHAT_MAX)).toBeNull();
    expect(counterLabel('a'.repeat(1599), CAPSULE_MAX)).toBeNull();
  });

  it('shows N/500 from 400 and N/2000 from 1600', () => {
    expect(counterLabel('a'.repeat(400), CHAT_MAX)).toBe('400/500');
    expect(counterLabel('a'.repeat(420), CHAT_MAX)).toBe('420/500');
    expect(counterLabel('a'.repeat(1600), CAPSULE_MAX)).toBe('1600/2000');
  });

  it('counts code points', () => {
    expect(counterLabel('😀'.repeat(400), CHAT_MAX)).toBe('400/500');
  });

  it('stays at the limit and never exceeds it', () => {
    expect(counterLabel('a'.repeat(500), CHAT_MAX)).toBe('500/500');
    // Old over-long data may sit in a box: the label is capped, not red, not 612/500.
    expect(counterLabel('a'.repeat(612), CHAT_MAX)).toBe('500/500');
  });
});
