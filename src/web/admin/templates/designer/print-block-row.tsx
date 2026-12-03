import type { Block } from '@/passkit/print/blocks/schema.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import type { PaperBlockOp } from '@/shared/designer-ops/schema-paper-blocks.ts';
import { FormField, Input, SwitchRow } from '../../../ui/index.ts';
import { useCommit } from './print-commit.ts';
import type { Manifest, Option } from './scan/scan-fields.tsx';
import { Keys } from './shared/outline/outline-ui.tsx';
import { StringField } from './shared/template-string-field.tsx';

/** Applies one op; false when it was refused. */
export type RunOp = (op: PaperBlockOp, merge?: string) => boolean;

function Committed({
  label,
  value,
  commit,
}: {
  label: string;
  value: string;
  commit: (v: string) => boolean;
}) {
  const { props, nonce } = useCommit((v) => (v === value ? undefined : commit(v.trim())));
  return (
    <FormField label={label}>
      {(c) => (
        <Input {...c} {...props} key={`${value}:${nonce}`} defaultValue={value} maxLength={40} />
      )}
    </FormField>
  );
}

/** One block of a region: its kind, move and remove, the text with field chips, and Keep. */
export function PrintBlockRow({
  block,
  index,
  length,
  options,
  manifest,
  keepFull,
  run,
  onRemove,
}: {
  block: Block;
  index: number;
  length: number;
  options: Option[];
  manifest: Manifest;
  keepFull: boolean;
  run: RunOp;
  onRemove: () => void;
}) {
  const name = `${COPY.addKind[block.kind]} ${index + 1}`;
  const set = (patch: Extract<PaperBlockOp, { op: 'paper-block-set' }>['patch'], merge?: string) =>
    run({ op: 'paper-block-set', id: block.id, patch }, merge);
  return (
    <li
      className="grid gap-3 rounded-lg border border-border-strong bg-surface-raised p-3"
      data-testid={`block-${block.id}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium text-fg-strong">{name}</span>
        <Keys
          name={name}
          index={index}
          length={length}
          onMove={(delta) => run({ op: 'paper-block-nudge', id: block.id, delta })}
          onRemove={onRemove}
        />
      </div>
      {block.kind === 'note' ? (
        <Committed
          label={COPY.blockTitle}
          value={block.title ?? ''}
          commit={(v) => set({ title: v === '' ? null : v })}
        />
      ) : null}
      {block.kind === 'field' ? (
        <Committed
          label={COPY.blockLabel}
          value={block.label}
          commit={(v) => v !== '' && set({ label: v })}
        />
      ) : null}
      {block.kind === 'heading' || block.kind === 'note' || block.kind === 'field' ? (
        <StringField
          label={block.kind === 'field' ? COPY.bind : COPY.blockText}
          value={block.text}
          options={options}
          manifest={manifest}
          allowFormats={false}
          mergeKey={`block:${block.id}:text`}
          onChange={(text, merge) => {
            set({ text }, merge);
          }}
        />
      ) : null}
      <SwitchRow
        label={COPY.keep}
        checked={block.keep === true}
        disabled={!block.keep && keepFull}
        onCheckedChange={(on) => set({ keep: on ? true : null })}
      />
    </li>
  );
}
