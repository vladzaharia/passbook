import { useState } from 'react';
import type { SlotEdit } from '@/passkit/template/paper-extras.ts';
import { PRINT_DESIGNER_COPY as COPY } from '@/shared/copy/print-designer.ts';
import { Input, Select } from '../../../ui/index.ts';

type Bind = 'role' | 'field' | 'text' | 'expr';
const DEFAULT = 'default';
const KINDS = ['field', 'text', 'expr'] as const;
type Kind = (typeof KINDS)[number];
const MAX = { field: 64, text: 500, expr: 1000 } as const;

export const kindOf = (e: SlotEdit | undefined): Kind | undefined =>
  KINDS.find((k) => e?.[k] !== undefined);

/** What a slot shows: the design's own, a role, a template field, fixed text or an expression. */
export function SlotBind({
  id,
  edit,
  roles,
  disabled,
  onBind,
}: {
  id: string;
  edit: SlotEdit | undefined;
  roles: readonly string[];
  disabled: boolean;
  /** Replaces the binding; null returns to the design's own. */
  onBind: (bind: Partial<Pick<SlotEdit, Bind>> | null) => void;
}) {
  const [picked, setPicked] = useState<Kind | undefined>();
  const kind = picked ?? kindOf(edit);
  const value = kind ? (edit?.[kind] ?? '') : '';
  return (
    <>
      <Select
        aria-label={`${COPY.bind} ${id}`}
        className="w-40"
        disabled={disabled}
        options={[
          { value: DEFAULT, label: COPY.bindDefault },
          ...roles.map((r) => ({ value: r, label: r })),
          ...KINDS.map((k) => ({ value: `~${k}`, label: COPY.bindKind[k] })),
        ]}
        value={kind ? `~${kind}` : (edit?.role ?? DEFAULT)}
        onValueChange={(v) => {
          if (v.startsWith('~')) setPicked(v.slice(1) as Kind);
          else {
            setPicked(undefined);
            onBind(v === DEFAULT ? null : { role: v });
          }
        }}
      />
      {kind ? (
        <Input
          aria-label={`${COPY.bindKind[kind]} ${id}`}
          className="w-44"
          disabled={disabled}
          placeholder={COPY.bindKind[kind]}
          maxLength={MAX[kind]}
          key={`${kind}:${value}`}
          defaultValue={value}
          onBlur={(e) => {
            const next = e.target.value.trim();
            if (next && next !== value) onBind({ [kind]: next });
          }}
        />
      ) : null}
    </>
  );
}
