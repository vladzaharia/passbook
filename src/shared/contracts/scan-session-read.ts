import { ScanSessionSchema } from './scan-session.ts';
import { ScanSessionStatusReadShape } from './scan-session-notices.ts';

/** The session as a device reads it: notices are tolerant, everything else is the strict form. */
export const ScanSessionReadSchema = ScanSessionSchema.extend(ScanSessionStatusReadShape);
