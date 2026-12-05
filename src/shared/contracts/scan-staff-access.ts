import { z } from 'zod';
import { IdSchema, ModeSchema } from './common.ts';

/** `POST /scanning-sessions/join-staff`: a linked staff person joins a session as a scanning device. */
export const JoinStaffScanningSessionSchema = z.strictObject({
  sessionId: IdSchema,
  deviceKey: z.uuid(),
});

/** `GET /scan/me/access`: the organizations the signed-in person is linked to as staff, with open sessions. */
export const StaffAccessSessionSchema = z.object({
  id: IdSchema,
  name: z.string(),
  mode: ModeSchema,
  timeZone: z.string(),
});
export const StaffAccessOrgSchema = z.object({
  orgId: IdSchema,
  orgName: z.string(),
  staffId: IdSchema,
  sessions: z.array(StaffAccessSessionSchema),
});
export const StaffAccessSchema = z.object({ orgs: z.array(StaffAccessOrgSchema) });
export type StaffAccess = z.infer<typeof StaffAccessSchema>;
