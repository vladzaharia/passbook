import { useNavigate } from '@tanstack/react-router';
import {
  ArrowLeftRight,
  ChevronRight,
  Coffee,
  DoorOpen,
  Fence,
  Gauge,
  Layers,
  PackageCheck,
  Presentation,
  Ticket,
} from 'lucide-react';
import { useState } from 'react';
import type { ScanSetupPreset } from '@/shared/contracts/scan-setup-intent.ts';
import { Button, ChoiceGroup } from '@/web/ui/index.ts';
import { PRESETS, presetLabel } from './draft.ts';

const ICON = {
  front_desk: DoorOpen,
  event_night: Ticket,
  venue: Layers,
  club: ArrowLeftRight,
  conference: Presentation,
  gates: Fence,
  counter: Coffee,
  pickup: PackageCheck,
  capacity: Gauge,
} as const satisfies Record<ScanSetupPreset, unknown>;

/** The starting points as tiles. Enter or Start opens the wizard with that preset's answers. */
export function PresetTiles({ orgId }: { orgId: string }) {
  const navigate = useNavigate();
  const [pick, setPick] = useState<ScanSetupPreset>();
  const start = () => {
    if (!pick) return;
    void navigate({
      to: '/admin/o/$orgId/scanning/setup',
      params: { orgId },
      search: { preset: pick },
    });
  };
  return (
    <div className="grid w-full max-w-3xl gap-4">
      <ChoiceGroup<ScanSetupPreset>
        label="Setup"
        hideLabel
        idPrefix="setup-preset"
        layout="tiles"
        columns={3}
        value={pick}
        onChange={setPick}
        onCommit={start}
        sections={[
          {
            options: PRESETS.map((p) => ({ value: p, label: presetLabel(p), icon: ICON[p] })),
          },
        ]}
      />
      <div className="flex justify-end">
        <Button disabled={!pick} iconEnd={<ChevronRight aria-hidden />} onClick={start}>
          Start
        </Button>
      </div>
    </div>
  );
}
