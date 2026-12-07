import type { z } from 'zod';
import { CustomerBranding, CustomerDisplay } from './native-reader-schemas.ts';

export type CustomerDisplayStatus =
  | 'ready'
  | 'checking'
  | 'accepted'
  | 'checkedOut'
  | 'rejected'
  | 'failed';
const TERMINAL: readonly CustomerDisplayStatus[] = ['accepted', 'checkedOut', 'rejected', 'failed'];

/** The customer-facing display's state and the ops that keep it in step with the app's `capabilities`. */
export function createCustomerDisplay(send: (message: object) => void) {
  let available = false;
  let last: { status: CustomerDisplayStatus; inputId: string | null } = {
    status: 'ready',
    inputId: null,
  };
  let branding: z.infer<typeof CustomerBranding> | null = null;
  let sound = false;
  let sentBranding: string | null = null;
  const syncBranding = () => {
    if (!available || !branding) return false;
    const serialized = JSON.stringify([branding, sound]);
    if (serialized === sentBranding) return false;
    send({ op: 'customerBranding', branding, sound });
    sentBranding = serialized;
    return true;
  };
  return {
    /** Reads `capabilities.customerDisplay`; true when it was available before this update. */
    update(value: unknown): boolean {
      const was = available;
      const display = CustomerDisplay.safeParse(value);
      available = display.success && display.data.supported && display.data.available;
      if (!was && available) sentBranding = null;
      return was;
    },
    /** After `update`: a display that just appeared gets the status and branding it missed. */
    announce(was: boolean) {
      if (!was && available && last.status !== 'ready')
        send({ op: 'customerStatus', status: last.status });
      syncBranding();
    },
    status(status: CustomerDisplayStatus, inputId: string | null = null) {
      if (status === 'ready' && TERMINAL.includes(last.status)) {
        last = { status, inputId: null };
        return false;
      }
      if (last.status === status && last.inputId === inputId) return false;
      last = { status, inputId };
      if (!available) return false;
      send({ op: 'customerStatus', status });
      return true;
    },
    /** `sound` is the Screen's Sound setting; always sent as a boolean, since the display keeps the last value it was given. */
    branding(value: unknown, withSound = false) {
      const parsed = CustomerBranding.safeParse(value);
      if (!parsed.success) return false;
      branding = parsed.data;
      sound = withSound;
      return syncBranding();
    },
    reset() {
      last = { status: 'ready', inputId: null };
    },
  };
}
