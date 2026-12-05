import { formatCalendarDate, formatDateTimeIn } from '../../../lib/format.ts';
import type { FieldDef } from '../schema-form/index.ts';
import { CHANGE_COPY as C } from './copy.ts';
import { type FieldRow, opLabel } from './model.ts';

/** A value as a person reads it: the option's label, Yes or No, a date or time in the org's zone. */
export function valueText(field: FieldDef | undefined, value: unknown, timeZone: string): string {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const option = field?.options?.find((o) => o.value === value);
  if (option) return option.label;
  if (typeof value === 'string') {
    if (field?.widget === 'datetime') {
      const at = Date.parse(value);
      return Number.isNaN(at) ? value : formatDateTimeIn(at, timeZone);
    }
    if (field?.widget === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value))
      return formatCalendarDate(value);
  }
  return String(value);
}

/** One field's change in a line: "set to Sam", "extend by 1 years". The card chip and the review band. */
export function rowLine(row: FieldRow, field: FieldDef | undefined, timeZone: string): string {
  if (row.op === 'clear') return opLabel('clear');
  if (row.op === 'set') return `${opLabel('set')} ${valueText(field, row.value, timeZone)}`.trim();
  const unit = row.op === 'extend' || row.op === 'shorten' ? ` ${C.units[row.unit]}` : '';
  return `${opLabel(row.op)} ${row.amount}${unit}`;
}
