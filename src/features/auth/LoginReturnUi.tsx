/**
 * The parts of /login that only some visits need: the expired-session notice, the 「返回」 button and the
 * `?next=` return path. Loaded on demand (one chunk), so a plain first visit to /login does not download them.
 */
import { useEffect, type ReactElement } from 'react';
import { router } from 'expo-router';
import { useAuth } from '@/features/auth/AuthProvider';
import { StyleSheet, View } from 'react-native';

import { LOGIN_BACK_EN, LOGIN_BACK_ZH, LOGIN_EXPIRED_EN, LOGIN_EXPIRED_ZH } from '@/core/login-return';
import { clearReturnPath, peekReturnPath, rememberReturnPath } from '@/data/login-return';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Text } from '@/ui/Text';
import { theme } from '@/ui/theme';
import { useI18n } from '@/ui/use-i18n';

export { rememberReturnPath };

/** The remembered return path, used once. */
export function takeReturnPath(): string | null {
  const next = peekReturnPath();
  clearReturnPath();
  return next;
}

/** Muted, not danger: the person did nothing wrong. No promise about data. */
export function LoginExpiredNotice() {
  const { t } = useI18n();
  return (
    <Card>
      <Text variant="muted">{t(LOGIN_EXPIRED_ZH, LOGIN_EXPIRED_EN)}</Text>
    </Card>
  );
}

/** Ghost, top-left. Rendered after the form so Tab reaches it last. */
export function LoginBackButton() {
  const { t } = useI18n();
  // Mid re-login the screens under /login need a session: never offer to go back to them.
  if (useAuth().reauthRequested) return null;
  return (
    <View style={styles.back}>
      <Button label={t(LOGIN_BACK_ZH, LOGIN_BACK_EN)} variant="ghost" onPress={() => router.back()} />
    </View>
  );
}

/** A `?next=` (or a viastela:// deep link carrying it) is kept only if it is a safe in-app path. */
export function LoginNextParam({ next }: { next: string }) {
  useEffect(() => {
    rememberReturnPath(next);
  }, [next]);
  return null;
}

/** One lazy door for /login: the notice (top), or the 「返回」 button and the return path (after the form). */
export default function LoginReturnUi({ notice, back, next }: { notice?: boolean; back?: boolean; next?: string }): ReactElement | null {
  if (notice) return <LoginExpiredNotice />;
  return (
    <>
      {next ? <LoginNextParam next={next} /> : null}
      {back ? <LoginBackButton /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  back: { position: 'absolute', top: theme.space.sm, left: theme.space.sm },
});
