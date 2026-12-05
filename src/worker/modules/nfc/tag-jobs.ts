import type { CreateTagJob, TagJob } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { TAG_JOB_PENDING_MS } from '../../../shared/contracts/nfc-tag-jobs.ts';
import { exists } from '../../platform/authority-cond.ts';
import { classifyD1Error, first } from '../../platform/db.ts';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from '../../platform/errors.ts';
import { ROLE_GRANTS } from '../../platform/org-role-grants.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { assertBindable } from './pass-state.ts';
import { tagsRefusal } from './policy.ts';
import { ownerIsActive } from './repo-enrollments.ts';
import { passFacts } from './repo-tag-bindings.ts';
import { jobRow } from './repo-tag-jobs.ts';
import { addJobEnd, addJobInsert, tenantJobGrant } from './repo-tag-jobs-write.ts';
import { tagTarget } from './repo-tags.ts';
import { limitedKeyRefusal } from './route-access.ts';
import { tagDeviceFor } from './tag-devices.ts';
import { creatorAuditActor, creatorEpochOf } from './tag-job-authority.ts';
import { ringTagJob } from './tag-job-ring.ts';
import { jobView } from './tag-jobs-view.ts';
import { commitTag } from './tags.ts';

export interface CreateOptions {
  /** A key limited to templates: spare tags and pass-scope bindings only. */
  limited: boolean;
  reaches: (passId: string) => Promise<boolean>;
}

/** A manager sets a lock for good: the org's admin or a platform admin, in the Console, never a key. */
function mayLockForever(a: TenantPassWrite): boolean {
  if (a.kind !== 'session') return false;
  return (
    a.sessionRoles.includes('admin') ||
    a.roles.some((r) => (ROLE_GRANTS[r] ?? []).includes('org:manage'))
  );
}

async function creatorName(ctx: ServiceContext, a: TenantPassWrite): Promise<string> {
  const row =
    a.kind === 'session'
      ? await first<{ name: string | null }>(ctx.env.DB, 'SELECT name FROM users WHERE id = ?', [
          a.userId,
        ])
      : await first<{ name: string | null }>(ctx.env.DB, 'SELECT name FROM api_keys WHERE id = ?', [
          a.keyId,
        ]);
  return row?.name ?? '';
}

const passMissing = () => new NotFoundError('Pass not found.', 'PASS_NOT_FOUND');

/** The target of the job: its pass or tag, refused before any device is looked at. */
async function checkTarget(
  ctx: ServiceContext,
  a: TenantPassWrite,
  opt: CreateOptions,
  input: CreateTagJob,
): Promise<void> {
  if (input.kind === 'write' && input.passId) {
    const pass = await passFacts(ctx.env.DB, input.passId);
    if (!pass || pass.orgId !== a.orgId || pass.mode !== a.mode || pass.deletedAt !== null)
      throw passMissing();
    if (!(await opt.reaches(input.passId))) throw passMissing();
    await assertBindable(ctx, a.orgId, input.passId);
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
  if (input.kind === 'rekey') {
    if (a.mode !== 'live')
      throw new ConflictError('Rekeying is for live tags only.', 'TAG_REKEY_LIVE_ONLY');
    if (opt.limited) throw limitedKeyRefusal();
    const tag = input.tagId ? await tagTarget(ctx.env.DB, input.tagId) : null;
    if (!tag || tag.orgId !== a.orgId || tag.mode !== a.mode)
      throw new NotFoundError('Tag not found.', 'TAG_NOT_FOUND');
  }
}

function deviceRefusal(
  why: NonNullable<Awaited<ReturnType<typeof tagDeviceFor>>>['device']['unavailable'],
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
      return new ConflictError('This device cannot write these tags.', 'SCANNER_NO_TAGS');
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
  if (input.lock === 'permanent' && !mayLockForever(a))
    throw new ForbiddenError('A manager sets a lock for good.', 'TAG_LOCK_FORBIDDEN');
  await checkTarget(ctx, a, opt, input);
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
  if (found.device.unavailable) throw deviceRefusal(found.device.unavailable);

  const now = ctx.clock.now();
  const id = ctx.ids.id();
  const g = tenantJobGrant(ctx, 'org_mode.nfc.tag.job_create', a);
  addJobInsert(g, {
    id,
    kind: input.kind,
    scannerId: input.deviceId,
    createdByType: a.kind === 'session' ? 'user' : 'api_key',
    createdById: creatorId,
    createdByName: await creatorName(ctx, a),
    creatorEpoch: JSON.stringify(creatorEpochOf(a)),
    passId: input.kind === 'write' ? (input.passId ?? null) : null,
    tagId: input.kind === 'rekey' ? (input.tagId ?? null) : null,
    binding: input.kind === 'write' ? (input.binding ?? 'pass') : null,
    lock: input.lock,
    targetCount: input.kind === 'spares' ? (input.count ?? 1) : 1,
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
      detail: { jobId: id, scannerId: input.deviceId, kind: input.kind },
    },
    [exists('nfc_tag_jobs', { id })],
  );
  try {
    await commitTag(g);
  } catch (error) {
    if (classifyD1Error(error)?.kind === 'unique') throw deviceRefusal('busy');
    throw error;
  }
  const reached = await ringTagJob(
    ctx,
    { orgId: a.orgId, mode: a.mode, scannerId: input.deviceId },
    { id, expiresAt: now + TAG_JOB_PENDING_MS },
  );
  if (reached === 0) {
    const f = tenantJobGrant(ctx, 'org_mode.nfc.tag.job_cancel', a);
    addJobEnd(
      f,
      { id, state: 'pending', shownAt: null, lastDeviceAt: null },
      {
        state: 'cancelled',
        by: 'system',
        at: ctx.clock.now(),
        errorCode: 'TAG_DEVICE_UNREACHABLE',
      },
    );
    await commitTag(f);
    throw deviceRefusal('offline');
  }
  const row = await jobRow(ctx.env.DB, id);
  if (!row) throw new NotFoundError('Job not found.', 'TAG_JOB_NOT_FOUND');
  return jobView(ctx, row);
}
