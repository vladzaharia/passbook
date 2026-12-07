import { SwitchRow } from '../switch-row.tsx';

export interface ToggleRow {
  key: string;
  label: string;
  on: boolean;
}

interface ToggleListProps {
  /** Names the group of switches for assistive tech: the group's title from copy. */
  label: string;
  rows: readonly ToggleRow[];
  onChange: (key: string, on: boolean) => void;
}

function ToggleList({ label, rows, onChange }: ToggleListProps) {
  return (
    <fieldset aria-label={label} className="m-0 flex min-w-0 flex-col gap-4 border-0 p-0">
      {rows.map((row) => (
        <SwitchRow
          key={row.key}
          label={row.label}
          checked={row.on}
          onCheckedChange={(on) => onChange(row.key, on)}
        />
      ))}
    </fieldset>
  );
}

/** The Modules group's fields on a guest or lobby screen: one switch per module the kind offers. */
export function ModulesEditor(props: ToggleListProps) {
  return <ToggleList {...props} />;
}

/**
 * The How-to-scan group's fields: one switch per way a code is read (QR, LiveCode, NFC). The kit
 * draws the choice; the server's merge of ways across levels arrives as the group's effective lines.
 */
export function HowToScanEditor(props: ToggleListProps) {
  return <ToggleList {...props} />;
}
