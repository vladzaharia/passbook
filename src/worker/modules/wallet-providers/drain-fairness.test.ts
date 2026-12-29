// A large reissue in org A, then a void in org B: org B's void goes out in the next single drain tick although
// more than one tick of org A's updates is queued ahead of it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { all, first } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { insertCopy } from '../channels/repo.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { voidPass } from '../passes/service.ts';
import { readGoogleCallbackVerification } from './account-service.ts';
import { googleObjectIds } from './google-ids.ts';
import { fixture, mock, restore, tokenOf } from './google-runtime-test-fixtures.ts';
import { requestHash } from './instance-input.ts';
import { issueWalletOffer, issueWalletOfferScoped } from './offers.ts';
import { putGoogleCallbackBinding } from './repo-google-callback.ts';
import { seedHistoricalProviderInstance } from './runtime-historical-fixtures.ts';
import { drainWalletProviderSync } from './sync.ts';
import { handleWalletReissue } from './wallet-reissue-job.ts';

afterEach(() => {
  for (const undo of restore.splice(0).reverse()) undo();
  vi.unstubAllGlobals();
});

const system = { type: 'system', id: null } as const;
const COPIES_A = 45; // more than the drain's 30 a tick

// Only the first copy needs a first tap. The rest share its approved Generic class and
// member name, but each has its own pass, provider identity, binding and settled upsert.
async function provisionCopies(f: Awaited<ReturnType<typeof fixture>>['f']) {
  const { kit, credentialKeysetCommitment } = f;
  const db = kit.env.DB;
  const { scope, google } = await issueWalletOfferScoped(kit.ctx, await tokenOf(f), 'google');
  if (google?.type !== 'generic') throw new Error('Expected a Generic Google offer.');
  const original = mock.google.genericObject.get(google.objectId);
  const verification = await readGoogleCallbackVerification(kit.ctx, scope);
  if (!original || !verification) throw new Error('Missing provisioned Google object or account.');
  expect(original).not.toHaveProperty('barcode');
  expect(original).not.toHaveProperty('rotatingBarcode');

  for (let n = 1; n < COPIES_A; n++) {
    const pass = await kit.pass({ holderEmail: `a${n}@example.test` });
    const now = kit.clock.now();
    const initial = await seedHistoricalProviderInstance(db, {
      id: kit.ctx.ids.id(),
      operationId: kit.ctx.ids.id(),
      passId: pass.id,
      orgId: pass.orgId,
      mode: pass.mode,
      provider: 'google',
      credentialGeneration: pass.credentialGeneration,
      credentialKeysetCommitment,
      accountId: scope.accountId,
      releaseId: scope.providerReleaseId,
      now,
      keepGuard: true,
      upsert: { requestHash: await requestHash(kit.ctx.ids.token(32)), state: 'succeeded' },
    });
    if (!initial) throw new Error('Missing settled Google upsert.');
    const identity = {
      releaseId: initial.identityProjectionReleaseId,
      passId: initial.passId,
      credentialGeneration: initial.credentialGeneration,
      channelEpoch: initial.channelEpoch,
    };
    const { classId, objectId } = await googleObjectIds(
      verification.issuerId,
      verification.objectIdHmacKey,
      { ...identity, tenantId: pass.orgId, mode: pass.mode, type: google.type },
    );
    if (classId !== original.classId) throw new Error('Unexpected Google class.');
    const bound = await putGoogleCallbackBinding(
      db,
      scope,
      {
        ...identity,
        instanceId: initial.instanceId,
        operationVersion: initial.version,
        classType: google.type,
      },
      { classIdHash: await sha256Hex(classId), objectIdHash: await sha256Hex(objectId) },
      now,
    );
    if (!bound) throw new Error('Missing Google callback binding.');
    mock.google.genericObject.set(objectId, { ...structuredClone(original), id: objectId });
    await insertCopy(db, pass, 'google', now);
  }
  expect(mock.google.genericObject.size).toBe(COPIES_A);
}

describe('cross-org fairness', () => {
  it("org B's void is sent in the first tick after it, behind a 45-copy reissue of org A", async () => {
    const { f: a } = await fixture(undefined, { guards: true });
    const { f: b } = await fixture(undefined, { guards: true });
    await provisionCopies(a);
    await issueWalletOffer(b.kit.ctx, await tokenOf(b), 'google');
    const ctx = jobCtxOf(a.kit);
    await a.kit.settle();
    await b.kit.settle();
    const settled = await first<{ n: number }>(
      a.kit.env.DB,
      "SELECT COUNT(*) AS n FROM wallet_provider_instance_operations WHERE state IN ('pending','retry')",
    );
    expect(settled?.n).toBe(0);

    // Org A's whole reissue, every continuation run at once (no pacing), so its updates are all queued.
    const send = vi.spyOn(ctx.env.JOBS, 'send');
    const job = {
      kind: 'wallet.reissue' as const,
      reissueId: 'big-a',
      orgId: a.kit.org.id,
      mode: 'live' as const,
      provider: 'google' as const,
    };
    send.mockResolvedValue(undefined as never);
    await handleWalletReissue(job, ctx);
    for (let guard = 0; guard < 10; guard++) {
      const next = send.mock.calls.at(-1)?.[0] as typeof job | undefined;
      const before = send.mock.calls.length;
      if (next?.kind !== 'wallet.reissue') break;
      await handleWalletReissue(next, ctx);
      if (send.mock.calls.length === before) break;
    }
    send.mockRestore();
    const queuedA = await first<{ n: number }>(
      a.kit.env.DB,
      `SELECT COUNT(*) AS n FROM wallet_provider_instance_operations op JOIN wallet_provider_instances i
        ON i.id = op.instance_id WHERE i.org_id = ? AND op.kind = 'upsert' AND op.state IN ('pending','retry')`,
      [a.kit.org.id],
    );
    expect(queuedA?.n).toBe(COPIES_A);

    // Then org B voids, queued after every one of org A's updates.
    await voidPass(jobCtxOf(b.kit), system, b.pass.id, {
      orgId: b.kit.org.id,
      mode: 'live',
      principal: 'session',
    });
    const putsBefore = mock.requests.filter((r) => r.method === 'PUT').length;
    await drainWalletProviderSync(ctx); // one tick
    await a.kit.settle();
    const bRevoke = await all<{ state: string }>(
      b.kit.env.DB,
      `SELECT op.state FROM wallet_provider_instance_operations op JOIN wallet_provider_instances i
        ON i.id = op.instance_id WHERE i.org_id = ? AND op.kind = 'revoke'`,
      [b.kit.org.id],
    );
    expect(bRevoke.map((r) => r.state)).toEqual(['succeeded']);
    expect(mock.requests.filter((r) => r.method === 'PUT').length).toBe(putsBefore + 1);
    // And org A was still behind: the tick could not have reached B by draining A first.
    const leftA = await first<{ n: number }>(
      a.kit.env.DB,
      `SELECT COUNT(*) AS n FROM wallet_provider_instance_operations op JOIN wallet_provider_instances i
        ON i.id = op.instance_id WHERE i.org_id = ? AND op.kind = 'upsert' AND op.state IN ('pending','retry')`,
      [a.kit.org.id],
    );
    expect(leftA?.n).toBeGreaterThan(0);
    const updated = await first<{ n: number }>(
      a.kit.env.DB,
      `SELECT COUNT(*) AS n FROM wallet_provider_instance_operations op JOIN wallet_provider_instances i
        ON i.id = op.instance_id WHERE i.org_id = ? AND op.kind = 'upsert' AND op.version > 1
        AND op.state = 'succeeded'`,
      [a.kit.org.id],
    );
    expect(updated?.n).toBe(29); // The void took one of the thirty places.
    expect(leftA?.n).toBe(COPIES_A - 29);
  }, 180_000);
});
