import { type ReactNode, useId } from 'react';
import { cn } from '../lib/cn.ts';
import { Label } from './label.tsx';

export interface FieldControlProps {
  id: string;
  'aria-describedby': string | undefined;
  'aria-invalid': true | undefined;
  'aria-required': true | undefined;
}

export interface FormFieldProps {
  label: ReactNode;
  help?: ReactNode;
  error?: string | undefined;
  /** Sets aria-required. Required fields carry no mark; optional ones say so. */
  required?: boolean;
  /** A muted "Optional" at the right of the label. */
  optional?: boolean;
  /** Beside the label, outside it (an `InfoTip`), so the control keeps its plain name. */
  info?: ReactNode;
  className?: string;
  /** Receives the id and aria props to spread on the control. */
  children: (control: FieldControlProps) => ReactNode;
}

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
  // The error replaces the help; the control points at whichever shows.
  const errorId = error ? `${id}-error` : undefined;
  const helpId = help && !error ? `${id}-help` : undefined;
  const describedBy = errorId ?? helpId;
  return (
    <div data-field="" className={cn('flex flex-col', className)}>
      <div className="mb-2 flex min-w-0 items-center gap-1.5">
        <Label htmlFor={id}>{label}</Label>
        {info}
        {optional ? (
          <span data-optional="" className="ml-auto text-xs text-fg-muted">
            Optional
          </span>
        ) : null}
      </div>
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
