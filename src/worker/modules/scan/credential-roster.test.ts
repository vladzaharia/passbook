import { beforeAll, describe, expect, it } from 'vitest';
import { verifyCredentialRoster } from '../../../shared/credential-roster.ts';
import { run } from '../../platform/db.ts';
import { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { catalogFixture } from '../nfc/record-catalog-test-fixtures.ts';
import { readyIssue } from '../nfc/record-issue-test-fixtures.ts';
import { compactJob } from '../nfc/record-write-test-fixtures.ts';
import { scannerActor } from './actor.ts';
import { credentialDownload, projectSubjects } from './credential-roster.ts';
import { getScanner } from './repo-device.ts';
import { issued } from './repo-tag-import.ts';
import { scopeKeyOf } from './roster.ts';
import { setScanEpochs } from './scan-epochs.ts';
import { provisionTagSeal } from './tag-import-seal.ts';

let f: Awaited<ReturnType<typeof keysetFixture>>;
beforeAll(async () => {
  f = await keysetFixture();
});

async function fixture() {
  const { issuer, signed } = catalogFixture(f);
  const i = await issuer(true);
  const data = await readyIssue(f, i, signed);
  const { ctx, admin, req, pass } = data;
  const now = ctx.clock.now();
  const { record, start } = await compactJob(f, data);
  const reader = await getScanner(ctx.env.DB, req.scope.audience);
  if (!reader) throw new Error('Missing device');
  const actor = scannerActor(ctx, reader, 'test', 'cookie', {
    event: null,
    templateIds: [pass.templateId],
  });
  setScanEpochs(actor, { scanner: { id: reader.id, credential: 1, config: 2 }, events: {} });
  const scopeKey = scopeKeyOf(actor);
  await provisionTagSeal(ctx, admin, 6, now + 3_600_000, 'roster');
  await provisionTagSeal(ctx, admin, 7, now + 3_600_000);
  const refresh = (daily = true) =>
    credentialDownload(
      ctx,
      actor,
      ctx.clock.now(),
      scopeKey,
      [],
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
  return { ...data, actor, now, record, refresh, position };
}

describe('scoped roster', () => {
  it('signs assignments without disclosing identities and refuses stale, incomplete and misdirected downloads', async () => {
    const a = await fixture();
    const result = await a.refresh();
    if (!result) throw new Error('Missing roster');
    const { anchor, roster } = result;
    const verify = (input: unknown, position = a.position, now = a.now) =>
      verifyCredentialRoster(input, anchor, now, position);
    const active = await verify(roster);
    expect(active?.subjects.size).toBe(1);
    expect(roster.pages[0]?.subjects[0]?.r).toBe(a.record.id);
    const current = (at: number) =>
      issued(a.ctx.env.DB, a.actor, a.record.id, roster.manifest.policyDigest, a.now, at);
    expect(await current(a.now)).toMatchObject({
      binding_id: a.req.bindingId,
      template_id: a.pass.templateId,
    });
    expect(await current(a.now - 1)).toBeNull();
    await run(a.ctx.env.DB, 'UPDATE tag_record_activations SET ended_at=? WHERE issue_id=?', [
      a.now,
      a.record.id,
    ]);
    expect(await current(a.now)).toBeNull();
    expect((await a.refresh())?.roster.manifest.count).toBe(0);
    for (const secret of [a.req.uid, a.pass.id, a.req.bindingId, a.admin.userId, 'signerRef'])
      expect(JSON.stringify(result)).not.toContain(secret);
    expect(await verify({ ...roster, pages: [] })).toBeNull();
    expect(await verify({ ...roster, pages: [...roster.pages, ...roster.pages] })).toBeNull();
    expect(await verify(roster, { ...a.position, generation: 2 })).toBeNull();
    expect(await verify(roster, { ...a.position, scannerId: 'another' })).toBeNull();
    expect(await verify(roster, { ...a.position, scopeKey: 'reconfigured' })).toBeNull();
    expect(await verify(roster, { ...a.position, watermark: 2 })).toBeNull();
    expect(await verify(roster, a.position, roster.manifest.expiresAt)).toBeNull();
    expect(await verify(roster, { ...a.position, floor: a.now + 1 })).toBeNull();
    const changed = structuredClone(roster);
    const first = changed.pages[0]?.subjects[0];
    if (!first) throw new Error('Missing assignment');
    first.generation++;
    expect(await verify(changed)).toBeNull();
  });

  it('excludes scarce actions and lost stock and overlaps key rotation until expiry', async () => {
    const a = await fixture();
    expect((await a.refresh(false))?.roster.manifest.count).toBe(0);
    const prev = await a.refresh();
    if (!prev) throw new Error('Missing first download');
    await provisionTagSeal(a.ctx, a.admin, 8, a.now + 3_600_000, 'roster');
    const next = await a.refresh();
    if (!next) throw new Error('Missing replacement');
    expect(next.roster.manifest.signer).toBe(8);
    expect(await verifyCredentialRoster(prev.roster, next.anchor, a.now, a.position)).toBeNull();
    expect(
      await verifyCredentialRoster(prev.roster, prev.anchor, a.now, a.position),
    ).not.toBeNull();
    await run(a.ctx.env.DB, 'UPDATE nfc_tags SET lost_at=?,lost_by=? WHERE id=?', [
      a.now,
      a.admin.userId,
      a.tag,
    ]);
    expect((await a.refresh())?.roster.manifest.count).toBe(0);
    a.actor.invalidScannerScope = true;
    expect(await a.refresh()).toBeNull();
  });

  it('includes every eligible candidate up to 96 and never returns a truncated first page', async () => {
    const rows = Array.from({ length: 97 }, (_, index) => ({
      id: `pass-${index}`,
      template_id: `tpl-${index}`,
      handle: '1234567812345678',
      record_id: 'a'.repeat(64),
      generation: 2,
      expires_at: 100,
      personalization: '{}',
      template_codes: null,
      pass_codes: null,
      primary_pass: index === 0 ? 1 : 0,
    }));
    const resources = rows.map((r) => r.template_id);
    const all = await projectSubjects(rows.slice(0, 96), resources, 100, () => true);
    expect(all?.[0]?.p).toHaveLength(96);
    for (const t of [4, 8, 16, 32, 64, 95]) expect(all?.[0]?.p[t]?.t).toBe(t);
    expect(await projectSubjects(rows, resources, 100, () => true)).toBeNull();
    const ninth = await projectSubjects(rows, resources, 100, (r) => r.template_id === 'tpl-8');
    expect(ninth?.[0]?.p.map((p) => p.t)).toEqual([8]);
  });
});
