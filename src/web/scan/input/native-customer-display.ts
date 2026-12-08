import type { z } from 'zod';
import { CustomerBranding, CustomerDisplay, CustomerZone } from './native-reader-schemas.ts';

export type CustomerDisplayStatus =
  | 'ready'
  | 'checking'
  | 'accepted'
  | 'checkedOut'
  | 'rejected'
  | 'failed';
const READY = { status: 'ready' as CustomerDisplayStatus, inputId: null as string | null };

/** What the page tells the app's customer display; sent only while the app reports it available. */
export function createNativeCustomerDisplay(send: (message: object) => void) {
  let available = false;
  let last = READY;
  let branding: z.infer<typeof CustomerBranding> | null = null;
  let sound = false;
  let timeZone: string | undefined;
  let sentBranding: string | null = null;
  const syncBranding = () => {
    if (!available || !branding) return false;
    const serialized = JSON.stringify([branding, sound, timeZone]);
    if (serialized === sentBranding) return false;
    send({ op: 'customerBranding', branding, sound, ...(timeZone ? { timeZone } : {}) });
    sentBranding = serialized;
    return true;
  };
  return {
    /** From `capabilities`; returns the step that tells a display that just appeared what it missed. */
    capabilities(value: Record<string, unknown>) {
      const display = CustomerDisplay.safeParse(value.customerDisplay);
      const was = available;
      available = display.success && display.data.supported && display.data.available;
      if (!was && available) sentBranding = null;
      return () => {
        if (!was && available && last.status !== 'ready')
          send({ op: 'customerStatus', status: last.status });
        syncBranding();
      };
    },
    status(status: CustomerDisplayStatus, inputId: string | null = null) {
      const terminal = ['accepted', 'checkedOut', 'rejected', 'failed'].includes(last.status);
      if (status === 'ready' && terminal) {
        last = { status, inputId: null };
        return false;
      }
      if (last.status === status && last.inputId === inputId) return false;
      last = { status, inputId };
      if (!available) return false;
      send({ op: 'customerStatus', status });
      return true;
    },
    /** `sound` is the Screen's Sound setting; always sent as a boolean, since the display keeps the last value it was given. `zone` is the org's IANA zone, sent beside `sound`, never inside `branding`; a change resends. */
    branding(value: unknown, withSound = false, zone?: string) {
      const parsed = CustomerBranding.safeParse(value);
      if (!parsed.success) return false;
      branding = parsed.data;
      sound = withSound;
      const checked = CustomerZone.safeParse(zone);
      timeZone = checked.success ? checked.data : undefined;
      return syncBranding();
    },
    reset() {
      last = READY;
    },
  };
}
