import { SegmentedControl, Select } from '../../ui/index.ts';
import type { MappingDirection, MappingMaster, MappingRow } from './mapping.ts';

export interface DirectionConfig {
  /** The connector cannot write back: Out and Both stay off. */
  readOnly: boolean;
  /** The other side, as named on the master choice: "Square". */
  externalName: string;
}

/** Per-row direction (In, Out, Both) and, for Both, the master that wins a conflict. */
export function DirectionControl({
  row,
  config,
  disabled,
  onPatch,
}: {
  row: MappingRow;
  config: DirectionConfig;
  disabled?: boolean | undefined;
  onPatch: (next: Partial<MappingRow>) => void;
}) {
  const direction = row.direction ?? 'in';
  const reason = config.readOnly ? 'This connector is read only' : undefined;
  const off = disabled || config.readOnly;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-3">
      <SegmentedControl<MappingDirection>
        label="Direction"
        value={direction}
        onValueChange={(d) => onPatch({ direction: d })}
        options={[
          { value: 'in', label: 'In', disabled },
          { value: 'out', label: 'Out', disabled: off, ...(reason ? { reason } : {}) },
          { value: 'both', label: 'Both', disabled: off, ...(reason ? { reason } : {}) },
        ]}
      />
      {direction === 'both' ? (
        <Select
          aria-label="Master"
          disabled={disabled}
          value={row.master ?? ''}
          placeholder="Choose a master"
          onValueChange={(m) => onPatch({ master: m as MappingMaster })}
          options={[
            { value: 'platform', label: 'PassBook' },
            { value: 'external', label: config.externalName },
          ]}
        />
      ) : null}
    </div>
  );
}
