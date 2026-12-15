import { ActivityIndicator } from 'react-native';

import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { InteractionLockProvider } from '@/ui/interaction-lock';
import { Center, Stack } from '@/ui/layout';
import { Screen } from '@/ui/Screen';
import { Text } from '@/ui/Text';
import { useTheme } from '@/ui/ThemeProvider';
import { useI18n } from '@/ui/use-i18n';

/** Hazel: one sentence for every place a sign-out cleanup failed (Me page, the dialog, the start-up retry). */
export const SIGN_OUT_FAILED_ZH = '退出还没完成，这台设备上的数据没清理干净，请重试。';
export const SIGN_OUT_FAILED_EN = "Sign-out isn't finished. Data on this device hasn't been fully cleared. Please try again.";
export const SIGN_OUT_LEAVING_ZH = '正在退出…';
export const SIGN_OUT_LEAVING_EN = 'Signing out…';

/**
 * The failed sign-out: the existing error state (muted line, one secondary 「重试」, no danger colour, no cancel).
 * Every other button stays locked; only this 「重试」 is exempt.
 */
export function SignOutFailedNotice({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <InteractionLockProvider value={false}>
      <Stack gap="sm">
        <Text variant="muted" role="alert">
          {t(SIGN_OUT_FAILED_ZH, SIGN_OUT_FAILED_EN)}
        </Text>
        <Button label={t('重试', 'Retry')} variant="secondary" loading={retrying} onPress={onRetry} />
      </Stack>
    </InteractionLockProvider>
  );
}

/**
 * App start found an unfinished sign-out (Hazel): nothing for the first 300 ms, then a full screen with only the
 * loading indicator and one muted caption; on failure the same spot shows the error state. No header, no tab bar,
 * nothing of any account.
 */
export function SignOutStartupScreen({
  phase,
  retrying,
  onRetry,
}: {
  phase: 'checking' | 'slow' | 'failed';
  retrying: boolean;
  onRetry: () => void;
}) {
  const theme = useTheme();
  const { t } = useI18n();
  return (
    <Screen>
      {phase === 'checking' ? null : (
        <Center gap="md">
          {phase === 'slow' ? (
            <Stack gap="sm">
              <ActivityIndicator color={theme.color.muted} accessibilityLabel={t('正在完成上次的退出…', 'Finishing your last sign-out…')} />
              <Text variant="caption" tone="muted" role="status">
                {t('正在完成上次的退出…', 'Finishing your last sign-out…')}
              </Text>
            </Stack>
          ) : (
            <Card>
              <SignOutFailedNotice retrying={retrying} onRetry={onRetry} />
            </Card>
          )}
        </Center>
      )}
    </Screen>
  );
}
