import type {
  ReleaseChange,
  ReleaseDiffGroup,
  ReleaseDiffValue,
} from '../../../shared/contracts/template-releases.ts';
import { getBrand } from '../brands/repo.ts';
import { diffLists, MAX_ROWS } from './release-impact-diff.ts';
import type { StringsFiles } from './release-strings.ts';
import type { VersionRow } from './repo.ts';
import { getOrgName } from './repo.ts';

type Side = Pick<VersionRow, 'passJson' | 'assets' | 'version' | 'manifest'> & {
  strings?: StringsFiles;
};
type Rows = ReleaseDiffGroup['rows'];

const text = (value: string | null): ReleaseDiffValue | null =>
  value === null ? null : { type: 'text', text: value };
const color = (value: string | null): ReleaseDiffValue | null =>
  value === null ? null : { type: 'color', color: value };

function rows(
  changes: ReleaseChange[],
  value: (v: string | null, c: ReleaseChange, side: 'from' | 'to') => ReleaseDiffValue | null,
): Rows {
  return changes.map((c) => ({
    label: c.label,
    kind: c.kind,
    from: value(c.from, c, 'from'),
    to: value(c.to, c, 'to'),
  }));
}

/** The version diff as typed rows in the groups a release dialog shows; empty groups are left out. */
export function groupedDiff(from: Side | null, to: Side): ReleaseDiffGroup[] {
  const diff = diffLists(from, to);
  const back = diff.fields.filter((c) => c.label.startsWith('Back:'));
  const front = diff.fields.filter((c) => !c.label.startsWith('Back:'));
  const image = (
    v: string | null,
    c: ReleaseChange,
    side: 'from' | 'to',
  ): ReleaseDiffValue | null =>
    v === null
      ? null
      : {
          type: 'image',
          version: (side === 'from' ? from : to)?.version ?? to.version,
          asset: c.label,
        };
  const group = (
    name: ReleaseDiffGroup['group'],
    list: ReleaseChange[],
    value: Parameters<typeof rows>[1],
  ): ReleaseDiffGroup => ({
    group: name,
    rows: rows(list.slice(0, MAX_ROWS), value),
    more: Math.max(0, list.length - MAX_ROWS),
  });
  const groups: ReleaseDiffGroup[] = [
    group('colors', diff.colors, color),
    group('front', front, text),
    group('back', back, text),
    group('images', diff.images, image),
    group('barcode', diff.barcode, text),
    group('links', diff.links, text),
    group('strings', diff.strings, text),
    group('other', diff.other, text),
  ];
  return groups.filter((g) => g.rows.length > 0 || g.more > 0);
}

async function brandName(db: D1Database, orgId: string, id: string | null): Promise<string> {
  if (id === null) return (await getOrgName(db, orgId))?.name ?? 'Organization';
  return (await getBrand(db, orgId, id))?.name ?? 'Removed brand';
}

/** "Brand: Henry's -> Kids Club"; a null id is the organization. Absent when the brand stays. */
export async function brandDiffGroup(
  db: D1Database,
  orgId: string,
  fromId: string | null,
  toId: string | null,
): Promise<ReleaseDiffGroup | null> {
  if (fromId === toId) return null;
  const [from, to] = await Promise.all([brandName(db, orgId, fromId), brandName(db, orgId, toId)]);
  return {
    group: 'brand',
    rows: [{ label: 'Brand', kind: 'changed', from: text(from), to: text(to) }],
    more: 0,
  };
}
