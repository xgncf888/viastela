import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { router } from 'expo-router';

import { isLocalOnlySession, readSawCloudSession, rememberCloudSession, subscribeAuth, subscribeSessionExpired, takeExplicitLeave, writeHoldApp, type AuthSession } from '@/data/auth';
import { showToast } from '@/ui/toast';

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

  useEffect(
    () =>
      subscribeSessionExpired(() => {
        needsReauthRef.current = true;
        setNeedsReauth(true);
      }),
    [],
  );

  useEffect(() => {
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
  }, []);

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
  return (
    <AuthContext.Provider value={value}>
      <LocalModeToast session={session} />
      {children}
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
