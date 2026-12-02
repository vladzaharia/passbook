import type { KioskStatus } from '@/shared/contracts/scan-kiosk.ts';
import type { ScanningDevice } from '@/shared/contracts/scanning-sessions.ts';
import { StatusPill } from '@/web/ui/index.ts';
import { KIOSK_CHIP, kioskChipKey } from './kiosk-state.ts';

export function KioskStatusPill({
  device,
  screen,
  stopped,
}: {
  device: Pick<ScanningDevice, 'revoked' | 'paired' | 'online'>;
  screen: KioskStatus['screen'] | undefined;
  stopped?: boolean;
}) {
  const key = kioskChipKey(device, screen, stopped);
  const chip = KIOSK_CHIP[key];
  return (
    <StatusPill status={key} tone={chip.tone}>
      {chip.label}
    </StatusPill>
  );
}
