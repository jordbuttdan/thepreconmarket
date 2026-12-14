/**
 * Time-limited program deadlines. The Ontario Enhanced New Housing Rebate
 * (ENHR) signing deadline lives here and nowhere else.
 *
 * Everything that mentions it reads from this file: the rebate rules engine
 * (src/lib/rebateRules.ts), the .astro pages, and the markdown content, which
 * writes the date as the token {{ENHR_DEADLINE}} (see src/lib/timeSensitive.ts).
 *
 * Copy that only makes sense while the window is open is written twice in
 * content, as [[enhr-open: ...]] and [[enhr-closed: ...]], and the site swaps
 * between the two at the first moment of the day after the deadline, Toronto
 * time. The swap happens twice over so a static build cannot miss it:
 *
 *  1. At build time: a build made after the deadline renders the closed copy
 *     everywhere, including meta descriptions, structured data, RSS and
 *     llms.txt.
 *  2. In the browser: a page built before the deadline carries both versions,
 *     and a small inline script in Base.astro switches to the closed one when
 *     the visitor's clock passes the deadline. It also swaps the meta
 *     description and JSON-LD. Plain-text files (RSS, llms.txt) can only
 *     change on the next build, so trigger a rebuild on or after the switch.
 */

/** Last day an agreement can be signed and still qualify (inclusive). */
export const ENHR_SIGNING_DEADLINE = '2027-03-31';

/** First day of the ENHR signing window (inclusive). */
export const ENHR_SIGNING_OPENS = '2026-04-01';

/** Deadlines are Ontario deadlines, so they turn over at Toronto midnight. */
export const DEADLINE_TIME_ZONE = 'America/Toronto';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

/** '2027-03-31' -> 'March 31, 2027', the house style in body copy. */
export function formatDeadline(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** Offset of `timeZone` from UTC at `instant`, in milliseconds (EDT = -4h). */
function zoneOffsetMs(instant: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(instant));
  const get = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant a deadline day ends: midnight at the start of the following
 * day in `timeZone`. For '2027-03-31' in Toronto (EDT) that is
 * 2027-04-01T04:00:00Z.
 */
export function endOfDayInZone(iso: string, timeZone: string = DEADLINE_TIME_ZONE): Date {
  const [y, m, d] = iso.split('-').map(Number);
  const localMidnightAsUtc = Date.UTC(y, m - 1, d + 1);
  // Two passes so a deadline that lands on a DST change still resolves.
  let instant = localMidnightAsUtc - zoneOffsetMs(localMidnightAsUtc, timeZone);
  instant = localMidnightAsUtc - zoneOffsetMs(instant, timeZone);
  return new Date(instant);
}

/** First moment the ENHR window is closed: April 1, 2027, 00:00 Toronto time. */
export const ENHR_WINDOW_CLOSES_AT: Date = endOfDayInZone(ENHR_SIGNING_DEADLINE);

/** True from the first moment of the day after the deadline, Toronto time. */
export function isEnhrWindowClosed(now: Date = new Date()): boolean {
  return now.getTime() >= ENHR_WINDOW_CLOSES_AT.getTime();
}
