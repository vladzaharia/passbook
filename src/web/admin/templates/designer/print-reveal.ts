import { useCallback, useEffect, useState } from 'react';
import type { Selection } from '@/shared/designer-ops/doc.ts';
import type { DisclosureId, Disclosures } from './print-outline-top.tsx';

const find = (key: string) =>
  document.querySelector<HTMLElement>(`[data-target="${CSS.escape(key)}"]`);

/**
 * Which disclosures of the outline top are open, and the reveal of a pick from elsewhere (an issue):
 * the row or disclosure it names opens and takes focus. `tick` makes a repeat pick show it again.
 */
export function useDisclosures(selection: Selection, tick: number): Disclosures {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set(['fixed']));
  const toggle = useCallback(
    (id: DisclosureId) =>
      setOpen((o) => new Set(o.has(id) ? [...o].filter((x) => x !== id) : [...o, id])),
    [],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` re-runs the reveal for a repeat pick of the same row.
  useEffect(() => {
    if (selection.section !== 'print-design' || !selection.key) return;
    const key = selection.key;
    const base = key.split(':')[0] ?? key;
    setOpen((o) => (o.has(base) ? o : new Set([...o, base])));
    const target = key.startsWith('fixed:') ? `print-design:${key}` : `scan-display:${base}`;
    // Two frames: the disclosure renders its rows after it opens.
    requestAnimationFrame(() =>
      requestAnimationFrame(() => (find(target) ?? find(`scan-display:${base}`))?.focus()),
    );
  }, [selection, tick]);
  return { open, toggle };
}
