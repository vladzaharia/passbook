import { Check } from 'lucide-react';
import { useState } from 'react';
import type { ScanningDevice, ScanningSession } from '@/shared/contracts/scanning-sessions.ts';
import { Select, toast } from '@/web/ui/index.ts';
import { mintPairing } from '../scanner-api.ts';
import { replacementName, withCleanup } from '../scanners/replace-api.ts';
import { useUpdateSessionDevice } from './api.ts';
import { sessionOps } from './device-replace.tsx';

type Detail = ScanningSession & { devices: ScanningDevice[] };
type Direction = 'inherit' | 'in' | 'out' | 'both';
interface Row {
  id: string;
  name: string;
}
const DIRECTIONS: { value: Direction; label: string }[] = [
  { value: 'inherit', label: 'Session default' },
  { value: 'in', label: 'Entry only' },
  { value: 'out', label: 'Exit only' },
  { value: 'both', label: 'Automatic in / out' },
];

/** A copy of the old device with a code that names it; the server removes the old one on pairing. */
export async function replacement(session: Detail, old: ScanningDevice) {
  const row = await sessionOps(session, old).create(replacementName(old.name));
  const pairing = await withCleanup(row.id, () => mintPairing(row.id, { replaces: old.id }));
  return { id: row.id, name: row.name, pairing };
}

/** A paired device: its direction, changeable now. */
export function PairedRow({ sessionId, device }: { sessionId: string; device: Row }) {
  const update = useUpdateSessionDevice(sessionId, device.id);
  const [direction, setDirection] = useState<Direction>('inherit');
  const save = (next: Direction) => {
    update.mutate(
      { overrides: next === 'inherit' ? {} : { direction: next } },
      { onError: (cause) => toast.error(cause, 'Could not save device') },
    );
  };
  return (
    <li className="flex flex-wrap items-center gap-2 border-t border-border py-2 first:border-t-0">
      <span className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium text-fg-strong">
        <Check aria-hidden className="size-4 shrink-0 text-success" />
        <span className="truncate">{device.name}</span>
      </span>
      <Select
        aria-label={`Direction for ${device.name}`}
        value={direction}
        options={DIRECTIONS}
        onValueChange={(v) => {
          setDirection(v as Direction);
          save(v as Direction);
        }}
      />
    </li>
  );
}
