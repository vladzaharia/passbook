// Breaking-change notices: what a client does about a breaking change, and the rules that keep them honest. Pure: no I/O.
import { SUNSET_REMOVAL } from './openapi-diff.ts';

/**
 * Before general availability a removal that no client has called yet may ship to everyone (reason `pre-ga`).
 * Set it to the date GA starts; from then on `pre-ga` is refused for changes dated on or after it.
 * See ~/kb/projects/wallet/decisions/2026-11-28-pre-ga-unversioned-removals.md.
 */
export const GENERAL_AVAILABILITY: string | null = null;

export const REASONS = ['safety-fix', 'pre-ga', 'console-only', 'sunset'] as const;
export type Reason = (typeof REASONS)[number];

/** One breaking change, described once: who it reaches, before and after, and what a client does. */
export interface BreakingNotice {
  /** kebab-case, unique across every changelog file; the page anchor. */
  id: string;
  /** What changed, 80 characters at most, no trailing period. */
  title: string;
  /** `opt-in`: only a client pinned to `version` sees it. `everyone`: every client does. */
  reach: 'opt-in' | 'everyone';
  /** reach `opt-in`: a date in docs/api/versions.json. */
  version?: string;
  /** reach `everyone`: why it ships without a version. */
  reason?: Reason;
  /** Who is affected, one sentence. */
  affects: string;
  before: string;
  after: string;
  /** Imperative steps a client takes; empty only with reason `console-only`. */
  action: string[];
}

/** The part of a fragment change or legacy entry the notice rules read. */
export interface NoticeChange {
  key: string;
  /** `POST /passes`; empty for a legacy entry. */
  op: string;
  change: string;
  class: 'additive' | 'notable' | 'breaking';
  notice?: string | undefined;
}

/** A changelog file (fragment or legacy dated file) as the rules see it. */
export interface NoticeFile {
  file: string;
  date: string;
  breaking?: BreakingNotice[] | undefined;
  changes: NoticeChange[];
}

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** What a `safety-fix` may be: a request that was silently over-accepted is now refused (unknown keys, a removed enum value). A new required field or a removed field is not. */
const safetyFix = (change: string): boolean =>
  /: unknown keys now refused$/.test(change) ||
  /^(body|param )\S*: (enum value ".+" removed|now restricted to an enum)$/.test(change);

function shapeFailures(n: BreakingNotice, file: string): string[] {
  const out: string[] = [];
  const bad = (what: string) => out.push(`${file}: notice ${n.id}: ${what}`);
  if (!KEBAB.test(n.id)) bad('id is kebab-case');
  if (!n.title?.trim() || n.title.length > 80 || n.title.endsWith('.'))
    bad('title is 80 characters at most, with no trailing period');
  for (const f of ['affects', 'before', 'after'] as const) if (!n[f]?.trim()) bad(`${f} is empty`);
  if (!Array.isArray(n.action)) bad('action is a list of steps');
  else if (n.action.some((s) => !s.trim())) bad('an action step is empty');
  else if (n.action.length === 0 && n.reason !== 'console-only')
    bad('action needs at least one step (only console-only may have none)');
  return out;
}

/**
 * Failures of the notices across every changelog file:
 * - a breaking change names a notice that exists; every notice is named by a change; ids are unique;
 * - `opt-in` names a version in versions.json, and a notice that carries a change of this branch's diff
 *   (`diffKeys`) names a version the base lacks;
 * - `everyone` names a reason, and the reason holds for every change that names the notice.
 */
export function noticeFailures(a: {
  files: NoticeFile[];
  /** Dates in `versions` of docs/api/versions.json; an alias is never an opt-in version. */
  versions: string[];
  /** Dates on the base ref; null when it has none. */
  baseVersions: string[] | null;
  /** Keys of the changes in this branch's diff against the base. */
  diffKeys: ReadonlySet<string>;
  /** The operation ("POST /a") is reached by a browser session only: no API key or other scheme admits it. */
  sessionOnly?: (op: string) => boolean;
  generalAvailability?: string | null;
}): string[] {
  const out: string[] = [];
  const ga = a.generalAvailability === undefined ? GENERAL_AVAILABILITY : a.generalAvailability;
  const sessionOnly = a.sessionOnly ?? (() => false);
  const notices = new Map<string, { n: BreakingNotice; file: NoticeFile }>();
  for (const f of a.files)
    for (const n of f.breaking ?? []) {
      if (notices.has(n.id)) out.push(`${f.file}: notice ${n.id}: id is already used`);
      else notices.set(n.id, { n, file: f });
      out.push(...shapeFailures(n, f.file));
    }
  const named = new Map<string, NoticeChange[]>();
  for (const f of a.files)
    for (const c of f.changes) {
      if (c.class !== 'breaking') continue;
      if (!c.notice)
        out.push(
          `${c.key}: breaking change needs "notice": "<id>" on its entry in docs/api/changelog/${f.file}, and a matching notice (reach, affects, before, after, action) in that file's "breaking" array`,
        );
      else if (!notices.has(c.notice))
        out.push(`${c.key}: notice ${c.notice} is in no docs/api/changelog file`);
      else named.set(c.notice, [...(named.get(c.notice) ?? []), c]);
    }
  for (const [id, { n, file }] of notices) {
    const changes = named.get(id) ?? [];
    const bad = (what: string) => out.push(`${file.file}: notice ${id}: ${what}`);
    if (changes.length === 0) bad('no breaking change names it; remove it or name it on an entry');
    if (n.reach === 'opt-in') {
      if (!n.version || !a.versions.includes(n.version))
        bad('opt-in needs a version listed in docs/api/versions.json that gates behaviour');
      else if (a.baseVersions?.includes(n.version) && changes.some((c) => a.diffKeys.has(c.key)))
        bad(
          `a new opt-in change needs a version the base lacks; add one to docs/api/versions.json`,
        );
    } else if (n.reach === 'everyone') {
      if (!n.reason || !REASONS.includes(n.reason))
        bad(`everyone needs a reason: ${REASONS.join(', ')}`);
      else if (n.reason === 'pre-ga') {
        if (ga !== null && file.date >= ga) bad(`pre-ga ended on ${ga}`);
      } else if (n.reason === 'safety-fix') {
        if (!changes.every((c) => safetyFix(c.change)))
          bad(
            'safety-fix is for a request that is now refused (unknown keys, a removed enum value) only',
          );
      } else if (n.reason === 'console-only') {
        if (!changes.every((c) => sessionOnly(c.op)))
          bad('console-only needs every operation to take a browser session only');
      } else if (!changes.every((c) => c.change.startsWith(SUNSET_REMOVAL)))
        bad('sunset is for an operation removed at its announced Sunset');
    } else bad('reach is opt-in or everyone');
  }
  return out;
}
