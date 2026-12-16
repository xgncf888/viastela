import { useEffect, type ReactNode } from 'react';
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from 'react-native';

import { tr } from '@/core/i18n';
import { formatQuoteClock } from '@/core/quote-label';

import { Text } from './Text';
import { theme } from './theme';

export const REFRESHING_TEXT = '正在更新…';
export const REFRESH_FAILED_TEXT = '更新失败';
export const REFRESH_RETRY_LABEL = '重试';
export const REFRESH_CACHED_PREFIX = '行情更新于';

/** User-timezone clock. Invalid timestamps return null so the plain retry line stays. */
export function cachedQuoteClock(asOf: string | null | undefined, timeZone: string): string | null {
  if (!asOf || Number.isNaN(new Date(asOf).getTime())) return null;
  return formatQuoteClock(asOf, timeZone);
}

const failedText = () => tr(REFRESH_FAILED_TEXT, 'Update failed');
const retryLabel = () => tr(REFRESH_RETRY_LABEL, 'Retry');
const cachedPrefix = () => tr(REFRESH_CACHED_PREFIX, 'Prices updated');

export function refreshFailedText(cachedAt: string | null | undefined, timeZone: string): string {
  const clock = cachedQuoteClock(cachedAt, timeZone);
  if (clock) return `${failedText()} · ${cachedPrefix()} ${clock} · ${retryLabel()}`;
  return `${failedText()} · ${retryLabel()}`;
}

/**
 * Background refresh line. Idle can show the caller's own "更新于" text.
 * "正在更新…" is not announced. "更新失败" is announced once.
 */
export function RefreshStatus({
  status,
  onRetry,
  idle = null,
  cachedAt = null,
  timeZone,
}: {
  status: 'idle' | 'refreshing' | 'failed';
  onRetry: () => void;
  idle?: ReactNode;
  /** ISO time of the last cached quote. */
  cachedAt?: string | null;
  /** Profile timezone. The cached clock is formatted with this, not the device zone. */
  timeZone: string;
}) {
  useEffect(() => {
    if (status !== 'failed' || Platform.OS !== 'ios') return undefined;
    AccessibilityInfo.announceForAccessibility(failedText());
    return undefined;
  }, [status]);

  const clock = cachedQuoteClock(cachedAt, timeZone);
  const lead = clock ? `${failedText()} · ${cachedPrefix()} ${clock} · ` : `${failedText()} · `;
  return (
    <View style={styles.slot}>
      {status === 'idle' ? (
        idle
      ) : status === 'refreshing' ? (
        <Text variant="muted" numberOfLines={1} accessibilityLiveRegion="none" style={styles.slotText}>
          {tr(REFRESHING_TEXT, 'Updating…')}
        </Text>
      ) : (
        <View
          accessibilityLiveRegion={Platform.OS === 'android' ? 'polite' : undefined}
          role={Platform.OS === 'web' ? 'status' : undefined}
          style={styles.row}
        >
          <Text variant="muted" tone="warning" numberOfLines={1} style={[styles.lead, styles.slotText]}>
            {lead}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={retryLabel()}
            onPress={onRetry}
            style={styles.retry}
          >
            <Text variant="muted" tone="accent" style={styles.slotText}>
              {retryLabel()}
            </Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

/** How far the 44px target hangs out of the caption line without growing it. */
const retryBleed = (theme.layout.control - theme.lineHeight.sm) / 2;

const styles = StyleSheet.create({
  /** The caption line. The retry target hangs outside it; the line itself stays this tall. */
  slot: {
    height: theme.lineHeight.sm,
    justifyContent: 'center',
    overflow: 'visible',
  },
  slotText: {
    lineHeight: theme.lineHeight.sm,
  },
  row: {
    alignItems: 'center',
    alignSelf: 'stretch',
    flexDirection: 'row',
    flexWrap: 'nowrap',
    maxWidth: '100%',
  },
  /** Shrink before the retry target, and ellipsize instead of wrapping. */
  lead: {
    flexShrink: 1,
    minWidth: 0,
  },
  retry: {
    alignItems: 'flex-start',
    justifyContent: 'center',
    // The lead ends in a normal space after "·", which a block does not draw. This puts that space back.
    paddingLeft: theme.space.xs,
    marginVertical: -retryBleed,
    minHeight: theme.layout.control,
    minWidth: theme.layout.control,
  },
});
