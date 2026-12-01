// The changelog's machine part and its rules. Pure: no I/O. See tools/gen-changelog.ts.
import { type Change, changeHolds, type Doc, SUNSET_REMOVAL } from './openapi-diff.ts';

export type Kind = 'Added' | 'Changed' | 'Fixed' | 'Removed';

/** One line in docs/api/changelog/<date>.json. `ops` are operationIds; `breaking` entries name their `version`. */
export interface Entry {
  kind: Kind;
  text: string;
  ops?: string[];
  breaking?: boolean;
  version?: string;
  /** The entry describes every machine change to `ops`, so none of them needs a note of its own. */
  covers?: boolean;
}
export interface DatedFile {
  date: string;
  entries: Entry[];
}

/** One change of a fragment: the diff against main, plus the author's one-line note. */
export interface Pending {
  key: string;
  class: Change['class'];
  operationId: string;
  op: string;
  change: string;
  note: string;
  /**
   * A breaking change that ships to every client without a PassBook-Version: a fix that stops a request reaching more than it
   * asked, or a status code that only a signed-in browser session ever receives (no key, so no integration, calls it).
   */
  unversioned?: boolean;
}

/** docs/api/changelog/<date>-<slug>.json: one branch's changes, or a day of the backfill. */
export interface Fragment {
  date: string;
  changes: Pending[];
}

/** docs/api/versions.json. `migration` says what a client pinned to an older date must change. */
export interface ApiVersion {
  date: string;
  summary: string;
  migration: string;
}
export interface Versions {
  versions: ApiVersion[];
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
 * The fragment gen manages: the file the base lacks that is not a backfill. With several, the one
 * named for this branch, else the first.
 */
export function ownFragmentFile(notAtBase: string[], slug: string): string | null {
  const own = notAtBase.filter((f) => !f.endsWith('-backfill.json')).sort();
  return own.find((f) => f.endsWith(`-${slug}.json`)) ?? own[0] ?? null;
}

/**
 * The branch's fragment from its diff. A change keeps the note (and `unversioned`) the fragment has,
 * else one from `legacy` (a leftover unreleased.json); entries the diff no longer has are dropped.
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
      ...(kept?.unversioned ? { unversioned: true } : {}),
    });
  }
  if (merged.size === 0) return null;
  const changes = [...merged.values()].sort((a, b) => a.key.localeCompare(b.key));
  return { date: args.existing?.date ?? args.today, changes };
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

/** Versions in `next` that `base` lacks, and the ones without a migration note. */
export function versionFailures(next: Versions, base: Versions | null): string[] {
  const out: string[] = [];
  const dates = next.versions.map((v) => v.date);
  if (new Set(dates).size !== dates.length) out.push('versions.json: a date is listed twice');
  for (const v of next.versions) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date)) out.push(`versions.json: ${v.date} is not a date`);
    if (!v.migration.trim()) out.push(`versions.json: ${v.date} needs a migration note`);
  }
  for (const v of base?.versions ?? [])
    if (!dates.includes(v.date)) out.push(`versions.json: ${v.date} was removed`);
  return out;
}

export const hasNewVersion = (next: Versions, base: Versions | null): boolean =>
  next.versions.some((v) => !(base?.versions ?? []).some((b) => b.date === v.date));

/** The breaking changes no `unversioned` fragment entry covers, and that are not a removal at a Sunset. */
export const versionedBreaks = (
  broken: string[],
  pending: Pending[],
  /** The operation ("POST /a") is reached by a browser session only: no API key or other scheme admits it. */
  browserOnly: (op: string) => boolean = () => false,
): string[] => {
  // Only a request-side tightening, a response enum value removed before general availability (no API consumers yet), or a status only a browser session receives, may ship unversioned; a removed field or the like still needs a version.
  const free = new Set(
    pending
      .filter(
        (p) =>
          p.unversioned &&
          (p.change.endsWith(': unknown keys now refused') ||
            /: enum value ".+" removed$/.test(p.change)),
      )
      .map((p) => p.key),
  );
  // A route no key can call changes its status (a sandbox action now answers 202): the break is named in the notes.
  // An operation any other scheme admits keeps its version note: an integration may call it.
  for (const p of pending)
    if (p.unversioned && /^response \d{3} removed$/.test(p.change) && browserOnly(p.op))
      free.add(`${p.op}: ${p.change}`);
  // Removing an operation on or after the Sunset the base announced reaches every client whatever its version.
  return broken.filter((b) => !free.has(b) && !b.includes(`: ${SUNSET_REMOVAL} `));
};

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
