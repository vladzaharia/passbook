/**
 * The zone abbreviation in the meta line, the same bytes in the worker and the browser. ICU's short
 * names differ between runtimes ("PST" or "GMT-8"), so the engine names only the zones in this
 * table and writes every other as `GMT±h` from the numeric offset.
 */
const NAMES: Record<string, Record<number, string>> = {
  UTC: { 0: 'UTC' },
  'Etc/UTC': { 0: 'UTC' },
  'Europe/London': { 0: 'GMT', 60: 'BST' },
  'America/New_York': { '-300': 'EST', '-240': 'EDT' },
  'America/Toronto': { '-300': 'EST', '-240': 'EDT' },
  'America/Chicago': { '-360': 'CST', '-300': 'CDT' },
  'America/Denver': { '-420': 'MST', '-360': 'MDT' },
  'America/Phoenix': { '-420': 'MST' },
  'America/Los_Angeles': { '-480': 'PST', '-420': 'PDT' },
  'America/Vancouver': { '-480': 'PST', '-420': 'PDT' },
  'America/Anchorage': { '-540': 'AKST', '-480': 'AKDT' },
  'Pacific/Honolulu': { '-600': 'HST' },
};

/** The zone's offset from UTC in minutes at that time, from the numeric `longOffset` parts. */
function offsetMinutes(zone: string, at: Date): number | undefined {
  const text = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
    .formatToParts(at)
    .find((p) => p.type === 'timeZoneName')?.value;
  if (text === undefined) return undefined;
  if (text === 'GMT') return 0;
  const m = /^GMT([+-])(\d{1,2})(?::(\d{2}))?$/.exec(text);
  if (!m) return undefined;
  return (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0));
}

/** `PST` for a zone in the table, else `GMT-8` or `GMT+5:30`; undefined for an unknown zone. */
export function zoneAbbr(zone: string, iso: string): string | undefined {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return undefined;
  let minutes: number | undefined;
  try {
    minutes = offsetMinutes(zone, at);
  } catch {
    return undefined;
  }
  if (minutes === undefined) return undefined;
  const named = NAMES[zone]?.[minutes];
  if (named) return named;
  if (minutes === 0) return 'GMT';
  const sign = minutes < 0 ? '-' : '+';
  const abs = Math.abs(minutes);
  const rest = abs % 60 ? `:${String(abs % 60).padStart(2, '0')}` : '';
  return `GMT${sign}${Math.floor(abs / 60)}${rest}`;
}
