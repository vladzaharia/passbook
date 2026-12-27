import { TagHoldFailureSchema } from '../../../../shared/contracts/nfc-tag-writes.ts';
import { SCAN_COPY } from '../../../../shared/copy/scan.ts';
import { SCAN_TAG_PROGRAM_COPY } from '../../../../shared/copy/scan-tag-program.ts';
import { SCAN_TAG_COPY } from '../../../../shared/copy/scan-tags.ts';
import {
  KEY_COUNT_MISMATCH_COPY,
  KEY_ENDING_LABEL,
  KEY_HOLD_EXPIRED_COPY,
  KEY_HOLD_LABEL,
  KEY_HOLD_REFUSED_COPY,
  KEY_HOLD_UID_MISMATCH_COPY,
  KEY_LIFT_LABEL,
  keyDoneLabel,
  keyErrorCopy,
  keyProgressLabel,
} from '../../../../shared/copy/tag-job-errors.ts';
import {
  COUNT_MISMATCH,
  type HoldCode,
  type RunnerCode,
  type RunnerState,
} from '../runner-types.ts';

export type KeyAction = 'tryAgain' | 'nextTag' | 'cancel' | 'done';
export type KeyTone = 'working' | 'hold' | 'lift' | 'lost' | 'refused' | 'failed' | 'done';

export interface KeyView {
  tone: KeyTone;
  /** The one line the overlay leads with. */
  label: string;
  /** The tag being keyed, as `Keying n of m`, when the label is not it already. */
  meta: string | null;
  actions: KeyAction[];
}

/** The device-side codes: a hold the shell refused, or the device's own count check. */
export type DeviceCode = HoldCode | typeof COUNT_MISMATCH;

/** Exhaustive: a new `HoldCode` fails typecheck here until it has a label. */
export function deviceCodeLabel(code: DeviceCode): string {
  switch (code) {
    case 'HOLD_UID_MISMATCH':
      return KEY_HOLD_UID_MISMATCH_COPY;
    case 'HOLD_EXPIRED':
      return KEY_HOLD_EXPIRED_COPY;
    case 'HOLD_UNVERIFIED':
    case 'HOLD_INTENT_MISMATCH':
    case 'SESSION_NOT_READ':
      return KEY_HOLD_REFUSED_COPY;
    case COUNT_MISMATCH:
      return KEY_COUNT_MISMATCH_COPY;
    default: {
      const unhandled: never = code;
      return unhandled;
    }
  }
}

/** Every hold refusal the shell can answer, from the contract, plus the device's own count check. */
const DEVICE_CODES: readonly string[] = [...TagHoldFailureSchema.options, COUNT_MISMATCH];
const isDeviceCode = (code: RunnerCode): code is DeviceCode => DEVICE_CODES.includes(code);

const PROGRAM_FAILED = SCAN_TAG_PROGRAM_COPY.failed as Record<string, string>;
/** The words for any code a key job stops on. */
export function codeLabel(code: RunnerCode | null): string {
  if (code === null) return SCAN_TAG_PROGRAM_COPY.failed.TAG_PROGRAM_FAILED;
  if (isDeviceCode(code)) return deviceCodeLabel(code);
  return (
    keyErrorCopy(code) ?? PROGRAM_FAILED[code] ?? SCAN_TAG_PROGRAM_COPY.failed.TAG_PROGRAM_FAILED
  );
}

const next = (s: RunnerState): number =>
  Math.min((s.job?.doneCount ?? 0) + 1, s.job?.targetCount ?? 1);

/** The read-back after the script, for the reader in use. `ios`: the sheet usually still finds the tag. */
export interface ReadBackStep {
  transport: 'builtin' | 'usb';
  ios: boolean;
}
/** Android built-in and USB readers do not re-deliver a tag that never left the field. */
export const needsLift = (r: ReadBackStep): boolean => r.transport === 'usb' || !r.ios;

/**
 * What the key overlay shows for the runner's state; null when there is nothing to show.
 * `readBack` is set while the script is done and the fresh read is next (the page knows; the runner does not).
 */
export function keyView(s: RunnerState, readBack?: ReadBackStep): KeyView | null {
  if (s.job?.compact) {
    switch (s.phase) {
      case 'waitingTag':
        return {
          tone: 'working',
          label: s.job.passTitle ?? 'Test tag',
          meta: null,
          actions: ['cancel'],
        };
      case 'holding':
        return { tone: 'hold', label: 'Hold until verified', meta: null, actions: [] };
      case 'done':
        return { tone: 'done', label: 'Test tag verified', meta: null, actions: ['done'] };
      case 'failed':
        return { tone: 'failed', label: 'Set this tag aside', meta: null, actions: ['cancel'] };
    }
  }
  const m = s.job?.targetCount ?? 1;
  const progress = keyProgressLabel(next(s), m);
  switch (s.phase) {
    case 'idle':
    // A cancel ends the card once the tag in hand is finished: nothing is left to show.
    case 'cancelled':
      return null;
    case 'fetching':
    case 'ringing':
    case 'waitingTag':
      return { tone: 'working', label: progress, meta: null, actions: ['cancel'] };
    case 'holding':
      if (s.ending) return { tone: 'hold', label: KEY_ENDING_LABEL, meta: progress, actions: [] };
      if (readBack && needsLift(readBack))
        return { tone: 'lift', label: KEY_LIFT_LABEL, meta: progress, actions: [] };
      return { tone: 'hold', label: KEY_HOLD_LABEL, meta: progress, actions: [] };
    case 'done':
      return {
        tone: 'done',
        label: keyDoneLabel(s.job?.doneCount ?? m),
        meta: null,
        actions: ['done'],
      };
    case 'failed': {
      const refused = s.code !== null && isDeviceCode(s.code) && s.code !== COUNT_MISMATCH;
      const actions: KeyAction[] = [];
      if (s.canRetry) actions.push('tryAgain');
      // A device-level refusal is about this tag or this shell: another tag would meet the same check.
      if (s.canNext && !refused) actions.push('nextTag');
      actions.push('cancel');
      // A tag lost mid-write is not a refusal: hold it again.
      if (s.reason === 'moved' && s.code === null)
        return { tone: 'lost', label: KEY_HOLD_LABEL, meta: progress, actions };
      return {
        tone: refused ? 'refused' : 'failed',
        label: codeLabel(s.code),
        meta: progress,
        actions,
      };
    }
  }
}

/** The button words, from the scanner's own copy. */
export const KEY_ACTION_LABEL: Record<KeyAction, string> = {
  tryAgain: SCAN_COPY.actions.tryAgain,
  nextTag: SCAN_TAG_COPY.dock.tryAnother,
  cancel: SCAN_COPY.actions.cancel,
  done: SCAN_COPY.actions.done,
};
