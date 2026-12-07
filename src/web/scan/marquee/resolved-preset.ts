import type { z } from 'zod';
import type { MarqueeResolvedPresetSchema } from '../../../shared/contracts/scan-device.ts';

/** Window event: the preset this device draws changed, so the device report can carry it. */
export const RESOLVED_PRESET_EVENT = 'passbook:scan-resolved-preset';

type Resolved = z.infer<typeof MarqueeResolvedPresetSchema>;

/** The preset the live Marquee screen draws now; null when this device shows no Marquee screen. */
let resolved: Resolved | null = null;

export const resolvedPreset = {
  set(id: Resolved | null) {
    if (id === resolved) return;
    resolved = id;
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(RESOLVED_PRESET_EVENT));
  },
  get: () => resolved,
};
