import {
  ConciergeBell,
  DoorOpen,
  Hourglass,
  Info,
  type LucideIcon,
  ScanLine,
  Undo2,
} from 'lucide-react';
import { SCAN_REASON_COPY } from '../../../shared/copy/scan.ts';
import { CUSTOMER_COPY } from '../../../shared/copy/scan-customer.ts';
import { STATE_COPY } from '../../../shared/copy/states.ts';

/** Every state a Screen shows. Each has its own colour, icon and words. Accepted is the verdict's green check; pause bars mean not checked (error, offline); a held or refused card shows the desk bell, never a red mark. */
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

export type ScreenSignal = 'brand' | 'success' | 'info' | 'slate';

export interface ScreenLook {
  signal: ScreenSignal;
  /** Verdict screens draw the shared VerdictGlyph; every other state is an outline icon. */
  verdict?: 'ok' | 'system';
  icon?: LucideIcon;
  eyebrow: string;
  title: string;
  hint: string;
}

export const SCREEN: Record<ScreenTone, ScreenLook> = {
  ready: {
    signal: 'brand',
    icon: ScanLine,
    eyebrow: CUSTOMER_COPY.eyebrowWelcome,
    title: CUSTOMER_COPY.welcome,
    hint: '',
  },
  checking: {
    signal: 'brand',
    icon: Hourglass,
    eyebrow: CUSTOMER_COPY.eyebrowChecking,
    title: CUSTOMER_COPY.checkingPass,
    hint: '',
  },
  accepted: {
    signal: 'success',
    verdict: 'ok',
    eyebrow: CUSTOMER_COPY.eyebrowWelcome,
    title: CUSTOMER_COPY.checkedIn,
    hint: '',
  },
  checkedOut: {
    signal: 'info',
    icon: DoorOpen,
    eyebrow: CUSTOMER_COPY.eyebrowCheckedOut,
    title: CUSTOMER_COPY.checkedOut,
    hint: '',
  },
  rejected: {
    signal: 'slate',
    icon: ConciergeBell,
    eyebrow: '',
    title: CUSTOMER_COPY.refusedLine,
    hint: '',
  },
  failed: {
    signal: 'slate',
    verdict: 'system',
    eyebrow: '',
    title: STATE_COPY.errorTitle,
    hint: '',
  },
  attention: {
    signal: 'slate',
    icon: ConciergeBell,
    eyebrow: '',
    title: CUSTOMER_COPY.refusedLine,
    hint: '',
  },
  review: {
    signal: 'brand',
    icon: Info,
    eyebrow: CUSTOMER_COPY.eyebrowChecking,
    title: CUSTOMER_COPY.checkingPass,
    hint: '',
  },
  undone: {
    signal: 'info',
    icon: Undo2,
    eyebrow: CUSTOMER_COPY.eyebrowUndone,
    title: CUSTOMER_COPY.entryUndone,
    hint: '',
  },
  offline: {
    signal: 'slate',
    verdict: 'system',
    eyebrow: '',
    title: SCAN_REASON_COPY.network.headline,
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
