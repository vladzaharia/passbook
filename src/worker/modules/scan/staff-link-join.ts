import type { z } from 'zod';
import { ScannerSettingsSchema } from '../../../shared/contracts/scan.ts';
import type { JoinStaffScanningSessionSchema } from '../../../shared/contracts/scan-staff-access.ts';
import { grant } from '../../platform/authority.ts';
import { grantedBatchWith } from '../../platform/authority-batch.ts';
import { rowIs } from '../../platform/authority-checks.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { STAFF_LINK_PURPOSE, STAFF_LINK_TABLES } from '../../platform/authority-staff-link.ts';
import { bump } from '../../platform/counters.ts';
import { classifyD1Error } from '../../platform/db.ts';
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
} from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { rawJobCancels } from '../auth/repo-sessions.ts';
import { liveJobOf } from '../nfc/repo-tag-jobs.ts';
import { getUser } from '../users/repo.ts';
import { deriveContextFor } from './derive-input.ts';
import { ringCancelledJobs } from './device-job-cancel.ts';
import { type NewCredential, withCredential } from './pairing-token.ts';
import { audited } from './repo-admin-grant.ts';
import { scannerSlot } from './repo-scanners.ts';
import { sessionRoomCheck } from './repo-scanning-devices.ts';
import { scanningSessionRow } from './repo-scanning-sessions.ts';
import { liveLinkDevice, liveLinkStaff, rebindSlot } from './repo-staff-join.ts';
import { effectiveSessionSettings, resolveSessionScope } from './scanning-session-dto.ts';

const HOUR = 3_600_000;
export const STAFF_JOIN_PER_USER = 30;
export const STAFF_JOIN_PER_IP = 120;

/** One refusal for everything the caller may not know: no link, an unknown or other org's session. */
const none = () => new NotFoundError('No staff access found.', 'SCAN_STAFF_LINK_NONE');

export interface StaffJoiner {
  userId: string;
  /** The session's stored id hash: the actor SQL checks it is a live Polaris ID sign-in. */
  sessionId: string;
  amr: string;
  ip: string | null;
}

/** Counts every attempt, refused or not, against the person and the address. */
async function limitJoins(ctx: ServiceContext, who: StaffJoiner): Promise<void> {
  const now = ctx.clock.now();
  const window = now - (now % HOUR);
  const retry = Math.ceil((window + HOUR - now) / 1000);
  if ((await bump(ctx.env.DB, `scan:staffjoin:u:${who.userId}`, window)) > STAFF_JOIN_PER_USER)
    throw new RateLimitedError(retry);
  if (who.ip && (await bump(ctx.env.DB, `scan:staffjoin:ip:${who.ip}`, window)) > STAFF_JOIN_PER_IP)
    throw new RateLimitedError(retry);
}

const bindingOf = (now: number, staffId: string, epoch: number) => ({
  staff_id: staffId,
  staff_via: 'link',
  staff_auth_epoch: epoch,
  staff_since: now,
  staff_seen_at: now,
  staff_confirmed_at: now,
  staff_until: null,
  staff_ended_by: null,
  staff_ended_at: null,
});

const credentialOf = (c: NewCredential) => ({
  token_prefix: c.tokenPrefix,
  token_hash: c.tokenHash,
  csrf_secret: c.csrfSecret,
  paired_at: c.now,
  paired_label: c.label,
  expires_at: c.expiresAt,
  last_seen_at: c.now,
  contact_at: c.now,
});

/**
 * A linked staff person joins an active scanning session of their org as a scanning device bound to
 * their staff row (via 'link'). The session and its mode come from the loaded row, never the request.
 * A person has one live device per session, a rejoin gets it a new credential. Returns the credential.
 */
export async function joinStaffScanningSession(
  ctx: ServiceContext,
  who: StaffJoiner,
  input: z.infer<typeof JoinStaffScanningSessionSchema>,
): Promise<StaffJoin> {
  const seen: { orgId?: string } = {};
  try {
    return await join(ctx, who, input, seen);
  } catch (error) {
    // Refusals carry a stable code and the org once the caller is known to be linked to it; never who asked.
    if (error instanceof AppError)
      ctx.log.info('scan.staff_join.refused', {
        ...(seen.orgId ? { orgId: seen.orgId } : {}),
        code: error.code,
      });
    throw error;
  }
}

type StaffJoin = { scannerId: string; token: string; csrfSecret: string };

async function join(
  ctx: ServiceContext,
  who: StaffJoiner,
  input: z.infer<typeof JoinStaffScanningSessionSchema>,
  seen: { orgId?: string },
): Promise<StaffJoin> {
  if (who.amr !== 'oidc')
    throw new ForbiddenError('Sign in with Polaris ID to scan as staff.', 'STAFF_SIGN_IN_OIDC');
  await limitJoins(ctx, who);
  const db = ctx.env.DB;
  const session = await scanningSessionRow(db, null, input.sessionId);
  if (!session || session.deleted_at !== null || session.archived_at !== null) throw none();
  const staff = await liveLinkStaff(db, who.userId, session.org_id);
  if (!staff) throw none();
  seen.orgId = session.org_id;
  if (session.status !== 'active')
    throw new ConflictError(
      'This scanning session is paused. Ask a manager to resume it.',
      'SCANNING_SESSION_PAUSED',
    );
  const scope = await resolveSessionScope(ctx, session);
  const parentSettings = effectiveSessionSettings(
    session,
    null,
    await deriveContextFor(ctx, session.org_id, session.mode),
  );
  if (!scope.valid || !parentSettings)
    throw new ConflictError(
      'This scanning session needs a correction. Ask a manager.',
      'SCANNING_SESSION_SCOPE_INVALID',
    );
  // A bound device on a session without staff sign-in fails its own reads, so there is nothing to join.
  if (!parentSettings.staffSignIn)
    throw new ConflictError(
      'This scanning session does not use staff sign-in. Ask a manager.',
      'SCAN_STAFF_SIGN_IN_OFF',
    );
  // A staff link cannot attach templates to the device, so a restricted session fails closed.
  const settings = JSON.stringify(
    ScannerSettingsSchema.parse({
      ...parentSettings,
      ...(scope.restricted ? { acceptAllTemplates: false } : {}),
    }),
  );
  const existing = await liveLinkDevice(db, who.userId, session.id);
  const user = existing ? null : await getUser(db, who.userId);
  const target = existing?.scanner_id ?? ctx.ids.id();
  try {
    return await withCredential(ctx, 'device', null, async (c) => {
      const g = grant(ctx, {
        purpose: STAFF_LINK_PURPOSE,
        principal: {
          kind: 'staff_link',
          userId: who.userId,
          sessionIdHash: who.sessionId,
          orgId: session.org_id,
          staffId: staff.id,
          scanningSessionId: session.id,
          mode: session.mode,
        },
        target,
        tables: STAFF_LINK_TABLES,
        checks: [
          rowIs(
            'scanning_sessions',
            session.id,
            { status: 'active', config_epoch: session.config_epoch },
            'actor',
          ),
          rowIs(
            'scan_staff',
            staff.id,
            { auth_epoch: staff.auth_epoch, user_id: who.userId, disabled_at: null },
            'staff',
          ),
          // A rebind adds no device: the plan limit holds without the device itself, the session cap does not move.
          ...(existing ? [rebindSlot(target)] : [scannerSlot(1), sessionRoomCheck(session.id, 1)]),
        ],
        // An internal code: the catch below answers the uniform 404, so the catalog lists one status.
        codes: { actor: 'GRANT_STAFF_LINK_NONE', staff: 'GRANT_STAFF_LINK_NONE' },
      });
      const binding = bindingOf(c.now, staff.id, staff.auth_epoch);
      if (existing)
        g.update('scanners', {
          set: {
            ...credentialOf(c),
            ...binding,
            settings,
            time_zone: session.time_zone,
            contact_prev_at: null,
            online_since: null,
            staff_badge_id: null,
            staff_badge_credential_generation: null,
            staff_badge_lifecycle_generation: null,
            staff_level: null,
            staff_step_level: null,
            staff_step_seen_at: null,
            updated_at: maxNow(c.now),
          },
          inc: ['setup_revision'],
          where: { id: target },
          require: 'one',
        });
      else {
        const cols = { ...credentialOf(c), ...binding };
        g.insertSelect(
          'scanners',
          [
            'id',
            'kind',
            'device_role',
            'name',
            'settings',
            'time_zone',
            'created_at',
            'updated_at',
            ...Object.keys(cols),
          ],
          [
            target,
            'device',
            'scan',
            `${(user?.name ?? 'Staff').slice(0, 31)} · ${target.slice(-6)}`,
            settings,
            session.time_zone,
            c.now,
            c.now,
            ...Object.values(cols),
          ],
        );
        g.insertSelect(
          'scanning_devices',
          [
            'scanner_id',
            'session_id',
            'staff_user_id',
            'device_key',
            'surface',
            'effective_surface',
          ],
          [target, session.id, who.userId, input.deviceKey, 'phone', 'phone'],
        );
      }
      g.add(
        audited(g, ctx, {
          orgId: session.org_id,
          actorType: 'user',
          actorId: who.userId,
          action: 'scanner.staff_link_join',
          targetType: 'scanner',
          targetId: target,
          detail: { staffId: staff.id, sessionId: session.id, rejoin: !!existing },
        }),
      );
      // D15: a new credential on the same scanner id is a re-pair, so its live tag job ends in the same batch. The
      // staff-link grant cannot write the job table, so the cancel rides as caller statements before it.
      const job = existing ? await liveJobOf(db, session.org_id, session.mode, target) : null;
      await grantedBatchWith(
        db,
        [g],
        [],
        job ? rawJobCancels(db, ctx, [job], 'DEVICE_REPAIRED', c.now) : [],
      );
      if (job)
        await ringCancelledJobs(ctx, [
          { orgId: job.orgId, mode: job.mode, scannerId: target, jobId: job.id },
        ]);
      return { scannerId: target, token: c.token, csrfSecret: c.csrfSecret ?? '' };
    });
  } catch (error) {
    if (error instanceof AppError && error.code === 'GRANT_STAFF_LINK_NONE') throw none();
    // The cap trigger refuses a second live link device (a concurrent first join, or a device switched off scan).
    const info = classifyD1Error(error);
    if (
      info?.kind === 'unique' &&
      info.detail === 'scanning_devices.staff_user_id, scanning_devices.session_id'
    )
      throw new ConflictError(
        'You already scan in this session on another device. Ask a manager.',
        'SCAN_STAFF_DEVICE_EXISTS',
      );
    throw error;
  }
}
