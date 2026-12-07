import { z } from 'zod';
import { ScreenInfoReadSchema } from './scan-screen.ts';
import { ScanLinkedSchema } from './scan-session-linked.ts';

/** `ScanSession` fields for screens: `screenInfo` is what a customer or monitor screen may know about its door (staff devices keep `templates`); `linked` is the Operator's Scanner screens for the linked feed, absent means none. */
export const ScanSessionScreenShape = {
  screenInfo: ScreenInfoReadSchema,
  linked: z.array(ScanLinkedSchema).optional(),
};
