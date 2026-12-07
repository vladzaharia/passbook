import { type ReactNode, useId } from 'react';
import { Button } from '../button.tsx';
import { Card, CardBody, CardHeader } from '../card.tsx';
import { SETTINGS_COPY } from './copy.ts';
import { EffectiveLines } from './effective-lines.tsx';
import { GroupGate, type GroupGateProps } from './group-gate.tsx';
import { SourceChip } from './source-chip.tsx';
import type { EffectiveLine, Source } from './types.ts';

export interface SecurityRowSpec {
  key: string;
  label: string;
  /**
   * The field's control, owned by the adapter. A function receives the ids of the row's note and
   * error so the control can carry `aria-describedby` itself; a node is wrapped in a group that does.
   */
  control: ReactNode | ((a11y: { describedBy: string | undefined }) => ReactNode);
  /** The server's strictest-wins result, with the level it came from. */
  effective?: readonly EffectiveLine[];
  source?: Source;
  /** A fact under the control ("Needs a manager."). */
  note?: ReactNode;
  /** A refusal under the control ("Track in/out is not allowed for a lobby."), one sentence. */
  error?: string;
  /** A plan gate for this row alone: the row shows "Included from <plan>" instead of the control. */
  gate?: Omit<GroupGateProps, 'title'>;
}

export interface SecurityCardProps {
  title: string;
  rows: readonly SecurityRowSpec[];
  dirty: boolean;
  saving?: boolean;
  /** Runs its own step-up where the adapter needs one. */
  onSave: () => void;
  onDiscard: () => void;
  saveLabel?: string;
  discardLabel?: string;
}

function SecurityRow({ row }: { row: SecurityRowSpec }) {
  const id = useId();
  const noteId = row.note ? `${id}-note` : undefined;
  const errorId = row.error ? `${id}-error` : undefined;
  const describedBy = [noteId, errorId].filter(Boolean).join(' ') || undefined;
  if (row.gate) return <GroupGate title={row.label} {...row.gate} />;
  const control =
    typeof row.control === 'function' ? (
      row.control({ describedBy })
    ) : (
      <fieldset
        aria-label={row.label}
        aria-describedby={describedBy}
        className="m-0 min-w-0 border-0 p-0"
      >
        {row.control}
      </fieldset>
    );
  return (
    <div className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0" data-security-row={row.key}>
      <div className="flex min-h-6 flex-wrap items-center gap-2 text-sm font-medium text-fg-strong">
        {row.label}
        {row.source ? <SourceChip source={row.source} /> : null}
      </div>
      {control}
      {row.note ? (
        <p id={noteId} className="text-xs text-fg-muted">
          {row.note}
        </p>
      ) : null}
      {row.error ? (
        <p id={errorId} className="text-xs font-medium text-danger">
          {row.error}
        </p>
      ) : null}
      <EffectiveLines lines={row.effective} />
    </div>
  );
}

/**
 * Outside the sheet, with its own Save. It takes no preset, no Override and no Reset: a preset can
 * never reach it, because it has no props that carry one. The footer's height is reserved, so the
 * card does not grow when the first edit shows Discard and Save.
 */
export function SecurityCard({
  title,
  rows,
  dirty,
  saving = false,
  onSave,
  onDiscard,
  saveLabel = SETTINGS_COPY.save,
  discardLabel = SETTINGS_COPY.discard,
}: SecurityCardProps) {
  return (
    <Card data-security-card>
      <CardHeader title={title} />
      <CardBody className="flex flex-col p-4">
        <div className="flex flex-col divide-y divide-border">
          {rows.map((row) => (
            <SecurityRow key={row.key} row={row} />
          ))}
        </div>
        <div className="flex min-h-12 items-end justify-end gap-2 pt-4" data-security-footer>
          {dirty ? (
            <>
              <Button variant="ghost" onClick={onDiscard} disabled={saving}>
                {discardLabel}
              </Button>
              <Button variant="primary" onClick={onSave} loading={saving}>
                {saveLabel}
              </Button>
            </>
          ) : null}
        </div>
      </CardBody>
    </Card>
  );
}
