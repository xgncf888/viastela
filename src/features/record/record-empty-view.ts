export type RecordEmptyView = 'wait' | 'error' | 'empty' | 'today-empty' | 'none';

/**
 * Loading and a failed load are never empty (Hazel rule 4). `ready` is already true after a failed first load,
 * so the error check comes first. 'empty' means no record of this kind at all; 'today-empty' means there are older
 * ones but none today, which is only one line of grey text.
 */
export function recordEmptyView(input: {
  ready: boolean;
  loadError: string | null;
  totalCount: number;
  todayCount: number;
}): RecordEmptyView {
  if (!input.ready) return 'wait';
  if (input.loadError !== null) return 'error';
  if (input.totalCount === 0) return 'empty';
  if (input.todayCount === 0) return 'today-empty';
  return 'none';
}
