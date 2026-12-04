import {
  AddRow,
  ChoiceGroup,
  FormField,
  Input,
  RepeatCard,
  SegmentedControl,
  Select,
  useRepeatCards,
} from '../../../ui/index.ts';
import type { FieldDef } from '../schema-form/index.ts';
import { CHANGE_COPY as C } from './copy.ts';
import { type FieldRow, newRow, opLabel, opsFor, rowErrors } from './model.ts';
import { rowLine } from './row-text.ts';
import { ValueControl } from './value-control.tsx';

const UNITS = (['D', 'W', 'M', 'Y'] as const).map((value) => ({ value, label: C.units[value] }));

/** The chips of a collapsed card: what it does, or why it is not ready. */
const chipsOf = (
  row: FieldRow,
  field: FieldDef | undefined,
  error: string | undefined,
  timeZone: string,
): string[] => [error ?? rowLine(row, field, timeZone)];

/** One card per field: which field, what to do, and with what. */
export function FieldRows({
  fields,
  rows,
  onChange,
  showErrors,
  timeZone,
}: {
  fields: readonly FieldDef[];
  rows: readonly FieldRow[];
  onChange: (rows: FieldRow[]) => void;
  showErrors: boolean;
  timeZone: string;
}) {
  const errors = rowErrors(rows);
  const free = fields.filter((f) => !rows.some((r) => r.key === f.key));
  const cards = useRepeatCards(rows.map((r) => r.id));
  const patch = (id: string, next: Partial<FieldRow>) =>
    onChange(rows.map((r) => (r.id === id ? { ...r, ...next } : r)));
  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-3" aria-label={C.fields.legend}>
        {rows.map((row, i) => {
          const field = fields.find((f) => f.key === row.key);
          const ops = opsFor(field);
          const error = showErrors ? errors[row.id] : undefined;
          return (
            <li key={row.id}>
              <RepeatCard
                n={i + 1}
                title={field?.label ?? row.key}
                placeholder={C.fields.placeholder(i + 1)}
                summary={chipsOf(row, field, error, timeZone)}
                open={cards.isOpen(row.id)}
                autoFocus={cards.isFresh(row.id)}
                invalid={Boolean(error)}
                onToggle={() => cards.toggle(row.id)}
                onRemove={() => {
                  cards.removed(row.id);
                  onChange(rows.filter((r) => r.id !== row.id));
                }}
              >
                <FormField label={C.fields.field}>
                  {(control) => (
                    <Select
                      {...control}
                      options={fields
                        .filter((f) => f.key === row.key || free.includes(f))
                        .map((f) => ({ value: f.key, label: f.label }))}
                      value={row.key}
                      onValueChange={(key) => patch(row.id, { key, op: 'set', value: undefined })}
                    />
                  )}
                </FormField>
                <ChoiceGroup
                  idPrefix={`change-op-${row.id}`}
                  label={C.fields.operation}
                  layout="rows"
                  sections={[{ options: ops.map((o) => ({ value: o, label: opLabel(o) })) }]}
                  value={row.op}
                  onChange={(op) => patch(row.id, { op })}
                />
                {row.op === 'clear' ? (
                  <p className="text-sm text-fg-muted">
                    {C.fields.emptied(field?.label ?? row.key)}
                  </p>
                ) : row.op === 'set' && field ? (
                  <FormField label="Value" error={error}>
                    {(control) => (
                      <ValueControl
                        field={field}
                        value={row.value}
                        onChange={(value) => patch(row.id, { value })}
                        control={control}
                        timeZone={timeZone}
                      />
                    )}
                  </FormField>
                ) : (
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                    <FormField label={C.fields.amount} error={error}>
                      {(control) => (
                        <Input
                          {...control}
                          inputMode="decimal"
                          value={row.amount}
                          onChange={(e) => patch(row.id, { amount: e.target.value })}
                        />
                      )}
                    </FormField>
                    {row.op === 'extend' || row.op === 'shorten' ? (
                      <SegmentedControl
                        label={C.fields.unit}
                        options={UNITS}
                        value={row.unit}
                        onValueChange={(unit) => patch(row.id, { unit })}
                      />
                    ) : null}
                  </div>
                )}
              </RepeatCard>
            </li>
          );
        })}
      </ul>
      {fields.length === 0 ? <p className="text-sm text-fg-muted">{C.fields.none}</p> : null}
      {free.length > 0 ? (
        <AddRow
          label={C.fields.add}
          onAdd={() => {
            const first = free[0];
            if (!first) return;
            const id = crypto.randomUUID();
            onChange([...rows, newRow(first.key, id)]);
            cards.added(id);
          }}
        />
      ) : null}
    </div>
  );
}
