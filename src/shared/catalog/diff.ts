export interface CatalogChange {
  path: string;
  before: unknown;
  after: unknown;
}

type Doc = Record<string, unknown>;

/** Array items are addressed by their identity so a reorder is not a change. */
const itemKey = (item: unknown): string | null => {
  if (!item || typeof item !== 'object') return null;
  const o = item as Doc;
  if (typeof o.id === 'string') return o.id;
  if (typeof o.group === 'string' && typeof o.label === 'string') return `${o.group}/${o.label}`;
  return null;
};

const isCell = (v: unknown): boolean =>
  !!v && typeof v === 'object' && typeof (v as Doc).kind === 'string';

/** Stable text of a value: object keys sorted. */
export const canonical = (v: unknown): string =>
  JSON.stringify(v, (_k, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : 1)))
      : x,
  );

/** Every leaf of a catalog document by path; a pricing-page cell and a plain array are one leaf. */
function leaves(value: unknown, path: string, out: Map<string, unknown>): void {
  if (Array.isArray(value) && value.length > 0 && value.every((i) => itemKey(i) !== null)) {
    for (const item of value) leaves(item, `${path}.${itemKey(item)}`, out);
  } else if (value && typeof value === 'object' && !Array.isArray(value) && !isCell(value)) {
    for (const [k, v] of Object.entries(value)) leaves(v, path ? `${path}.${k}` : k, out);
  } else out.set(path, value);
}

/** The cells that differ between two catalog documents, sorted by path. Equal cells are absent. */
export function diffCatalogDocs(before: Doc, after: Doc): CatalogChange[] {
  const a = new Map<string, unknown>();
  const b = new Map<string, unknown>();
  leaves(before, '', a);
  leaves(after, '', b);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
  const changes: CatalogChange[] = [];
  for (const path of paths) {
    const x = a.get(path) ?? null;
    const y = b.get(path) ?? null;
    if (canonical(x) !== canonical(y)) changes.push({ path, before: x, after: y });
  }
  return changes;
}
