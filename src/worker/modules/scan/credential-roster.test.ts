import { beforeAll, describe, expect, it } from 'vitest';
import type { TagEvidence } from '../../../shared/contracts/scan-batch-item.ts';
import { verifyCredentialRoster } from '../../../shared/credential-roster.ts';
import { listedTap } from '../../../web/scan/offline/credential-decision.ts';
import { first, run } from '../../platform/db.ts';
import { currentTrust } from '../credential-offline/record-keys.ts';
import { keysetFixture } from '../nfc/keysets-test-fixtures.ts';
import { approvedSnapshot } from '../nfc/record-catalog.ts';
import { syncBatch } from './batch.ts';
import { projectSubjects } from './credential-roster.ts';
import { credentialFixture, queuedRead } from './credential-roster-test-fixtures.ts';
import { offlineVerdict } from './offline-policy.ts';
import { issued } from './repo-credential-issue.ts';
import { provisionTagSeal } from './tag-import-seal.ts';

let f: Awaited<ReturnType<typeof keysetFixture>>;
beforeAll(async () => {
  f = await keysetFixture();
});

const fixture = (standalone = false) => credentialFixture(f, standalone);

describe('scoped roster', () => {
  it('keeps roster-backed and standalone images distinct through offline replay and revocation', async () => {
    const listed = await fixture();
    const plain = await fixture(true);
    const { ctx, record, readback, i, req } = plain;
    const download = await plain.refresh();
    const personal = await listed.refresh();
    if (!download || !personal) throw new Error('Missing policies.');
    expect(personal.roster.manifest.count).toBe(1);
    expect(download.roster.manifest.standalone).toBe(true);
    expect(download.roster.pages).toEqual([]);
    const incomplete = { ...personal.roster, pages: [] };
    expect(
      await verifyCredentialRoster(incomplete, personal.anchor, listed.now, listed.position),
    ).toBeNull();
    const verify = (policy: typeof download, position = plain.position, at = ctx.clock.now()) =>
      verifyCredentialRoster(policy.roster, policy.anchor, at, position);
    const verified = await verify(download);
    if (!verified) throw new Error('Missing valid standalone policy.');
    expect(await listedTap(verified, listed.readback, plain.now)).toBeNull();
    expect(await listedTap(verified, readback, plain.now)).toMatchObject({
      recordId: record.id,
      rosterless: true,
    });
    expect(await verify(download, plain.position, download.roster.manifest.expiresAt)).toBeNull();
    f.kit.clock.advance(1);
    await i.approve('', await plain.renew(i, download.roster.snapshot, record.id));
    const denied = await plain.refresh();
    if (!denied) throw new Error('Missing refreshed denials.');
    const position = { ...plain.position, watermark: denied.roster.snapshot.denialWatermark };
    const fresh = await verify(denied, position);
    if (!fresh) throw new Error('Missing valid denial update.');
    expect(await listedTap(fresh, readback, ctx.clock.now())).toBeNull();
    expect(await verify(download, position)).toBeNull();
    const { row } = await currentTrust(ctx, req.scope);
    expect(
      (
        await i.post(
          `/trust/${row.id}/compromise`,
          { digest: row.digest, orgId: req.scope.orgId },
          i.second.headers,
        )
      ).status,
    ).toBe(200);
    expect(await plain.refresh()).toBeNull();
  });

  it('reconciles only the exact scoped low-risk record without personal pages', async () => {
    const a = await fixture(true);
    const { ctx, actor, record } = a;
    const prior = await approvedSnapshot(ctx, a.req.scope);
    f.kit.clock.advance(1);
    await a.i.approve('', await a.renew(a.i, prior));
    const now = ctx.clock.now();
    const download = await a.refresh();
    if (!download) throw new Error('Missing standalone policy');
    const { manifest, pages } = download.roster;
    expect(manifest.standalone).toBe(true);
    expect(await offlineVerdict(ctx, actor)).toMatchObject({ ok: true });
    expect(
      await issued(ctx.env.DB, actor, record.id, manifest.policyDigest, now, now),
    ).toMatchObject({ exposure: 1 });
    expect(pages).toEqual([]);
    const queue = await queuedRead(a, download);
    const present = async (sequence: number, extra: Partial<TagEvidence> = {}) => {
      const request = await queue(sequence, extra);
      const result = await syncBatch(ctx, actor, request);
      expect(await syncBatch(ctx, actor, request)).toEqual(result);
      expect(result.items[0]?.outcome.kind).toBe('refused');
      for (const secret of [a.pass.id, a.req.bindingId, a.req.uid, 'Alex Morgan'])
        expect(JSON.stringify(result)).not.toContain(secret);
      const receipt = result.items[0]?.tag;
      if (!receipt) throw new Error('Missing tag receipt.');
      return receipt;
    };
    expect((await present(1)).disposition).toBe('verified');
    for (const query of [
      'SELECT count(*) AS n FROM scans WHERE pass_id=?',
      'SELECT count(*) AS n FROM scan_gates WHERE pass_id=?',
      'SELECT count(*) AS n FROM scan_presence WHERE pass_id=?',
    ])
      expect(await first(ctx.env.DB, query, [a.pass.id])).toEqual({ n: 0 });
    expect(
      (await present(2, { scope: { ...manifest.scope, audience: 'other' } })).disposition,
    ).toBe('rejected');
    expect((await present(3, { decision: 'listed', rosterless: undefined })).disposition).toBe(
      'rejected',
    );
    await run(ctx.env.DB, 'UPDATE tag_record_activations SET ended_at=? WHERE issue_id=?', [
      now,
      record.id,
    ]);
    expect((await present(4)).disposition).toBe('rejected');
  });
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
    f.kit.clock.advance(1);
    await a.i.approve('', await a.renew(a.i, next.roster.snapshot));
    const refreshed = await a.refresh();
    if (!refreshed) throw new Error('Missing successor roster');
    expect(refreshed.roster.manifest.policyDigest).not.toBe(next.roster.manifest.policyDigest);
    expect(refreshed.roster.pages[0]?.subjects[0]?.r).toBe(a.record.id);
    const prior = refreshed.roster.snapshot;
    await run(a.ctx.env.DB, 'UPDATE nfc_tags SET lost_at=?,lost_by=? WHERE id=?', [
      a.now,
      a.admin.userId,
      a.tag,
    ]);
    expect(await a.refresh()).toBeNull();
    f.kit.clock.advance(1);
    await a.i.approve('', await a.renew(a.i, prior, a.record.id));
    const revised = await a.refresh();
    expect(revised?.roster.manifest.count).toBe(0);
    expect(revised?.roster.snapshot.denials.map((d) => d.subjectDigest)).toContain(a.record.id);
    a.actor.invalidScannerScope = true;
    expect(await a.refresh()).toBeNull();
  });

  it('includes every eligible candidate up to 96 and never returns a truncated first page', async () => {
    const rows = Array.from({ length: 97 }, (_, index) => ({
      id: `pass-${index}`,
      template_id: `tpl-${index}`,
      template_version: 'v1',
      profile_required: 0,
      type_id: null,
      rules: null,
      handle: '1234567812345678',
      record_id: 'a'.repeat(64),
      gate_scopes: '[]',
      generation: 2,
      expires_at: 100,
      personalization: '{}',
      primary_pass: index === 0 ? 1 : 0,
    }));
    const resources = rows.map((r) => r.template_id);
    const all = await projectSubjects(rows.slice(0, 96), resources, 100, () => '2026-06-01');
    expect(all?.[0]?.p).toHaveLength(96);
    for (const t of [4, 8, 16, 32, 64, 95]) expect(all?.[0]?.p[t]?.t).toBe(t);
    expect(await projectSubjects(rows, resources, 100, () => '2026-06-01')).toBeNull();
    const ninth = await projectSubjects(rows, resources, 100, (r) =>
      r.template_id === 'tpl-8' ? '2026-06-01' : null,
    );
    expect(ninth?.[0]?.p.map((p) => p.t)).toEqual([8]);
  });
});
it.each([false, true])(
  'scopes the marker to the signed venue day with standalone=%s',
  async (standalone) => {
    const local = await keysetFixture();
    local.kit.clock.set(Date.UTC(2026, 5, 2, 6, 59));
    const a = await credentialFixture(local, standalone);
    a.actor.timeZone = 'America/Los_Angeles';
    const sample = async () => {
      const grant = await a.refresh();
      if (!grant) throw new Error('Missing daily grant.');
      const now = a.ctx.clock.now();
      const verified = await verifyCredentialRoster(grant.roster, grant.anchor, now, a.position);
      if (!verified) throw new Error('Invalid daily grant.');
      const tap = await listedTap(verified, a.readback, now);
      if (!tap) throw new Error('Missing eligible daily record.');
      return { grant, tap };
    };
    const initial = await sample();
    expect(initial.grant.roster.manifest.expiresAt).toBe(Date.UTC(2026, 5, 2, 7));
    local.kit.clock.advance(30_000);
    expect((await sample()).tap.marker).toBe(initial.tap.marker);
    local.kit.clock.advance(30_000);
    expect(
      await verifyCredentialRoster(
        initial.grant.roster,
        initial.grant.anchor,
        a.ctx.clock.now(),
        a.position,
      ),
    ).toBeNull();
    const next = await sample();
    expect(next.tap.marker).not.toBe(initial.tap.marker);
    expect(next.tap.entryHash).toBe(initial.tap.entryHash);
    if (standalone) {
      const altered = structuredClone(next.grant.roster);
      expect(altered.manifest.standaloneDay).toBe('2026-06-02');
      altered.manifest.standaloneDay = '2026-06-03';
      expect(
        await verifyCredentialRoster(altered, next.grant.anchor, a.ctx.clock.now(), a.position),
      ).toBeNull();
    }
  },
);
