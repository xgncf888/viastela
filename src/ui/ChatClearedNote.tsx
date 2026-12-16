import { StyleSheet, View } from 'react-native';

import { chatClearedNoteText } from './chat-cleared-copy';
import { Text } from './Text';
import { theme } from './theme';
import { useTheme } from './ThemeProvider';
import { useI18n } from './use-i18n';

/**
 * First item of the chat list once older messages were cleared: centred, faint, small. No banner, toast, icon or
 * button, and no alert role (it is a note, not news). The caller shows it only after a real clear.
 */
export function ChatClearedNote({ count }: { count: number | null }) {
  const { color } = useTheme();
  const { isEn } = useI18n();
  return (
    <View testID="chat-cleared-note" style={styles.wrap}>
      <Text variant="caption" style={[styles.note, { color: color.textFaint }]}>
        {chatClearedNoteText(count, isEn ? 'en' : 'zh')}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    alignSelf: 'stretch',
    paddingHorizontal: theme.space.sm,
  },
  note: {
    textAlign: 'center',
  },
});
