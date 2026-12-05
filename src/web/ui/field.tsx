import { createContext, type ReactNode, useContext, useId } from 'react';
import { cn } from '../lib/cn.ts';
import { Label } from './label.tsx';

export interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
  'aria-required': true | undefined;
}

/**
 * How a form marks what must be filled in. `required` (the default): a danger `*` after the
 * label. `optional` (wizards): no mark on required fields, a muted "Optional" on the rest.
 */
export type FieldConvention = 'required' | 'optional';

const Convention = createContext<FieldConvention>('required');

export const FieldConventionProvider = Convention.Provider;

/** A field is either required or optional, never both. */
type Need = { required?: boolean; optional?: never } | { required?: false; optional?: boolean };

export type FormFieldProps = Need & {
  label: ReactNode;
  help?: ReactNode;
  error?: string | undefined;
  /** Beside the label, outside it (an `InfoTip`), so the control keeps its plain name. */
  info?: ReactNode;
  className?: string;
  /** Receives the id and aria props to spread on the control. */
  children: (control: FieldControlProps) => ReactNode;
};

export function FormField({
  label,
  help,
  error,
  required,
  optional,
  info,
  className,
  children,
}: FormFieldProps) {
  const id = useId();
  const convention = useContext(Convention);
  // The error replaces the help; the control points at whichever shows.
  const errorId = error ? `${id}-error` : undefined;
  const helpId = help && !error ? `${id}-help` : undefined;
  const describedBy = errorId ?? helpId;
  const tag =
    convention === 'optional' && optional ? (
      <span data-optional="" className="ml-auto text-xs text-fg-muted">
        Optional
      </span>
    ) : null;
  const row = Boolean(info || tag);
  const label_ = (
    <Label htmlFor={id} className={row ? undefined : 'mb-2'}>
      {label}
      {convention === 'required' && required ? (
        <span aria-hidden data-required-mark="" className="ml-0.5 text-danger">
          *
        </span>
      ) : null}
    </Label>
  );
  return (
    // data-field: a read-only or disabled control hides the required mark (kit-controls.css).
    <div data-field="" className={cn('flex flex-col', className)}>
      {row ? (
        <div className="mb-2 flex min-w-0 items-center gap-1.5">
          {label_}
          {info}
          {tag}
        </div>
      ) : (
        label_
      )}
      {children({
        id,
        'aria-describedby': describedBy,
        'aria-invalid': error ? true : undefined,
        'aria-required': required ? true : undefined,
      })}
      {error ? (
        <p id={errorId} className="mt-1 max-w-[65ch] text-xs text-danger">
          {error}
        </p>
      ) : help ? (
        <p id={helpId} className="mt-1 max-w-[65ch] text-xs text-fg-muted">
          {help}
        </p>
      ) : null}
    </div>
  );
}
