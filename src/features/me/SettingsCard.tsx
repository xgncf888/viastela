import { StyleSheet, View } from 'react-native';

import { Card } from '@/ui/Card';
import { Chip } from '@/ui/Chip';
import { ChipGroup } from '@/ui/ChipGroup';
import { Stack } from '@/ui/layout';
import { Text } from '@/ui/Text';
import { theme } from '@/ui/theme';
import { useTheme } from '@/ui/ThemeProvider';
import { useI18n } from '@/ui/use-i18n';

/**
 * 「我的 › 设置」: the only on-screen place to switch theme and language.
 * Same state and storage keys as before (`useTheme` / `useI18n`); ⌘T, ⌥L and the ⌘P commands still work.
 * Switching applies at once, with no toast and no confirm button.
 */
export function SettingsCard() {
  const { scheme, setThemeScheme } = useTheme();
  const { locale, setLocale, t } = useI18n();
  return (
    <Card>
      <Stack gap="xs">
        <Text variant="heading">{t('设置', 'Settings')}</Text>
        <View style={styles.row}>
          <Text variant="body">{t('外观', 'Appearance')}</Text>
          <ChipGroup segmented>
            <Chip label={t('暖纸', 'Warm')} selected={scheme === 'light'} onPress={() => setThemeScheme('light')} />
            <Chip label={t('暗金', 'Gold')} selected={scheme === 'dark'} onPress={() => setThemeScheme('dark')} />
          </ChipGroup>
        </View>
        <View style={styles.row}>
          <Text variant="body">{t('语言', 'Language')}</Text>
          <ChipGroup segmented>
            <Chip label="中文" selected={locale === 'zh'} onPress={() => setLocale('zh')} />
            <Chip label="English" selected={locale === 'en'} onPress={() => setLocale('en')} />
          </ChipGroup>
        </View>
      </Stack>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: {
    minHeight: theme.layout.row,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: theme.space.sm,
  },
});
