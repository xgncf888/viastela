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
 */
import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useState,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from 'react';

import { Button } from '@/ui/Button';
import { Card } from '@/ui/Card';
import { Stack } from '@/ui/layout';
import { Text } from '@/ui/Text';
import { useI18n } from '@/ui/use-i18n';
import { StudioLoadingFallback } from '@/ui/WorkbenchPills';

type StudioModule = typeof import('@/features/studio');

type Frame = ComponentType<{ children: ReactNode }>;
type BoundaryProps = { silent: boolean; frame?: Frame; onRetry: () => void; children: ReactNode };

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
    return Frame ? <Frame>{card}</Frame> : card;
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
 * `pick` chooses the export. Use the result like any component, inside the screen's own Suspense (its
 * fallback shows during the first load).
 */
export function lazyStudio<P extends object>(
  pick: (mod: StudioModule) => ComponentType<P>,
  options: { silent?: boolean; frame?: Frame } = {},
): ComponentType<P> {
  const silent = options.silent === true;
  const Frame = options.frame;
  const loadingCard = Frame ? (
    <Frame>
      <StudioLoadingFallback />
    </Frame>
  ) : (
    <StudioLoadingFallback />
  );
  const retryFallback = silent ? null : loadingCard;
  const make = () =>
    lazy(() => import('@/features/studio').then((mod) => ({ default: pick(mod) as ComponentType<Record<string, unknown>> })));
  let Inner = make();

  function StudioSlot(props: P) {
    const [attempt, setAttempt] = useState(0);
    const retry = useCallback(() => {
      Inner = make();
      setAttempt((count) => count + 1);
    }, []);
    const content = <Inner {...(props as Record<string, unknown>)} />;
    return (
      <StudioBoundary key={attempt} silent={silent} frame={Frame} onRetry={retry}>
        {attempt === 0 ? content : <Suspense fallback={retryFallback}>{content}</Suspense>}
      </StudioBoundary>
    );
  }
  return StudioSlot;
}
