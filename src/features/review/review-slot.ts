import type { ComponentType, ReactNode } from 'react';

export type ReviewView = 'trend' | 'timeline';

/** Which view the segmented switch shows and how to change it. */
export type ReviewNav = {
  view: ReviewView;
  onViewChange: (view: ReviewView) => void;
};

/** The hosted screen's background-refresh state. It is drawn at the right end of the segmented-switch row. */
export type ReviewStatus = {
  failed?: boolean;
  refreshing?: boolean;
  timeZone: string;
  onRetry: () => void;
};

/**
 * What the /review page hands to the trend and timeline screens it hosts. Absent on /trend and /timeline,
 * so those pages render exactly as before. Type only: no runtime import crosses into either route chunk.
 */
export type ReviewSlot = {
  nav: ReviewNav;
  /**
   * Page title and the segmented switch, with the refresh status at the right end of the switch row. It replaces the
   * screen's own ScreenHeader (big title plus one fixed subtitle line), so the status never takes the place of the
   * page's description and nothing below the switch moves when it appears.
   */
  Top: ComponentType<ReviewNav & ReviewStatus>;
  /** First-load text. */
  loading: ReactNode;
  /** Empty state. The timeline passes its "write a journal" action. */
  empty: (onCreate: () => void) => ReactNode;
};
