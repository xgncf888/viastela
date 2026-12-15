/**
 * The only way a screen reaches Studio code at run time: one door, `import('@/features/studio')`, wrapped
 * so a chunk that fails to download costs the Studio area and nothing else. The tab bar, Today, 「我的」 and
 * 「退出登录」 keep working, and sign-out does not depend on this file (see data/studio-sign-out-hook.ts).
 *
 * - `silent` slots have no UI of their own (sync bridge, overlays): a failure renders nothing.
 * - the others show a shared Card (inside `frame` on a full page) with one line and a secondary 「重试」. No toast, no dialog, no automatic retry.
 *   Retry builds a fresh lazy component (React caches a failed one) and shows the loading card meanwhile.
 *
 * Not a global error boundary: it only catches what its own lazy component throws.
 *
 * Owner gate (studio-owner-gate.ts): with a signed-in account (or local mode), a slot renders its Studio component
 * only once the device's Studio data is confirmed to be this session's. Until then a `silent` slot renders nothing
 * and a page shows its frame with its full header (studio-page-headers.ts), plus the same delayed loading card as a
 * chunk download; if the check fails, Studio's error state with 「重试」. The sync bridge (`ownerGate: false`) runs
 * the check, so it is the one slot not gated.
 */
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { View } from 'react-native';

import {
  getConfirmedStudioOwner,
  getFailedStudioOwnerCheck,
  getHeldStudioOwnerCheck,
  isStudioOwnerCheckFailed,
  isStudioOwnerHeld,
  isStudioOwnerGateOpen,
  retryStudioOwnerCheck,
  subscribeStudioOwnerGate,
} from '@/data/studio-owner-gate';
import { useAuth } from '@/features/auth/AuthProvider';
import type { StudioPageHeader } from '@/features/shell/studio-page-headers';
import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { EmptyState } from '@/ui/EmptyState';
import { Callout, Stack } from '@/ui/layout';
import { Text } from '@/ui/Text';
import { useI18n } from '@/ui/use-i18n';
import { STUDIO_LOADING_DELAY_MS, StudioLoadingFallback } from '@/ui/WorkbenchPills';

type StudioModule = typeof import('@/features/studio');

type Frame = ComponentType<{ children: ReactNode; header?: StudioPageHeader }>;

/** The owner check is a local read; the loading card shows only if it takes longer than this (same as a chunk load). */
export const OWNER_GATE_LOADING_DELAY_MS = STUDIO_LOADING_DELAY_MS;

/** Whether this session's Studio data is confirmed (see studio-owner-gate.ts); for UI outside the Studio chunk. */
export function useStudioOwnerGateOpen(): boolean {
  const { session } = useAuth();
  const confirmed = useSyncExternalStore(subscribeStudioOwnerGate, getConfirmedStudioOwner, getConfirmedStudioOwner);
  return isStudioOwnerGateOpen(session, confirmed);
}

function useStudioOwnerCheckFailed(): boolean {
  const { session } = useAuth();
  const failed = useSyncExternalStore(subscribeStudioOwnerGate, getFailedStudioOwnerCheck, getFailedStudioOwnerCheck);
  return isStudioOwnerCheckFailed(session, failed);
}

function useStudioOwnerHeld(): boolean {
  const { session } = useAuth();
  const held = useSyncExternalStore(subscribeStudioOwnerGate, getHeldStudioOwnerCheck, getHeldStudioOwnerCheck);
  return isStudioOwnerHeld(session, held);
}

type BoundaryProps = { silent: boolean; frame?: Frame; header?: StudioPageHeader; onRetry: () => void; children: ReactNode };

class StudioBoundary extends Component<BoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // Kept for the console; the person gets the card below.
    console.warn('Studio did not load', error.message, info.componentStack);
  }

  render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    if (this.props.silent) return null;
    const Frame = this.props.frame;
    const card = <StudioLoadFailed onRetry={this.props.onRetry} />;
    return Frame ? <Frame header={this.props.header}>{card}</Frame> : card;
  }
}

export function StudioLoadFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <Card>
      <Stack gap="sm">
        <Text variant="muted">
          {t('工作室没加载出来，记录和其他功能不受影响。', "Studio didn't load. Logging and everything else still work.")}
        </Text>
        <Button label={t('重试', 'Retry')} variant="secondary" onPress={onRetry} />
      </Stack>
    </Card>
  );
}

/**
 * The owner check could not set this device's unowned data aside safely (studio-sync.ts): nothing is shown, reset or
 * pushed. The app's usual error state (LoadingRegion's Callout, no danger colour), one button that runs the check again.
 */
export function StudioOwnerCheckFailed({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <View accessibilityRole="alert">
      <Callout
        message={t(
          'Studio 暂时打不开。本地数据还没能安全备份，为了不丢数据先暂停在这里，其他功能不受影响。',
          "Studio can't open right now. Local data couldn't be safely set aside, so we paused to avoid losing anything. Everything else still works.",
        )}
        action={<Button label={t('重试', 'Try again')} variant="secondary" tone="accent" onPress={onRetry} />}
      />
    </View>
  );
}

/**
 * Local mode on a device whose Studio data belongs to an account (studio-sync.ts `held`): Studio stays closed, the
 * data is not shown and stays as the account left it. The app's empty state (Hazel): no button, nothing of the account.
 */
export function StudioHeldForAccount() {
  const { t } = useI18n();
  return (
    <EmptyState
      title={t(
        '这台设备上有某个账号的 Studio 数据，本地模式下不显示。登录该账号后可以继续使用。',
        "This device has Studio data from an account, so it's hidden in local mode. Sign in to that account to keep using it.",
      )}
    />
  );
}

/**
 * `pick` chooses the export. A page slot brings its own Suspense: while the chunk downloads it shows its frame and
 * header with the delayed loading card. A `silent` slot renders inside the screen's own Suspense the first time.
 */
export function lazyStudio<P extends object>(
  pick: (mod: StudioModule) => ComponentType<P>,
  options: {
    silent?: boolean;
    frame?: Frame;
    header?: StudioPageHeader;
    ownerGate?: boolean;
    /** A silent slot that sits above other content shows the delayed loading card while it waits, not nothing. */
    holdPlace?: boolean;
  } = {},
): ComponentType<P> {
  const silent = options.silent === true;
  const gated = options.ownerGate !== false;
  const Frame = options.frame;
  const header = options.header;
  const framed = (body: ReactNode) => (Frame ? <Frame header={header}>{body}</Frame> : body);
  const make = () =>
    lazy(() => import('@/features/studio').then((mod) => ({ default: pick(mod) as ComponentType<Record<string, unknown>> })));
  // A page waiting on the owner gate loads the same chunk for its owner check (and shows the card if it fails).
  const makeOwnerCheck = () => lazy(() => import('@/features/studio').then((mod) => ({ default: mod.StudioOwnerCheck })));
  let Inner = make();
  let OwnerCheck = makeOwnerCheck();

  function StudioSlot(props: P) {
    const [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => {
      Inner = make();
      OwnerCheck = makeOwnerCheck();
      setAttempt((count) => count + 1);
    }, [setAttempt]);
    const ownerOpen = useStudioOwnerGateOpen();
    const ownerFailed = useStudioOwnerCheckFailed();
    const ownerHeld = useStudioOwnerHeld();
    const waiting = gated && !ownerOpen;
    if (waiting) {
      if (ownerHeld) return silent ? null : framed(<StudioHeldForAccount />);
      if (silent) return options.holdPlace ? <StudioLoadingFallback /> : null;
      if (ownerFailed) return framed(<StudioOwnerCheckFailed onRetry={retryStudioOwnerCheck} />);
      const view = framed(<StudioLoadingFallback />);
      return (
        <StudioBoundary key={attempt} silent={false} frame={Frame} header={header} onRetry={retry}>
          <Suspense fallback={view}>
            <OwnerCheck />
            {view}
          </Suspense>
        </StudioBoundary>
      );
    }
    const content = <Inner {...(props as Record<string, unknown>)} />;
    if (silent) {
      return (
        <StudioBoundary key={attempt} silent frame={Frame} header={header} onRetry={retry}>
          {attempt === 0 ? content : <Suspense fallback={null}>{content}</Suspense>}
        </StudioBoundary>
      );
    }
    return (
      <StudioBoundary key={attempt} silent={false} frame={Frame} header={header} onRetry={retry}>
        <Suspense fallback={framed(<StudioLoadingFallback />)}>{content}</Suspense>
      </StudioBoundary>
    );
  }
  return StudioSlot;
}
