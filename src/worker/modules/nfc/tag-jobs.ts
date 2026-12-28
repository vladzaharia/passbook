import type { CreateTagJob, TagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { TAG_JOB_PENDING_MS } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { exists } from '../../platform/authority-cond.ts';
import { classifyD1Error } from '../../platform/db.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { requireAdministrator } from '../credential-offline/record-keys.ts';
import { type Administrator, recordChecks } from '../credential-offline/repo-record-trust.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { assertBindable } from './pass-state.ts';
import { tagsRefusal } from './policy.ts';
import { requireRecordTemplate } from './record-template.ts';
import { ownerIsActive } from './repo-enrollments.ts';
import { passFacts } from './repo-tag-bindings.ts';
import { creatorName } from './repo-tag-creator.ts';
import { jobRow, liveJobOf } from './repo-tag-jobs.ts';
import { addJobEnd, addJobInsert, settleEnd, tenantJobGrant } from './repo-tag-jobs-write.ts';
import { tagTarget } from './repo-tags.ts';
import { limitedKeyRefusal } from './route-access.ts';
import { tagDeviceFor } from './tag-devices.ts';
import { creatorAuditActor, creatorEpochOf } from './tag-job-creator.ts';
import { ringTagJob } from './tag-job-ring.ts';
import { jobView } from './tag-jobs-view.ts';
import { checkKeyJob } from './tag-keying-create.ts';
import { commitTag } from './tags.ts';

export interface CreateOptions {
  /** A key limited to templates: spare tags and pass-scope bindings only. */
  limited: boolean;
  reaches: (passId: string) => Promise<boolean>;
  issuer?: Administrator;
}

/** A manager sets a lock for good: the org's admin or a platform admin, in the Console, never a key. */
function mayLockForever(a: TenantPassWrite): boolean {
  if (a.kind !== 'session') return false;
  return (
    a.sessionRoles.includes('admin') ||
    a.roles.some((r) => (ROLE_GRANTS[r] ?? []).includes('org:manage'))
  );
}

const passMissing = () => new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');

/** The target of the job: its pass or tag, refused before any device is looked at. */
async function checkTarget(
  ctx: ServiceContext,
  a: TenantPassWrite,
  opt: CreateOptions,
  input: CreateTagJob,
): Promise<string | null> {
  if (input.kind === 'key') return checkKeyJob(ctx, a, opt, input);
  if (input.kind === 'write' && input.passId) {
    const pass = await passFacts(ctx.env.DB, input.passId);
    if (!pass || pass.orgId !== a.orgId || pass.mode !== a.mode || pass.deletedAt !== null)
      throw passMissing();
    if (!(await opt.reaches(input.passId))) throw passMissing();
    await assertBindable(ctx, a.orgId, input.passId);
    if (input.compact)
      await requireRecordTemplate(
        ctx,
        a.orgId,
        pass.templateId,
        pass.templateVersion,
        pass.profileRequired,
      );
    if (input.binding === 'user') {
      if (opt.limited) throw limitedKeyRefusal();
      if (!(await ownerIsActive(ctx.env.DB, pass.ownerUserId)))
        throw new ValidationError(
          'This person has no account yet. Assign the tag to the pass instead.',
          [],
          'TAG_NO_ACCOUNT',
        );
    }
  }
  if (input.kind === 'spares' && opt.limited) throw limitedKeyRefusal();
  if (input.kind === 'rekey') {
    if (a.mode !== 'live')
      throw new ConflictError('Rekeying is for live tags only.', 'TAG_REKEY_LIVE_ONLY');
    if (opt.limited) throw limitedKeyRefusal();
    const tag = input.tagId ? await tagTarget(ctx.env.DB, input.tagId) : null;
    if (!tag || tag.orgId !== a.orgId || tag.mode !== a.mode)
      throw new NotFoundError('Tag not found.', 'TAG_NOT_FOUND');
  }
  return null;
}

function deviceRefusal(
  why: NonNullable<Awaited<ReturnType<typeof tagDeviceFor>>>['device']['unavailable'],
  kind?: CreateTagJob['kind'],
) {
  switch (why) {
    case 'busy':
      return new ConflictError(
        'This device already has a tag job. Cancel it or wait.',
        'TAG_DEVICE_BUSY',
      );
    case 'offline':
    case 'stale':
      return new ConflictError(
        'The device is offline. Open it and try again.',
        'TAG_DEVICE_UNREACHABLE',
      );
    case 'requests_off':
      return new ConflictError('This device does not take tag requests.', 'SCANNER_REQUESTS_OFF');
    default:
      return kind === 'key'
        ? new ConflictError(
            'Update the app on this device to key TrueTags.',
            'TAG_DEVICE_CANNOT_KEY',
          )
        : new ConflictError('This device cannot write these tags.', 'SCANNER_NO_TAGS');
  }
}

/**
 * Starts a job on a device: the row (pending 90 s) is made in one grant, and the hub is rung after it commits. The
 * insert is the CAS: the partial unique index lets one live job per device through. The row is the only source of the
 * target, scope, lock and count (D4).
 */
export async function createTagJob(
  ctx: ServiceContext,
  a: TenantPassWrite,
  opt: CreateOptions,
  input: CreateTagJob,
): Promise<TagJob> {
  const off = await tagsRefusal(ctx, a.orgId);
  if (off) throw off;
  if (input.compact) {
    if (
      a.kind !== 'session' ||
      a.capability !== 'passes:operate' ||
      a.sessionId !== opt.issuer?.sessionId ||
      a.membershipId !== opt.issuer.membershipId
    )
      throw new ForbiddenError();
    requireAdministrator(opt.issuer, a.orgId);
  }
  if (input.lock === 'permanent' && !mayLockForever(a))
    throw new ForbiddenError('A manager sets a lock for good.', 'TAG_LOCK_FORBIDDEN');
  const keysetId = await checkTarget(ctx, a, opt, input);
  const creatorId = a.kind === 'session' ? a.userId : a.keyId;
  const found = await tagDeviceFor(ctx, {
    orgId: a.orgId,
    mode: a.mode,
    creatorId,
    deviceId: input.deviceId,
    kind: input.kind,
    lock: input.lock,
  });
  if (!found) throw new NotFoundError('Scanner not found.', 'SCANNER_NOT_FOUND');
  if (found.device.unavailable) throw deviceRefusal(found.device.unavailable, input.kind);
  if (
    input.compact &&
    !found.sources.some(
      (s) =>
        s.source === 'builtin' &&
        s.transport === 'nfc' &&
        s.program &&
        s.holdVerified &&
        s.tiers.includes('basic'),
    )
  )
    throw deviceRefusal('no_write');

  const now = ctx.clock.now();
  const id = ctx.ids.id();
  const checks = opt.issuer ? recordChecks(ctx, opt.issuer) : [];
  const g = tenantJobGrant(ctx, 'org_mode.nfc.tag.job_create', a, checks);
  // A lapsed job (or one whose creator lost authority) never blocks the device: it is ended in this grant, before
  // the insert, pinned to the state read. Two creates racing for it: one end matches, the other's insert hits the CAS.
  const stale = await liveJobOf(ctx.env.DB, a.orgId, a.mode, input.deviceId);
  const ended = stale ? await settleEnd(ctx, stale) : null;
  if (stale && ended) addJobEnd(g, stale, ended.end, true);
  addJobInsert(g, {
    id,
    kind: input.kind,
    scannerId: input.deviceId,
    createdByType: a.kind === 'session' ? 'user' : 'api_key',
    createdById: creatorId,
    createdByName: await creatorName(ctx, a),
    creatorEpoch: JSON.stringify(creatorEpochOf(a)),
    passId: input.kind === 'write' || input.kind === 'key' ? (input.passId ?? null) : null,
    tagId: input.kind === 'rekey' ? (input.tagId ?? null) : null,
    binding:
      input.kind === 'write'
        ? (input.binding ?? 'pass')
        : input.kind === 'key' && input.passId
          ? (input.binding ?? 'pass')
          : null,
    lock: input.lock,
    targetCount: input.kind === 'spares' || input.kind === 'key' ? (input.count ?? 1) : 1,
    compact: input.compact === true,
    keysetId,
    now,
  });
  grantedAudit(
    g,
    ctx,
    {
      orgId: a.orgId,
      ...creatorAuditActor(a),
      action: 'tag.job.created',
      targetType: 'tag_job',
      targetId: id,
      detail: {
        jobId: id,
        scannerId: input.deviceId,
        kind: input.kind,
        ...(keysetId ? { keysetId } : {}),
      },
    },
    [exists('nfc_tag_jobs', { id })],
  );
  try {
    await commitTag(g);
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') throw deviceRefusal('busy');
    throw error;
  }
  if (!input.compact)
    await ringTagJob(
      ctx,
      { orgId: a.orgId, mode: a.mode, scannerId: input.deviceId },
      { id, expiresAt: now + TAG_JOB_PENDING_MS },
    );
  const row = await jobRow(ctx.env.DB, a.orgId, a.mode, id);
  if (!row) throw new NotFoundError('Job not found.', 'TAG_JOB_NOT_FOUND');
  return jobView(ctx, row);
}
