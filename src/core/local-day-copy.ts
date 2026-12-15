/**
 * Locale-aware wording on top of core/local-day. local-day.ts is mirrored byte for byte into the Edge
 * functions (check-shared-copies), so its Chinese-only labels stay there; screens that must follow the
 * language switch import these instead.
 */
import { tr } from './i18n';
import {
  computeLocalDay,
  formatMonthDay as formatMonthDayZh,
  headerAccountingLabel as headerAccountingLabelZh,
  isBeforeDaySwitch,
  weekdayLabel as weekdayLabelZh,
  DEFAULT_DAY_SWITCH,
} from './local-day';

const WEEKDAYS_EN = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function formatMonthDay(localDay: string): string {
  const [, month, day] = localDay.split('-').map(Number);
  return tr(formatMonthDayZh(localDay), MONTHS_EN[month - 1] + ' ' + day);
}

export function weekdayLabel(localDay: string): string {
  const [year, month, day] = localDay.split('-').map(Number);
  const index = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return tr(weekdayLabelZh(localDay), WEEKDAYS_EN[index]);
}

export function headerAccountingLabel(
  instant: Date,
  timeZone: string,
  daySwitch: string = DEFAULT_DAY_SWITCH,
): string | null {
  if (!isBeforeDaySwitch(instant, timeZone, daySwitch)) return null;
  const zh = headerAccountingLabelZh(instant, timeZone, daySwitch);
  return tr(zh ?? '', 'Logged to ' + formatMonthDay(computeLocalDay(instant, timeZone, daySwitch)));
}

export function saveToastMessage(instant: Date, timeZone: string, daySwitch: string = DEFAULT_DAY_SWITCH): string {
  return headerAccountingLabel(instant, timeZone, daySwitch) ?? tr('已记录', 'Logged');
}

export function sheetAccountingHint(
  instant: Date,
  timeZone: string,
  daySwitch: string = DEFAULT_DAY_SWITCH,
): string | null {
  if (!isBeforeDaySwitch(instant, timeZone, daySwitch)) return null;
  const day = formatMonthDay(computeLocalDay(instant, timeZone, daySwitch));
  return tr('将记入 ' + day, 'Will log to ' + day);
}
