// The changelog's machine part and its rules. Pure: no I/O. See tools/gen-changelog.ts.
import { type BreakingNotice, GENERAL_AVAILABILITY } from './changelog-notices.ts';
import { type Change, changeHolds, type Doc } from './openapi-diff.ts';

export {
  type BreakingNotice,
  GENERAL_AVAILABILITY,
  type NoticeFile,
  noticeFailures,
} from './changelog-notices.ts';

export type Kind = 'Added' | 'Changed' | 'Fixed' | 'Removed';

/** One line in docs/api/changelog/<date>.json. `ops` are operationIds; a `breaking` entry names its `notice`. */
export interface Entry {
  kind: Kind;
  text: string;
  ops?: string[];
  breaking?: boolean;
  /** The id of the BreakingNotice (in the file's `breaking`) that describes it. */
  notice?: string;
  version?: string;
  /** The entry describes every machine change to `ops`, so none of them needs a note of its own. */
  covers?: boolean;
}
export interface DatedFile {
  date: string;
  entries: Entry[];
  breaking?: BreakingNotice[];
}

/** One change of a fragment: the diff against main, plus the author's one-line note. */
export interface Pending {
  key: string;
  class: Change['class'];
  operationId: string;
  op: string;
  change: string;
  note: string;
  /** A breaking change names the id of the BreakingNotice, in this file's `breaking`, that describes it. */
  notice?: string;
}

/** docs/api/changelog/<date>-<slug>.json: one branch's changes, or a day of the backfill. */
export interface Fragment {
  date: string;
  changes: Pending[];
  breaking?: BreakingNotice[];
}

/** docs/api/versions.json. `migration` says what a client pinned to an older date must change. */
export interface ApiVersion {
  date: string;
  summary: string;
  migration: string;
  /** `YYYY-MM-DD`: the day the behaviour from before this version ends. Every gated version has one. */
  sunset?: string;
}
export interface Versions {
  versions: ApiVersion[];
  /** Dates the server accepts as another version: `{ "<date>": "<a date in versions>" }`. Never shown. */
  aliases?: Record<string, string>;
}

export const pendingKey = (c: Pick<Change, 'op' | 'text'>): string => `${c.op} ${c.text}`;

/** The day in America/Los_Angeles, never UTC. */
export const laDate = (now: Date): string =>
  now.toLocaleDateString('en-CA', { timeZone: 'America/Los_Angeles' });

/** A branch name as a file-name part. */
export const branchSlug = (branch: string): string =>
  branch
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '') || 'change';

/**
 * The fragment gen manages: the one the base lacks that is named for this branch
 * (`<date>-<slug>.json`). Never another PR's file or a backfill: with none, gen creates its own.
 */
export function ownFragmentFile(notAtBase: string[], slug: string): string | null {
  return (
    notAtBase
      .filter((f) => !f.endsWith('-backfill.json') && /^\d{4}-\d{2}-\d{2}-/.test(f))
      .sort()
      .find((f) => f.slice(11, -'.json'.length) === slug) ?? null
  );
}

/** The file name of a fragment of `slug` dated `date`. */
export const fragmentName = (date: string, slug: string): string => `${date}-${slug}.json`;

/**
 * The branch's own fragment must be dated no earlier than the newest day the base carries, so a
 * branch that merged a newer main re-runs gen (which re-dates it to today). Null `newestAtBase`: only the name is checked.
 */
export function fragmentDateFailures(
  own: { file: string; date: string } | null,
  newestAtBase: string | null,
): string[] {
  if (!own) return [];
  const named = own.file.slice(0, 10);
  const out: string[] = [];
  if (named !== own.date)
    out.push(`${own.file}: its date ${own.date} differs from its name; run npm run gen`);
  if (newestAtBase && own.date < newestAtBase)
    out.push(
      `${own.file}: dated ${own.date}, older than ${newestAtBase} on the base; run npm run gen`,
    );
  return out;
}

/**
 * The branch's fragment from its diff. A change keeps the note and `notice` the fragment has, else the
 * note of `legacy` (a leftover unreleased.json); entries the diff no longer has are dropped. The
 * fragment's `breaking` notices are kept as written. The fragment is dated `today`: the day it lands, not the day of its first gen.
 * Null when nothing changed: no file.
 */
export function planFragment(args: {
  existing: Fragment | null;
  changed: Change[];
  legacy?: Pending[];
  today: string;
}): Fragment | null {
  const have = new Map((args.existing?.changes ?? []).map((p) => [p.key, p]));
  const old = new Map((args.legacy ?? []).map((p) => [p.key, p]));
  const merged = new Map<string, Pending>();
  for (const c of args.changed) {
    const key = pendingKey(c);
    const kept = have.get(key) ?? old.get(key);
    merged.set(key, {
      key,
      class: c.class,
      operationId: c.operationId,
      op: c.op,
      change: c.text,
      note: kept?.note ?? '',
      ...(have.get(key)?.notice ? { notice: have.get(key)?.notice } : {}),
    });
  }
  if (merged.size === 0) return null;
  const changes = [...merged.values()].sort((a, b) => a.key.localeCompare(b.key));
  const breaking = args.existing?.breaking;
  return {
    date: args.today,
    changes,
    ...(breaking?.length ? { breaking } : {}),
  };
}

/**
 * Failures of the fragments this branch added (`added`, all of them) and of the one gen manages
 * (`own`): a change of the diff missing from every fragment, a note missing or not one line, and, given
 * the current spec, an entry of `own` for a field, enum value or operation the spec no longer has.
 */
export function changelogFailures(
  own: Pending[],
  changed: Change[],
  spec?: Doc,
  added: Pending[] = own,
): string[] {
  const out: string[] = [];
  if (spec)
    for (const p of own)
      if (!changeHolds(spec, p.op, p.change))
        out.push(`${p.key}: no longer in the spec; run npm run gen`);
  const have = new Set(added.map((p) => p.key));
  for (const c of changed)
    if (!have.has(pendingKey(c)))
      out.push(`${pendingKey(c)}: not in a docs/api/changelog fragment; run npm run gen`);
  for (const p of added) {
    const note = p.note.trim();
    if (!note) out.push(`${p.key}: needs a one-line note in its docs/api/changelog fragment`);
    else if (note.includes('\n') || note.length > 160)
      out.push(`${p.key}: the note is one line, 160 characters at most`);
  }
  return out;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** `date` plus `months` calendar months, clamped to the month's last day. */
export function addMonths(date: string, months: number): string {
  const [y = 0, m = 1, d = 1] = date.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = total % 12;
  const last = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  return `${ny}-${String(nm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

/** Every version gates behaviour, so it needs a sunset: 1 month after its date before general availability, else 12; never moved earlier. */
function sunsetFailures(
  v: ApiVersion,
  atBase: ApiVersion | undefined,
  generalAvailability: string | null,
): string[] {
  if (!v.sunset) return [`versions.json: ${v.date} needs a sunset (YYYY-MM-DD)`];
  if (!DAY_RE.test(v.sunset)) return [`versions.json: ${v.date} sunset ${v.sunset} is not a date`];
  const out: string[] = [];
  const prelaunch = generalAvailability === null || v.date < generalAvailability;
  const months = prelaunch ? 1 : 12;
  if (v.sunset < addMonths(v.date, months))
    out.push(
      `versions.json: ${v.date} sunset must be at least ${months} month${months === 1 ? '' : 's'} after its date (${addMonths(v.date, months)})`,
    );
  if (atBase?.sunset && v.sunset < atBase.sunset)
    out.push(`versions.json: ${v.date} sunset moved earlier than ${atBase.sunset}`);
  return out;
}

/** Versions in `next` that `base` lacks, and the ones without a migration note. */
export function versionFailures(
  next: Versions,
  base: Versions | null,
  generalAvailability: string | null = GENERAL_AVAILABILITY,
): string[] {
  const out: string[] = [];
  const dates = next.versions.map((v) => v.date);
  if (new Set(dates).size !== dates.length) out.push('versions.json: a date is listed twice');
  for (const v of next.versions) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) out.push(`versions.json: ${v.date} is not a date`);
    if (!v.migration.trim()) out.push(`versions.json: ${v.date} needs a migration note`);
    out.push(
      ...sunsetFailures(
        v,
        base?.versions.find((b) => b.date === v.date),
        generalAvailability,
      ),
    );
  }
  const aliases = next.aliases ?? {};
  for (const [date, target] of Object.entries(aliases)) {
    if (!DAY_RE.test(date)) out.push(`versions.json: alias ${date} is not a date`);
    if (dates.includes(date)) out.push(`versions.json: alias ${date} is also a version`);
    if (!dates.includes(target))
      out.push(`versions.json: alias ${date} must point at a version, not ${target}`);
  }
  // A date at base may move to aliases but never vanish; an alias never goes away or points older.
  for (const v of base?.versions ?? [])
    if (!dates.includes(v.date) && !Object.hasOwn(aliases, v.date))
      out.push(`versions.json: ${v.date} was removed`);
  for (const [date, target] of Object.entries(base?.aliases ?? {})) {
    const now = Object.hasOwn(aliases, date) ? aliases[date] : undefined;
    if (now === undefined && !dates.includes(date))
      out.push(`versions.json: alias ${date} was removed`);
    else if (now !== undefined && now < target)
      out.push(`versions.json: alias ${date} moved to an older version (${now}, was ${target})`);
  }
  return out;
}

/** True when every security requirement of the operation in `doc` is the browser `session` scheme and nothing else. */
export function sessionOnly(doc: Doc, op: string): boolean {
  const [method = '', path = ''] = op.split(' ');
  const item = doc.paths?.[path]?.[method.toLowerCase()] as
    | { security?: Record<string, unknown>[] }
    | undefined;
  const security = item?.security;
  return (
    !!security &&
    security.length > 0 &&
    security.every((r) => Object.keys(r).length > 0 && Object.keys(r).every((k) => k === 'session'))
  );
}

/**
 * The operations whose changes a released entry already describes. A file the base already carries
 * (`atBase`) was released before the changes being checked, so it covers none of them.
 */
export const coveredOps = (
  files: DatedFile[],
  atBase: ReadonlySet<string> = new Set(),
): Set<string> =>
  new Set(
    files
      .filter((f) => !atBase.has(f.date))
      .flatMap((f) => f.entries.filter((e) => e.covers).flatMap((e) => e.ops ?? [])),
  );
