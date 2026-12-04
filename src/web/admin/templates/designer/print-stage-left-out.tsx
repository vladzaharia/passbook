import type { BlockLists } from '@/passkit/print/blocks/schema.ts';
import type { FitEvent } from '@/passkit/print/blocks/types.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { PRINT_STAGE_COPY as WORDS } from '@/shared/copy/print-stage.ts';
import { Badge } from '../../../ui/index.ts';

/** The blocks the fit left out of what the stage draws, each a way back to its row. */
export function PrintLeftOut({
  events,
  blocks,
  names,
  selected,
  onPick,
}: {
  events: readonly FitEvent[];
  /** The org's block lists: a region the design does not map lists all of its blocks. */
  blocks?: BlockLists | undefined;
  names: ReadonlyMap<string, string>;
  selected: string | null;
  onPick: (id: string) => void;
}) {
  const out = new Map<string, FitEvent>();
  for (const e of events) {
    if ((e.event === 'dropped' || e.event === 'omitted') && e.block) out.set(e.block, e);
    if (e.event === 'unmapped' && e.region)
      for (const b of blocks?.[e.region as keyof BlockLists] ?? [])
        out.set(b.id, { ...e, block: b.id });
  }
  if (out.size === 0) return null;
  return (
    <section aria-label={WORDS.leftOut} className="grid gap-1.5" data-testid="print-left-out">
      <h3 className="text-xs font-medium text-fg-muted">
        {WORDS.leftOut} ({out.size})
      </h3>
      <ul className="flex flex-wrap gap-1.5">
        {[...out.values()].map((e) => {
          const name = names.get(e.block) ?? e.block;
          return (
            <li key={e.block}>
              <button
                type="button"
                className="cursor-pointer rounded-full focus-visible:outline-2 focus-visible:outline-offset-2"
                aria-pressed={selected === e.block}
                aria-label={WORDS.pick(name)}
                onClick={() => onPick(e.block)}
              >
                <Badge tone={selected === e.block ? 'danger' : 'warning'}>
                  <span className="max-w-48 truncate">{name}</span>
                  {e.event === 'omitted' ? (
                    <span className="ml-1 opacity-70">{COPY.fitBadge.omitted}</span>
                  ) : null}
                  <span className="ml-1 opacity-70">
                    {e.face === 'back' ? COPY.face.back : COPY.face.front}
                  </span>
                </Badge>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
