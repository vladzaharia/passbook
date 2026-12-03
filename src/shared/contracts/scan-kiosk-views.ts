import { z } from 'zod';
import { KioskStaffSessionSchema } from './scan-kiosk.ts';
import { ScanSessionSchema } from './scan-session.ts';
import { ScanWorkspaceSchema } from './scanning-sessions.ts';

/** A kiosk's answer from the staff routes is its own projection; every other device gets the session. */
export const ScanSessionOrKioskSchema = z.union([ScanSessionSchema, KioskStaffSessionSchema]);
/** `POST /scan/device`: the workspace, or for a kiosk its staff projection. */
export const ScanWorkspaceOrKioskSchema = z.union([
  ScanWorkspaceSchema.nullable(),
  KioskStaffSessionSchema,
]);
