import { ForbiddenError } from '../../platform/errors.ts';

/** One answer for every rejected badge on the device. */
export const overrideNotAccepted = (): ForbiddenError =>
  new ForbiddenError("This badge can't sign in here.", 'BADGE_NOT_ACCEPTED');
