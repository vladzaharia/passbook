import { type ScanDisplayDoc, ScanDisplayDocSchema } from './schema.ts';

const MAX_PASSES = 64;

export type ReadOutcome = 'ok' | 'trimmed' | 'unreadable';

type Node = Record<PropertyKey, unknown>;

/** The nearest array element on a path (a panel, row, chip, variant or list item), if any. */
function elementPath(path: readonly PropertyKey[]): PropertyKey[] {
  for (let i = path.length - 1; i >= 0; i--)
    if (typeof path[i] === 'number') return path.slice(0, i + 1);
  return [...path];
}

function at(root: unknown, path: readonly PropertyKey[]): unknown {
  let node = root;
  for (const key of path) {
    if (node === null || typeof node !== 'object') return undefined;
    node = (node as Node)[key];
  }
  return node;
}

/**
 * A stored `scan.display` as the renderers see it. Writes are strict; a read only trims: unknown keys
 * are stripped and an item this build cannot read (row type, icon, tone, preset, expression) is dropped
 * with the rest of the screen kept, so an older Worker still shows what a newer one saved. A document
 * with no readable core (version, header shape) is no document.
 */
export function readScanDisplayWith(raw: unknown): {
  doc: ScanDisplayDoc | undefined;
  outcome: ReadOutcome;
} {
  if (raw === null || typeof raw !== 'object') return { doc: undefined, outcome: 'unreadable' };
  const work = structuredClone(raw);
  let trimmed = false;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    const parsed = ScanDisplayDocSchema.safeParse(work);
    if (parsed.success) return { doc: parsed.data, outcome: trimmed ? 'trimmed' : 'ok' };
    const issue = parsed.error.issues[0];
    if (!issue || issue.path.length === 0) break;
    if (issue.code === 'unrecognized_keys') {
      const holder = at(work, issue.path);
      if (holder === null || typeof holder !== 'object') break;
      for (const key of issue.keys) delete (holder as Node)[key];
    } else {
      const target = elementPath(issue.path);
      const parent = at(work, target.slice(0, -1));
      const last = target[target.length - 1];
      if (parent === null || typeof parent !== 'object' || last === undefined) break;
      if (Array.isArray(parent)) parent.splice(Number(last), 1);
      else delete (parent as Node)[last];
    }
    trimmed = true;
  }
  return { doc: undefined, outcome: 'unreadable' };
}

export function readScanDisplay(raw: unknown): ScanDisplayDoc | undefined {
  return readScanDisplayWith(raw).doc;
}
