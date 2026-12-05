import { Ban, Layers, Pencil } from 'lucide-react';
import { ChoiceGroup, type ChoiceOption } from '../../../ui/index.ts';
import { CHANGE_COPY as C } from './copy.ts';
import { FieldRows } from './field-rows.tsx';
import type { ChangeKind } from './model.ts';
import type { ChangeWizard } from './use-change-wizard.ts';

const KINDS: readonly ChoiceOption<ChangeKind>[] = [
  { value: 'fields', label: C.kinds.fields, line: C.kindLine.fields, icon: Pencil },
  { value: 'design', label: C.kinds.design, line: C.kindLine.design, icon: Layers },
  { value: 'void', label: C.kinds.void, line: C.kindLine.void, icon: Ban },
];

/** C1: what to do to the passes: set fields, move to the latest design, or void. */
export function ChangeStep({
  w,
  which,
  showErrors,
}: {
  w: ChangeWizard;
  which: string;
  showErrors: boolean;
}) {
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm font-medium text-fg-strong">{which}</p>
      <ChoiceGroup
        idPrefix="change-kind"
        label="Kind of change"
        hideLabel
        layout="tiles"
        columns={3}
        sections={[{ options: KINDS }]}
        value={w.kind}
        onChange={w.chooseKind}
      />
      {w.kind === 'fields' ? (
        <FieldRows
          fields={w.fields}
          rows={w.rows}
          onChange={w.setRows}
          showErrors={showErrors}
          timeZone={w.timeZone}
        />
      ) : null}
    </div>
  );
}
