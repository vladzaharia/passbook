import type { ScanTagJobStart } from '../../../shared/contracts/nfc-tag-jobs-device.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tag-read.ts';
import type {
  TagWriteComplete,
  TagWriteDone,
  TagWriteStarted,
} from '../../../shared/contracts/nfc-tag-writes.ts';
import { trustedKey } from '../../../shared/credential-offline.ts';
import { ALG_P256, hexToBytes, recordToBase64Url } from '../../../shared/tag-record.ts';
import {
  LINK_RECORD_BYTES,
  type RecordLayout,
  recordFits,
} from '../../../shared/tag-record-fit.ts';
import { TAG_TECH, verifyTagRecord } from '../../../shared/tag-record-sign.ts';
import { exists } from '../../platform/authority-cond.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import { fromBase64Url } from '../../platform/ids.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import { tagsRefusal } from './policy.ts';
import { approvedPolicy } from './record-catalog.ts';
import { heldImage, selectedImage, stillSelected } from './repo-record-write.ts';
import { creatorStands } from './repo-tag-creator.ts';
import { type JobRow, jobExpiresAt, jobRow } from './repo-tag-jobs.ts';
import { addJobItemDone } from './repo-tag-jobs-write.ts';
import { oneHoldCheck } from './repo-tag-write-cap.ts';
import { endWrite, insertWrite, type WriteRow, writeByIdem } from './repo-tag-writes.ts';
import { tagRef } from './tag-ref.ts';
import { type WriteAuthority, writeGrant } from './tag-write-authority.ts';
import { refHash, refOfLink, WRITE_PREFIX, writeRef } from './tag-write-ref.ts';
import { actorKeyOf, uidOf, WRITE_HOLD_MS, writeBusy, writeGone } from './tag-writes.ts';

const mismatch = () =>
  new ConflictError('The carrier does not match this job.', 'TAG_JOB_MISMATCH');
const readMismatch = () =>
  new ConflictError('Readback failed. Set this carrier aside.', 'TAG_READBACK_MISMATCH');

function chipOf(read: TagRead) {
  if (
    read.source !== 'native' ||
    read.tech !== 'a' ||
    read.type !== 'type2' ||
    read.incomplete ||
    read.uidRandom ||
    read.locked ||
    read.ndefWritable === false ||
    (read.record && read.record.location !== 'type2')
  )
    throw mismatch();
  const chip = read.chip?.toLowerCase().replace(' ', '');
  if (chip !== 'ntag213' && chip !== 'ntag215' && chip !== 'ntag216') throw mismatch();
  return chip;
}

async function imageFor(ctx: ServiceContext, job: JobRow, read: TagRead) {
  const chip = chipOf(read);
  const uid = uidOf(read);
  const now = ctx.clock.now();
  const image = await selectedImage(ctx.env.DB, job, now);
  if (!image || jobExpiresAt(job) <= now) throw mismatch();
  const { ref, hint } = await tagRef(ctx.env, job.orgId, job.mode, uid);
  if (image.tag_ref !== ref) throw mismatch();
  const { snapshot, head } = await approvedPolicy(ctx, {
    orgId: job.orgId,
    mode: 'test',
    profile: 'basic',
    epoch: image.epoch,
    audience: image.audience,
  });
  if (head.id !== image.catalog_id || snapshot.denials.some((d) => d.subjectDigest === image.id))
    throw mismatch();
  const bytes = hexToBytes(image.body + image.signature);
  const result = await verifyTagRecord({
    orgId: job.orgId,
    mode: 'test',
    uid,
    tech: TAG_TECH.type2,
    bytes,
    nowMs: now,
    keys: (kid) => {
      const key = trustedKey(snapshot, 'record', kid, now);
      return key ? { alg: ALG_P256, key: fromBase64Url(key.publicKey) } : null;
    },
    recognizes: (catalog, product) =>
      snapshot.catalogs.some(
        (c) =>
          c.catalog.version === catalog &&
          c.catalog.products.some(
            (p) =>
              p.product === product &&
              p.resource === image.template_id &&
              p.action === 'check-in' &&
              p.purpose === 'admission' &&
              p.risk === 'repeatable' &&
              p.minimumProof === 'record' &&
              p.validFrom <= now &&
              p.validUntil > now,
          ),
      ),
  });
  if (!result.ok || result.id !== image.id) throw mismatch();
  const layout: RecordLayout = {
    chip,
    linkBytes: LINK_RECORD_BYTES,
    preservedBytes: chip === 'ntag213' ? 5 : 0,
    availableBytes: read.capacity === undefined ? 888 : read.capacity + 3,
  };
  if (!recordFits(layout, result.record.entries.length))
    throw new ConflictError('This carrier is too small.', 'TAG_TOO_SMALL');
  return {
    image,
    ref,
    hint,
    record: { id: image.id, bytes: recordToBase64Url(bytes) },
    expiresAt: Math.min(
      now + WRITE_HOLD_MS,
      image.expires_at,
      snapshot.expiresAt,
      jobExpiresAt(job),
    ),
  };
}

export async function startRecordWrite(
  ctx: ServiceContext,
  a: WriteAuthority,
  job: JobRow,
  req: ScanTagJobStart,
): Promise<TagWriteStarted> {
  if (!a.rights.assign || a.mode !== 'test' || !a.scannerId || job.state !== 'active')
    throw mismatch();
  const off = await tagsRefusal(ctx, a.orgId);
  if (off) throw off;
  const now = ctx.clock.now();
  const { image, ref, hint, record, expiresAt } = await imageFor(ctx, job, req.read);
  const { read } = req;
  if (image.previousId) {
    const previous = read.ndef?.type === 'U' ? refOfLink(read.ndef.value) : null;
    if (
      !image.previousHex ||
      !previous ||
      image.previousChip !== read.chip ||
      read.record?.state !== 'present' ||
      read.record.bytes !== recordToBase64Url(hexToBytes(image.previousHex)) ||
      (await refHash(ctx.env, a.orgId, a.mode, previous)) !== image.previousRef
    )
      throw mismatch();
  } else if (read.ndef || (read.record && read.record.state !== 'absent')) throw mismatch();
  const actorKey = actorKeyOf(a);
  const existing = await writeByIdem(ctx.env.DB, a.orgId, a.mode, actorKey, req.idem);
  const id = existing?.id ?? ctx.ids.id();
  const link = await writeRef(ctx.env, a.orgId, a.mode, id);
  if (existing) {
    const hold = await heldImage(ctx.env.DB, a.orgId, id);
    if (
      existing.state !== 'started' ||
      existing.expiresAt <= now ||
      existing.tagRef !== ref ||
      existing.chip !== req.read.chip ||
      existing.staffId !== a.actor.staffId ||
      hold?.id !== image.id
    )
      throw writeGone();
  } else {
    const g = writeGrant(
      ctx,
      a,
      [oneHoldCheck(job.id, now), stillSelected(job, image, now)],
      ['nfc_tag_writes', 'tag_record_write_holds'],
    );
    insertWrite(g, {
      id,
      tier: 'basic',
      lock: 'none',
      actorType: 'scanner',
      actorKey,
      scannerId: a.scannerId,
      staffId: a.actor.staffId,
      tagRef: ref,
      hint,
      refHash: await refHash(ctx.env, a.orgId, a.mode, link),
      chip: req.read.chip ?? null,
      passId: image.pass_id,
      scope: 'pass',
      typeId: null,
      idem: req.idem,
      jobId: job.id,
      password: null,
      now,
      expiresAt,
    });
    g.insertSelect(
      'tag_record_write_holds',
      ['write_id', 'issue_id', 'job_id'],
      [id, image.id, job.id],
    );
    g.assert('lineage', [exists('tag_record_write_holds', { write_id: id, issue_id: image.id })]);
    try {
      await g.commit();
    } catch (error) {
      if (classifyD1Error(error)?.kind === 'unique') throw writeBusy();
      throw error;
    }
  }
  return {
    id,
    tier: 'basic',
    lock: 'none',
    password: null,
    expiresAt: existing?.expiresAt ?? expiresAt,
    payload: { type: 'U', value: WRITE_PREFIX + link },
    record,
  };
}

export async function completeRecordWrite(
  ctx: ServiceContext,
  a: WriteAuthority,
  row: WriteRow,
  req: TagWriteComplete,
): Promise<TagWriteDone | null> {
  if (row.mode !== 'test' || !row.jobId) return null;
  const hold = await heldImage(ctx.env.DB, a.orgId, row.id);
  if (!hold) return null;
  const read = req.readback;
  const now = ctx.clock.now();
  const link = await writeRef(ctx.env, a.orgId, a.mode, row.id);
  if (
    !a.rights.assign ||
    row.staffId !== a.actor.staffId ||
    req.lockApplied !== 'none' ||
    read.record?.state !== 'present' ||
    read.record.location !== 'type2' ||
    read.ndef?.type !== 'U' ||
    read.ndef.value !== WRITE_PREFIX + link ||
    read.chip !== row.chip ||
    !hold.signature ||
    read.record.bytes !== recordToBase64Url(hexToBytes(hold.body + hold.signature)) ||
    (await tagRef(ctx.env, a.orgId, a.mode, uidOf(read))).ref !== row.tagRef
  )
    throw readMismatch();
  chipOf(read);
  const done = (id: string): TagWriteDone => ({
    state: 'completed',
    tier: 'basic',
    tag: { id, hint: row.hint },
    binding: null,
    refusal: null,
  });
  if (row.state === 'completed' && hold.activated && row.tagId) return done(row.tagId);
  if (row.state !== 'started' || row.expiresAt <= now) throw writeGone();
  const job = await jobRow(ctx.env.DB, a.orgId, a.mode, row.jobId);
  if (!job) throw mismatch();
  const { image } = await imageFor(ctx, job, read);
  if (image.id !== hold.id) throw mismatch();
  const g = writeGrant(
    ctx,
    a,
    [...creatorStands(job, now), stillSelected(job, image, now)],
    ['nfc_tag_writes', 'nfc_tags', 'nfc_tag_jobs', 'tag_record_activations'],
  );
  g.update('nfc_tags', {
    where: { id: image.tag_id },
    set: { chip: row.chip, ref_hash: row.refHash, written_at: now, lock: 'none' },
    require: 'one',
  });
  endWrite(g, row.id, 'completed', now, {
    tagId: image.tag_id,
    chip: row.chip,
    lockApplied: 'none',
    refusal: null,
  });
  addJobItemDone(g, job, now);
  if (image.previousId) {
    g.update('tag_record_activations', {
      where: { issue_id: image.previousId, ended_at: null },
      set: { ended_at: now },
      require: 'one',
    });
  }
  g.insertSelect(
    'tag_record_activations',
    ['issue_id', 'job_id', 'read_at', 'activated_at'],
    [image.id, job.id, now, now],
  );
  g.assert('lineage', [exists('tag_record_activations', { issue_id: image.id, job_id: job.id })]);
  grantedAudit(
    g,
    ctx,
    {
      orgId: a.orgId,
      actorType: 'user',
      actorId: job.createdById,
      action: 'tag.written',
      targetType: 'tag',
      targetId: image.tag_id,
      detail: {
        tier: 'basic',
        chip: row.chip,
        lock: 'none',
        scannerId: job.scannerId,
        jobId: job.id,
      },
    },
    [exists('tag_record_activations', { issue_id: image.id })],
  );
  await g.commit();
  return done(image.tag_id);
}
