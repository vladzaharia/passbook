import type { z } from 'zod';
import {
  type CustomerReviewCommand,
  CustomerReviewResultSchema,
} from '../../../shared/contracts/profile-customer.ts';
import type { BadgePinSchema, BadgeSignInSchema } from '../../../shared/contracts/scan-badges.ts';
import { KioskHostResultSchema } from '../../../shared/contracts/scan-hosts.ts';
import {
  type KioskCodeSchema,
  KioskConfigReadSchema,
  type KioskConfirmSchema,
  KioskHeartbeatResultSchema,
  type KioskHeartbeatSchema,
  type KioskLookupSchema,
  KioskPausedSchema,
  type KioskStaffAdmitSchema,
  type KioskStaffExitSchema,
  KioskStaffSessionSchema,
  KioskUnpairedSchema,
  KioskViewSchema,
  type KioskWalkInSchema,
} from '../../../shared/contracts/scan-kiosk.ts';
import {
  type KioskBatchRequestSchema,
  KioskBatchResultSchema,
  type KioskHelpRaiseSchema,
  KioskHelpViewSchema,
  KioskLiveSnapshotSchema,
  KioskRosterSchema,
  type KioskScanSchema,
  KioskStaffLookupResultSchema,
  type KioskStaffLookupSchema,
} from '../../../shared/contracts/scan-kiosk-api.ts';
import type {
  KioskApprovePinSchema,
  KioskApproveSchema,
} from '../../../shared/contracts/scan-kiosk-approval.ts';
import {
  type ProfilePreflight,
  ProfilePreflightResultSchema,
} from '../../../shared/contracts/scan-profile-checks.ts';
import type { ScanApi } from '../api/scan-api.ts';
import { badgeSend } from '../api/scan-api-badge.ts';
import { type Call, rosterQuery } from '../api/scan-api-support.ts';

type Body<S extends z.ZodType> = z.input<S>;
const seg = encodeURIComponent;

/**
 * The kiosk's device endpoints (`KIOSK_ALLOWED_ENDPOINTS`) over the scan client's own request
 * function: same credential, CSRF, retries and typed answers. Lookup, code and confirm never auto-retry:
 * each send can spend a guess from the device's budget or a single-use handle. Paths are relative to `/api/v1/scan`.
 */
export function createKioskApi(api: Pick<ScanApi, 'request'>) {
  const { request } = api;
  const badge = badgeSend(request);
  return {
    config: (call?: Call) =>
      request('GET', '/kiosk/config', KioskConfigReadSchema, undefined, call),
    heartbeat: (body: Body<typeof KioskHeartbeatSchema>, call?: Call) =>
      request('POST', '/kiosk/heartbeat', KioskHeartbeatResultSchema, body, call),
    profilePreflight: (body: ProfilePreflight, signal: AbortSignal) =>
      request('POST', '/profile-checks', ProfilePreflightResultSchema, body, {
        signal,
        sensitive: true,
        retry: false,
      }),
    profileCustomer: (id: string, body: CustomerReviewCommand, signal?: AbortSignal) =>
      request('POST', `/profile-checks/${seg(id)}/customer`, CustomerReviewResultSchema, body, {
        sensitive: true,
        retry: false,
        ...(signal ? { signal } : {}),
      }),
    scan: (body: Body<typeof KioskScanSchema>, call?: Call) =>
      request('POST', '', KioskViewSchema, body, call),
    lookup: (body: Body<typeof KioskLookupSchema>, call?: Call) =>
      request('POST', '/kiosk/lookup', KioskViewSchema, body, { ...call, retry: false }),
    code: (body: Body<typeof KioskCodeSchema>, call?: Call) =>
      request('POST', '/kiosk/code', KioskViewSchema, body, { ...call, retry: false }),
    confirm: (body: Body<typeof KioskConfirmSchema>, call?: Call) =>
      request('POST', '/kiosk/confirm', KioskViewSchema, body, { ...call, retry: false }),
    approvePin: (body: Body<typeof KioskApprovePinSchema>, call?: Call) =>
      request('POST', '/kiosk/approve/pin', KioskViewSchema, body, { ...call, retry: false }),
    approve: (body: Body<typeof KioskApproveSchema>, call?: Call) =>
      request('POST', '/kiosk/approve', KioskViewSchema, body, { ...call, retry: false }),
    hosts: (q: string, call?: Call) =>
      request('GET', `/kiosk/hosts?q=${seg(q)}`, KioskHostResultSchema, undefined, {
        ...call,
        retry: false,
      }),
    walkIn: (body: Body<typeof KioskWalkInSchema>, call?: Call) =>
      request('POST', '/kiosk/walk-in', KioskViewSchema, body, call),
    revokeHandoff: (id: string, call?: Call) =>
      request('POST', `/kiosk/handoff/${seg(id)}/revoke`, null, {}, call),
    roster: (cursor?: string, since?: number, call?: Call) =>
      request(
        'GET',
        `/kiosk/roster${rosterQuery(cursor, since)}`,
        KioskRosterSchema,
        undefined,
        call,
      ),
    batch: (body: Body<typeof KioskBatchRequestSchema>, call?: Call) =>
      request('POST', '/kiosk/batch', KioskBatchResultSchema, body, call),
    live: (cursor?: string | null, call?: Call) =>
      request(
        'GET',
        `/kiosk/live${cursor ? `?cursor=${seg(cursor)}` : ''}`,
        KioskLiveSnapshotSchema,
        undefined,
        call,
      ),
    raiseHelp: (body: Body<typeof KioskHelpRaiseSchema>, call?: Call) =>
      request('POST', '/help', KioskHelpViewSchema, body, call),
    cancelHelp: (id: string, call?: Call) =>
      request('POST', `/help/${seg(id)}/cancel`, KioskHelpViewSchema, {}, call),
    help: (id: string, call?: Call) =>
      request('GET', `/help/${seg(id)}`, KioskHelpViewSchema, undefined, call),
    /** The staff PIN session on the shared route: a kiosk is answered with who is in and when it ends, never the session. */
    staffSignIn: (body: { pin: string }, call?: Call) =>
      request('POST', '/staff', KioskStaffSessionSchema, body, { ...call, retry: false }),
    /** The badge on the same route family; a kiosk is answered with the projection too. `BadgePinRequired` carries the PIN step. */
    staffBadge: (body: z.input<typeof BadgeSignInSchema>, call?: Call) =>
      badge('/staff/badge', KioskStaffSessionSchema, body, call),
    staffBadgePin: (body: z.input<typeof BadgePinSchema>, call?: Call) =>
      badge('/staff/badge/pin', KioskStaffSessionSchema, body, call),
    staffSignOut: (call?: Call) =>
      request('DELETE', '/staff', KioskStaffSessionSchema, undefined, call),
    staffLookup: (body: Body<typeof KioskStaffLookupSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/lookup', KioskStaffLookupResultSchema, body, call),
    staffAdmit: (body: Body<typeof KioskStaffAdmitSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/admit', KioskViewSchema, body, call),
    staffPause: (call?: Call) => request('POST', '/kiosk/staff/pause', KioskPausedSchema, {}, call),
    staffResume: (call?: Call) =>
      request('POST', '/kiosk/staff/resume', KioskPausedSchema, {}, call),
    staffExit: (body: Body<typeof KioskStaffExitSchema>, call?: Call) =>
      request('POST', '/kiosk/staff/exit', KioskUnpairedSchema, body, call),
  };
}

export type KioskApi = ReturnType<typeof createKioskApi>;
