const DAY_MS = 86_400_000;

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/**
 * Formats a Date as YYYY-MM-DD in the user's local timezone.
 */
export function getLocalDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  return `${year}-${month}-${day}`;
}

function parseDateKeyUtcMs(dateKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) {
    throw new Error(`Invalid date key format: ${dateKey}`);
  }
  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  return Date.UTC(year, month - 1, day);
}

/**
 * Maps a local YYYY-MM-DD date key deterministically to an index in daily.json.
 * Uses UTC midnight arithmetic to avoid DST off-by-one errors and returns a
 * safe positive modulo even when dateKey precedes epochDate.
 */
export function getDailyIndex(
  epochDate: string,
  dateKey: string,
  totalRows: number,
): number {
  if (totalRows <= 0) {
    return 0;
  }
  const epochMs = parseDateKeyUtcMs(epochDate);
  const targetMs = parseDateKeyUtcMs(dateKey);
  const days = Math.round((targetMs - epochMs) / DAY_MS);
  return ((days % totalRows) + totalRows) % totalRows;
}

/**
 * Returns `count` local YYYY-MM-DD date keys walking backwards from `fromDate`
 * (index 0 is `fromDate`, index 1 is the previous day, etc.).
 */
export function getRecentDateKeys(
  count: number,
  fromDate: Date = new Date(),
): string[] {
  const safeCount = Math.max(0, Math.floor(count));
  const keys: string[] = [];
  for (let i = 0; i < safeCount; i += 1) {
    const d = new Date(
      fromDate.getFullYear(),
      fromDate.getMonth(),
      fromDate.getDate() - i,
    );
    keys.push(getLocalDateKey(d));
  }
  return keys;
}
