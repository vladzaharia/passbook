import { useId, useState } from 'react';
import { QUAD_COPY } from '@/shared/copy/quad.ts';
import type { Source } from '@/shared/designer-ops/bindings.ts';
import { readInputs, scalarInputs } from '@/shared/designer-ops/inputs.ts';
import type { Op } from '@/shared/designer-ops/types.ts';
import { FormField, Input, Select, type SelectOption } from '../../../ui/index.ts';
import { useKept } from '../../../ui/keep.tsx';
import { useDesigner } from './context.tsx';

/** A text control that edits through the history; quick keystrokes become one undo step. */
export function TextEdit({
  label,
  value,
  op,
  merge,
  help,
  error,
  placeholder,
  type = 'text',
  className,
  inputProps,
  'data-tour': tour,
}: {
  label: string;
  value: string;
  /** Builds the op for the new text. */
  op: (text: string) => Op;
  merge: string;
  help?: string;
  error?: string;
  placeholder?: string;
  type?: string;
  className?: string;
  inputProps?: Record<string, string | number | undefined>;
  /** The Rehearsal anchor of the input. */
  'data-tour'?: string;
}) {
  const { edit } = useDesigner();
  return (
    <FormField label={label} help={help} error={error} className={className}>
      {(control) => (
        <Input
          {...control}
          {...inputProps}
          data-tour={tour}
          type={type}
          value={value}
          placeholder={placeholder}
          onChange={(e) => edit(op(e.target.value), merge)}
        />
      )}
    </FormField>
  );
}

/**
 * A text control for an identifier. Typing stays local; the name is applied on blur or Enter,
 * and only when `problem` finds nothing wrong, so a row never changes identity mid-keystroke.
 */
export function NameEdit({
  label,
  value,
  help,
  problem,
  onCommit,
}: {
  label: string;
  value: string;
  help?: string;
  problem: (text: string) => string | null;
  onCommit: (text: string) => void;
}) {
  // The draft is kept by label and value: a flip of the layout mid-typing keeps what was typed.
  const [draft, setDraft] = useKept<string | null>(`name-edit:${label}:${value}`, null);
  const [seen, setSeen] = useState(value);
  if (seen !== value) {
    setSeen(value);
    setDraft(null);
  }
  const text = draft ?? value;
  const setText = (next: string) => setDraft(next === value ? null : next);
  const error = text === value ? null : problem(text);
  const commit = () => {
    if (text === value) return;
    if (!problem(text)) onCommit(text);
    setDraft(null);
  };
  return (
    <FormField label={label} help={help} error={error ?? undefined}>
      {(control) => (
        <Input
          {...control}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            }
          }}
        />
      )}
    </FormField>
  );
}

/** A native select for short fixed lists, edited through the history. */
export function PickEdit({
  label,
  value,
  options,
  onPick,
  help,
  className,
  'data-tour': tour,
}: {
  label: string;
  value: string;
  options: readonly SelectOption[];
  onPick: (value: string) => void;
  help?: string;
  className?: string;
  /** The Rehearsal anchor of the select. */
  'data-tour'?: string;
}) {
  return (
    <FormField label={label} help={help} className={className}>
      {(control) => (
        <Select
          id={control.id}
          aria-describedby={control['aria-describedby']}
          options={options}
          value={value}
          data-tour={tour}
          onValueChange={onPick}
        />
      )}
    </FormField>
  );
}

const STATIC = '__static';
const EXPR = '__expr';
const SCAN = '__scan';
const QUAD = '__quad';

/** Where a value comes from: typed in the template, one input or a custom expression. */
export function SourcePicker({
  label,
  source,
  onChange,
  scanCode = false,
  quadCode = false,
  staticLabel = 'Text in the template',
  className,
  'data-tour': tour,
}: {
  label: string;
  source: Source;
  onChange: (source: Source) => void;
  scanCode?: boolean;
  /** Offers the QuadCode of the pass (typed text), not the full key. */
  quadCode?: boolean;
  staticLabel?: string;
  className?: string;
  /** The Rehearsal anchor of the select. */
  'data-tour'?: string;
}) {
  const { doc } = useDesigner();
  const inputs = scalarInputs(readInputs(doc.manifest));
  const options: SelectOption[] = [
    { value: STATIC, label: staticLabel },
    ...inputs.map((i) => ({ value: `in:${i.name}`, label: `Input: ${i.label}` })),
    ...(scanCode ? [{ value: SCAN, label: 'Scan code of the pass' }] : []),
    ...(quadCode ? [{ value: QUAD, label: `${QUAD_COPY.label} of the pass` }] : []),
    ...(source.kind === 'expr' ? [{ value: EXPR, label: 'Custom expression' }] : []),
  ];
  const value =
    source.kind === 'input'
      ? `in:${source.name}`
      : source.kind === 'scanCode'
        ? SCAN
        : source.kind === 'quadCode'
          ? QUAD
          : source.kind === 'expr'
            ? EXPR
            : STATIC;
  const known = options.some((o) => o.value === value);
  if (!known) options.push({ value, label: `Input: ${value.slice(3)} (missing)` });
  return (
    <PickEdit
      label={label}
      value={value}
      options={options}
      className={className}
      data-tour={tour}
      onPick={(v) => {
        if (v === STATIC) onChange({ kind: 'static' });
        else if (v === SCAN) onChange({ kind: 'scanCode' });
        else if (v === QUAD) onChange({ kind: 'quadCode' });
        else if (v === EXPR) return;
        else onChange({ kind: 'input', name: v.slice(3) });
      }}
    />
  );
}

/** A heading and a block of controls inside an inspector. */
export function Group({ title, children }: { title?: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={title ? id : undefined} className="grid gap-3">
      {title ? (
        <h3 id={id} className="text-xs font-medium uppercase tracking-wide text-fg-muted">
          {title}
        </h3>
      ) : null}
      {children}
    </section>
  );
}
