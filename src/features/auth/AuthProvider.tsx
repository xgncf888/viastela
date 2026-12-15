import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { router } from 'expo-router';

import {
  finishInterruptedSignOut,
  isLocalOnlySession,
  readSawCloudSession,
  rememberCloudSession,
  retrySignOutCleanup,
  signOutUiState,
  subscribeAuth,
  subscribeSessionExpired,
  subscribeSignOutUi,
  takeExplicitLeave,
  writeHoldApp,
  type AuthSession,
  type SignOutUiState,
} from '@/data/auth';
import { SignOutStartupScreen } from '@/features/auth/SignOutFailed';
import { InteractionLockProvider } from '@/ui/interaction-lock';
import { showToast } from '@/ui/toast';

/** Hazel: a start-up cleanup that finishes inside this shows nothing at all. */
const STARTUP_QUIET_MS = 300;
type StartupPhase = 'checking' | 'slow' | 'failed' | 'done';

type AuthContextValue = {
  ready: boolean;
  session: AuthSession | null;
  /** Stay on the app after the cloud session disappears so unsaved rows remain. */
  holdApp: boolean;
  needsReauth: boolean;
  /**
   * The person tapped 「重新登录」. The root guard keeps them on `/login` until a completed sign-in;
   * a token refresh of the old in-memory session does not end it.
   */
  reauthRequested: boolean;
  requestLogin: () => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [ready, setReady] = useState(false);
  const [holdApp, setHoldApp] = useState(false);
  const [needsReauth, setNeedsReauth] = useState(false);
  const [reauthRequested, setReauthRequested] = useState(false);
  const sessionRef = useRef<AuthSession | null>(null);
  const needsReauthRef = useRef(false);
  const reauthRequestedRef = useRef(false);
  const [startup, setStartup] = useState<StartupPhase>('checking');
  const [startupRetrying, setStartupRetrying] = useState(false);
  const [signOutUi, setSignOutUi] = useState<SignOutUiState>(signOutUiState);

  useEffect(() => subscribeSignOutUi(() => setSignOutUi(signOutUiState())), []);

  // App start: an interrupted sign-out is finished before anything renders (local mode too).
  useEffect(() => {
    let alive = true;
    const quiet = setTimeout(() => {
      if (alive) setStartup((phase) => (phase === 'checking' ? 'slow' : phase));
    }, STARTUP_QUIET_MS);
    void finishInterruptedSignOut().then((result) => {
      clearTimeout(quiet);
      if (alive) setStartup(result === 'failed' ? 'failed' : 'done');
    });
    return () => {
      alive = false;
      clearTimeout(quiet);
    };
  }, []);

  const retryStartup = useMemo(
    () => () => {
      setStartupRetrying(true);
      void retrySignOutCleanup()
        .then(() => setStartup('done'))
        .catch(() => setStartup('failed'))
        .finally(() => setStartupRetrying(false));
    },
    [],
  );

  useEffect(
    () =>
      subscribeSessionExpired(() => {
        needsReauthRef.current = true;
        setNeedsReauth(true);
      }),
    [],
  );

  useEffect(() => {
    // Nothing subscribes (no session read, no sync, no push) until the start-up cleanup has finished.
    if (startup !== 'done') return undefined;
    const fallbackTimer = setTimeout(() => {
      setReady(true);
    }, 2500);
    const unsub = subscribeAuth((next, meta) => {
      clearTimeout(fallbackTimer);
      setReady(true);
      if (next && !isLocalOnlySession(next)) {
        const fresh = meta?.fresh === true;
        const current = sessionRef.current;
        const sameUser = current !== null && current.userId === next.userId;
        // A re-emit of the session we already hold (TOKEN_REFRESHED, focus re-check) is not a sign-in.
        // It must not end 「重新登录」, clear the expired banner, or touch session state.
        if (!fresh && (sameUser || reauthRequestedRef.current)) {
          if (sameUser && !reauthRequestedRef.current && !needsReauthRef.current && current?.email !== next.email) {
            sessionRef.current = next;
            setSession(next);
          }
          return;
        }
        rememberCloudSession();
        writeHoldApp(false);
        needsReauthRef.current = false;
        reauthRequestedRef.current = false;
        sessionRef.current = next;
        setNeedsReauth(false);
        setReauthRequested(false);
        setSession(next);
        setHoldApp(false);
        return;
      }
      const explicit = takeExplicitLeave();
      const nextHold = !explicit && readSawCloudSession();
      writeHoldApp(nextHold);
      sessionRef.current = next;
      setSession(next);
      setHoldApp(nextHold);
      if (nextHold && !reauthRequestedRef.current) {
        setTimeout(() => {
          if (typeof window !== 'undefined' && window.location.pathname.startsWith('/login')) {
            router.replace('/');
          }
        }, 50);
      }
    });
    return () => {
      clearTimeout(fallbackTimer);
      unsub();
    };
  }, [startup]);

  const requestLogin = useMemo(() => {
    return () => {
      // Session state is left alone: the root guard sends the person to /login while this is set.
      reauthRequestedRef.current = true;
      setReauthRequested(true);
      // An expired session, not a chosen 退出登录: /login says so (the notice) and offers no 「返回」.
      router.push('/login?reason=expired');
    };
  }, []);

  const value = useMemo(
    () => ({ ready, session, holdApp, needsReauth, reauthRequested, requestLogin }),
    [ready, session, holdApp, needsReauth, reauthRequested, requestLogin],
  );
  if (startup !== 'done') {
    return <SignOutStartupScreen phase={startup} retrying={startupRetrying} onRetry={retryStartup} />;
  }
  return (
    <AuthContext.Provider value={value}>
      {/* Signing out: every button is disabled from the tap; no way back to the leaving account. */}
      <InteractionLockProvider value={signOutUi !== 'idle'}>
        <LocalModeToast session={session} />
        {children}
      </InteractionLockProvider>
    </AuthContext.Provider>
  );
}

function LocalModeToast({ session }: { session: AuthSession | null }) {
  const announced = useRef<string | null>(null);
  useEffect(() => {
    if (!session || !isLocalOnlySession(session) || announced.current === session.userId) return;
    announced.current = session.userId;
    showToast({ text: '数据只存在这台设备上' });
  }, [session]);
  return null;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}
