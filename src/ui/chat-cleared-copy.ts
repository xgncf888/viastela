import { KEEP_LATEST } from '@/core/studio-merge';

/**
 * Wording of the note at the top of the chat list once older messages were cleared. All of it lives here so the
 * copy can be changed in one place (Hazel owns the wording). zh is the app's UI copy; en is for the English locale.
 * N is the number this device cleared; when it is not known the second pair is used.
 */
export const CHAT_CLEARED_NOTE_COPY = {
  withCount: {
    zh: (n: number) => `本设备已清理更早的 ${n} 条消息，只保留最近 ${KEEP_LATEST} 条。`,
    en: (n: number) =>
      `Cleared ${n} older ${n === 1 ? 'message' : 'messages'} on this device. Only the latest ${KEEP_LATEST} are kept.`,
  },
  withoutCount: {
    zh: `更早的消息已清理，只保留最近 ${KEEP_LATEST} 条。`,
    en: `Older messages were cleared. Only the latest ${KEEP_LATEST} are kept.`,
  },
} as const;

/** The note text, or the unknown-count wording when `count` is null. */
export function chatClearedNoteText(count: number | null, locale: 'zh' | 'en'): string {
  if (count === null) return CHAT_CLEARED_NOTE_COPY.withoutCount[locale];
  return CHAT_CLEARED_NOTE_COPY.withCount[locale](count);
}
