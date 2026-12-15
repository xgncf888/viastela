import { afterEach, describe, expect, jest, test } from '@jest/globals';

import { LOCAL_OFFLINE_EMAIL, LOCAL_OFFLINE_USER_ID } from '@/core/local-session';

import {
  getFailedStudioOwnerCheck,
  isStudioOwnerCheckFailed,
  isStudioOwnerGateOpen,
  retryStudioOwnerCheck,
  setConfirmedStudioOwner,
  setStudioOwnerCheckFailed,
} from './studio-owner-gate';
import { STUDIO_LOCAL_OWNER } from './studio-storage-keys';

// Hoisted above the imports by babel-jest.
jest.mock('@/config/env', () => {
  const actual = jest.requireActual<typeof import('@/config/env')>('@/config/env');
  return { ...actual, isSupabaseConfigured: () => true };
});

describe('studio owner gate', () => {
  afterEach(() => {
    setConfirmedStudioOwner(null);
    setStudioOwnerCheckFailed(null);
  });

  test('a signed-in account waits until its own id is confirmed', () => {
    const b = { userId: 'user-b', email: 'b@example.com' };
    expect(isStudioOwnerGateOpen(b)).toBe(false);
    setConfirmedStudioOwner('user-a');
    expect(isStudioOwnerGateOpen(b)).toBe(false);
    setConfirmedStudioOwner('user-b');
    expect(isStudioOwnerGateOpen(b)).toBe(true);
  });

  test('no session (signed out, local data) is never gated', () => {
    expect(isStudioOwnerGateOpen(null)).toBe(true);
  });

  test('a failed check keeps the gate closed and is reported for that session only; retry clears it', () => {
    const b = { userId: 'user-b', email: 'b@example.com' };
    setStudioOwnerCheckFailed('user-b');
    expect(isStudioOwnerGateOpen(b)).toBe(false);
    expect(isStudioOwnerCheckFailed(b)).toBe(true);
    expect(isStudioOwnerCheckFailed({ userId: 'user-c', email: 'c@example.com' })).toBe(false);
    retryStudioOwnerCheck();
    expect(getFailedStudioOwnerCheck()).toBeNull();
    setStudioOwnerCheckFailed('user-b');
    setConfirmedStudioOwner('user-b');
    expect(getFailedStudioOwnerCheck()).toBeNull();
    expect(isStudioOwnerGateOpen(b)).toBe(true);
  });

  test('the local-mode session waits for owner = local, not for its session id', () => {
    const local = { userId: LOCAL_OFFLINE_USER_ID, email: LOCAL_OFFLINE_EMAIL };
    expect(isStudioOwnerGateOpen(local)).toBe(false);
    setConfirmedStudioOwner(local.userId);
    expect(isStudioOwnerGateOpen(local)).toBe(false);
    setConfirmedStudioOwner(STUDIO_LOCAL_OWNER);
    expect(isStudioOwnerGateOpen(local)).toBe(true);
  });
});
