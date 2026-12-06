import { BRAND as LOBBY } from '@/generated/brand-marks/lobby.ts';
import { BRAND as MARQUEE } from '@/generated/brand-marks/marquee.ts';
import { BrandMark } from '@/web/ui/brand-mark.tsx';

/** The Marquee or Lobby mark beside a device kind's name; Staff devices and monitors have none. */
export function DeviceKindMark({ kind, mono }: { kind: string; mono?: boolean }) {
  const brand = kind === 'customer' ? MARQUEE : kind === 'kiosk' ? LOBBY : undefined;
  return brand ? <BrandMark brand={brand} size={20} mono={mono} /> : null;
}
