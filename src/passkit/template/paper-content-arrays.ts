import { CALENDAR_ZONE, isCalendarMidnight, resolveOrgTimeZone } from '../../shared/time-zone.ts';
import { paperZoneFor } from './paper-format.ts';

/** The array roles of a design (sessions, stops, days, mrz), derived from pass fields the credential guard cleared. */
export interface PaperDay {
  /** A calendar date, `YYYY-MM-DD`. */
  date: string;
  /** The day falls inside the validity window. */
  valid: boolean;
}
/** The roles `paperContent` fills for the array roles of a design. */
export interface PaperArrays {
  sessions?: string[];
  stops?: string[];
  days?: PaperDay[];
  /** Two machine-readable lines of 44 characters. */
  mrz?: [string, string];
  /** The week an access plan opens the door: 7 days, Monday first, 24 hours each. */
  schedule?: boolean[][];
}

interface Dates {
  start?: string;
  end?: string;
  validFrom?: string;
  validUntil?: string;
  /** The zone times print in, and whether the template named it (else each time keeps its offset). */
  zone?: string | undefined;
  zoneNamed?: boolean | undefined;
}
const MAX_LIST = 40;
const MAX_DAYS = 31;
const MRZ_WIDTH = 44;

const listOf = (value: string | undefined): string[] | undefined => {
  const items = (value ?? '')
    .split(/\r?\n|;/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, MAX_LIST);
  return items.length ? items : undefined;
};

/** The calendar day of an instant, `YYYY-MM-DD`, in the zone it prints in (never the UTC day). */
function localDate(iso: string | undefined, c: Dates, orgZone: string | null | undefined) {
  if (!iso) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return undefined;
  // A date stored at midnight UTC is a calendar day, not an instant.
  const timeZone = isCalendarMidnight(iso)
    ? CALENDAR_ZONE
    : (paperZoneFor(c, iso) ?? resolveOrgTimeZone(orgZone));
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(at);
  const part = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}
const dateOf = (iso: string | undefined, c: Dates, orgZone: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(localDate(iso, c, orgZone) ?? '');
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
};
const DAY = 86_400_000;
/** A calendar day counted in UTC milliseconds (see `dateOf`) back to `YYYY-MM-DD`; no zone is involved. */
const ymd = (t: number) => new Date(t).toISOString().split('T', 1)[0] ?? '';

function daysOf(c: Dates, orgZone: string | null | undefined): PaperDay[] | undefined {
  const dateAt = (v: string | undefined) => dateOf(v, c, orgZone);
  const all = [c.start, c.end, c.validFrom, c.validUntil].flatMap((v) => dateAt(v) ?? []);
  if (all.length < 2) return undefined;
  const [first, last] = [Math.min(...all), Math.max(...all)];
  if ((last - first) / DAY >= MAX_DAYS) return undefined;
  const from = dateAt(c.validFrom) ?? first;
  const until = dateAt(c.validUntil) ?? last;
  const out: PaperDay[] = [];
  for (let t = first; t <= last; t += DAY)
    out.push({ date: ymd(t), valid: t >= from && t <= until });
  return out.length > 1 ? out : undefined;
}

const mrzText = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toUpperCase()
    .replace(/[^A-Z]+/g, '<')
    .replace(/^<|<$/g, '');
const WEIGHTS = [7, 3, 1];
const mrzValue = (ch: string) => (ch === '<' ? 0 : ch >= 'A' ? ch.charCodeAt(0) - 55 : Number(ch));
const checkDigit = (s: string) =>
  [...s].reduce((sum, ch, i) => sum + mrzValue(ch) * (WEIGHTS[i % 3] as number), 0) % 10;
const yymmdd = (iso: string | undefined, c: Dates, orgZone: string | null | undefined) => {
  const m = /^\d{2}(\d{2})-(\d{2})-(\d{2})/.exec(localDate(iso, c, orgZone) ?? '');
  return m ? `${m[1]}${m[2]}${m[3]}` : '000000';
};

/** Two lines from the holder's name and the dates; nothing else goes in (Data Page only). */
function mrzOf(
  c: Dates & { holder?: string },
  orgZone: string | null | undefined,
): [string, string] | undefined {
  const words = (c.holder ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return undefined;
  const surname = mrzText(words.length > 1 ? (words.at(-1) ?? '') : (words[0] ?? ''));
  const given = mrzText(words.length > 1 ? words.slice(0, -1).join(' ') : '');
  const pad = (s: string) => s.slice(0, MRZ_WIDTH).padEnd(MRZ_WIDTH, '<');
  const from = yymmdd(c.validFrom ?? c.start, c, orgZone);
  const until = yymmdd(c.validUntil ?? c.end, c, orgZone);
  return [
    pad(`P<PBK${surname}<<${given}`),
    pad(`${from}${checkDigit(from)}${until}${checkDigit(until)}`),
  ];
}

/** The array roles, from pass fields the credential guard already cleared. */
export function arrayRoles(
  c: Dates & { holder?: string },
  field: (...keys: string[]) => string | undefined,
  orgZone?: string | null,
): PaperArrays {
  const sessions = listOf(field('sessions'));
  const stops = listOf(field('stops'));
  const days = daysOf(c, orgZone);
  const mrz = mrzOf(c, orgZone);
  return {
    ...(sessions ? { sessions } : {}),
    ...(stops ? { stops } : {}),
    ...(days ? { days } : {}),
    ...(mrz ? { mrz } : {}),
  };
}
