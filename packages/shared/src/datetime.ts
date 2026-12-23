const UTC_ISO_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;
const LOCAL_DATE_ONLY_REGEX = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface ParsedLocalDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

export function nowUtcIso(now: Date = new Date()): string {
  return now.toISOString();
}

export function isValidUtcIso(value: string): boolean {
  if (!UTC_ISO_REGEX.test(value)) {
    return false;
  }
  const parsed = Date.parse(value);
  return !Number.isNaN(parsed);
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

function daysInMonth(year: number, month: number): number {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
}

export function parseLocalDateOnly(value: string): ParsedLocalDate | null {
  const match = LOCAL_DATE_ONLY_REGEX.exec(value);
  if (!match) {
    return null;
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (year < 1970 || year > 2199 || month < 1 || month > 12) {
    return null;
  }
  if (day < 1 || day > daysInMonth(year, month)) {
    return null;
  }
  return { year, month, day };
}

export function isValidLocalDateOnly(value: string): boolean {
  return parseLocalDateOnly(value) !== null;
}

/**
 * Formats a Date into local calendar YYYY-MM-DD using local timezone components,
 * avoiding the off-by-one-day bug caused by `.toISOString().slice(0, 10)`.
 */
export function formatLocalDateOnly(date: Date = new Date()): string {
  const year = date.getFullYear().toString().padStart(4, '0');
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  const day = date.getDate().toString().padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Computes exact signed calendar days from `fromDateOnly` to `toDateOnly`
 * (`to - from`) immune to local Daylight Saving Time 23h/25h transitions.
 */
export function diffCalendarDays(fromDateOnly: string, toDateOnly: string): number {
  const from = parseLocalDateOnly(fromDateOnly);
  const to = parseLocalDateOnly(toDateOnly);
  if (!from || !to) {
    throw new Error(`Invalid date-only operands: "${fromDateOnly}", "${toDateOnly}"`);
  }
  const fromUtcMidnight = Date.UTC(from.year, from.month - 1, from.day);
  const toUtcMidnight = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toUtcMidnight - fromUtcMidnight) / 86_400_000);
}

/**
 * Formats a stored `YYYY-MM-DD` date string for human display without
 * shifting across timezone boundaries.
 */
export function formatHumanDateOnly(
  dateOnly: string,
  locale: string = 'en-GB',
  options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'short',
    year: 'numeric'
  }
): string {
  const parsed = parseLocalDateOnly(dateOnly);
  if (!parsed) {
    return dateOnly;
  }
  const localNoon = new Date(parsed.year, parsed.month - 1, parsed.day, 12, 0, 0);
  return new Intl.DateTimeFormat(locale, options).format(localNoon);
}
