import { SCAN_HELP_COPY } from '@/shared/copy/scan-help.ts';
import { BrandMark } from '@/web/ui/brand-mark.tsx';
import { brandOfDeviceName } from './device-kind-brand.ts';

/** The brand mark beside a device kind's name, when the name is a brand's (Marquee; Lobby once the copy says so). */
export function DeviceKindMark({
  kind,
  mono,
  size = 20,
}: {
  kind: keyof typeof SCAN_HELP_COPY.kind;
  mono?: boolean;
  size?: number;
}) {
  const brand = brandOfDeviceName(SCAN_HELP_COPY.kind[kind]);
  return brand ? <BrandMark brand={brand} size={size} mono={mono} /> : null;
}
