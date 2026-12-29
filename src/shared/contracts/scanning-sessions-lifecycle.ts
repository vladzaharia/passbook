import { z } from 'zod';
import { IdSchema, PageQuerySchema, PlainLineSchema, TimestampSchema } from './common.ts';
import { TimeZoneSchema } from './scan.ts';
import { ZoneIdsSchema } from './scan-access.ts';
import { sessionSettingsPatch } from './scan-settings-patch.ts';
import { AdmitsSchema } from './scanners.ts';
import {
  ScanningSessionSettingsWriteSchema,
  ScanningSessionStatusSchema,
  SessionHoursSchema,
} from './scanning-sessions.ts';

const BoolQuery = z.enum(['true', 'false', '1', '0']).transform((v) => v === 'true' || v === '1');

/** `archived=true` lists only archived sessions; the default hides them. `inactiveSince`: no activity since that instant (ms). */
export const ScanningSessionQuerySchema = PageQuerySchema.extend({
  orgId: IdSchema.optional(),
  archived: BoolQuery.optional(),
  inactiveSince: z.coerce.number().int().min(0).optional(),
});

/** No defaults: a field that is absent is left as it is (a name-only edit keeps scope and settings). */
export const UpdateScanningSessionSchema = z.strictObject({
  name: PlainLineSchema(80).optional(),
  timeZone: TimeZoneSchema.optional(),
  accepts: AdmitsSchema.nullable().optional(),
  /** Null clears a Screen override or disables location history. */
  settings: sessionSettingsPatch(ScanningSessionSettingsWriteSchema)
    .extend({ profileHistoryZoneId: IdSchema.nullable().optional() })
    .optional(),
  zoneIds: ZoneIdsSchema.optional(),
  hours: SessionHoursSchema.nullable().optional(),
  status: ScanningSessionStatusSchema.optional(),
  remoteApprovals: z.boolean().optional(),
  /** With status `ended`: revoke every device of the session in the same write. Default false. */
  removeDevices: z.boolean().optional(),
  revision: TimestampSchema.optional(),
});
