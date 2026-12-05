import { z } from 'zod';
import { DEVICE_TYPES } from '../scan-roles.ts';
import { IdSchema, TimestampSchema } from './common.ts';
import {
  ScanHelpKindSchema,
  ScanHelpLevelSchema,
  ScanHelpRequesterClassSchema,
  ScanHelpResolvedBySchema,
  ScanHelpStateSchema,
  ScanHelpTopicSchema,
} from './scan-help.ts';
import { DeviceRoleSchema } from './scanners.ts';

/**
 * The only source of these webhook names. SD3 adds them to `WEBHOOK_EVENT_TYPES` when it
 * emits them, so an endpoint never subscribes to an event that cannot fire.
 */
export const SCAN_HELP_WEBHOOK_EVENTS = [
  'help_request.opened',
  'help_request.escalated',
  'help_request.resolved',
  'help_request.expired',
  'scanner.status_changed',
  'scanner.type_changed',
] as const;
export const ScanHelpWebhookEventSchema = z.enum(SCAN_HELP_WEBHOOK_EVENTS);
export type ScanHelpWebhookEvent = z.infer<typeof ScanHelpWebhookEventSchema>;

const helpData = {
  requestId: IdSchema,
  sessionId: IdSchema,
  scannerId: IdSchema,
  requesterClass: ScanHelpRequesterClassSchema,
  kind: ScanHelpKindSchema,
  topic: ScanHelpTopicSchema,
  level: ScanHelpLevelSchema,
  raisedAt: TimestampSchema,
};

export const HelpRequestOpenedDataSchema = z.object(helpData);
export const HelpRequestEscalatedDataSchema = z.object({
  ...helpData,
  level: z.literal('escalated'),
});
export const HelpRequestResolvedDataSchema = z.object({
  ...helpData,
  outcome: z.enum(['approved', 'denied', 'handled', 'cancelled']),
  resolvedBy: ScanHelpResolvedBySchema,
});
export const HelpRequestExpiredDataSchema = z.object({
  ...helpData,
  stage: z.enum(['request', 'grant']),
});
export const ScannerStatusSchema = z.enum([
  'offline',
  'online',
  'paused',
  'resumed',
  'lookup_locked',
  'network_refused',
]);
/** Kiosks only in v1. */
export const ScannerStatusChangedDataSchema = z.object({
  scannerId: IdSchema,
  sessionId: IdSchema,
  deviceRole: DeviceRoleSchema,
  status: ScannerStatusSchema,
});

/** An admin switched a device's type; `from` and `to` are device types. */
export const ScannerTypeChangedDataSchema = z.object({
  scannerId: IdSchema,
  sessionId: IdSchema,
  from: z.enum(DEVICE_TYPES),
  to: z.enum(DEVICE_TYPES),
});

export const SCAN_HELP_WEBHOOK_DATA = {
  'help_request.opened': HelpRequestOpenedDataSchema,
  'help_request.escalated': HelpRequestEscalatedDataSchema,
  'help_request.resolved': HelpRequestResolvedDataSchema,
  'help_request.expired': HelpRequestExpiredDataSchema,
  'scanner.status_changed': ScannerStatusChangedDataSchema,
  'scanner.type_changed': ScannerTypeChangedDataSchema,
} as const satisfies Record<ScanHelpWebhookEvent, z.ZodType>;

/** Requester doorbell states the server sends: the row's new state, or `coming` after `come_here`. */
export const SCAN_HELP_DOORBELL_STATES = [...ScanHelpStateSchema.options, 'coming'] as const;
/** `in_person` is retired (BL17): still parsed for one deploy, never sent. */
export const ScanHelpDoorbellStateSchema = z.enum([...SCAN_HELP_DOORBELL_STATES, 'in_person']);
export type ScanHelpDoorbellState = z.infer<typeof ScanHelpDoorbellStateSchema>;
/** The requester's doorbell `{help: {id, state}}`: a nudge to read the request again. */
export const ScanHelpDoorbellSchema = z.object({
  help: z.object({ id: IdSchema, state: ScanHelpDoorbellStateSchema }),
});

/** A note on a help request `{help: {id, noteId}}`: ids only, never the body. Sent to the other side. */
export const ScanHelpNoteDoorbellSchema = z.object({
  help: z.object({ id: IdSchema, noteId: IdSchema }),
});

/** A responder device's ring `{help: {id, expiresAt, level}}`: a nudge to open the request. */
export const ScanHelpRingSchema = z.object({
  help: z.object({ id: IdSchema, expiresAt: TimestampSchema, level: ScanHelpLevelSchema }),
});
/** The approver's receipt doorbell `{approval: {id}}`: a nudge to read the receipts again. */
export const ScanApprovalDoorbellSchema = z.object({ approval: z.object({ id: IdSchema }) });

/**
 * The reach actions that need a fresh PIN: under `scan.approvalPin: 'shared'`, on a Shared
 * device, a PIN older than `SHARED_REACH_CONFIRM_MS` gives 401 `REACH_CONFIRM_REQUIRED`.
 */
export const SCAN_REACH_FRESH_ACTIONS = [
  'approve',
  'deny',
  'remote_undo',
  'remote_sign_out',
  'kiosk_pause',
  'kiosk_resume',
] as const;
export type ScanReachFreshAction = (typeof SCAN_REACH_FRESH_ACTIONS)[number];
export const SHARED_REACH_CONFIRM_MS = 2 * 60_000;
