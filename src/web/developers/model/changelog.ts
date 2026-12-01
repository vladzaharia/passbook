import { PATHS } from '../../../shared/developers.ts';
import { escapeHtml } from '../../../shared/html.ts';
import { noticeClass, noticeIndex } from './notices.ts';
import type {
  ChangeEntry,
  ChangeKind,
  RawChangeFile,
  RawFragment,
  Site,
  SiteNotice,
} from './types.ts';

interface Line {
  kind: ChangeKind;
  text: string;
  ops: string[];
  breaking: boolean;
  version?: string;
  notice?: string;
}

const fragmentKind = (change: string): ChangeKind =>
  change === 'new operation' ? 'Added' : change === 'operation removed' ? 'Removed' : 'Changed';

/** One line per distinct text within a day: ops merged, breaking if any is, Added or Removed only when every change is. */
function collapse(lines: Line[]): Line[] {
  const byText = new Map<string, Line>();
  for (const l of lines) {
    const have = byText.get(l.text);
    if (!have) byText.set(l.text, { ...l, ops: [...l.ops] });
    else {
      have.ops.push(...l.ops);
      have.breaking ||= l.breaking;
      have.version ??= l.version;
      have.notice ??= l.notice;
      if (have.kind !== l.kind) have.kind = 'Changed';
    }
  }
  return [...byText.values()].map((l) => ({ ...l, ops: [...new Set(l.ops)].sort() }));
}

/**
 * The changelog as one list, newest day first. A day holds its legacy file's entries and its fragments'
 * changes; changes with the same note collapse into one entry.
 */
export function buildChangelog(
  files: RawChangeFile[],
  areaOf: Map<string, string>,
  fragments: RawFragment[] = [],
): ChangeEntry[] {
  const days = new Map<string, Line[]>();
  const add = (date: string, lines: Line[]) =>
    days.set(date, [...(days.get(date) ?? []), ...lines]);
  for (const f of files)
    add(
      f.date,
      f.entries.map((e) => ({
        kind: e.kind,
        text: e.text,
        ops: e.ops ?? [],
        breaking: e.breaking === true,
        version: e.version,
        ...(e.notice ? { notice: e.notice } : {}),
      })),
    );
  for (const f of fragments)
    add(
      f.date,
      f.changes.map((c) => ({
        kind: fragmentKind(c.change),
        text: c.note.trim() || c.change,
        ops: c.operationId ? [c.operationId] : [],
        breaking: c.class === 'breaking',
        ...(c.notice ? { notice: c.notice } : {}),
      })),
    );
  return [...days.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .flatMap(([date, lines]) =>
      collapse(lines).map((e) => {
        const ops = e.ops;
        const areas = new Set(ops.map((id) => areaOf.get(id) ?? 'General'));
        return {
          date,
          kind: e.kind,
          text: e.text,
          ops,
          area: areas.size === 1 ? [...areas][0] : 'General',
          breaking: e.breaking === true,
          version: e.version ?? null,
          notice: e.notice ?? null,
        } as ChangeEntry;
      }),
    );
}

/** The breaking notices, newest first, each with the operations and resources of the changes that name it. */
export function buildBreaking(
  files: RawChangeFile[],
  areaOf: Map<string, string>,
  fragments: RawFragment[] = [],
  entries: readonly { op: { operationId: string }; method: string; path: string }[] = [],
): SiteNotice[] {
  const labels = new Map(
    entries.map((e) => [e.op.operationId, `${e.method.toUpperCase()} ${e.path}`]),
  );
  const ops = new Map<string, Set<string>>();
  const named = (id: string | undefined, list: string[]) => {
    if (!id) return;
    const have = ops.get(id) ?? new Set<string>();
    for (const o of list) have.add(o);
    ops.set(id, have);
  };
  for (const f of files) for (const e of f.entries) named(e.notice, e.ops ?? []);
  for (const f of fragments)
    for (const c of f.changes) named(c.notice, c.operationId ? [c.operationId] : []);
  const out: SiteNotice[] = [];
  for (const f of [...files, ...fragments])
    for (const n of f.breaking ?? []) {
      const list = [...(ops.get(n.id) ?? [])].sort();
      const areas = [...new Set(list.map((id) => areaOf.get(id) ?? 'General'))].sort();
      const opLabels: Record<string, string> = {};
      for (const id of list) {
        const label = labels.get(id);
        if (label) opLabels[id] = label;
      }
      out.push({ ...n, date: f.date, ops: list, areas, opLabels });
    }
  return out.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
}

/** A short stable id part from the text, so a feed entry keeps its id when the file is reordered. */
function hash(text: string): string {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}

const feedEntry = (
  title: string,
  date: string,
  key: string,
  kind: string,
  href: string,
  content: string,
) =>
  `<entry><title>${escapeHtml(title)}</title>` +
  `<id>tag:passbook.mobile,${date}:${hash(key)}</id>` +
  `<updated>${date}T00:00:00Z</updated>` +
  `<category term="${escapeHtml(kind)}"/>` +
  `<link rel="alternate" href="${href}"/><content type="text">${escapeHtml(content)}</content></entry>`;

/** A notice as text: who is affected, before, after and the steps. */
function noticeText(n: SiteNotice): string {
  const steps =
    n.reason === 'console-only' || n.action.length === 0
      ? 'No action for API clients'
      : n.action.map((a, i) => `${i + 1}. ${a}`).join('\n');
  return `Affects: ${n.affects}\nBefore: ${n.before}\nAfter: ${n.after}\nWhat to do:\n${steps}`;
}

/**
 * The Atom feed of the changelog, dated at midnight: one entry per line; a notice is one entry
 * (titled "Breaking: " only when it is versioned), and its lines are not repeated.
 */
export function atomFeed(site: Site, origin: string): string {
  const stamp = (date: string) => `${date}T00:00:00Z`;
  const updated = site.changelog[0]?.date ?? '2026-11-20';
  const page = `${origin}${PATHS.changelog}`;
  const byId = noticeIndex(site);
  const parts: string[] = [];
  for (const n of site.breaking) {
    const gated = noticeClass(n) === 'gated';
    parts.push(
      feedEntry(
        `${gated ? 'Breaking: ' : ''}${n.title}`,
        n.date,
        `notice:${n.id}`,
        'Changed',
        `${page}#${n.id}`,
        noticeText(n),
      ),
    );
  }
  for (const e of site.changelog) {
    if (e.notice && byId.has(e.notice)) continue;
    parts.push(
      feedEntry(`${e.breaking ? 'Breaking: ' : ''}${e.text}`, e.date, e.text, e.kind, page, e.text),
    );
  }
  const entries = parts.join('');
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<feed xmlns="http://www.w3.org/2005/Atom"><title>PassBook API changelog</title>' +
    `<id>${origin}${PATHS.changelog}</id><updated>${stamp(updated)}</updated>` +
    `<link rel="self" type="application/atom+xml" href="${origin}${PATHS.changelogFeed}"/>` +
    `<link rel="alternate" type="text/html" href="${origin}${PATHS.changelog}"/>` +
    `<author><name>PassBook</name></author>${entries}</feed>\n`
  );
}
