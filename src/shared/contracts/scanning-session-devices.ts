import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common.ts';
import { ScanRoleSchema } from './scan.ts';
import { ScanSurfaceSchema } from './scanning-sessions.ts';

/** The scanners of this device's session, for a Desk or Manager: who is connected now. */
export const SessionDevicesSchema = z.object({
  items: z
    .array(
      z.object({
        id: IdSchema,
        name: z.string(),
        surface: ScanSurfaceSchema,
        /** A kiosk is the one kind reach pauses and resumes. */
        deviceRole: z.enum(['scan', 'kiosk']),
        /** The signed-in person, first name only; null with no binding. */
        signedIn: z.object({ firstName: z.string(), role: ScanRoleSchema }).nullable(),
        lastScanAt: TimestampSchema.nullable(),
        /** Help requests this device raised that are still open or claimed. */
        openRequests: z.number().int().nonnegative(),
        /** Paused from reach. */
        paused: z.boolean(),
        /** Zone ids the device covers; null is every zone. */
        coverage: z.array(IdSchema).nullable(),
        /** An open hub socket, or contact within two minutes. */
        online: z.boolean(),
        lastSeenAt: TimestampSchema.nullable(),
        /** The device asking. */
        self: z.boolean(),
      }),
    )
    .max(50),
});
export type SessionDevices = z.infer<typeof SessionDevicesSchema>;
