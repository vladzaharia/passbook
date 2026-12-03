import type { Block } from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { SwitchRow } from '../../../ui/index.ts';
import { PatchEditor, type SetPatch } from './print-block-editor.tsx';
import type { Manifest, Option } from './scan/scan-fields.tsx';

/** What a selected block edits: its content and look, and whether it is kept. */
export function BlockInspector({
  block,
  options,
  manifest,
  set,
  keepFull,
}: {
  block: Block;
  options: Option[];
  manifest: Manifest;
  set: SetPatch;
  /** The face already keeps as many blocks as it may. */
  keepFull: boolean;
}) {
  const blocked = !block.keep && keepFull;
  return (
    <div className="dz-editor grid gap-4">
      <div className="@container grid gap-3">
        <PatchEditor block={block} options={options} manifest={manifest} set={set} />
      </div>
      <SwitchRow
        label={COPY.keep}
        checked={block.keep === true}
        disabled={blocked}
        onCheckedChange={(on) => set({ keep: on ? true : null })}
      />
      {blocked ? <p className="text-xs text-fg-muted">{COPY.why.keepFull}</p> : null}
    </div>
  );
}
