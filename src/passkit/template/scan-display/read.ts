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
 * A stored `scan.display` as the renderers see it. Writes are strict; a read only trims, and every trim
 * makes the screen stricter, never looser: an item this build cannot read (row type, icon, tone, preset,
 * unknown key, any part of its `when`) is dropped whole, an unreadable photo role becomes `manager`, and
 * past the pass cap the panels go. A document with an unknown top-level key or no readable core
 * (version, header shape) is no document.
 */
export function readScanDisplayWith(raw: unknown): {
  doc: ScanDisplayDoc | undefined;
  outcome: ReadOutcome;
} {
  if (raw === null || typeof raw !== 'object') return { doc: undefined, outcome: 'unreadable' };
  const work = structuredClone(raw) as Node;
  let trimmed = false;
  for (let pass = 0; ; pass++) {
    const parsed = ScanDisplayDocSchema.safeParse(work);
    if (parsed.success) return { doc: parsed.data, outcome: trimmed ? 'trimmed' : 'ok' };
    if (pass >= MAX_PASSES) {
      if (!Array.isArray(work.panels) || work.panels.length === 0) break;
      work.panels = [];
      trimmed = true;
      continue;
    }
    const path = parsed.error.issues[0]?.path;
    if (!path || path.length === 0) break;
    if (path[0] === 'photo') {
      work.photo = { minRole: 'manager' };
      trimmed = true;
      continue;
    }
    // A bad condition is never edited: the item it guards goes.
    const guard = path.indexOf('when');
    const target = elementPath(guard >= 0 ? path.slice(0, guard) : path);
    const parent = at(work, target.slice(0, -1));
    const last = target[target.length - 1];
    if (parent === null || typeof parent !== 'object' || last === undefined) break;
    if (Array.isArray(parent)) parent.splice(Number(last), 1);
    else delete (parent as Node)[last];
    trimmed = true;
  }
  return { doc: undefined, outcome: 'unreadable' };
}

export function readScanDisplay(raw: unknown): ScanDisplayDoc | undefined {
  return readScanDisplayWith(raw).doc;
}
