import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanner } from '../../../../test/helpers/index.ts';
import type {
  RecordPublicKey,
  RecordSnapshot,
} from '../../../shared/contracts/credential-offline.ts';
import { verifyRecordSnapshot } from '../../../shared/credential-offline.ts';
import { first, run } from '../../platform/db.ts';
import { currentTrust } from '../credential-offline/record-keys.ts';
import { keysetFixture } from './keysets-test-fixtures.ts';
import { approvedSnapshot } from './record-catalog.ts';
import { catalogFixture } from './record-catalog-test-fixtures.ts';
import { readyIssue } from './record-issue-test-fixtures.ts';
import { issueRecord } from './record-issuer.ts';
import { deniedRecordIds } from './repo-record-reservations.ts';

let f: Awaited<ReturnType<typeof keysetFixture>>;
let context: ReturnType<typeof catalogFixture>;
beforeAll(async () => {
  f = await keysetFixture();
  context = catalogFixture(f);
});
describe('offline issuer policy', () => {
  it('requires independent approval and rejects expired, foreign and malformed trust', async () => {
    const i = await context.issuer();
    const { proposal, scope } = i;
    const foreign = await f.org(f.kit.clock.now());
    expect((await i.post('/trust', proposal, foreign.admin.headers)).status).toBe(404);
    const live = await f.call(i.admin.headers, 'POST', '/record-catalogs/trust', proposal, 'live');
    expect(live.status).toBe(403);
    const expired = proposal.keys.map((k) => ({ ...k, validUntil: f.kit.clock.now() }));
    expect((await i.post('/trust', { scope, keys: expired })).status).toBe(422);
    const duplicate = proposal.keys.map((k) => ({ ...k, publicKey: proposal.keys[0]?.publicKey }));
    expect((await i.post('/trust', { scope, keys: duplicate })).status).toBe(422);
    await i.approve('/trust', proposal);
    const { trust } = await currentTrust(f.kit.ctx, scope);
    expect(JSON.stringify(trust)).not.toContain('signerRef');
    const next = await context.keys({ ...scope, epoch: 2 });
    await i.approve('/trust', next.proposal);
    await expect(currentTrust(f.kit.ctx, scope)).rejects.toThrow();
  });

  it('requires signed current dictionary, authorized subjects and all denials before publication', async () => {
    const i = await context.issuer();
    const revision = await i.approve('/trust', i.proposal);
    const snapshot = await context.signed(i);
    const { trust } = await currentTrust(f.kit.ctx, i.scope);
    const now = f.kit.clock.now();
    const fixtures: RecordSnapshot[] = [
      { ...snapshot, denials: [] },
      { ...snapshot, signature: '0'.repeat(128) },
      { ...snapshot, subjectsDigest: 'c'.repeat(64) },
      { ...snapshot, catalogs: [] },
      { ...snapshot, dictionaryDigest: '0'.repeat(64) },
    ];
    for (const candidate of fixtures)
      expect(await verifyRecordSnapshot(candidate, trust, now, 0)).toBeNull();
    expect(await verifyRecordSnapshot(snapshot, trust, now, 2)).toBeNull();
    expect(await verifyRecordSnapshot(snapshot, trust, snapshot.expiresAt, 0)).toBeNull();
    const foreign: RecordPublicKey[] = (await context.keys(i.scope)).proposal.keys.map(
      ({ signerRef, ...key }) => key,
    );
    expect(
      await verifyRecordSnapshot(snapshot, { scope: i.scope, keys: foreign }, now, 0),
    ).toBeNull();
    const scanner = await makeScanner(f.kit.fx, { orgId: i.scope.orgId, mode: 'test' });
    expect([401, 403, 404]).toContain((await i.post('', snapshot, scanner.headers)).status);
    await i.approve('', snapshot);
    expect(await approvedSnapshot(f.kit.ctx, i.scope)).toEqual(snapshot);
    await expect(
      approvedSnapshot(f.kit.ctx, { ...i.scope, audience: 'different-venue' }),
    ).rejects.toThrow();
    f.kit.clock.advance(1);
    expect((await i.post('', await context.signed(i, false))).status).toBe(422);
    expect((await i.post('', await context.signed(i, false, undefined, undefined, 1))).status).toBe(
      409,
    );
    expect(
      (await i.post(`/trust/${revision.id}/compromise`, revision.body, i.second.headers)).status,
    ).toBe(200);
    await expect(approvedSnapshot(f.kit.ctx, i.scope)).rejects.toThrow();
  });
});

describe('issuer reservations', () => {
  it('rejects an approved mixed-roster request on a sufficiently large card before custody', async () => {
    const { ctx, admin, req } = await readyIssue(
      f,
      await context.issuer(),
      (who, roster, digest, resource) =>
        context.signed(who, roster, digest, resource, undefined, undefined, true),
      true,
      true,
    );
    const policy = await approvedSnapshot(ctx, req.scope);
    expect(policy.catalogs[0]?.catalog.products.map((p) => p.rosterRequired)).toEqual([
      true,
      false,
    ]);
    req.layout = { chip: 'ntag215', linkBytes: 45, preservedBytes: 0, availableBytes: 504 };
    let calls = 0;
    await expect(
      issueRecord(ctx, admin, req, {
        ready: async () => true,
        sign: async () => {
          calls++;
          throw new Error('A mixed record reached custody.');
        },
      }),
    ).rejects.toThrow('Check the issuer policy and signatures.');
    expect(calls).toBe(0);
    expect(
      await first(ctx.env.DB, 'SELECT id FROM tag_record_issues WHERE binding_id=?', [
        req.bindingId,
      ]),
    ).toBeNull();
  });

  it('charges one image, replays only the exact job and rejects an altered assignment', async () => {
    const { ctx, admin, req, custody } = await readyIssue(
      f,
      await context.issuer(),
      context.signed,
    );
    const results = await Promise.allSettled([
      issueRecord(ctx, admin, req, custody),
      issueRecord(ctx, admin, req, custody),
    ]);
    const issued = results.filter((result) => result.status === 'fulfilled');
    expect(issued.length).toBeGreaterThanOrEqual(1);
    const retry = await issueRecord(ctx, admin, req, custody);
    for (const result of issued) expect(result.value).toEqual(retry);
    expect(retry.id).toHaveLength(64);
    await expect(issueRecord(ctx, admin, { ...req, step: 2 }, custody)).rejects.toThrow();
    await expect(
      issueRecord(ctx, admin, { ...req, uid: '04778899aabbcc' }, custody),
    ).rejects.toThrow();
    await run(ctx.env.DB, 'UPDATE carrier_assignments SET closed_at = ? WHERE id = ?', [
      ctx.clock.now(),
      req.subjects[0]?.assignmentId,
    ]);
    await expect(issueRecord(ctx, admin, req, custody)).rejects.toThrow();
    expect(
      await first(ctx.env.DB, 'SELECT state,signature FROM tag_record_issues WHERE id=?', [
        retry.id,
      ]),
    ).toEqual({ state: 'revoked', signature: null });
  });

  it('rejects a signer response after assignment closure', async () => {
    const { ctx, admin, req, custody } = await readyIssue(
      f,
      await context.issuer(),
      context.signed,
    );
    await expect(
      issueRecord(ctx, admin, req, {
        ready: async () => true,
        sign: async (input) => {
          const signature = await custody.sign(input);
          await run(ctx.env.DB, 'UPDATE carrier_assignments SET closed_at = ? WHERE id = ?', [
            ctx.clock.now(),
            req.subjects[0]?.assignmentId,
          ]);
          return signature;
        },
      }),
    ).rejects.toThrow();
    expect(await deniedRecordIds(ctx.env.DB, req.scope, ctx.clock.now())).toHaveLength(1);
  });

  it('refuses a missing denial after a lost signing reply and publishes the signed replacement', async () => {
    const i = await context.issuer();
    const { ctx, admin, req, custody } = await readyIssue(f, i, context.signed);
    const previous = await approvedSnapshot(ctx, req.scope);
    f.kit.clock.advance(1);
    const stale = await context.renew(i, previous);
    const staged = await i.post('', stale);
    expect(staged.status).toBe(200);
    const { id, digest } = await staged.json<{ id: string; digest: string }>();
    let calls = 0;
    const lost = {
      ready: async () => true,
      sign: async (input: Parameters<typeof custody.sign>[0]) => {
        calls++;
        await custody.sign(input);
        throw new Error('Lost reply');
      },
    };
    const raced = await Promise.allSettled([
      issueRecord(ctx, admin, req, lost),
      issueRecord(ctx, admin, req, lost),
    ]);
    expect(raced.every((r) => r.status === 'rejected')).toBe(true);
    expect(calls).toBe(1);
    const [denial] = await deniedRecordIds(ctx.env.DB, req.scope, ctx.clock.now());
    if (!denial) throw new Error('Missing denial.');
    await expect(approvedSnapshot(ctx, req.scope)).rejects.toThrow();
    expect(
      (await i.post(`/${id}/approve`, { digest, orgId: i.scope.orgId }, i.second.headers)).ok,
    ).toBe(false);
    expect((await i.post('', stale)).ok).toBe(false);
    f.kit.clock.advance(1);
    const replacement = await context.renew(i, previous, denial);
    await i.approve('', replacement);
    expect(await approvedSnapshot(ctx, req.scope)).toEqual(replacement);
    await expect(issueRecord(ctx, admin, req, lost)).rejects.toThrow();
    await expect(issueRecord(ctx, admin, { ...req, step: 2 }, lost)).rejects.toThrow();
    expect(calls).toBe(1);
    expect(
      await first(ctx.env.DB, 'SELECT count(*) AS n FROM tag_record_issues WHERE binding_id=?', [
        req.bindingId,
      ]),
    ).toEqual({ n: 1 });
  });

  it('quarantines a lost signing reply without allowing a new serial or another signer call', async () => {
    const { ctx, admin, req } = await readyIssue(f, await context.issuer(), context.signed);
    let calls = 0;
    const custody = {
      ready: async () => true,
      sign: async () => {
        calls++;
        throw new Error('Lost reply');
      },
    };
    await expect(issueRecord(ctx, admin, req, custody)).rejects.toThrow('Lost reply');
    await expect(issueRecord(ctx, admin, req, custody)).rejects.toThrow();
    await expect(issueRecord(ctx, admin, { ...req, step: 2 }, custody)).rejects.toThrow();
    expect(calls).toBe(1);
    const ids = await deniedRecordIds(ctx.env.DB, req.scope, ctx.clock.now());
    expect(ids).toHaveLength(1);
    expect(ids[0]).toHaveLength(64);
    expect(
      await first(
        ctx.env.DB,
        'SELECT state, serial, signature FROM tag_record_issues WHERE binding_id = ?',
        [req.bindingId],
      ),
    ).toEqual({ state: 'revoked', serial: 1, signature: null });
  });
});
