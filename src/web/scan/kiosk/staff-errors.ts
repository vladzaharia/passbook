import { KIOSK_COPY } from '../../../shared/copy/scan-kiosk.ts';
import { ScanApiError } from '../api/scan-api.ts';

const S = KIOSK_COPY.staff;

/** One sentence per server code the staff menu can meet: what happened, what to do. */
const BY_CODE: Record<string, string> = {
  KIOSK_PIN_LOCKED: S.pinLocked,
  KIOSK_STAFF_SIGN_IN_OFF: S.signInOff,
  KIOSK_PIN_RESET: S.pinReset,
  KIOSK_PAUSED: S.paused,
  KIOSK_NETWORK: S.network,
  KIOSK_NOT_ALLOWED: S.tooLow,
  STAFF_REQUIRED: S.signInAgain,
  KIOSK_NO_REFUSAL: S.noRefusal,
  KIOSK_HANDLE_STALE: S.noRefusal,
  KIOSK_REFUSAL_NOT_OVERRIDABLE: S.notOverridable,
  PIN_INVALID: S.pinWrong,
  // Several people share this PIN: the kiosk never asks for a name, so it reads as a wrong PIN.
  STAFF_NAME_REQUIRED: S.pinWrong,
  no_staff: S.pinWrong,
};

export const staffErrorText = (code: string): string => BY_CODE[code] ?? S.failed;

/** The text for a thrown staff call. */
export const staffErrorOf = (error: unknown): string =>
  staffErrorText(error instanceof ScanApiError ? error.code : '');
