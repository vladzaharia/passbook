import { makeScanner } from '../../../../test/helpers/index.ts';
import type { TagRead } from '../../../shared/contracts/nfc-tag-read.ts';
import { first, run } from '../../platform/db.ts';
import { scannerActor } from '../scan/actor.ts';
import { captureScanEpochs } from '../scan/authority-checks.ts';
import { getScanner } from '../scan/repo-device.ts';
import type { keysetFixture } from './keysets-test-fixtures.ts';
import type { readyIssue, readyStock } from './record-issue-test-fixtures.ts';
import { issueRecord } from './record-issuer.ts';
import { creatorEpochOf } from './tag-job-creator.ts';
import { shownTagJob } from './tag-job-device.ts';
import { startJobTag } from './tag-job-start.ts';
import { writeJobAuthority } from './tag-jobs-authority.ts';
import { completeWrite } from './tag-write-commit.ts';

export async function prepareCompactJob(
  f: Awaited<ReturnType<typeof keysetFixture>>,
  data: Awaited<ReturnType<typeof readyStock>>,
) {
  const { ctx, admin, req, pass } = data;
  const { DB: db } = ctx.env;
  const now = ctx.clock.now();
  const org = admin.orgId;
  const device = await makeScanner(f.kit.fx, {
    orgId: org,
    mode: 'test',
    templateIds: [pass.templateId],
  });
  const row = await getScanner(db, device.id);
  if (!row) throw new Error('Missing writer.');
  const actor = scannerActor(ctx, row, 'test', 'cookie', {
    event: null,
    templateIds: [pass.templateId],
  });
  const epochs = await first<{ credential: number; config: number }>(
    db,
    'SELECT credential_epoch AS credential,config_epoch AS config FROM scanners WHERE id=?',
    [device.id],
  );
  if (!epochs) throw new Error('Missing scanner epochs.');
  await captureScanEpochs(db, actor, epochs);
  await run(
    db,
    `INSERT INTO nfc_tag_jobs (id,org_id,mode,kind,state,scanner_id,created_by_type,
    created_by_id,created_by_name,creator_epoch,pass_id,binding,lock,target_count,compact,created_at)
    VALUES(?,?,'test','write','pending',?,'user',?,'Issuer',?,?,'pass','none',1,1,?)`,
    [req.jobId, org, device.id, admin.userId, JSON.stringify(creatorEpochOf(admin)), pass.id, now],
  );
  return actor;
}

export async function compactJob(
  f: Awaited<ReturnType<typeof keysetFixture>>,
  data: Awaited<ReturnType<typeof readyIssue>>,
) {
  const { ctx, admin, req, custody } = data;
  const actor = await prepareCompactJob(f, data);
  const record = await issueRecord(ctx, admin, req, custody);
  return { record, ...(await compactWrite(data, actor)) };
}

export async function compactWrite(
  { ctx, req }: Awaited<ReturnType<typeof readyStock>>,
  actor: Awaited<ReturnType<typeof prepareCompactJob>>,
) {
  const job = await shownTagJob(ctx, actor, req.jobId);
  const read: TagRead = {
    uid: req.uid,
    tech: 'a',
    type: 'type2',
    source: 'native',
    chip: 'NTAG 213',
    record: { state: 'absent', location: 'type2' },
    capacity: 141,
    locked: false,
    ndefWritable: true,
  };
  const start = async (tag: TagRead = read, idem = 'job-record-1') => {
    const write = await startJobTag(ctx, actor, job.id, { idem, read: tag, compact: true });
    if ('linked' in write || !write.record || !write.payload)
      throw new Error('Expected a Basic image.');
    const readback: TagRead = {
      ...tag,
      ndef: write.payload,
      record: { state: 'present', location: 'type2', bytes: write.record.bytes },
    };
    const finish = async (value: TagRead = readback) =>
      completeWrite(ctx, await writeJobAuthority(ctx, actor, write.id), write.id, {
        readback: value,
        lockApplied: 'none',
      });
    return { write, finish, readback };
  };
  return { job, start, read, actor };
}
