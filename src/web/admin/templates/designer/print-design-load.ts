import { useEffect, useReducer, useRef } from 'react';
import { PRINT_DESIGN_INDEX } from '@/generated/print-designs.ts';
import { loadDesign } from '@/passkit/print/registry.ts';
import type { PrintDesign } from '@/passkit/print/schema.ts';
import type { PaperDesign } from '@/passkit/template/paper-schema.ts';

const loaded = new Map<string, PrintDesign>();

/** Keeps a design where the sync helpers find it, by id and retired alias. */
export function remember(d: PrintDesign): void {
  loaded.set(d.id, d);
  for (const a of d.aliases) loaded.set(a, d);
}

/** A design loaded earlier, by id or retired alias. */
export const peekDesign = (id: string | undefined): PrintDesign | undefined =>
  id === undefined ? undefined : loaded.get(id);

/** Every design loaded so far, once each. */
export const peekDesigns = (): PrintDesign[] => [...new Set(loaded.values())];

const failed = new Set<string>();

/** Loads the designs with their own modules, once each. `settled` is false until every one is in or has failed. */
export function useDesigns(ids: readonly string[]): { designs: PrintDesign[]; settled: boolean } {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const key = ids.join('|');
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is `ids` as a value
  useEffect(() => {
    let live = true;
    for (const id of ids)
      if (!peekDesign(id) && !failed.has(id))
        loadDesign(id).then(
          (d) => {
            remember(d);
            if (live) bump();
          },
          () => {
            failed.add(id);
            if (live) bump();
          },
        );
    return () => {
      live = false;
    };
  }, [key]);
  const found = ids.flatMap((id) => peekDesign(id) ?? []);
  const last = useRef<PrintDesign[]>([]);
  if (found.length !== last.current.length || found.some((d, i) => d !== last.current[i]))
    last.current = found;
  return {
    designs: last.current,
    settled: ids.every((id) => peekDesign(id) || failed.has(id)),
  };
}

/** The designs a print block's checks and content need: the one it names, else those that are a default at its size. */
export function useNeededDesigns(paper: Pick<PaperDesign, 'design' | 'size'> | undefined) {
  const ids = !paper
    ? []
    : typeof paper.design === 'string'
      ? [paper.design]
      : PRINT_DESIGN_INDEX.filter((e) => e.defaultFor.length > 0 && e.sizes.includes(paper.size)).map(
          (e) => e.id,
        );
  return useDesigns(ids);
}

/** One design for the stage; undefined while it loads or when the id is unknown. */
export function useDesign(id: string | undefined): PrintDesign | undefined {
  const { designs } = useDesigns(id ? [id] : []);
  return designs[0] ?? peekDesign(id);
}
