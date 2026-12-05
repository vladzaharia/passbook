/** Region checks that span faces and sizes (03 3.7): one baseline per print, the same declarations at every size. */
import { MAX_PRINT_BLOCKS } from './blocks/regions.ts';
import { BLOCK_REGIONS } from './blocks/schema.ts';
import { at, type PlacedFace, type PrintIssue } from './check-types.ts';
import { type Declared, fingerprint } from './region-decl.ts';

/** JSON with sorted keys, so two equal blocks compare equal whatever order they were written in. */
const canon = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );

/** The baseline blocks of one print (all its faces and regions): ids unique, 24 at most. */
export function checkPrintBaseline(faces: readonly PlacedFace[], issues: PrintIssue[]): void {
  const prints = new Map<string, PlacedFace[]>();
  for (const f of faces) {
    // `solo` replaces `front` and `back`: it is a print of its own
    const key = `${f.ref.format}/${f.ref.size}/${f.ref.face === 'solo' ? 'solo' : 'two'}`;
    prints.set(key, [...(prints.get(key) ?? []), f]);
  }
  for (const group of prints.values()) {
    const ids = new Set<string>();
    let total = 0;
    for (const face of group)
      for (const r of BLOCK_REGIONS)
        for (const b of face.ref.frame.baseline?.[r] ?? []) {
          total++;
          if (ids.has(b.id))
            issues.push({
              code: 'PRINT_REGION_BASELINE',
              at: at(face, r),
              detail: `block id ${b.id} is used twice in this print`,
            });
          ids.add(b.id);
        }
    const first = group[0];
    if (first && total > MAX_PRINT_BLOCKS)
      issues.push({
        code: 'PRINT_REGION_CAP',
        at: at(first),
        detail: `${total} baseline blocks in this print, cap ${MAX_PRINT_BLOCKS}`,
      });
  }
}

/** `omit` (6E5) stands for the box or alias the region has at the other sizes; against `none` it differs. */
const sameKinds = (a: readonly string[], b: readonly string[]): boolean =>
  a.every((x, i) => {
    const y = b[i];
    if (x === y) return true;
    const drawn = (k: string | undefined) => k === 'box' || k?.startsWith('alias:') === true;
    return (
      (x?.endsWith('=omit') && drawn(y?.split('=')[1])) ||
      (y?.endsWith('=omit') && drawn(x.split('=')[1]))
    );
  });

const holdsList = (k: string | undefined): boolean =>
  k?.endsWith('=box') === true || k?.endsWith('=omit') === true;

/**
 * Across the sizes of one format and face, each region keeps its declaration kind (and alias target)
 * and its baseline, deep-equal: an org stores one block list per region, so `from` ids must not
 * depend on the size. Box geometry may differ.
 */
export function checkSizes(
  faces: readonly PlacedFace[],
  decls: ReadonlyMap<PlacedFace, Declared>,
  issues: PrintIssue[],
): void {
  const first = new Map<string, { face: PlacedFace; kinds: string[]; lists: string[] }>();
  for (const face of faces) {
    const d = decls.get(face);
    if (!d) continue;
    const kinds = BLOCK_REGIONS.map((r) => `${r}=${fingerprint(d.byRegion.get(r))}`);
    const lists = BLOCK_REGIONS.map((r) => canon(face.ref.frame.baseline?.[r] ?? []));
    const group = `${face.ref.format}/${face.ref.face}`;
    const base = first.get(group);
    if (!base) first.set(group, { face, kinds, lists });
    else if (!sameKinds(base.kinds, kinds))
      issues.push({
        code: 'PRINT_REGION_SIZES',
        at: at(face),
        detail: `regions differ from ${base.face.ref.size}: ${kinds.join(',')} against ${base.kinds.join(',')}`,
      });
    // An omitted region keeps its list, so it is compared; skipped only when the other size aliases the region or has no list.
    else if (
      lists.some((l, i) => {
        if (l === base.lists[i]) return false;
        const omits = kinds[i]?.endsWith('=omit') || base.kinds[i]?.endsWith('=omit');
        if (!omits) return true;
        return (
          holdsList(kinds[i]) && holdsList(base.kinds[i]) && l !== '[]' && base.lists[i] !== '[]'
        );
      })
    )
      issues.push({
        code: 'PRINT_REGION_SIZES',
        at: at(face),
        detail: `baseline differs from ${base.face.ref.size}; it must be the same at every size`,
      });
  }
}
