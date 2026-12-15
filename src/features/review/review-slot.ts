import type { ReactNode } from 'react';

/**
 * What the /review page hands to the trend and timeline screens it hosts. Absent on /trend and /timeline,
 * so those pages render exactly as before. Type only: no runtime import crosses into either route chunk.
 */
export type ReviewSlot = {
  /** Page title and the segmented switch, rendered above the screen's own header. */
  top: ReactNode;
  /** First-load text. */
  loading: ReactNode;
  /** Empty state. The timeline passes its "write a journal" action. */
  empty: (onCreate: () => void) => ReactNode;
};
