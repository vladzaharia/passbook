import type { Block } from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { MoreEditor } from './print-block-editor-more.tsx';
import { Choice, Committed, Pair } from './print-block-fields.tsx';
import type { Manifest, Option } from './scan/scan-fields.tsx';
import { StringField } from './shared/template-string-field.tsx';

export type Patch = Extract<PaperBlockOp, { op: 'paper-block-set' }>['patch'];
/** Applies a patch to the block; false when refused. */
export type SetPatch = (patch: Patch, merge?: string) => boolean;

const opts = <T extends string>(map: Record<T, string>) =>
  (Object.keys(map) as T[]).map((value) => ({ value, label: map[value] }));
const optsN = (map: Record<number, string>) =>
  Object.keys(map).map((k) => ({ value: k, label: map[Number(k)] as string }));

/** Editors for heading, note, field and divider. */
export function PatchEditor({
  block,
  options,
  manifest,
  set,
}: {
  block: Block;
  options: Option[];
  manifest: Manifest;
  set: SetPatch;
}) {
  const text = (label: string, value: string) => (
    <StringField
      label={label}
      value={value}
      options={options}
      manifest={manifest}
      allowFormats={false}
      mergeKey={`block:${block.id}:text`}
      onChange={(next, merge) => {
        set({ text: next }, merge);
      }}
    />
  );
  switch (block.kind) {
    case 'heading':
      return (
        <>
          {text(COPY.blockText, block.text)}
          <Pair>
            <Choice
              label={COPY.size}
              value={block.size ?? 'm'}
              options={opts(COPY.sizes)}
              onPick={(size) => set({ size })}
            />
            <Choice
              label={COPY.align}
              value={block.align ?? 'left'}
              options={opts(COPY.aligns)}
              onPick={(align) => set({ align })}
            />
          </Pair>
        </>
      );
    case 'note':
      return (
        <>
          <Committed
            label={COPY.blockTitle}
            value={block.title ?? ''}
            commit={(v) => set({ title: v === '' ? null : v })}
          />
          {text(COPY.blockText, block.text)}
          <Pair>
            <Choice
              label={COPY.size}
              value={block.size ?? 'm'}
              options={opts(COPY.sizes)}
              onPick={(size) => set({ size })}
            />
            <Choice
              label={COPY.lines}
              value={String(block.lines ?? 3)}
              options={['1', '2', '3', '4', '5', '6'].map((v) => ({ value: v, label: v }))}
              onPick={(v) => set({ lines: Number(v) })}
            />
          </Pair>
          <Pair>
            <Choice
              label={COPY.emphasis}
              value={block.emphasis ?? 'plain'}
              options={opts(COPY.emphases)}
              onPick={(emphasis) => set({ emphasis })}
            />
            <Choice
              label={COPY.align}
              value={block.align ?? 'left'}
              options={opts(COPY.aligns)}
              onPick={(align) => set({ align })}
            />
          </Pair>
        </>
      );
    case 'field':
      return (
        <>
          <Committed
            label={COPY.blockLabel}
            value={block.label}
            commit={(v) => v !== '' && set({ label: v })}
          />
          {text(COPY.bind, block.text)}
          <Pair>
            <Choice
              label={COPY.size}
              value={block.size ?? 'm'}
              options={opts(COPY.sizes)}
              onPick={(size) => set({ size })}
            />
            <Choice
              label={COPY.emphasis}
              value={block.emphasis ?? 'plain'}
              options={opts(COPY.emphases)}
              onPick={(emphasis) => set({ emphasis })}
            />
          </Pair>
        </>
      );
    case 'divider':
      return (
        <Choice
          label={COPY.weight}
          value={String(block.weight ?? 1)}
          options={optsN(COPY.weights)}
          onPick={(v) => set({ weight: Number(v) as 1 | 2 })}
        />
      );
    default:
      return <MoreEditor block={block} set={set} />;
  }
}
