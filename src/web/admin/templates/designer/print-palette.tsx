import type { BlockKind } from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { OptionTile } from '../../../ui/option-tile.tsx';
import { KIND_ICON } from './print-kind-icons.ts';

/** The kinds a region takes as tiles; one at its cap is disabled and says why in its own words. */
export function PrintPalette({
  id,
  region,
  kinds,
  reasonOf,
  onAdd,
}: {
  id: string;
  region: string;
  kinds: readonly BlockKind[];
  reasonOf: (kind: BlockKind) => string | undefined;
  onAdd: (kind: BlockKind) => void;
}) {
  return (
    <fieldset id={id} className="m-0 grid min-w-0 grid-cols-2 gap-2 border-0 p-0">
      <legend className="sr-only">{COPY.addGroup}</legend>
      {kinds.map((kind) => {
        const why = reasonOf(kind);
        return (
          <OptionTile
            key={kind}
            name={`add-${region}`}
            value={kind}
            label={COPY.addKind[kind]}
            description={why}
            icon={KIND_ICON[kind]}
            checked={false}
            mark={false}
            disabled={!!why}
            onSelect={() => onAdd(kind)}
            className="min-h-0 items-center p-2.5"
          />
        );
      })}
    </fieldset>
  );
}
