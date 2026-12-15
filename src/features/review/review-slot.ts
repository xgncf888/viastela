import type { ComponentType, ReactNode } from 'react';

export type ReviewSubtitle = {
  failed?: boolean;
  refreshing?: boolean;
  /** Plain explanation under the chips. Wraps instead of being cut to one line. */
  description?: string | null;
  timeZone: string;
  onRetry: () => void;
};

/**
 * What the /review page hands to the trend and timeline screens it hosts. Absent on /trend and /timeline,
 * so those pages render exactly as before. Type only: no runtime import crosses into either route chunk.
 */
export type ReviewSlot = {
  /** Page title and the segmented switch, rendered above the screen's own header. */
  top: ReactNode;
  /**
   * Replaces the screen's own ScreenHeader (big title plus one fixed subtitle line). The page title and the
   * chips in `top` already name the view, so only the description (which may wrap) and the refresh status stay.
   */
  Header: ComponentType<ReviewSubtitle>;
  /** First-load text. */
  loading: ReactNode;
  /** Empty state. The timeline passes its "write a journal" action. */
  empty: (onCreate: () => void) => ReactNode;
};
