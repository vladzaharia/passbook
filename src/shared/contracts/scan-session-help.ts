import { z } from 'zod';

/** `ScanSession.help`: whether this device can call a manager now. Absent reads as unavailable. */
export const ScanSessionHelpShape = {
  help: z.object({ available: z.boolean() }).optional(),
};

export const sessionHelpAvailable = (session: { help?: { available: boolean } | undefined }) =>
  session.help?.available === true;
