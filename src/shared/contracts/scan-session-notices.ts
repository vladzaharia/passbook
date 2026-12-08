import { z } from 'zod';
import { ScanSessionHelpShape } from './scan-session-help.ts';
import { ScanNoticeSchema } from './status.ts';

/**
 * `ScanSession.notices`: open notes that affect scanning, at most three, most serious first. The shapes of a note's
 * status and impact come from `status.ts`: changing them there changes this contract.
 */
export const ScanSessionNoticesShape = {
  notices: z.array(ScanNoticeSchema).max(3).optional(),
};

/** What a session says about the service: whether a manager can be called, and the open notes. */
export const ScanSessionStatusShape = { ...ScanSessionHelpShape, ...ScanSessionNoticesShape };

/**
 * The read side, for the scanner: a note it cannot read (a status or impact it does not know) is dropped, extra
 * items are trimmed, and anything else reads as no notices. The session never fails on a notice.
 */
export const ScanSessionStatusReadShape = {
  notices: z
    .preprocess(
      (value) =>
        Array.isArray(value)
          ? value.filter((item) => ScanNoticeSchema.safeParse(item).success).slice(0, 3)
          : undefined,
      ScanSessionNoticesShape.notices,
    )
    .catch(undefined),
};
