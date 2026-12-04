import { Info } from 'lucide-react';
import { type ReactNode, useId } from 'react';
import { Label, Switch, Tooltip } from '@/web/ui/index.ts';

/** The meaning of a setting, on hover and focus beside its label. */
export function InfoTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip content={children} plainTitle>
      <button
        type="button"
        aria-label={label}
        className="inline-flex size-5 cursor-pointer items-center justify-center rounded-full text-fg-muted hover:text-fg-strong"
      >
        <Info aria-hidden className="size-3.5" />
      </button>
    </Tooltip>
  );
}

/** A switch row whose label carries an InfoTip outside the label, so the switch keeps its plain name. */
export function InfoSwitchRow({
  label,
  info,
  checked,
  onCheckedChange,
}: {
  label: string;
  info: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="flex min-w-0 items-center gap-1.5">
        <Label htmlFor={id} className="text-fg-strong">
          {label}
        </Label>
        <InfoTip label={`About ${label}`}>{info}</InfoTip>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}
