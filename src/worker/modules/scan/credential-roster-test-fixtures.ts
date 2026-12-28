import { expect } from 'vitest';
import type { CredentialDownload } from '../../../shared/contracts/credential-roster.ts';
import type { TagEvidence } from '../../../shared/contracts/scan-batch-item.ts';
import { ECDH_TAG, sealTagEvidence, tagEntryHash } from '../../../shared/credential-tag-seal.ts';
import { ROSTER_TTL_MS } from '../../../shared/scan-offline.ts';
import { run } from '../../platform/db.ts';
import { fromBase64Url } from '../../platform/ids.ts';
import type { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { catalogFixture } from '../nfc/record-catalog-test-fixtures.ts';
import { readyIssue } from '../nfc/record-issue-test-fixtures.ts';
import { compactJob } from '../nfc/record-write-test-fixtures.ts';
import { scannerActor, withRole } from './actor.ts';
import { captureScanEpochs } from './authority-checks.ts';
import { credentialDownload } from './credential-roster.ts';
import { getScanner, scannerEpochsOf } from './repo-device.ts';
import { recordGateScopes, rosterSig, scopeKeyOf } from './roster.ts';
import { readTagCapture } from './tag-import-seal.ts';

export async function credentialFixture(
  f: Awaited<ReturnType<typeof keysetFixture>>,
  standalone = false,
) {
  const { issuer, signed, renew } = catalogFixture(f);
  const i = await issuer(true);
  const data = await readyIssue(
    f,
    i,
    (who, roster, digest, resource) =>
      signed(who, standalone ? false : roster, digest, resource, standalone ? 1 : undefined),
    true,
  );
  const { ctx, req, pass } = data;
  const now = ctx.clock.now();
  const { record, start } = await compactJob(f, data);
  await run(ctx.env.DB, 'INSERT INTO scanner_templates (scanner_id,template_id) VALUES (?,?)', [
    req.scope.audience,
    pass.templateId,
  ]);
  const reader = await getScanner(ctx.env.DB, req.scope.audience);
  if (!reader) throw new Error('Missing device');
  const actor = scannerActor(ctx, reader, 'test', 'cookie', {
    event: null,
    templateIds: [pass.templateId],
  });
  withRole(actor, null);
  await captureScanEpochs(ctx.env.DB, actor, scannerEpochsOf(reader));
  const scopeKey = scopeKeyOf(actor);
  const refresh = (daily = true) =>
    credentialDownload(
      ctx,
      actor,
      ctx.clock.now(),
      scopeKeyOf(actor),
      recordGateScopes(actor, ctx.clock.now()),
      new Set(daily ? [pass.templateId] : []),
    );
  const position = {
    scopeKey,
    scannerId: reader.id,
    audience: reader.id,
    generation: 1,
    floor: now,
    watermark: 1,
  };
  expect((await refresh())?.roster.manifest.count).toBe(0);
  const held = await start();
  expect((await refresh())?.roster.manifest.count).toBe(0);
  await held.finish();
  return { ...data, actor, now, record, refresh, position, readback: held.readback, i, renew };
}

export async function queuedRead(
  a: Awaited<ReturnType<typeof credentialFixture>>,
  download: CredentialDownload,
) {
  const { ctx, actor, record, readback } = a;
  const { manifest } = download.roster;
  const now = manifest.issuedAt;
  const pub = await crypto.subtle.importKey(
    'raw',
    fromBase64Url(manifest.seal.x) as BufferSource,
    ECDH_TAG,
    false,
    [],
  );
  const subject = download.roster.pages
    .flatMap((page) => page.subjects)
    .find((s) => s.r === record.id);
  const permit = manifest.standalonePermit ?? subject?.permit;
  if (!permit) throw new Error('Record not permitted.');
  const stamp = {
    asOf: now,
    validUntil: now + ROSTER_TTL_MS,
    sig: await rosterSig(ctx, actor, now, now + ROSTER_TTL_MS),
  };
  return async (sequence: number, extra: Partial<TagEvidence> = {}) => {
    const idempotencyKey = ctx.ids.id();
    const evidence: TagEvidence = {
      scope: manifest.scope,
      scannerId: manifest.scannerId,
      generation: manifest.generation,
      sequence,
      sessionId: null,
      idempotencyKey,
      clientTs: now,
      decision: manifest.standalone ? 'unverified' : 'listed',
      ...(manifest.standalone ? { rosterless: true as const } : {}),
      decidedLevel: 'basic',
      policyDigest: manifest.policyDigest,
      grant: { permit, until: subject?.until ?? manifest.expiresAt },
      recordId: record.id,
      entryHash: await tagEntryHash(record.id, 42, 1, 1),
      read: readback,
      ...extra,
    };
    const sealed = await sealTagEvidence(
      pub,
      {
        orgId: actor.orgId,
        mode: 'test',
        scannerId: actor.actor.id,
        idempotencyKey,
        kid: manifest.seal.kid,
      },
      evidence,
    );
    const opened = await readTagCapture(ctx, actor, idempotencyKey, now, sealed);
    expect(opened?.validUntil).toBeGreaterThan(now);
    expect(opened?.evidence.recordId).toBe(record.id);
    return {
      items: [
        {
          idempotencyKey,
          clientTs: now,
          method: 'nfc' as const,
          door: evidence.decision,
          code: `t:${record.id}`,
          tag: { sealed, entryHash: evidence.entryHash },
        },
      ],
      roster: stamp,
    };
  };
}
