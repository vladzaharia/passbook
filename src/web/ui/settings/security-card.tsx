import type { ReactNode } from 'react';
import { Button } from '../button.tsx';
import { Card, CardBody, CardHeader } from '../card.tsx';
import { EffectiveLines } from './effective-lines.tsx';
import { SourceChip } from './source-chip.tsx';
import type { EffectiveLine, Source } from './types.ts';

export interface SecurityRowSpec {
  key: string;
  label: string;
  /** The field's control, owned by the adapter. */
  control: ReactNode;
  /** The server's strictest-wins result, with the level it came from. */
  effective?: readonly EffectiveLine[];
  source?: Source;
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
}

/**
 * Outside the sheet, with its own Save. It takes no preset, no Override and no Reset: a preset can
 * never reach it, because it has no props that carry one.
 */
export function SecurityCard({
  title,
  rows,
  dirty,
  saving = false,
  onSave,
  onDiscard,
  saveLabel = 'Save',
}: SecurityCardProps) {
  return (
    <Card data-security-card>
      <CardHeader title={title} />
      <CardBody className="flex flex-col divide-y divide-border p-4">
        {rows.map((row) => (
          <div key={row.key} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
            <div className="flex min-h-6 flex-wrap items-center gap-2 text-sm font-medium text-fg-strong">
              {row.label}
              {row.source ? <SourceChip source={row.source} /> : null}
            </div>
            {row.control}
            <EffectiveLines lines={row.effective} />
          </div>
        ))}
        {dirty ? (
          <div className="flex items-center justify-end gap-2 pt-4">
            <Button variant="ghost" onClick={onDiscard} disabled={saving}>
              Discard
            </Button>
            <Button variant="primary" onClick={onSave} loading={saving}>
              {saveLabel}
            </Button>
          </div>
        ) : null}
      </CardBody>
    </Card>
  );
}
