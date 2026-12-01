// Reads docs/api/changelog/. Shared by gen-changelog, check-developers and check-openapi.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { DatedFile, Fragment, NoticeFile, Pending, Versions } from './changelog.ts';
import { branchSlug, coveredOps } from './changelog.ts';
import { normalizeRef } from './destructive-failures.ts';
import { showAt } from './git-show.ts';
import { type Change, changes, type Doc } from './openapi-diff.ts';

/** The ref this branch is compared with; read each time so a test can point it elsewhere. */
export const baseRef = (): string => normalizeRef(process.env.OPENAPI_BASE ?? 'origin/main');
export const CHANGELOG_DIR = 'docs/api/changelog';
/** The retired single file of pending entries; gen folds a leftover one into the branch's fragment. */
export const UNRELEASED = `${CHANGELOG_DIR}/unreleased.json`;
export const VERSIONS = 'docs/api/versions.json';
const SNAPSHOT = 'docs/api/openapi.v1.json';

export const json = (v: unknown): string => `${JSON.stringify(v, null, 2)}\n`;

/** The current branch as a file-name part ($GITHUB_HEAD_REF on a detached CI checkout). */
export function currentSlug(root: string): string {
  const git = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
  return branchSlug(git === 'HEAD' ? (process.env.GITHUB_HEAD_REF ?? '') : git);
}

/** A leftover unreleased.json (an open PR that merged main), or none. */
export const readLegacyPending = (root: string): Pending[] | null =>
  existsSync(resolve(root, UNRELEASED))
    ? (JSON.parse(readFileSync(resolve(root, UNRELEASED), 'utf8')) as Pending[])
    : null;

const FRAGMENT = /^\d{4}-\d{2}-\d{2}-.+\.json$/;

/** Every fragment in docs/api/changelog, by file name. */
export function readFragments(root: string): Map<string, Fragment> {
  const dir = resolve(root, CHANGELOG_DIR);
  return new Map(
    readdirSync(dir)
      .filter((f) => FRAGMENT.test(f))
      .sort()
      .map((f) => [f, JSON.parse(readFileSync(resolve(dir, f), 'utf8')) as Fragment]),
  );
}

let warned = false;

/**
 * Whether the base ref resolves. In CI an unresolved base is an error: every base-dependent rule would
 * otherwise skip and pass. Locally it degrades with one printed warning.
 */
export function baseResolves(root: string): boolean {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `${baseRef()}^{commit}`], {
      cwd: root,
      stdio: 'ignore',
    });
    return true;
  } catch {
    if (process.env.CI)
      throw new Error(
        `the base ref ${baseRef()} is not in this checkout (fetch it, or set OPENAPI_BASE to the base commit); the changelog rules cannot run without it`,
      );
    if (!warned)
      console.warn(
        `warning: base ${baseRef()} not found; changelog checks that compare with it are skipped`,
      );
    warned = true;
    return false;
  }
}

/** The file names of the changelog directory the base ref carries. */
const namesAtBase = (root: string): string[] => {
  if (!baseResolves(root)) return [];
  try {
    return execFileSync('git', ['ls-tree', '--name-only', baseRef(), `${CHANGELOG_DIR}/`], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split('\n')
      .map((n) => n.slice(n.lastIndexOf('/') + 1))
      .filter(Boolean);
  } catch (e) {
    if (process.env.CI)
      throw new Error(`git ls-tree of ${baseRef()} failed; the changelog rules cannot run`, {
        cause: e,
      });
    console.warn(`warning: git ls-tree of ${baseRef()} failed; changelog base checks are skipped`);
    return [];
  }
};

/** The fragments this branch adds: in the tree, not on the base ref. */
export function fragmentsNotAtBase(root: string): string[] {
  const atBase = new Set(namesAtBase(root));
  return [...readFragments(root).keys()].filter((f) => !atBase.has(f));
}

/** The fragments the base ref carries, by file name; empty when the base does not resolve. */
export function fragmentsAtBase(root: string): Map<string, Fragment> {
  const out = new Map<string, Fragment>();
  for (const n of namesAtBase(root).filter((f) => FRAGMENT.test(f))) {
    const raw = showAt(root, baseRef(), `${CHANGELOG_DIR}/${n}`);
    if (raw !== null) out.set(n, JSON.parse(raw) as Fragment);
  }
  return out;
}

export const readVersions = (root: string): Versions =>
  JSON.parse(readFileSync(resolve(root, VERSIONS), 'utf8')) as Versions;

export const baseVersions = (root: string): Versions | null => {
  if (!baseResolves(root)) return null;
  const raw = showAt(root, baseRef(), VERSIONS);
  return raw === null ? null : (JSON.parse(raw) as Versions);
};

export const readDated = (root: string): DatedFile[] =>
  readdirSync(resolve(root, 'docs/api/changelog'))
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort()
    .map(
      (f) => JSON.parse(readFileSync(resolve(root, 'docs/api/changelog', f), 'utf8')) as DatedFile,
    );

/** The newest day any changelog file at the base carries (a fragment's or a dated file's date), or null. */
export const newestDateAtBase = (root: string): string | null =>
  namesAtBase(root)
    .flatMap((n) => n.match(/^\d{4}-\d{2}-\d{2}/) ?? [])
    .sort()
    .at(-1) ?? null;

/** The dates of the legacy dated files the base ref already carries. */
const datesAtBase = (root: string): Set<string> =>
  new Set(namesAtBase(root).flatMap((n) => n.match(/^\d{4}-\d{2}-\d{2}(?=\.json$)/) ?? []));

/** The changes from the base ref to this tree that no released entry covers, or null when the base has no snapshot. */
export function diffAgainstBase(root: string): Change[] | null {
  if (!baseResolves(root)) return null;
  const prev = showAt(root, baseRef(), SNAPSHOT);
  if (prev === null) return null;
  const next = JSON.parse(readFileSync(resolve(root, SNAPSHOT), 'utf8')) as Doc;
  const covered = coveredOps(readDated(root), datesAtBase(root));
  return changes(JSON.parse(prev) as Doc, next).filter((c) => !covered.has(c.operationId));
}

/** Every changelog file as the notice rules read it: the fragments, then the legacy dated files. */
export function noticeFiles(root: string): NoticeFile[] {
  const fragments = [...readFragments(root)].map(([file, f]) => ({
    file,
    date: f.date,
    breaking: f.breaking,
    changes: f.changes,
  }));
  const dated = readDated(root).map((f) => ({
    file: `${f.date}.json`,
    date: f.date,
    breaking: f.breaking,
    changes: f.entries.map((e) => ({
      key: `${f.date}: ${e.text}`,
      op: '',
      change: '',
      class: e.breaking ? ('breaking' as const) : ('additive' as const),
      notice: e.notice,
    })),
  }));
  return [...fragments, ...dated];
}
