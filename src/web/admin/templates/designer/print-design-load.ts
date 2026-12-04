import { useEffect, useMemo, useState } from 'react';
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

export interface LoadedDesigns {
  designs: PrintDesign[];
  /** Every id is loaded, failed, or not in the index (nothing to load). */
  settled: boolean;
  /** A design in the index did not load. */
  failed: boolean;
  retry: () => void;
}

const inIndex = (id: string) =>
  PRINT_DESIGN_INDEX.some((e) => e.id === id || e.aliases.includes(id));

/** Loads the designs with their own modules. A failure is kept per hook until `retry`; nothing rejected is cached. */
export function useDesigns(ids: readonly string[]): LoadedDesigns {
  const key = ids.join('|');
  const [state, set] = useState({ round: 0, failed: [] as string[], done: 0 });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` is `ids` as a value
  useEffect(() => {
    let live = true;
    set((s) => (s.failed.length ? { ...s, failed: [] } : s));
    for (const id of ids)
      if (inIndex(id) && !peekDesign(id))
        loadDesign(id)
          .then(remember, () => live && set((s) => ({ ...s, failed: [...s.failed, id] })))
          .then(() => live && set((s) => ({ ...s, done: s.done + 1 })));
    return () => {
      live = false;
    };
  }, [key, state.round]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `state.done` says a load ended; `key` is `ids` as a value
  return useMemo(() => {
    const known = ids.filter(inIndex);
    const open = (id: string) => !peekDesign(id);
    return {
      designs: ids.flatMap((id) => peekDesign(id) ?? []),
      settled: known.every((id) => !open(id) || state.failed.includes(id)),
      failed: known.some((id) => open(id) && state.failed.includes(id)),
      retry: () => set((s) => ({ ...s, round: s.round + 1 })),
    };
  }, [key, state]);
}

/** The designs a print block's checks and content need: the one it names, else those that are a default at its size. */
export function useNeededDesigns(paper: Pick<PaperDesign, 'design' | 'size'> | undefined) {
  const ids = !paper
    ? []
    : typeof paper.design === 'string'
      ? [paper.design]
      : PRINT_DESIGN_INDEX.filter(
          (e) => e.defaultFor.length > 0 && e.sizes.includes(paper.size),
        ).map((e) => e.id);
  return useDesigns(ids);
}

/** One design for the stage; `design` is undefined while it loads, after a failure, and for an unknown id. */
export function useDesign(id: string | undefined): {
  design: PrintDesign | undefined;
  loading: boolean;
  failed: boolean;
  retry: () => void;
} {
  const { designs, settled, failed, retry } = useDesigns(id ? [id] : []);
  return { design: designs[0], loading: !settled, failed, retry };
}
