import {
  Check,
  CircleX,
  DoorOpen,
  Hourglass,
  Info,
  type LucideIcon,
  ScanLine,
  TriangleAlert,
  Undo2,
  WifiOff,
} from 'lucide-react';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import type { ScanOutcome } from '../machine/types.ts';

export type Tone = 'ok' | 'heads_up' | 'refused' | 'system';

/** The colour family of an outcome kind. A read saved offline is a check-in the door has taken. */
export const toneOf = (kind: ScanOutcome['kind']): Tone =>
  kind === 'ok' || kind === 'queued'
    ? 'ok'
    : kind === 'heads_up' || kind === 'refused'
      ? kind
      : 'system';

/** Held and refused interrupt the reader; ok and system wait their turn (via `ui/live-announcer.tsx`). */
export const liveOf = (tone: Tone): 'assertive' | 'polite' =>
  tone === 'heads_up' || tone === 'refused' ? 'assertive' : 'polite';

/** Every state a Screen shows. Each has its own colour, icon and words. */
export type ScreenTone =
  | 'ready'
  | 'checking'
  | 'accepted'
  | 'checkedOut'
  | 'rejected'
  | 'failed'
  | 'attention'
  | 'review'
  | 'undone'
  | 'offline';

export type ScreenSignal = 'brand' | 'success' | 'info' | 'danger' | 'warning';

export interface ScreenLook {
  signal: ScreenSignal;
  icon: LucideIcon;
  eyebrow: string;
  title: string;
  hint: string;
}

export const SCREEN: Record<ScreenTone, ScreenLook> = {
  ready: {
    signal: 'brand',
    icon: ScanLine,
    eyebrow: 'Welcome',
    title: CUSTOMER_COPY.welcome,
    hint: '',
  },
  checking: {
    signal: 'brand',
    icon: Hourglass,
    eyebrow: 'One moment',
    title: 'Checking pass',
    hint: '',
  },
  accepted: {
    signal: 'success',
    icon: Check,
    eyebrow: 'Welcome',
    title: "You're checked in",
    hint: '',
  },
  checkedOut: {
    signal: 'info',
    icon: DoorOpen,
    eyebrow: 'See you soon',
    title: "You're checked out",
    hint: '',
  },
  rejected: {
    signal: 'danger',
    icon: CircleX,
    eyebrow: 'Pass not accepted',
    title: 'Please see staff',
    hint: '',
  },
  failed: {
    signal: 'warning',
    icon: TriangleAlert,
    eyebrow: "Couldn't check",
    title: 'Try again or see staff',
    hint: '',
  },
  attention: {
    signal: 'warning',
    icon: TriangleAlert,
    eyebrow: 'One more check',
    title: 'Please see staff',
    hint: '',
  },
  review: { signal: 'brand', icon: Info, eyebrow: 'One moment', title: 'Checking pass', hint: '' },
  undone: { signal: 'info', icon: Undo2, eyebrow: 'Updated', title: 'Entry undone', hint: '' },
  offline: {
    signal: 'warning',
    icon: WifiOff,
    eyebrow: 'Offline',
    title: 'Offline',
    hint: CUSTOMER_COPY.reconnecting,
  },
};

/** Tones whose card carries no subject: a held or refused card on a Screen never names the person or the reason. */
export const SCREEN_ANONYMOUS: readonly ScreenTone[] = [
  'rejected',
  'failed',
  'attention',
  'offline',
];
