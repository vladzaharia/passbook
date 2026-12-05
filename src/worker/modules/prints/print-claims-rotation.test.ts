import { beforeAll, describe, expect, it, vi } from 'vitest';
import { resolvePaper } from '../../../passkit/template/paper.ts';
import { PrintClaimSchema } from '../../../shared/contracts/print-claims.ts';
import { run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';
import { createJobContext } from '../../platform/service-context.ts';
import { rotateCode } from '../channels/replace.ts';
import * as replaceable from '../channels/replaceable.ts';
import { getPass } from '../passes/repo-read-pass.ts';
import { claimEligible } from './claim-eligible.ts';
import { handleClaimedRotate } from './claim-rotate.ts';
import { markDelivered } from './claims.ts';
import { specDesignOf } from './pdf-spec.ts';
import { claimBaseFor } from './pdf-spec-sheet.ts';
import { BLOCK, type ClaimKit, claimKit } from './print-claims-test-fixtures.ts';
import * as claimsRepo from './repo-claims.ts';

vi.mock('../../../generated/print-designs.ts', async (original) => ({
  ...(await original<typeof import('../../../generated/print-designs.ts')>()),
  PRINT_DESIGNS: [await (await import('./print-claims-design-fixtures.ts')).claimDesign()],
}));
vi.mock('./repo-claims.ts', async (original) => {
  const mod = await original<typeof import('./repo-claims.ts')>();
  return { ...mod, claimedActivePrintId: vi.fn(mod.claimedActivePrintId) };
});

let ck: ClaimKit;
beforeAll(async () => {
  ck = await claimKit();
});

const hrefOf = async (code: string) => {
  const res = await ck.claim(code);
  const body = PrintClaimSchema.parse(await res.json());
  return body.buttons.find((b) => b.provider === 'apple')?.href ?? '';
};
const serialOf = async (id: string) => (await getPass(ck.kit.env.DB, id))?.serial;
const delivered = async (code: string) =>
  expect((await ck.get(await hrefOf(code))).status).toBe(200);

describe('rotation keys on delivery', () => {
  it('rotates a delivered print when paper goes off', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    const before = await serialOf(p.pass.id);
    const res = await ck.admin('PUT', `/passes/${p.pass.id}/channels`, {
      channels: { paper: 'off' },
    });
    expect(res.status).toBe(200);
    expect(await serialOf(p.pass.id)).not.toBe(before);
  });

  it('only voids a print that was claimed but not delivered', async () => {
    const p = await ck.printed();
    await hrefOf(p.print.code);
    const before = await serialOf(p.pass.id);
    expect((await ck.admin('POST', `/passes/${p.pass.id}/prints/${p.print.id}/void`)).status).toBe(
      200,
    );
    expect(await serialOf(p.pass.id)).toBe(before);
  });

  it('rotates when a delivery lands after the first check', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    const before = await serialOf(p.pass.id);
    vi.mocked(claimsRepo.claimedActivePrintId).mockResolvedValueOnce(null);
    expect((await ck.admin('POST', `/passes/${p.pass.id}/prints/${p.print.id}/void`)).status).toBe(
      200,
    );
    expect(await serialOf(p.pass.id)).not.toBe(before);
  });

  it('keeps a delivered grant through the purge', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    await run(ck.kit.env.DB, 'UPDATE print_claim_grants SET expires_at = 1 WHERE print_id = ?', [
      p.print.id,
    ]);
    await claimsRepo.purgeGrants(ck.kit.env.DB, Number.MAX_SAFE_INTEGER);
    expect(await claimsRepo.printDelivered(ck.kit.env.DB, p.pass.orgId, p.print.id)).toBe(true);
  });
});

const grantOf = async (code: string) => (await hrefOf(code)).split('/').at(-2) ?? '';
const voidPrint = async (p: Awaited<ReturnType<ClaimKit['printed']>>) =>
  expect((await ck.admin('POST', `/passes/${p.pass.id}/prints/${p.print.id}/void`)).status).toBe(
    200,
  );

describe('the spend and the delivery mark', () => {
  it('serves nothing when the print ended before the spend', async () => {
    const p = await ck.printed();
    const grant = await grantOf(p.print.code);
    await voidPrint(p);
    expect(await claimsRepo.spendAndDeliver(ck.kit.env.DB, await sha256Hex(grant), 1)).toBe(false);
  });

  it('marks late, queues nothing silently, and the job rotates a copy delivered after the void', async () => {
    const p = await ck.printed();
    const grant = await grantOf(p.print.code);
    const hash = await sha256Hex(grant);
    const db = ck.kit.env.DB;
    const ctx = createJobContext(ck.kit.env, 'test', { clock: ck.kit.clock });
    const before = await serialOf(p.pass.id);
    // The interleaving: spend, then the print ends (nothing delivered yet, so no rotation), then the delivery write.
    expect(await claimsRepo.spendGrant(db, hash, ck.kit.clock.now())).toBe(true);
    await voidPrint(p);
    expect(await serialOf(p.pass.id)).toBe(before);
    expect(await claimsRepo.markDelivered(db, hash, ck.kit.clock.now())).toBe(false);
    await expect(markDelivered(ctx, grant)).rejects.toMatchObject({ code: 'PRINT_CLAIM_REFUSED' });
    expect(await claimsRepo.printDelivered(db, p.pass.orgId, p.print.id)).toBe(true);
    await handleClaimedRotate(
      {
        kind: 'prints.claimed_rotate',
        orgId: p.pass.orgId,
        passId: p.pass.id,
        printId: p.print.id,
      },
      ctx,
    );
    expect(await serialOf(p.pass.id)).not.toBe(before);
  });
});

describe('purging delivered grants', () => {
  it('drops them once the print ended, and keeps them while it is active', async () => {
    const db = ck.kit.env.DB;
    const live = await ck.printed();
    await delivered(live.print.code);
    const ended = await ck.printed();
    await delivered(ended.print.code);
    await voidPrint(ended);
    await claimsRepo.purgeEndedDelivered(db, Number.MAX_SAFE_INTEGER);
    expect(await claimsRepo.printDelivered(db, live.pass.orgId, live.print.id)).toBe(true);
    expect(await claimsRepo.printDelivered(db, ended.pass.orgId, ended.print.id)).toBe(false);
  });
});

describe('an in-place code replace by a job or bulk apply', () => {
  it('rotates the credential of a delivered copy under a system actor', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    const before = await serialOf(p.pass.id);
    const res = await rotateCode(
      createJobContext(ck.kit.env, 'test', { clock: ck.kit.clock }),
      p.pass.id,
      'channel_replace:t',
    );
    expect(res).toBe('rotated');
    expect(await serialOf(p.pass.id)).not.toBe(before);
  });

  it('throws when the rotation cannot start, then rotates on the retry', async () => {
    const p = await ck.printed();
    await delivered(p.print.code);
    const before = await serialOf(p.pass.id);
    const ctx = createJobContext(ck.kit.env, 'test', { clock: ck.kit.clock });
    // The replace sees the delivered copy; the rotation's own check then finds it gone.
    vi.mocked(claimsRepo.claimedActivePrintId)
      .mockResolvedValueOnce(p.print.id)
      .mockResolvedValueOnce(null);
    await expect(rotateCode(ctx, p.pass.id, 'channel_replace:r')).rejects.toMatchObject({
      code: 'CHANNEL_CLAIMED_ROTATE',
    });
    expect(await serialOf(p.pass.id)).toBe(before);
    expect(await rotateCode(ctx, p.pass.id, 'channel_replace:r')).toBe('rotated');
    expect(await serialOf(p.pass.id)).not.toBe(before);
  });
});

describe('one rule for drawing and accepting a claim code', () => {
  const paper = resolvePaper({ ...BLOCK, add: true });
  const spec = specDesignOf(paper);
  const pass = { templateId: 't', templateVersion: '1' };
  const ctx = () => createJobContext(ck.kit.env, 'test', { clock: ck.kit.clock });

  it('needs a replaceable credential', async () => {
    const spy = vi.spyOn(replaceable, 'passReplaceable');
    spy.mockResolvedValue(false);
    expect(await claimEligible(ctx(), pass, { add: true, holder: true }, spec)).toBe(false);
    spy.mockResolvedValue(true);
    expect(await claimEligible(ctx(), pass, { add: true, holder: true }, spec)).toBe(true);
    expect(await claimEligible(ctx(), pass, { add: false, holder: true }, spec)).toBe(false);
    expect(await claimEligible(ctx(), pass, { add: true, holder: false }, spec)).toBe(false);
    spy.mockRestore();
  });

  it('draws no code link for a static credential', async () => {
    const spy = vi.spyOn(replaceable, 'passReplaceable');
    const full = { ...paper, add: true as const, holder: true };
    spy.mockResolvedValue(false);
    expect(await claimBaseFor(ctx(), pass as never, full, spec)).toBeUndefined();
    spy.mockResolvedValue(true);
    expect(await claimBaseFor(ctx(), pass as never, full, spec)).toBeTruthy();
    spy.mockRestore();
  });
});
