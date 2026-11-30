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
}

interface Dates {
  start?: string;
  end?: string;
  validFrom?: string;
  validUntil?: string;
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

const dateOf = (iso: string | undefined): number | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
};
const DAY = 86_400_000;

function daysOf(c: Dates): PaperDay[] | undefined {
  const all = [c.start, c.end, c.validFrom, c.validUntil].flatMap((v) => dateOf(v) ?? []);
  if (all.length < 2) return undefined;
  const [first, last] = [Math.min(...all), Math.max(...all)];
  if ((last - first) / DAY >= MAX_DAYS) return undefined;
  const from = dateOf(c.validFrom) ?? first;
  const until = dateOf(c.validUntil) ?? last;
  const out: PaperDay[] = [];
  for (let t = first; t <= last; t += DAY)
    out.push({ date: new Date(t).toISOString().slice(0, 10), valid: t >= from && t <= until });
  return out.length > 1 ? out : undefined;
}

const mrzText = (s: string) =>
  s
    .normalize('NFD')
    .toUpperCase()
    .replace(/[^A-Z]+/g, '<')
    .replace(/^<|<$/g, '');
const WEIGHTS = [7, 3, 1];
const mrzValue = (ch: string) => (ch === '<' ? 0 : ch >= 'A' ? ch.charCodeAt(0) - 55 : Number(ch));
const checkDigit = (s: string) =>
  [...s].reduce((sum, ch, i) => sum + mrzValue(ch) * (WEIGHTS[i % 3] as number), 0) % 10;
const yymmdd = (iso: string | undefined) => {
  const m = /^\d{2}(\d{2})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[1]}${m[2]}${m[3]}` : '000000';
};

/** Two lines from the holder's name and the dates; nothing else goes in (Data Page only). */
function mrzOf(c: Dates & { holder?: string }): [string, string] | undefined {
  const words = (c.holder ?? '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return undefined;
  const surname = mrzText(words.length > 1 ? (words.at(-1) ?? '') : (words[0] ?? ''));
  const given = mrzText(words.length > 1 ? words.slice(0, -1).join(' ') : '');
  const pad = (s: string) => s.slice(0, MRZ_WIDTH).padEnd(MRZ_WIDTH, '<');
  const from = yymmdd(c.validFrom ?? c.start);
  const until = yymmdd(c.validUntil ?? c.end);
  return [
    pad(`P<PBK${surname}<<${given}`),
    pad(`${from}${checkDigit(from)}${until}${checkDigit(until)}`),
  ];
}

/** The array roles, from pass fields the credential guard already cleared. */
export function arrayRoles(
  c: Dates & { holder?: string },
  field: (...keys: string[]) => string | undefined,
): PaperArrays {
  const sessions = listOf(field('sessions'));
  const stops = listOf(field('stops'));
  const days = daysOf(c);
  const mrz = mrzOf(c);
  return {
    ...(sessions ? { sessions } : {}),
    ...(stops ? { stops } : {}),
    ...(days ? { days } : {}),
    ...(mrz ? { mrz } : {}),
  };
}
