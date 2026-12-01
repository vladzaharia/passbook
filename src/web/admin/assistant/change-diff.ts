export interface ChangeRow {
  mark: '+' | '~' | '-';
  title: string;
  note?: string;
}

type Op = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);

const LOOK = new Set(['style', 'brand', 'image', 'poster', 'poster-repair', 'display', 'meta']);

/** One row for an op: what part of the pass it touches and whether it adds, changes or removes. */
function rowOf(op: Op): ChangeRow {
  const kind = str(op.op) ?? '';
  const key = str(op.key) ?? str(op.name);
  if (kind === 'field-add') return { mark: '+', title: `Field: ${key ?? 'new'}` };
  if (kind === 'field-remove') return { mark: '-', title: `Field: ${key ?? ''}`.trim() };
  if (kind.startsWith('field-')) return { mark: '~', title: `Field: ${key ?? ''}`.trim() };
  if (kind === 'input-add') return { mark: '+', title: 'Input' };
  if (kind === 'input-remove') return { mark: '-', title: `Input: ${key ?? ''}`.trim() };
  if (kind.startsWith('input-') || kind === 'sample-set') return { mark: '~', title: 'Inputs' };
  if (kind === 'stamps-goal' && typeof op.goal === 'number') {
    return { mark: '~', title: 'Stamps', note: `Goal ${op.goal}` };
  }
  if (kind.startsWith('stamps-') || kind.startsWith('counter-'))
    return { mark: '~', title: 'Stamps' };
  if (kind === 'barcode') return { mark: '~', title: 'Barcode' };
  if (kind.startsWith('scan-') || kind.startsWith('access-'))
    return { mark: '~', title: 'Scanning' };
  if (LOOK.has(kind) || kind.endsWith('-prop')) return { mark: '~', title: 'Look' };
  return { mark: '~', title: 'Other' };
}

/** The proposal's ops as a short list: one row per part touched, the strongest mark first. */
export function changeRows(ops: readonly Op[]): ChangeRow[] {
  const rank = { '+': 0, '-': 1, '~': 2 } as const;
  const seen = new Map<string, ChangeRow>();
  for (const op of ops) {
    const row = rowOf(op);
    const at = seen.get(row.title);
    if (!at || rank[row.mark] < rank[at.mark]) seen.set(row.title, row);
  }
  return [...seen.values()].sort((a, b) => rank[a.mark] - rank[b.mark]);
}
